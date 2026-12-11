import {
  DEFAULT_AUTO_SHUTTER_CONFIG,
  advanceAutoShutter,
  createAutoShutterStatus,
  type AutoShutterConfig,
  type AutoShutterStatus,
} from './autoShutter';
import {
  createBodyMeasurements,
  updateBodyMeasurements,
  type BodyMeasurements,
} from './bodyMeasurements';
import type { GhostPose } from './ghostPose';
import { buildCorrectionHint, HINTABLE_KEYPOINT_INDICES, type JointDeviation } from './hints';
import {
  JOINT_WEIGHTS,
  evaluateTemplateMatch,
  type MatchEvaluation,
} from './matching';
import {
  KEYPOINT_INDICES,
  KeypointIndex,
  type Point,
  type Pose,
  distanceBetween,
  getConfidentKeypoint,
  getShoulderMidpoint,
  subtractPoints,
} from './poseModel';
import type { Framing, PoseTemplate } from './poseTemplate';

export type FramingHint = 'bodyOutOfFrame' | 'limbOutOfFrame' | 'tooFar' | 'tooClose';

export const FRAMING_HINT_TEXT: Readonly<Record<FramingHint, string>> = {
  bodyOutOfFrame: '往后退一点，让全身进入画面',
  limbOutOfFrame: '把手完整放进画面',
  tooFar: '靠近一点',
  tooClose: '离远一点',
};

export interface GuidanceOptions {
  /** 关键点可信度低于它就当没检测到。 */
  minimumConfidence: number;
  /** 关节偏离引导位置多远（按肩宽计）算完全没对上。 */
  errorTolerance: number;
  /** 偏差超过它才给纠错提示。 */
  hintErrorThreshold: number;
  /** 别的部位要比当前提示的部位错得多出这么多，才考虑换提示。 */
  hintSwitchMargin: number;
  /** 换提示前，新部位要持续领先多久。 */
  hintMinimumDurationMs: number;
  /** 镜像姿势的分数要高出这么多，才切换小人的左右。 */
  mirrorSwitchMargin: number;
  shoulderWidthHalfLifeSeconds: number;
  boneLengthRatioHalfLifeSeconds: number;
  /** 各取景方式下，肩宽占画面高度的合理范围。 */
  shoulderWidthRange: Readonly<Record<Framing, readonly [number, number]>>;
  autoShutterEnabled: boolean;
  autoShutter: AutoShutterConfig;
}

export const DEFAULT_GUIDANCE_OPTIONS: GuidanceOptions = {
  minimumConfidence: 0.3,
  errorTolerance: 0.35,
  hintErrorThreshold: 0.12,
  hintSwitchMargin: 0.08,
  hintMinimumDurationMs: 600,
  mirrorSwitchMargin: 5,
  shoulderWidthHalfLifeSeconds: 3,
  boneLengthRatioHalfLifeSeconds: 30,
  shoulderWidthRange: {
    upper: [0.12, 0.7],
    half: [0.07, 0.35],
    full: [0.05, 0.25],
  },
  autoShutterEnabled: true,
  autoShutter: DEFAULT_AUTO_SHUTTER_CONFIG,
};

export interface GuidanceFrame {
  /** 画面里有没有能引导的人，也就是两个肩膀都检测到了。 */
  isPersonTracked: boolean;
  /** 要画在取景画面上的引导小人。 */
  ghost: GhostPose | null;
  /** 每个关键点的偏差，已经除以肩宽，用来给小人的各个部位着色。不参与的是 null。 */
  jointErrors: ReadonlyArray<number | null>;
  score: number;
  framingHint: FramingHint | null;
  correctionHint: string | null;
  autoShutter: {
    phase: AutoShutterStatus['phase'];
    progress: number;
    justCaptured: boolean;
  };
}

const LOWER_BODY_KEYPOINT_INDICES: readonly number[] = [
  KeypointIndex.LeftHip,
  KeypointIndex.RightHip,
  KeypointIndex.LeftKnee,
  KeypointIndex.RightKnee,
  KeypointIndex.LeftAnkle,
  KeypointIndex.RightAnkle,
];

const UPPER_LIMB_KEYPOINT_INDICES: readonly number[] = [
  KeypointIndex.LeftElbow,
  KeypointIndex.RightElbow,
  KeypointIndex.LeftWrist,
  KeypointIndex.RightWrist,
];

const EMPTY_JOINT_ERRORS: ReadonlyArray<number | null> = KEYPOINT_INDICES.map(() => null);

const MAXIMUM_ELAPSED_SECONDS = 1;

function isJointDeviation(deviation: JointDeviation | null): deviation is JointDeviation {
  return deviation !== null;
}

/**
 * 一个姿势的引导过程：每帧喂入本人的检测结果，得到这一帧该怎么画、怎么说、要不要拍。
 * 它负责把身材测量、模板比对、提示语和自动拍照串起来，本身不碰相机和界面。
 */
export class GuidanceSession {
  private readonly options: GuidanceOptions;

  private template: PoseTemplate;

  private measurements: BodyMeasurements = createBodyMeasurements();

  private previousFrameAtMs: number | null = null;

  private autoShutterStatus: AutoShutterStatus = createAutoShutterStatus();

  private isMirrored = false;

  private hintKeypointIndex: number | null = null;

  private challengerKeypointIndex: number | null = null;

  private challengerSinceMs: number | null = null;

  constructor(template: PoseTemplate, options: Partial<GuidanceOptions> = {}) {
    this.template = template;
    this.options = { ...DEFAULT_GUIDANCE_OPTIONS, ...options };
  }

  setTemplate(template: PoseTemplate): void {
    this.template = template;
    this.isMirrored = false;
    this.autoShutterStatus = createAutoShutterStatus();
    this.resetHint();
  }

  setAutoShutterEnabled(isEnabled: boolean): void {
    this.options.autoShutterEnabled = isEnabled;
  }

  processFrame(livePose: Pose | null, nowMs: number): GuidanceFrame {
    const elapsedSeconds = this.resolveElapsedSeconds(nowMs);
    this.previousFrameAtMs = nowMs;

    // 这个方法在相机的帧回调里被调用，那里抛出的异常会让 App 闪退。
    // 所以相机层交来坏数据（缺关键点、坐标不是数字）时，宁可这一帧不引导。
    if (!this.isPoseUsable(livePose)) {
      return this.buildUntrackedFrame(nowMs);
    }
    const shoulderMidpoint = getShoulderMidpoint(livePose, this.options.minimumConfidence);
    if (!shoulderMidpoint) {
      return this.buildUntrackedFrame(nowMs);
    }

    this.measurements = updateBodyMeasurements(this.measurements, livePose, elapsedSeconds, {
      minimumConfidence: this.options.minimumConfidence,
      shoulderWidthHalfLifeSeconds: this.options.shoulderWidthHalfLifeSeconds,
      boneLengthRatioHalfLifeSeconds: this.options.boneLengthRatioHalfLifeSeconds,
    });
    // 两肩重合时量不出肩宽，小人的大小无从得知。按没检测到人处理，免得出现除以零。
    if (this.measurements.shoulderWidth <= 0) {
      return this.buildUntrackedFrame(nowMs);
    }
    const templateMatch = evaluateTemplateMatch(
      livePose,
      this.template,
      this.measurements,
      shoulderMidpoint,
      this.options,
    );
    this.isMirrored = this.resolveMirroredSelection(
      templateMatch.original.score,
      templateMatch.mirrored.score,
    );
    const evaluation = this.isMirrored ? templateMatch.mirrored : templateMatch.original;
    const framingHint = this.evaluateFraming(livePose);

    let correctionHint: string | null = null;
    if (framingHint === 'bodyOutOfFrame' || framingHint === 'limbOutOfFrame') {
      this.resetHint();
    } else {
      correctionHint = this.updateCorrectionHint(
        evaluation,
        livePose,
        shoulderMidpoint,
        nowMs,
      );
    }

    const autoShutterStep = advanceAutoShutter(
      this.autoShutterStatus,
      {
        score: evaluation.score,
        isPersonTracked: true,
        isEnabled: this.options.autoShutterEnabled,
        nowMs,
      },
      this.options.autoShutter,
    );
    this.autoShutterStatus = autoShutterStep.status;
    return {
      isPersonTracked: true,
      ghost: evaluation.ghost,
      jointErrors: evaluation.jointErrors,
      score: evaluation.score,
      framingHint,
      correctionHint,
      autoShutter: {
        phase: autoShutterStep.status.phase,
        progress: autoShutterStep.progress,
        justCaptured: autoShutterStep.justCaptured,
      },
    };
  }

  /** 姿势必须有全部 17 个关键点，而且可信的关键点坐标必须是数字。 */
  private isPoseUsable(livePose: Pose | null): livePose is Pose {
    if (!livePose || livePose.length !== KEYPOINT_INDICES.length) {
      return false;
    }
    return livePose.every(
      (observation) =>
        observation.confidence < this.options.minimumConfidence
        || (Number.isFinite(observation.x) && Number.isFinite(observation.y)),
    );
  }

  /** 画面里没有可引导的人：不画小人，自动拍照作废。 */
  private buildUntrackedFrame(nowMs: number): GuidanceFrame {
    this.resetHint();
    const autoShutterStep = advanceAutoShutter(
      this.autoShutterStatus,
      { score: 0, isPersonTracked: false, isEnabled: this.options.autoShutterEnabled, nowMs },
      this.options.autoShutter,
    );
    this.autoShutterStatus = autoShutterStep.status;
    return {
      isPersonTracked: false,
      ghost: null,
      jointErrors: EMPTY_JOINT_ERRORS,
      score: 0,
      framingHint: null,
      correctionHint: null,
      autoShutter: {
        phase: autoShutterStep.status.phase,
        progress: autoShutterStep.progress,
        justCaptured: autoShutterStep.justCaptured,
      },
    };
  }

  /** 两帧之间的秒数。第一帧、时间倒退或者长时间没有帧，都按 0 算，不让数据凭空衰减。 */
  private resolveElapsedSeconds(nowMs: number): number {
    if (this.previousFrameAtMs === null || nowMs <= this.previousFrameAtMs) {
      return 0;
    }
    return Math.min((nowMs - this.previousFrameAtMs) / 1000, MAXIMUM_ELAPSED_SECONDS);
  }

  /** 小人的左右不会来回跳：除非另一种的分数明显更高。 */
  private resolveMirroredSelection(originalScore: number, mirroredScore: number): boolean {
    const currentScore = this.isMirrored ? mirroredScore : originalScore;
    const otherScore = this.isMirrored ? originalScore : mirroredScore;
    const shouldKeepCurrent = currentScore + this.options.mirrorSwitchMargin >= otherScore;
    return shouldKeepCurrent ? this.isMirrored : !this.isMirrored;
  }

  private evaluateFraming(livePose: Pose): FramingHint | null {
    const { minimumConfidence } = this.options;
    const isRequired = (keypointIndex: number): boolean =>
      (this.template.keypoints[keypointIndex]?.confidence ?? 0) >= minimumConfidence;
    const isMissing = (keypointIndex: number): boolean =>
      getConfidentKeypoint(livePose, keypointIndex, minimumConfidence) === null;

    if (LOWER_BODY_KEYPOINT_INDICES.filter(isRequired).some(isMissing)) {
      return 'bodyOutOfFrame';
    }
    if (UPPER_LIMB_KEYPOINT_INDICES.filter(isRequired).some(isMissing)) {
      return 'limbOutOfFrame';
    }

    const leftShoulder = getConfidentKeypoint(
      livePose,
      KeypointIndex.LeftShoulder,
      minimumConfidence,
    );
    const rightShoulder = getConfidentKeypoint(
      livePose,
      KeypointIndex.RightShoulder,
      minimumConfidence,
    );
    if (!leftShoulder || !rightShoulder) {
      return null;
    }
    const observedShoulderWidth = distanceBetween(leftShoulder, rightShoulder);
    const [minimumShoulderWidth, maximumShoulderWidth] =
      this.options.shoulderWidthRange[this.template.framing];
    if (observedShoulderWidth < minimumShoulderWidth) {
      return 'tooFar';
    }
    return observedShoulderWidth > maximumShoulderWidth ? 'tooClose' : null;
  }

  private collectDeviations(evaluation: MatchEvaluation, livePose: Pose): JointDeviation[] {
    const { minimumConfidence, hintErrorThreshold } = this.options;
    const deviations = HINTABLE_KEYPOINT_INDICES.map((keypointIndex) => {
      const jointError = evaluation.jointErrors[keypointIndex];
      const ghostJoint = evaluation.ghost.joints[keypointIndex];
      const liveJoint = getConfidentKeypoint(livePose, keypointIndex, minimumConfidence);
      if (
        jointError === null
        || jointError <= hintErrorThreshold
        || !Number.isFinite(jointError)
        || !ghostJoint
        || !liveJoint
      ) {
        return null;
      }
      return {
        keypointIndex,
        weightedError: jointError * JOINT_WEIGHTS[keypointIndex],
        displacement: subtractPoints(ghostJoint, liveJoint),
      };
    });
    return deviations
      .filter(isJointDeviation)
      .sort((first, second) => second.weightedError - first.weightedError);
  }

  private updateCorrectionHint(
    evaluation: MatchEvaluation,
    livePose: Pose,
    shoulderMidpoint: Point,
    nowMs: number,
  ): string | null {
    const deviations = this.collectDeviations(evaluation, livePose);
    const leadingDeviation = deviations.length > 0 ? deviations[0] : null;
    const findDeviation = (keypointIndex: number | null) =>
      deviations.find((deviation) => deviation.keypointIndex === keypointIndex) ?? null;
    const currentDeviation =
      this.hintKeypointIndex === null ? null : findDeviation(this.hintKeypointIndex);

    if (!leadingDeviation || !currentDeviation) {
      this.hintKeypointIndex = leadingDeviation ? leadingDeviation.keypointIndex : null;
      this.resetChallenger();
    } else if (leadingDeviation.keypointIndex === this.hintKeypointIndex) {
      this.resetChallenger();
    } else {
      const challengerIsClearlyWorse =
        leadingDeviation.weightedError
        > currentDeviation.weightedError + this.options.hintSwitchMargin;
      if (!challengerIsClearlyWorse) {
        this.resetChallenger();
      } else {
        const isSameChallenger = this.challengerKeypointIndex === leadingDeviation.keypointIndex;
        if (!isSameChallenger) {
          this.challengerKeypointIndex = leadingDeviation.keypointIndex;
          this.challengerSinceMs = nowMs;
        } else if (
          this.challengerSinceMs !== null
          && nowMs - this.challengerSinceMs >= this.options.hintMinimumDurationMs
        ) {
          this.hintKeypointIndex = leadingDeviation.keypointIndex;
          this.resetChallenger();
        }
      }
    }

    if (this.hintKeypointIndex === null) {
      return null;
    }
    const hintedDeviation = findDeviation(this.hintKeypointIndex);
    return hintedDeviation
      ? buildCorrectionHint(hintedDeviation, {
          livePose,
          shoulderMidpoint,
          minimumConfidence: this.options.minimumConfidence,
        })
      : null;
  }

  private resetHint(): void {
    this.hintKeypointIndex = null;
    this.resetChallenger();
  }

  private resetChallenger(): void {
    this.challengerKeypointIndex = null;
    this.challengerSinceMs = null;
  }
}

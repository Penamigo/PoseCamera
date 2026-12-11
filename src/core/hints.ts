import {
  KeypointIndex,
  type Point,
  type Pose,
  getConfidentKeypoint,
} from './poseModel';

export interface JointDeviation {
  keypointIndex: number;
  /** 偏差（已经除以肩宽）乘以权重，用来比较哪个部位错得最多。 */
  weightedError: number;
  /** 从本人当前的位置指向引导位置的向量。 */
  displacement: Point;
}

/** 会给出纠错提示的关键点。肩是锚点，不给提示。 */
export const HINTABLE_KEYPOINT_INDICES: readonly number[] = [
  KeypointIndex.Nose,
  KeypointIndex.LeftElbow,
  KeypointIndex.RightElbow,
  KeypointIndex.LeftWrist,
  KeypointIndex.RightWrist,
  KeypointIndex.LeftHip,
  KeypointIndex.RightHip,
  KeypointIndex.LeftKnee,
  KeypointIndex.RightKnee,
  KeypointIndex.LeftAnkle,
  KeypointIndex.RightAnkle,
];

type BodyPartCategory = 'limb' | 'head' | 'hips';

const BODY_PART_NAMES: Readonly<Record<number, string>> = {
  [KeypointIndex.Nose]: '头',
  [KeypointIndex.LeftElbow]: '左手肘',
  [KeypointIndex.RightElbow]: '右手肘',
  [KeypointIndex.LeftWrist]: '左手',
  [KeypointIndex.RightWrist]: '右手',
  [KeypointIndex.LeftHip]: '身体',
  [KeypointIndex.RightHip]: '身体',
  [KeypointIndex.LeftKnee]: '左膝',
  [KeypointIndex.RightKnee]: '右膝',
  [KeypointIndex.LeftAnkle]: '左脚',
  [KeypointIndex.RightAnkle]: '右脚',
};

/** 判断四肢往哪边是「外侧」时，用同一侧的肩或髋作参照。 */
const LIMB_SIDE_REFERENCE: Readonly<Record<number, number>> = {
  [KeypointIndex.LeftElbow]: KeypointIndex.LeftShoulder,
  [KeypointIndex.LeftWrist]: KeypointIndex.LeftShoulder,
  [KeypointIndex.RightElbow]: KeypointIndex.RightShoulder,
  [KeypointIndex.RightWrist]: KeypointIndex.RightShoulder,
  [KeypointIndex.LeftKnee]: KeypointIndex.LeftHip,
  [KeypointIndex.LeftAnkle]: KeypointIndex.LeftHip,
  [KeypointIndex.RightKnee]: KeypointIndex.RightHip,
  [KeypointIndex.RightAnkle]: KeypointIndex.RightHip,
};

const HEAD_AND_HIPS_KEYPOINT_INDICES: readonly number[] = [
  KeypointIndex.Nose,
  KeypointIndex.LeftHip,
  KeypointIndex.RightHip,
];

export interface HintContext {
  livePose: Pose;
  shoulderMidpoint: Point;
  minimumConfidence: number;
}

function resolveBodyPartCategory(keypointIndex: number): BodyPartCategory {
  if (keypointIndex === KeypointIndex.Nose) {
    return 'head';
  }
  return HEAD_AND_HIPS_KEYPOINT_INDICES.includes(keypointIndex) ? 'hips' : 'limb';
}

/** 左肩在画面左侧时返回 true。自拍是镜像画面，通常就是这样。 */
function resolveIsLeftOnNegativeX(context: HintContext): boolean {
  const leftShoulder = getConfidentKeypoint(
    context.livePose,
    KeypointIndex.LeftShoulder,
    context.minimumConfidence,
  );
  const rightShoulder = getConfidentKeypoint(
    context.livePose,
    KeypointIndex.RightShoulder,
    context.minimumConfidence,
  );
  if (!leftShoulder || !rightShoulder) {
    return true;
  }
  return leftShoulder.x < rightShoulder.x;
}

/** 返回 1 表示这个肢体长在画面右侧，-1 表示左侧。参照点看不见时返回 0。 */
function resolveLimbSideSign(deviation: JointDeviation, context: HintContext): number {
  const referenceKeypointIndex = LIMB_SIDE_REFERENCE[deviation.keypointIndex];
  const referencePoint = referenceKeypointIndex === undefined
    ? null
    : getConfidentKeypoint(context.livePose, referenceKeypointIndex, context.minimumConfidence);
  if (!referencePoint) {
    return 0;
  }
  return Math.sign(referencePoint.x - context.shoulderMidpoint.x);
}

/**
 * 把偏差最大的部位的偏差方向说成一句话，例如「左手抬高一点」。
 * 方向都相对本人自己的身体来说，不看画面坐标，所以前置、后置摄像头都成立。
 */
export function buildCorrectionHint(
  deviation: JointDeviation,
  context: HintContext,
): string | null {
  const bodyPartName = BODY_PART_NAMES[deviation.keypointIndex];
  if (!bodyPartName) {
    return null;
  }

  const { displacement } = deviation;
  if (Math.abs(displacement.y) >= Math.abs(displacement.x)) {
    return `${bodyPartName}${displacement.y < 0 ? '抬高' : '放低'}一点`;
  }

  const bodyPartCategory = resolveBodyPartCategory(deviation.keypointIndex);
  if (bodyPartCategory === 'limb') {
    const limbSideSign = resolveLimbSideSign(deviation, context);
    const isOutward = limbSideSign === 0 || Math.sign(displacement.x) === limbSideSign;
    return isOutward ? `${bodyPartName}向身体外侧移一点` : `${bodyPartName}向身体收一点`;
  }

  const isTowardOwnLeft =
    (displacement.x < 0) === resolveIsLeftOnNegativeX(context);
  const directionText = isTowardOwnLeft ? '左' : '右';
  return bodyPartCategory === 'head'
    ? `头向${directionText}偏一点`
    : `身体向${directionText}移一点`;
}

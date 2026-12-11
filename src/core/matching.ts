import {
  KEYPOINT_INDICES,
  type BoneLayout,
  type Point,
  type Pose,
  deriveBoneLayout,
  distanceBetween,
  getConfidentKeypoint,
  mirrorPose,
} from './poseModel';
import type { BodyMeasurements } from './bodyMeasurements';
import { buildGhostPose, type GhostPose } from './ghostPose';
import type { PoseTemplate } from './poseTemplate';

/**
 * 每个关键点在匹配度里的权重，下标对应 KeypointIndex。
 * 手和脚的位置最能代表一个姿势，所以权重最高；肩是锚点，几乎不计分。
 */
export const JOINT_WEIGHTS: readonly number[] = [
  0.8, 0, 0, 0, 0, 0.3, 0.3, 0.5, 0.5, 1, 1, 0.4, 0.4, 0.5, 0.5, 1, 1,
];

export interface MatchOptions {
  minimumConfidence: number;
  /** 关节偏离引导位置多远（按肩宽计）算完全没对上。 */
  errorTolerance: number;
}

export interface MatchEvaluation {
  /** 0 到 100。 */
  score: number;
  /** 每个关键点的偏差，已经除以肩宽。不参与评分的是 null。 */
  jointErrors: ReadonlyArray<number | null>;
  ghost: GhostPose;
}

export interface TemplateMatch {
  /** 按模板原样比对。 */
  original: MatchEvaluation;
  /** 按模板的左右镜像比对，用户用另一只手做同一个姿势时用得上。 */
  mirrored: MatchEvaluation;
}

function evaluateBoneLayout(
  boneLayout: BoneLayout,
  livePose: Pose,
  measurements: BodyMeasurements,
  shoulderMidpoint: Point,
  options: MatchOptions,
): MatchEvaluation {
  const ghost = buildGhostPose(boneLayout, measurements, shoulderMidpoint);
  // 肩宽还没量到时没法算偏差。按完全没对上处理，否则会算出 NaN。
  if (!(measurements.shoulderWidth > 0)) {
    return { score: 0, jointErrors: ghost.joints.map(() => null), ghost };
  }
  let weightedScoreSum = 0;
  let weightSum = 0;
  const jointErrors = KEYPOINT_INDICES.map((keypointIndex) => {
    const ghostJoint = ghost.joints[keypointIndex];
    const weight = JOINT_WEIGHTS[keypointIndex];
    if (!ghostJoint || weight === 0) {
      return null;
    }
    const liveJoint = getConfidentKeypoint(livePose, keypointIndex, options.minimumConfidence);
    const rawError = liveJoint
      ? distanceBetween(liveJoint, ghostJoint)
      : Number.POSITIVE_INFINITY;
    const jointError = Number.isFinite(rawError)
      ? rawError / measurements.shoulderWidth
      : Number.POSITIVE_INFINITY;
    weightedScoreSum += weight * Math.max(0, 1 - jointError / options.errorTolerance);
    weightSum += weight;
    return jointError;
  });
  const score = weightSum > 0 ? (weightedScoreSum / weightSum) * 100 : 0;
  return { score, jointErrors, ghost };
}

/**
 * 把本人当前的姿势和模板比对。模板只提供骨头的朝向，小人的大小和位置来自本人，
 * 所以比对结果和人的高矮、站在画面哪里无关。
 */
export function evaluateTemplateMatch(
  livePose: Pose,
  template: PoseTemplate,
  measurements: BodyMeasurements,
  shoulderMidpoint: Point,
  options: MatchOptions,
): TemplateMatch {
  const mirroredKeypoints = mirrorPose(template.keypoints, options.minimumConfidence);
  return {
    original: evaluateBoneLayout(
      deriveBoneLayout(template.keypoints, options.minimumConfidence),
      livePose,
      measurements,
      shoulderMidpoint,
      options,
    ),
    mirrored: evaluateBoneLayout(
      deriveBoneLayout(mirroredKeypoints, options.minimumConfidence),
      livePose,
      measurements,
      shoulderMidpoint,
      options,
    ),
  };
}

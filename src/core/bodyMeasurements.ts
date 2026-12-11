import {
  BONE_NAMES,
  BoneName,
  type BoneEnds,
  type Pose,
  distanceBetween,
  getBoneEnds,
} from './poseModel';

export interface BodyMeasurements {
  /** 肩宽。其他骨头的长度都按它换算成画面上的绝对长度。还没量到时是 0。 */
  shoulderWidth: number;
  /** 每根骨头的长度是肩宽的多少倍。 */
  boneLengthRatios: Readonly<Record<BoneName, number>>;
}

/**
 * 成年人的典型比例，以肩宽为 1。只在还没量到本人数据时使用。
 * 量到的数据只会比它长，不会比它短，因为手臂朝向镜头时会被透视缩短。
 */
export const TYPICAL_BONE_LENGTH_RATIOS: Readonly<Record<BoneName, number>> = {
  shoulders: 1,
  hips: 0.55,
  torso: 1.16,
  neck: 0.7,
  leftUpperArm: 0.74,
  leftForearm: 0.58,
  rightUpperArm: 0.74,
  rightForearm: 0.58,
  leftThigh: 0.98,
  leftShin: 0.98,
  rightThigh: 0.98,
  rightShin: 0.98,
};

export interface BodyMeasurementOptions {
  minimumConfidence: number;
  shoulderWidthHalfLifeSeconds: number;
  boneLengthRatioHalfLifeSeconds: number;
}

const MINIMUM_SHOULDER_WIDTH = 1e-3;
/**
 * 一根骨头在画面里的长度，最多按典型比例的这个倍数算。真人差不了这么多，
 * 量出来更长说明是转身或者检测出错造成的假象。
 * 本人量到的长度和模板里的骨头都受这个上限约束，否则同一个人的同一条腿在两边会被算成不同的长度。
 */
export const MAXIMUM_BONE_LENGTH_RATIO_MULTIPLIER = 1.5;
/**
 * 当前肩宽不到已量到的最大值的这个比例，说明人正侧着身。
 * 这时骨头长度除以肩宽会被放大，不能拿来学习。
 */
const SHOULDER_WIDTH_LEARNING_GATE = 0.8;

function getDecayFactor(elapsedSeconds: number, halfLifeSeconds: number): number {
  return 0.5 ** (elapsedSeconds / halfLifeSeconds);
}

export function createBodyMeasurements(): BodyMeasurements {
  return { shoulderWidth: 0, boneLengthRatios: TYPICAL_BONE_LENGTH_RATIOS };
}

/**
 * 用新的一帧更新身材数据。
 * 量到的长度只会立刻变长，变短则按半衰期慢慢来：人靠近镜头时马上跟上，
 * 转身或动作造成的透视缩短不会被误当成变矮。
 */
export function updateBodyMeasurements(
  previous: BodyMeasurements,
  pose: Pose,
  elapsedSeconds: number,
  options: BodyMeasurementOptions,
): BodyMeasurements {
  const boneEnds: BoneEnds = getBoneEnds(pose, options.minimumConfidence);
  const shoulderEnds = boneEnds[BoneName.Shoulders];
  const observedShoulderWidth = shoulderEnds
    ? distanceBetween(shoulderEnds[0], shoulderEnds[1])
    : null;
  const decayedShoulderWidth =
    previous.shoulderWidth * getDecayFactor(elapsedSeconds, options.shoulderWidthHalfLifeSeconds);
  const shoulderWidth =
    observedShoulderWidth === null
      ? decayedShoulderWidth
      : Math.max(observedShoulderWidth, decayedShoulderWidth);
  if (shoulderWidth < MINIMUM_SHOULDER_WIDTH) {
    return { ...previous, shoulderWidth: 0 };
  }

  const ratioDecayFactor = getDecayFactor(
    elapsedSeconds,
    options.boneLengthRatioHalfLifeSeconds,
  );
  const areShouldersReliable =
    observedShoulderWidth !== null
    && observedShoulderWidth >= shoulderWidth * SHOULDER_WIDTH_LEARNING_GATE;
  const boneLengthRatios = {} as Record<BoneName, number>;
  BONE_NAMES.forEach((boneName) => {
    const boneEnd = boneEnds[boneName];
    const typicalRatio = TYPICAL_BONE_LENGTH_RATIOS[boneName];
    const retainedRatio = previous.boneLengthRatios[boneName] * ratioDecayFactor;
    const observedRatio =
      boneEnd && areShouldersReliable
        ? distanceBetween(boneEnd[0], boneEnd[1]) / shoulderWidth
        : 0;
    boneLengthRatios[boneName] = Math.min(
      typicalRatio * MAXIMUM_BONE_LENGTH_RATIO_MULTIPLIER,
      Math.max(typicalRatio, observedRatio, retainedRatio),
    );
  });
  return { shoulderWidth, boneLengthRatios };
}

import {
  BONE_NAMES,
  BoneName,
  KEYPOINT_NAMES,
  type BoneLayout,
  type KeypointName,
  type Point,
  addPoints,
  getOppositeBoneName,
  scalePoint,
} from './poseModel';
import {
  MAXIMUM_BONE_LENGTH_RATIO_MULTIPLIER,
  TYPICAL_BONE_LENGTH_RATIOS,
  type BodyMeasurements,
} from './bodyMeasurements';

export interface GhostBone {
  name: BoneName;
  start: Point;
  end: Point;
}

export interface GhostPose {
  /** 引导小人上各个关键点的位置，下标对应 KeypointIndex。模板里看不见的是 null。 */
  joints: ReadonlyArray<Point | null>;
  /** 画引导小人要用的线段。 */
  bones: readonly GhostBone[];
}

function extendFrom(
  origin: Point | null,
  direction: Point | null,
  distance: number,
): Point | null {
  return origin && direction ? addPoints(origin, scalePoint(direction, distance)) : null;
}

function isGhostBone(bone: GhostBone | null): bone is GhostBone {
  return bone !== null;
}

/**
 * 本人这根骨头完全伸直时有多长（以肩宽计）。人两边的骨头一样长，而在画面里量到的长度
 * 只会被透视缩短，所以取左右两根里较长的那个，比只看这一边更接近真实长度。
 */
function resolveFullLengthRatio(
  boneName: BoneName,
  boneLengthRatios: Readonly<Record<BoneName, number>>,
): number {
  return Math.max(
    boneLengthRatios[boneName],
    boneLengthRatios[getOppositeBoneName(boneName)],
  );
}

/**
 * 模板里这根骨头在画面上露出来的长度，占它完全伸直时的比例，0 到 1 之间。
 * 完全伸直的长度取模板里左右两根里较长的那个，不短于典型长度，也不超过典型长度的上限倍数。
 */
function resolveVisibleFraction(
  boneName: BoneName,
  lengthRatios: Readonly<Record<BoneName, number | null>>,
): number {
  const visibleRatio = lengthRatios[boneName];
  if (visibleRatio === null) {
    return 1;
  }
  const typicalRatio = TYPICAL_BONE_LENGTH_RATIOS[boneName];
  const maximumRatio = typicalRatio * MAXIMUM_BONE_LENGTH_RATIO_MULTIPLIER;
  const oppositeRatio = lengthRatios[getOppositeBoneName(boneName)] ?? 0;
  // 两个长度都按上限截断，比例才不会超过 1：检测出错量出来的一根长骨不该让小人比本人还长。
  const fullLengthRatio = Math.min(
    maximumRatio,
    Math.max(typicalRatio, visibleRatio, oppositeRatio),
  );
  return Math.min(visibleRatio, maximumRatio) / fullLengthRatio;
}

/**
 * 生成贴在本人身上的引导小人：用这个人自己的骨头长度，套上模板里每根骨头的朝向，
 * 并以他当前的肩部中点为锚点。所以小人既贴合本人身材，也会跟着人移动。
 *
 * 模板里一根骨头比它完全伸直时短，说明采模板的人当时把它朝向了镜头（比如托腮、双手交叠）。
 * 这时把本人的这根骨头按同样的比例缩短。否则小人会按完全伸直的长度去画，
 * 手腕的目标位置超出这个人够得着的范围，这个姿势他怎么摆都到不了满分。
 *
 * 完全伸直的长度不能只按典型长度算：真人各根骨头的比例常和典型值差一两成，
 * 同一个人的两条腿在画面里也不会严格一样长。只按典型值算时，换另一只手做同一个动作，
 * 小人的腿会按另一条腿的长度画，膝盖和脚踝对不上，明明摆对了也得不到满分。
 */
export function buildGhostPose(
  boneLayout: BoneLayout,
  measurements: BodyMeasurements,
  shoulderMidpoint: Point,
): GhostPose {
  const getBoneLength = (boneName: BoneName): number =>
    resolveFullLengthRatio(boneName, measurements.boneLengthRatios)
    * resolveVisibleFraction(boneName, boneLayout.lengthRatios)
    * measurements.shoulderWidth;
  const getHalfBoneLength = (boneName: BoneName): number => getBoneLength(boneName) / 2;
  const { directions } = boneLayout;

  const leftShoulder = extendFrom(
    shoulderMidpoint,
    directions.shoulders,
    getHalfBoneLength(BoneName.Shoulders),
  );
  const rightShoulder = extendFrom(
    shoulderMidpoint,
    directions.shoulders,
    -getHalfBoneLength(BoneName.Shoulders),
  );
  const leftElbow = extendFrom(
    leftShoulder,
    directions.leftUpperArm,
    getBoneLength(BoneName.LeftUpperArm),
  );
  const rightElbow = extendFrom(
    rightShoulder,
    directions.rightUpperArm,
    getBoneLength(BoneName.RightUpperArm),
  );
  const leftWrist = extendFrom(
    leftElbow,
    directions.leftForearm,
    getBoneLength(BoneName.LeftForearm),
  );
  const rightWrist = extendFrom(
    rightElbow,
    directions.rightForearm,
    getBoneLength(BoneName.RightForearm),
  );

  const hipMidpoint = extendFrom(
    shoulderMidpoint,
    directions.torso,
    getBoneLength(BoneName.Torso),
  );
  const leftHip = extendFrom(hipMidpoint, directions.hips, getHalfBoneLength(BoneName.Hips));
  const rightHip = extendFrom(
    hipMidpoint,
    directions.hips,
    -getHalfBoneLength(BoneName.Hips),
  );
  const leftKnee = extendFrom(leftHip, directions.leftThigh, getBoneLength(BoneName.LeftThigh));
  const rightKnee = extendFrom(
    rightHip,
    directions.rightThigh,
    getBoneLength(BoneName.RightThigh),
  );
  const leftAnkle = extendFrom(leftKnee, directions.leftShin, getBoneLength(BoneName.LeftShin));
  const rightAnkle = extendFrom(
    rightKnee,
    directions.rightShin,
    getBoneLength(BoneName.RightShin),
  );

  const nose = extendFrom(shoulderMidpoint, directions.neck, getBoneLength(BoneName.Neck));

  const jointByName: Readonly<Record<KeypointName, Point | null>> = {
    Nose: nose,
    LeftEye: null,
    RightEye: null,
    LeftEar: null,
    RightEar: null,
    LeftShoulder: leftShoulder,
    RightShoulder: rightShoulder,
    LeftElbow: leftElbow,
    RightElbow: rightElbow,
    LeftWrist: leftWrist,
    RightWrist: rightWrist,
    LeftHip: leftHip,
    RightHip: rightHip,
    LeftKnee: leftKnee,
    RightKnee: rightKnee,
    LeftAnkle: leftAnkle,
    RightAnkle: rightAnkle,
  };
  const boneSegments: Readonly<Record<BoneName, readonly [Point | null, Point | null]>> = {
    shoulders: [rightShoulder, leftShoulder],
    hips: [rightHip, leftHip],
    torso: [shoulderMidpoint, hipMidpoint],
    neck: [shoulderMidpoint, nose],
    leftUpperArm: [leftShoulder, leftElbow],
    leftForearm: [leftElbow, leftWrist],
    rightUpperArm: [rightShoulder, rightElbow],
    rightForearm: [rightElbow, rightWrist],
    leftThigh: [leftHip, leftKnee],
    leftShin: [leftKnee, leftAnkle],
    rightThigh: [rightHip, rightKnee],
    rightShin: [rightKnee, rightAnkle],
  };

  const joints = KEYPOINT_NAMES.map((keypointName) => jointByName[keypointName]);
  const bones = BONE_NAMES.map((boneName) => {
    const [start, end] = boneSegments[boneName];
    return start && end ? { name: boneName, start, end } : null;
  }).filter(isGhostBone);

  return { joints, bones };
}

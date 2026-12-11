/**
 * 人体关键点的编号，顺序和 COCO 数据集一致。
 * 苹果 Vision 和 ML Kit 的检测结果都先映射到这 17 个点，上层算法只认这一套。
 */
export const KeypointIndex = {
  Nose: 0,
  LeftEye: 1,
  RightEye: 2,
  LeftEar: 3,
  RightEar: 4,
  LeftShoulder: 5,
  RightShoulder: 6,
  LeftElbow: 7,
  RightElbow: 8,
  LeftWrist: 9,
  RightWrist: 10,
  LeftHip: 11,
  RightHip: 12,
  LeftKnee: 13,
  RightKnee: 14,
  LeftAnkle: 15,
  RightAnkle: 16,
} as const;

export type KeypointName = keyof typeof KeypointIndex;

export const KEYPOINT_NAMES: readonly KeypointName[] = Object.keys(KeypointIndex) as KeypointName[];

export const KEYPOINT_INDICES: readonly number[] = KEYPOINT_NAMES.map(
  (keypointName) => KeypointIndex[keypointName],
);

/**
 * 画面里的一个点。x 向右，y 向下，两者都以画面高度为 1 个单位，
 * 这样距离不受画面宽高比影响。
 */
export interface Point {
  x: number;
  y: number;
}

export interface KeypointObservation extends Point {
  /** 检测器给出的可信度，0 到 1。 */
  confidence: number;
}

/** 一次检测得到的姿势，下标对应 KeypointIndex。 */
export type Pose = readonly KeypointObservation[];

/** 引导会用到的骨头。躯干和脖子以肩部中点为端点。 */
export const BoneName = {
  Shoulders: 'shoulders',
  Hips: 'hips',
  Torso: 'torso',
  Neck: 'neck',
  LeftUpperArm: 'leftUpperArm',
  LeftForearm: 'leftForearm',
  RightUpperArm: 'rightUpperArm',
  RightForearm: 'rightForearm',
  LeftThigh: 'leftThigh',
  LeftShin: 'leftShin',
  RightThigh: 'rightThigh',
  RightShin: 'rightShin',
} as const;

export type BoneName = (typeof BoneName)[keyof typeof BoneName];

export const BONE_NAMES: readonly BoneName[] = Object.values(BoneName);

type LandmarkName = KeypointName | 'ShoulderMidpoint' | 'HipMidpoint';

/** 每根骨头的起点和终点。方向一律从起点指向终点。 */
const BONE_LANDMARK_NAMES: Readonly<Record<BoneName, readonly [LandmarkName, LandmarkName]>> = {
  [BoneName.Shoulders]: ['RightShoulder', 'LeftShoulder'],
  [BoneName.Hips]: ['RightHip', 'LeftHip'],
  [BoneName.Torso]: ['ShoulderMidpoint', 'HipMidpoint'],
  [BoneName.Neck]: ['ShoulderMidpoint', 'Nose'],
  [BoneName.LeftUpperArm]: ['LeftShoulder', 'LeftElbow'],
  [BoneName.LeftForearm]: ['LeftElbow', 'LeftWrist'],
  [BoneName.RightUpperArm]: ['RightShoulder', 'RightElbow'],
  [BoneName.RightForearm]: ['RightElbow', 'RightWrist'],
  [BoneName.LeftThigh]: ['LeftHip', 'LeftKnee'],
  [BoneName.LeftShin]: ['LeftKnee', 'LeftAnkle'],
  [BoneName.RightThigh]: ['RightHip', 'RightKnee'],
  [BoneName.RightShin]: ['RightKnee', 'RightAnkle'],
};

/** 镜像时左右互换的关键点。 */
const MIRRORED_KEYPOINT_NAMES: Readonly<Record<KeypointName, KeypointName>> = {
  Nose: 'Nose',
  LeftEye: 'RightEye',
  RightEye: 'LeftEye',
  LeftEar: 'RightEar',
  RightEar: 'LeftEar',
  LeftShoulder: 'RightShoulder',
  RightShoulder: 'LeftShoulder',
  LeftElbow: 'RightElbow',
  RightElbow: 'LeftElbow',
  LeftWrist: 'RightWrist',
  RightWrist: 'LeftWrist',
  LeftHip: 'RightHip',
  RightHip: 'LeftHip',
  LeftKnee: 'RightKnee',
  RightKnee: 'LeftKnee',
  LeftAnkle: 'RightAnkle',
  RightAnkle: 'LeftAnkle',
};

/** 左右成对的骨头互换。肩、髋、躯干和脖子在中线上，对应它自己。 */
const OPPOSITE_BONE_NAMES: Readonly<Record<BoneName, BoneName>> = {
  [BoneName.Shoulders]: BoneName.Shoulders,
  [BoneName.Hips]: BoneName.Hips,
  [BoneName.Torso]: BoneName.Torso,
  [BoneName.Neck]: BoneName.Neck,
  [BoneName.LeftUpperArm]: BoneName.RightUpperArm,
  [BoneName.LeftForearm]: BoneName.RightForearm,
  [BoneName.RightUpperArm]: BoneName.LeftUpperArm,
  [BoneName.RightForearm]: BoneName.LeftForearm,
  [BoneName.LeftThigh]: BoneName.RightThigh,
  [BoneName.LeftShin]: BoneName.RightShin,
  [BoneName.RightThigh]: BoneName.LeftThigh,
  [BoneName.RightShin]: BoneName.LeftShin,
};

export function getOppositeBoneName(boneName: BoneName): BoneName {
  return OPPOSITE_BONE_NAMES[boneName];
}

const MINIMUM_UNIT_VECTOR_LENGTH = 1e-6;

export type BoneEnds = Readonly<Record<BoneName, readonly [Point, Point] | null>>;
export type BoneDirections = Readonly<Record<BoneName, Point | null>>;

/** 一套姿势里每根骨头的朝向，以及它在画面里的长度相对这套姿势肩宽的比例。 */
export interface BoneLayout {
  directions: BoneDirections;
  /** 肩或者骨头本身看不见时是 null。 */
  lengthRatios: Readonly<Record<BoneName, number | null>>;
}

export function distanceBetween(first: Point, second: Point): number {
  return Math.hypot(second.x - first.x, second.y - first.y);
}

export function midpointBetween(first: Point, second: Point): Point {
  return { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
}

export function addPoints(first: Point, second: Point): Point {
  return { x: first.x + second.x, y: first.y + second.y };
}

export function subtractPoints(minuend: Point, subtrahend: Point): Point {
  return { x: minuend.x - subtrahend.x, y: minuend.y - subtrahend.y };
}

export function scalePoint(point: Point, factor: number): Point {
  return { x: point.x * factor, y: point.y * factor };
}

export function toUnitVector(vector: Point): Point | null {
  const vectorLength = Math.hypot(vector.x, vector.y);
  if (vectorLength < MINIMUM_UNIT_VECTOR_LENGTH) {
    return null;
  }
  return { x: vector.x / vectorLength, y: vector.y / vectorLength };
}

/** 可信度达标的关键点位置，没检测到或者不可信时返回 null。 */
export function getConfidentKeypoint(
  pose: Pose,
  keypointIndex: number,
  minimumConfidence: number,
): Point | null {
  const observation = pose[keypointIndex];
  if (!observation || observation.confidence < minimumConfidence) {
    return null;
  }
  return { x: observation.x, y: observation.y };
}

function getLandmarkPosition(
  pose: Pose,
  landmarkName: LandmarkName,
  minimumConfidence: number,
): Point | null {
  if (landmarkName === 'ShoulderMidpoint' || landmarkName === 'HipMidpoint') {
    const isShoulderMidpoint = landmarkName === 'ShoulderMidpoint';
    const first = getConfidentKeypoint(
      pose,
      isShoulderMidpoint ? KeypointIndex.LeftShoulder : KeypointIndex.LeftHip,
      minimumConfidence,
    );
    const second = getConfidentKeypoint(
      pose,
      isShoulderMidpoint ? KeypointIndex.RightShoulder : KeypointIndex.RightHip,
      minimumConfidence,
    );
    return first && second ? midpointBetween(first, second) : null;
  }
  return getConfidentKeypoint(pose, KeypointIndex[landmarkName], minimumConfidence);
}

export function getShoulderMidpoint(pose: Pose, minimumConfidence: number): Point | null {
  return getLandmarkPosition(pose, 'ShoulderMidpoint', minimumConfidence);
}

export function getBoneEnds(pose: Pose, minimumConfidence: number): BoneEnds {
  const boneEnds = {} as Record<BoneName, readonly [Point, Point] | null>;
  BONE_NAMES.forEach((boneName) => {
    const [startLandmarkName, endLandmarkName] = BONE_LANDMARK_NAMES[boneName];
    const start = getLandmarkPosition(pose, startLandmarkName, minimumConfidence);
    const end = getLandmarkPosition(pose, endLandmarkName, minimumConfidence);
    boneEnds[boneName] = start && end ? [start, end] : null;
  });
  return boneEnds;
}

interface BoneEntry {
  direction: Point | null;
  lengthRatio: number | null;
}

/**
 * 一套姿势里每根骨头的朝向和在画面里的长度比例。
 * 朝向是从起点指向终点的单位向量；比例是骨头长度除以这套姿势自己的肩宽。
 * 模板只保存这两样，所以姿势和人的高矮、站在哪里都无关。
 */
export function deriveBoneLayout(pose: Pose, minimumConfidence: number): BoneLayout {
  const boneEnds = getBoneEnds(pose, minimumConfidence);
  const shoulderEnds = boneEnds[BoneName.Shoulders];
  const shoulderLength = shoulderEnds ? distanceBetween(shoulderEnds[0], shoulderEnds[1]) : 0;
  const hasMeasurableShoulders = shoulderLength >= MINIMUM_UNIT_VECTOR_LENGTH;
  const boneEntries = {} as Record<BoneName, BoneEntry>;
  BONE_NAMES.forEach((boneName) => {
    const boneEnd = boneEnds[boneName];
    if (!boneEnd) {
      boneEntries[boneName] = { direction: null, lengthRatio: null };
      return;
    }
    const boneVector = subtractPoints(boneEnd[1], boneEnd[0]);
    boneEntries[boneName] = {
      direction: toUnitVector(boneVector),
      lengthRatio: hasMeasurableShoulders
        ? Math.hypot(boneVector.x, boneVector.y) / shoulderLength
        : null,
    };
  });
  const directions = {} as Record<BoneName, Point | null>;
  const lengthRatios = {} as Record<BoneName, number | null>;
  BONE_NAMES.forEach((boneName) => {
    directions[boneName] = boneEntries[boneName].direction;
    lengthRatios[boneName] = boneEntries[boneName].lengthRatio;
  });
  return { directions, lengthRatios };
}

/** 左右镜像：以肩部中点（没有就用髋部中点或鼻子）为轴翻转，并互换左右关键点。 */
export function mirrorPose(pose: Pose, minimumConfidence: number): Pose {
  const shoulderMidpoint = getLandmarkPosition(pose, 'ShoulderMidpoint', minimumConfidence);
  const hipMidpoint = getLandmarkPosition(pose, 'HipMidpoint', minimumConfidence);
  const nose = getLandmarkPosition(pose, 'Nose', minimumConfidence);
  const mirrorAxisX = shoulderMidpoint?.x ?? hipMidpoint?.x ?? nose?.x ?? 0;

  const flippedPose: Pose = KEYPOINT_NAMES.map((_keypointName, keypointIndex) => {
    const observation = pose[keypointIndex];
    return { ...observation, x: 2 * mirrorAxisX - observation.x };
  });
  return swapPoseSides(flippedPose);
}

/**
 * 只互换左右关键点，坐标不动。检测器把「左」标在画面左侧时会用到：
 * 被拍的人面向镜头，他的左边在画面右侧，直接照搬就会把左手说成右手。
 */
export function swapPoseSides(pose: Pose): Pose {
  return KEYPOINT_NAMES.map((keypointName) => {
    const swappedKeypointName = MIRRORED_KEYPOINT_NAMES[keypointName];
    return pose[KeypointIndex[swappedKeypointName]];
  });
}

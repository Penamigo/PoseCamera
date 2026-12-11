import { TYPICAL_BONE_LENGTH_RATIOS } from '../bodyMeasurements';
import {
  BoneName,
  KEYPOINT_NAMES,
  type KeypointName,
  type Pose,
} from '../poseModel';

export type KeypointPositions = Partial<Record<KeypointName, readonly [number, number]>>;

type Vector2 = readonly [number, number];

function addVectors(first: Vector2, second: Vector2): Vector2 {
  return [first[0] + second[0], first[1] + second[1]];
}

function scaleVector(vector: Vector2, factor: number): Vector2 {
  return [vector[0] * factor, vector[1] * factor];
}

/** 用「关键点名: [x, y]」造一个姿势，没写的点可信度为 0。 */
export function buildPose(positions: KeypointPositions, confidence = 1): Pose {
  return KEYPOINT_NAMES.map((keypointName) => {
    const position = positions[keypointName];
    return position
      ? { x: position[0], y: position[1], confidence }
      : { x: 0, y: 0, confidence: 0 };
  });
}

/** 整体缩放并平移一个姿势，相当于换了身高或者站的位置。 */
export function transformPose(
  pose: Pose,
  scale: number,
  offsetX = 0,
  offsetY = 0,
): Pose {
  return pose.map((observation) => ({
    ...observation,
    x: observation.x * scale + offsetX,
    y: observation.y * scale + offsetY,
  }));
}

/** 改动几个关键点的位置，其余保持不变。 */
export function overrideKeypoints(pose: Pose, overrides: KeypointPositions): Pose {
  return pose.map((observation, keypointIndex) => {
    const position = overrides[KEYPOINT_NAMES[keypointIndex]];
    return position
      ? { x: position[0], y: position[1], confidence: observation.confidence || 1 }
      : observation;
  });
}

/** 把几个关键点标成没检测到。 */
export function hideKeypoints(pose: Pose, keypointNames: readonly KeypointName[]): Pose {
  return pose.map((observation, keypointIndex) =>
    keypointNames.includes(KEYPOINT_NAMES[keypointIndex])
      ? { ...observation, confidence: 0 }
      : observation,
  );
}

export interface StandingPersonSpec {
  shoulderMidpoint: readonly [number, number];
  shoulderWidth: number;
  boneLengthRatios?: Readonly<Record<BoneName, number>>;
  /** 整条手臂的方向：从肩出发，x 向右、y 向下。 */
  leftArmDirection?: Vector2;
  rightArmDirection?: Vector2;
}

const ARM_OUTWARD_PROPORTION = 0.25;
const ARM_DOWNWARD_PROPORTION = Math.sqrt(1 - ARM_OUTWARD_PROPORTION ** 2);
/** 默认的手臂方向：向下并略向身体外侧。 */
const DEFAULT_LEFT_ARM_DIRECTION: Vector2 = [
  -ARM_OUTWARD_PROPORTION,
  ARM_DOWNWARD_PROPORTION,
];
const DEFAULT_RIGHT_ARM_DIRECTION: Vector2 = [
  ARM_OUTWARD_PROPORTION,
  ARM_DOWNWARD_PROPORTION,
];

/**
 * 造一个正面站立的人：双腿垂直向下，手臂按给定方向伸直。
 * 各根骨头的长度默认取典型比例。
 */
export function buildStandingPerson(spec: StandingPersonSpec): Pose {
  const boneLengthRatios = { ...TYPICAL_BONE_LENGTH_RATIOS, ...spec.boneLengthRatios };
  const [shoulderMidX, shoulderY] = spec.shoulderMidpoint;
  const getBoneLength = (boneName: BoneName): number =>
    boneLengthRatios[boneName] * spec.shoulderWidth;
  const halfShoulderWidth = spec.shoulderWidth / 2;
  const halfHipWidth = getBoneLength(BoneName.Hips) / 2;
  const hipY = shoulderY + getBoneLength(BoneName.Torso);
  const kneeY = hipY + getBoneLength(BoneName.LeftThigh);
  const ankleY = kneeY + getBoneLength(BoneName.LeftShin);
  const leftHipX = shoulderMidX - halfHipWidth;
  const rightHipX = shoulderMidX + halfHipWidth;

  const buildArm = (shoulderX: number, direction: Vector2) => {
    const shoulder: Vector2 = [shoulderX, shoulderY];
    const upperArmVector = scaleVector(direction, getBoneLength(BoneName.LeftUpperArm));
    const forearmVector = scaleVector(direction, getBoneLength(BoneName.LeftForearm));
    const elbow = addVectors(shoulder, upperArmVector);
    return { elbow, wrist: addVectors(elbow, forearmVector) };
  };
  const leftArm = buildArm(
    shoulderMidX - halfShoulderWidth,
    spec.leftArmDirection ?? DEFAULT_LEFT_ARM_DIRECTION,
  );
  const rightArm = buildArm(
    shoulderMidX + halfShoulderWidth,
    spec.rightArmDirection ?? DEFAULT_RIGHT_ARM_DIRECTION,
  );

  return buildPose({
    Nose: [shoulderMidX, shoulderY - getBoneLength(BoneName.Neck)],
    LeftShoulder: [shoulderMidX - halfShoulderWidth, shoulderY],
    RightShoulder: [shoulderMidX + halfShoulderWidth, shoulderY],
    LeftElbow: leftArm.elbow,
    RightElbow: rightArm.elbow,
    LeftWrist: leftArm.wrist,
    RightWrist: rightArm.wrist,
    LeftHip: [leftHipX, hipY],
    RightHip: [rightHipX, hipY],
    LeftKnee: [leftHipX, kneeY],
    RightKnee: [rightHipX, kneeY],
    LeftAnkle: [leftHipX, ankleY],
    RightAnkle: [rightHipX, ankleY],
  });
}

import type { GhostPose } from './ghostPose';
import {
  KeypointIndex,
  type Point,
  addPoints,
  distanceBetween,
  midpointBetween,
  scalePoint,
  subtractPoints,
  toUnitVector,
} from './poseModel';

/** 人形剪影里的一笔：两端是圆头的粗线。 */
export interface SilhouetteStroke {
  kind: 'stroke';
  start: Point;
  end: Point;
  width: number;
}

export interface SilhouetteCircle {
  kind: 'circle';
  center: Point;
  radius: number;
}

/** 填充的多边形。cornerWidth 是描边的粗细，用圆角把尖角磨圆。 */
export interface SilhouettePolygon {
  kind: 'polygon';
  points: readonly Point[];
  cornerWidth: number;
}

export type SilhouetteShape = SilhouetteStroke | SilhouetteCircle | SilhouettePolygon;

/** 人形剪影的一块，比如左前臂连同左手。部位按从后到前的顺序排列。 */
export interface SilhouettePart {
  name: string;
  /** 着色时看的关节，取其中偏差最大的那个。 */
  keypointIndices: readonly number[];
  shapes: readonly SilhouetteShape[];
}

/** 下面这些比例都以肩宽为 1，取成年人的常见体型。 */
const NECK_WIDTH_RATIO = 0.3;
const HEAD_RADIUS_TO_NECK_LENGTH = 0.42;
const HEAD_CENTER_OFFSET_RATIO = 0.9;
const TORSO_CORNER_WIDTH_RATIO = 0.14;
const PELVIS_WIDTH_RATIO = 0.3;
const CHEST_WIDTH_RATIO = 0.34;
const UPPER_ARM_WIDTH_RATIO = 0.24;
const FOREARM_WIDTH_RATIO = 0.2;
const HAND_RADIUS_RATIO = 0.105;
const THIGH_WIDTH_RATIO = 0.36;
const SHIN_WIDTH_RATIO = 0.27;
const FOOT_RADIUS_RATIO = 0.12;

const LEG_BONES = [
  {
    side: 'left',
    hip: KeypointIndex.LeftHip,
    knee: KeypointIndex.LeftKnee,
    ankle: KeypointIndex.LeftAnkle,
  },
  {
    side: 'right',
    hip: KeypointIndex.RightHip,
    knee: KeypointIndex.RightKnee,
    ankle: KeypointIndex.RightAnkle,
  },
] as const;

const ARM_BONES = [
  {
    side: 'left',
    shoulder: KeypointIndex.LeftShoulder,
    elbow: KeypointIndex.LeftElbow,
    wrist: KeypointIndex.LeftWrist,
  },
  {
    side: 'right',
    shoulder: KeypointIndex.RightShoulder,
    elbow: KeypointIndex.RightElbow,
    wrist: KeypointIndex.RightWrist,
  },
] as const;

function buildStrokeShapes(
  start: Point | null,
  end: Point | null,
  width: number,
): SilhouetteShape[] {
  return start && end ? [{ kind: 'stroke', start, end, width }] : [];
}

function buildCircleShapes(center: Point | null, radius: number): SilhouetteShape[] {
  return center ? [{ kind: 'circle', center, radius }] : [];
}

/**
 * 把引导小人的关节换成一块块半透明的人形剪影。部位按从后到前的顺序排好，
 * 每块标出按哪些关节的偏差着色。肩宽用来把各部位的粗细换算成画面上的长度。
 */
export function buildSilhouette(ghost: GhostPose, shoulderWidth: number): SilhouettePart[] {
  if (!(shoulderWidth > 0)) {
    return [];
  }
  const getJoint = (keypointIndex: number): Point | null => ghost.joints[keypointIndex] ?? null;
  const widthOf = (ratio: number): number => ratio * shoulderWidth;
  const parts: SilhouettePart[] = [];

  LEG_BONES.forEach(({ side, hip, knee, ankle }) => {
    const hipJoint = getJoint(hip);
    const kneeJoint = getJoint(knee);
    const ankleJoint = getJoint(ankle);
    const thighShapes = buildStrokeShapes(hipJoint, kneeJoint, widthOf(THIGH_WIDTH_RATIO));
    if (thighShapes.length > 0) {
      parts.push({ name: `${side}Thigh`, keypointIndices: [hip, knee], shapes: thighShapes });
    }
    const shinShapes = [
      ...buildStrokeShapes(kneeJoint, ankleJoint, widthOf(SHIN_WIDTH_RATIO)),
      ...buildCircleShapes(ankleJoint, widthOf(FOOT_RADIUS_RATIO)),
    ];
    if (shinShapes.length > 0) {
      parts.push({ name: `${side}Shin`, keypointIndices: [knee, ankle], shapes: shinShapes });
    }
  });

  const leftShoulder = getJoint(KeypointIndex.LeftShoulder);
  const rightShoulder = getJoint(KeypointIndex.RightShoulder);
  const leftHip = getJoint(KeypointIndex.LeftHip);
  const rightHip = getJoint(KeypointIndex.RightHip);
  if (leftShoulder && rightShoulder && leftHip && rightHip) {
    parts.push({
      name: 'torso',
      keypointIndices: [
        KeypointIndex.LeftShoulder,
        KeypointIndex.RightShoulder,
        KeypointIndex.LeftHip,
        KeypointIndex.RightHip,
      ],
      shapes: [
        {
          kind: 'polygon',
          points: [leftShoulder, rightShoulder, rightHip, leftHip],
          cornerWidth: widthOf(TORSO_CORNER_WIDTH_RATIO),
        },
        { kind: 'stroke', start: leftHip, end: rightHip, width: widthOf(PELVIS_WIDTH_RATIO) },
      ],
    });
  } else if (leftShoulder && rightShoulder) {
    // 上半身模板没有髋部，只画一条圆肩，看上去像个半身像。
    parts.push({
      name: 'chest',
      keypointIndices: [KeypointIndex.LeftShoulder, KeypointIndex.RightShoulder],
      shapes: buildStrokeShapes(leftShoulder, rightShoulder, widthOf(CHEST_WIDTH_RATIO)),
    });
  }

  ARM_BONES.forEach(({ side, shoulder, elbow, wrist }) => {
    const shoulderJoint = getJoint(shoulder);
    const elbowJoint = getJoint(elbow);
    const wristJoint = getJoint(wrist);
    const upperArmShapes = buildStrokeShapes(
      shoulderJoint,
      elbowJoint,
      widthOf(UPPER_ARM_WIDTH_RATIO),
    );
    if (upperArmShapes.length > 0) {
      parts.push({
        name: `${side}UpperArm`,
        keypointIndices: [shoulder, elbow],
        shapes: upperArmShapes,
      });
    }
    const forearmShapes = [
      ...buildStrokeShapes(elbowJoint, wristJoint, widthOf(FOREARM_WIDTH_RATIO)),
      ...buildCircleShapes(wristJoint, widthOf(HAND_RADIUS_RATIO)),
    ];
    if (forearmShapes.length > 0) {
      parts.push({
        name: `${side}Forearm`,
        keypointIndices: [elbow, wrist],
        shapes: forearmShapes,
      });
    }
  });

  const nose = getJoint(KeypointIndex.Nose);
  const shoulderMidpoint =
    leftShoulder && rightShoulder ? midpointBetween(leftShoulder, rightShoulder) : null;
  if (nose && shoulderMidpoint) {
    const neckDirection = toUnitVector(subtractPoints(nose, shoulderMidpoint));
    if (neckDirection) {
      const neckLength = distanceBetween(nose, shoulderMidpoint);
      const headRadius = neckLength * HEAD_RADIUS_TO_NECK_LENGTH;
      const headCenter = addPoints(
        nose,
        scalePoint(neckDirection, headRadius * HEAD_CENTER_OFFSET_RATIO),
      );
      parts.push({
        name: 'neck',
        keypointIndices: [KeypointIndex.Nose],
        shapes: buildStrokeShapes(shoulderMidpoint, nose, widthOf(NECK_WIDTH_RATIO)),
      });
      parts.push({
        name: 'head',
        keypointIndices: [KeypointIndex.Nose],
        shapes: [{ kind: 'circle', center: headCenter, radius: headRadius }],
      });
    }
  }
  return parts;
}

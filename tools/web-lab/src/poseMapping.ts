import {
  KeypointIndex,
  swapPoseSides,
  type Point,
  type Pose,
  type PoseTemplate,
} from '../../../src/core';
import type { Framing } from '../../../src/core/poseTemplate';

/** MediaPipe 姿态检测的 33 个点里，和引擎 17 个关键点对应的下标，顺序同 KeypointIndex。 */
const BLAZEPOSE_INDEX_FOR_KEYPOINT: readonly number[] = [
  0, 2, 5, 7, 8, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28,
];

const LOWER_BODY_KEYPOINT_INDICES: readonly number[] = [
  KeypointIndex.LeftHip,
  KeypointIndex.RightHip,
  KeypointIndex.LeftKnee,
  KeypointIndex.RightKnee,
  KeypointIndex.LeftAnkle,
  KeypointIndex.RightAnkle,
];

const MINIMUM_CONFIDENCE_FOR_TEMPLATE = 0.3;

/** MediaPipe 给出的一个点：x、y 是相对画面宽高的比例，visibility 是这个点看得见的概率。 */
export interface DetectedLandmark {
  x: number;
  y: number;
  visibility?: number;
}

export interface PoseMappingOptions {
  /** 把画面里的比例坐标换算成引擎坐标（以画布高度为 1 个单位）。 */
  toEnginePoint: (imageX: number, imageY: number) => Point;
  /** 检测器把「左」标在画面左侧时为 true：被拍的人面向镜头，他的左边在画面右侧。 */
  doesDetectorNameImageLeft: boolean;
}

function clampToUnitInterval(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** 把 MediaPipe 的一帧检测结果换成引擎认的姿势。没有返回的点按没检测到处理。 */
export function mapDetectedLandmarksToPose(
  landmarks: readonly DetectedLandmark[],
  options: PoseMappingOptions,
): Pose {
  const poseInDetectorSides = BLAZEPOSE_INDEX_FOR_KEYPOINT.map((landmarkIndex) => {
    const landmark = landmarks[landmarkIndex];
    if (!landmark) {
      return { x: 0, y: 0, confidence: 0 };
    }
    const enginePoint = options.toEnginePoint(landmark.x, landmark.y);
    return { ...enginePoint, confidence: clampToUnitInterval(landmark.visibility ?? 1) };
  });
  return options.doesDetectorNameImageLeft
    ? swapPoseSides(poseInDetectorSides)
    : poseInDetectorSides;
}

/** 把此刻的姿势存成模板。看不清下半身就做成上半身模板，这样腿怎么放都不扣分。 */
export function createTemplateFromPose(
  id: string,
  name: string,
  pose: Pose,
  sceneIds: readonly string[] = [],
): PoseTemplate {
  const isLowerBodyVisible = LOWER_BODY_KEYPOINT_INDICES.every(
    (keypointIndex) => pose[keypointIndex].confidence >= MINIMUM_CONFIDENCE_FOR_TEMPLATE,
  );
  return {
    id,
    name,
    sceneIds,
    framing: isLowerBodyVisible ? 'full' : 'upper',
    keypoints: pose.map((observation, keypointIndex) =>
      !isLowerBodyVisible && LOWER_BODY_KEYPOINT_INDICES.includes(keypointIndex)
        ? { ...observation, confidence: 0 }
        : observation,
    ),
  };
}

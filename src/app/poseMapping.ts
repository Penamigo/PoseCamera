import {
  KeypointIndex,
  type Point,
  type Pose,
  type PoseTemplate,
} from '../core';

const KEYPOINT_COUNT = 17;
const MINIMUM_CONFIDENCE_FOR_TEMPLATE = 0.3;

const LOWER_BODY_KEYPOINT_INDICES: readonly number[] = [
  KeypointIndex.LeftHip,
  KeypointIndex.RightHip,
  KeypointIndex.LeftKnee,
  KeypointIndex.RightKnee,
  KeypointIndex.LeftAnkle,
  KeypointIndex.RightAnkle,
];

/** 原生模块交来的一个关键点：x、y 相对画面宽高（左上角为原点，0 到 1），visibility 是可信度。 */
export interface DetectedLandmark {
  x: number;
  y: number;
  visibility?: number;
}

/** 把一帧检测结果换成引擎认的姿势。点数不对按没检测到人处理。 */
export function mapLandmarksToPose(
  landmarks: readonly DetectedLandmark[] | null,
  toEnginePoint: (imageX: number, imageY: number) => Point,
): Pose | null {
  if (!landmarks || landmarks.length !== KEYPOINT_COUNT) {
    return null;
  }
  return landmarks.map((landmark) => {
    const enginePoint = toEnginePoint(landmark.x, landmark.y);
    const confidence = Math.min(1, Math.max(0, landmark.visibility ?? 1));
    return { ...enginePoint, confidence };
  });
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

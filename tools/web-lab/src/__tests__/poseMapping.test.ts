import { buildStandingPerson, hideKeypoints } from '../../../../src/core/testing/testPoseBuilder';
import { KeypointIndex, type Point } from '../../../../src/core';
import {
  createTemplateFromPose,
  mapDetectedLandmarksToPose,
  type DetectedLandmark,
} from '../poseMapping';

const identityMapping = { toEnginePoint: (x: number, y: number): Point => ({ x, y }) };

/** 造 33 个 MediaPipe 的点，x 就用它自己的下标，方便看出谁被映射到了哪里。 */
function buildDetectedLandmarks(visibility = 1): DetectedLandmark[] {
  return Array.from({ length: 33 }, (_unused, landmarkIndex) => ({
    x: landmarkIndex,
    y: landmarkIndex / 100,
    visibility,
  }));
}

describe('mapDetectedLandmarksToPose', () => {
  it('把 33 个点里对应的 17 个按引擎的顺序排好', () => {
    const pose = mapDetectedLandmarksToPose(buildDetectedLandmarks(), {
      ...identityMapping,
      doesDetectorNameImageLeft: false,
    });

    // MediaPipe 的下标：鼻 0、左眼 2、右眼 5、左肩 11、右肩 12、左髋 23、右脚踝 28。
    expect(pose[KeypointIndex.Nose].x).toBe(0);
    expect(pose[KeypointIndex.LeftEye].x).toBe(2);
    expect(pose[KeypointIndex.RightEye].x).toBe(5);
    expect(pose[KeypointIndex.LeftEar].x).toBe(7);
    expect(pose[KeypointIndex.LeftShoulder].x).toBe(11);
    expect(pose[KeypointIndex.RightShoulder].x).toBe(12);
    expect(pose[KeypointIndex.LeftElbow].x).toBe(13);
    expect(pose[KeypointIndex.RightWrist].x).toBe(16);
    expect(pose[KeypointIndex.LeftHip].x).toBe(23);
    expect(pose[KeypointIndex.RightKnee].x).toBe(26);
    expect(pose[KeypointIndex.LeftAnkle].x).toBe(27);
    expect(pose[KeypointIndex.RightAnkle].x).toBe(28);
    expect(pose).toHaveLength(17);
  });

  it('用给定的函数换算坐标，visibility 当作可信度并限制在 0 到 1', () => {
    const landmarks = buildDetectedLandmarks();
    landmarks[0].visibility = 1.7;
    landmarks[11].visibility = -0.2;

    const pose = mapDetectedLandmarksToPose(landmarks, {
      toEnginePoint: (x, y) => ({ x: x * 10, y: y * 100 }),
      doesDetectorNameImageLeft: false,
    });

    expect(pose[KeypointIndex.Nose]).toEqual({ x: 0, y: 0, confidence: 1 });
    expect(pose[KeypointIndex.LeftShoulder]).toEqual({
      x: 110,
      y: expect.closeTo(11, 5),
      confidence: 0,
    });
    expect(pose[KeypointIndex.RightShoulder].confidence).toBe(1);
  });

  it('检测器没给出的点按没检测到处理', () => {
    // 只给 MediaPipe 的 0 到 12 号点：右肩（12 号）在，左肘（13 号）不在。
    const pose = mapDetectedLandmarksToPose(buildDetectedLandmarks().slice(0, 13), {
      ...identityMapping,
      doesDetectorNameImageLeft: false,
    });

    expect(pose[KeypointIndex.RightShoulder]).toEqual({ x: 12, y: 0.12, confidence: 1 });
    expect(pose[KeypointIndex.LeftElbow]).toEqual({ x: 0, y: 0, confidence: 0 });
    expect(pose[KeypointIndex.LeftAnkle].confidence).toBe(0);
  });

  it('检测器把左标在画面左侧时，互换左右，让「左」指的是本人的左边', () => {
    const landmarks = buildDetectedLandmarks();

    const pose = mapDetectedLandmarksToPose(landmarks, {
      ...identityMapping,
      doesDetectorNameImageLeft: true,
    });

    // MediaPipe 的 11 号是 left_shoulder，交换后它成了引擎的右肩。
    expect(pose[KeypointIndex.RightShoulder].x).toBe(11);
    expect(pose[KeypointIndex.LeftShoulder].x).toBe(12);
    expect(pose[KeypointIndex.LeftWrist].x).toBe(16);
    expect(pose[KeypointIndex.Nose].x).toBe(0);
  });
});

describe('createTemplateFromPose', () => {
  it('全身都看得见时做成全身模板', () => {
    const pose = buildStandingPerson({ shoulderMidpoint: [0.25, 0.25], shoulderWidth: 0.12 });

    const template = createTemplateFromPose('standing', '站立', pose);

    expect(template.framing).toBe('full');
    expect(template.keypoints).toEqual(pose);
  });

  it('只要有一条腿看不清，就做成上半身模板，并把下半身的点标成看不见', () => {
    const standingPerson = buildStandingPerson({
      shoulderMidpoint: [0.25, 0.25],
      shoulderWidth: 0.12,
    });
    const poseWithOneKneeHidden = hideKeypoints(standingPerson, ['RightKnee']);

    const template = createTemplateFromPose('selfie', '自拍', poseWithOneKneeHidden);

    expect(template.framing).toBe('upper');
    expect(template.keypoints[KeypointIndex.LeftHip].confidence).toBe(0);
    expect(template.keypoints[KeypointIndex.LeftAnkle].confidence).toBe(0);
    expect(template.keypoints[KeypointIndex.LeftWrist].confidence).toBe(1);
    // 只改模板，不改传进来的这一帧。
    expect(poseWithOneKneeHidden[KeypointIndex.LeftAnkle].confidence).toBe(1);
  });
});

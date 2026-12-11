import {
  createBodyMeasurements,
  updateBodyMeasurements,
} from '../bodyMeasurements';
import { JOINT_WEIGHTS, evaluateTemplateMatch } from '../matching';
import {
  KEYPOINT_NAMES,
  KeypointIndex,
  getShoulderMidpoint,
  mirrorPose,
  type Point,
  type Pose,
} from '../poseModel';
import type { PoseTemplate } from '../poseTemplate';
import {
  buildStandingPerson,
  hideKeypoints,
  overrideKeypoints,
  transformPose,
} from '../testing/testPoseBuilder';

const MATCH_OPTIONS = { minimumConfidence: 0.3, errorTolerance: 0.35 };
const MEASUREMENT_OPTIONS = {
  minimumConfidence: 0.3,
  shoulderWidthHalfLifeSeconds: 3,
  boneLengthRatioHalfLifeSeconds: 30,
};

const LOWER_BODY_KEYPOINT_NAMES = [
  'LeftHip',
  'RightHip',
  'LeftKnee',
  'RightKnee',
  'LeftAnkle',
  'RightAnkle',
] as const;

const templatePerson = buildStandingPerson({
  shoulderMidpoint: [0.28, 0.3],
  shoulderWidth: 0.2,
});

function buildTemplate(keypoints: Pose, framing: PoseTemplate['framing'] = 'full'): PoseTemplate {
  return { id: 'test-template', name: '测试姿势', sceneIds: [], framing, keypoints };
}

function evaluate(livePose: Pose, template: PoseTemplate) {
  const measurements = updateBodyMeasurements(
    createBodyMeasurements(),
    livePose,
    0,
    MEASUREMENT_OPTIONS,
  );
  const shoulderMidpoint = getShoulderMidpoint(livePose, MATCH_OPTIONS.minimumConfidence) as Point;
  return evaluateTemplateMatch(livePose, template, measurements, shoulderMidpoint, MATCH_OPTIONS);
}

describe('evaluateTemplateMatch', () => {
  it('同一个姿势，人更高更靠边，也得满分', () => {
    const biggerPerson = transformPose(templatePerson, 1.5, 0.1, 0.2);

    const match = evaluate(biggerPerson, buildTemplate(templatePerson));

    expect(match.original.score).toBeCloseTo(100);
    expect(match.original.jointErrors[KeypointIndex.RightWrist]).toBeCloseTo(0);
  });

  it('同一个姿势，手臂比模板里长，也得满分', () => {
    const longArmedPerson = buildStandingPerson({
      shoulderMidpoint: [0.28, 0.3],
      shoulderWidth: 0.2,
      boneLengthRatios: {
        shoulders: 1,
        hips: 0.55,
        torso: 1.16,
        neck: 0.7,
        leftUpperArm: 0.9,
        leftForearm: 0.7,
        rightUpperArm: 0.9,
        rightForearm: 0.7,
        leftThigh: 0.98,
        leftShin: 0.98,
        rightThigh: 0.98,
        rightShin: 0.98,
      },
    });

    const match = evaluate(longArmedPerson, buildTemplate(templatePerson));

    expect(match.original.score).toBeCloseTo(100);
  });

  it('手臂折回身前、在画面里被透视缩短的姿势，也能得满分', () => {
    // 真人拍照时手臂经常朝向镜头（托腮、双手交叠），这时前臂在画面里很短。
    const rightElbow = templatePerson[KeypointIndex.RightElbow];
    const leftElbow = templatePerson[KeypointIndex.LeftElbow];
    const foldedArmsPerson = overrideKeypoints(templatePerson, {
      RightWrist: [rightElbow.x - 0.04, rightElbow.y + 0.04],
      LeftWrist: [leftElbow.x + 0.05, leftElbow.y + 0.03],
    });

    const match = evaluate(foldedArmsPerson, buildTemplate(foldedArmsPerson));

    expect(match.original.score).toBeCloseTo(100);
  });

  it('举起一只手后分数掉到自动拍照线以下，错得最多的就是这只手', () => {
    const raisedArmPerson = buildStandingPerson({
      shoulderMidpoint: [0.28, 0.3],
      shoulderWidth: 0.2,
      rightArmDirection: [0.6, -0.8],
    });

    const match = evaluate(raisedArmPerson, buildTemplate(templatePerson));

    expect(match.original.score).toBeLessThan(90);
    expect(match.original.jointErrors[KeypointIndex.RightWrist]).toBeGreaterThan(
      MATCH_OPTIONS.errorTolerance,
    );
    expect(match.original.jointErrors[KeypointIndex.RightElbow]).toBeGreaterThan(
      MATCH_OPTIONS.errorTolerance,
    );
    expect(match.original.jointErrors[KeypointIndex.LeftWrist]).toBeCloseTo(0);
    expect(match.original.jointErrors[KeypointIndex.Nose]).toBeCloseTo(0);
  });

  it('换一只手做同一个姿势，按镜像比对得满分', () => {
    const mirroredPerson = mirrorPose(templatePerson, MATCH_OPTIONS.minimumConfidence);

    const match = evaluate(mirroredPerson, buildTemplate(templatePerson));

    expect(match.mirrored.score).toBeCloseTo(100);
    expect(match.original.score).toBeLessThan(100);
  });

  it('上半身模板不看腿，腿怎么放都不影响分数', () => {
    const upperBodyTemplate = buildTemplate(
      hideKeypoints(templatePerson, LOWER_BODY_KEYPOINT_NAMES),
      'upper',
    );
    const crossedLegsPerson = overrideKeypoints(templatePerson, {
      LeftKnee: [0.33, 0.75],
      LeftAnkle: [0.2, 0.9],
      RightKnee: [0.23, 0.76],
      RightAnkle: [0.36, 0.93],
    });

    const match = evaluate(crossedLegsPerson, upperBodyTemplate);

    expect(match.original.score).toBeCloseTo(100);
    expect(match.original.jointErrors[KeypointIndex.LeftAnkle]).toBeNull();
  });

  it('模板需要的关节没检测到时扣分', () => {
    const personWithoutWrist = hideKeypoints(templatePerson, ['RightWrist']);

    const match = evaluate(personWithoutWrist, buildTemplate(templatePerson));

    expect(match.original.jointErrors[KeypointIndex.RightWrist]).toBe(Number.POSITIVE_INFINITY);
    expect(match.original.score).toBeLessThan(90);
  });

  it('肩宽还没量到时得 0 分，不会算出 NaN', () => {
    const unmeasuredBody = { ...createBodyMeasurements(), shoulderWidth: 0 };
    const shoulderMidpoint = getShoulderMidpoint(
      templatePerson,
      MATCH_OPTIONS.minimumConfidence,
    ) as Point;

    const match = evaluateTemplateMatch(
      templatePerson,
      buildTemplate(templatePerson),
      unmeasuredBody,
      shoulderMidpoint,
      MATCH_OPTIONS,
    );

    expect(match.original.score).toBe(0);
    expect(match.original.jointErrors.every((jointError) => jointError === null)).toBe(true);
  });

  it('权重表和关键点数量一致', () => {
    expect(JOINT_WEIGHTS).toHaveLength(KEYPOINT_NAMES.length);
  });
});

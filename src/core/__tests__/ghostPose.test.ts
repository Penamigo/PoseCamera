import {
  MAXIMUM_BONE_LENGTH_RATIO_MULTIPLIER,
  TYPICAL_BONE_LENGTH_RATIOS,
  createBodyMeasurements,
  updateBodyMeasurements,
} from '../bodyMeasurements';
import { buildGhostPose } from '../ghostPose';
import {
  BONE_NAMES,
  BoneName,
  KEYPOINT_INDICES,
  KeypointIndex,
  deriveBoneLayout,
  distanceBetween,
  getShoulderMidpoint,
  type Point,
  type Pose,
} from '../poseModel';
import {
  buildStandingPerson,
  hideKeypoints,
  overrideKeypoints,
  transformPose,
} from '../testing/testPoseBuilder';

const MINIMUM_CONFIDENCE = 0.3;
const MEASUREMENT_OPTIONS = {
  minimumConfidence: MINIMUM_CONFIDENCE,
  shoulderWidthHalfLifeSeconds: 3,
  boneLengthRatioHalfLifeSeconds: 30,
};

function buildGhostFor(person: Pose, templateKeypoints: Pose) {
  const measurements = updateBodyMeasurements(
    createBodyMeasurements(),
    person,
    0,
    MEASUREMENT_OPTIONS,
  );
  const shoulderMidpoint = getShoulderMidpoint(person, MINIMUM_CONFIDENCE) as Point;
  return buildGhostPose(
    deriveBoneLayout(templateKeypoints, MINIMUM_CONFIDENCE),
    measurements,
    shoulderMidpoint,
  );
}

function expectJointCloseTo(ghostJoint: Point | null, liveJoint: Point): void {
  expect(ghostJoint).not.toBeNull();
  expect(ghostJoint?.x).toBeCloseTo(liveJoint.x);
  expect(ghostJoint?.y).toBeCloseTo(liveJoint.y);
}

function expectEveryVisibleJointToMatch(ghost: ReturnType<typeof buildGhostFor>, person: Pose) {
  KEYPOINT_INDICES.forEach((keypointIndex) => {
    if (person[keypointIndex].confidence >= MINIMUM_CONFIDENCE) {
      expectJointCloseTo(ghost.joints[keypointIndex], person[keypointIndex]);
    }
  });
}

describe('buildGhostPose', () => {
  const templatePerson = buildStandingPerson({
    shoulderMidpoint: [0.28, 0.3],
    shoulderWidth: 0.2,
  });

  it('模板和本人是同一个姿势时，小人的每个关节都落在本人身上', () => {
    const ghost = buildGhostFor(templatePerson, templatePerson);

    expectEveryVisibleJointToMatch(ghost, templatePerson);
    expect(ghost.bones.map((bone) => bone.name).sort()).toEqual([...BONE_NAMES].sort());
  });

  it('人更高更靠边时，小人跟着放大和移动', () => {
    const biggerPerson = transformPose(templatePerson, 1.5, 0.1, 0.2);

    const ghost = buildGhostFor(biggerPerson, templatePerson);

    expectEveryVisibleJointToMatch(ghost, biggerPerson);
  });

  it('手臂比模板里长的人，小人的手臂也跟着变长', () => {
    const longArmedPerson = buildStandingPerson({
      shoulderMidpoint: [0.28, 0.3],
      shoulderWidth: 0.2,
      boneLengthRatios: {
        ...TYPICAL_BONE_LENGTH_RATIOS,
        [BoneName.LeftUpperArm]: 0.9,
        [BoneName.RightUpperArm]: 0.9,
      },
    });

    const ghost = buildGhostFor(longArmedPerson, templatePerson);

    expectEveryVisibleJointToMatch(ghost, longArmedPerson);
    expect(ghost.joints[KeypointIndex.LeftElbow]?.x).not.toBeCloseTo(
      templatePerson[KeypointIndex.LeftElbow].x,
    );
  });

  it('手臂弯向镜头、在画面里被缩短时，小人的手臂同样缩短，这个姿势才够得着', () => {
    const rightElbow = templatePerson[KeypointIndex.RightElbow];
    const leftElbow = templatePerson[KeypointIndex.LeftElbow];
    // 两只手都折回身前：前臂在画面里只剩一点点长。
    const bentArmPerson = overrideKeypoints(templatePerson, {
      RightWrist: [rightElbow.x - 0.03, rightElbow.y + 0.04],
      LeftWrist: [leftElbow.x + 0.04, leftElbow.y + 0.03],
    });

    const ghost = buildGhostFor(bentArmPerson, bentArmPerson);

    expectEveryVisibleJointToMatch(ghost, bentArmPerson);
    const rightForearm = ghost.bones.find((bone) => bone.name === BoneName.RightForearm);
    expect(rightForearm).toBeDefined();
    expect(rightForearm && distanceBetween(rightForearm.start, rightForearm.end)).toBeCloseTo(0.05);
  });

  it('模板里的人腿比典型长度长、其中一条又朝向镜头时，小人的这条腿按它实际露出的比例缩短', () => {
    // 模板的人大腿是肩宽的 1.3 倍，右腿朝向镜头后在画面里只剩 0.6，也就是露出了不到一半。
    const longLeggedPerson = buildStandingPerson({
      shoulderMidpoint: [0.28, 0.3],
      shoulderWidth: 0.2,
      boneLengthRatios: {
        ...TYPICAL_BONE_LENGTH_RATIOS,
        [BoneName.LeftThigh]: 1.3,
        [BoneName.RightThigh]: 1.3,
      },
    });
    const rightHip = longLeggedPerson[KeypointIndex.RightHip];
    const shinLength =
      longLeggedPerson[KeypointIndex.RightAnkle].y - longLeggedPerson[KeypointIndex.RightKnee].y;
    const steppingTemplate = overrideKeypoints(longLeggedPerson, {
      RightKnee: [rightHip.x, rightHip.y + 0.6 * 0.2],
      RightAnkle: [rightHip.x, rightHip.y + 0.6 * 0.2 + shinLength],
    });
    const typicalLeggedPerson = buildStandingPerson({
      shoulderMidpoint: [0.28, 0.3],
      shoulderWidth: 0.2,
    });

    const ghost = buildGhostFor(typicalLeggedPerson, steppingTemplate);

    const rightThigh = ghost.bones.find((bone) => bone.name === BoneName.RightThigh);
    expect(rightThigh && distanceBetween(rightThigh.start, rightThigh.end)).toBeCloseTo(
      TYPICAL_BONE_LENGTH_RATIOS[BoneName.LeftThigh] * 0.2 * (0.6 / 1.3),
    );
  });

  it('本人有一边的手臂朝向镜头时，小人的这条手臂按另一边量到的完整长度画', () => {
    // 手臂朝向镜头后在画面里只有 0.6 个肩宽，比典型长度还短，光看这一边量不出手臂的真实长度。
    const longArmedPerson = buildStandingPerson({
      shoulderMidpoint: [0.28, 0.3],
      shoulderWidth: 0.2,
      boneLengthRatios: {
        ...TYPICAL_BONE_LENGTH_RATIOS,
        [BoneName.LeftUpperArm]: 0.9,
        [BoneName.RightUpperArm]: 0.9,
      },
    });
    const rightShoulder = longArmedPerson[KeypointIndex.RightShoulder];
    const rightElbow = longArmedPerson[KeypointIndex.RightElbow];
    const rightWrist = longArmedPerson[KeypointIndex.RightWrist];
    const shortenedElbow = {
      x: rightShoulder.x + (rightElbow.x - rightShoulder.x) * (0.6 / 0.9),
      y: rightShoulder.y + (rightElbow.y - rightShoulder.y) * (0.6 / 0.9),
    };
    const personWithArmTowardCamera = overrideKeypoints(longArmedPerson, {
      RightElbow: [shortenedElbow.x, shortenedElbow.y],
      RightWrist: [
        shortenedElbow.x + (rightWrist.x - rightElbow.x),
        shortenedElbow.y + (rightWrist.y - rightElbow.y),
      ],
    });

    const ghost = buildGhostFor(personWithArmTowardCamera, longArmedPerson);

    const rightUpperArm = ghost.bones.find((bone) => bone.name === BoneName.RightUpperArm);
    expect(rightUpperArm && distanceBetween(rightUpperArm.start, rightUpperArm.end)).toBeCloseTo(
      0.9 * 0.2,
    );
  });

  it('模板里一侧的骨头量得离谱地长时，另一侧的小人不会被压得太短', () => {
    // 检测出错时，一条腿可能被量成典型长度的三倍，另一条腿是正常的。
    const leftHip = templatePerson[KeypointIndex.LeftHip];
    const shinLength =
      templatePerson[KeypointIndex.LeftAnkle].y - templatePerson[KeypointIndex.LeftKnee].y;
    const typicalThighRatio = TYPICAL_BONE_LENGTH_RATIOS[BoneName.LeftThigh];
    const misdetectedTemplate = overrideKeypoints(templatePerson, {
      LeftKnee: [leftHip.x, leftHip.y + 3 * typicalThighRatio * 0.2],
      LeftAnkle: [leftHip.x, leftHip.y + 3 * typicalThighRatio * 0.2 + shinLength],
    });

    const ghost = buildGhostFor(templatePerson, misdetectedTemplate);

    const rightThigh = ghost.bones.find((bone) => bone.name === BoneName.RightThigh);
    expect(rightThigh && distanceBetween(rightThigh.start, rightThigh.end)).toBeCloseTo(
      (typicalThighRatio * 0.2) / MAXIMUM_BONE_LENGTH_RATIO_MULTIPLIER,
    );
    // 量错的那条腿自己，小人的长度不超过本人的完整长度。
    const leftThigh = ghost.bones.find((bone) => bone.name === BoneName.LeftThigh);
    expect(leftThigh && distanceBetween(leftThigh.start, leftThigh.end)).toBeCloseTo(
      typicalThighRatio * 0.2,
    );
  });

  it('模板里的人侧着身、肩宽变窄时，小人的肩也跟着变窄', () => {
    const sidewaysPerson = overrideKeypoints(templatePerson, {
      LeftShoulder: [0.27, 0.3],
      RightShoulder: [0.29, 0.3],
    });

    const ghost = buildGhostFor(sidewaysPerson, sidewaysPerson);

    expectJointCloseTo(
      ghost.joints[KeypointIndex.LeftShoulder],
      sidewaysPerson[KeypointIndex.LeftShoulder],
    );
    expectJointCloseTo(
      ghost.joints[KeypointIndex.RightShoulder],
      sidewaysPerson[KeypointIndex.RightShoulder],
    );
  });

  it('模板里看不见的腿不画，对应关节为空', () => {
    const upperBodyTemplate = hideKeypoints(templatePerson, [
      'LeftHip',
      'RightHip',
      'LeftKnee',
      'RightKnee',
      'LeftAnkle',
      'RightAnkle',
    ]);

    const ghost = buildGhostFor(templatePerson, upperBodyTemplate);

    expect(ghost.joints[KeypointIndex.LeftAnkle]).toBeNull();
    expect(ghost.joints[KeypointIndex.LeftHip]).toBeNull();
    expect(ghost.joints[KeypointIndex.LeftWrist]).not.toBeNull();
    expect(ghost.bones.map((bone) => bone.name)).not.toContain(BoneName.LeftThigh);
    expect(ghost.bones.map((bone) => bone.name)).toContain(BoneName.LeftForearm);
  });
});

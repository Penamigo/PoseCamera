import {
  createBodyMeasurements,
  TYPICAL_BONE_LENGTH_RATIOS,
  updateBodyMeasurements,
  type BodyMeasurementOptions,
} from '../bodyMeasurements';
import { BoneName, KeypointIndex } from '../poseModel';
import {
  buildPose,
  buildStandingPerson,
  overrideKeypoints,
} from '../testing/testPoseBuilder';

const OPTIONS: BodyMeasurementOptions = {
  minimumConfidence: 0.3,
  shoulderWidthHalfLifeSeconds: 3,
  boneLengthRatioHalfLifeSeconds: 30,
};

const LONG_ARM_RATIOS = {
  ...TYPICAL_BONE_LENGTH_RATIOS,
  [BoneName.LeftUpperArm]: 0.9,
  [BoneName.RightUpperArm]: 0.9,
  [BoneName.LeftForearm]: 0.7,
  [BoneName.RightForearm]: 0.7,
};

describe('updateBodyMeasurements', () => {
  it('第一帧就量到肩宽', () => {
    const person = buildStandingPerson({ shoulderMidpoint: [0.28, 0.3], shoulderWidth: 0.2 });

    const measurements = updateBodyMeasurements(createBodyMeasurements(), person, 0, OPTIONS);

    expect(measurements.shoulderWidth).toBeCloseTo(0.2);
  });

  it('按典型比例摆出来的人，各骨头的比例就是典型值', () => {
    const person = buildStandingPerson({ shoulderMidpoint: [0.28, 0.3], shoulderWidth: 0.2 });

    const measurements = updateBodyMeasurements(createBodyMeasurements(), person, 0, OPTIONS);

    expect(measurements.boneLengthRatios[BoneName.LeftUpperArm]).toBeCloseTo(
      TYPICAL_BONE_LENGTH_RATIOS[BoneName.LeftUpperArm],
    );
    expect(measurements.boneLengthRatios[BoneName.Torso]).toBeCloseTo(
      TYPICAL_BONE_LENGTH_RATIOS[BoneName.Torso],
    );
  });

  it('量到更长的手臂后记住这个比例，手臂被透视缩短时也不丢', () => {
    const longArmedPerson = buildStandingPerson({
      shoulderMidpoint: [0.28, 0.3],
      shoulderWidth: 0.2,
      boneLengthRatios: LONG_ARM_RATIOS,
    });
    const firstMeasurement = updateBodyMeasurements(
      createBodyMeasurements(),
      longArmedPerson,
      0,
      OPTIONS,
    );

    const leftElbow = longArmedPerson[KeypointIndex.LeftElbow];
    const leftWrist = longArmedPerson[KeypointIndex.LeftWrist];
    const leftShoulder = longArmedPerson[KeypointIndex.LeftShoulder];
    const foreshortenedPerson = overrideKeypoints(longArmedPerson, {
      LeftElbow: [
        (leftShoulder.x + leftElbow.x) / 2,
        (leftShoulder.y + leftElbow.y) / 2,
      ],
      LeftWrist: [
        ((leftShoulder.x + leftElbow.x) / 2 + leftWrist.x) / 2,
        ((leftShoulder.y + leftElbow.y) / 2 + leftWrist.y) / 2,
      ],
    });
    const secondMeasurement = updateBodyMeasurements(
      firstMeasurement,
      foreshortenedPerson,
      1,
      OPTIONS,
    );

    expect(firstMeasurement.boneLengthRatios[BoneName.LeftUpperArm]).toBeCloseTo(0.9);
    expect(secondMeasurement.boneLengthRatios[BoneName.LeftUpperArm]).toBeCloseTo(
      0.9 * 0.5 ** (1 / 30),
    );
  });

  it('人靠近时肩宽立刻变大，走远时按半衰期慢慢变小', () => {
    const nearPerson = buildStandingPerson({ shoulderMidpoint: [0.28, 0.3], shoulderWidth: 0.3 });
    const farPerson = buildStandingPerson({ shoulderMidpoint: [0.28, 0.3], shoulderWidth: 0.15 });
    const firstMeasurement = updateBodyMeasurements(
      createBodyMeasurements(),
      nearPerson,
      0,
      OPTIONS,
    );

    const shortlyAfter = updateBodyMeasurements(firstMeasurement, farPerson, 0.1, OPTIONS);
    const oneHalfLifeLater = updateBodyMeasurements(firstMeasurement, farPerson, 3, OPTIONS);
    const closerAgain = updateBodyMeasurements(firstMeasurement, nearPerson, 0.1, OPTIONS);

    expect(shortlyAfter.shoulderWidth).toBeCloseTo(0.3 * 0.5 ** (0.1 / 3));
    expect(oneHalfLifeLater.shoulderWidth).toBeCloseTo(0.15);
    expect(closerAgain.shoulderWidth).toBeCloseTo(0.3);
  });

  it('人侧过身后，不再拿缩水的肩宽去学习骨头的比例', () => {
    const frontalPerson = buildStandingPerson({
      shoulderMidpoint: [0.28, 0.3],
      shoulderWidth: 0.2,
    });
    const firstMeasurement = updateBodyMeasurements(
      createBodyMeasurements(),
      frontalPerson,
      0,
      OPTIONS,
    );
    // 同一个人转成侧身：两肩在画面里几乎重合，四肢长度不变。
    const sidewaysPerson = overrideKeypoints(frontalPerson, {
      LeftShoulder: [0.265, 0.3],
      RightShoulder: [0.295, 0.3],
    });

    const sidewaysMeasurement = updateBodyMeasurements(
      firstMeasurement,
      sidewaysPerson,
      0.1,
      OPTIONS,
    );

    const typicalUpperArmRatio = TYPICAL_BONE_LENGTH_RATIOS[BoneName.LeftUpperArm];
    expect(sidewaysMeasurement.boneLengthRatios[BoneName.LeftUpperArm]).toBeLessThan(0.9);
    expect(sidewaysMeasurement.boneLengthRatios[BoneName.LeftUpperArm]).toBeCloseTo(
      typicalUpperArmRatio,
    );
  });

  it('一开始就侧着身时，学到的比例最多是典型值的 1.5 倍', () => {
    const frontalPerson = buildStandingPerson({
      shoulderMidpoint: [0.28, 0.3],
      shoulderWidth: 0.2,
    });
    const sidewaysPerson = overrideKeypoints(frontalPerson, {
      LeftShoulder: [0.265, 0.3],
      RightShoulder: [0.295, 0.3],
    });

    const firstMeasurement = updateBodyMeasurements(
      createBodyMeasurements(),
      sidewaysPerson,
      0,
      OPTIONS,
    );

    expect(firstMeasurement.boneLengthRatios[BoneName.LeftUpperArm]).toBeCloseTo(0.74 * 1.5);
  });

  it('两肩都看不见时肩宽慢慢衰减到没有', () => {
    const person = buildStandingPerson({ shoulderMidpoint: [0.28, 0.3], shoulderWidth: 0.2 });
    const firstMeasurement = updateBodyMeasurements(createBodyMeasurements(), person, 0, OPTIONS);

    const withoutShoulders = updateBodyMeasurements(
      firstMeasurement,
      buildPose({}),
      100,
      OPTIONS,
    );

    expect(withoutShoulders.shoulderWidth).toBe(0);
  });
});

import {
  BONE_NAMES,
  BoneName,
  KeypointIndex,
  deriveBoneLayout,
  getOppositeBoneName,
  getShoulderMidpoint,
  mirrorPose,
  swapPoseSides,
} from '../poseModel';
import { buildPose } from '../testing/testPoseBuilder';

const MINIMUM_CONFIDENCE = 0.3;

describe('deriveBoneLayout 的朝向', () => {
  it('给出每根骨头从起点指向终点的单位向量', () => {
    const pose = buildPose({
      Nose: [0.5, 0.1],
      LeftShoulder: [0.4, 0.3],
      RightShoulder: [0.6, 0.3],
      LeftElbow: [0.3, 0.5],
      LeftWrist: [0.3, 0.7],
    });

    const { directions } = deriveBoneLayout(pose, MINIMUM_CONFIDENCE);

    expect(directions.shoulders?.x).toBeCloseTo(-1);
    expect(directions.shoulders?.y).toBeCloseTo(0);
    expect(directions.leftUpperArm?.x).toBeCloseTo(-1 / Math.sqrt(5));
    expect(directions.leftUpperArm?.y).toBeCloseTo(2 / Math.sqrt(5));
    expect(directions.leftForearm?.x).toBeCloseTo(0);
    expect(directions.leftForearm?.y).toBeCloseTo(1);
    expect(directions.neck?.x).toBeCloseTo(0);
    expect(directions.neck?.y).toBeCloseTo(-1);
    expect(directions[BoneName.RightUpperArm]).toBeNull();
  });

  it('可信度不足的关键点所在的骨头没有方向', () => {
    const pose = buildPose(
      { LeftShoulder: [0.4, 0.3], RightShoulder: [0.6, 0.3], LeftElbow: [0.3, 0.5] },
      0.2,
    );

    const { directions } = deriveBoneLayout(pose, MINIMUM_CONFIDENCE);

    expect(directions.shoulders).toBeNull();
    expect(directions.leftUpperArm).toBeNull();
  });
});

describe('getShoulderMidpoint', () => {
  it('两肩中点的中点', () => {
    const pose = buildPose({ LeftShoulder: [0.4, 0.3], RightShoulder: [0.6, 0.5] });

    const shoulderMidpoint = getShoulderMidpoint(pose, MINIMUM_CONFIDENCE);

    expect(shoulderMidpoint).toEqual({ x: 0.5, y: 0.4 });
  });

  it('只检测到一个肩时返回 null', () => {
    const pose = buildPose({ LeftShoulder: [0.4, 0.3] });

    expect(getShoulderMidpoint(pose, MINIMUM_CONFIDENCE)).toBeNull();
  });
});

describe('mirrorPose', () => {
  it('以肩部中点为轴左右翻转，并互换左右关键点', () => {
    const pose = buildPose({
      Nose: [0.5, 0.1],
      LeftShoulder: [0.4, 0.3],
      RightShoulder: [0.6, 0.3],
      LeftWrist: [0.1, 0.6],
      RightWrist: [0.9, 0.5],
    });

    const mirrored = mirrorPose(pose, MINIMUM_CONFIDENCE);

    expect(mirrored[KeypointIndex.RightWrist]?.x).toBeCloseTo(0.9);
    expect(mirrored[KeypointIndex.RightWrist]?.y).toBeCloseTo(0.6);
    expect(mirrored[KeypointIndex.LeftWrist]?.x).toBeCloseTo(0.1);
    expect(mirrored[KeypointIndex.LeftWrist]?.y).toBeCloseTo(0.5);
    expect(mirrored[KeypointIndex.Nose]?.x).toBeCloseTo(0.5);
    expect(mirrored[KeypointIndex.Nose]?.y).toBeCloseTo(0.1);
    // 镜像是「换另一只手做同一个动作」，所以肩还留在原来那一侧。
    expect(mirrored[KeypointIndex.LeftShoulder]?.x).toBeCloseTo(0.4);
    expect(mirrored[KeypointIndex.RightShoulder]?.x).toBeCloseTo(0.6);
  });

  it('没有检测到的点镜像后仍然没有检测到', () => {
    const pose = buildPose({
      LeftShoulder: [0.4, 0.3],
      RightShoulder: [0.6, 0.3],
      LeftWrist: [0.1, 0.6],
    });

    const mirrored = mirrorPose(pose, MINIMUM_CONFIDENCE);

    expect(mirrored[KeypointIndex.LeftWrist]?.confidence).toBe(0);
    expect(mirrored[KeypointIndex.RightWrist]?.confidence).toBe(1);
  });
});

describe('deriveBoneLayout 的长度比例', () => {
  it('长度比例以这套姿势自己的肩宽为 1', () => {
    const pose = buildPose({
      Nose: [0.5, 0.1],
      LeftShoulder: [0.4, 0.3],
      RightShoulder: [0.6, 0.3],
      LeftElbow: [0.4, 0.5],
      LeftWrist: [0.4, 0.7],
    });

    const boneLayout = deriveBoneLayout(pose, MINIMUM_CONFIDENCE);

    expect(boneLayout.lengthRatios[BoneName.Shoulders]).toBeCloseTo(1);
    expect(boneLayout.lengthRatios[BoneName.LeftUpperArm]).toBeCloseTo(1);
    expect(boneLayout.lengthRatios[BoneName.LeftForearm]).toBeCloseTo(1);
    expect(boneLayout.lengthRatios[BoneName.Neck]).toBeCloseTo(1);
    expect(boneLayout.lengthRatios[BoneName.LeftThigh]).toBeNull();
    expect(boneLayout.directions[BoneName.LeftForearm]?.y).toBeCloseTo(1);
  });

  it('看不见肩时给不出长度比例，但朝向照常有', () => {
    const pose = buildPose({ LeftElbow: [0.4, 0.5], LeftWrist: [0.4, 0.7] });

    const boneLayout = deriveBoneLayout(pose, MINIMUM_CONFIDENCE);

    expect(boneLayout.lengthRatios[BoneName.LeftForearm]).toBeNull();
    expect(boneLayout.directions[BoneName.LeftForearm]?.y).toBeCloseTo(1);
  });
});

describe('swapPoseSides', () => {
  it('互换左右关键点，坐标和可信度原样保留，中线上的点不动', () => {
    const pose = buildPose({
      Nose: [0.5, 0.1],
      LeftShoulder: [0.4, 0.3],
      RightShoulder: [0.6, 0.3],
      LeftWrist: [0.1, 0.6],
    });

    const swapped = swapPoseSides(pose);

    expect(swapped[KeypointIndex.RightWrist]).toEqual({ x: 0.1, y: 0.6, confidence: 1 });
    expect(swapped[KeypointIndex.RightShoulder]).toEqual({ x: 0.4, y: 0.3, confidence: 1 });
    expect(swapped[KeypointIndex.LeftShoulder]).toEqual({ x: 0.6, y: 0.3, confidence: 1 });
    expect(swapped[KeypointIndex.Nose]).toEqual({ x: 0.5, y: 0.1, confidence: 1 });
    expect(swapped[KeypointIndex.LeftWrist]?.confidence).toBe(0);
    expect(swapped).toHaveLength(pose.length);
  });

  it('交换两次回到原样', () => {
    const pose = buildPose({
      LeftElbow: [0.3, 0.5],
      RightElbow: [0.7, 0.5],
      LeftAnkle: [0.4, 0.9],
      RightAnkle: [0.6, 0.9],
    });

    expect(swapPoseSides(swapPoseSides(pose))).toEqual(pose);
  });
});

describe('getOppositeBoneName', () => {
  it('左右成对的骨头互换，中线上的骨头对应自己', () => {
    expect(getOppositeBoneName(BoneName.LeftUpperArm)).toBe(BoneName.RightUpperArm);
    expect(getOppositeBoneName(BoneName.RightShin)).toBe(BoneName.LeftShin);

    [BoneName.Shoulders, BoneName.Hips, BoneName.Torso, BoneName.Neck].forEach((boneName) => {
      expect(getOppositeBoneName(boneName)).toBe(boneName);
    });
  });

  it('每根骨头都有对侧，对侧的对侧是它自己', () => {
    BONE_NAMES.forEach((boneName) => {
      expect(getOppositeBoneName(getOppositeBoneName(boneName))).toBe(boneName);
    });
  });
});

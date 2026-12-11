import { AutoShutterPhase } from '../autoShutter';
import { TYPICAL_BONE_LENGTH_RATIOS } from '../bodyMeasurements';
import { GuidanceSession } from '../guidanceSession';
import { BoneName, KeypointIndex, mirrorPose } from '../poseModel';
import type { PoseTemplate } from '../poseTemplate';
import {
  buildStandingPerson,
  hideKeypoints,
  overrideKeypoints,
  transformPose,
} from '../testing/testPoseBuilder';

const templatePerson = buildStandingPerson({
  shoulderMidpoint: [0.28, 0.3],
  shoulderWidth: 0.2,
});

const template: PoseTemplate = {
  id: 'standing',
  name: '站立',
  sceneIds: ['indoor'],
  framing: 'full',
  keypoints: templatePerson,
};

describe('GuidanceSession', () => {
  it('画面里没有人时不引导', () => {
    const session = new GuidanceSession(template);

    const frame = session.processFrame(null, 0);

    expect(frame.isPersonTracked).toBe(false);
    expect(frame.ghost).toBeNull();
    expect(frame.score).toBe(0);
    expect(frame.correctionHint).toBeNull();
    expect(frame.autoShutter.phase).toBe(AutoShutterPhase.Idle);
  });

  it('两个肩重合、量不出肩宽时，也按没检测到人处理', () => {
    const session = new GuidanceSession(template);
    const withCoincidingShoulders = overrideKeypoints(templatePerson, {
      RightShoulder: [0.18, 0.3],
    });

    const frame = session.processFrame(withCoincidingShoulders, 0);

    expect(frame.isPersonTracked).toBe(false);
    expect(frame.score).toBe(0);
    expect(frame.ghost).toBeNull();
  });

  it('相机层交来坏数据时不抛异常，按没检测到人处理', () => {
    const session = new GuidanceSession(template);
    const poseWithBadCoordinate = templatePerson.map((observation, keypointIndex) =>
      keypointIndex === KeypointIndex.LeftShoulder
        ? { ...observation, x: Number.NaN }
        : observation,
    );

    expect(() => session.processFrame(poseWithBadCoordinate, 0)).not.toThrow();
    expect(session.processFrame(poseWithBadCoordinate, 0).isPersonTracked).toBe(false);
    expect(session.processFrame(templatePerson.slice(0, 10), 0).isPersonTracked).toBe(false);
  });

  it('照着模板摆好后得满分，保持一秒自动拍照，只拍一次', () => {
    const session = new GuidanceSession(template);

    const first = session.processFrame(templatePerson, 0);
    const halfway = session.processFrame(templatePerson, 500);
    const captured = session.processFrame(templatePerson, 1000);
    const afterwards = session.processFrame(templatePerson, 1500);

    expect(first.isPersonTracked).toBe(true);
    expect(first.score).toBeCloseTo(100);
    expect(first.correctionHint).toBeNull();
    expect(first.framingHint).toBeNull();
    expect(first.autoShutter.phase).toBe(AutoShutterPhase.Holding);
    expect(halfway.autoShutter.progress).toBeCloseTo(0.5);
    expect(halfway.autoShutter.justCaptured).toBe(false);
    expect(captured.autoShutter.justCaptured).toBe(true);
    expect(afterwards.autoShutter.justCaptured).toBe(false);
    expect(afterwards.autoShutter.phase).toBe(AutoShutterPhase.CoolingDown);
  });

  it('关掉自动拍照后分数照报，但不拍', () => {
    const session = new GuidanceSession(template);
    session.setAutoShutterEnabled(false);

    const first = session.processFrame(templatePerson, 0);
    const later = session.processFrame(templatePerson, 5000);

    expect(first.score).toBeCloseTo(100);
    expect(later.autoShutter.justCaptured).toBe(false);
    expect(later.autoShutter.phase).toBe(AutoShutterPhase.Idle);
  });

  it('小人贴在本人身上，人挪了位置也跟着挪', () => {
    const session = new GuidanceSession(template);
    const movedPerson = transformPose(templatePerson, 1, 0.1, 0.15);

    const frame = session.processFrame(movedPerson, 0);

    expect(frame.score).toBeCloseTo(100);
    expect(frame.ghost?.joints[KeypointIndex.RightWrist]?.x).toBeCloseTo(
      movedPerson[KeypointIndex.RightWrist].x,
    );
    expect(frame.ghost?.joints[KeypointIndex.RightWrist]?.y).toBeCloseTo(
      movedPerson[KeypointIndex.RightWrist].y,
    );
  });

  it('换另一只手做同一个姿势也算对，小人跟着翻到另一边', () => {
    const session = new GuidanceSession(template);
    const mirroredPerson = mirrorPose(templatePerson, 0.3);

    const frame = session.processFrame(mirroredPerson, 0);

    expect(frame.score).toBeCloseTo(100);
    expect(frame.ghost?.joints[KeypointIndex.LeftWrist]?.x).toBeCloseTo(
      mirroredPerson[KeypointIndex.LeftWrist].x,
    );
  });

  it('两条腿在画面里不一样长时，量过身材再换另一只手做，也得满分', () => {
    // 迈步时一条腿离镜头远，在画面里短一些，但两条腿都比典型长度长。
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
    const steppingPerson = overrideKeypoints(longLeggedPerson, {
      RightKnee: [rightHip.x, rightHip.y + 1.1 * 0.2],
      RightAnkle: [rightHip.x, rightHip.y + 1.1 * 0.2 + shinLength],
    });
    const session = new GuidanceSession({ ...template, keypoints: steppingPerson });
    session.processFrame(steppingPerson, 0);
    const mirroredPerson = mirrorPose(steppingPerson, 0.3);

    const frame = session.processFrame(mirroredPerson, 1000);

    expect(frame.score).toBeCloseTo(100);
    expect(frame.ghost?.joints[KeypointIndex.LeftAnkle]?.y).toBeCloseTo(
      mirroredPerson[KeypointIndex.LeftAnkle].y,
    );
  });

  it('手举错位置时，提示指向这只手并说对方向', () => {
    const session = new GuidanceSession(template);
    const raisedArmPerson = buildStandingPerson({
      shoulderMidpoint: [0.28, 0.3],
      shoulderWidth: 0.2,
      rightArmDirection: [0.6, -0.8],
    });

    const frame = session.processFrame(raisedArmPerson, 0);

    expect(frame.score).toBeLessThan(90);
    expect(frame.correctionHint).toBe('右手放低一点');
    expect(frame.autoShutter.phase).toBe(AutoShutterPhase.Idle);
  });

  it('提示不会来回跳：新部位要明显更差并持续一会儿才换', () => {
    const session = new GuidanceSession(template);
    // 手臂绕肩旋转，骨头长度不变。角度是从竖直方向往身体外侧偏的弧度，模板里是 0.253。
    const withArmsRotated = (leftAngle: number, rightAngle: number) =>
      buildStandingPerson({
        shoulderMidpoint: [0.28, 0.3],
        shoulderWidth: 0.2,
        leftArmDirection: [-Math.sin(leftAngle), Math.cos(leftAngle)],
        rightArmDirection: [Math.sin(rightAngle), Math.cos(rightAngle)],
      });

    expect(session.processFrame(withArmsRotated(0.1, 0.14), 0).correctionHint).toBe(
      '左手向身体外侧移一点',
    );
    expect(session.processFrame(withArmsRotated(0.14, 0.11), 300).correctionHint).toBe(
      '左手向身体外侧移一点',
    );
    expect(session.processFrame(withArmsRotated(0.14, 0), 1200).correctionHint).toBe(
      '左手向身体外侧移一点',
    );
    expect(session.processFrame(withArmsRotated(0.14, 0), 1500).correctionHint).toBe(
      '左手向身体外侧移一点',
    );
    expect(session.processFrame(withArmsRotated(0.14, 0), 1800).correctionHint).toBe(
      '右手向身体外侧移一点',
    );
  });

  it('模板需要的腿出了画面时提示后退，不给纠错提示', () => {
    const session = new GuidanceSession(template);

    const frame = session.processFrame(hideKeypoints(templatePerson, ['LeftAnkle']), 0);

    expect(frame.framingHint).toBe('bodyOutOfFrame');
    expect(frame.correctionHint).toBeNull();
  });

  it('人离得太远时提示靠近', () => {
    const session = new GuidanceSession(template);
    const distantPerson = transformPose(templatePerson, 0.2, 0.2, 0.2);

    const frame = session.processFrame(distantPerson, 0);

    expect(frame.framingHint).toBe('tooFar');
  });

  it('换了模板后，保持计时和提示都从头开始', () => {
    const session = new GuidanceSession(template);
    session.processFrame(templatePerson, 0);
    const raisedArmPerson = buildStandingPerson({
      shoulderMidpoint: [0.28, 0.3],
      shoulderWidth: 0.2,
      rightArmDirection: [0.6, -0.8],
    });
    session.processFrame(raisedArmPerson, 100);

    session.setTemplate({ ...template, id: 'other', keypoints: raisedArmPerson });
    const frame = session.processFrame(raisedArmPerson, 200);

    expect(frame.score).toBeCloseTo(100);
    expect(frame.autoShutter.phase).toBe(AutoShutterPhase.Holding);
    expect(frame.autoShutter.progress).toBe(0);
    expect(frame.correctionHint).toBeNull();
  });
});

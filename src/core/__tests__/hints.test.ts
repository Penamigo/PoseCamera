import { buildCorrectionHint, type HintContext, type JointDeviation } from '../hints';
import { KeypointIndex, type Pose } from '../poseModel';
import { buildStandingPerson, overrideKeypoints } from '../testing/testPoseBuilder';

const person = buildStandingPerson({ shoulderMidpoint: [0.28, 0.3], shoulderWidth: 0.2 });

function buildHintContext(livePose: Pose = person): HintContext {
  return { livePose, shoulderMidpoint: { x: 0.28, y: 0.3 }, minimumConfidence: 0.3 };
}

/** 让某个关键点偏离引导位置 displacement，看引擎会说什么。 */
function hintFor(
  keypointIndex: number,
  displacement: readonly [number, number],
  context: HintContext = buildHintContext(),
): string | null {
  const deviation: JointDeviation = {
    keypointIndex,
    weightedError: 0.5,
    displacement: { x: displacement[0], y: displacement[1] },
  };
  return buildCorrectionHint(deviation, context);
}

describe('buildCorrectionHint', () => {
  it('偏低的手脚和头，说抬高', () => {
    expect(hintFor(KeypointIndex.RightWrist, [0, -0.05])).toBe('右手抬高一点');
    expect(hintFor(KeypointIndex.LeftAnkle, [0, -0.1])).toBe('左脚抬高一点');
    expect(hintFor(KeypointIndex.Nose, [0, -0.03])).toBe('头抬高一点');
  });

  it('偏高的部位说放低', () => {
    expect(hintFor(KeypointIndex.LeftElbow, [0, 0.05])).toBe('左手肘放低一点');
    expect(hintFor(KeypointIndex.LeftHip, [0, 0.05])).toBe('身体放低一点');
  });

  it('四肢偏离身体时说向外侧移，挤向身体时说往回收', () => {
    expect(hintFor(KeypointIndex.LeftElbow, [-0.05, 0])).toBe('左手肘向身体外侧移一点');
    expect(hintFor(KeypointIndex.LeftElbow, [0.05, 0])).toBe('左手肘向身体收一点');
    expect(hintFor(KeypointIndex.RightKnee, [0.05, 0])).toBe('右膝向身体外侧移一点');
    expect(hintFor(KeypointIndex.RightKnee, [-0.05, 0])).toBe('右膝向身体收一点');
  });

  it('头和身体的左右按本人自己的左右来说：镜像画面里本人在画面左侧', () => {
    expect(hintFor(KeypointIndex.Nose, [-0.03, 0])).toBe('头向左偏一点');
    expect(hintFor(KeypointIndex.Nose, [0.03, 0])).toBe('头向右偏一点');
    expect(hintFor(KeypointIndex.LeftHip, [-0.03, 0])).toBe('身体向左移一点');
    expect(hintFor(KeypointIndex.LeftHip, [0.03, 0])).toBe('身体向右移一点');
  });

  it('后置摄像头不是镜像画面，本人的左边在画面右侧，说法跟着变', () => {
    const frontFacingPerson = overrideKeypoints(person, {
      LeftShoulder: [0.38, 0.3],
      RightShoulder: [0.18, 0.3],
    });
    const context = buildHintContext(frontFacingPerson);

    expect(hintFor(KeypointIndex.Nose, [0.03, 0], context)).toBe('头向左偏一点');
    expect(hintFor(KeypointIndex.Nose, [-0.03, 0], context)).toBe('头向右偏一点');
  });

  it('不给提示的部位返回 null', () => {
    expect(hintFor(KeypointIndex.LeftShoulder, [0, 0.05])).toBeNull();
  });
});

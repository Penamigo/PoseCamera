import {
  AutoShutterPhase,
  DEFAULT_AUTO_SHUTTER_CONFIG,
  advanceAutoShutter,
  createAutoShutterStatus,
  type AutoShutterStatus,
} from '../autoShutter';

function advance(
  status: AutoShutterStatus,
  score: number,
  nowMs: number,
  overrides: { isPersonTracked?: boolean; isEnabled?: boolean } = {},
) {
  return advanceAutoShutter(
    status,
    { score, isPersonTracked: true, isEnabled: true, nowMs, ...overrides },
    DEFAULT_AUTO_SHUTTER_CONFIG,
  );
}

describe('advanceAutoShutter', () => {
  it('匹配度没达标时一直空闲', () => {
    const step = advance(createAutoShutterStatus(), 89.9, 0);

    expect(step.status.phase).toBe(AutoShutterPhase.Idle);
    expect(step.justCaptured).toBe(false);
  });

  it('达标后开始计时，保持满一秒才拍', () => {
    const started = advance(createAutoShutterStatus(), 95, 0);
    const halfway = advance(started.status, 95, 500);
    const almostDone = advance(halfway.status, 95, 999);
    const captured = advance(almostDone.status, 95, 1000);

    expect(started.status.phase).toBe(AutoShutterPhase.Holding);
    expect(started.progress).toBe(0);
    expect(halfway.progress).toBeCloseTo(0.5);
    expect(halfway.justCaptured).toBe(false);
    expect(almostDone.justCaptured).toBe(false);
    expect(captured.justCaptured).toBe(true);
    expect(captured.status.phase).toBe(AutoShutterPhase.CoolingDown);
  });

  it('冷却期间不拍，冷却结束后重新计时', () => {
    const captured = advance(advance(createAutoShutterStatus(), 95, 0).status, 95, 1000);
    const duringCooldown = advance(captured.status, 100, 1500);
    const afterCooldown = advance(captured.status, 100, 4000);
    const secondCapture = advance(afterCooldown.status, 100, 5000);

    expect(duringCooldown.justCaptured).toBe(false);
    expect(duringCooldown.status.phase).toBe(AutoShutterPhase.CoolingDown);
    expect(afterCooldown.status.phase).toBe(AutoShutterPhase.Holding);
    expect(afterCooldown.progress).toBe(0);
    expect(secondCapture.justCaptured).toBe(true);
  });

  it('中途掉下去就作废，回来后重新计时', () => {
    const started = advance(createAutoShutterStatus(), 95, 0);
    const dropped = advance(started.status, 60, 500);
    const restarted = advance(dropped.status, 95, 700);
    const tooEarly = advance(restarted.status, 95, 1699);
    const captured = advance(restarted.status, 95, 1700);

    expect(dropped.status.phase).toBe(AutoShutterPhase.Idle);
    expect(restarted.status.phase).toBe(AutoShutterPhase.Holding);
    expect(restarted.status.holdStartedAtMs).toBe(700);
    expect(tooEarly.justCaptured).toBe(false);
    expect(captured.justCaptured).toBe(true);
  });

  it('分数在保持线上但没到起拍线时：保持中不清零，空闲中不开始', () => {
    const started = advance(createAutoShutterStatus(), 95, 0);

    const stillHolding = advance(started.status, 87, 500);
    const neverStarted = advance(createAutoShutterStatus(), 87, 0);

    expect(stillHolding.status.phase).toBe(AutoShutterPhase.Holding);
    expect(neverStarted.status.phase).toBe(AutoShutterPhase.Idle);
  });

  it('关掉自动拍照后不拍', () => {
    const first = advance(createAutoShutterStatus(), 100, 0, { isEnabled: false });
    const second = advance(first.status, 100, 5000, { isEnabled: false });

    expect(second.justCaptured).toBe(false);
    expect(second.status.phase).toBe(AutoShutterPhase.Idle);
  });

  it('时间倒退时进度不小于 0，也不拍照', () => {
    const started = advance(createAutoShutterStatus(), 95, 1000);

    const clockWentBackwards = advance(started.status, 95, 800);

    expect(clockWentBackwards.status.phase).toBe(AutoShutterPhase.Holding);
    expect(clockWentBackwards.progress).toBe(0);
    expect(clockWentBackwards.justCaptured).toBe(false);
  });

  it('人离开画面就作废', () => {
    const started = advance(createAutoShutterStatus(), 95, 0);

    const leftFrame = advance(started.status, 95, 500, { isPersonTracked: false });

    expect(leftFrame.status.phase).toBe(AutoShutterPhase.Idle);
  });
});

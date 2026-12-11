import {
  createSceneSwitchStatus,
  lockScene,
  reduceSceneObservation,
  unlockScene,
} from '../sceneSwitch';

describe('reduceSceneObservation', () => {
  it('可信度高的新场景立即切换', () => {
    const status = createSceneSwitchStatus('indoor');

    const switched = reduceSceneObservation(status, { sceneId: 'street', confidence: 0.95 });

    expect(switched.activeSceneId).toBe('street');
    expect(switched.pendingSceneId).toBeNull();
  });

  it('可信度一般的新场景连续两次才切换', () => {
    const status = createSceneSwitchStatus('indoor');

    const first = reduceSceneObservation(status, { sceneId: 'cafe', confidence: 0.7 });
    const second = reduceSceneObservation(first, { sceneId: 'cafe', confidence: 0.6 });

    expect(first.activeSceneId).toBe('indoor');
    expect(first.pendingSceneId).toBe('cafe');
    expect(first.pendingCount).toBe(1);
    expect(second.activeSceneId).toBe('cafe');
    expect(second.pendingCount).toBe(0);
  });

  it('数到一半换了别的场景，就重新数', () => {
    const first = reduceSceneObservation(createSceneSwitchStatus('indoor'), {
      sceneId: 'cafe',
      confidence: 0.7,
    });

    const interrupted = reduceSceneObservation(first, { sceneId: 'street', confidence: 0.7 });

    expect(interrupted.activeSceneId).toBe('indoor');
    expect(interrupted.pendingSceneId).toBe('street');
    expect(interrupted.pendingCount).toBe(1);
  });

  it('可信度太低的结果被忽略', () => {
    const status = createSceneSwitchStatus('indoor');

    const ignored = reduceSceneObservation(status, { sceneId: 'street', confidence: 0.3 });

    expect(ignored.activeSceneId).toBe('indoor');
    expect(ignored.pendingSceneId).toBeNull();
  });

  it('手动选了场景后锁定，解锁后恢复自动识别', () => {
    const locked = lockScene(createSceneSwitchStatus('indoor'), 'night');

    const whileLocked = reduceSceneObservation(locked, { sceneId: 'street', confidence: 0.99 });
    const unlocked = unlockScene(whileLocked);
    const afterUnlock = reduceSceneObservation(unlocked, { sceneId: 'street', confidence: 0.99 });

    expect(whileLocked.activeSceneId).toBe('night');
    expect(whileLocked.isLockedByUser).toBe(true);
    expect(afterUnlock.activeSceneId).toBe('street');
    expect(afterUnlock.isLockedByUser).toBe(false);
  });
});

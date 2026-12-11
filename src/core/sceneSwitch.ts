export interface SceneObservation {
  sceneId: string;
  confidence: number;
}

export interface SceneSwitchStatus {
  activeSceneId: string;
  pendingSceneId: string | null;
  pendingCount: number;
  /** 用户手动选了场景时锁定，自动识别结果不再生效。 */
  isLockedByUser: boolean;
}

export interface SceneSwitchConfig {
  minimumConfidence: number;
  /** 置信度达到它就不必等第二次确认。 */
  instantConfidence: number;
  confirmationsRequired: number;
}

export const DEFAULT_SCENE_SWITCH_CONFIG: SceneSwitchConfig = {
  minimumConfidence: 0.5,
  instantConfidence: 0.9,
  confirmationsRequired: 2,
};

export function createSceneSwitchStatus(
  activeSceneId: string,
  isLockedByUser = false,
): SceneSwitchStatus {
  return { activeSceneId, pendingSceneId: null, pendingCount: 0, isLockedByUser };
}

/** 用户手动选了场景：立即生效并锁定。 */
export function lockScene(status: SceneSwitchStatus, sceneId: string): SceneSwitchStatus {
  return { activeSceneId: sceneId, pendingSceneId: null, pendingCount: 0, isLockedByUser: true };
}

/** 用户关闭手动选择，恢复自动识别。 */
export function unlockScene(status: SceneSwitchStatus): SceneSwitchStatus {
  return { ...status, pendingSceneId: null, pendingCount: 0, isLockedByUser: false };
}

/**
 * 用一次场景识别结果更新当前场景。
 * 新场景要连续出现几次才切换，免得镜头晃过别处时来回跳；
 * 可信度太低的结果直接忽略。锁定期间不响应。
 */
export function reduceSceneObservation(
  status: SceneSwitchStatus,
  observation: SceneObservation | null,
  config: SceneSwitchConfig = DEFAULT_SCENE_SWITCH_CONFIG,
): SceneSwitchStatus {
  const withClearedPending = { ...status, pendingSceneId: null, pendingCount: 0 };
  const isIgnorable =
    status.isLockedByUser
    || !observation
    || observation.confidence < config.minimumConfidence
    || observation.sceneId === status.activeSceneId;
  if (isIgnorable) {
    return withClearedPending;
  }
  if (observation.confidence >= config.instantConfidence) {
    return { ...withClearedPending, activeSceneId: observation.sceneId };
  }
  if (observation.sceneId !== status.pendingSceneId) {
    return { ...status, pendingSceneId: observation.sceneId, pendingCount: 1 };
  }
  const pendingCount = status.pendingCount + 1;
  return pendingCount >= config.confirmationsRequired
    ? { ...withClearedPending, activeSceneId: observation.sceneId }
    : { ...status, pendingCount };
}

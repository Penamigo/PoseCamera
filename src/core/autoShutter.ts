export const AutoShutterPhase = {
  Idle: 'idle',
  Holding: 'holding',
  CoolingDown: 'coolingDown',
} as const;

export type AutoShutterPhase = (typeof AutoShutterPhase)[keyof typeof AutoShutterPhase];

export interface AutoShutterConfig {
  /** 匹配度达到它开始计时。 */
  threshold: number;
  /** 计时期间低于它就作废。比 threshold 低一点，免得分数在门槛附近抖动时反复清零。 */
  releaseThreshold: number;
  holdMs: number;
  cooldownMs: number;
}

export const DEFAULT_AUTO_SHUTTER_CONFIG: AutoShutterConfig = {
  threshold: 90,
  releaseThreshold: 85,
  holdMs: 1000,
  cooldownMs: 3000,
};

export interface AutoShutterStatus {
  phase: AutoShutterPhase;
  holdStartedAtMs: number;
  cooldownUntilMs: number;
}

export interface AutoShutterInput {
  score: number;
  isPersonTracked: boolean;
  isEnabled: boolean;
  nowMs: number;
}

export interface AutoShutterStep {
  status: AutoShutterStatus;
  /** 这一步是否触发了拍照。 */
  justCaptured: boolean;
  /** 保持进度，0 到 1。 */
  progress: number;
}

export function createAutoShutterStatus(): AutoShutterStatus {
  return { phase: AutoShutterPhase.Idle, holdStartedAtMs: 0, cooldownUntilMs: 0 };
}

/**
 * 自动拍照的规则：匹配度达标并保持一段时间就拍，拍完冷却一会儿。
 * 它只根据输入的帧计算，自己不定时，所以测试时可以直接喂入时间。
 */
export function advanceAutoShutter(
  status: AutoShutterStatus,
  input: AutoShutterInput,
  config: AutoShutterConfig,
): AutoShutterStep {
  if (!input.isEnabled) {
    return { status: createAutoShutterStatus(), justCaptured: false, progress: 0 };
  }
  if (status.phase === AutoShutterPhase.CoolingDown) {
    if (input.nowMs < status.cooldownUntilMs) {
      return { status, justCaptured: false, progress: 0 };
    }
    return advanceAutoShutter(createAutoShutterStatus(), input, config);
  }

  const isAboveThreshold = input.isPersonTracked && input.score >= config.threshold;
  if (status.phase === AutoShutterPhase.Idle) {
    if (!isAboveThreshold) {
      return { status, justCaptured: false, progress: 0 };
    }
    return {
      status: { phase: AutoShutterPhase.Holding, holdStartedAtMs: input.nowMs, cooldownUntilMs: 0 },
      justCaptured: false,
      progress: 0,
    };
  }

  const isStillMatching = input.isPersonTracked && input.score >= config.releaseThreshold;
  if (!isStillMatching) {
    return { status: createAutoShutterStatus(), justCaptured: false, progress: 0 };
  }
  // 时间可能倒退（比如时钟被校准），这时进度按 0 算。
  const heldMs = Math.max(0, input.nowMs - status.holdStartedAtMs);
  if (heldMs < config.holdMs) {
    return { status, justCaptured: false, progress: heldMs / config.holdMs };
  }
  return {
    status: {
      phase: AutoShutterPhase.CoolingDown,
      holdStartedAtMs: 0,
      cooldownUntilMs: input.nowMs + config.cooldownMs,
    },
    justCaptured: true,
    progress: 1,
  };
}

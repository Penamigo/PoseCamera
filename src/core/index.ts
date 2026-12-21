export {
  AutoShutterPhase,
  DEFAULT_AUTO_SHUTTER_CONFIG,
  advanceAutoShutter,
  createAutoShutterStatus,
} from './autoShutter';
export type { AutoShutterConfig, AutoShutterStatus } from './autoShutter';
export { TYPICAL_BONE_LENGTH_RATIOS } from './bodyMeasurements';
export type { BodyMeasurements } from './bodyMeasurements';
export {
  DEFAULT_GUIDANCE_OPTIONS,
  FRAMING_HINT_TEXT,
  GuidanceSession,
} from './guidanceSession';
export type {
  FramingHint,
  GuidanceFrame,
  GuidanceOptions,
} from './guidanceSession';
export { JOINT_WEIGHTS, evaluateTemplateMatch } from './matching';
export type { MatchEvaluation, TemplateMatch } from './matching';
export {
  BoneName,
  KeypointIndex,
  deriveBoneLayout,
  distanceBetween,
  getShoulderMidpoint,
  mirrorPose,
  swapPoseSides,
} from './poseModel';
export type {
  BoneDirections,
  BoneLayout,
  KeypointName,
  KeypointObservation,
  Point,
  Pose,
} from './poseModel';
export type { Framing, PoseTemplate } from './poseTemplate';
export {
  SCENE_IDS,
  SCENE_LABELS,
  SceneId,
  isSceneId,
  pickTemplateForScene,
  resolveSceneObservation,
} from './scene';
export type { SceneClassifierOutput, SceneLabel } from './scene';
export { buildSilhouette } from './silhouette';
export type {
  SilhouetteCircle,
  SilhouettePart,
  SilhouettePolygon,
  SilhouetteShape,
  SilhouetteStroke,
} from './silhouette';
export {
  DEFAULT_SCENE_SWITCH_CONFIG,
  createSceneSwitchStatus,
  lockScene,
  reduceSceneObservation,
  unlockScene,
} from './sceneSwitch';
export type {
  SceneObservation,
  SceneSwitchConfig,
  SceneSwitchStatus,
} from './sceneSwitch';

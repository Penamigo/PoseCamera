import type { Pose } from './poseModel';

/** 自拍只拍到上半身；half 是膝盖以上；full 是全身。 */
export type Framing = 'upper' | 'half' | 'full';

/** 一个推荐姿势。只保存采集时的关键点，比对时只用由此算出的骨头朝向。 */
export interface PoseTemplate {
  id: string;
  name: string;
  /** 这个姿势适合哪些场景。 */
  sceneIds: readonly string[];
  framing: Framing;
  /** 采集时的关键点。采集时看不见的点，confidence 写 0。 */
  keypoints: Pose;
}

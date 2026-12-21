import type { PoseTemplate } from './poseTemplate';
import type { SceneObservation } from './sceneSwitch';

export const SceneId = {
  Indoor: 'indoor',
  Outdoor: 'outdoor',
  Cafe: 'cafe',
  Street: 'street',
  Night: 'night',
} as const;

export type SceneId = (typeof SceneId)[keyof typeof SceneId];

export const SCENE_IDS: readonly SceneId[] = Object.values(SceneId);

export const SCENE_LABELS: Readonly<Record<SceneId, string>> = {
  [SceneId.Indoor]: '室内',
  [SceneId.Outdoor]: '户外',
  [SceneId.Cafe]: '咖啡馆',
  [SceneId.Street]: '街头',
  [SceneId.Night]: '夜景',
};

export function isSceneId(value: string): value is SceneId {
  return (SCENE_IDS as readonly string[]).includes(value);
}

/** 分类模型给出的一个原始标签和它的可信度（0 到 1）。 */
export interface SceneLabel {
  identifier: string;
  confidence: number;
}

/** 场景分类器一次识别结果。labels 可以是多标签分类，也可以是按可信度排好的前几名。 */
export interface SceneClassifierOutput {
  labels: readonly SceneLabel[];
  /** 画面平均亮度，0 到 1。 */
  brightness: number;
}

const NIGHT_BRIGHTNESS_THRESHOLD = 0.28;
const MINIMUM_LABEL_CONFIDENCE = 0.12;
const MINIMUM_SCENE_CONFIDENCE = 0.5;
const MAXIMUM_SCENE_CONFIDENCE = 0.95;

/** 越具体的场景越优先：同可信度时咖啡馆、街头胜过「室内」「户外」这类宽泛标签。 */
const SCENE_WEIGHTS: Readonly<Record<SceneId, number>> = {
  indoor: 0.9,
  outdoor: 0.9,
  cafe: 1,
  street: 1,
  night: 1,
};

/**
 * 各场景的标签关键词，同时覆盖苹果 Vision 和 MediaPipe 的 ImageNet 分类标签。
 * 「户外」「室内」这种宽泛标签苹果会直接给，咖啡馆和街头得靠物件和场景词推断。
 */
const SCENE_KEYWORDS: Readonly<Record<SceneId, readonly string[]>> = {
  cafe: [
    'espresso', 'coffee', 'coffee mug', 'coffeepot', 'cafe', 'cafeteria', 'teacup', 'teapot',
    'cup', 'restaurant', 'bakery', 'menu', 'pastry', 'dessert', 'food', 'tableware', 'dining',
  ],
  street: [
    'street', 'street sign', 'traffic light', 'traffic sign', 'crosswalk', 'sidewalk', 'road',
    'building', 'city', 'urban', 'downtown', 'skyscraper', 'cab', 'bus', 'vehicle', 'car',
    'bridge', 'viaduct', 'pier', 'storefront', 'shopfront', 'parking meter', 'alley', 'plaza',
    'highway', 'streetcar',
  ],
  indoor: [
    'indoor', 'room', 'interior', 'living room', 'bedroom', 'kitchen', 'furniture', 'sofa',
    'couch', 'studio couch', 'bookcase', 'wardrobe', 'table lamp', 'lamp', 'chair', 'desk',
    'table', 'curtain', 'pillow', 'office',
  ],
  outdoor: [
    'outdoor', 'park', 'tree', 'sky', 'mountain', 'beach', 'sea', 'lakeside', 'seashore',
    'valley', 'volcano', 'cliff', 'forest', 'garden', 'nature', 'field', 'grass', 'cloud',
    'sunset', 'alp', 'geyser', 'coral reef', 'promontory', 'sandbar', 'canoe', 'ocean', 'lake',
    'river', 'waterfall', 'coast', 'lakeshore',
  ],
  night: ['night', 'night sky', 'dusk', 'twilight'],
};

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

function normalizeIdentifier(identifier: string): string {
  return identifier.toLowerCase().replace(/[_/-]+/g, ' ').trim();
}

/** 按整词匹配，免得「car」把「cardigan」也当成街头。 */
function containsKeyword(identifier: string, keyword: string): boolean {
  const normalizedKeyword = normalizeIdentifier(keyword);
  const words = normalizeIdentifier(identifier).split(' ');
  const keywordWords = normalizedKeyword.split(' ');
  for (let start = 0; start + keywordWords.length <= words.length; start += 1) {
    const isMatch = keywordWords.every((word, offset) => words[start + offset] === word);
    if (isMatch) {
      return true;
    }
  }
  return false;
}

/**
 * 把分类模型给出的标签和画面亮度换算成一个场景。分辨不出来时返回 null，
 * 由调用方决定继续沿用之前的场景还是先不引导。
 */
export function resolveSceneObservation(
  output: SceneClassifierOutput | null,
): SceneObservation | null {
  if (!output) {
    return null;
  }
  const { labels, brightness } = output;
  if (Number.isFinite(brightness) && brightness < NIGHT_BRIGHTNESS_THRESHOLD) {
    const darkness = (NIGHT_BRIGHTNESS_THRESHOLD - brightness) / NIGHT_BRIGHTNESS_THRESHOLD;
    // 画面越暗越确定是夜景；最暗到 0.95，刚过阈值是 0.7，足以盖过模型给出的宽泛标签。
    return {
      sceneId: SceneId.Night,
      confidence: clamp(0.7 + darkness * 0.25, 0.7, MAXIMUM_SCENE_CONFIDENCE),
    };
  }

  const scores = new Map<SceneId, number>();
  labels.forEach((label) => {
    if (!(Number.isFinite(label.confidence) && label.confidence >= MINIMUM_LABEL_CONFIDENCE)) {
      return;
    }
    SCENE_IDS.forEach((sceneId) => {
      const matches = SCENE_KEYWORDS[sceneId].some((keyword) =>
        containsKeyword(label.identifier, keyword),
      );
      if (!matches) {
        return;
      }
      const weightedScore = label.confidence * SCENE_WEIGHTS[sceneId];
      scores.set(sceneId, Math.max(scores.get(sceneId) ?? 0, weightedScore));
    });
  });

  const rankedScenes = SCENE_IDS
    .map((sceneId) => ({ sceneId, score: scores.get(sceneId) ?? 0 }))
    .sort((first, second) => second.score - first.score);
  const bestScene = rankedScenes[0];
  if (bestScene.score < MINIMUM_LABEL_CONFIDENCE) {
    return null;
  }
  return {
    sceneId: bestScene.sceneId,
    confidence: clamp(bestScene.score, MINIMUM_SCENE_CONFIDENCE, MAXIMUM_SCENE_CONFIDENCE),
  };
}

/**
 * 按当前场景从库里挑一个内置姿势。场景没认出来、或者这个场景没有专属姿势时，
 * 用不带场景标记的通用姿势；都没有就不引导。
 */
export function pickTemplateForScene(
  templates: readonly PoseTemplate[],
  sceneId: string | null,
): PoseTemplate | null {
  if (sceneId) {
    const sceneTemplates = templates.filter((template) => template.sceneIds.includes(sceneId));
    if (sceneTemplates.length > 0) {
      return sceneTemplates[0];
    }
  }
  return templates.find((template) => template.sceneIds.length === 0) ?? null;
}

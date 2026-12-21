import { SceneId, type Framing, type PoseTemplate } from '../../../src/core';
import {
  buildStandingPerson,
  hideKeypoints,
  overrideKeypoints,
} from '../../../src/core/testing/testPoseBuilder';
import { createTemplateFromPose } from './poseMapping';

const STORAGE_KEY = 'posecamera.web-lab.templates';
const KEYPOINT_COUNT = 17;
const VALID_FRAMINGS: readonly Framing[] = ['upper', 'half', 'full'];
const BUILT_IN_ID_PREFIX = 'builtin-';

const LOWER_BODY_KEYPOINT_NAMES = [
  'LeftHip',
  'RightHip',
  'LeftKnee',
  'RightKnee',
  'LeftAnkle',
  'RightAnkle',
] as const;

/** 内置的几个简单姿势，没有采集自己的模板之前先把流程跑通用。 */
function createBuiltInTemplates(): PoseTemplate[] {
  const standingPerson = buildStandingPerson({
    shoulderMidpoint: [0.25, 0.22],
    shoulderWidth: 0.1,
  });
  const withoutLowerBody = hideKeypoints(standingPerson, LOWER_BODY_KEYPOINT_NAMES);

  return [
    createTemplateFromPose(
      'builtin-arms-up',
      '双手举高',
      buildStandingPerson({
        shoulderMidpoint: [0.25, 0.22],
        shoulderWidth: 0.1,
        leftArmDirection: [-0.5, -0.866],
        rightArmDirection: [0.5, -0.866],
      }),
      [SceneId.Outdoor],
    ),
    createTemplateFromPose(
      'builtin-t-pose',
      'T 字展开',
      buildStandingPerson({
        shoulderMidpoint: [0.25, 0.22],
        shoulderWidth: 0.1,
        leftArmDirection: [-1, 0],
        rightArmDirection: [1, 0],
      }),
      [SceneId.Street, SceneId.Outdoor],
    ),
    createTemplateFromPose(
      'builtin-hands-on-hips',
      '叉腰站立',
      overrideKeypoints(standingPerson, {
        LeftElbow: [0.115, 0.27],
        LeftWrist: [0.225, 0.33],
        RightElbow: [0.385, 0.27],
        RightWrist: [0.275, 0.33],
      }),
      [SceneId.Indoor, SceneId.Street],
    ),
    createTemplateFromPose(
      'builtin-selfie-hand-by-face',
      '自拍·单手举到脸旁',
      overrideKeypoints(withoutLowerBody, {
        LeftElbow: [0.135, 0.33],
        LeftWrist: [0.222, 0.16],
      }),
      [SceneId.Cafe, SceneId.Indoor],
    ),
    createTemplateFromPose(
      'builtin-selfie-hands-on-cheeks',
      '自拍·双手托脸',
      overrideKeypoints(withoutLowerBody, {
        LeftElbow: [0.125, 0.36],
        LeftWrist: [0.222, 0.19],
        RightElbow: [0.375, 0.36],
        RightWrist: [0.278, 0.19],
      }),
      [SceneId.Night, SceneId.Cafe],
    ),
  ];
}

function isFiniteNumber(value: unknown): boolean {
  return typeof value === 'number' && Number.isFinite(value);
}

function isKeypointObservation(value: unknown): boolean {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const keypoint = value as Record<string, unknown>;
  return (
    isFiniteNumber(keypoint.x)
    && isFiniteNumber(keypoint.y)
    && isFiniteNumber(keypoint.confidence)
  );
}

/** 浏览器本地存储里可能是旧版本或被改过的数据，结构不对的一律丢弃。 */
function isPoseTemplate(value: unknown): value is PoseTemplate {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const candidate = value as Partial<PoseTemplate>;
  return (
    typeof candidate.id === 'string'
    && candidate.id.length > 0
    && typeof candidate.name === 'string'
    && VALID_FRAMINGS.includes(candidate.framing as Framing)
    && Array.isArray(candidate.keypoints)
    && candidate.keypoints.length === KEYPOINT_COUNT
    && candidate.keypoints.every(isKeypointObservation)
  );
}

export function loadSavedTemplates(): PoseTemplate[] {
  try {
    const storedValue: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '[]');
    return Array.isArray(storedValue) ? storedValue.filter(isPoseTemplate) : [];
  } catch {
    return [];
  }
}

export function saveTemplates(templates: PoseTemplate[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(templates));
  } catch {
    // 无痕模式下本地存储不可写，模板只在当前页面里有效。
  }
}

export function loadAllTemplates(): PoseTemplate[] {
  return [...createBuiltInTemplates(), ...loadSavedTemplates()];
}

export function isBuiltInTemplate(template: PoseTemplate): boolean {
  return template.id.startsWith(BUILT_IN_ID_PREFIX);
}

export function saveTemplate(template: PoseTemplate): void {
  const remainingSavedTemplates = loadSavedTemplates().filter(
    (existing) => existing.id !== template.id,
  );
  saveTemplates([...remainingSavedTemplates, template]);
}

export function deleteSavedTemplate(templateId: string): void {
  saveTemplates(loadSavedTemplates().filter((existing) => existing.id !== templateId));
}

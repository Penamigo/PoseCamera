import { pickTemplateForScene, resolveSceneObservation, SceneId, SCENE_LABELS } from '../scene';
import type { PoseTemplate } from '../poseTemplate';
import { buildStandingPerson } from '../testing/testPoseBuilder';

const BRIGHT = 0.6;
const DARK = 0.1;

function buildTemplate(id: string, sceneIds: readonly string[]): PoseTemplate {
  return {
    id,
    name: id,
    sceneIds,
    framing: 'full',
    keypoints: buildStandingPerson({ shoulderMidpoint: [0.3, 0.3], shoulderWidth: 0.2 }),
  };
}

describe('resolveSceneObservation', () => {
  it('画面很暗时判为夜景，不管分类模型给了什么标签', () => {
    const observation = resolveSceneObservation({
      labels: [{ identifier: 'outdoor', confidence: 0.99 }],
      brightness: DARK,
    });

    expect(observation?.sceneId).toBe(SceneId.Night);
    expect(observation?.confidence).toBeGreaterThanOrEqual(0.7);
  });

  it('咖啡馆的物件和饮品标签判为咖啡馆', () => {
    const observation = resolveSceneObservation({
      labels: [
        { identifier: 'espresso', confidence: 0.8 },
        { identifier: 'coffee mug', confidence: 0.4 },
      ],
      brightness: BRIGHT,
    });

    expect(observation?.sceneId).toBe(SceneId.Cafe);
  });

  it('街头标志和车辆判为街头', () => {
    const observation = resolveSceneObservation({
      labels: [
        { identifier: 'street sign', confidence: 0.7 },
        { identifier: 'traffic light', confidence: 0.3 },
      ],
      brightness: BRIGHT,
    });

    expect(observation?.sceneId).toBe(SceneId.Street);
  });

  it('家具和室内标签判为室内', () => {
    const observation = resolveSceneObservation({
      labels: [{ identifier: 'studio couch', confidence: 0.75 }],
      brightness: BRIGHT,
    });

    expect(observation?.sceneId).toBe(SceneId.Indoor);
  });

  it('自然风景标签判为户外', () => {
    const observation = resolveSceneObservation({
      labels: [{ identifier: 'lakeside', confidence: 0.7 }],
      brightness: BRIGHT,
    });

    expect(observation?.sceneId).toBe(SceneId.Outdoor);
  });

  it('具体的场景比宽泛的「户外」标签优先', () => {
    const observation = resolveSceneObservation({
      labels: [
        { identifier: 'outdoor', confidence: 0.85 },
        { identifier: 'espresso', confidence: 0.8 },
      ],
      brightness: BRIGHT,
    });

    expect(observation?.sceneId).toBe(SceneId.Cafe);
  });

  it('标签很弱或者认不出来时不乱判场景', () => {
    expect(
      resolveSceneObservation({
        labels: [{ identifier: 'sky', confidence: 0.05 }],
        brightness: BRIGHT,
      }),
    ).toBeNull();
    expect(
      resolveSceneObservation({
        labels: [{ identifier: 'dog', confidence: 0.99 }],
        brightness: BRIGHT,
      }),
    ).toBeNull();
    expect(resolveSceneObservation(null)).toBeNull();
  });

  it('单词按整词匹配，不会被别的单词里的片段误触发', () => {
    const observation = resolveSceneObservation({
      labels: [{ identifier: 'cardigan', confidence: 0.95 }],
      brightness: BRIGHT,
    });

    expect(observation).toBeNull();
  });

  it('每个场景都有中文名字', () => {
    expect(Object.values(SCENE_LABELS)).toEqual(['室内', '户外', '咖啡馆', '街头', '夜景']);
  });
});

describe('pickTemplateForScene', () => {
  const outdoorTemplate = buildTemplate('outdoor-pose', [SceneId.Outdoor]);
  const cafeTemplate = buildTemplate('cafe-pose', [SceneId.Cafe]);
  const generalTemplate = buildTemplate('general-pose', []);

  it('按场景挑第一个带这个场景标记的姿势', () => {
    const picked = pickTemplateForScene([outdoorTemplate, cafeTemplate], SceneId.Cafe);

    expect(picked?.id).toBe('cafe-pose');
  });

  it('场景还没有专属姿势时退回通用姿势', () => {
    expect(pickTemplateForScene([outdoorTemplate, generalTemplate], SceneId.Street)?.id).toBe(
      'general-pose',
    );
    expect(pickTemplateForScene([outdoorTemplate, generalTemplate], null)?.id).toBe(
      'general-pose',
    );
  });

  it('场景没认出来又没有通用姿势时不给姿势', () => {
    expect(pickTemplateForScene([outdoorTemplate, cafeTemplate], null)).toBeNull();
    expect(pickTemplateForScene([outdoorTemplate], SceneId.Night)).toBeNull();
  });
});

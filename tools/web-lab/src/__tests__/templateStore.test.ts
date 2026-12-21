import { SCENE_IDS } from '../../../../src/core';
import { isBuiltInTemplate, loadAllTemplates } from '../templateStore';

describe('templateStore 的内置姿势', () => {
  const templates = loadAllTemplates();

  it('每个场景至少有一个内置姿势', () => {
    SCENE_IDS.forEach((sceneId) => {
      expect(templates.some((template) => template.sceneIds.includes(sceneId))).toBe(true);
    });
  });

  it('内置姿势都标了适合的场景', () => {
    templates
      .filter(isBuiltInTemplate)
      .forEach((template) => expect(template.sceneIds.length).toBeGreaterThan(0));
  });
});

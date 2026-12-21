import { SCENE_IDS } from '../../core';
import { createBuiltInTemplates } from '../builtInTemplates';

describe('createBuiltInTemplates', () => {
  const templates = createBuiltInTemplates();

  it('每个场景至少有一个内置姿势，场景识别出来后总能自动挑到姿势', () => {
    SCENE_IDS.forEach((sceneId) => {
      expect(templates.some((template) => template.sceneIds.includes(sceneId))).toBe(true);
    });
  });

  it('每个内置姿势都标了适合的场景', () => {
    templates.forEach((template) => {
      expect(template.sceneIds.length).toBeGreaterThan(0);
    });
  });
});

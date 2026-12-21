import type { PoseTemplate } from '../core';
import {
  buildStandingPerson,
  hideKeypoints,
  overrideKeypoints,
} from '../core/testing/testPoseBuilder';
import { createTemplateFromPose } from './poseMapping';

const LOWER_BODY_KEYPOINT_NAMES = [
  'LeftHip',
  'RightHip',
  'LeftKnee',
  'RightKnee',
  'LeftAnkle',
  'RightAnkle',
] as const;

/** 内置的几个简单姿势，用户还没采集自己的模板之前先用这些把流程跑通。 */
export function createBuiltInTemplates(): PoseTemplate[] {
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
    ),
    createTemplateFromPose(
      'builtin-selfie-hand-by-face',
      '自拍·单手举到脸旁',
      overrideKeypoints(withoutLowerBody, {
        LeftElbow: [0.135, 0.33],
        LeftWrist: [0.222, 0.16],
      }),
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
    ),
  ];
}

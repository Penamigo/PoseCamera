import {
  createBodyMeasurements,
  updateBodyMeasurements,
} from '../bodyMeasurements';
import { buildGhostPose } from '../ghostPose';
import {
  KeypointIndex,
  deriveBoneLayout,
  getShoulderMidpoint,
  type Point,
  type Pose,
} from '../poseModel';
import { buildSilhouette, type SilhouetteStroke } from '../silhouette';
import { buildStandingPerson, hideKeypoints } from '../testing/testPoseBuilder';

const MINIMUM_CONFIDENCE = 0.3;
const SHOULDER_WIDTH = 0.2;
const MEASUREMENT_OPTIONS = {
  minimumConfidence: MINIMUM_CONFIDENCE,
  shoulderWidthHalfLifeSeconds: 3,
  boneLengthRatioHalfLifeSeconds: 30,
};

function buildSilhouetteFor(person: Pose, template: Pose) {
  const measurements = updateBodyMeasurements(
    createBodyMeasurements(),
    person,
    0,
    MEASUREMENT_OPTIONS,
  );
  const shoulderMidpoint = getShoulderMidpoint(person, MINIMUM_CONFIDENCE) as Point;
  const ghost = buildGhostPose(
    deriveBoneLayout(template, MINIMUM_CONFIDENCE),
    measurements,
    shoulderMidpoint,
  );
  return buildSilhouette(ghost, measurements.shoulderWidth);
}

describe('buildSilhouette', () => {
  const standingPerson = buildStandingPerson({
    shoulderMidpoint: [0.28, 0.3],
    shoulderWidth: SHOULDER_WIDTH,
  });

  it('站立的人从头到脚都有对应的剪影部位，按从后到前的顺序排列', () => {
    const parts = buildSilhouetteFor(standingPerson, standingPerson);

    expect(parts.map((part) => part.name)).toEqual([
      'leftThigh',
      'leftShin',
      'rightThigh',
      'rightShin',
      'torso',
      'leftUpperArm',
      'leftForearm',
      'rightUpperArm',
      'rightForearm',
      'neck',
      'head',
    ]);
  });

  it('四肢的粗细按肩宽换算，位置落在本人身上', () => {
    const parts = buildSilhouetteFor(standingPerson, standingPerson);
    const leftThigh = parts.find((part) => part.name === 'leftThigh')?.shapes[0] as
      | SilhouetteStroke
      | undefined;
    const leftForearm = parts.find((part) => part.name === 'leftForearm')?.shapes ?? [];
    const forearmStroke = leftForearm.find(
      (shape): shape is SilhouetteStroke => shape.kind === 'stroke',
    );
    const hand = leftForearm.find((shape) => shape.kind === 'circle');

    expect(leftThigh?.start.x).toBeCloseTo(standingPerson[KeypointIndex.LeftHip].x);
    expect(leftThigh?.start.y).toBeCloseTo(standingPerson[KeypointIndex.LeftHip].y);
    expect(leftThigh?.end.y).toBeCloseTo(standingPerson[KeypointIndex.LeftKnee].y);
    expect(leftThigh?.width).toBeCloseTo(0.36 * SHOULDER_WIDTH);
    expect(forearmStroke?.width).toBeCloseTo(0.2 * SHOULDER_WIDTH);
    expect(hand?.kind).toBe('circle');
  });

  it('头在鼻子的正上方，大小和脖子长度成比例', () => {
    const parts = buildSilhouetteFor(standingPerson, standingPerson);
    const head = parts.find((part) => part.name === 'head')?.shapes[0];
    const neck = parts.find((part) => part.name === 'neck')?.shapes[0] as
      | SilhouetteStroke
      | undefined;

    expect(head?.kind).toBe('circle');
    if (head?.kind !== 'circle' || !neck) {
      return;
    }
    const nose = standingPerson[KeypointIndex.Nose];
    expect(head.center.x).toBeCloseTo(nose.x);
    expect(head.center.y).toBeLessThan(nose.y);
    const neckLength = Math.hypot(neck.end.x - neck.start.x, neck.end.y - neck.start.y);
    expect(head.radius).toBeCloseTo(0.42 * neckLength);
  });

  it('上半身模板没有腿和髋，画成带圆肩的半身像', () => {
    const upperBodyTemplate = hideKeypoints(standingPerson, [
      'LeftHip',
      'RightHip',
      'LeftKnee',
      'RightKnee',
      'LeftAnkle',
      'RightAnkle',
    ]);

    const partNames = buildSilhouetteFor(standingPerson, upperBodyTemplate).map(
      (part) => part.name,
    );

    expect(partNames).not.toContain('leftThigh');
    expect(partNames).not.toContain('leftShin');
    expect(partNames).not.toContain('torso');
    expect(partNames).toContain('chest');
    expect(partNames).toContain('head');
  });

  it('量不到肩宽时什么都不画', () => {
    const parts = buildSilhouetteFor(standingPerson, standingPerson);

    expect(buildSilhouette({ joints: [], bones: [] }, 0)).toEqual([]);
    expect(parts.length).toBeGreaterThan(0);
  });
});

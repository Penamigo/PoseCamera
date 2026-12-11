import {
  DEFAULT_GUIDANCE_OPTIONS,
  KeypointIndex,
  type BoneName,
  type GuidanceFrame,
  type Pose,
} from '../../../src/core';
import { enginePointToCanvasPoint, type ViewLayout } from './viewLayout';

const GHOST_ALPHA = 0.85;

/** 每根骨头两端对应的关键点，用来决定骨头的颜色。中点类的骨头取靠近躯干的那一端。 */
const BONE_KEYPOINT_INDICES: Readonly<Record<BoneName, readonly [number | null, number | null]>> = {
  shoulders: [KeypointIndex.LeftShoulder, KeypointIndex.RightShoulder],
  hips: [KeypointIndex.LeftHip, KeypointIndex.RightHip],
  torso: [KeypointIndex.LeftHip, KeypointIndex.RightHip],
  neck: [KeypointIndex.Nose, null],
  leftUpperArm: [KeypointIndex.LeftShoulder, KeypointIndex.LeftElbow],
  leftForearm: [KeypointIndex.LeftElbow, KeypointIndex.LeftWrist],
  rightUpperArm: [KeypointIndex.RightShoulder, KeypointIndex.RightElbow],
  rightForearm: [KeypointIndex.RightElbow, KeypointIndex.RightWrist],
  leftThigh: [KeypointIndex.LeftHip, KeypointIndex.LeftKnee],
  leftShin: [KeypointIndex.LeftKnee, KeypointIndex.LeftAnkle],
  rightThigh: [KeypointIndex.RightHip, KeypointIndex.RightKnee],
  rightShin: [KeypointIndex.RightKnee, KeypointIndex.RightAnkle],
};

const DEBUG_BONE_KEYPOINT_INDICES: readonly (readonly [number, number])[] = [
  [KeypointIndex.LeftShoulder, KeypointIndex.RightShoulder],
  [KeypointIndex.LeftShoulder, KeypointIndex.LeftElbow],
  [KeypointIndex.LeftElbow, KeypointIndex.LeftWrist],
  [KeypointIndex.RightShoulder, KeypointIndex.RightElbow],
  [KeypointIndex.RightElbow, KeypointIndex.RightWrist],
  [KeypointIndex.LeftShoulder, KeypointIndex.LeftHip],
  [KeypointIndex.RightShoulder, KeypointIndex.RightHip],
  [KeypointIndex.LeftHip, KeypointIndex.RightHip],
  [KeypointIndex.LeftHip, KeypointIndex.LeftKnee],
  [KeypointIndex.LeftKnee, KeypointIndex.LeftAnkle],
  [KeypointIndex.RightHip, KeypointIndex.RightKnee],
  [KeypointIndex.RightKnee, KeypointIndex.RightAnkle],
];

const LEFT_SIDE_KEYPOINT_INDICES: readonly number[] = [
  KeypointIndex.LeftEye,
  KeypointIndex.LeftEar,
  KeypointIndex.LeftShoulder,
  KeypointIndex.LeftElbow,
  KeypointIndex.LeftWrist,
  KeypointIndex.LeftHip,
  KeypointIndex.LeftKnee,
  KeypointIndex.LeftAnkle,
];

/** 调试骨架里标出名字的关键点，用来核对引擎说的「左手」「左脚」是不是本人的。 */
const DEBUG_KEYPOINT_LABELS: Readonly<Record<number, string>> = {
  [KeypointIndex.LeftWrist]: '左手',
  [KeypointIndex.RightWrist]: '右手',
  [KeypointIndex.LeftAnkle]: '左脚',
  [KeypointIndex.RightAnkle]: '右脚',
};

const MISSED_COLOR: readonly [number, number, number] = [255, 59, 48];
const MIDDLE_COLOR: readonly [number, number, number] = [255, 214, 10];
const MATCHED_COLOR: readonly [number, number, number] = [52, 199, 89];

type Color = readonly [number, number, number];

function mixColor(from: Color, to: Color, ratio: number): string {
  const channels = from.map((channel, channelIndex) =>
    Math.round(channel + (to[channelIndex] - channel) * ratio),
  );
  return `rgb(${channels[0]}, ${channels[1]}, ${channels[2]})`;
}

/** 完全没对上是红色，对上一半是黄色，对上了是绿色。 */
function resolveMatchColor(matchRatio: number): string {
  return matchRatio >= 0.5
    ? mixColor(MIDDLE_COLOR, MATCHED_COLOR, (matchRatio - 0.5) * 2)
    : mixColor(MISSED_COLOR, MIDDLE_COLOR, matchRatio * 2);
}

function strokeSegment(
  context: CanvasRenderingContext2D,
  start: { x: number; y: number },
  end: { x: number; y: number },
  color: string,
  width: number,
): void {
  context.beginPath();
  context.moveTo(start.x, start.y);
  context.lineTo(end.x, end.y);
  context.lineCap = 'round';
  context.lineWidth = width;
  context.strokeStyle = color;
  context.stroke();
}

/**
 * 把摄像头画面按布局铺满画布。要镜像时左右翻转着画，和坐标换算保持一致。
 * isMirrored 默认跟随布局；模拟「换另一只手」时画面照常镜像，但引擎坐标已经在镜像那一侧，引导标记不再翻转。
 */
export function drawSourceFrame(
  context: CanvasRenderingContext2D,
  source: CanvasImageSource,
  layout: ViewLayout,
  isMirrored: boolean = layout.mirror,
): void {
  context.clearRect(0, 0, layout.canvasWidth, layout.canvasHeight);
  context.save();
  if (isMirrored) {
    context.translate(layout.canvasWidth, 0);
    context.scale(-1, 1);
  }
  context.drawImage(source, layout.offsetX, layout.offsetY, layout.drawnWidth, layout.drawnHeight);
  context.restore();
}

/** 调试骨架：本人左侧的点画橙色，右侧和中线画蓝色，手腕和脚踝标出左右。 */
export function drawDebugSkeleton(
  context: CanvasRenderingContext2D,
  pose: Pose,
  layout: ViewLayout,
): void {
  const unit = layout.canvasHeight;
  const isConfident = (keypointIndex: number) =>
    pose[keypointIndex].confidence >= DEFAULT_GUIDANCE_OPTIONS.minimumConfidence;
  const toCanvasPoint = (keypointIndex: number) =>
    enginePointToCanvasPoint(layout, pose[keypointIndex]);

  DEBUG_BONE_KEYPOINT_INDICES.forEach(([startIndex, endIndex]) => {
    if (isConfident(startIndex) && isConfident(endIndex)) {
      strokeSegment(
        context,
        toCanvasPoint(startIndex),
        toCanvasPoint(endIndex),
        'rgba(255, 255, 255, 0.8)',
        unit * 0.004,
      );
    }
  });

  context.font = `${Math.round(unit * 0.022)}px sans-serif`;
  context.textAlign = 'center';
  pose.forEach((_observation, keypointIndex) => {
    if (!isConfident(keypointIndex)) {
      return;
    }
    const position = toCanvasPoint(keypointIndex);
    context.beginPath();
    context.arc(position.x, position.y, unit * 0.008, 0, Math.PI * 2);
    context.fillStyle = LEFT_SIDE_KEYPOINT_INDICES.includes(keypointIndex) ? '#ff9f0a' : '#64d2ff';
    context.fill();
    const label = DEBUG_KEYPOINT_LABELS[keypointIndex];
    if (label) {
      context.fillStyle = '#fff';
      context.fillText(label, position.x, position.y - unit * 0.018);
    }
  });
}

/** 画引导小人，每段骨头按离目标有多远着色。小人跟着本人走，所以看起来像贴在身上。 */
export function drawGuidance(
  context: CanvasRenderingContext2D,
  frame: GuidanceFrame,
  layout: ViewLayout,
): void {
  const { ghost, jointErrors } = frame;
  if (!ghost) {
    return;
  }
  const unit = layout.canvasHeight;
  const errorTolerance = DEFAULT_GUIDANCE_OPTIONS.errorTolerance;
  // 引擎给的是引擎坐标（画布高度为 1），画之前要换算成画布像素。
  const toCanvasPoint = (enginePoint: { x: number; y: number }) =>
    enginePointToCanvasPoint(layout, enginePoint);
  const resolveKeypointMatchRatio = (keypointIndex: number): number => {
    const jointError = jointErrors[keypointIndex];
    return jointError == null ? 1 : Math.max(0, 1 - jointError / errorTolerance);
  };
  // 一根骨头按两端里偏得更多的那端着色，一眼能看出是哪一段没对上。
  const resolveBoneMatchRatio = (boneName: BoneName): number =>
    Math.min(
      ...BONE_KEYPOINT_INDICES[boneName].map((keypointIndex) =>
        keypointIndex === null ? 1 : resolveKeypointMatchRatio(keypointIndex),
      ),
    );

  const boneWidth = unit * 0.012;
  const canvasBones = ghost.bones.map((bone) => ({
    name: bone.name,
    start: toCanvasPoint(bone.start),
    end: toCanvasPoint(bone.end),
  }));

  context.globalAlpha = GHOST_ALPHA;
  canvasBones.forEach((bone) => {
    strokeSegment(context, bone.start, bone.end, 'rgba(0, 0, 0, 0.5)', boneWidth * 1.8);
  });
  canvasBones.forEach((bone) => {
    strokeSegment(
      context,
      bone.start,
      bone.end,
      resolveMatchColor(resolveBoneMatchRatio(bone.name)),
      boneWidth,
    );
  });

  // 头画成沿着脖子方向的一个圆，大小和鼻子到肩的距离成比例。
  const nose = ghost.joints[KeypointIndex.Nose];
  const leftShoulder = ghost.joints[KeypointIndex.LeftShoulder];
  const rightShoulder = ghost.joints[KeypointIndex.RightShoulder];
  if (nose && leftShoulder && rightShoulder) {
    const nosePosition = toCanvasPoint(nose);
    const shoulderMidpoint = toCanvasPoint({
      x: (leftShoulder.x + rightShoulder.x) / 2,
      y: (leftShoulder.y + rightShoulder.y) / 2,
    });
    const neckVector = {
      x: nosePosition.x - shoulderMidpoint.x,
      y: nosePosition.y - shoulderMidpoint.y,
    };
    const neckLength = Math.hypot(neckVector.x, neckVector.y) || 1;
    const headRadius = neckLength * 0.42;
    context.beginPath();
    context.arc(
      nosePosition.x + (neckVector.x / neckLength) * headRadius * 0.95,
      nosePosition.y + (neckVector.y / neckLength) * headRadius * 0.95,
      headRadius,
      0,
      Math.PI * 2,
    );
    context.lineWidth = boneWidth;
    context.strokeStyle = resolveMatchColor(resolveKeypointMatchRatio(KeypointIndex.Nose));
    context.stroke();
  }
  context.globalAlpha = 1;
}

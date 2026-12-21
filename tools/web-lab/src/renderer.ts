import {
  DEFAULT_GUIDANCE_OPTIONS,
  KeypointIndex,
  buildSilhouette,
  distanceBetween,
  type GuidanceFrame,
  type Pose,
  type SilhouetteShape,
} from '../../../src/core';
import { enginePointToCanvasPoint, type ViewLayout } from './viewLayout';

/** 剪影外面一圈深色边的透明度和粗细，让它在亮背景上也看得清。 */
const SILHOUETTE_OUTLINE_ALPHA = 0.5;
const SILHOUETTE_OUTLINE_COLOR = '#000';
const SILHOUETTE_OUTLINE_WIDTH = 2;
const SILHOUETTE_FILL_ALPHA = 0.65;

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

function traceSilhouetteShape(
  context: CanvasRenderingContext2D,
  shape: SilhouetteShape,
  layout: ViewLayout,
): void {
  if (shape.kind === 'stroke') {
    const start = enginePointToCanvasPoint(layout, shape.start);
    const end = enginePointToCanvasPoint(layout, shape.end);
    context.beginPath();
    context.moveTo(start.x, start.y);
    context.lineTo(end.x, end.y);
    return;
  }
  if (shape.kind === 'circle') {
    const center = enginePointToCanvasPoint(layout, shape.center);
    context.beginPath();
    context.arc(center.x, center.y, shape.radius * layout.canvasHeight, 0, Math.PI * 2);
    return;
  }
  const canvasPoints = shape.points.map((point) => enginePointToCanvasPoint(layout, point));
  context.beginPath();
  canvasPoints.forEach((point, index) => {
    if (index === 0) {
      context.moveTo(point.x, point.y);
    } else {
      context.lineTo(point.x, point.y);
    }
  });
  context.closePath();
}

/** 画一块剪影。expansion 是往外多画出去多少像素，用来先描一圈深色的边。 */
function paintSilhouetteShape(
  context: CanvasRenderingContext2D,
  shape: SilhouetteShape,
  layout: ViewLayout,
  color: string,
  expansion: number,
): void {
  const unit = layout.canvasHeight;
  traceSilhouetteShape(context, shape, layout);
  context.fillStyle = color;
  context.strokeStyle = color;
  context.lineJoin = 'round';
  context.lineCap = 'round';
  if (shape.kind === 'stroke') {
    context.lineWidth = shape.width * unit + expansion * 2;
    context.stroke();
    return;
  }
  if (shape.kind === 'circle') {
    context.fill();
    if (expansion > 0) {
      context.lineWidth = expansion * 2;
      context.stroke();
    }
    return;
  }
  context.fill();
  context.lineWidth = shape.cornerWidth * unit + expansion * 2;
  context.stroke();
}

function resolvePartMatchRatio(
  keypointIndices: readonly number[],
  jointErrors: GuidanceFrame['jointErrors'],
  errorTolerance: number,
): number {
  return Math.min(
    ...keypointIndices.map((keypointIndex) => {
      const jointError = jointErrors[keypointIndex];
      return jointError == null ? 1 : Math.max(0, 1 - jointError / errorTolerance);
    }),
  );
}

/** 画引导小人：半透明的人形剪影，每一块按离目标有多远着色。小人跟着本人走，看起来像贴在身上。 */
export function drawGuidance(
  context: CanvasRenderingContext2D,
  frame: GuidanceFrame,
  layout: ViewLayout,
): void {
  const { ghost, jointErrors } = frame;
  if (!ghost) {
    return;
  }
  const leftShoulder = ghost.joints[KeypointIndex.LeftShoulder];
  const rightShoulder = ghost.joints[KeypointIndex.RightShoulder];
  const shoulderWidth =
    leftShoulder && rightShoulder ? distanceBetween(leftShoulder, rightShoulder) : 0;
  const parts = buildSilhouette(ghost, shoulderWidth);
  const { errorTolerance } = DEFAULT_GUIDANCE_OPTIONS;
  parts.forEach((part) => {
    const color = resolveMatchColor(
      resolvePartMatchRatio(part.keypointIndices, jointErrors, errorTolerance),
    );
    context.globalAlpha = SILHOUETTE_OUTLINE_ALPHA;
    part.shapes.forEach((shape) => {
      paintSilhouetteShape(
        context,
        shape,
        layout,
        SILHOUETTE_OUTLINE_COLOR,
        SILHOUETTE_OUTLINE_WIDTH,
      );
    });
    context.globalAlpha = SILHOUETTE_FILL_ALPHA;
    part.shapes.forEach((shape) => {
      paintSilhouetteShape(context, shape, layout, color, 0);
    });
  });
  context.globalAlpha = 1;
}

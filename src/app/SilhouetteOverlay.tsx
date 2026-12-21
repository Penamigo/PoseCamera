import React from 'react';
import { StyleSheet } from 'react-native';
import Svg, { Circle, G, Line, Polygon } from 'react-native-svg';
import {
  DEFAULT_GUIDANCE_OPTIONS,
  KeypointIndex,
  buildSilhouette,
  distanceBetween,
  type GuidanceFrame,
  type Point,
  type SilhouetteShape,
} from '../core';
import { enginePointToCanvasPoint, type ViewLayout } from './viewLayout';

const OUTLINE_COLOR = '#000000';
const OUTLINE_OPACITY = 0.5;
const OUTLINE_WIDTH = 2;
const FILL_OPACITY = 0.68;

const MISSED_COLOR = [255, 59, 48] as const;
const MIDDLE_COLOR = [255, 214, 10] as const;
const MATCHED_COLOR = [52, 199, 89] as const;

function mixColor(
  from: readonly [number, number, number],
  to: readonly [number, number, number],
  ratio: number,
): string {
  const channels = [0, 1, 2].map((index) =>
    Math.round(from[index] + (to[index] - from[index]) * ratio),
  );
  return `rgb(${channels[0]}, ${channels[1]}, ${channels[2]})`;
}

/** 完全没对上是红色，对上一半是黄色，对上了是绿色。和网页测试页、安卓的配色一致。 */
function resolveMatchColor(matchRatio: number): string {
  return matchRatio >= 0.5
    ? mixColor(MIDDLE_COLOR, MATCHED_COLOR, (matchRatio - 0.5) * 2)
    : mixColor(MISSED_COLOR, MIDDLE_COLOR, matchRatio * 2);
}

function resolvePartColor(
  keypointIndices: readonly number[],
  jointErrors: GuidanceFrame['jointErrors'],
): string {
  const { errorTolerance } = DEFAULT_GUIDANCE_OPTIONS;
  const matchRatio = Math.min(
    ...keypointIndices.map((keypointIndex) => {
      const jointError = jointErrors[keypointIndex];
      return jointError == null ? 1 : Math.max(0, 1 - jointError / errorTolerance);
    }),
  );
  return resolveMatchColor(matchRatio);
}

interface ShapeGeometry {
  stroke?: { x1: number; y1: number; x2: number; y2: number; baseWidth: number };
  circle?: { cx: number; cy: number; r: number };
  polygon?: { points: string; baseWidth: number };
}

function buildShapeGeometry(
  shape: SilhouetteShape,
  layout: ViewLayout,
): ShapeGeometry {
  const toCanvas = (point: Point) => enginePointToCanvasPoint(layout, point);
  if (shape.kind === 'stroke') {
    const start = toCanvas(shape.start);
    const end = toCanvas(shape.end);
    return {
      stroke: {
        x1: start.x,
        y1: start.y,
        x2: end.x,
        y2: end.y,
        baseWidth: shape.width * layout.canvasHeight,
      },
    };
  }
  if (shape.kind === 'circle') {
    const center = toCanvas(shape.center);
    return { circle: { cx: center.x, cy: center.y, r: shape.radius * layout.canvasHeight } };
  }
  const canvasPoints = shape.points.map(toCanvas);
  return {
    polygon: {
      points: canvasPoints.map((point) => `${point.x},${point.y}`).join(' '),
      baseWidth: shape.cornerWidth * layout.canvasHeight,
    },
  };
}

interface SilhouetteOverlayProps {
  frame: GuidanceFrame;
  layout: ViewLayout;
}

/** 叠在摄像头画面上的半透明人形剪影：每块按离目标有多远着色。 */
export function SilhouetteOverlay({
  frame,
  layout,
}: SilhouetteOverlayProps): React.ReactElement | null {
  const { ghost, jointErrors } = frame;
  if (!ghost) {
    return null;
  }
  const leftShoulder = ghost.joints[KeypointIndex.LeftShoulder];
  const rightShoulder = ghost.joints[KeypointIndex.RightShoulder];
  const shoulderWidth =
    leftShoulder && rightShoulder ? distanceBetween(leftShoulder, rightShoulder) : 0;
  const parts = buildSilhouette(ghost, shoulderWidth);

  return (
    <Svg
      pointerEvents="none"
      width={layout.canvasWidth}
      height={layout.canvasHeight}
      style={StyleSheet.absoluteFill}
    >
      {parts.map((part) => {
        const color = resolvePartColor(part.keypointIndices, jointErrors);
        return (
          <G key={part.name}>
            <G opacity={OUTLINE_OPACITY}>
              {part.shapes.map((shape, shapeIndex) => {
                const geometry = buildShapeGeometry(shape, layout);
                const key = `${part.name}-outline-${shapeIndex}`;
                if (geometry.stroke) {
                  const { x1, y1, x2, y2, baseWidth } = geometry.stroke;
                  return (
                    <Line
                      key={key}
                      x1={x1}
                      y1={y1}
                      x2={x2}
                      y2={y2}
                      stroke={OUTLINE_COLOR}
                      strokeWidth={baseWidth + OUTLINE_WIDTH * 2}
                      strokeLinecap="round"
                    />
                  );
                }
                if (geometry.circle) {
                  const { cx, cy, r } = geometry.circle;
                  return (
                    <Circle
                      key={key}
                      cx={cx}
                      cy={cy}
                      r={r + OUTLINE_WIDTH}
                      fill={OUTLINE_COLOR}
                    />
                  );
                }
                if (geometry.polygon) {
                  return (
                    <Polygon
                      key={key}
                      points={geometry.polygon.points}
                      fill={OUTLINE_COLOR}
                      stroke={OUTLINE_COLOR}
                      strokeWidth={geometry.polygon.baseWidth + OUTLINE_WIDTH * 2}
                      strokeLinejoin="round"
                    />
                  );
                }
                return null;
              })}
            </G>
            <G opacity={FILL_OPACITY}>
              {part.shapes.map((shape, shapeIndex) => {
                const geometry = buildShapeGeometry(shape, layout);
                const key = `${part.name}-fill-${shapeIndex}`;
                if (geometry.stroke) {
                  const { x1, y1, x2, y2, baseWidth } = geometry.stroke;
                  return (
                    <Line
                      key={key}
                      x1={x1}
                      y1={y1}
                      x2={x2}
                      y2={y2}
                      stroke={color}
                      strokeWidth={baseWidth}
                      strokeLinecap="round"
                    />
                  );
                }
                if (geometry.circle) {
                  const { cx, cy, r } = geometry.circle;
                  return <Circle key={key} cx={cx} cy={cy} r={r} fill={color} />;
                }
                if (geometry.polygon) {
                  return (
                    <Polygon
                      key={key}
                      points={geometry.polygon.points}
                      fill={color}
                      stroke={color}
                      strokeWidth={geometry.polygon.baseWidth}
                      strokeLinejoin="round"
                    />
                  );
                }
                return null;
              })}
            </G>
          </G>
        );
      })}
    </Svg>
  );
}

import type { Point } from '../core';

/**
 * 源画面（摄像头帧）铺满视图的布局。
 * 引擎坐标在摄像头原始画面的方向里：以视图左上角为原点、视图高度为 1 个单位，不做左右镜像。
 * 镜像只是显示方式（前置摄像头像镜子一样显示），只在画到屏幕上时才翻转。
 */
export interface ViewLayout {
  canvasWidth: number;
  canvasHeight: number;
  drawnWidth: number;
  drawnHeight: number;
  offsetX: number;
  offsetY: number;
  mirror: boolean;
}

export function computeViewLayout(
  sourceWidth: number,
  sourceHeight: number,
  canvasWidth: number,
  canvasHeight: number,
  mirror: boolean,
): ViewLayout {
  const scale = Math.max(canvasWidth / sourceWidth, canvasHeight / sourceHeight);
  const drawnWidth = sourceWidth * scale;
  const drawnHeight = sourceHeight * scale;
  return {
    canvasWidth,
    canvasHeight,
    drawnWidth,
    drawnHeight,
    offsetX: (canvasWidth - drawnWidth) / 2,
    offsetY: (canvasHeight - drawnHeight) / 2,
    mirror,
  };
}

/** 源画面里的比例坐标（0 到 1）换成引擎坐标，不镜像。 */
export function imagePointToEnginePoint(
  layout: ViewLayout,
  imageX: number,
  imageY: number,
): Point {
  return {
    x: (layout.offsetX + imageX * layout.drawnWidth) / layout.canvasHeight,
    y: (layout.offsetY + imageY * layout.drawnHeight) / layout.canvasHeight,
  };
}

/** 引擎坐标换回屏幕上的位置，需要镜像时在这里翻转。 */
export function enginePointToCanvasPoint(layout: ViewLayout, enginePoint: Point): Point {
  const unmirroredCanvasX = enginePoint.x * layout.canvasHeight;
  return {
    x: layout.mirror ? layout.canvasWidth - unmirroredCanvasX : unmirroredCanvasX,
    y: enginePoint.y * layout.canvasHeight,
  };
}

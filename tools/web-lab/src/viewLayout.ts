import type { Point } from '../../../src/core';

/**
 * 源画面（摄像头或照片）铺满画布的布局。
 * 画布是手机竖屏，摄像头画面比例和它不同，所以按「放大到两边都超出画布」来铺，多出来的部分被裁掉。
 *
 * 引擎坐标在源画面的原始方向里：以画布左上角为原点、画布高度为 1 个单位，不做左右镜像。
 * 镜像只是显示方式（前置摄像头像镜子一样显示），只在画到画布上的时候才翻转，
 * 这样同一个动作不管用前置还是后置摄像头拍，引擎看到的都一样。
 */
export interface ViewLayout {
  canvasWidth: number;
  canvasHeight: number;
  drawnWidth: number;
  drawnHeight: number;
  offsetX: number;
  offsetY: number;
  /** 显示时是否左右镜像，前置摄像头为 true。 */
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

/** 引擎坐标换回画布上的显示位置（CSS 像素），需要镜像时在这里翻转。 */
export function enginePointToCanvasPoint(
  layout: ViewLayout,
  enginePoint: Point,
): Point {
  const unmirroredCanvasX = enginePoint.x * layout.canvasHeight;
  return {
    x: layout.mirror ? layout.canvasWidth - unmirroredCanvasX : unmirroredCanvasX,
    y: enginePoint.y * layout.canvasHeight,
  };
}

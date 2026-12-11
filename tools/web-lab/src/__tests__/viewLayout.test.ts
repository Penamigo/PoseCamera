import {
  computeViewLayout,
  enginePointToCanvasPoint,
  imagePointToEnginePoint,
  type ViewLayout,
} from '../viewLayout';

describe('铺满画布时的坐标换算', () => {
  // 手机竖屏画布 390×844，摄像头画面 1280×720（横的）。
  const portraitLayout = computeViewLayout(1280, 720, 390, 844, false);

  /** 画面里的某个点在画布上不镜像时应该在的像素位置。 */
  function resolveUnmirroredCanvasX(layout: ViewLayout, imageX: number): number {
    return layout.offsetX + imageX * layout.drawnWidth;
  }

  it('两边都超出画布，左右各裁掉一截', () => {
    expect(portraitLayout.drawnHeight).toBeCloseTo(844);
    expect(portraitLayout.drawnWidth).toBeCloseTo(844 * (1280 / 720));
    expect(portraitLayout.offsetX).toBeLessThan(0);
    expect(portraitLayout.offsetY).toBeCloseTo(0);
  });

  it('引擎坐标以画布左上角为原点、画布高度为 1', () => {
    const center = imagePointToEnginePoint(portraitLayout, 0.5, 0.5);

    expect(center.x).toBeCloseTo(390 / 844 / 2);
    expect(center.y).toBeCloseTo(0.5);
  });

  it('被裁掉的部分落在画布之外', () => {
    const leftEdge = imagePointToEnginePoint(portraitLayout, 0, 0.5);
    const rightEdge = imagePointToEnginePoint(portraitLayout, 1, 0.5);

    expect(leftEdge.x).toBeLessThan(0);
    expect(rightEdge.x).toBeGreaterThan(390 / 844);
  });

  it('不镜像时换进去再换回来，位置不变', () => {
    const enginePoint = imagePointToEnginePoint(portraitLayout, 0.3, 0.8);

    expect(enginePointToCanvasPoint(portraitLayout, enginePoint)).toEqual({
      x: expect.closeTo(resolveUnmirroredCanvasX(portraitLayout, 0.3), 5),
      y: expect.closeTo(0.8 * 844, 5),
    });
  });

  it('镜像是显示方式：引擎坐标不受影响，画到画布上时才左右对调', () => {
    const mirroredLayout = computeViewLayout(720, 1280, 390, 844, true);
    const unmirroredLayout = computeViewLayout(720, 1280, 390, 844, false);

    const mirroredEnginePoint = imagePointToEnginePoint(mirroredLayout, 0.2, 0.3);
    const unmirroredEnginePoint = imagePointToEnginePoint(unmirroredLayout, 0.2, 0.3);

    expect(mirroredEnginePoint).toEqual(unmirroredEnginePoint);
    const unmirroredCanvasX = resolveUnmirroredCanvasX(mirroredLayout, 0.2);
    expect(unmirroredCanvasX).toBeGreaterThan(0);
    expect(enginePointToCanvasPoint(mirroredLayout, mirroredEnginePoint)).toEqual({
      x: expect.closeTo(390 - unmirroredCanvasX, 5),
      y: expect.closeTo(0.3 * 844, 5),
    });
  });

  it('画面比画布更瘦长时裁上下', () => {
    const tallerSource = computeViewLayout(720, 2000, 390, 844, false);

    expect(tallerSource.drawnWidth).toBeCloseTo(390);
    expect(tallerSource.offsetY).toBeLessThan(0);
    expect(tallerSource.offsetX).toBeCloseTo(0);
  });
});

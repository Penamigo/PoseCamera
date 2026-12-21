import {
  DEFAULT_SCENE_SWITCH_CONFIG,
  GuidanceSession,
  createSceneSwitchStatus,
  reduceSceneObservation,
  resolveSceneObservation,
  swapPoseSides,
  type GuidanceFrame,
  type Pose,
  type PoseTemplate,
  type SceneClassifierOutput,
  type SceneSwitchStatus,
} from '../../../src/core';
import { PoseDetector } from './poseDetector';
import {
  createTemplateFromPose,
  mapDetectedLandmarksToPose,
  type DetectedLandmark,
} from './poseMapping';
import { drawDebugSkeleton, drawGuidance, drawSourceFrame } from './renderer';
import { SceneClassifier } from './sceneClassifier';
import { computeViewLayout, imagePointToEnginePoint, type ViewLayout } from './viewLayout';

export type BenchMode = 'guide' | 'capture';

export interface BenchSettings {
  /** 检测器把「左」标在画面左侧：被拍的人面向镜头时，他的左边在画面右侧。 */
  doesDetectorNameImageLeft: boolean;
  isAutoShutterEnabled: boolean;
  isDebugSkeletonVisible: boolean;
}

/** 每一帧处理完之后的完整状态。都是普通数据，方便在浏览器外面读出来做自动验证。 */
export interface BenchSnapshot {
  mode: BenchMode;
  isCameraActive: boolean;
  isCameraFacingUser: boolean;
  layout: ViewLayout | null;
  pose: Pose | null;
  frame: GuidanceFrame | null;
  detectedLandmarks: readonly DetectedLandmark[] | null;
  /** 场景分类器最近一次的原始输出，还没跑过分类时为 null。 */
  sceneObservation: SceneClassifierOutput | null;
  /** 去抖之后当前生效的场景，没认出来时为 null。 */
  sceneId: string | null;
  /** 当前引导用的模板，没有模板时为 null。 */
  templateId: string | null;
  delegate: 'GPU' | 'CPU';
  detectionMilliseconds: number;
  framesProcessed: number;
}

interface BenchAppDependencies {
  detector: PoseDetector;
  sceneClassifier: SceneClassifier | null;
  videoElement: HTMLVideoElement;
  videoCanvas: HTMLCanvasElement;
  overlayCanvas: HTMLCanvasElement;
  settings: BenchSettings;
  onFrame: (snapshot: BenchSnapshot) => void;
  onAutoCapture: () => void;
}

const MAXIMUM_DEVICE_PIXEL_RATIO = 2;
/** 检测耗时取滑动平均，单帧的抖动不至于让显示的数字乱跳。 */
const DETECTION_TIME_SMOOTHING = 0.1;
/** 场景类型允许隔几秒刷新一次。 */
const SCENE_CLASSIFICATION_INTERVAL_MS = 2000;
/** 静态图片只有一次分类结果，可信度达标就直接采用。 */
const SINGLE_IMAGE_SCENE_SWITCH_CONFIG = {
  ...DEFAULT_SCENE_SWITCH_CONFIG,
  instantConfidence: 0,
};
const CAPTURE_FORMAT = 'image/jpeg';
const CAPTURE_QUALITY = 0.92;

type CanvasRenderingContext = CanvasRenderingContext2D;

function isFrameFresh(video: HTMLVideoElement): boolean {
  return video.readyState >= 2 && video.videoWidth > 0;
}

export class BenchApp {
  private readonly detector: PoseDetector;

  private readonly sceneClassifier: SceneClassifier | null;

  private readonly videoElement: HTMLVideoElement;

  private readonly videoCanvas: HTMLCanvasElement;

  private readonly videoContext: CanvasRenderingContext;

  private readonly overlayCanvas: HTMLCanvasElement;

  private readonly overlayContext: CanvasRenderingContext;

  private readonly onFrame: (snapshot: BenchSnapshot) => void;

  private readonly onAutoCapture: () => void;

  private settings: BenchSettings;

  private mode: BenchMode = 'guide';

  private guidanceSession: GuidanceSession | null = null;

  private mediaStream: MediaStream | null = null;

  private isCameraFacingUser = true;

  private stillImage: HTMLImageElement | null = null;

  private isStillImageMirrored = false;

  private isOtherHandPresented = false;

  private isRenderLoopRunning = false;

  private lastProcessedVideoTime = -1;

  private layout: ViewLayout | null = null;

  private lastPose: Pose | null = null;

  private lastFrame: GuidanceFrame | null = null;

  private lastDetectedLandmarks: readonly DetectedLandmark[] | null = null;

  private sceneStatus: SceneSwitchStatus = createSceneSwitchStatus('');

  private lastSceneObservation: SceneClassifierOutput | null = null;

  private lastSceneClassifiedAtMs = Number.NEGATIVE_INFINITY;

  private activeTemplateId: string | null = null;

  private detectionMilliseconds = 0;

  private framesProcessed = 0;

  private isAutoCaptureInProgress = false;

  constructor(dependencies: BenchAppDependencies) {
    this.detector = dependencies.detector;
    this.sceneClassifier = dependencies.sceneClassifier;
    this.videoElement = dependencies.videoElement;
    this.videoCanvas = dependencies.videoCanvas;
    this.videoContext = dependencies.videoCanvas.getContext('2d') as CanvasRenderingContext;
    this.overlayCanvas = dependencies.overlayCanvas;
    this.overlayContext = dependencies.overlayCanvas.getContext('2d') as CanvasRenderingContext;
    this.settings = dependencies.settings;
    this.onFrame = dependencies.onFrame;
    this.onAutoCapture = dependencies.onAutoCapture;
  }

  get isCameraActive(): boolean {
    return this.mediaStream !== null;
  }

  get isShowingCameraFacingUser(): boolean {
    return this.isCameraFacingUser;
  }

  async startCamera(isFacingUser: boolean): Promise<void> {
    this.stop();
    // 必须在用户的点击事件里调用，iPhone 才会弹出摄像头授权。
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: isFacingUser ? 'user' : 'environment',
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
    });
    this.mediaStream = stream;
    this.isCameraFacingUser = isFacingUser;
    this.videoElement.srcObject = stream;
    await this.waitForVideoMetadata();
    await this.videoElement.play();
    this.lastProcessedVideoTime = -1;
    this.isRenderLoopRunning = true;
    window.requestAnimationFrame(this.renderCameraFrame);
  }

  /**
   * 显示一张静态照片。mirror 像自拍那样左右镜像显示；
   * isOtherHand 用来模拟「换另一只手做同一个动作」，只给自动验证用：
   * 照片镜像显示，同时把检测到的姿势左右翻过来再互换左右，正好是本人用另一只手做同一个动作时摄像头看到的样子。
   */
  async showImage(
    imageUrl: string,
    options: { mirror?: boolean; isOtherHand?: boolean } = {},
  ): Promise<void> {
    this.stop();
    const image = new Image();
    image.src = imageUrl;
    await image.decode();
    this.stillImage = image;
    this.isStillImageMirrored = options.mirror ?? options.isOtherHand ?? false;
    this.isOtherHandPresented = options.isOtherHand ?? false;
    this.presentStillImage();
  }

  stop(): void {
    this.isRenderLoopRunning = false;
    this.mediaStream?.getTracks().forEach((track) => track.stop());
    this.mediaStream = null;
    this.videoElement.srcObject = null;
    this.stillImage = null;
    this.sceneStatus = createSceneSwitchStatus('');
    this.lastSceneObservation = null;
    this.lastSceneClassifiedAtMs = Number.NEGATIVE_INFINITY;
  }

  setMode(mode: BenchMode): void {
    this.mode = mode;
    if (mode === 'capture') {
      this.lastFrame = null;
    } else {
      this.representLastDetection();
    }
    this.drawOverlay();
    this.emitFrame();
  }

  setTemplate(template: PoseTemplate | null): void {
    this.activeTemplateId = template?.id ?? null;
    if (!template) {
      this.guidanceSession = null;
      this.lastFrame = null;
      this.drawOverlay();
      this.emitFrame();
      return;
    }
    if (this.guidanceSession) {
      this.guidanceSession.setTemplate(template);
    } else {
      this.guidanceSession = new GuidanceSession(template);
    }
    this.guidanceSession.setAutoShutterEnabled(this.settings.isAutoShutterEnabled);
    this.representLastDetection();
    this.drawOverlay();
    this.emitFrame();
  }

  updateSettings(partialSettings: Partial<BenchSettings>): void {
    this.settings = { ...this.settings, ...partialSettings };
    this.guidanceSession?.setAutoShutterEnabled(this.settings.isAutoShutterEnabled);
    // 左右的认定变了，同一帧检测结果的含义也变了，所以按新的认定重新处理一遍。
    if (partialSettings.doesDetectorNameImageLeft !== undefined) {
      this.representLastDetection();
    }
    this.drawOverlay();
    this.emitFrame();
  }

  /** 把此刻检测到的姿势做成模板。画面里没有人时抛错，由界面提示。 */
  captureCurrentPoseAsTemplate(templateId: string, templateName: string): PoseTemplate {
    if (!this.lastPose) {
      throw new Error('当前画面里没有检测到人，没法保存。');
    }
    return createTemplateFromPose(templateId, templateName, this.lastPose);
  }

  /** 按原始分辨率截一张干净的图，不带任何引导标记。前置摄像头存成镜像，和看到的一致。 */
  async createPhotoBlob(): Promise<Blob | null> {
    let source: CanvasImageSource;
    let sourceWidth: number;
    let sourceHeight: number;
    if (this.isCameraActive) {
      if (!isFrameFresh(this.videoElement)) {
        return null;
      }
      source = this.videoElement;
      sourceWidth = this.videoElement.videoWidth;
      sourceHeight = this.videoElement.videoHeight;
    } else if (this.stillImage) {
      source = this.stillImage;
      sourceWidth = this.stillImage.naturalWidth;
      sourceHeight = this.stillImage.naturalHeight;
    } else {
      return null;
    }
    const isMirrored = this.isCameraActive ? this.isCameraFacingUser : this.isStillImageMirrored;
    const photoCanvas = document.createElement('canvas');
    photoCanvas.width = sourceWidth;
    photoCanvas.height = sourceHeight;
    const photoContext = photoCanvas.getContext('2d');
    if (!photoContext) {
      return null;
    }
    if (isMirrored) {
      photoContext.translate(sourceWidth, 0);
      photoContext.scale(-1, 1);
    }
    photoContext.drawImage(source, 0, 0, sourceWidth, sourceHeight);
    return new Promise((resolve) => {
      photoCanvas.toBlob((blob) => resolve(blob), CAPTURE_FORMAT, CAPTURE_QUALITY);
    });
  }

  notifyAutoCaptureFinished(): void {
    this.isAutoCaptureInProgress = false;
  }

  getSnapshot(): BenchSnapshot {
    return {
      mode: this.mode,
      isCameraActive: this.isCameraActive,
      isCameraFacingUser: this.isCameraFacingUser,
      layout: this.layout,
      pose: this.lastPose,
      frame: this.lastFrame,
      detectedLandmarks: this.lastDetectedLandmarks,
      sceneObservation: this.lastSceneObservation,
      sceneId: this.sceneStatus.activeSceneId || null,
      templateId: this.activeTemplateId,
      delegate: this.detector.delegate,
      detectionMilliseconds: this.detectionMilliseconds,
      framesProcessed: this.framesProcessed,
    };
  }

  /** 窗口大小或横竖屏变了之后重新排版静态照片；摄像头画面每一帧都会重新排版。 */
  redrawStillImage(): void {
    if (this.stillImage) {
      this.presentStillImage();
    }
  }

  private async waitForVideoMetadata(): Promise<void> {
    if (this.videoElement.readyState >= 1) {
      return;
    }
    await new Promise<void>((resolve) => {
      this.videoElement.addEventListener('loadedmetadata', () => resolve(), { once: true });
    });
  }

  private renderCameraFrame = (): void => {
    if (!this.isRenderLoopRunning) {
      return;
    }
    const video = this.videoElement;
    if (isFrameFresh(video) && video.currentTime !== this.lastProcessedVideoTime) {
      this.lastProcessedVideoTime = video.currentTime;
      const layout = this.resolveLayout(
        video.videoWidth,
        video.videoHeight,
        this.isCameraFacingUser,
      );
      drawSourceFrame(this.videoContext, video, layout);
      // 视频模式要求时间戳一帧比一帧大，所以用单调递增的 performance.now()。
      const detectionStartedAt = performance.now();
      const landmarks = this.detector.detectVideo(video, detectionStartedAt);
      this.recordDetectionTime(performance.now() - detectionStartedAt, true);
      this.updateSceneFromSource(video, false);
      this.presentDetection(landmarks, layout);
    }
    window.requestAnimationFrame(this.renderCameraFrame);
  };

  /** 识别当前画面的场景。摄像头画面隔两秒识别一次，静态照片算一次就立即生效。 */
  private updateSceneFromSource(
    source: HTMLVideoElement | HTMLImageElement,
    isSingleShot: boolean,
  ): void {
    if (!this.sceneClassifier) {
      return;
    }
    const now = performance.now();
    if (!isSingleShot && now - this.lastSceneClassifiedAtMs < SCENE_CLASSIFICATION_INTERVAL_MS) {
      return;
    }
    this.lastSceneClassifiedAtMs = now;
    let output: SceneClassifierOutput;
    try {
      output = this.sceneClassifier.classify(source);
    } catch {
      return;
    }
    this.lastSceneObservation = output;
    const config = isSingleShot
      ? SINGLE_IMAGE_SCENE_SWITCH_CONFIG
      : DEFAULT_SCENE_SWITCH_CONFIG;
    this.sceneStatus = reduceSceneObservation(
      this.sceneStatus,
      resolveSceneObservation(output),
      config,
    );
  }

  private presentStillImage(): void {
    const image = this.stillImage;
    if (!image) {
      return;
    }
    // 模拟「换另一只手」时，交给引擎的坐标已经是镜像画面那一侧的，引导标记不用再翻转。
    const isOverlayMirrored = this.isStillImageMirrored && !this.isOtherHandPresented;
    const layout = this.resolveLayout(
      image.naturalWidth,
      image.naturalHeight,
      isOverlayMirrored,
    );
    drawSourceFrame(this.videoContext, image, layout, this.isStillImageMirrored);
    const detectionStartedAt = performance.now();
    const landmarks = this.detector.detectImage(image);
    this.recordDetectionTime(performance.now() - detectionStartedAt, false);
    this.updateSceneFromSource(image, true);
    this.presentDetection(landmarks, layout);
  }

  /** 摄像头每秒几十帧，检测耗时取滑动平均免得数字乱跳；静态照片直接用当次的耗时。 */
  private recordDetectionTime(detectionMilliseconds: number, isSmoothed: boolean): void {
    this.detectionMilliseconds =
      !isSmoothed || this.detectionMilliseconds === 0
        ? detectionMilliseconds
        : this.detectionMilliseconds * (1 - DETECTION_TIME_SMOOTHING)
          + detectionMilliseconds * DETECTION_TIME_SMOOTHING;
  }

  /** 把最近一次的检测结果重新交给引擎并画出来。设置变了、但不用重新检测的时候用。 */
  private representLastDetection(): void {
    if (this.framesProcessed === 0 || !this.layout) {
      return;
    }
    this.presentDetection(this.lastDetectedLandmarks, this.layout);
  }

  private presentDetection(
    landmarks: readonly DetectedLandmark[] | null,
    layout: ViewLayout,
  ): void {
    this.layout = layout;
    this.lastDetectedLandmarks = landmarks;
    let pose = landmarks
      ? mapDetectedLandmarksToPose(landmarks, {
          toEnginePoint: (imageX, imageY) => imagePointToEnginePoint(layout, imageX, imageY),
          doesDetectorNameImageLeft: this.settings.doesDetectorNameImageLeft,
        })
      : null;
    if (pose && this.isOtherHandPresented) {
      // 左右翻过来再互换左右，正好等于「本人用另一只手做了同一个动作」时摄像头看到的样子。
      const canvasWidthInEngineUnits = layout.canvasWidth / layout.canvasHeight;
      pose = swapPoseSides(
        pose.map((observation) => ({
          ...observation,
          x: canvasWidthInEngineUnits - observation.x,
        })),
      );
    }
    this.lastPose = pose;
    this.lastFrame =
      this.mode === 'guide' && this.guidanceSession
        ? this.guidanceSession.processFrame(pose, performance.now())
        : null;
    this.drawOverlay();
    this.framesProcessed += 1;
    this.emitFrame();
    const isAutoCaptureDue =
      this.lastFrame?.autoShutter.justCaptured === true
      && this.settings.isAutoShutterEnabled
      && !this.isAutoCaptureInProgress;
    if (isAutoCaptureDue) {
      this.isAutoCaptureInProgress = true;
      this.onAutoCapture();
    }
  }

  private drawOverlay(): void {
    if (!this.layout) {
      return;
    }
    this.overlayContext.clearRect(0, 0, this.layout.canvasWidth, this.layout.canvasHeight);
    const shouldDrawSkeleton =
      this.lastPose !== null && (this.mode === 'capture' || this.settings.isDebugSkeletonVisible);
    if (shouldDrawSkeleton && this.lastPose) {
      drawDebugSkeleton(this.overlayContext, this.lastPose, this.layout);
    }
    if (this.lastFrame) {
      drawGuidance(this.overlayContext, this.lastFrame, this.layout);
    }
  }

  private emitFrame(): void {
    this.onFrame(this.getSnapshot());
  }

  /** 让两个画布的像素尺寸跟上显示尺寸，然后算出画面该怎么铺。 */
  private resolveLayout(sourceWidth: number, sourceHeight: number, mirror: boolean): ViewLayout {
    const canvasWidth = this.videoCanvas.clientWidth || window.innerWidth;
    const canvasHeight = this.videoCanvas.clientHeight || window.innerHeight;
    const pixelRatio = Math.min(window.devicePixelRatio || 1, MAXIMUM_DEVICE_PIXEL_RATIO);
    [this.videoCanvas, this.overlayCanvas].forEach((canvas) => {
      const backingWidth = Math.round(canvasWidth * pixelRatio);
      const backingHeight = Math.round(canvasHeight * pixelRatio);
      if (canvas.width !== backingWidth || canvas.height !== backingHeight) {
        canvas.width = backingWidth;
        canvas.height = backingHeight;
      }
    });
    // 改画布像素尺寸会清空绘制状态，所以每次都重新设置缩放。
    this.videoContext.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    this.overlayContext.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    return computeViewLayout(sourceWidth, sourceHeight, canvasWidth, canvasHeight, mirror);
  }
}

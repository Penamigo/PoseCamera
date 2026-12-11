import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';
import type { DetectedLandmark } from './poseMapping';

type Delegate = 'GPU' | 'CPU';

const MINIMUM_CONFIDENCE = 0.5;

interface PoseLandmarkerPair {
  videoLandmarker: PoseLandmarker;
  imageLandmarker: PoseLandmarker;
}

async function createLandmarkerPair(
  wasmDirectoryUrl: string,
  modelUrl: string,
  delegate: Delegate,
): Promise<PoseLandmarkerPair> {
  const vision = await FilesetResolver.forVisionTasks(wasmDirectoryUrl);
  const baseOptions = { modelAssetPath: modelUrl, delegate };
  const detectionOptions = {
    numPoses: 1,
    minPoseDetectionConfidence: MINIMUM_CONFIDENCE,
    minPosePresenceConfidence: MINIMUM_CONFIDENCE,
    minTrackingConfidence: MINIMUM_CONFIDENCE,
  };
  const [videoLandmarker, imageLandmarker] = await Promise.all([
    PoseLandmarker.createFromOptions(vision, {
      ...detectionOptions,
      baseOptions,
      runningMode: 'VIDEO',
    }),
    PoseLandmarker.createFromOptions(vision, {
      ...detectionOptions,
      baseOptions,
      runningMode: 'IMAGE',
    }),
  ]);
  return { videoLandmarker, imageLandmarker };
}

/**
 * 在浏览器里跑的 MediaPipe 姿态检测。
 * 视频和图片各用一个实例，因为两者的运行模式不同，不能混用。
 */
export class PoseDetector {
  private constructor(
    private readonly landmarkerPair: PoseLandmarkerPair,
    readonly delegate: Delegate,
  ) {}

  /** 先试 GPU（快），浏览器不支持时退回 CPU。 */
  static async create(vendorBaseUrl: string): Promise<PoseDetector> {
    const wasmDirectoryUrl = `${vendorBaseUrl}/wasm`;
    const modelUrl = `${vendorBaseUrl}/pose_landmarker_lite.task`;
    try {
      const gpuLandmarkerPair = await createLandmarkerPair(wasmDirectoryUrl, modelUrl, 'GPU');
      return new PoseDetector(gpuLandmarkerPair, 'GPU');
    } catch (gpuError) {
      console.warn('姿态检测用 GPU 初始化失败，改用 CPU。', gpuError);
      const cpuLandmarkerPair = await createLandmarkerPair(wasmDirectoryUrl, modelUrl, 'CPU');
      return new PoseDetector(cpuLandmarkerPair, 'CPU');
    }
  }

  /** timestampMs 必须一帧比一帧大，这是 MediaPipe 视频模式的要求。 */
  detectVideo(video: HTMLVideoElement, timestampMs: number): DetectedLandmark[] | null {
    const { landmarks } = this.landmarkerPair.videoLandmarker.detectForVideo(video, timestampMs);
    return landmarks[0] ?? null;
  }

  detectImage(image: HTMLImageElement): DetectedLandmark[] | null {
    return this.landmarkerPair.imageLandmarker.detect(image).landmarks[0] ?? null;
  }
}

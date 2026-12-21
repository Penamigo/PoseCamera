import { FilesetResolver, ImageClassifier } from '@mediapipe/tasks-vision';
import type { SceneClassifierOutput } from '../../../src/core';

type ClassificationSource = HTMLVideoElement | HTMLImageElement;

type Delegate = 'GPU' | 'CPU';

const BRIGHTNESS_SAMPLE_SIZE = 16;

async function createClassifier(
  wasmDirectoryUrl: string,
  modelUrl: string,
  delegate: Delegate,
): Promise<ImageClassifier> {
  const vision = await FilesetResolver.forVisionTasks(wasmDirectoryUrl);
  return ImageClassifier.createFromOptions(vision, {
    baseOptions: { modelAssetPath: modelUrl, delegate },
    runningMode: 'IMAGE',
    maxResults: 12,
    scoreThreshold: 0.05,
  });
}

/** 量画面的平均亮度：缩到很小再取平均，0 是纯黑，1 是纯白。 */
function measureBrightness(source: ClassificationSource): number {
  const canvas = document.createElement('canvas');
  canvas.width = BRIGHTNESS_SAMPLE_SIZE;
  canvas.height = BRIGHTNESS_SAMPLE_SIZE;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) {
    return 0.5;
  }
  try {
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    let brightnessSum = 0;
    for (let index = 0; index < data.length; index += 4) {
      brightnessSum += 0.299 * data[index] + 0.587 * data[index + 1] + 0.114 * data[index + 2];
    }
    return brightnessSum / (data.length / 4) / 255;
  } catch {
    return 0.5;
  }
}

/**
 * 在浏览器里跑的 MediaPipe 图像分类（EfficientNet），用来识别场景。
 * 只给出原始标签和画面亮度，换算成室内、户外等场景由核心引擎的场景映射负责。
 */
export class SceneClassifier {
  private constructor(
    private readonly classifier: ImageClassifier,
    readonly delegate: Delegate,
  ) {}

  /** 先试 GPU（快），浏览器不支持时退回 CPU。 */
  static async create(vendorBaseUrl: string): Promise<SceneClassifier> {
    const wasmDirectoryUrl = `${vendorBaseUrl}/wasm`;
    const modelUrl = `${vendorBaseUrl}/efficientnet_lite0.tflite`;
    try {
      const gpuClassifier = await createClassifier(wasmDirectoryUrl, modelUrl, 'GPU');
      return new SceneClassifier(gpuClassifier, 'GPU');
    } catch (gpuError) {
      console.warn('场景识别用 GPU 初始化失败，改用 CPU。', gpuError);
      const cpuClassifier = await createClassifier(wasmDirectoryUrl, modelUrl, 'CPU');
      return new SceneClassifier(cpuClassifier, 'CPU');
    }
  }

  classify(source: ClassificationSource): SceneClassifierOutput {
    const result = this.classifier.classify(source);
    const categories = result.classifications[0]?.categories ?? [];
    return {
      labels: categories
        .filter((category) => category.categoryName.length > 0)
        .map((category) => ({ identifier: category.categoryName, confidence: category.score })),
      brightness: measureBrightness(source),
    };
  }
}

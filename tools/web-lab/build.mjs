import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const labDirectory = path.dirname(fileURLToPath(import.meta.url));
const projectDirectory = path.resolve(labDirectory, '../..');
const outputDirectory = path.join(labDirectory, 'dist');
const vendorCacheDirectory = path.join(labDirectory, 'vendor-cache');
const mediaPipePackageDirectory = path.join(
  projectDirectory,
  'node_modules',
  '@mediapipe',
  'tasks-vision',
);

const WASM_FILE_NAMES = ['vision_wasm_internal.js', 'vision_wasm_internal.wasm'];
const POSE_MODEL_FILE_NAME = 'pose_landmarker_lite.task';
const POSE_MODEL_URL = `https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/${POSE_MODEL_FILE_NAME}`;
/** 姿态模型约 5.5 MB。 */
const MINIMUM_POSE_MODEL_BYTES = 4 * 1024 * 1024;
const SCENE_MODEL_FILE_NAME = 'efficientnet_lite0.tflite';
const SCENE_MODEL_URL = `https://storage.googleapis.com/mediapipe-models/image_classifier/efficientnet_lite0/float32/latest/${SCENE_MODEL_FILE_NAME}`;
/** 场景模型约 18 MB。 */
const MINIMUM_SCENE_MODEL_BYTES = 15 * 1024 * 1024;

function describeErrorAndExit(error, message) {
  console.error(message);
  if (error instanceof Error) {
    console.error(error.message);
  }
  process.exit(1);
}

async function fileSizeInMegabytes(filePath) {
  const { size } = await stat(filePath);
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

/** 模型从 Google 官方地址下载一次，之后缓存在开发目录里，不进仓库。 */
async function ensureModelFile(modelUrl, fileName, minimumBytes, description) {
  await mkdir(vendorCacheDirectory, { recursive: true });
  const cachedModelPath = path.join(vendorCacheDirectory, fileName);
  const isCached =
    (await stat(cachedModelPath).catch(() => null))?.size >= minimumBytes;
  if (!isCached) {
    console.log(`下载${description}：${modelUrl}`);
    const partialPath = `${cachedModelPath}.part`;
    // 公司网络可能拦截证书吊销查询，所以和别的脚本一样关闭吊销检查。
    const curlResult = spawnSync(
      'curl.exe',
      [
        '--fail', '--location', '--silent', '--show-error', '--ssl-no-revoke',
        '--retry', '3', '--output', partialPath, modelUrl,
      ],
      { stdio: 'inherit' },
    );
    if (curlResult.status !== 0) {
      describeErrorAndExit(curlResult.error, `下载失败，curl 退出码 ${curlResult.status}。`);
    }
    const { size } = await stat(partialPath);
    if (size < minimumBytes) {
      describeErrorAndExit(null, `下载的模型不完整，只有 ${size} 字节。`);
    }
    await copyFile(partialPath, cachedModelPath);
    await rm(partialPath);
  }
  return cachedModelPath;
}

function main() {
  return (async () => {
    await rm(outputDirectory, { recursive: true, force: true });
    const vendorOutputDirectory = path.join(outputDirectory, 'vendor', 'wasm');
    await mkdir(vendorOutputDirectory, { recursive: true });

    await build({
      entryPoints: [path.join(labDirectory, 'src', 'main.ts')],
      bundle: true,
      format: 'esm',
      // iPhone 上的 Safari 和电脑上的 Chrome 都要能跑。
      target: ['safari16.4', 'chrome110'],
      platform: 'browser',
      sourcemap: true,
      outfile: path.join(outputDirectory, 'bundle.js'),
      logLevel: 'silent',
    });
    await copyFile(path.join(labDirectory, 'index.html'), path.join(outputDirectory, 'index.html'));

    for (const wasmFileName of WASM_FILE_NAMES) {
      await copyFile(
        path.join(mediaPipePackageDirectory, 'wasm', wasmFileName),
        path.join(vendorOutputDirectory, wasmFileName),
      );
    }
    const poseModelPath = await ensureModelFile(
      POSE_MODEL_URL,
      POSE_MODEL_FILE_NAME,
      MINIMUM_POSE_MODEL_BYTES,
      '姿态识别模型',
    );
    await copyFile(poseModelPath, path.join(outputDirectory, 'vendor', POSE_MODEL_FILE_NAME));
    const sceneModelPath = await ensureModelFile(
      SCENE_MODEL_URL,
      SCENE_MODEL_FILE_NAME,
      MINIMUM_SCENE_MODEL_BYTES,
      '场景识别模型',
    );
    await copyFile(sceneModelPath, path.join(outputDirectory, 'vendor', SCENE_MODEL_FILE_NAME));

    await writeFile(
      path.join(outputDirectory, 'model-source.txt'),
      `姿态模型来源：${POSE_MODEL_URL}\n场景模型来源：${SCENE_MODEL_URL}\n`,
    );

    const bundleSize = await fileSizeInMegabytes(path.join(outputDirectory, 'bundle.js'));
    const poseModelSize = await fileSizeInMegabytes(
      path.join(outputDirectory, 'vendor', POSE_MODEL_FILE_NAME),
    );
    const sceneModelSize = await fileSizeInMegabytes(
      path.join(outputDirectory, 'vendor', SCENE_MODEL_FILE_NAME),
    );
    const runtimeSize = await fileSizeInMegabytes(
      path.join(vendorOutputDirectory, WASM_FILE_NAMES[1]),
    );
    console.log(`测试页已打包到 ${outputDirectory}`);
    console.log(`  bundle.js（含核心引擎和 MediaPipe）：${bundleSize}`);
    console.log(`  姿态模型：${poseModelSize}`);
    console.log(`  场景模型：${sceneModelSize}`);
    console.log(`  运行库：${runtimeSize}`);
  })().catch((error) => describeErrorAndExit(error, '打包失败。'));
}

void main();

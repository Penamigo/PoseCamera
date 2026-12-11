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
const MODEL_FILE_NAME = 'pose_landmarker_lite.task';
const MODEL_URL = `https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/${MODEL_FILE_NAME}`;
/** 模型约 5.5 MB，明显小于这个数说明没下完整。 */
const MINIMUM_MODEL_BYTES = 4 * 1024 * 1024;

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
async function ensureModelFile() {
  await mkdir(vendorCacheDirectory, { recursive: true });
  const cachedModelPath = path.join(vendorCacheDirectory, MODEL_FILE_NAME);
  const isCached =
    (await stat(cachedModelPath).catch(() => null))?.size >= MINIMUM_MODEL_BYTES;
  if (!isCached) {
    console.log(`下载姿态识别模型：${MODEL_URL}`);
    const partialPath = `${cachedModelPath}.part`;
    // 公司网络可能拦截证书吊销查询，所以和别的脚本一样关闭吊销检查。
    const curlResult = spawnSync(
      'curl.exe',
      [
        '--fail', '--location', '--silent', '--show-error', '--ssl-no-revoke',
        '--retry', '3', '--output', partialPath, MODEL_URL,
      ],
      { stdio: 'inherit' },
    );
    if (curlResult.status !== 0) {
      describeErrorAndExit(curlResult.error, `下载失败，curl 退出码 ${curlResult.status}。`);
    }
    const { size } = await stat(partialPath);
    if (size < MINIMUM_MODEL_BYTES) {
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
    const modelFilePath = await ensureModelFile();
    await copyFile(modelFilePath, path.join(outputDirectory, 'vendor', MODEL_FILE_NAME));

    await writeFile(
      path.join(outputDirectory, 'model-source.txt'),
      `模型来源：${MODEL_URL}\n`,
    );

    const bundleSize = await fileSizeInMegabytes(path.join(outputDirectory, 'bundle.js'));
    const modelSize = await fileSizeInMegabytes(
      path.join(outputDirectory, 'vendor', MODEL_FILE_NAME),
    );
    const runtimeSize = await fileSizeInMegabytes(
      path.join(vendorOutputDirectory, WASM_FILE_NAMES[1]),
    );
    console.log(`测试页已打包到 ${outputDirectory}`);
    console.log(`  bundle.js（含核心引擎和 MediaPipe）：${bundleSize}`);
    console.log(`  模型：${modelSize}`);
    console.log(`  运行库：${runtimeSize}`);
  })().catch((error) => describeErrorAndExit(error, '打包失败。'));
}

void main();

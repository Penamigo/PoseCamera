import { spawnSync } from 'node:child_process';
import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 下载几张公开许可的照片，用来在电脑上自动验证测试页。
 * 都来自维基共享资源（Wikimedia Commons）。照片放在 samples 目录里，不进仓库。
 */
const SAMPLES = [
  {
    localFileName: 'person-standing.jpg',
    commonsFileName: 'Juna virino apud la signo "Mi amas Tjumenon" 01.jpg',
    license: 'CC BY 4.0',
    description: '正面站立的全身照，用来当模板和「姿势一致」的样本。',
  },
  {
    localFileName: 'person-other-pose.jpg',
    commonsFileName: 'Kurdish chief, full-length portrait, standing, facing front LCCN2003677090.jpg',
    license: 'Public domain',
    description: '另一张正面站立的全身照，手臂位置不同，用来当「姿势不同」的样本。',
  },
  {
    localFileName: 'no-person.jpg',
    commonsFileName: 'Lake Bondhus Norway 2862.jpg',
    license: 'FAL',
    description: '没有人的湖景，用来验证「没检测到人」。',
  },
];

const labDirectory = path.dirname(fileURLToPath(import.meta.url));
const samplesDirectory = path.join(labDirectory, 'samples');
const THUMBNAIL_WIDTH = 900;
const USER_AGENT = 'posecamera-lab/0.1 (local automated testing)';

function downloadSample(sample) {
  const fileUrl = `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(
    sample.commonsFileName,
  )}?width=${THUMBNAIL_WIDTH}`;
  const localPath = path.join(samplesDirectory, sample.localFileName);
  const curlResult = spawnSync(
    'curl.exe',
    [
      '--fail', '--location', '--silent', '--show-error', '--ssl-no-revoke',
      '--retry', '2', '--user-agent', USER_AGENT, '--output', localPath, fileUrl,
    ],
    { stdio: 'inherit' },
  );
  if (curlResult.status !== 0) {
    throw new Error(`下载失败：${sample.commonsFileName}（curl 退出码 ${curlResult.status}）`);
  }
  return statSync(localPath).size;
}

function main() {
  mkdirSync(samplesDirectory, { recursive: true });
  const sourceLines = [];
  SAMPLES.forEach((sample) => {
    const sizeInBytes = downloadSample(sample);
    sourceLines.push(
      [sample.localFileName, sample.license, sample.description, sample.commonsFileName].join(
        ' | ',
      ),
    );
    console.log(`${sample.localFileName}：${(sizeInBytes / 1024).toFixed(0)} KB`);
  });
  writeFileSync(
    path.join(samplesDirectory, 'SOURCES.txt'),
    `${sourceLines.join('\n')}\n`,
  );
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}

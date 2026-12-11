import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ensureCertificates,
  getLanIpAddresses,
  getPhysicalAdapterIpAddresses,
} from './certificates.mjs';
import { createStaticServer, listen } from './staticServer.mjs';

const labDirectory = path.dirname(fileURLToPath(import.meta.url));
const outputDirectory = path.join(labDirectory, 'dist');
const certificateDirectory = path.join(labDirectory, 'certs');
const DEFAULT_PORT = 8443;
const CERTIFICATE_URL_PATH = '/ca.crt';

function parseArguments(argumentList) {
  const options = { port: DEFAULT_PORT, host: '0.0.0.0', isHttpOnly: false };
  argumentList.forEach((argument, index) => {
    if (argument === '--http') {
      options.isHttpOnly = true;
    } else if (argument === '--port') {
      options.port = Number(argumentList[index + 1]);
    } else if (argument === '--host') {
      options.host = argumentList[index + 1];
    }
  });
  return options;
}

function buildBanner(options, ipAddresses, physicalAddresses) {
  const lines = [];
  if (options.isHttpOnly) {
    lines.push(`网页测试页已启动（仅 HTTP，只适合在本机调试）。`);
    lines.push(`  http://127.0.0.1:${options.port}/`);
    return lines.join('\n');
  }
  // 认不出物理网卡时，把所有地址都当成能用的列出来。
  const reachableAddresses = physicalAddresses.length > 0 ? physicalAddresses : ipAddresses;
  const otherAddresses = ipAddresses.filter(
    (ipAddress) => !reachableAddresses.includes(ipAddress),
  );
  const primaryAddress = reachableAddresses[0] ?? '电脑地址';
  lines.push('网页测试页已启动。');
  lines.push('手机和电脑要连同一个 Wi-Fi；公司 Wi-Fi 连不上时，让电脑连手机的热点。');
  lines.push('');
  lines.push('第一步，让手机信任这个测试页的证书。只点「访问此网站」跳过警告是不够的，');
  lines.push('那样浏览器仍然把页面当作不可信，不允许它打开摄像头。');
  lines.push('用 iPhone 的 Safari 打开下面这个地址，点「允许」下载描述文件：');
  lines.push(`  https://${primaryAddress}:${options.port}${CERTIFICATE_URL_PATH}`);
  lines.push('再到 设置 > 通用 > VPN与设备管理 里点「安装」；');
  lines.push('最后到 设置 > 通用 > 关于本机 > 证书信任设置 里打开对它的完全信任。');
  lines.push('已经装过就不用再做。');
  lines.push('');
  lines.push('第二步，用 Safari 打开测试页：');
  reachableAddresses.forEach((ipAddress) => {
    lines.push(`  https://${ipAddress}:${options.port}/`);
  });
  otherAddresses.forEach((ipAddress) => {
    lines.push(`  https://${ipAddress}:${options.port}/  （虚拟网卡，手机连不上，不用管）`);
  });
  lines.push('');
  lines.push('按 Ctrl+C 停止。');
  return lines.join('\n');
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  if (!existsSync(path.join(outputDirectory, 'index.html'))) {
    console.error(`找不到 ${path.join(outputDirectory, 'index.html')}。请先执行 npm run lab:build。`);
    process.exit(1);
  }
  const certificate = options.isHttpOnly ? undefined : ensureCertificates(certificateDirectory);
  const server = createStaticServer({
    rootDirectory: outputDirectory,
    certificate,
    extraFiles: certificate ? { [CERTIFICATE_URL_PATH]: certificate.rootCertificatePath } : {},
  });
  const port = await listen(server, options.port, options.host);
  const banner = buildBanner(
    { ...options, port },
    getLanIpAddresses(),
    getPhysicalAdapterIpAddresses(),
  );
  console.log(banner);
}

main().catch((error) => {
  console.error(`启动失败：${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});

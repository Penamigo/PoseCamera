import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT_KEY_FILE_NAME = 'root-ca.key.pem';
const ROOT_CERTIFICATE_FILE_NAME = 'root-ca.pem';
const SERVER_KEY_FILE_NAME = 'server.key.pem';
const SERVER_CERTIFICATE_FILE_NAME = 'server.crt';
const SERVER_REQUEST_FILE_NAME = 'server.csr';
const SERVER_EXTENSION_FILE_NAME = 'server-ext.cnf';
const SERVER_METADATA_FILE_NAME = 'server.json';

const ROOT_CA_DAYS = 3650;
// iOS 不信任有效期太长的服务器证书，所以服务器证书只签半年，快过期时自动续签。
const SERVER_CERTIFICATE_DAYS = 180;
const SERVER_CERTIFICATE_RENEW_AHEAD_DAYS = 30;
const DAY_IN_MILLISECONDS = 24 * 60 * 60 * 1000;

const ROOT_CA_SUBJECT = '/CN=PoseCamera Dev Root CA';

/** 只列出物理网卡（网线、Wi-Fi）上的地址。 */
const PHYSICAL_ADAPTER_ADDRESS_QUERY =
  'Get-NetIPAddress -AddressFamily IPv4'
  + ' | Where-Object { $_.InterfaceAlias -in (Get-NetAdapter -Physical).Name }'
  + ' | ForEach-Object { $_.IPAddress }';

function isIpv4Address(text) {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(text);
}

function compareByAddress(first, second) {
  return first.localeCompare(second, 'en', { numeric: true });
}

let cachedPhysicalAdapterIpAddresses = null;

/**
 * 电脑换了网络（比如连到手机热点）地址会变，地址一变就得重新签服务器证书。
 * 手机能打开的地址排在最前面，启动提示里让人用第一个。
 */
export function getLanIpAddresses() {
  const physicalAddresses = getPhysicalAdapterIpAddresses();
  return Object.values(os.networkInterfaces())
    .flatMap((addresses) => addresses ?? [])
    .filter((address) => address.family === 'IPv4' && !address.internal)
    .filter((address) => !address.address.startsWith('169.254.'))
    .map((address) => address.address)
    .sort(
      (first, second) =>
        Number(physicalAddresses.includes(second))
        - Number(physicalAddresses.includes(first))
        || compareByAddress(first, second),
    );
}

/**
 * 物理网卡（网线、Wi-Fi）上的地址。手机和电脑在同一个网络里时，只能连上这些地址。
 * 虚拟机、WSL 的虚拟网卡也有地址，混在一起列出来容易让人在手机上输错。
 * 这个查询只有 Windows 有；别的系统上，或者查不到时，返回空数组。
 */
export function getPhysicalAdapterIpAddresses() {
  // 服务运行期间地址不会变，查一次就记住。签证书和打印启动提示要用同一份地址。
  if (cachedPhysicalAdapterIpAddresses === null) {
    cachedPhysicalAdapterIpAddresses = queryPhysicalAdapterIpAddresses();
  }
  return cachedPhysicalAdapterIpAddresses;
}

function queryPhysicalAdapterIpAddresses() {
  if (process.platform !== 'win32') {
    return [];
  }
  try {
    const output = execFileSync(
      'powershell',
      ['-NoProfile', '-Command', PHYSICAL_ADAPTER_ADDRESS_QUERY],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10000 },
    );
    return output
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((address) => isIpv4Address(address) && !address.startsWith('169.254.'));
  } catch {
    return [];
  }
}

/** openssl 随 Git for Windows 一起安装，但 Git 装在哪里不固定，所以问 git 自己。 */
function findOpenSslNextToGit() {
  try {
    const gitExecPath = execFileSync('git', ['--exec-path'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    const candidate = path.resolve(gitExecPath, '..', '..', 'bin', 'openssl.exe');
    return existsSync(candidate) ? candidate : null;
  } catch {
    return null;
  }
}

function findOpenSsl() {
  const candidates = [
    process.env.OPENSSL,
    findOpenSslNextToGit(),
    'C:\\Program Files\\Git\\mingw64\\bin\\openssl.exe',
    'C:\\Program Files\\Git\\usr\\bin\\openssl.exe',
    'openssl',
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      execFileSync(candidate, ['version'], { stdio: 'ignore' });
      return candidate;
    } catch {
      // 这个位置没有 openssl，看下一个。
    }
  }
  throw new Error(
    '找不到 openssl。它随 Git for Windows 一起安装；也可以用环境变量 OPENSSL 指定它的路径。',
  );
}

function runOpenSsl(openSslPath, workingDirectory, arguments_) {
  execFileSync(openSslPath, arguments_, {
    cwd: workingDirectory,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function createRootCa(openSslPath, certificateDirectory) {
  runOpenSsl(openSslPath, certificateDirectory, [
    'req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-nodes',
    '-days', String(ROOT_CA_DAYS),
    '-keyout', ROOT_KEY_FILE_NAME,
    '-out', ROOT_CERTIFICATE_FILE_NAME,
    '-subj', ROOT_CA_SUBJECT,
    '-addext', 'basicConstraints=critical,CA:TRUE',
    '-addext', 'keyUsage=critical,keyCertSign,cRLSign',
  ]);
}

function issueServerCertificate(openSslPath, certificateDirectory, hostNames) {
  runOpenSsl(openSslPath, certificateDirectory, [
    'req', '-newkey', 'rsa:2048', '-nodes',
    '-keyout', SERVER_KEY_FILE_NAME,
    '-out', SERVER_REQUEST_FILE_NAME,
    '-subj', '/CN=posecamera.local',
  ]);
  writeFileSync(
    path.join(certificateDirectory, SERVER_EXTENSION_FILE_NAME),
    [
      'basicConstraints=CA:FALSE',
      'keyUsage=digitalSignature,keyEncipherment',
      'extendedKeyUsage=serverAuth',
      // 证书里必须写明它对哪些地址有效，浏览器只认写在这里的地址。
      `subjectAltName=${hostNames.join(',')}`,
      '',
    ].join('\n'),
  );
  runOpenSsl(openSslPath, certificateDirectory, [
    'x509', '-req',
    '-in', SERVER_REQUEST_FILE_NAME,
    '-CA', ROOT_CERTIFICATE_FILE_NAME,
    '-CAkey', ROOT_KEY_FILE_NAME,
    '-CAcreateserial',
    '-out', SERVER_CERTIFICATE_FILE_NAME,
    '-days', String(SERVER_CERTIFICATE_DAYS),
    '-sha256',
    '-extfile', SERVER_EXTENSION_FILE_NAME,
  ]);
}

function readServerCertificateExpiry(openSslPath, certificateDirectory) {
  const serverCertificatePath = path.join(certificateDirectory, SERVER_CERTIFICATE_FILE_NAME);
  if (!existsSync(serverCertificatePath)) {
    return null;
  }
  const output = execFileSync(
    openSslPath,
    ['x509', '-in', SERVER_CERTIFICATE_FILE_NAME, '-noout', '-enddate'],
    { cwd: certificateDirectory, encoding: 'utf8' },
  );
  const expiresAt = new Date(output.trim().replace(/^notAfter=/, ''));
  // 读不出有效期就按没有证书处理，重新签一张，免得拿一张可能过期的证书去启动。
  return Number.isNaN(expiresAt.getTime()) ? null : expiresAt;
}

function readIssuedHostNames(certificateDirectory) {
  const metadataPath = path.join(certificateDirectory, SERVER_METADATA_FILE_NAME);
  if (!existsSync(metadataPath)) {
    return null;
  }
  try {
    return JSON.parse(readFileSync(metadataPath, 'utf8')).hostNames ?? null;
  } catch {
    return null;
  }
}

/**
 * 准备好 HTTPS 需要的三样东西：根证书、服务器证书和它的私钥。
 * 根证书只建一次（手机上信任一次就行）；服务器证书在地址变了或快过期时重新签，手机不用再做任何事。
 */
export function ensureCertificates(certificateDirectory) {
  mkdirSync(certificateDirectory, { recursive: true });
  const openSslPath = findOpenSsl();
  const rootKeyPath = path.join(certificateDirectory, ROOT_KEY_FILE_NAME);
  const rootCertificatePath = path.join(certificateDirectory, ROOT_CERTIFICATE_FILE_NAME);
  if (!existsSync(rootKeyPath) || !existsSync(rootCertificatePath)) {
    createRootCa(openSslPath, certificateDirectory);
  }

  const hostNames = [
    'DNS:localhost',
    'DNS:posecamera.local',
    'IP:127.0.0.1',
    ...getLanIpAddresses().map((ipAddress) => `IP:${ipAddress}`),
  ];
  const certificateExpiresAt = readServerCertificateExpiry(openSslPath, certificateDirectory);
  const renewalLeadMilliseconds = SERVER_CERTIFICATE_RENEW_AHEAD_DAYS * DAY_IN_MILLISECONDS;
  const isExpiringSoon =
    certificateExpiresAt === null
    || certificateExpiresAt.getTime() - Date.now() < renewalLeadMilliseconds;
  const issuedHostNames = readIssuedHostNames(certificateDirectory);
  const haveHostNamesChanged =
    issuedHostNames === null || issuedHostNames.join('|') !== hostNames.join('|');
  if (isExpiringSoon || haveHostNamesChanged) {
    issueServerCertificate(openSslPath, certificateDirectory, hostNames);
    writeFileSync(
      path.join(certificateDirectory, SERVER_METADATA_FILE_NAME),
      `${JSON.stringify({ hostNames }, null, 2)}\n`,
    );
  }

  return {
    key: readFileSync(path.join(certificateDirectory, SERVER_KEY_FILE_NAME)),
    cert: readFileSync(path.join(certificateDirectory, SERVER_CERTIFICATE_FILE_NAME)),
    rootCertificatePath,
  };
}

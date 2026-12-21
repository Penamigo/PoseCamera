import { spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureCertificates } from './certificates.mjs';
import { createStaticServer, listen } from './staticServer.mjs';

/**
 * 在电脑上自动验证测试页：不开窗口启动 Chrome，加载测试页，喂几张真人照片，
 * 把引擎给出的分数、提示语和截图取回来核对。手机上的摄像头效果不在这里验证。
 *
 * 用法：npm run lab:test（先执行 npm run lab:build 和 npm run lab:samples）
 */
const labDirectory = path.dirname(fileURLToPath(import.meta.url));
const outputDirectory = path.join(labDirectory, 'dist');
const samplesDirectory = path.join(labDirectory, 'samples');
const screenshotDirectory = path.join(outputDirectory, 'e2e');
const browserProfileDirectory = path.join(outputDirectory, 'e2e-browser-profile');

const VIEWPORT = { width: 430, height: 932, deviceScaleFactor: 2 };
const READY_TIMEOUT_MS = 120000;
const STEP_TIMEOUT_MS = 30000;
const POLL_INTERVAL_MS = 250;
const BROWSER_START_TIMEOUT_MS = 20000;
/** 模板来自同一张照片时分数应该接近满分；留一点余量给浮点误差。 */
const SAME_POSE_MINIMUM_SCORE = 97;
const DIFFERENT_POSE_MAXIMUM_SCORE = 90;

const SAMPLES = {
  standing: 'person-standing.jpg',
  otherPose: 'person-other-pose.jpg',
  noPerson: 'no-person.jpg',
};

const BROWSER_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
];

class DevToolsSession {
  constructor(webSocket) {
    this.webSocket = webSocket;
    this.nextMessageId = 1;
    this.pendingResponses = new Map();
    this.eventHandlers = new Map();
    webSocket.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (message.id !== undefined) {
        const pendingResponse = this.pendingResponses.get(message.id);
        this.pendingResponses.delete(message.id);
        if (!pendingResponse) {
          return;
        }
        if (message.error) {
          pendingResponse.reject(new Error(message.error.message));
        } else {
          pendingResponse.resolve(message.result);
        }
        return;
      }
      (this.eventHandlers.get(message.method) ?? []).forEach((handler) => handler(message.params));
    });
  }

  static connect(webSocketUrl) {
    return new Promise((resolve, reject) => {
      const webSocket = new WebSocket(webSocketUrl);
      webSocket.addEventListener('open', () => resolve(new DevToolsSession(webSocket)));
      webSocket.addEventListener('error', () => {
        reject(new Error(`连不上浏览器的调试接口：${webSocketUrl}`));
      });
    });
  }

  send(method, params = {}) {
    const messageId = this.nextMessageId;
    this.nextMessageId += 1;
    return new Promise((resolve, reject) => {
      this.pendingResponses.set(messageId, { resolve, reject });
      this.webSocket.send(JSON.stringify({ id: messageId, method, params }));
    });
  }

  on(method, handler) {
    this.eventHandlers.set(method, [...(this.eventHandlers.get(method) ?? []), handler]);
  }

  async evaluate(expression) {
    const { result, exceptionDetails } = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (exceptionDetails) {
      throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    }
    return result.value;
  }

  async takeScreenshot(fileName) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(path.join(screenshotDirectory, fileName), Buffer.from(data, 'base64'));
  }

  close() {
    this.webSocket.close();
  }
}

function findBrowser() {
  const browserPath = BROWSER_CANDIDATES.find((candidate) => existsSync(candidate));
  if (!browserPath) {
    throw new Error('找不到 Chrome 或 Edge，没法做自动验证。');
  }
  return browserPath;
}

function launchBrowser() {
  const browserPath = findBrowser();
  rmSync(browserProfileDirectory, { recursive: true, force: true });
  const browserProcess = spawn(
    browserPath,
    [
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${browserProfileDirectory}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-background-networking',
      '--enable-unsafe-swiftshader',
      `--window-size=${VIEWPORT.width},${VIEWPORT.height}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  return new Promise((resolve, reject) => {
    let standardError = '';
    const timeoutId = setTimeout(() => {
      browserProcess.kill();
      reject(new Error('浏览器没有在规定时间内启动。'));
    }, BROWSER_START_TIMEOUT_MS);
    browserProcess.stderr.setEncoding('utf8');
    browserProcess.stderr.on('data', (chunk) => {
      standardError += chunk;
      const match = standardError.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) {
        clearTimeout(timeoutId);
        resolve({ browserProcess, devToolsBrowserWebSocketUrl: match[1] });
      }
    });
    browserProcess.on('exit', (exitCode) => {
      clearTimeout(timeoutId);
      reject(new Error(`浏览器启动后马上退出了（退出码 ${exitCode}）。`));
    });
  });
}

async function openPageSession(devToolsBrowserWebSocketUrl) {
  const debuggingPort = new URL(devToolsBrowserWebSocketUrl).port;
  const targetsResponse = await fetch(`http://127.0.0.1:${debuggingPort}/json/list`);
  const pageTarget = (await targetsResponse.json()).find((target) => target.type === 'page');
  if (!pageTarget) {
    throw new Error('浏览器里没有可以操作的页面。');
  }
  return DevToolsSession.connect(pageTarget.webSocketDebuggerUrl);
}

async function pollUntil(readValue, isDone, description, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await readValue();
    if (isDone(value)) {
      return value;
    }
    if (Date.now() > deadline) {
      throw new Error(`等不到「${description}」。`);
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }
}

function buildSampleFileMap() {
  if (!existsSync(samplesDirectory)) {
    throw new Error(`找不到测试照片目录 ${samplesDirectory}。请先执行 npm run lab:samples。`);
  }
  return Object.fromEntries(
    readdirSync(samplesDirectory)
      .filter((fileName) => /\.(jpe?g|png|webp)$/i.test(fileName))
      .map((fileName) => [`/samples/${fileName}`, path.join(samplesDirectory, fileName)]),
  );
}

function createChecks() {
  const checks = [];
  return {
    add(name, isPassed, detail) {
      checks.push({ name, isPassed, detail });
      console.log(`${isPassed ? '通过' : '失败'} | ${name} | ${detail}`);
    },
    get failedCount() {
      return checks.filter((check) => !check.isPassed).length;
    },
  };
}

/**
 * HTTPS 的证书要经得起反复启动：第一次生成，之后原样复用，电脑的地址变了才重新签服务器证书。
 * 这段逻辑平时只有启动服务时才走到，在这里跑一遍，免得等到第二次启动才发现起不来。
 */
function checkCertificates(checks) {
  const certificateDirectory = path.join(screenshotDirectory, 'certs');
  const metadataPath = path.join(certificateDirectory, 'server.json');
  try {
    const first = ensureCertificates(certificateDirectory);
    const rootCertificateBefore = readFileSync(first.rootCertificatePath);
    const reused = ensureCertificates(certificateDirectory);
    checks.add(
      'HTTPS 证书第二次启动时原样复用',
      reused.cert.equals(first.cert) && reused.key.equals(first.key),
      '没有重新签发',
    );
    // 把记录里的地址删掉一个，等同于电脑换了网络。
    const metadata = JSON.parse(readFileSync(metadataPath, 'utf8'));
    writeFileSync(metadataPath, JSON.stringify({ hostNames: metadata.hostNames.slice(1) }));
    const reissued = ensureCertificates(certificateDirectory);
    const isServerCertificateReissued = !reissued.cert.equals(first.cert);
    const isRootCertificateKept =
      readFileSync(reissued.rootCertificatePath).equals(rootCertificateBefore);
    const isAddressListRestored = JSON.parse(
      readFileSync(metadataPath, 'utf8'),
    ).hostNames.join('|') === metadata.hostNames.join('|');
    checks.add(
      '电脑的地址变了会重新签服务器证书，根证书不变',
      isServerCertificateReissued && isRootCertificateKept && isAddressListRestored,
      `服务器证书${isServerCertificateReissued ? '已' : '没有'}重签，`
        + `根证书${isRootCertificateKept ? '没有' : '被'}改动，`
        + `地址记录${isAddressListRestored ? '已' : '没有'}恢复`,
    );
  } catch (error) {
    checks.add(
      'HTTPS 证书能生成并复用',
      false,
      error instanceof Error ? error.message : String(error),
    );
  }
}

async function run() {
  rmSync(screenshotDirectory, { recursive: true, force: true });
  mkdirSync(screenshotDirectory, { recursive: true });
  const server = createStaticServer({
    rootDirectory: outputDirectory,
    extraFiles: buildSampleFileMap(),
  });
  const port = await listen(server, 0, '127.0.0.1');
  const baseUrl = `http://127.0.0.1:${port}`;
  const checks = createChecks();
  const consoleErrors = [];
  checkCertificates(checks);
  let browserProcess;
  let session;
  try {
    const launchedBrowser = await launchBrowser();
    browserProcess = launchedBrowser.browserProcess;
    session = await openPageSession(launchedBrowser.devToolsBrowserWebSocketUrl);
    session.on('Runtime.exceptionThrown', ({ exceptionDetails }) => {
      consoleErrors.push(exceptionDetails.exception?.description ?? exceptionDetails.text);
    });
    session.on('Runtime.consoleAPICalled', ({ type, args }) => {
      if (type === 'error') {
        consoleErrors.push(
          (args ?? [])
            .map((argument) => argument.value ?? argument.description)
            .join(' '),
        );
      }
    });
    session.on('Log.entryAdded', ({ entry }) => {
      if (entry.level === 'error') {
        consoleErrors.push(entry.text);
      }
    });
    await session.send('Page.enable');
    await session.send('Runtime.enable');
    await session.send('Log.enable');
    await session.send('Emulation.setDeviceMetricsOverride', { ...VIEWPORT, mobile: true });

    const standingImageUrl = `${baseUrl}/samples/${SAMPLES.standing}`;
    await session.send('Page.navigate', {
      url: `${baseUrl}/?image=${encodeURIComponent(standingImageUrl)}`,
    });
    await pollUntil(
      () => session.evaluate('window.poseLabStatus?.state'),
      (state) => state === 'ready' || state === 'failed',
      '姿态识别加载完成',
      READY_TIMEOUT_MS,
    );
    const loadingStatus = await session.evaluate('window.poseLabStatus');
    checks.add(
      '姿态识别加载成功',
      loadingStatus.state === 'ready',
      loadingStatus.state === 'ready' ? '页面就绪' : loadingStatus.error,
    );
    if (loadingStatus.state !== 'ready') {
      return;
    }
    await session.evaluate('window.poseLab.updateSettings({ isDebugSkeletonVisible: true })');
    const getSnapshot = () => session.evaluate('window.poseLab.getSnapshot()');
    const framesProcessed = () => session.evaluate('window.poseLab.getSnapshot().framesProcessed');
    let snapshot = await pollUntil(
      getSnapshot,
      (value) => value.framesProcessed >= 1,
      '第一张照片处理完',
      STEP_TIMEOUT_MS,
    );

    checks.add(
      '正面站立的照片里检测到了人',
      snapshot.pose !== null,
      snapshot.pose === null
        ? '没检测到'
        : `检测方式 ${snapshot.delegate}，单帧 ${snapshot.detectionMilliseconds.toFixed(0)} 毫秒`,
    );
    if (snapshot.pose === null) {
      return;
    }
    await session.takeScreenshot('01-detected-skeleton.png');

    /** 镜像显示时，引擎坐标画到画布上的横坐标。 */
    const resolveMirroredCanvasX = (pose) =>
      snapshot.layout.canvasWidth - pose.x * snapshot.layout.canvasHeight;
    const showImageAndWaitForNextFrame = async (imageUrl, options) => {
      const framesBefore = snapshot.framesProcessed;
      await session.evaluate(
        `window.poseLab.useImageSource(${JSON.stringify(imageUrl)}, ${JSON.stringify(options)})`,
      );
      snapshot = await pollUntil(
        getSnapshot,
        (value) => value.framesProcessed > framesBefore,
        '新照片处理完',
        STEP_TIMEOUT_MS,
      );
    };

    // 先用风景照确认场景识别和按场景自动挑姿势的整条链路是通的。
    await showImageAndWaitForNextFrame(`${baseUrl}/samples/${SAMPLES.noPerson}`);
    const sceneLabelsText = (snapshot.sceneObservation?.labels ?? [])
      .slice(0, 5)
      .map((label) => `${label.identifier} ${label.confidence.toFixed(2)}`)
      .join('，');
    checks.add(
      '风景照里识别出户外场景，并按场景自动选了内置姿势',
      snapshot.sceneId === 'outdoor' && snapshot.templateId === 'builtin-arms-up',
      `场景 ${snapshot.sceneId ?? '未识别'}，姿势 ${snapshot.templateId ?? '无'}，标签：${sceneLabelsText}`,
    );
    await showImageAndWaitForNextFrame(standingImageUrl);

    // 照片里的人面向镜头，她的左肩在画面右侧。看检测器把哪个叫「左」，就知道它按画面还是按本人命名。
    const [detectorLeftShoulder, detectorRightShoulder] = snapshot.detectedLandmarks
      ? [snapshot.detectedLandmarks[11], snapshot.detectedLandmarks[12]]
      : [];
    const doesDetectorNameImageLeft = detectorLeftShoulder.x < detectorRightShoulder.x;
    console.log(`发现 | 检测器把 left_shoulder 标在画面左侧：${doesDetectorNameImageLeft}`);
    await session.evaluate(
      `window.poseLab.updateSettings({ doesDetectorNameImageLeft: ${doesDetectorNameImageLeft} })`,
    );
    snapshot = await getSnapshot();
    const { x: leftShoulderImageX } = snapshot.pose[5];
    const { x: rightShoulderImageX } = snapshot.pose[6];
    checks.add(
      '校正后引擎里的「左肩」确实是本人的左肩（在后置摄像头画面里位于右侧）',
      leftShoulderImageX > rightShoulderImageX,
      `左肩 x=${leftShoulderImageX.toFixed(3)}，右肩 x=${rightShoulderImageX.toFixed(3)}`,
    );

    const captureTemplateScript =
      'window.poseLab.setTemplates(['
      + 'window.poseLab.captureCurrentPoseAsTemplate(\'e2e-standing\', \'站立样本\')])';
    await session.evaluate(captureTemplateScript);
    const framesAfterTemplate = snapshot.framesProcessed;
    snapshot = await pollUntil(
      getSnapshot,
      (value) => value.framesProcessed > framesAfterTemplate,
      '模板生效',
      STEP_TIMEOUT_MS,
    );
    checks.add(
      '模板来自同一张照片时分数接近满分',
      snapshot.frame.score >= SAME_POSE_MINIMUM_SCORE,
      `分数 ${snapshot.frame.score.toFixed(1)}，提示语「${snapshot.frame.correctionHint}」`,
    );
    const unmirroredPose = snapshot.pose;
    await session.takeScreenshot('02-guide-same-pose.png');

    await showImageAndWaitForNextFrame(standingImageUrl, { mirror: true });
    checks.add(
      '同一张照片左右镜像显示（相当于自拍画面）后分数不变',
      snapshot.frame.score >= SAME_POSE_MINIMUM_SCORE,
      `分数 ${snapshot.frame.score.toFixed(1)}，提示语「${snapshot.frame.correctionHint}」`,
    );
    checks.add(
      '镜像只是显示方式，引擎看到的姿势和镜像前一模一样',
      JSON.stringify(snapshot.pose) === JSON.stringify(unmirroredPose),
      JSON.stringify(snapshot.pose) === JSON.stringify(unmirroredPose) ? '完全一致' : '不一致',
    );
    const leftShoulderCanvasX = resolveMirroredCanvasX(snapshot.pose[5]);
    const rightShoulderCanvasX = resolveMirroredCanvasX(snapshot.pose[6]);
    checks.add(
      '镜像显示时本人的左肩画在画面左侧，就像照镜子',
      leftShoulderCanvasX < rightShoulderCanvasX,
      `左肩画在 x=${leftShoulderCanvasX.toFixed(0)}，右肩画在 x=${rightShoulderCanvasX.toFixed(0)}`,
    );
    await session.takeScreenshot('03-guide-mirrored-display.png');

    await showImageAndWaitForNextFrame(standingImageUrl, { isOtherHand: true });
    checks.add(
      '换另一只手做同一个动作，也被认成同一个姿势',
      snapshot.frame.score >= SAME_POSE_MINIMUM_SCORE,
      `分数 ${snapshot.frame.score.toFixed(1)}，提示语「${snapshot.frame.correctionHint}」`,
    );
    await session.takeScreenshot('04-guide-other-hand.png');

    await showImageAndWaitForNextFrame(`${baseUrl}/samples/${SAMPLES.otherPose}`);
    checks.add('另一张站姿的照片里检测到了人', snapshot.pose !== null, snapshot.pose === null ? '没检测到' : '检测到了');
    await session.takeScreenshot('05-guide-different-pose.png');
    if (snapshot.pose !== null) {
      checks.add(
        '换成另一个人的站姿后分数下降，并给出纠错提示',
        snapshot.frame.score < DIFFERENT_POSE_MAXIMUM_SCORE
          && typeof snapshot.frame.correctionHint === 'string',
        `分数 ${snapshot.frame.score.toFixed(1)}，提示语「${snapshot.frame.correctionHint}」`,
      );
    }

    await showImageAndWaitForNextFrame(`${baseUrl}/samples/${SAMPLES.noPerson}`);
    checks.add(
      '没有人的风景照不引导',
      snapshot.pose === null && snapshot.frame.isPersonTracked === false,
      snapshot.pose === null ? '没有检测到人' : '检测到了人',
    );
    await session.takeScreenshot('06-no-person.png');

    const isPhotoTaken = await session.evaluate(
      [
        '(async () => {',
        'await window.poseLab.takePhoto();',
        'return !document.getElementById("photoDialog").hidden;',
        '})()',
      ].join(' '),
    );
    checks.add('手动拍照会弹出照片预览', isPhotoTaken === true, isPhotoTaken ? '已弹出' : '没弹出');
    await session.evaluate('document.getElementById("closePhotoButton").click()');

    checks.add(
      '页面没有报脚本错误',
      consoleErrors.length === 0,
      consoleErrors.length === 0 ? '没有错误' : consoleErrors.slice(0, 3).join('；'),
    );
  } finally {
    // 先让浏览器自己正常退出；不这样的话，渲染进程会留在后台。
    if (session) {
      await session.send('Browser.close').catch(() => {});
      session.close();
    }
    if (browserProcess && browserProcess.exitCode === null) {
      await Promise.race([
        new Promise((resolve) => browserProcess.once('exit', resolve)),
        new Promise((resolve) => setTimeout(resolve, 5000)),
      ]);
      if (browserProcess.exitCode === null) {
        browserProcess.kill();
      }
    }
    await new Promise((resolve) => server.close(resolve));
    rmSync(browserProfileDirectory, { recursive: true, force: true });
  }
  console.log(`截图保存在 ${screenshotDirectory}`);
  if (checks.failedCount > 0) {
    process.exitCode = 1;
  }
}

run().catch((error) => {
  console.error(`自动验证没跑完：${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});

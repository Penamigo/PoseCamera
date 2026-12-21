import {
  DEFAULT_AUTO_SHUTTER_CONFIG,
  FRAMING_HINT_TEXT,
  SCENE_LABELS,
  isSceneId,
  pickTemplateForScene,
  type GuidanceFrame,
  type PoseTemplate,
} from '../../../src/core';
import { BenchApp, type BenchSettings, type BenchSnapshot } from './benchApp';
import { PoseDetector } from './poseDetector';
import { SceneClassifier } from './sceneClassifier';
import {
  deleteSavedTemplate,
  isBuiltInTemplate,
  loadAllTemplates,
  saveTemplate,
} from './templateStore';

const VENDOR_BASE_URL = './vendor';
const NO_TEMPLATE_VALUE = '';
/** 操作结果的提示（比如「已保存」）停留的时间，不然会被下一帧立刻冲掉。 */
const TRANSIENT_STATUS_DURATION_MS = 3000;
const MATCHED_SCORE_COLOR = '#34c759';
const ALMOST_MATCHED_SCORE_COLOR = '#ffd60a';
const MISSED_SCORE_COLOR = '#ff453a';

type ShowImageOptions = {
  /** 像自拍那样左右镜像显示。 */
  mirror?: boolean;
  /** 模拟「换另一只手做同一个动作」，只给自动验证用。 */
  isOtherHand?: boolean;
};

type BenchApi = {
  getSnapshot: () => BenchSnapshot;
  useImageSource: (imageUrl: string, options?: ShowImageOptions) => Promise<void>;
  setTemplates: (nextTemplates: PoseTemplate[]) => void;
  selectTemplate: (templateId: string | null) => void;
  captureCurrentPoseAsTemplate: (templateId: string, templateName: string) => PoseTemplate;
  updateSettings: (partialSettings: Partial<BenchSettings>) => void;
  takePhoto: () => Promise<void>;
};

type BenchStatus = {
  state: 'loading' | 'ready' | 'failed';
  error?: string;
};

declare global {
  interface Window {
    poseLab?: BenchApi;
    poseLabStatus?: BenchStatus;
  }
}

const elements = {
  videoElement: getRequiredElement<HTMLVideoElement>('cameraVideo'),
  videoCanvas: getRequiredElement<HTMLCanvasElement>('videoCanvas'),
  overlayCanvas: getRequiredElement<HTMLCanvasElement>('overlayCanvas'),
  startScreen: getRequiredElement<HTMLDivElement>('startScreen'),
  startCameraButton: getRequiredElement<HTMLButtonElement>('startCameraButton'),
  photoFileInput: getRequiredElement<HTMLInputElement>('photoFileInput'),
  controlBar: getRequiredElement<HTMLElement>('controlBar'),
  sceneBadge: getRequiredElement<HTMLDivElement>('sceneBadge'),
  posePanelButton: getRequiredElement<HTMLButtonElement>('posePanelButton'),
  posePanel: getRequiredElement<HTMLDivElement>('posePanel'),
  guideModeButton: getRequiredElement<HTMLButtonElement>('guideModeButton'),
  captureModeButton: getRequiredElement<HTMLButtonElement>('captureModeButton'),
  templateSelect: getRequiredElement<HTMLSelectElement>('templateSelect'),
  switchCameraButton: getRequiredElement<HTMLButtonElement>('switchCameraButton'),
  swapSidesButton: getRequiredElement<HTMLButtonElement>('swapSidesButton'),
  skeletonButton: getRequiredElement<HTMLButtonElement>('skeletonButton'),
  captureTools: getRequiredElement<HTMLDivElement>('captureTools'),
  templateNameInput: getRequiredElement<HTMLInputElement>('templateNameInput'),
  saveTemplateButton: getRequiredElement<HTMLButtonElement>('saveTemplateButton'),
  deleteTemplateButton: getRequiredElement<HTMLButtonElement>('deleteTemplateButton'),
  statusBanner: getRequiredElement<HTMLDivElement>('statusBanner'),
  debugPanel: getRequiredElement<HTMLElement>('debugPanel'),
  bottomBar: getRequiredElement<HTMLElement>('bottomBar'),
  scoreDisplay: getRequiredElement<HTMLDivElement>('scoreDisplay'),
  hintDisplay: getRequiredElement<HTMLDivElement>('hintDisplay'),
  holdProgressFill: getRequiredElement<HTMLDivElement>('holdProgressFill'),
  autoShutterButton: getRequiredElement<HTMLButtonElement>('autoShutterButton'),
  shutterButton: getRequiredElement<HTMLButtonElement>('shutterButton'),
  photoDialog: getRequiredElement<HTMLDivElement>('photoDialog'),
  photoPreview: getRequiredElement<HTMLImageElement>('photoPreview'),
  savePhotoButton: getRequiredElement<HTMLButtonElement>('savePhotoButton'),
  closePhotoButton: getRequiredElement<HTMLButtonElement>('closePhotoButton'),
};

function getRequiredElement<T extends HTMLElement>(elementId: string): T {
  const element = document.getElementById(elementId);
  if (!element) {
    throw new Error(`页面上找不到 #${elementId}`);
  }
  return element as T;
}

let bench: BenchApp | null = null;
let templates: PoseTemplate[] = [];
/** 用户手动选的模板；null 表示自动跟随场景识别。 */
let manualTemplateId: string | null = null;
/** 当前真正交给引擎的模板，换了模板才重建引导。 */
let appliedTemplateId: string | null = null;
/** 场景识别去抖之后当前生效的场景。 */
let activeSceneId: string | null = null;
let settings: BenchSettings = {
  // 实测 MediaPipe 的「左」就是本人的左（把 left_shoulder 标在正面站立者的右手那侧），所以不用交换。
  doesDetectorNameImageLeft: false,
  isAutoShutterEnabled: true,
  isDebugSkeletonVisible: false,
};
let stickyStatus: string | null = null;
let transientStatus: { text: string; expiresAtMs: number } | null = null;
let photoObjectUrl: string | null = null;
let photoBlob: Blob | null = null;
/** 自动拍完一张之后置位，直到人离开目标姿势才解除，期间不再自动拍。 */
let isWaitingForPoseReset = false;

function requireBench(): BenchApp {
  if (!bench) {
    throw new Error('姿态识别还没加载完，请稍等。');
  }
  return bench;
}

function resolveHintText(frame: GuidanceFrame): string {
  if (!frame.isPersonTracked) {
    return '';
  }
  if (frame.correctionHint) {
    return frame.correctionHint;
  }
  if (settings.isAutoShutterEnabled && frame.autoShutter.phase === 'holding') {
    return '保持住';
  }
  return frame.score >= DEFAULT_AUTO_SHUTTER_CONFIG.threshold ? '姿势到位' : '';
}

function resolveStatusText(snapshot: BenchSnapshot): string | null {
  if (stickyStatus) {
    return stickyStatus;
  }
  if (transientStatus && performance.now() < transientStatus.expiresAtMs) {
    return transientStatus.text;
  }
  if (snapshot.framesProcessed === 0) {
    return '正在等待画面';
  }
  if (appliedTemplateId === null) {
    return activeSceneId === null ? '正在识别场景…' : '这个场景暂时没有合适的姿势';
  }
  if (!snapshot.pose) {
    return '没有检测到人';
  }
  const framingHint = snapshot.frame?.framingHint;
  return framingHint ? FRAMING_HINT_TEXT[framingHint] : null;
}

function renderSceneBadge(): void {
  const sceneLabel = activeSceneId && isSceneId(activeSceneId) ? SCENE_LABELS[activeSceneId] : null;
  const activeTemplate = templates.find((template) => template.id === appliedTemplateId);
  const poseLabel = activeTemplate ? activeTemplate.name : '等待识别';
  const manualLabel = manualTemplateId === null ? '' : '手动 · ';
  elements.sceneBadge.textContent =
    `${sceneLabel ? `场景：${sceneLabel}` : '正在识别场景…'} · ${manualLabel}${poseLabel}`;
}

function renderStatusBanner(statusText: string | null): void {
  elements.statusBanner.hidden = statusText === null;
  elements.statusBanner.textContent = statusText ?? '';
}

function renderSnapshot(snapshot: BenchSnapshot): void {
  if (snapshot.sceneId !== activeSceneId) {
    activeSceneId = snapshot.sceneId;
    if (manualTemplateId === null && applyTemplateForCurrentState()) {
      // 换了模板时 setTemplate 会重画并再次进入这里，那一轮已经用新模板渲染过了。
      return;
    }
  }
  const { frame } = snapshot;
  const { threshold, releaseThreshold } = DEFAULT_AUTO_SHUTTER_CONFIG;
  if (isWaitingForPoseReset && (!frame?.isPersonTracked || frame.score < releaseThreshold)) {
    isWaitingForPoseReset = false;
  }
  const score = frame ? Math.round(frame.score) : 0;
  elements.scoreDisplay.textContent = frame ? `${score}` : '--';
  elements.scoreDisplay.style.color =
    !frame || score < releaseThreshold
      ? MISSED_SCORE_COLOR
      : score < threshold
        ? ALMOST_MATCHED_SCORE_COLOR
        : MATCHED_SCORE_COLOR;
  elements.hintDisplay.textContent = frame ? resolveHintText(frame) : '';
  elements.holdProgressFill.style.width = frame
    ? `${Math.round(frame.autoShutter.progress * 100)}%`
    : '0%';

  renderStatusBanner(resolveStatusText(snapshot));
  renderSceneBadge();

  elements.debugPanel.hidden = !settings.isDebugSkeletonVisible;
  elements.debugPanel.textContent = settings.isDebugSkeletonVisible
    ? `${snapshot.delegate} · 检测 ${snapshot.detectionMilliseconds.toFixed(0)} 毫秒 · ${
        snapshot.isCameraActive ? '摄像头' : '照片'
      }`
    : '';
}

function renderTemplateSelect(): void {
  elements.templateSelect.replaceChildren();
  const autoOption = document.createElement('option');
  autoOption.value = NO_TEMPLATE_VALUE;
  autoOption.textContent = '自动（跟随场景）';
  elements.templateSelect.append(autoOption);
  templates.forEach((template) => {
    const option = document.createElement('option');
    option.value = template.id;
    option.textContent = template.name;
    elements.templateSelect.append(option);
  });
  elements.templateSelect.value = manualTemplateId ?? NO_TEMPLATE_VALUE;
}

/** 按当前场景（或用户手动选的模板）算出该用哪个模板。 */
function resolveEffectiveTemplate(): PoseTemplate | null {
  if (manualTemplateId) {
    return templates.find((template) => template.id === manualTemplateId) ?? null;
  }
  return pickTemplateForScene(templates, activeSceneId);
}

/** 把当前该用的模板交给引擎；模板真的换了才重建引导，返回是否换了。 */
function applyTemplateForCurrentState(): boolean {
  const template = resolveEffectiveTemplate();
  const nextId = template?.id ?? null;
  renderTemplateSelect();
  refreshDeleteTemplateButton();
  renderSceneBadge();
  if (nextId === appliedTemplateId) {
    return false;
  }
  appliedTemplateId = nextId;
  requireBench().setTemplate(template);
  return true;
}

function applyTemplates(nextTemplates: PoseTemplate[]): void {
  templates = nextTemplates;
  if (
    manualTemplateId !== null
    && !templates.some((template) => template.id === manualTemplateId)
  ) {
    manualTemplateId = null;
  }
  applyTemplateForCurrentState();
}

function setMode(mode: 'guide' | 'capture'): void {
  requireBench().setMode(mode);
  const isCaptureMode = mode === 'capture';
  elements.guideModeButton.classList.toggle('selected', !isCaptureMode);
  elements.captureModeButton.classList.toggle('selected', isCaptureMode);
  elements.captureTools.hidden = !isCaptureMode;
  refreshDeleteTemplateButton();
}

function refreshDeleteTemplateButton(): void {
  const effectiveTemplateId = manualTemplateId ?? appliedTemplateId;
  elements.deleteTemplateButton.disabled =
    elements.captureTools.hidden !== false
    || !templates.some(
      (template) => template.id === effectiveTemplateId && !isBuiltInTemplate(template),
    );
}

function renderSettingButtons(): void {
  elements.swapSidesButton.textContent = settings.doesDetectorNameImageLeft
    ? '左右交换：开'
    : '左右交换：关';
  elements.skeletonButton.textContent = settings.isDebugSkeletonVisible ? '骨架：开' : '骨架：关';
  elements.autoShutterButton.textContent = settings.isAutoShutterEnabled
    ? '自动拍照：开'
    : '自动拍照：关';
}

/** isSticky 的提示一直留到出错的原因被处理；普通提示停留几秒后被画面状态接替。 */
function showStatus(message: string | null, options: { isSticky?: boolean } = {}): void {
  if (options.isSticky) {
    stickyStatus = message;
    transientStatus = null;
  } else {
    transientStatus =
      message === null
        ? null
        : { text: message, expiresAtMs: performance.now() + TRANSIENT_STATUS_DURATION_MS };
  }
  renderStatusBanner(message);
}

function enterRunningUi(): void {
  elements.startScreen.hidden = true;
  elements.controlBar.hidden = false;
  elements.bottomBar.hidden = false;
}

async function startWithCamera(isFacingUser: boolean): Promise<void> {
  // 证书没被信任时（只是在警告页上点了「访问此网站」），浏览器同样不让页面用摄像头。
  if (!window.isSecureContext) {
    showStatus(
      '这个连接没有被手机信任，浏览器不允许打开摄像头。先安装并信任测试页的证书，再刷新页面。',
      { isSticky: true },
    );
    return;
  }
  try {
    await requireBench().startCamera(isFacingUser);
    stickyStatus = null;
    enterRunningUi();
    elements.switchCameraButton.textContent = requireBench().isShowingCameraFacingUser
      ? '切到后置'
      : '切到前置';
    await requestScreenWakeLock();
  } catch (error) {
    const isPermissionDenied = error instanceof DOMException && error.name === 'NotAllowedError';
    showStatus(
      isPermissionDenied
        ? '没有拿到摄像头权限。到 设置 > Safari > 相机 里允许后刷新页面；还不行的话，说明证书还没被信任。'
        : '打不开摄像头，换一个浏览器或者检查摄像头有没有被占用。',
      { isSticky: true },
    );
  }
}

async function requestScreenWakeLock(): Promise<void> {
  try {
    await navigator.wakeLock?.request('screen');
  } catch {
    // 浏览器不支持常亮就算了，不影响功能。
  }
}

async function takePhoto(): Promise<void> {
  const blob = await requireBench().createPhotoBlob();
  if (!blob) {
    return;
  }
  releasePhotoResources();
  photoBlob = blob;
  photoObjectUrl = URL.createObjectURL(blob);
  elements.photoPreview.src = photoObjectUrl;
  elements.photoDialog.hidden = false;
}

function releasePhotoResources(): void {
  elements.photoPreview.removeAttribute('src');
  if (photoObjectUrl !== null) {
    URL.revokeObjectURL(photoObjectUrl);
    photoObjectUrl = null;
  }
  photoBlob = null;
}

function closePhotoDialog(): void {
  elements.photoDialog.hidden = true;
  releasePhotoResources();
  // 关掉预览之后先不算数：等人离开过目标姿势，下一次自动拍照才会触发。
  // 否则预览刚关、人还摆着同一个姿势，就又被拍一张。
  isWaitingForPoseReset = true;
  bench?.notifyAutoCaptureFinished();
}

function handleAutoCapture(): void {
  bench?.notifyAutoCaptureFinished();
  if (isWaitingForPoseReset) {
    return;
  }
  void takePhoto();
}

async function savePhoto(): Promise<void> {
  if (!photoObjectUrl || !photoBlob) {
    return;
  }
  const photoFile = new File([photoBlob], `posecamera-${Date.now()}.jpg`, {
    type: photoBlob.type,
  });
  const isSharingSupported =
    typeof navigator.canShare === 'function' && navigator.canShare({ files: [photoFile] });
  if (isSharingSupported) {
    try {
      await navigator.share({ files: [photoFile] });
    } catch {
      // 用户关掉了分享面板，留在预览界面。
    }
    return;
  }
  // 不支持分享文件的浏览器：新开一页显示原图，长按就能存到照片。
  window.open(photoObjectUrl, '_blank');
}

function bindEvents(): void {
  elements.startCameraButton.addEventListener('click', () => {
    void startWithCamera(true);
  });
  elements.photoFileInput.addEventListener('change', () => {
    const photoFile = elements.photoFileInput.files?.[0];
    if (!photoFile) {
      return;
    }
    void showPhotoFile(photoFile);
  });
  elements.posePanelButton.addEventListener('click', () => {
    elements.posePanel.hidden = !elements.posePanel.hidden;
  });
  elements.guideModeButton.addEventListener('click', () => setMode('guide'));
  elements.captureModeButton.addEventListener('click', () => setMode('capture'));
  elements.templateSelect.addEventListener('change', () => {
    selectTemplate(elements.templateSelect.value || null);
  });
  elements.switchCameraButton.addEventListener('click', () => {
    void startWithCamera(!requireBench().isShowingCameraFacingUser);
  });
  elements.swapSidesButton.addEventListener('click', () => {
    updateSettings({ doesDetectorNameImageLeft: !settings.doesDetectorNameImageLeft });
  });
  elements.skeletonButton.addEventListener('click', () => {
    updateSettings({ isDebugSkeletonVisible: !settings.isDebugSkeletonVisible });
  });
  elements.autoShutterButton.addEventListener('click', () => {
    updateSettings({ isAutoShutterEnabled: !settings.isAutoShutterEnabled });
  });
  elements.shutterButton.addEventListener('click', () => {
    void takePhoto();
  });
  elements.closePhotoButton.addEventListener('click', closePhotoDialog);
  elements.savePhotoButton.addEventListener('click', () => {
    void savePhoto();
  });
  elements.saveTemplateButton.addEventListener('click', saveCurrentPoseAsTemplate);
  elements.deleteTemplateButton.addEventListener('click', deleteSelectedTemplate);
  window.addEventListener('resize', () => bench?.redrawStillImage());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      void requestScreenWakeLock();
    }
  });
}

async function showPhotoFile(photoFile: File): Promise<void> {
  const objectUrl = URL.createObjectURL(photoFile);
  try {
    await requireBench().showImage(objectUrl);
    stickyStatus = null;
    // 看照片时不该突然自动拍照，关掉自动拍照，想试再手动打开。
    updateSettings({ isAutoShutterEnabled: false });
    enterRunningUi();
  } catch {
    showStatus('这张照片打不开，换一张试试。', { isSticky: true });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function selectTemplate(templateId: string | null): void {
  manualTemplateId = templateId ?? null;
  applyTemplateForCurrentState();
}

function updateSettings(partialSettings: Partial<BenchSettings>): void {
  settings = { ...settings, ...partialSettings };
  bench?.updateSettings(partialSettings);
  renderSettingButtons();
}

function saveCurrentPoseAsTemplate(): void {
  const templateName = elements.templateNameInput.value.trim() || `姿势 ${templates.length + 1}`;
  try {
    const capturedTemplate = requireBench().captureCurrentPoseAsTemplate(
      `saved-${Date.now().toString(36)}`,
      templateName,
    );
    const template: PoseTemplate = {
      ...capturedTemplate,
      sceneIds: activeSceneId ? [activeSceneId] : [],
    };
    saveTemplate(template);
    manualTemplateId = template.id;
    applyTemplates(loadAllTemplates());
    setMode('guide');
    showStatus(`已保存「${templateName}」。换个人或者换个位置，照着做一遍。`);
  } catch (error) {
    showStatus(error instanceof Error ? error.message : '保存失败。');
  }
}

function deleteSelectedTemplate(): void {
  const effectiveTemplateId = manualTemplateId ?? appliedTemplateId;
  const selectedTemplate = templates.find(
    (template) => template.id === effectiveTemplateId,
  );
  if (!selectedTemplate || isBuiltInTemplate(selectedTemplate)) {
    return;
  }
  deleteSavedTemplate(selectedTemplate.id);
  manualTemplateId = null;
  applyTemplates(loadAllTemplates());
  setMode('capture');
  showStatus(`已删除「${selectedTemplate.name}」。`);
}

function exposeAutomationApi(app: BenchApp): void {
  window.poseLab = {
    getSnapshot: () => app.getSnapshot(),
    useImageSource: (imageUrl, options) => app.showImage(imageUrl, options),
    setTemplates: applyTemplates,
    selectTemplate,
    captureCurrentPoseAsTemplate: (templateId, templateName) =>
      app.captureCurrentPoseAsTemplate(templateId, templateName),
    updateSettings,
    takePhoto,
  };
}

async function bootstrap(): Promise<void> {
  window.poseLabStatus = { state: 'loading' };
  bindEvents();
  renderSettingButtons();
  elements.startCameraButton.disabled = true;
  elements.startCameraButton.textContent = '正在加载姿态识别…';
  try {
    let sceneClassifier: SceneClassifier | null = null;
    try {
      sceneClassifier = await SceneClassifier.create(VENDOR_BASE_URL);
    } catch (sceneError) {
      console.warn('场景识别初始化失败，需要在「姿势」面板里手动选模板。', sceneError);
    }
    const detector = await PoseDetector.create(VENDOR_BASE_URL);
    bench = new BenchApp({
      detector,
      sceneClassifier,
      videoElement: elements.videoElement,
      videoCanvas: elements.videoCanvas,
      overlayCanvas: elements.overlayCanvas,
      settings,
      onFrame: renderSnapshot,
      onAutoCapture: handleAutoCapture,
    });
    exposeAutomationApi(bench);
    applyTemplates(loadAllTemplates());
    elements.startCameraButton.disabled = false;
    elements.startCameraButton.textContent = '开启摄像头';
    window.poseLabStatus = { state: 'ready' };
    const imageUrlFromQuery = new URLSearchParams(window.location.search).get('image');
    if (imageUrlFromQuery) {
      await bench.showImage(imageUrlFromQuery);
      updateSettings({ isAutoShutterEnabled: false });
      enterRunningUi();
    }
  } catch (error) {
    const message = `姿态识别加载失败：${error instanceof Error ? error.message : String(error)}`;
    window.poseLabStatus = { state: 'failed', error: message };
    elements.startCameraButton.textContent = '加载失败，请刷新页面';
    showStatus(message, { isSticky: true });
  }
}

void bootstrap();

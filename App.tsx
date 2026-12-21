import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import {
  ActivityIndicator,
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  DEFAULT_AUTO_SHUTTER_CONFIG,
  FRAMING_HINT_TEXT,
  GuidanceSession,
  SCENE_LABELS,
  createSceneSwitchStatus,
  isSceneId,
  pickTemplateForScene,
  reduceSceneObservation,
  resolveSceneObservation,
  type GuidanceFrame,
  type Point,
  type Pose,
  type PoseTemplate,
  type SceneSwitchStatus,
} from './src/core';
import { SilhouetteOverlay } from './src/app/SilhouetteOverlay';
import { createBuiltInTemplates } from './src/app/builtInTemplates';
import { createTemplateFromPose, mapLandmarksToPose } from './src/app/poseMapping';
import {
  PoseCameraView,
  requestCameraPermission,
  takePhoto,
  type CameraFacing,
  type PoseEvent,
} from './src/app/poseCamera';
import {
  computeViewLayout,
  imagePointToEnginePoint,
  type ViewLayout,
} from './src/app/viewLayout';

type PermissionState = 'checking' | 'granted' | 'denied';
type StageSize = { width: number; height: number };
type FrameSnapshot = { frame: GuidanceFrame; layout: ViewLayout };

const MATCHED_SCORE_COLOR = '#34c759';
const ALMOST_MATCHED_SCORE_COLOR = '#ffd60a';
const MISSED_SCORE_COLOR = '#ff453a';

function resolveHintText(frame: GuidanceFrame, isAutoShutterEnabled: boolean): string {
  if (!frame.isPersonTracked) {
    return '';
  }
  if (frame.correctionHint) {
    return frame.correctionHint;
  }
  if (isAutoShutterEnabled && frame.autoShutter.phase === 'holding') {
    return '保持住';
  }
  return frame.score >= DEFAULT_AUTO_SHUTTER_CONFIG.threshold ? '姿势到位' : '';
}

function resolveStatusText(frame: GuidanceFrame | null, hasTemplate: boolean): string | null {
  if (!frame) {
    return hasTemplate ? '正在等待画面' : '正在识别场景…';
  }
  if (!frame.isPersonTracked) {
    return '没有检测到人';
  }
  return frame.framingHint ? FRAMING_HINT_TEXT[frame.framingHint] : null;
}

function describeTemplateScenes(template: PoseTemplate): string {
  const labels = template.sceneIds
    .map((sceneId) => (isSceneId(sceneId) ? SCENE_LABELS[sceneId] : null))
    .filter((label): label is string => label !== null);
  return labels.length > 0 ? labels.join(' / ') : '通用';
}

export default function App(): React.ReactElement {
  const builtInTemplates = useMemo(() => createBuiltInTemplates(), []);
  const [savedTemplates, setSavedTemplates] = useState<PoseTemplate[]>([]);
  const templates = useMemo(
    () => [...builtInTemplates, ...savedTemplates],
    [builtInTemplates, savedTemplates],
  );

  const [permission, setPermission] = useState<PermissionState>('checking');
  const [facing, setFacing] = useState<CameraFacing>('front');
  const [activeSceneId, setActiveSceneId] = useState<string | null>(null);
  const [manualTemplateId, setManualTemplateId] = useState<string | null>(null);
  const [autoShutterEnabled, setAutoShutterEnabled] = useState(true);
  const [isPosePanelVisible, setPosePanelVisible] = useState(false);
  const [newTemplateName, setNewTemplateName] = useState('');
  const [canCapturePose, setCanCapturePose] = useState(false);
  const [snapshot, setSnapshot] = useState<FrameSnapshot | null>(null);
  const [photoBase64, setPhotoBase64] = useState<string | null>(null);

  const stageSizeRef = useRef<StageSize>({ width: 0, height: 0 });
  const facingRef = useRef(facing);
  facingRef.current = facing;
  const autoShutterEnabledRef = useRef(autoShutterEnabled);
  autoShutterEnabledRef.current = autoShutterEnabled;
  const sceneStatusRef = useRef<SceneSwitchStatus>(createSceneSwitchStatus(''));
  const activeSceneIdRef = useRef<string | null>(null);
  const sessionRef = useRef<GuidanceSession | null>(null);
  const lastPoseRef = useRef<Pose | null>(null);
  const canCapturePoseRef = useRef(false);
  const isWaitingForPoseResetRef = useRef(false);
  const isTakingPhotoRef = useRef(false);

  const activeTemplate = useMemo(() => {
    if (manualTemplateId) {
      return templates.find((template) => template.id === manualTemplateId) ?? null;
    }
    return pickTemplateForScene(templates, activeSceneId);
  }, [templates, manualTemplateId, activeSceneId]);

  const checkPermission = useCallback(async () => {
    setPermission('checking');
    try {
      setPermission((await requestCameraPermission()) ? 'granted' : 'denied');
    } catch {
      setPermission('denied');
    }
  }, []);

  useEffect(() => {
    void checkPermission();
  }, [checkPermission]);

  useEffect(() => {
    if (activeTemplate) {
      const session = new GuidanceSession(activeTemplate);
      session.setAutoShutterEnabled(autoShutterEnabledRef.current);
      sessionRef.current = session;
    } else {
      sessionRef.current = null;
    }
    isWaitingForPoseResetRef.current = false;
    setSnapshot(null);
  }, [activeTemplate]);

  useEffect(() => {
    sessionRef.current?.setAutoShutterEnabled(autoShutterEnabled);
  }, [autoShutterEnabled]);

  const capturePhoto = useCallback(async () => {
    if (isTakingPhotoRef.current) {
      return;
    }
    isTakingPhotoRef.current = true;
    try {
      const base64 = await takePhoto();
      if (base64) {
        setPhotoBase64(base64);
      }
    } finally {
      isTakingPhotoRef.current = false;
    }
  }, []);

  const handlePose = useCallback(
    (event: { nativeEvent: PoseEvent }) => {
      const { landmarks, frameWidth, frameHeight, sceneLabels, brightness } = event.nativeEvent;
      if (sceneLabels && typeof brightness === 'number') {
        const observation = resolveSceneObservation({ labels: sceneLabels, brightness });
        const nextStatus = reduceSceneObservation(sceneStatusRef.current, observation);
        sceneStatusRef.current = nextStatus;
        const nextSceneId = nextStatus.activeSceneId || null;
        if (nextSceneId !== activeSceneIdRef.current) {
          activeSceneIdRef.current = nextSceneId;
          setActiveSceneId(nextSceneId);
        }
      }

      const session = sessionRef.current;
      const stageSize = stageSizeRef.current;
      if (
        !session
        || stageSize.width <= 0
        || stageSize.height <= 0
        || frameWidth <= 0
        || frameHeight <= 0
      ) {
        return;
      }
      const layout = computeViewLayout(
        frameWidth,
        frameHeight,
        stageSize.width,
        stageSize.height,
        facingRef.current === 'front',
      );
      const toEnginePoint = (imageX: number, imageY: number): Point =>
        imagePointToEnginePoint(layout, imageX, imageY);
      const pose = mapLandmarksToPose(landmarks, toEnginePoint);
      lastPoseRef.current = pose;
      const hasPose = pose !== null;
      if (hasPose !== canCapturePoseRef.current) {
        canCapturePoseRef.current = hasPose;
        setCanCapturePose(hasPose);
      }
      const frame = session.processFrame(pose, performance.now());
      setSnapshot({ frame, layout });

      const { releaseThreshold } = DEFAULT_AUTO_SHUTTER_CONFIG;
      if (
        isWaitingForPoseResetRef.current
        && (!frame.isPersonTracked || frame.score < releaseThreshold)
      ) {
        isWaitingForPoseResetRef.current = false;
      }
      if (
        frame.autoShutter.justCaptured
        && autoShutterEnabledRef.current
        && !isWaitingForPoseResetRef.current
      ) {
        void capturePhoto();
      }
    },
    [capturePhoto],
  );

  const handleStageLayout = useCallback((event: { nativeEvent: { layout: StageSize } }) => {
    stageSizeRef.current = event.nativeEvent.layout;
  }, []);

  const closePhoto = useCallback(() => {
    setPhotoBase64(null);
    // 关掉预览后人还摆着同一个姿势就不再自动拍，等他离开目标姿势再说。
    isWaitingForPoseResetRef.current = true;
  }, []);

  const saveCurrentPoseAsTemplate = useCallback(() => {
    const pose = lastPoseRef.current;
    if (!pose) {
      return;
    }
    const fallbackName = `我的姿势 ${savedTemplates.length + 1}`;
    const templateName = newTemplateName.trim() || fallbackName;
    const sceneIds = activeSceneIdRef.current ? [activeSceneIdRef.current] : [];
    const template = createTemplateFromPose(
      `saved-${Date.now().toString(36)}`,
      templateName,
      pose,
      sceneIds,
    );
    setSavedTemplates((previous) => [...previous, template]);
    setManualTemplateId(template.id);
    setNewTemplateName('');
    setPosePanelVisible(false);
  }, [newTemplateName, savedTemplates.length]);

  const frame = snapshot?.frame ?? null;
  const { threshold, releaseThreshold } = DEFAULT_AUTO_SHUTTER_CONFIG;
  const score = frame ? Math.round(frame.score) : 0;
  const scoreColor =
    !frame || score < releaseThreshold
      ? MISSED_SCORE_COLOR
      : score < threshold
        ? ALMOST_MATCHED_SCORE_COLOR
        : MATCHED_SCORE_COLOR;
  const hintText = frame ? resolveHintText(frame, autoShutterEnabled) : '';
  const statusText = resolveStatusText(frame, activeTemplate !== null);
  const progressPercent = frame ? Math.round(frame.autoShutter.progress * 100) : 0;
  const activeSceneLabel =
    activeSceneId && isSceneId(activeSceneId) ? SCENE_LABELS[activeSceneId] : null;
  const isFollowingScene = manualTemplateId === null;

  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      {permission === 'checking' ? (
        <View style={styles.centerPanel}>
          <ActivityIndicator color="#ffffff" />
          <Text style={styles.message}>正在检查摄像头权限…</Text>
        </View>
      ) : null}
      {permission === 'denied' ? (
        <View style={styles.centerPanel}>
          <Text style={styles.title}>需要摄像头权限</Text>
          <Text style={styles.message}>
            打开 设置 &gt; PoseCamera，把「相机」改成允许，然后回到这里点下面的按钮。
          </Text>
          <Pressable style={styles.primaryButton} onPress={() => void checkPermission()}>
            <Text style={styles.primaryButtonText}>再试一次</Text>
          </Pressable>
        </View>
      ) : null}
      {permission === 'granted' ? (
        <View style={styles.stage} onLayout={handleStageLayout}>
          <PoseCameraView
            style={StyleSheet.absoluteFill}
            facing={facing}
            isActive={photoBase64 === null}
            onPose={handlePose}
          />
          {snapshot ? <SilhouetteOverlay frame={snapshot.frame} layout={snapshot.layout} /> : null}
          <View style={styles.topBar} pointerEvents="box-none">
            <View style={styles.sceneBadge}>
              <Text style={styles.sceneText}>
                {activeSceneLabel ? `场景：${activeSceneLabel}` : '正在识别场景…'}
              </Text>
              {activeTemplate ? (
                <Text style={styles.poseText}>
                  {isFollowingScene ? '' : '手动 · '}
                  {activeTemplate.name}
                </Text>
              ) : null}
            </View>
            <Pressable style={styles.poseButton} onPress={() => setPosePanelVisible(true)}>
              <Text style={styles.poseButtonText}>姿势</Text>
            </Pressable>
          </View>
          {statusText ? (
            <View style={styles.statusBanner} pointerEvents="none">
              <Text style={styles.statusText}>{statusText}</Text>
            </View>
          ) : null}
          <View style={styles.bottomBar} pointerEvents="box-none">
            <Text style={[styles.score, { color: scoreColor }]}>{frame ? `${score}` : '--'}</Text>
            <Text style={styles.hint}>{hintText}</Text>
            <View style={styles.progressTrack}>
              <View style={[styles.progressFill, { width: `${progressPercent}%` }]} />
            </View>
            <View style={styles.controlsRow}>
              <View style={styles.flipSpacer} />
              <Pressable
                style={styles.shutter}
                accessibilityLabel="拍照"
                onPress={() => void capturePhoto()}
              />
              <Pressable
                style={styles.flipButton}
                onPress={() => setFacing(facing === 'front' ? 'back' : 'front')}
              >
                <Text style={styles.flipText}>{facing === 'front' ? '切到后置' : '切到前置'}</Text>
              </Pressable>
            </View>
          </View>
        </View>
      ) : null}

      <Modal
        visible={isPosePanelVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setPosePanelVisible(false)}
      >
        <View style={styles.panelBackdrop}>
          <View style={styles.posePanel}>
            <View style={styles.panelHeader}>
              <Text style={styles.panelTitle}>姿势</Text>
              <Pressable onPress={() => setPosePanelVisible(false)}>
                <Text style={styles.panelDone}>完成</Text>
              </Pressable>
            </View>
            <ScrollView showsVerticalScrollIndicator={false}>
              <Pressable
                style={[styles.optionRow, isFollowingScene && styles.optionRowSelected]}
                onPress={() => setManualTemplateId(null)}
              >
                <Text style={styles.optionTitle}>自动（按场景推荐）</Text>
                <Text style={styles.optionSub}>
                  {activeSceneLabel ? `当前场景：${activeSceneLabel}` : '还在识别场景'}
                </Text>
              </Pressable>
              {templates.map((template) => {
                const isSelected = activeTemplate?.id === template.id;
                return (
                  <Pressable
                    key={template.id}
                    style={[styles.optionRow, isSelected && styles.optionRowSelected]}
                    onPress={() => setManualTemplateId(template.id)}
                  >
                    <Text style={styles.optionTitle}>{template.name}</Text>
                    <Text style={styles.optionSub}>{describeTemplateScenes(template)}</Text>
                  </Pressable>
                );
              })}
              <View style={styles.captureSection}>
                <TextInput
                  style={styles.templateInput}
                  value={newTemplateName}
                  onChangeText={setNewTemplateName}
                  placeholder="给新姿势起个名字"
                  placeholderTextColor="rgba(255, 255, 255, 0.45)"
                  maxLength={20}
                />
                <Pressable
                  style={[styles.primaryButton, !canCapturePose && styles.disabledButton]}
                  disabled={!canCapturePose}
                  onPress={saveCurrentPoseAsTemplate}
                >
                  <Text style={styles.primaryButtonText}>把当前姿势存为模板</Text>
                </Pressable>
              </View>
              <Pressable
                style={styles.optionRow}
                onPress={() => setAutoShutterEnabled(!autoShutterEnabled)}
              >
                <Text style={styles.optionTitle}>匹配度达标自动拍照</Text>
                <Text style={styles.optionSub}>{autoShutterEnabled ? '开' : '关'}</Text>
              </Pressable>
            </ScrollView>
          </View>
        </View>
      </Modal>

      <Modal
        visible={photoBase64 !== null}
        transparent
        animationType="fade"
        onRequestClose={closePhoto}
      >
        <View style={styles.modalBackdrop}>
          {photoBase64 ? (
            <Image
              style={styles.photo}
              resizeMode="contain"
              source={{ uri: `data:image/jpeg;base64,${photoBase64}` }}
            />
          ) : null}
          <Pressable style={styles.primaryButton} onPress={closePhoto}>
            <Text style={styles.primaryButtonText}>关闭</Text>
          </Pressable>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000000' },
  stage: { flex: 1, backgroundColor: '#000000' },
  centerPanel: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
    gap: 12,
  },
  title: { color: '#ffffff', fontSize: 22, fontWeight: '600' },
  message: {
    color: 'rgba(255, 255, 255, 0.75)',
    fontSize: 15,
    lineHeight: 22,
    textAlign: 'center',
  },
  primaryButton: {
    marginTop: 8,
    minHeight: 46,
    paddingHorizontal: 28,
    borderRadius: 12,
    backgroundColor: '#0a84ff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabledButton: { opacity: 0.4 },
  primaryButtonText: { color: '#ffffff', fontSize: 17, fontWeight: '600' },
  topBar: {
    position: 'absolute',
    top: 56,
    left: 12,
    right: 12,
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
  },
  sceneBadge: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: 'rgba(18, 18, 20, 0.7)',
    maxWidth: '75%',
  },
  sceneText: { color: '#ffffff', fontSize: 14 },
  poseText: { color: 'rgba(255, 255, 255, 0.8)', fontSize: 13, marginTop: 2 },
  poseButton: {
    minHeight: 40,
    paddingHorizontal: 16,
    borderRadius: 20,
    backgroundColor: 'rgba(18, 18, 20, 0.7)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  poseButtonText: { color: '#ffffff', fontSize: 15, fontWeight: '600' },
  statusBanner: {
    position: 'absolute',
    top: 150,
    alignSelf: 'center',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
  },
  statusText: { color: '#ffffff', fontSize: 16 },
  bottomBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingBottom: 24,
    alignItems: 'center',
    gap: 6,
  },
  score: { fontSize: 48, fontWeight: '700', textShadowColor: '#000', textShadowRadius: 8 },
  hint: {
    color: '#ffffff',
    fontSize: 19,
    minHeight: 26,
    textShadowColor: '#000',
    textShadowRadius: 6,
  },
  progressTrack: {
    width: 180,
    height: 6,
    borderRadius: 3,
    overflow: 'hidden',
    backgroundColor: 'rgba(255, 255, 255, 0.25)',
  },
  progressFill: { height: '100%', backgroundColor: '#34c759' },
  controlsRow: {
    width: '100%',
    paddingHorizontal: 20,
    marginTop: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  flipSpacer: { width: 84 },
  flipButton: {
    width: 84,
    alignItems: 'center',
    justifyContent: 'center',
  },
  flipText: { color: '#ffffff', fontSize: 14, textShadowColor: '#000', textShadowRadius: 4 },
  shutter: {
    width: 76,
    height: 76,
    borderRadius: 38,
    borderWidth: 4,
    borderColor: 'rgba(255, 255, 255, 0.45)',
    backgroundColor: '#ffffff',
  },
  panelBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    justifyContent: 'flex-end',
  },
  posePanel: {
    maxHeight: '78%',
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 30,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    backgroundColor: '#1c1c1e',
  },
  panelHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  panelTitle: { color: '#ffffff', fontSize: 19, fontWeight: '700' },
  panelDone: { color: '#0a84ff', fontSize: 17 },
  optionRow: {
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 8,
    borderRadius: 12,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
  optionRowSelected: { backgroundColor: 'rgba(10, 132, 255, 0.3)' },
  optionTitle: { color: '#ffffff', fontSize: 16 },
  optionSub: { color: 'rgba(255, 255, 255, 0.6)', fontSize: 13, marginTop: 2 },
  captureSection: { marginTop: 8, marginBottom: 8, gap: 10 },
  templateInput: {
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.25)',
    color: '#ffffff',
    fontSize: 16,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.88)',
    padding: 20,
    justifyContent: 'center',
    gap: 16,
  },
  photo: { width: '100%', height: '70%', borderRadius: 12, backgroundColor: '#000000' },
});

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
  View,
} from 'react-native';
import {
  DEFAULT_AUTO_SHUTTER_CONFIG,
  FRAMING_HINT_TEXT,
  GuidanceSession,
  type GuidanceFrame,
  type Point,
} from './src/core';
import { SilhouetteOverlay } from './src/app/SilhouetteOverlay';
import { createBuiltInTemplates } from './src/app/builtInTemplates';
import { mapLandmarksToPose } from './src/app/poseMapping';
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

function resolveStatusText(frame: GuidanceFrame | null): string | null {
  if (!frame) {
    return '正在等待画面';
  }
  if (!frame.isPersonTracked) {
    return '没有检测到人';
  }
  return frame.framingHint ? FRAMING_HINT_TEXT[frame.framingHint] : null;
}

export default function App(): React.ReactElement {
  const templates = useMemo(() => createBuiltInTemplates(), []);
  const [permission, setPermission] = useState<PermissionState>('checking');
  const [facing, setFacing] = useState<CameraFacing>('front');
  const [selectedTemplateId, setSelectedTemplateId] = useState(templates[0].id);
  const [autoShutterEnabled, setAutoShutterEnabled] = useState(true);
  const [snapshot, setSnapshot] = useState<FrameSnapshot | null>(null);
  const [photoBase64, setPhotoBase64] = useState<string | null>(null);

  const stageSizeRef = useRef<StageSize>({ width: 0, height: 0 });
  const facingRef = useRef(facing);
  facingRef.current = facing;
  const autoShutterEnabledRef = useRef(autoShutterEnabled);
  autoShutterEnabledRef.current = autoShutterEnabled;
  const sessionRef = useRef<GuidanceSession | null>(null);
  const isWaitingForPoseResetRef = useRef(false);
  const isTakingPhotoRef = useRef(false);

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
    const template = templates.find((item) => item.id === selectedTemplateId) ?? templates[0];
    sessionRef.current = new GuidanceSession(template);
    isWaitingForPoseResetRef.current = false;
    setSnapshot(null);
  }, [selectedTemplateId, templates]);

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
      const { landmarks, frameWidth, frameHeight } = event.nativeEvent;
      const session = sessionRef.current;
      const stageSize = stageSizeRef.current;
      if (!session || stageSize.width <= 0 || stageSize.height <= 0) {
        return;
      }
      if (frameWidth <= 0 || frameHeight <= 0) {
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

  const frame = snapshot?.frame ?? null;
  const layout = snapshot?.layout ?? null;
  const { threshold, releaseThreshold } = DEFAULT_AUTO_SHUTTER_CONFIG;
  const score = frame ? Math.round(frame.score) : 0;
  const scoreColor =
    !frame || score < releaseThreshold
      ? MISSED_SCORE_COLOR
      : score < threshold
        ? ALMOST_MATCHED_SCORE_COLOR
        : MATCHED_SCORE_COLOR;
  const hintText = frame ? resolveHintText(frame, autoShutterEnabled) : '';
  const statusText = resolveStatusText(frame);
  const progressPercent = frame ? Math.round(frame.autoShutter.progress * 100) : 0;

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
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.templateRow}
            >
              {templates.map((template) => {
                const isSelected = template.id === selectedTemplateId;
                return (
                  <Pressable
                    key={template.id}
                    style={[styles.chip, isSelected && styles.chipSelected]}
                    onPress={() => setSelectedTemplateId(template.id)}
                  >
                    <Text style={[styles.chipText, isSelected && styles.chipTextSelected]}>
                      {template.name}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
            <View style={styles.toolRow} pointerEvents="box-none">
              <Pressable
                style={styles.toolButton}
                onPress={() => setFacing(facing === 'front' ? 'back' : 'front')}
              >
                <Text style={styles.toolText}>{facing === 'front' ? '切到后置' : '切到前置'}</Text>
              </Pressable>
              <Pressable
                style={styles.toolButton}
                onPress={() => setAutoShutterEnabled(!autoShutterEnabled)}
              >
                <Text style={styles.toolText}>
                  {autoShutterEnabled ? '自动拍照：开' : '自动拍照：关'}
                </Text>
              </Pressable>
            </View>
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
            <Pressable style={styles.shutter} onPress={() => void capturePhoto()} />
          </View>
        </View>
      ) : null}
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
  primaryButtonText: { color: '#ffffff', fontSize: 17, fontWeight: '600' },
  topBar: { position: 'absolute', top: 0, left: 0, right: 0, paddingTop: 56 },
  templateRow: { paddingHorizontal: 12, gap: 8 },
  chip: {
    paddingHorizontal: 12,
    minHeight: 36,
    justifyContent: 'center',
    borderRadius: 18,
    backgroundColor: 'rgba(18, 18, 20, 0.7)',
  },
  chipSelected: { backgroundColor: '#ffffff' },
  chipText: { color: '#ffffff', fontSize: 14 },
  chipTextSelected: { color: '#000000', fontWeight: '600' },
  toolRow: { flexDirection: 'row', gap: 8, paddingHorizontal: 12, marginTop: 8 },
  toolButton: {
    paddingHorizontal: 12,
    minHeight: 36,
    justifyContent: 'center',
    borderRadius: 10,
    backgroundColor: 'rgba(18, 18, 20, 0.7)',
  },
  toolText: { color: '#ffffff', fontSize: 14 },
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
    paddingBottom: 30,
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
  shutter: {
    marginTop: 8,
    width: 76,
    height: 76,
    borderRadius: 38,
    borderWidth: 4,
    borderColor: 'rgba(255, 255, 255, 0.45)',
    backgroundColor: '#ffffff',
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

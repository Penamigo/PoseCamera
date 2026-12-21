import { requireNativeModule, requireNativeViewManager } from 'expo-modules-core';
import type { ComponentType } from 'react';
import type { ViewProps } from 'react-native';
import type { DetectedLandmark } from './poseMapping';

export type CameraFacing = 'front' | 'back';

/** 场景分类器给出的一个原始标签和可信度。 */
export interface DetectedSceneLabel {
  identifier: string;
  confidence: number;
}

export interface PoseEvent {
  landmarks: DetectedLandmark[] | null;
  frameWidth: number;
  frameHeight: number;
  /** 每隔几秒附带一次场景分类的原始标签。 */
  sceneLabels?: DetectedSceneLabel[] | null;
  /** 和 sceneLabels 一起给出的画面平均亮度，0 到 1。 */
  brightness?: number | null;
}

export interface PoseCameraViewProps extends ViewProps {
  facing: CameraFacing;
  isActive: boolean;
  onPose?: (event: { nativeEvent: PoseEvent }) => void;
}

interface PoseCameraNativeModule {
  requestCameraPermissionAsync: () => Promise<boolean>;
  takePhotoAsync: () => Promise<string | null>;
}

const nativeModule = requireNativeModule<PoseCameraNativeModule>('PoseCamera');

export function requestCameraPermission(): Promise<boolean> {
  return nativeModule.requestCameraPermissionAsync();
}

/** 取一张当前画面的照片，返回 JPEG 的 base64。前置摄像头拍出来是镜像的，和屏幕上看到的一致。 */
export function takePhoto(): Promise<string | null> {
  return nativeModule.takePhotoAsync();
}

export const PoseCameraView: ComponentType<PoseCameraViewProps> = requireNativeViewManager(
  'PoseCamera',
);

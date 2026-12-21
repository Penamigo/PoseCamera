import { requireNativeModule, requireNativeViewManager } from 'expo-modules-core';
import type { ComponentType } from 'react';
import type { ViewProps } from 'react-native';
import type { DetectedLandmark } from './poseMapping';

export type CameraFacing = 'front' | 'back';

export interface PoseEvent {
  landmarks: DetectedLandmark[] | null;
  frameWidth: number;
  frameHeight: number;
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

import { requireNativeModule } from 'expo-modules-core';

export type CaptureWindow = {taskId: number; title: string; packageName: string; displayId: number; left: number; top: number; right: number; bottom: number};
type CaptureModule = {
  getDisplayId(): number;
  visibleWindows(displayId: number): Promise<CaptureWindow[]>;
  capture(delayMs: number, displayId: number): Promise<string>;
  crop(uri: string, left: number, top: number, right: number, bottom: number): Promise<string>;
  imageSize(uri: string): Promise<{width: number; height: number}>;
  save(uri: string): Promise<string>;
  copy(uri: string): Promise<void>;
  share(uri: string): Promise<void>;
};

export const Capture = requireNativeModule<CaptureModule>('MatonosCapture');

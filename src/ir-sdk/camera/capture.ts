import type { Camera } from 'react-native-vision-camera';

/** Captures a high-quality JPEG and normalizes the native path for React Native images. */
export async function captureShelfPhoto(
  camera: Camera,
  flash: 'off' | 'on'
): Promise<string> {
  const photo = await camera.takePhoto({
    flash,
    enableShutterSound: true,
    enableAutoDistortionCorrection: true,
  });
  return `file://${photo.path}`;
}

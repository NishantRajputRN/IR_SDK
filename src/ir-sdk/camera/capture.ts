import type { CameraPhotoOutput } from 'react-native-vision-camera';

/** Captures a high-quality JPEG and normalizes the native path for React Native images. */
export async function captureShelfPhoto(
  output: CameraPhotoOutput,
  flash: 'off' | 'on'
): Promise<string> {
  const photo = await output.capturePhotoToFile({ flashMode: flash }, {});
  return `file://${photo.filePath}`;
}

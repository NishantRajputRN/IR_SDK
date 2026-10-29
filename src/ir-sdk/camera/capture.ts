import type { Camera } from 'react-native-vision-camera';

export type CapturedShelfPhoto = {
  imageUri: string;
  width: number;
  height: number;
};

/** Captures a high-quality JPEG and normalizes the native path for React Native images. */
export async function captureShelfPhoto(
  camera: Camera,
  flash: 'off' | 'on'
): Promise<CapturedShelfPhoto> {
  const photo = await camera.takePhoto({
    flash,
    enableShutterSound: true,
  });
  return {
    imageUri: `file://${photo.path}`,
    width: photo.width,
    height: photo.height,
  };
}

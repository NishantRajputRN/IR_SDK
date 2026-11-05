import type { Camera, Orientation } from 'react-native-vision-camera';
import IrSdk from '../../NativeIrSdk';
import type { CaptureOrientation } from '../types/audit';

export type CapturedShelfPhoto = {
  imageUri: string;
  width: number;
  height: number;
  orientation: Orientation;
  exifOrientationTag?: number;
};

/** Captures a high-quality JPEG and normalizes the native path for React Native images. */
export async function captureShelfPhoto(
  camera: Camera,
  flash: 'off' | 'on',
  expectedOrientation: CaptureOrientation
): Promise<CapturedShelfPhoto> {
  const captureStartedAt = Date.now();
  const photo = await camera.takePhoto({
    flash,
    enableShutterSound: true,
  });
  const photoCaptureMs = Date.now() - captureStartedAt;

  const nativeModule = IrSdk as typeof IrSdk & {
    ensureExifOrientation?: (
      uri: string,
      orientation: string
    ) => Promise<number>;
  };
  if (typeof nativeModule.ensureExifOrientation !== 'function') {
    throw new Error(
      'EXIF orientation support is unavailable. Rebuild the app with the updated IR SDK.'
    );
  }
  const imageUri = `file://${photo.path}`;
  const exifStartedAt = Date.now();
  const exifOrientationTag = await nativeModule.ensureExifOrientation(
    imageUri,
    expectedOrientation
  );
  const exifUpdateMs = Date.now() - exifStartedAt;
  const hasValidExifOrientationTag =
    Number.isInteger(exifOrientationTag) &&
    exifOrientationTag >= 1 &&
    exifOrientationTag <= 8;
  const orientationSwapsDimensions =
    exifOrientationTag === 5 ||
    exifOrientationTag === 6 ||
    exifOrientationTag === 7 ||
    exifOrientationTag === 8;
  const displayedWidth = orientationSwapsDimensions
    ? photo.height
    : photo.width;
  const displayedHeight = orientationSwapsDimensions
    ? photo.width
    : photo.height;
  const isPhotoLandscape = displayedWidth > displayedHeight;
  const matchesExpectedOrientation =
    expectedOrientation === 'landscape'
      ? isPhotoLandscape
      : !isPhotoLandscape;

  console.info('[IR SDK][Camera] Captured image EXIF orientation check', {
    expectedOrientation,
    exifOrientationTag,
    detectedOrientation: photo.orientation,
    matchesExpectedOrientation,
    validExifOrientationTag: hasValidExifOrientationTag,
  });
  console.info('[IR SDK][Camera] Capture performance', {
    photoCaptureMs,
    exifUpdateMs,
    totalMs: Date.now() - captureStartedAt,
    width: photo.width,
    height: photo.height,
    expectedOrientation,
  });

  if (!hasValidExifOrientationTag || !matchesExpectedOrientation) {
    throw new Error(
      `Captured image orientation does not match ${expectedOrientation}. Please retake the image.`
    );
  }

  return {
    imageUri,
    width: photo.width,
    height: photo.height,
    orientation: photo.orientation,
    exifOrientationTag,
  };
}

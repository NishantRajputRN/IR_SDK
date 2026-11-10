import type { CameraPhotoOutput, CameraOrientation, CapturePhotoCallbacks } from 'react-native-vision-camera';
import IrSdk from '../../NativeIrSdk';
import type { CaptureOrientation } from '../types/audit';

export type CapturedShelfPhoto = {
  imageUri: string;
  width: number;
  height: number;
  orientation: CameraOrientation;
};

const pendingExifUpdates = new Map<string, Promise<number>>();

/** Add/normalize EXIF after capture; callers can await the same pending task before save/upload. */
export function ensureCapturedPhotoExifOrientation(
  imageUri: string,
  expectedOrientation: CaptureOrientation,
  width: number,
  height: number
): Promise<number> {
  const pending = pendingExifUpdates.get(imageUri);
  if (pending) return pending;

  const nativeModule = IrSdk as typeof IrSdk & {
    ensureExifOrientation?: (
      uri: string,
      orientation: string,
      width: number,
      height: number
    ) => Promise<number>;
  };
  if (typeof nativeModule.ensureExifOrientation !== 'function') {
    return Promise.reject(
      new Error(
        'EXIF orientation support is unavailable. Rebuild the app with the updated IR SDK.'
      )
    );
  }

  const startedAt = Date.now();
  const update = nativeModule
    .ensureExifOrientation(imageUri, expectedOrientation, width, height)
    .then((tag) => {
      const swapsDimensions = tag >= 5 && tag <= 8;
      const displayedWidth = swapsDimensions ? height : width;
      const displayedHeight = swapsDimensions ? width : height;
      const isLandscape = displayedWidth > displayedHeight;
      const orientationMatches =
        expectedOrientation === 'landscape' ? isLandscape : !isLandscape;
      if (!Number.isInteger(tag) || tag < 1 || tag > 8 || !orientationMatches) {
        throw new Error(
          `Captured image orientation does not match ${expectedOrientation}. Please retake the image.`
        );
      }
      console.info('[IR SDK][Camera] EXIF orientation saved', {
        expectedOrientation,
        exifOrientationTag: tag,
        elapsedMs: Date.now() - startedAt,
      });
      return tag;
    })
    .finally(() => {
      if (pendingExifUpdates.get(imageUri) === update) {
        pendingExifUpdates.delete(imageUri);
      }
    });
  pendingExifUpdates.set(imageUri, update);
  // Background work may finish before the user accepts the crop; attach a
  // rejection handler now, while preserving the rejected promise for callers.
  void update.catch(() => undefined);
  return update;
}

/** Captures a high-quality JPEG and normalizes the native path for React Native images. */
export async function captureShelfPhoto(
  photoOutput: CameraPhotoOutput,
  flash: 'off' | 'on',
  expectedOrientation: CaptureOrientation,
  callbacks: CapturePhotoCallbacks = {}
): Promise<CapturedShelfPhoto> {
  const captureStartedAt = Date.now();
  const photo = await photoOutput.capturePhotoToFile({
    flashMode: flash,
    enableShutterSound: true,
    enableDistortionCorrection: false,
  }, callbacks);
  const photoCaptureMs = Date.now() - captureStartedAt;
  const imageUri = `file://${photo.filePath}`;
  console.info('[IR SDK][Camera] Capture performance', {
    photoCaptureMs,
    totalMs: photoCaptureMs,
    width: photo.width,
    height: photo.height,
    expectedOrientation,
  });

  return {
    imageUri,
    width: photo.width,
    height: photo.height,
    orientation: photo.orientation,
  };
}

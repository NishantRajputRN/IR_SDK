import { NativeModules, Platform } from 'react-native';
import IrSdk from '../../NativeIrSdk';
import type {
  BlurResult,
  CaptureOrientation,
  CropRect,
  ShelfDetection,
  ShelfPoint,
} from '../types/audit';

type ImageProcessingModule = {
  analyzeBlur(uri: string): Promise<BlurResult>;
  crop(uri: string, rect: CropRect): Promise<string>;
  detectShelf(uri: string): Promise<ShelfDetection>;
  stitchImages(
    uris: string[],
    minOverlapPercent?: number,
    orientation?: CaptureOrientation
  ): Promise<StitchResult>;
};

export type StitchResult = {
  combinedImagePath: string;
  overlapResults: Array<{
    first: number;
    second: number;
    overlapPercent: number;
    confidence: number;
  }>;
};
const nativeModule = NativeModules.ImageProcessing as
  ImageProcessingModule | undefined;

type PartialIrSdkModule = {
  analyzeBlur?: (uri: string) => Promise<BlurResult>;
  cropImage?: (
    uri: string,
    x: number,
    y: number,
    width: number,
    height: number
  ) => Promise<string>;
  detectShelf?: (uri: string) => Promise<ShelfDetection>;
  stitchImages?: (
    uris: string[],
    minOverlapPercent: number
  ) => Promise<StitchResult>;
};

// A Metro refresh can load a newer JS SDK against an older installed native
// binary. Treat every newly added native method as optional until the app is
// rebuilt, rather than throwing "... is not a function" at runtime.
const irSdk = IrSdk as unknown as PartialIrSdkModule;
const fallback: ImageProcessingModule = {
  analyzeBlur: async (uri) => {
    if (typeof irSdk.analyzeBlur === 'function') {
      return irSdk.analyzeBlur(uri);
    }
    return { variance: 0, threshold: 0, isBlurry: false };
  },
  crop: (uri, rect) => {
    if (typeof irSdk.cropImage === 'function') {
      return irSdk.cropImage(uri, rect.x, rect.y, rect.width, rect.height);
    }
    return Promise.reject(
      new Error(
        'Native image cropping is unavailable. Rebuild the application with the updated IR SDK.'
      )
    );
  },
  detectShelf: async (uri) => {
    try {
      if (typeof irSdk.detectShelf !== 'function') {
        throw new Error('Native shelf detection is unavailable.');
      }
      const result = await irSdk.detectShelf(uri);
      const points = result.points
        .slice(0, 4)
        .map(({ x, y }) => ({ x, y })) as ShelfPoint[];
      if (points.length === 4) {
        return {
          points: points as ShelfDetection['points'],
          confidence: result.confidence,
        };
      }
    } catch {
      // Fall through to a safe editable inset when native detection is absent.
    }
    return {
      points: [
        { x: 2, y: 2 },
        { x: 98, y: 2 },
        { x: 98, y: 98 },
        { x: 2, y: 98 },
      ],
      confidence: 0,
    };
  },
  stitchImages: async (uris, minOverlapPercent = 25, orientation) => {
    if (uris.length === 1) {
      return { combinedImagePath: uris[0] || '', overlapResults: [] };
    }
    if (Platform.OS === 'android' && orientation && typeof IrSdk.stitchImagesWithOrientation === 'function') {
      return IrSdk.stitchImagesWithOrientation(uris, minOverlapPercent, orientation);
    }
    if (typeof irSdk.stitchImages !== 'function') {
      throw new Error(
        'Native image stitching is unavailable. Rebuild the application with the updated IR SDK.'
      );
    }
    return irSdk.stitchImages(uris, minOverlapPercent);
  },
};
/** Platform bridge. Individual fallbacks keep partially linked native builds safe. */
export const SHELF_GHOST_GUIDE_PERCENT = 25;
// Scale the previous 15% minimum at a 40% guide, respecting the native 10% floor.
export const SHELF_PANORAMA_MIN_OVERLAP_PERCENT = Math.max(10, Math.round(SHELF_GHOST_GUIDE_PERCENT * 15 / 40));
export const SHELF_MAX_LIVE_OVERLAP_PERCENT = SHELF_GHOST_GUIDE_PERCENT + 18;

export const imageProcessing: ImageProcessingModule = {
  analyzeBlur: nativeModule?.analyzeBlur ?? fallback.analyzeBlur,
  crop: nativeModule?.crop ?? fallback.crop,
  detectShelf: nativeModule?.detectShelf ?? fallback.detectShelf,
  stitchImages: nativeModule?.stitchImages ?? fallback.stitchImages,
};

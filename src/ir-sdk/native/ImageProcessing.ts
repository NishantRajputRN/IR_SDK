import { NativeModules } from 'react-native';
import IrSdk from '../../NativeIrSdk';
import type {
  BlurResult,
  CropRect,
  ShelfDetection,
  ShelfPoint,
} from '../types/audit';

type ImageProcessingModule = {
  analyzeBlur(uri: string): Promise<BlurResult>;
  crop(uri: string, rect: CropRect): Promise<string>;
  detectShelf(uri: string): Promise<ShelfDetection>;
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
    return Promise.resolve(uri);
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
        { x: 5, y: 5 },
        { x: 95, y: 5 },
        { x: 95, y: 95 },
        { x: 5, y: 95 },
      ],
      confidence: 0,
    };
  },
};
/** Platform bridge. Individual fallbacks keep partially linked native builds safe. */
export const imageProcessing: ImageProcessingModule = {
  analyzeBlur: nativeModule?.analyzeBlur ?? fallback.analyzeBlur,
  crop: nativeModule?.crop ?? fallback.crop,
  detectShelf: nativeModule?.detectShelf ?? fallback.detectShelf,
};

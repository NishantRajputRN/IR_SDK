import { NativeModules } from 'react-native';
import type { BlurResult, CropRect } from '../types/audit';

type ImageProcessingModule = {
  analyzeBlur(uri: string): Promise<BlurResult>;
  crop(uri: string, rect: CropRect): Promise<string>;
};
const nativeModule = NativeModules.ImageProcessing as
  ImageProcessingModule | undefined;
const fallback: ImageProcessingModule = {
  analyzeBlur: async () => ({ variance: 999, threshold: 120, isBlurry: false }),
  crop: async (uri) => uri,
};
/** Platform bridge. The native implementation is used in release builds; fallback keeps the JS app safe on simulators. */
export const imageProcessing = nativeModule ?? fallback;

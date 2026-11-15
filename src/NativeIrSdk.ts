import { TurboModuleRegistry, type TurboModule } from 'react-native';

export interface Spec extends TurboModule {
  multiply(a: number, b: number): number;
  ensureExifOrientation(
    uri: string,
    orientation: string,
    width: number,
    height: number
  ): Promise<number>;
  persistFile(uri: string): Promise<string>;
  deleteFile(uri: string): Promise<boolean>;
  savePanorama(uri: string): Promise<string>;
  cropImage(
    uri: string,
    x: number,
    y: number,
    width: number,
    height: number
  ): Promise<string>;
  analyzeBlur(uri: string): Promise<{
    variance: number;
    threshold: number;
    isBlurry: boolean;
  }>;
  detectShelf(uri: string): Promise<{
    points: ReadonlyArray<{ x: number; y: number }>;
    confidence: number;
  }>;
  checkShelfOverlap(
    referenceUri: string,
    imageUri: string,
    direction: string,
    minimumOverlap: number,
    live: boolean
  ): Promise<{ matches: boolean; overlapPercent: number; drift: number }>;
  stitchImages(
    uris: ReadonlyArray<string>,
    minOverlapPercent: number
  ): Promise<{
    combinedImagePath: string;
    overlapResults: ReadonlyArray<{
      first: number;
      second: number;
      overlapPercent: number;
      confidence: number;
    }>;
  }>;
}

export default TurboModuleRegistry.getEnforcing<Spec>('IrSdk');

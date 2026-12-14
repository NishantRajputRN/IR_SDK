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
  shareCameraLogs(report: string): Promise<void>;
  checkShelfOverlap(
    referenceUri: string,
    imageUri: string,
    direction: string,
    minimumOverlap: number,
    usePreviewResolution: boolean,
    allowFullPointRetry: boolean
  ): Promise<{
    matches: boolean; overlapPercent: number; drift: number;
    nativeQueueMs?: number; nativeWorkMs?: number; diagnostics?: string[];
  }>;
  checkLiveShelfPixels(
    referenceUri: string, direction: string, minimumOverlap: number,
    pixels: string, width: number, height: number, stronger: boolean
  ): Promise<{
    matches: boolean; overlapPercent: number; drift: number;
    nativeQueueMs?: number; nativeWorkMs?: number; diagnostics?: string[];
  }>;
  checkSavedShelfOverlap(
    referenceUri: string,
    imageUri: string,
    direction: string,
    minimumOverlap: number,
    usePreviewResolution: boolean,
    previewAspect: number
  ): Promise<{
    matches: boolean; overlapPercent: number; drift: number;
    nativeQueueMs?: number; nativeWorkMs?: number; diagnostics?: string[];
  }>;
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
  stitchImagesWithOrientation(
    uris: ReadonlyArray<string>,
    minOverlapPercent: number,
    orientation: string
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

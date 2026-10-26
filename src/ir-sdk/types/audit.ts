export type CaptureOrientation = 'portrait' | 'landscape';
export type ShelfPoint = { x: number; y: number };
export type ShelfDetection = {
  points: [ShelfPoint, ShelfPoint, ShelfPoint, ShelfPoint];
  confidence: number;
};
export type CropRect = { x: number; y: number; width: number; height: number };
export type BlurResult = {
  variance: number;
  isBlurry: boolean;
  threshold: number;
};
export type UploadStatus =
  'idle' | 'queued' | 'uploading' | 'uploaded' | 'failed';
export type AuditMetadata = {
  storeName: string;
  shelfType: string;
  imageCounter: number;
  barcode?: string;
  captureMode?: 'product-front-back';
};

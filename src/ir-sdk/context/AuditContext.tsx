import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type {
  AuditMetadata,
  BlurResult,
  CaptureOrientation,
  CropRect,
  UploadStatus,
} from '../types/audit';

export type AuditStep = 'orientation' | 'camera' | 'crop' | 'blur' | 'review';
export type CaptureDirection = 'left' | 'right' | 'down';

export type AuditResult = {
  imageUri: string;
  orientation: CaptureOrientation;
  crop?: CropRect;
  blur?: BlurResult;
  metadata: AuditMetadata;
};

export type AuditSDKConfig = {
  metadata?: Partial<AuditMetadata>;
  initialOrientation?: CaptureOrientation;
  uploadUrl?: string;
  onComplete?: (result: AuditResult) => void;
  onImageCaptured?: (imageUri: string) => void;
  onFinish?: () => void | Promise<void>;
  onClose?: () => void;
  showOverlapGuide?: boolean;
  overlapGuidePercent?: number;
};

type AuditState = {
  step: AuditStep;
  orientation: CaptureOrientation;
  orientationSelected: boolean;
  imageUri?: string;
  crop?: CropRect;
  blur?: BlurResult;
  metadata: AuditMetadata;
  uploadStatus: UploadStatus;
  uploadProgress: number;
  error?: string;
};

type AuditContextValue = AuditState & {
  capturedImages: AuditResult[];
  captureDirection?: CaptureDirection;
  uploadUrl: string;
  setOrientation: (orientation: CaptureOrientation) => void;
  setCaptureDirection: (direction: CaptureDirection) => void;
  setImage: (uri: string) => void;
  replaceImage: (uri: string) => void;
  setCrop: (crop: CropRect) => void;
  setBlur: (blur: BlurResult) => void;
  setUpload: (payload: {
    status: UploadStatus;
    progress?: number;
    error?: string;
  }) => void;
  resetAudit: () => void;
  saveCurrentImage: (overrides?: Partial<AuditResult>) => void;
  goToStep: (step: AuditStep) => void;
  onComplete?: (result: AuditResult) => void;
  onFinish?: () => void | Promise<void>;
  onClose?: () => void;
  showOverlapGuide: boolean;
  overlapGuidePercent: number;
};

const defaultMetadata: AuditMetadata = {
  storeName: 'ABRL SM Ayyappa Nagar Bangalore',
  shelfType: 'Primary Shelf · Female Skin Care',
  imageCounter: 1,
};

const AuditContext = createContext<AuditContextValue | null>(null);

export function AuditProvider({
  children,
  metadata,
  initialOrientation,
  uploadUrl = 'https://example.com/api/shelf-audits',
  onComplete,
  onImageCaptured,
  onFinish,
  onClose,
  showOverlapGuide = false,
  overlapGuidePercent = 30,
}: AuditSDKConfig & { children: ReactNode }) {
  const [state, setState] = useState<AuditState>({
    step: 'camera',
    orientation: initialOrientation ?? 'portrait',
    orientationSelected: Boolean(initialOrientation),
    metadata: { ...defaultMetadata, ...metadata },
    uploadStatus: 'idle',
    uploadProgress: 0,
  });
  const [capturedImages, setCapturedImages] = useState<AuditResult[]>([]);
  const [captureDirection, setCaptureDirection] = useState<CaptureDirection>();

  const setOrientation = useCallback((orientation: CaptureOrientation) => {
    setState((current) => ({
      ...current,
      orientation,
      orientationSelected: true,
    }));
  }, []);

  const setImage = useCallback(
    (imageUri: string) => {
      setState((current) => ({
        ...current,
        imageUri,
        crop: undefined,
        blur: undefined,
        uploadStatus: 'idle',
      }));
      onImageCaptured?.(imageUri);
    },
    [onImageCaptured]
  );

  const replaceImage = useCallback((imageUri: string) => {
    setState((current) => ({
      ...current,
      imageUri,
      blur: undefined,
      uploadStatus: 'idle',
    }));
  }, []);

  const setCrop = useCallback((crop: CropRect) => {
    setState((current) => ({ ...current, crop }));
  }, []);

  const setBlur = useCallback((blur: BlurResult) => {
    setState((current) => ({ ...current, blur }));
  }, []);

  const setUpload = useCallback(
    (payload: { status: UploadStatus; progress?: number; error?: string }) => {
      setState((current) => ({
        ...current,
        uploadStatus: payload.status,
        uploadProgress: payload.progress ?? current.uploadProgress,
        error: payload.error,
      }));
    },
    []
  );

  const resetAudit = useCallback(() => {
    setState((current) => ({
      step: 'camera',
      orientation: current.orientation,
      orientationSelected: current.orientationSelected,
      metadata: {
        ...current.metadata,
        imageCounter: current.metadata.imageCounter + 1,
      },
      uploadStatus: 'idle',
      uploadProgress: 0,
    }));
  }, []);

  const saveCurrentImage = useCallback(
    (overrides?: Partial<AuditResult>) => {
      const imageUri = overrides?.imageUri ?? state.imageUri;
      if (!imageUri) return;
      const result: AuditResult = {
        imageUri,
        orientation: overrides?.orientation ?? state.orientation,
        crop: overrides?.crop ?? state.crop,
        blur: overrides?.blur ?? state.blur,
        metadata: overrides?.metadata ?? state.metadata,
      };
      setCapturedImages((current) =>
        current.some((image) => image.imageUri === result.imageUri)
          ? current
          : [...current, result]
      );
      onComplete?.(result);
      setState((current) => ({
        step: 'camera',
        orientation: current.orientation,
        orientationSelected: current.orientationSelected,
        metadata: {
          ...current.metadata,
          imageCounter: current.metadata.imageCounter + 1,
        },
        uploadStatus: 'idle',
        uploadProgress: 0,
      }));
    },
    [onComplete, state]
  );

  const goToStep = useCallback((step: AuditStep) => {
    setState((current) => ({ ...current, step }));
  }, []);

  const value = useMemo<AuditContextValue>(
    () => ({
      ...state,
      capturedImages,
      captureDirection,
      uploadUrl,
      setOrientation,
      setCaptureDirection,
      setImage,
      replaceImage,
      setCrop,
      setBlur,
      setUpload,
      resetAudit,
      saveCurrentImage,
      goToStep,
      onComplete,
      onFinish,
      onClose,
      showOverlapGuide,
      overlapGuidePercent: Math.max(20, Math.min(45, overlapGuidePercent)),
    }),
    [
      state,
      capturedImages,
      captureDirection,
      uploadUrl,
      setOrientation,
      setImage,
      replaceImage,
      setCrop,
      setBlur,
      setUpload,
      resetAudit,
      saveCurrentImage,
      goToStep,
      onComplete,
      onFinish,
      onClose,
      showOverlapGuide,
      overlapGuidePercent,
    ]
  );

  return (
    <AuditContext.Provider value={value}>{children}</AuditContext.Provider>
  );
}

export function useAudit() {
  const context = useContext(AuditContext);
  if (!context) {
    throw new Error('useAudit must be used within AuditProvider');
  }
  return context;
}

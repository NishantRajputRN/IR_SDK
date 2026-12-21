import { useEffect, useRef, useState } from 'react';
import {
  AppState,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Orientation from 'react-native-orientation-locker';
import type { AuditResult, CaptureProgress } from '../context/AuditContext';
import { AuditSDK } from '../components/AuditSDK';
import {
  uploadSessionImages,
  uploadCompetitorImages,
  retryPendingCompetitorUploads,
  getPendingSessionUploads,
  getSessionUploadImageStatuses,
  getBatchIdForImages,
  getCaptureProgress,
  getSessionOrientation,
  retryPendingSessionUploads,
  type SessionUploadOptions,
  type SessionImageUrls,
} from '../services/sessionUpload';
import { BarcodeScannerScreen } from '../screens/BarcodeScannerScreen';
import {
  saveStoreData,
  type SaveStoreDataOptions,
  type StoreDataPayload,
} from '../services/storeData';
import {
  clearSDKAuth,
  getSDKAuthSession,
  initializeSDKAuth,
  type SDKAuthConfig,
} from '../services/auth';
import {
  getAllSkus,
  getCachedSkus,
  getSkuRegistrationImageStatuses,
  registerSku,
  retryPendingSkuRegistrations,
  type RegisterSkuPayload,
  type SkuApiOptions,
} from '../services/sku';
import { imageProcessing } from '../native/ImageProcessing';
import { durableFiles } from '../native/DurableFiles';
import {
  identifySkus,
  type SkuIdentificationOptions,
} from '../services/skuIdentification';
import { downloadCompetitorGtinList } from '../services/competitorGtin';
import { setDuplicateVerifier } from '../camera/duplicateDetection';

export type IRSessionOptions = SessionUploadOptions;

type ActiveSession = {
  id: number;
  options: IRSessionOptions;
  captureProgress?: CaptureProgress;
};

type PendingSession = ActiveSession & {
  resolve: (imageUrls: SessionImageUrls) => void;
};

type Listener = (session?: ActiveSession) => void;

let nextSessionId = 1;
let pendingSession: PendingSession | undefined;
let lastCompletedBatchId = '';
const listeners = new Set<Listener>();
let authenticationStatus:
  'uninitialized' | 'authenticating' | 'authenticated' | 'offline' | 'failed' =
  'uninitialized';
let authenticationError = '';

function createBatchId() {
  const bytes = new Uint8Array(16);
  const cryptoApi = globalThis.crypto;
  if (cryptoApi?.getRandomValues) {
    cryptoApi.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (value) => value.toString(16).padStart(2, '0'));
  return `${hex.slice(0, 4).join('')}-${hex.slice(4, 6).join('')}-${hex
    .slice(6, 8)
    .join('')}-${hex.slice(8, 10).join('')}-${hex.slice(10).join('')}`;
}

function emitSession() {
  const active = pendingSession
    ? { id: pendingSession.id, options: pendingSession.options, captureProgress: pendingSession.captureProgress }
    : undefined;
  listeners.forEach((listener) => listener(active));
}

function finishSession(imageUrls: SessionImageUrls) {
  const session = pendingSession;
  if (!session) {
    return;
  }
  console.info('[IR SDK][Session] Closing capture UI', {
    sessionId: session.id,
    imageCount: imageUrls.length,
    competitorMode: Boolean(session.options.competitor_mode),
    uploadStatus: imageUrls.uploadStatus,
  });
  lastCompletedBatchId = String(
    imageUrls.batch_id || imageUrls.batchId || ''
  ).trim();
  pendingSession = undefined;
  emitSession();
  session.resolve(imageUrls);
}

/** Imperative entry point for opening the image capture flow. */
export const IRLogin = {
  setDuplicateVerifier,
  async initializeSDK(config: SDKAuthConfig) {
    authenticationStatus = 'authenticating';
    authenticationError = '';
    try {
      const session = await initializeSDKAuth(config);
      authenticationStatus = 'authenticated';
      return session;
    } catch (error) {
      authenticationError =
        error instanceof Error
          ? error.message
          : 'IR SDK authentication failed. Please verify the API key.';
      const isNetworkFailure =
        /network request failed|failed to fetch|networkerror|timed?\s*out|internet connection/i.test(
          authenticationError
        );
      if (isNetworkFailure) {
        // Offline capture is allowed only after this SDK has authenticated at
        // least once. A persisted auth session proves that initial
        // authentication completed successfully on an earlier online run.
        const cachedSession = await getSDKAuthSession();
        const isSameAuthenticatedUser =
          Boolean(cachedSession?.accessToken) &&
          cachedSession?.appUserId === String(config.appUserId || '').trim();
        if (isSameAuthenticatedUser && cachedSession) {
          authenticationStatus = 'offline';
          authenticationError = '';
          return cachedSession;
        }
        authenticationStatus = 'failed';
        throw new Error(authenticationError);
      }
      authenticationStatus = 'failed';
      try {
        await clearSDKAuth();
      } catch {
        // Preserve the original authentication error.
      }
      throw new Error(authenticationError);
    }
  },
  getAuthSession: getSDKAuthSession,
  getLastSessionBatchId() {
    return lastCompletedBatchId;
  },
  identifySkus(sessionId: string, options: SkuIdentificationOptions = {}) {
    return identifySkus(sessionId, options);
  },
  getBatchIdForImages,
  async clearAuth() {
    authenticationStatus = 'uninitialized';
    authenticationError = '';
    await clearSDKAuth();
  },
  async StartIRSession(
    options: IRSessionOptions,
    captureProgress?: CaptureProgress
  ): Promise<SessionImageUrls> {
    if (authenticationStatus === 'uninitialized') {
      const cachedSession = await getSDKAuthSession();
      if (cachedSession?.accessToken) {
        authenticationStatus = 'offline';
        authenticationError = '';
      }
    }
    if (authenticationStatus === 'authenticating') {
      throw new Error(
        'IR SDK authentication is still in progress. Please try again.'
      );
    }
    if (authenticationStatus === 'failed') {
      throw new Error(
        authenticationError ||
          'IR SDK authentication failed. Please verify the API key.'
      );
    }
    if (
      authenticationStatus !== 'authenticated' &&
      authenticationStatus !== 'offline'
    ) {
      throw new Error(
        'IR SDK is not initialized. Please initialize it from NoticeBoard first.'
      );
    }
    if (pendingSession) {
      throw new Error('An IR session is already active.');
    }
    try {
      JSON.parse(options.metadata);
    } catch {
      throw new Error('IR session metadata must be a valid JSON string.');
    }

    const sessionOptions = {
      ...options,
      batch_id: String(options.batch_id || '').trim() || createBatchId(),
    };

    return new Promise<string[]>((resolve) => {
      pendingSession = {
        id: nextSessionId++,
        options: sessionOptions,
        captureProgress,
        resolve,
      };
      emitSession();
    });
  },
  async ResumeIRSession(
    batchId: string,
    options: IRSessionOptions
  ): Promise<SessionImageUrls> {
    const normalizedBatchId = String(batchId || '').trim();
    if (!normalizedBatchId) {
      return Promise.reject(
        new Error('A batch ID is required to resume an IR session.')
      );
    }
    const captureProgress = !options.competitor_mode && !options.skip_session_upload
      ? await getCaptureProgress(normalizedBatchId)
      : undefined;
    const captureOrientation = captureProgress?.orientation ??
      await getSessionOrientation(normalizedBatchId);
    return IRLogin.StartIRSession({
      ...options,
      batch_id: normalizedBatchId,
      ...(captureOrientation
        ? { capture_orientation: captureOrientation }
        : {}),
    }, captureProgress);
  },
  async retryPendingUploads() {
    await Promise.all([
      retryPendingSessionUploads(),
      retryPendingCompetitorUploads(),
      retryPendingSkuRegistrations(),
    ]);
  },
  async retryPendingIRImageUploads() {
    await retryPendingSessionUploads();
  },
  getPendingUploads: getPendingSessionUploads,
  async getUploadImageStatuses() {
    const [sessionImages, skuTrainingImages] = await Promise.all([
      getSessionUploadImageStatuses(),
      getSkuRegistrationImageStatuses(),
    ]);
    return [...sessionImages, ...skuTrainingImages].sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt)
    );
  },
  saveStoreData(
    payload: StoreDataPayload,
    options?: SaveStoreDataOptions
  ): Promise<unknown> {
    return saveStoreData(payload, options);
  },
  getAllSkus(options?: SkuApiOptions) {
    return getAllSkus(options);
  },
  getCachedSkus() {
    return getCachedSkus();
  },
  downloadCompetitorGtinList(requestUrl?: string) {
    return downloadCompetitorGtinList(requestUrl);
  },
  registerSku(payload: RegisterSkuPayload, options?: SkuApiOptions) {
    return registerSku(payload, options);
  },
  stitchImages(imageUris: string[], minOverlapPercent = 25) {
    return imageProcessing.stitchImages(imageUris, minOverlapPercent);
  },
};

/**
 * Mount this once near the application root. It renders nothing until
 * IRLogin.StartIRSession() is called.
 */
export function IRSessionHost() {
  const capturedImages = useRef<AuditResult[]>([]);
  const hasCapturedImage = useRef(false);
  const [showCloseConfirmation, setShowCloseConfirmation] = useState(false);
  const [competitorGtin, setCompetitorGtin] = useState('');
  const [competitorExistingGtin, setCompetitorExistingGtin] = useState(false);
  const [competitorBarcodeImageUri, setCompetitorBarcodeImageUri] = useState('');
  const [session, setSession] = useState<ActiveSession | undefined>(() =>
    pendingSession
      ? { id: pendingSession.id, options: pendingSession.options, captureProgress: pendingSession.captureProgress }
      : undefined
  );
  const hadOpenSession = useRef(false);

  useEffect(() => {
    if (session) {
      hadOpenSession.current = true;
    } else if (hadOpenSession.current) {
      hadOpenSession.current = false;
      Orientation.lockToPortrait();
    }
  }, [session]);

  useEffect(() => {
    const retryUploads = () => {
      retryPendingSessionUploads().catch(() => undefined);
      retryPendingCompetitorUploads().catch(() => undefined);
      retryPendingSkuRegistrations().catch(() => undefined);
    };
    listeners.add(setSession);
    retryUploads();
    const appStateSubscription = AppState.addEventListener(
      'change',
      (state) => {
        if (state === 'active') retryUploads();
      }
    );
    const retryTimer = setInterval(() => {
      if (AppState.currentState === 'active') {
        retryUploads();
      }
    }, 30_000);
    return () => {
      listeners.delete(setSession);
      appStateSubscription.remove();
      clearInterval(retryTimer);
    };
  }, []);

  useEffect(() => {
    capturedImages.current = [];
    hasCapturedImage.current = false;
    setCompetitorGtin('');
    setCompetitorExistingGtin(false);
    setCompetitorBarcodeImageUri('');
    setShowCloseConfirmation(false);
  }, [session?.id]);

  const requestCloseSession = () => {
    const shouldConfirm =
      hasCapturedImage.current || capturedImages.current.length > 0;
    if (!shouldConfirm) {
      finishSession([]);
      return;
    }
    setShowCloseConfirmation(true);
  };

  const completeImage = (result: AuditResult) => {
    if (
      !capturedImages.current.some(
        (captured) => captured.imageUri === result.imageUri
      )
    ) {
      capturedImages.current.push(result);
    }
  };

  const finish = async (captureProgress: CaptureProgress) => {
    if (!session) {
      console.warn('[IR SDK][Session] Upload ignored: active session is unavailable');
      return;
    }
    // The capture progress reflects Undo. The session ref tracks newly
    // captured photos so resumed photos are not uploaded a second time.
    const capturedUris = new Set(capturedImages.current.map(image => image.imageUri));
    const imagesToUpload = captureProgress.images.filter(image => capturedUris.has(image.imageUri));
    if (imagesToUpload.length === 0) return;

    console.info('[IR SDK][Session] Finishing capture session', {
      sessionId: session.id,
      competitorMode: Boolean(session.options.competitor_mode),
      existingGtin: competitorExistingGtin,
      gtin: competitorGtin,
      imageCount: imagesToUpload.length,
    });
    if (session.options.skip_session_upload) {
      console.info('[IR SDK][Session] Returning captured images to host app', {
        sessionId: session.id,
        imageCount: imagesToUpload.length,
        gtin: competitorGtin,
      });
      let localImageUrls: SessionImageUrls;
      try {
        localImageUrls = (await Promise.all(
          imagesToUpload.map((image) =>
            durableFiles.persist(image.imageUri)
          )
        )) as SessionImageUrls;
      } catch (error) {
        if (!session.options.competitor_mode) throw error;
        console.warn(
          '[IR SDK][Session] Could not make competitor images durable; returning captured URIs',
          error
        );
        localImageUrls = imagesToUpload.map(
          (image) => image.imageUri
        ) as SessionImageUrls;
      }
      const batchId = String(session.options.batch_id || '').trim();
      if (batchId) {
        localImageUrls.batchId = batchId;
        localImageUrls.batch_id = batchId;
      }
      if (session.options.competitor_mode) {
        localImageUrls.gtin = competitorGtin;
        localImageUrls.capturedAt = imagesToUpload.find(
          (image) => image.imageRole === 'facing'
        )?.captureMetadata?.appTimestamp;
        localImageUrls.existingGtin = competitorExistingGtin;
        localImageUrls.queued = false;
        localImageUrls.uploadStatus = 'captured';
      }
      finishSession(localImageUrls);
      return;
    }
    if (session.options.competitor_mode) {
      const result = await uploadCompetitorImages(
        imagesToUpload,
        { ...session.options, competitor_existing_gtin: competitorExistingGtin },
        competitorGtin
      );
      console.info('[IR SDK][Session] Competitor upload result', {
        gtin: competitorGtin,
        imageCount: imagesToUpload.length,
        queued: result.queued,
        uploadStatus: result.uploadStatus,
      });
      finishSession(result);
      return;
    }
    const uploadedImageUrls = await uploadSessionImages(
      imagesToUpload,
      { ...session.options, camera_log: captureProgress.cameraLog },
      captureProgress
    );
    finishSession(uploadedImageUrls);
  };

  const getShopName = () => {
    if (!session) {
      return '';
    }
    try {
      const metadata = JSON.parse(session.options.metadata) as {
        shop_name?: unknown;
      };
      return String(metadata.shop_name ?? '');
    } catch {
      return '';
    }
  };

  return (
    <Modal
      visible={session !== undefined}
      animationType="slide"
      presentationStyle="fullScreen"
      statusBarTranslucent
      navigationBarTranslucent
      hardwareAccelerated
      supportedOrientations={['portrait', 'landscape']}
      onRequestClose={showCloseConfirmation
        ? () => setShowCloseConfirmation(false)
        : requestCloseSession}
    >
      <View style={styles.fullScreenModal}>
        <View
          style={styles.sessionContent}
          pointerEvents={showCloseConfirmation ? 'none' : 'auto'}
          importantForAccessibility={showCloseConfirmation ? 'no-hide-descendants' : 'auto'}
        >
        {session?.options.competitor_mode && !competitorGtin ? (
          <BarcodeScannerScreen
            onExistingGtin={session.options.return_existing_gtin_to_host ? (gtin) => {
              console.info('[IR SDK][Competitor GTIN] Returning existing GTIN to host', { gtin });
              const result = [] as SessionImageUrls;
              result.gtin = gtin;
              result.existingGtin = true;
              result.gtinOnly = true;
              finishSession(result);
            } : undefined}
            onScanned={(gtin, existing, barcodeImageUri) => {
              setCompetitorExistingGtin(Boolean(existing));
              setCompetitorGtin(gtin);
              setCompetitorBarcodeImageUri(barcodeImageUri || '');
              const barcodeImage: AuditResult | undefined = barcodeImageUri
                ? {
                    imageUri: barcodeImageUri,
                    orientation:
                      session.options.capture_orientation ?? 'portrait',
                    imageRole: 'barcode',
                    metadata: {
                      storeName: getShopName(),
                      shelfType: session.options.shelf_type,
                      imageCounter: 0,
                      barcode: gtin,
                      captureMode: 'product-front-back',
                    },
                  }
                : undefined;
              capturedImages.current = barcodeImage ? [barcodeImage] : [];
              hasCapturedImage.current = Boolean(barcodeImage);
            }}
            onClose={requestCloseSession}
            gtinListUrl={session.options.competitor_gtin_list_url}
            gtinProjectId={session.options.competitor_gtin_project_id}
            capturedGtins={session.options.competitor_captured_gtins}
          />
        ) : session ? (
          <AuditSDK
            key={session.id}
            initialCapturedImages={
              competitorBarcodeImageUri
                ? capturedImages.current.filter(
                    (image) => image.imageRole === 'barcode'
                  )
                : undefined
            }
            metadata={{
              storeName: getShopName(),
              shelfType: session.options.shelf_type,
              imageCounter: 1,
              barcode: competitorGtin || undefined,
              captureMode: session.options.competitor_mode
                ? 'product-front-back'
                : undefined,
            }}
            initialOrientation={session.options.capture_orientation}
            initialCaptureProgress={session.captureProgress}
            recaptureReferenceUri={session.options.recapture_reference_uri}
            enableOrientationGyroValidation={session.options.enable_orientation_gyro_validation}
            showOverlapGuide={
              session.options.enable_panorama_stitching !== false &&
              session.options.show_overlap_guide
            }
            overlapGuidePercent={session.options.overlap_guide_percent}
            onImageCaptured={() => {
              hasCapturedImage.current = true;
            }}
            onComplete={completeImage}
            onFinish={finish}
            onClose={requestCloseSession}
          />
        ) : null}
        </View>
        {showCloseConfirmation && (
          <View style={styles.confirmationOverlay}>
            <Pressable
              accessibilityLabel="Stay in capture session"
              onPress={() => setShowCloseConfirmation(false)}
              style={StyleSheet.absoluteFill}
            />
            <View accessibilityViewIsModal style={styles.confirmationCard}>
              <View style={styles.warningIconCircle}>
                <Text style={styles.warningIcon}>!</Text>
              </View>
              <Text style={styles.confirmationTitle}>
                Exit capture session?
              </Text>
              <Text style={styles.confirmationMessage}>
                Your captured images have not been uploaded yet. Do you want to
                leave this session?
              </Text>
              <View style={styles.confirmationActions}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setShowCloseConfirmation(false)}
                  style={({ pressed }) => [
                    styles.confirmationButton,
                    styles.stayButton,
                    pressed && styles.buttonPressed,
                  ]}
                >
                  <Text style={styles.stayButtonText}>Stay</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    setShowCloseConfirmation(false);
                    finishSession([]);
                  }}
                  style={({ pressed }) => [
                    styles.confirmationButton,
                    styles.exitButton,
                    pressed && styles.buttonPressed,
                  ]}
                >
                  <Text style={styles.exitButtonText}>Exit Session</Text>
                </Pressable>
              </View>
            </View>
          </View>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fullScreenModal: {
    flex: 1,
    backgroundColor: '#000',
  },
  sessionContent: { flex: 1 },
  confirmationOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 100,
    elevation: 100,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
    backgroundColor: 'rgba(0,0,0,0.68)',
  },
  confirmationCard: {
    zIndex: 1,
    width: '88%',
    maxWidth: 350,
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 15,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.18)',
    backgroundColor: '#17191d',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.42,
    shadowRadius: 20,
    elevation: 18,
  },
  warningIconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
    backgroundColor: 'rgba(255,164,45,0.15)',
    borderWidth: 1.5,
    borderColor: '#ff9f2f',
  },
  warningIcon: {
    color: '#ffad42',
    fontSize: 21,
    fontWeight: '800',
    lineHeight: 23,
  },
  confirmationTitle: {
    color: '#fff',
    fontSize: 17,
    fontWeight: '800',
    textAlign: 'center',
  },
  confirmationMessage: {
    maxWidth: 290,
    marginTop: 6,
    color: '#c9cbd1',
    fontSize: 13,
    lineHeight: 18,
    textAlign: 'center',
  },
  confirmationActions: {
    width: '100%',
    flexDirection: 'row',
    gap: 10,
    marginTop: 16,
  },
  confirmationButton: {
    flex: 1,
    minHeight: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 11,
  },
  stayButton: {
    borderWidth: 1,
    borderColor: '#51555e',
    backgroundColor: '#25282e',
  },
  exitButton: { backgroundColor: '#d74747' },
  stayButtonText: { color: '#fff', fontSize: 14, fontWeight: '700' },
  exitButtonText: { color: '#fff', fontSize: 14, fontWeight: '800' },
  buttonPressed: { opacity: 0.75, transform: [{ scale: 0.98 }] },
});

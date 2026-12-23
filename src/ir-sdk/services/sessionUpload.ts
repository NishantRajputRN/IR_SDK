import { sdkFetch } from './sdkFetch';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { AuditResult, CaptureProgress } from '../context/AuditContext';
import type { CaptureOrientation } from '../types/audit';
import { AppState, NativeModules, PermissionsAndroid, Platform } from 'react-native';
import { imageProcessing, SHELF_PANORAMA_MIN_OVERLAP_PERCENT } from '../native/ImageProcessing';
import IrSdk from '../../NativeIrSdk';
import { durableFiles } from '../native/DurableFiles';
import { getSDKAccessToken, getSDKAuthSession } from './auth';

const SESSION_QUEUE_KEY = '@ir-sdk/session-upload-queue-v1';
const SESSION_UPLOAD_HISTORY_KEY = '@ir-sdk/session-upload-history-v1';
const SESSION_ORIENTATION_KEY = '@ir-sdk/session-orientations-v1';
const SESSION_BATCH_MAP_KEY = '@ir-sdk/session-batch-map-v1';
const captureProgressKey = (batchId: string) => `@ir-sdk/capture-progress-v1/${batchId}`;
const COMPETITOR_QUEUE_KEY = '@ir-sdk/competitor-upload-queue-v1';
const COMPETITOR_HISTORY_KEY = '@ir-sdk/competitor-upload-history-v1';
const COMPETITOR_IMAGES_URL =
  'https://shelfassure.parinaam.in/annotationapi/v1/addSkuImagesOrGtin';
const PANORAMA_IMAGE_URL = 'https://shelfassure.parinaam.in/api/store-data/panorama-image';
const PRESIGNED_URL_MAX_AGE_MS = 23 * 60 * 60 * 1000;
const IMAGE_IO_CONCURRENCY = 2;

/** Keep large local-file reads and uploads bounded to avoid memory/CPU spikes. */
async function mapWithConcurrency<T, R>(
  values: T[],
  concurrency: number,
  mapper: (value: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(values.length);
  let nextIndex = 0;
  const workerCount = Math.min(Math.max(1, concurrency), values.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (true) {
        const index = nextIndex++;
        if (index >= values.length) return;
        results[index] = await mapper(values[index]!, index);
      }
    })
  );
  return results;
}

function maskAccessToken(token: string | undefined) {
  const normalized = String(token || '');
  if (!normalized) return '';
  if (normalized.length <= 12) return `${normalized.slice(0, 3)}…`;
  return `${normalized.slice(0, 8)}…${normalized.slice(-4)}`;
}

type UploadTarget = {
  image_id: string;
  object_key: string;
  upload_url: string;
};

type LogUploadTarget = { object_key: string; upload_url: string; log_url: string };

type UploadBatch = {
  batch_id: string;
  createdAt: number;
  uploads: UploadTarget[];
  log_upload?: LogUploadTarget;
};

type StartUploadResponse = {
  status: string;
  batch_id: string;
  image_count: number;
  uploads: UploadTarget[];
  log_upload?: LogUploadTarget;
};

export type SessionUploadOptions = {
  metadata: string;
  app_version: string;
  user_id: string;
  /** Username to send when confirming the upload. */
  user_name?: string;
  /** Camera diagnostics attached to this session's confirm request. */
  camera_log?: string;
  store_id: string;
  project_id: string;
  app_id: string;
  category_id: string;
  category_name: string;
  sub_category?: string;
  shelf_type: string;
  /** Optional capture location supplied by the host app when available. */
  latitude?: string | number;
  longitude?: string | number;
  /** JSON string containing the host SKU facing values for this capture session. */
  facing_count?: string;
  /** Return durable local image URIs without starting the session upload API. */
  skip_session_upload?: boolean;
  /** Enables multi-image panorama guidance/stitching for the host application. Defaults to true. */
  enable_panorama_stitching?: boolean;
  /** Validate capture tilt against the selected portrait or landscape orientation. Defaults to false. */
  enable_orientation_gyro_validation?: boolean;
  /** Shows the previous image edge over the live camera for guided overlap. */
  show_overlap_guide?: boolean;
  /** Percentage of the preview reserved for the previous-image guide. */
  overlap_guide_percent?: number;
  /** Previous capture shown as a camera guide when recapturing. */
  recapture_reference_uri?: string;
  /** Existing server batch to append images to when resuming capture. */
  batch_id?: string;
  /** Orientation restored from the original capture session. */
  capture_orientation?: CaptureOrientation;
  /** Scan a GTIN before capturing competitor product images. */
  competitor_mode?: boolean;
  /** Existing GTINs only need their newly captured images registered. */
  competitor_existing_gtin?: boolean;
  /** Optional override for the API used to reject already registered GTINs. */
  competitor_gtin_list_url?: string;
  /** Project whose GTIN list should be used during scan confirmation. */
  competitor_gtin_project_id?: string;
  /** GTINs already present in the host app's captured-products list. */
  competitor_captured_gtins?: string[];
  /** Return an already registered GTIN to the learning question without recapturing photos. */
  return_existing_gtin_to_host?: boolean;
};

type GeolocationService = {
  getCurrentPosition: (
    success: (position: {
      coords: { latitude: number; longitude: number };
    }) => void,
    error: (error: unknown) => void,
    options: {
      enableHighAccuracy: boolean;
      timeout: number;
      maximumAge: number;
    }
  ) => void;
};

async function getCurrentCoordinates() {
  try {
    // Optional peer dependency; host apps that already use this location
    // service can attach coordinates without making location mandatory.
    const geolocation = require('react-native-geolocation-service') as {
      default?: GeolocationService;
    } & GeolocationService;
    const service = geolocation.default ?? geolocation;
    return await new Promise<{ latitude: number; longitude: number }>(
      (resolve, reject) => {
        service.getCurrentPosition(
          ({ coords }) =>
            resolve({ latitude: coords.latitude, longitude: coords.longitude }),
          reject,
          { enableHighAccuracy: false, timeout: 5000, maximumAge: 30000 }
        );
      }
    );
  } catch {
    // Missing location permission/service must not prevent image upload.
    return undefined;
  }
}

type StoredSessionOrientations = Record<string, CaptureOrientation>;
type StoredSessionBatchMap = Record<string, string>;

async function saveImageBatchMap(images: AuditResult[], batchId: string) {
  if (!batchId) return;
  try {
    const stored = await AsyncStorage.getItem(SESSION_BATCH_MAP_KEY);
    const batchMap: StoredSessionBatchMap = stored
      ? (JSON.parse(stored) as StoredSessionBatchMap)
      : {};
    images.forEach(({ imageUri }) => {
      if (imageUri) batchMap[imageUri] = batchId;
    });
    await AsyncStorage.setItem(SESSION_BATCH_MAP_KEY, JSON.stringify(batchMap));
  } catch {
    // Recovery metadata must not interrupt upload processing.
  }
}

export async function getBatchIdForImages(imageUris: string[]) {
  try {
    const stored = await AsyncStorage.getItem(SESSION_BATCH_MAP_KEY);
    if (!stored) return '';
    const batchMap = JSON.parse(stored) as StoredSessionBatchMap;
    return String(imageUris.map((uri) => batchMap[uri]).find(Boolean) || '');
  } catch {
    return '';
  }
}

export async function getCaptureProgress(batchId: string): Promise<CaptureProgress | undefined> {
  try {
    const stored = await AsyncStorage.getItem(captureProgressKey(batchId));
    return stored ? (JSON.parse(stored) as CaptureProgress) : undefined;
  } catch {
    return undefined;
  }
}

async function saveSessionOrientation(
  batchId: string,
  orientation?: CaptureOrientation
) {
  if (!batchId || !orientation) return;
  try {
    const stored = await AsyncStorage.getItem(SESSION_ORIENTATION_KEY);
    const orientations: StoredSessionOrientations = stored
      ? (JSON.parse(stored) as StoredSessionOrientations)
      : {};
    orientations[batchId] = orientation;
    await AsyncStorage.setItem(
      SESSION_ORIENTATION_KEY,
      JSON.stringify(orientations)
    );
  } catch {
    // Orientation persistence must not interrupt image upload processing.
  }
}

export async function getSessionOrientation(
  batchId: string
): Promise<CaptureOrientation | undefined> {
  try {
    const stored = await AsyncStorage.getItem(SESSION_ORIENTATION_KEY);
    if (!stored) return undefined;
    const orientation = (JSON.parse(stored) as StoredSessionOrientations)[
      batchId
    ];
    return orientation === 'portrait' || orientation === 'landscape'
      ? orientation
      : undefined;
  } catch {
    return undefined;
  }
}

export type PendingSessionUpload = {
  id: string;
  imageCount: number;
  attempts: number;
  createdAt: string;
  lastError?: string;
};

export type SessionUploadImageStatus = {
  id: string;
  jobId: string;
  imageUri: string;
  status: 'pending' | 'uploaded' | 'failed';
  batchId?: string;
  createdAt: string;
  lastError?: string;
  source?: 'session' | 'sku-training' | 'competitor';
  gtin?: string;
  productDetails?: {
    productName?: string;
    skuId?: string;
    categoryId?: string;
    subcategoryId?: string;
    brandId?: string;
    subBrandId?: string;
  };
};

type StoredSessionUpload = PendingSessionUpload & {
  sequenceOffset?: number;
  images: AuditResult[];
  options: SessionUploadOptions;
  batch?: UploadBatch;
  panoramaSourceUris?: string[];
  panoramaStacks?: Array<{ stackId: number; uris: string[] }>;
  panoramaObjectKey?: string;
  panoramaObjectKeys?: string[];
  registeredPanoramaObjectKeys?: string[];
  uploadedObjectKeys?: string[];
  uploadConfirmed?: boolean;
};

let processingQueue: Promise<void> | undefined;
const activeJobIds = new Set<string>();

const readQueue = async (): Promise<StoredSessionUpload[]> => {
  const stored = await AsyncStorage.getItem(SESSION_QUEUE_KEY);
  if (!stored) return [];
  try {
    return JSON.parse(stored) as StoredSessionUpload[];
  } catch {
    return [];
  }
};

const saveQueue = (jobs: StoredSessionUpload[]) =>
  AsyncStorage.setItem(SESSION_QUEUE_KEY, JSON.stringify(jobs));

const readUploadHistory = async (): Promise<SessionUploadImageStatus[]> => {
  const stored = await AsyncStorage.getItem(SESSION_UPLOAD_HISTORY_KEY);
  if (!stored) return [];
  try {
    return JSON.parse(stored) as SessionUploadImageStatus[];
  } catch {
    return [];
  }
};

async function saveUploadedJobHistory(
  job: StoredSessionUpload,
  batchId: string
) {
  const current = await readUploadHistory();
  const completed = job.images.map(({ imageUri }, index) => ({
    id: `${job.id}-${index}`,
    jobId: job.id,
    imageUri,
    status: 'uploaded' as const,
    batchId,
    createdAt: job.createdAt,
  }));
  const completedIds = new Set(completed.map(({ id }) => id));
  await AsyncStorage.setItem(
    SESSION_UPLOAD_HISTORY_KEY,
    JSON.stringify(
      [...completed, ...current.filter(({ id }) => !completedIds.has(id))]
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, 200)
    )
  );
}

let pendingQueueWrite = Promise.resolve();

function changeQueue(update: (jobs: StoredSessionUpload[]) => StoredSessionUpload[]) {
  const write = pendingQueueWrite.then(async () => saveQueue(update(await readQueue())));
  pendingQueueWrite = write.catch(() => {});
  return write;
}

function updateJob(updated: StoredSessionUpload) {
  return changeQueue(jobs => jobs.map(job => job.id === updated.id ? updated : job));
}

function removeJob(id: string) {
  return changeQueue(jobs => jobs.filter(job => job.id !== id));
}

async function parseJsonResponse<T>(response: Response, operation: string) {
  const responseBody = await response.text();
  if (!response.ok) {
    throw new Error(
      `${operation} failed with HTTP ${response.status}${responseBody ? `: ${responseBody}` : '.'}`
    );
  }
  try {
    return JSON.parse(responseBody) as T;
  } catch {
    const preview = responseBody.trim().slice(0, 160);
    throw new Error(
      `${operation} returned a non-JSON response (HTTP ${response.status})${preview ? `: ${preview}` : '.'}`
    );
  }
}

export type SessionImageUrls = string[] & {
  capturedAt?: string;
  batchId?: string;
  batch_id?: string;
  gtin?: string;
  sessionId?: string;
  session_id?: string;
  imageNames?: string[];
  queued?: boolean;
  uploadStatus?: 'pending' | 'uploaded' | 'captured';
  existingGtin?: boolean;
  gtinOnly?: boolean;
};

const sessionResult = (urls: string[], batchId?: string): SessionImageUrls => {
  const result = urls as SessionImageUrls;
  if (batchId) {
    result.batchId = batchId;
    result.batch_id = batchId;
  }
  return result;
};

type StoredCompetitorUpload = {
  id: string;
  images: AuditResult[];
  options: SessionUploadOptions;
  gtin: string;
  existingGtin?: boolean;
  attempts: number;
  createdAt: string;
  lastError?: string;
};

let competitorQueueProcessing: Promise<void> | undefined;
const activeCompetitorJobIds = new Set<string>();

async function readCompetitorQueue(): Promise<StoredCompetitorUpload[]> {
  try {
    const stored = await AsyncStorage.getItem(COMPETITOR_QUEUE_KEY);
    return stored ? (JSON.parse(stored) as StoredCompetitorUpload[]) : [];
  } catch {
    return [];
  }
}

const saveCompetitorQueue = (jobs: StoredCompetitorUpload[]) =>
  AsyncStorage.setItem(COMPETITOR_QUEUE_KEY, JSON.stringify(jobs));

async function readCompetitorHistory(): Promise<SessionUploadImageStatus[]> {
  try {
    const stored = await AsyncStorage.getItem(COMPETITOR_HISTORY_KEY);
    return stored ? (JSON.parse(stored) as SessionUploadImageStatus[]) : [];
  } catch {
    return [];
  }
}

async function saveCompetitorUploadedHistory(
  job: StoredCompetitorUpload,
  productDetails?: SessionUploadImageStatus['productDetails']
) {
  const history = await readCompetitorHistory();
  const uploaded = job.images.map(({ imageUri }, index) => ({
    id: `competitor-${job.id}-${index}`,
    jobId: job.id,
    imageUri,
    status: 'uploaded' as const,
    createdAt: job.createdAt,
    source: 'competitor' as const,
    gtin: job.gtin,
    productDetails,
  }));
  const uploadedIds = new Set(uploaded.map(({ id }) => id));
  await AsyncStorage.setItem(
    COMPETITOR_HISTORY_KEY,
    JSON.stringify(
      [...uploaded, ...history.filter(({ id }) => !uploadedIds.has(id))]
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, 200)
    )
  );
}

async function updateCompetitorJob(job: StoredCompetitorUpload) {
  const jobs = await readCompetitorQueue();
  await saveCompetitorQueue(
    jobs.some(({ id }) => id === job.id)
      ? jobs.map((item) => (item.id === job.id ? job : item))
      : [...jobs, job]
  );
}

async function removeCompetitorJob(id: string) {
  await saveCompetitorQueue(
    (await readCompetitorQueue()).filter((job) => job.id !== id)
  );
}

async function ensureUploadExif(uri: string, image?: AuditResult): Promise<void> {
  const metadata = image?.captureMetadata;
  const expectedOrientation = metadata?.deferExifOrientation ? image?.orientation : undefined;
  const tag = expectedOrientation && metadata
    ? await IrSdk.ensureExifOrientation(uri, expectedOrientation, metadata.width, metadata.height)
    : await IrSdk.ensureExifOrientation(uri, 'preserve', 0, 0);
  if (!Number.isInteger(tag) || tag < 1 || tag > 8) {
    throw new Error('Unable to verify JPEG EXIF orientation before upload.');
  }
}

async function processCompetitorJob(
  job: StoredCompetitorUpload
): Promise<SessionImageUrls> {
  activeCompetitorJobIds.add(job.id);
  try {
    job.attempts += 1;
    job.lastError = undefined;
    for (const uri of new Set(job.images.map(image => image.imageUri))) {
      await ensureUploadExif(uri);
    }
    const batchId = String(job.options.batch_id || '').trim();
    if (job.existingGtin) {
      let productDetails: SessionUploadImageStatus['productDetails'];
      const formData = new FormData();
      const requestParts: {
        field: string;
        value: string | { uri: string; name: string; type: string };
      }[] = [];
      const appendRequestPart = (
        field: string,
        value: string | { uri: string; name: string; type: string }
      ) => {
        formData.append(field, value as never);
        requestParts.push({ field, value });
      };
      appendRequestPart('gtin', job.gtin);
      appendRequestPart('project_id', String(job.options.project_id || ''));
      appendRequestPart('created_by', String(job.options.user_id || ''));
      const hasImageRoles = job.images.some((image) => image.imageRole);
      // Tagged captures are authoritative: the scanner supplies barcode,
      // the next capture supplies facing, and subsequent captures are extras.
      // Keep positional fallback only for older queued jobs without roles.
      const facingImage = hasImageRoles
        ? job.images.find((image) => image.imageRole === 'facing')?.imageUri
        : job.images[0]?.imageUri;
      const barcodeImage = hasImageRoles
        ? job.images.find((image) => image.imageRole === 'barcode')?.imageUri
        : job.images[1]?.imageUri;
      const additionalImages = hasImageRoles
        ? job.images.filter((image) => image.imageRole === 'additional')
        : job.images.slice(2);
      if (hasImageRoles && (!barcodeImage || !facingImage)) {
        throw new Error(
          `Competitor upload requires a scanner barcode photo and a product-facing photo (barcode=${Boolean(barcodeImage)}, facing=${Boolean(facingImage)}).`
        );
      }
      // Keep the API multipart fields aligned with the capture roles: the
      // scanner photo is barcodeimages, and the camera-facing photo is facingimage.
      if (barcodeImage) {
        appendRequestPart('barcodeimages', {
          uri: barcodeImage,
          name: String(barcodeImage).split('/').pop() || 'product-backside-barcode.jpg',
          type: 'image/jpeg',
        });
      }
      if (facingImage) {
        appendRequestPart('facingimage', {
          uri: facingImage,
          name: String(facingImage).split('/').pop() || 'product-facing.jpg',
          type: 'image/jpeg',
        });
      }
      additionalImages.forEach(({ imageUri }, index) => {
        appendRequestPart('images', {
          uri: imageUri,
          name: String(imageUri).split('/').pop() || `competitor-extra-${index + 1}.jpg`,
          type: 'image/jpeg',
        });
      });
      console.log('[IR SDK][Competitor Images] addSkuImagesOrGtin request', JSON.stringify({
        url: COMPETITOR_IMAGES_URL,
        method: 'POST',
        contentType: 'multipart/form-data',
        body: requestParts,
        gtin: job.gtin,
        project_id: job.options.project_id,
        created_by: job.options.user_id,
        imageCount: job.images.length,
        additionalImageCount: additionalImages.length,
        facingImage,
        barcodeImage,
        imageRoleMap: job.images.map(({ imageUri, imageRole }) => ({
          imageRole: imageRole || 'unassigned',
          name: String(imageUri).split('/').pop(),
          uri: imageUri,
        })),
        fieldImageMap: {
          barcodeimages: barcodeImage
            ? String(barcodeImage).split('/').pop()
            : null,
          facingimage: facingImage
            ? String(facingImage).split('/').pop()
            : null,
        },
        images: additionalImages.map(({ imageUri }) => ({
          uri: imageUri,
          name: String(imageUri).split('/').pop(),
          type: 'image/jpeg',
        })),
        attempt: job.attempts,
      }, null, 2));
      const response = await sdkFetch(COMPETITOR_IMAGES_URL, { method: 'POST', body: formData });
      const responseBody = await response.text();
      console.info('[IR SDK][Competitor Images] addSkuImagesOrGtin response', {
        url: COMPETITOR_IMAGES_URL,
        gtin: job.gtin,
        httpStatus: response.status,
        ok: response.ok,
        body: responseBody,
      });
      if (!response.ok) {
        throw new Error(`Adding GTIN images failed with HTTP ${response.status}${responseBody ? `: ${responseBody}` : '.'}`);
      }
      if (responseBody) {
        try {
          const parsed = JSON.parse(responseBody) as {
            success?: boolean;
            message?: string;
            sku_id?: string | number;
            product_slug?: string;
            resolved_hierarchy?: {
              category_id?: string | number;
              subcategory_id?: string | number;
              brand_id?: string | number;
              sub_brand_id?: string | number;
            };
          };
          if (parsed.success === false) throw new Error(parsed.message || 'Adding GTIN images failed.');
          productDetails = {
            productName: String(parsed.product_slug || ''),
            skuId: String(parsed.sku_id ?? ''),
            categoryId: String(parsed.resolved_hierarchy?.category_id ?? ''),
            subcategoryId: String(parsed.resolved_hierarchy?.subcategory_id ?? ''),
            brandId: String(parsed.resolved_hierarchy?.brand_id ?? ''),
            subBrandId: String(parsed.resolved_hierarchy?.sub_brand_id ?? ''),
          };
        } catch (error) {
          if (error instanceof SyntaxError) throw new Error('Adding GTIN images returned invalid JSON.');
          throw error;
        }
      }
      await saveCompetitorUploadedHistory(job, productDetails);
    }
    await removeCompetitorJob(job.id);
    const result = sessionResult(
      job.images.map(({ imageUri }) => imageUri),
      batchId
    );
    result.gtin = job.gtin;
    result.sessionId = batchId;
    result.session_id = batchId;
    result.queued = false;
    result.uploadStatus = 'captured';
    result.existingGtin = Boolean(job.existingGtin);
    return result;
  } finally {
    activeCompetitorJobIds.delete(job.id);
  }
}

/** Persist competitor photos locally; the addSkuImagesOrGtin API handles image upload. */
export async function uploadCompetitorImages(
  images: AuditResult[],
  options: SessionUploadOptions,
  gtin: string
): Promise<SessionImageUrls> {
  if (images.length === 0) return [];
  if (images.length < 2) {
    throw new Error(
      'Capture both the product facing image and the product backside/barcode image.'
    );
  }
  const normalizedGtin = String(gtin || '').trim();
  if (!normalizedGtin) throw new Error('Scan a valid product barcode first.');

  const persistentImages = await mapWithConcurrency(
    images,
    IMAGE_IO_CONCURRENCY,
    async (image) => ({
      ...image,
      imageUri: await durableFiles.persist(image.imageUri),
    })
  );
  const job: StoredCompetitorUpload = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    images: persistentImages,
    options,
    gtin: normalizedGtin,
    existingGtin: Boolean(options.competitor_existing_gtin),
    attempts: 0,
    createdAt: new Date().toISOString(),
  };
  await updateCompetitorJob(job);
  try {
    if (job.existingGtin) {
      void processCompetitorJob(job).catch(async (error) => {
        job.lastError = error instanceof Error ? error.message : String(error);
        await updateCompetitorJob(job);
        console.warn('[IR SDK][Competitor Existing GTIN] Saved for offline retry', {
          id: job.id, gtin: job.gtin, error: job.lastError,
        });
      });
      const backgroundResult = sessionResult(job.images.map(({ imageUri }) => imageUri));
      backgroundResult.gtin = job.gtin;
      backgroundResult.existingGtin = true;
      backgroundResult.queued = true;
      backgroundResult.uploadStatus = 'pending';
      return backgroundResult;
    }
    return await processCompetitorJob(job);
  } catch (error) {
    job.lastError = error instanceof Error ? error.message : String(error);
    await updateCompetitorJob(job);
    console.warn('[IR SDK][Competitor] Saved for offline retry', {
      id: job.id,
      gtin: job.gtin,
      error: job.lastError,
    });
    const result = sessionResult(job.images.map(({ imageUri }) => imageUri));
    result.gtin = job.gtin;
    result.queued = true;
    result.uploadStatus = 'pending';
    return result;
  }
}

/** Retry durable competitor uploads when connectivity returns. */
export async function retryPendingCompetitorUploads(): Promise<void> {
  if (competitorQueueProcessing) return competitorQueueProcessing;
  competitorQueueProcessing = (async () => {
    for (const job of await readCompetitorQueue()) {
      if (activeCompetitorJobIds.has(job.id)) continue;
      try {
        await processCompetitorJob(job);
      } catch (error) {
        job.lastError = error instanceof Error ? error.message : String(error);
        await updateCompetitorJob(job);
      }
    }
  })().finally(() => {
    competitorQueueProcessing = undefined;
  });
  return competitorQueueProcessing;
}

async function createBatch(job: StoredSessionUpload): Promise<UploadBatch> {
  const authSession = await getSDKAuthSession();
  if (!authSession) throw new Error('IR SDK is not initialized.');
  const accessToken = await getSDKAccessToken();
  const imageCount = job.images.length + (job.panoramaStacks?.length ?? (job.panoramaSourceUris ? 1 : 0));
  const response = await sdkFetch(
    `${authSession.apiBaseUrl}/uploads/StartUpload`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        image_count: imageCount,
        ...(job.options.batch_id ? { batch_id: job.options.batch_id } : {}),
        ...(job.options.camera_log && job.options.user_id && job.options.store_id
          ? { log_filename: `${job.options.user_id}_${job.options.store_id}.txt` }
          : {}),
      }),
    }
  );
  const result = await parseJsonResponse<StartUploadResponse>(
    response,
    'Starting upload'
  );
  if (
    result.status !== 'ok' ||
    !result.batch_id ||
    (job.options.batch_id && result.batch_id !== job.options.batch_id) ||
    result.uploads.length !== imageCount
  ) {
    throw new Error('StartUpload returned an invalid upload batch.');
  }
  const batch = {
    batch_id: result.batch_id,
    uploads: result.uploads,
    log_upload: result.log_upload,
    createdAt: Date.now(),
  };
  job.batch = batch;
  await updateJob(job);
  await saveImageBatchMap(job.images, batch.batch_id);
  await saveSessionOrientation(
    batch.batch_id,
    job.images[0]?.orientation ?? job.options.capture_orientation
  );
  return batch;
}

async function registerPanorama(sessionId: string, objectKey: string) {
  const body = { session_id: sessionId, panorama_image_url: objectKey };
  console.info('[IR SDK][Panorama] POST', PANORAMA_IMAGE_URL, body);
  const response = await sdkFetch(PANORAMA_IMAGE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(`Registering panorama failed with HTTP ${response.status}.`);
  }
}

async function uploadPanorama(uris: string[], target: UploadTarget, orientation?: CaptureOrientation) {
  const { combinedImagePath } = await imageProcessing.stitchImages(uris, SHELF_PANORAMA_MIN_OVERLAP_PERCENT, orientation);
  await ensureUploadExif(combinedImagePath);
  const image = await sdkFetch(combinedImagePath);
  if (!image.ok) throw new Error('Unable to read the panorama image.');
  const response = await sdkFetch(target.upload_url, {
    method: 'PUT',
    headers: { 'Content-Type': 'image/jpeg' },
    body: await image.blob(),
  });
  if (!response.ok) throw new Error(`Uploading panorama failed with HTTP ${response.status}.`);
}

function getPanoramaStacks(job: StoredSessionUpload) {
  if (job.panoramaStacks?.length) return job.panoramaStacks;
  // Keep queued uploads created by older SDK versions retryable.
  return job.panoramaSourceUris?.length
    ? [{ stackId: 1, uris: job.panoramaSourceUris }]
    : [];
}

async function restorePanoramaStacks(job: StoredSessionUpload) {
  if (job.panoramaStacks?.length || !job.panoramaSourceUris?.length) return;
  const batchId = job.batch?.batch_id || job.options.batch_id;
  if (!batchId) return;
  const progress = await getCaptureProgress(batchId);
  if (!progress?.images?.length) return;
  const groups = new Map<number, string[]>();
  for (const image of progress.images) {
    const stackId = Math.max(1, Number(image.captureMetadata?.position?.[3]) || 1);
    const uris = groups.get(stackId) ?? [];
    uris.push(image.imageUri);
    groups.set(stackId, uris);
  }
  const stacks = [...groups.entries()]
    .filter(([, uris]) => uris.length > 1)
    .map(([stackId, uris]) => ({ stackId, uris }));
  if (stacks.length) {
    job.panoramaStacks = stacks;
    await updateJob(job);
  }
}

async function processJob(job: StoredSessionUpload, showNotification = false): Promise<string[]> {
  activeJobIds.add(job.id);
  const uploadService = showNotification && Platform.OS === 'android'
    ? NativeModules.OpenDevOptions
    : undefined;
  let serviceStarted = false;
  let completed = false;
  try {
    await restorePanoramaStacks(job);
    if (uploadService?.beginShelfUpload && AppState.currentState === 'active') {
      try {
        await uploadService.beginShelfUpload(
          job.id, job.images.length + getPanoramaStacks(job).length
        );
        serviceStarted = true;
      } catch (error) {
        console.warn('[IR SDK][Session] Could not start upload notification', error);
      }
    }
    job.attempts += 1;
    job.lastError = undefined;
    await updateJob(job);

    if (!job.uploadConfirmed && !job.panoramaObjectKey) {
      let batch = job.batch;
      if (!batch || (Date.now() - batch.createdAt >= PRESIGNED_URL_MAX_AGE_MS &&
          batch.uploads.some(target => !job.uploadedObjectKeys?.includes(target.object_key)))) {
        batch = await createBatch(job);
      }

      let locationPromise: ReturnType<typeof getCurrentCoordinates> | undefined;
      if (job.options.latitude == null || job.options.longitude == null) {
        let metadataValues: Record<string, unknown> = {};
        try {
          const parsedMetadata = JSON.parse(job.options.metadata) as unknown;
          if (
            parsedMetadata &&
            typeof parsedMetadata === 'object' &&
            !Array.isArray(parsedMetadata)
          ) {
            metadataValues = parsedMetadata as Record<string, unknown>;
          }
        } catch {
          // Metadata is optional; continue with device coordinates.
        }
        const hasLatitude =
          job.options.latitude != null ||
          metadataValues.latitude != null ||
          metadataValues.Latitude != null;
        const hasLongitude =
          job.options.longitude != null ||
          metadataValues.longitude != null ||
          metadataValues.Longitude != null;
        if (!hasLatitude || !hasLongitude) {
          locationPromise = getCurrentCoordinates();
        }
      }

      const uploadedKeys = new Set(job.uploadedObjectKeys);
      const reportProgress = () => {
        if (!serviceStarted) return;
        const sent = batch.uploads.filter(target => uploadedKeys.has(target.object_key)).length;
        uploadService.updateShelfUpload(job.id, sent, batch.uploads.length);
      };
      reportProgress();
      const checkpointUpload = async (key: string) => {
        uploadedKeys.add(key);
        job.uploadedObjectKeys = [...uploadedKeys];
        await updateJob(job);
        reportProgress();
      };
      const captureTargets = batch.uploads.slice(0, job.images.length);
      const uploadErrors: unknown[] = [];
      await mapWithConcurrency(
        captureTargets,
        IMAGE_IO_CONCURRENCY,
        async (target, index) => {
          if (uploadedKeys.has(target.object_key)) return;
          try {
            const image = job.images[index];
            if (!image) throw new Error(`Local image ${index + 1} is missing.`);

            await ensureUploadExif(image.imageUri, image);
            const imageResponse = await sdkFetch(image.imageUri);
            if (!imageResponse.ok) {
              throw new Error(`Unable to read local image ${index + 1}.`);
            }
            const uploadResponse = await sdkFetch(target.upload_url, {
              method: 'PUT',
              headers: { 'Content-Type': 'image/jpeg' },
              body: await imageResponse.blob(),
            });
            if (!uploadResponse.ok) {
              throw new Error(
                `Uploading image ${index + 1} failed with HTTP ${uploadResponse.status}.`
              );
            }
            await checkpointUpload(target.object_key);
          } catch (error) {
            console.error('[IR SDK][Session Upload] Image upload failed', {
              batchId: batch.batch_id,
              jobId: job.id,
              imageIndex: index + 1,
              objectKey: target.object_key,
              attempt: job.attempts,
              error: error instanceof Error ? error.message : String(error),
            });
            uploadErrors.push(error);
          }
        }
      );

      if (uploadErrors.length) throw uploadErrors[0];

      if (locationPromise) {
        const location = await locationPromise;
        if (location) {
          job.options.latitude ??= location.latitude;
          job.options.longitude ??= location.longitude;
          await updateJob(job);
        }
      }

      const panoramaStacks = getPanoramaStacks(job);
      const panoramaTargets = batch.uploads.slice(job.images.length, job.images.length + panoramaStacks.length);
      for (let index = 0; index < panoramaStacks.length; index += 1) {
        const stack = panoramaStacks[index]!;
        const target = panoramaTargets[index];
        if (!target || uploadedKeys.has(target.object_key)) continue;
        try {
          await uploadPanorama(
            stack.uris,
            target,
            job.images.find(image => Number(image.captureMetadata?.position?.[3]) === stack.stackId)?.orientation ??
              job.options.capture_orientation
          );
          await checkpointUpload(target.object_key);
          console.info('[IR SDK][Panorama] Stack stitched and uploaded', {
            batchId: batch.batch_id,
            stackId: stack.stackId,
            imageCount: stack.uris.length,
            objectKey: target.object_key,
          });
        } catch (error) {
          const errorMessage = error instanceof Error ? error.message : String(error);
          console.error('[IR SDK][Panorama] Stack stitching/upload failed', {
            batchId: batch.batch_id,
            stackId: stack.stackId,
            imageCount: stack.uris.length,
            error: errorMessage,
          });
          // Source photos are already uploaded independently. A stitch overlap
          // rejection should not keep the whole session queued forever; confirm
          // the source images and omit only this panorama from registration.
          if (/Photo \d+ has insufficient overlap/i.test(errorMessage)) {
            job.options.camera_log = appendStitchDiagnostics(job.options.camera_log, {
              time: new Date().toISOString(),
              stackId: stack.stackId,
              imageCount: stack.uris.length,
              event: 'panorama-stitch-skipped-insufficient-overlap',
              error: errorMessage,
            });
            await updateJob(job);
            console.warn('[IR SDK][Panorama] Skipping panorama after overlap rejection; confirming source photos', {
              batchId: batch.batch_id,
              stackId: stack.stackId,
            });
            continue;
          }
          throw error;
        }
      }

      let cameraLogUrl: string | undefined;
      if (job.options.camera_log && batch.log_upload) {
        try {
          const logResponse = await sdkFetch(batch.log_upload.upload_url, {
            method: 'PUT',
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
            body: job.options.camera_log,
          });
          if (!logResponse.ok) {
            throw new Error(`Uploading camera log failed with HTTP ${logResponse.status}.`);
          }
          cameraLogUrl = batch.log_upload.log_url;
          console.info('[IR SDK][Session Upload] Camera log uploaded', {
            objectKey: batch.log_upload.object_key,
          });
        } catch (error) {
          // Camera diagnostics are optional. A log upload failure must not keep
          // successfully uploaded IR images from reaching the confirm request.
          console.warn('[IR SDK][Session Upload] Camera log upload failed; continuing with image confirmation', {
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }

      const authSession = await getSDKAuthSession();
      const accessToken = await getSDKAccessToken();
      if (!authSession) throw new Error('IR SDK is not initialized.');
      const confirmUrl = `${authSession.apiBaseUrl}/uploads/confirm`;
      let metadataValues: Record<string, unknown> = {};
      try {
        const parsedMetadata = JSON.parse(job.options.metadata) as unknown;
        if (
          parsedMetadata &&
          typeof parsedMetadata === 'object' &&
          !Array.isArray(parsedMetadata)
        ) {
          metadataValues = parsedMetadata as Record<string, unknown>;
        }
      } catch {
        // Metadata is optional for per-image fields; continue with empty values.
      }
      const coordinateString = (value: unknown): string | undefined => {
        if (typeof value !== 'string' && typeof value !== 'number') {
          return undefined;
        }
        const normalized = String(value).trim();
        if (!normalized || !Number.isFinite(Number(normalized))) return undefined;
        return normalized;
      };
      const latitude = coordinateString(
        job.options.latitude ?? metadataValues.latitude ?? metadataValues.Latitude
      );
      const longitude = coordinateString(
        job.options.longitude ??
          metadataValues.longitude ??
          metadataValues.Longitude
      );
      const userName = [job.options.user_name, metadataValues.user_name, metadataValues.username]
        .find((value): value is string => typeof value === 'string' && value.trim().length > 0)
        ?.trim();
      const confirmBody = {
        batch_id: batch.batch_id,
        facing_count: job.options.facing_count || '[]',
        metadata: job.options.metadata,
        app_version: job.options.app_version,
        image_count: String(job.images.length),
        user_id: authSession?.appUserId || job.options.user_id,
        ...(userName ? { user_name: userName } : {}),
        store_id: job.options.store_id,
        project_id: authSession?.projectId || job.options.project_id,
        app_id: job.options.app_id,
        category_id: job.options.category_id,
        category_name: job.options.category_name,
        sub_category: job.options.sub_category,
        shelf_type: job.options.shelf_type,
        ...(cameraLogUrl ? { log: cameraLogUrl } : {}),
        images_list: captureTargets.map(({ object_key }, index) => {
          const image = job.images[index];
          const direction = image?.captureMetadata?.direction;
          const overlapValues = image?.captureMetadata?.overlapValues ?? {
            left: direction === 'right' ? 1 : 0,
            right: direction === 'left' ? 1 : 0,
            top: direction === 'down' ? 1 : 0,
            bottom: 0,
          };
          const directionCode =
            direction === 'right'
              ? 1
              : direction === 'down'
                ? 2
                : direction === 'left'
                  ? 3
                  : 0;
          const rawPosition =
            image?.captureMetadata?.position ??
            (index === 0
              ? [0, 0, 0, 1]
              : [index, 0, directionCode, 1]);
          // Older resumed capture progress may still contain [column, row, direction].
          const position = rawPosition.length >= 4 ? rawPosition : [...rawPosition, 1];
          return {
            object_key,
            ...(latitude !== undefined ? { latitude } : {}),
            ...(longitude !== undefined ? { longitude } : {}),
            zoom_level: String(image?.captureMetadata?.zoomLevel ?? 1),
            app_timestamp: image?.captureMetadata?.appTimestamp ?? job.createdAt,
            crop_coordinates: JSON.stringify(
              image?.crop ?? { x: 0, y: 0, width: 1, height: 1 }
            ),
            // The DB procedure stores this flag as SMALLINT (0/1), not boolean.
            last_image_flag: index === job.images.length - 1 ? '1' : '0',
            overlap_values: JSON.stringify(overlapValues),
            dimension: image?.captureMetadata
              ? `${image.captureMetadata.width}x${image.captureMetadata.height}`
              : '',
            seq_no: String((job.sequenceOffset ?? 0) + index + 1),
            orientation:
              image?.orientation ?? job.options.capture_orientation ?? '',
            position: JSON.stringify(position),
          };
        }),
      };
      console.info('[IR SDK][Session Upload] Confirm API request', {
        url: confirmUrl,
        method: 'POST',
        authorization: accessToken
          ? `Bearer ${maskAccessToken(accessToken)}`
          : 'missing',
        accessTokenPresent: Boolean(accessToken),
        body: confirmBody,
      });
      if (__DEV__) {
        console.info('[IR SDK][Session Upload] Confirm API debug token', {
          authorization: accessToken ? `Bearer ${accessToken}` : 'missing',
        });
      }
      let confirmResponse: Response;
      try {
        confirmResponse = await sdkFetch(confirmUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${accessToken}`,
          },
          body: JSON.stringify(confirmBody),
        });
      } catch (error) {
        console.error('[IR SDK][Session Upload] Confirm API network error', {
          url: confirmUrl,
          error: error instanceof Error ? error.message : String(error),
        });
        throw error;
      }
      const confirmResponseBody = await confirmResponse.text();
      console.info('[IR SDK][Session Upload] Confirm API response', {
        url: confirmUrl,
        httpStatus: confirmResponse.status,
        ok: confirmResponse.ok,
        body: confirmResponseBody,
      });
      if (!confirmResponse.ok) {
        throw new Error(
          `Confirming upload failed with HTTP ${confirmResponse.status}${confirmResponseBody ? `: ${confirmResponseBody}` : '.'}`
        );
      }

      job.uploadConfirmed = true;
      if (panoramaTargets.length) {
        job.panoramaObjectKeys = panoramaTargets
          .filter(target => uploadedKeys.has(target.object_key))
          .map(target => target.object_key);
        job.panoramaObjectKey = job.panoramaObjectKeys[0];
      }
      await updateJob(job);
    }
    const batchId = job.batch!.batch_id;
    const panoramaObjectKeys = job.panoramaObjectKeys ?? (job.panoramaObjectKey ? [job.panoramaObjectKey] : []);
    const registeredPanoramaKeys = new Set(job.registeredPanoramaObjectKeys ?? []);
    for (const objectKey of panoramaObjectKeys) {
      if (registeredPanoramaKeys.has(objectKey)) continue;
      await registerPanorama(batchId, objectKey);
      registeredPanoramaKeys.add(objectKey);
      job.registeredPanoramaObjectKeys = [...registeredPanoramaKeys];
      await updateJob(job);
    }

    // The host application renders and persists these images after the SDK
    // closes, so return durable local device URIs instead of server URLs.
    const urls = job.images.map(({ imageUri }) => imageUri);
    try {
      await saveUploadedJobHistory(job, batchId);
    } catch {
      // Upload success must not be retried just because local UI history could
      // not be written.
    }
    await removeJob(job.id);
    completed = true;
    return sessionResult(urls, batchId);
  } finally {
    activeJobIds.delete(job.id);
    if (serviceStarted) uploadService.finishShelfUpload(job.id, completed);
  }
}

async function recordFailure(job: StoredSessionUpload, error: unknown) {
  job.lastError = error instanceof Error ? error.message : String(error);
  console.error('[IR SDK][Session Upload] Upload failed; queued for retry', {
    jobId: job.id,
    batchId: job.batch?.batch_id || job.options.batch_id,
    attempt: job.attempts,
    imageCount: job.images.length,
    uploadedImageCount: job.uploadedObjectKeys?.length ?? 0,
    error: job.lastError,
  });
  if (/^Uploading (?:image \d+|panorama) failed with HTTP 403/.test(job.lastError)) {
    job.batch = undefined;
  }
  await updateJob(job);
}

/**
 * Persists and queues a session before returning its local images to the host.
 * Sessions with an assigned batch ID register and upload in the background.
 */
export async function uploadSessionImages(
  images: AuditResult[],
  options: SessionUploadOptions,
  captureProgress?: CaptureProgress
): Promise<SessionImageUrls> {
  if (images.length === 0) return [];

  if (Platform.OS === 'android' && Number(Platform.Version) >= 33 &&
      NativeModules.OpenDevOptions?.beginShelfUpload && AppState.currentState === 'active') {
    const permission = PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS;
    try {
      if (!(await PermissionsAndroid.check(permission))) {
        await PermissionsAndroid.request(permission);
      }
    } catch (error) {
      console.warn('[IR SDK][Session] Could not request notification permission', error);
    }
  }

  const persistentImages = await mapWithConcurrency(
    images,
    IMAGE_IO_CONCURRENCY,
    async (image) => ({
      ...image,
      imageUri: await durableFiles.persist(image.imageUri),
    })
  );

  const durableUris = new Map(
    images.map(({ imageUri }, index) => [imageUri, persistentImages[index]!.imageUri])
  );
  const durableUri = (uri: string) => durableUris.get(uri) ?? uri;
  const panoramaStacks = Platform.OS === 'android' && options.shelf_type === 'shelf'
    ? [...(captureProgress?.images ?? persistentImages).reduce((groups, image) => {
        const stackId = Math.max(1, Number(image.captureMetadata?.position?.[3]) || 1);
        const uris = groups.get(stackId) ?? [];
        uris.push(durableUri(image.imageUri));
        groups.set(stackId, uris);
        return groups;
      }, new Map<number, string[]>()).entries()]
        .filter(([, uris]) => uris.length > 1)
        .map(([stackId, uris]) => ({ stackId, uris }))
    : undefined;

  const job: StoredSessionUpload = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    images: persistentImages,
    panoramaStacks,
    imageCount: persistentImages.length,
    sequenceOffset: captureProgress
      ? captureProgress.images.length - persistentImages.length
      : undefined,
    options,
    attempts: 0,
    createdAt: new Date().toISOString(),
  };
  await changeQueue(jobs => [...jobs, job]);

  let batch: UploadBatch | undefined;
  if (!job.options.batch_id) {
    try {
      batch = await createBatch(job);
    } catch (error) {
      await recordFailure(job, error);
    }
  }

  const batchId = job.options.batch_id || batch?.batch_id;
  if (batchId && captureProgress) {
    try {
      await AsyncStorage.setItem(captureProgressKey(batchId), JSON.stringify({
        ...captureProgress,
        images: captureProgress.images.map(image => ({
          ...image,
          imageUri: durableUri(image.imageUri),
        })),
        currentStackImageUris: captureProgress.currentStackImageUris.map(durableUri),
        previousStackImageUris: captureProgress.previousStackImageUris.map(durableUri),
      }));
    } catch (error) {
      console.warn('[IR SDK][Session] Could not save recapture progress', error);
    }
  }

  void processJob(job, true).catch(async (error) => {
    console.warn('[IR SDK][Session] Upload queued for retry', {
      batchId: job.options.batch_id || job.batch?.batch_id,
      error: error instanceof Error ? error.message : String(error),
    });
    try {
      await recordFailure(job, error);
    } catch {
      // The durable queue was already written before upload started. A later
      // foreground retry can recover even if updating lastError fails.
    }
  });
  return sessionResult(
    persistentImages.map(({ imageUri }) => imageUri),
    batchId
  );
}

/** Retries every persisted job. Safe to call repeatedly or on app foreground. */
export async function retryPendingSessionUploads(): Promise<void> {
  if (processingQueue) return processingQueue;
  processingQueue = (async () => {
    for (const job of await readQueue()) {
      if (activeJobIds.has(job.id)) continue;
      try {
        await processJob(job);
      } catch (error) {
        await recordFailure(job, error);
      }
    }
  })().finally(() => {
    processingQueue = undefined;
  });
  return processingQueue;
}

export async function getPendingSessionUploads(): Promise<
  PendingSessionUpload[]
> {
  return (await readQueue()).map(
    ({ id, imageCount, attempts, createdAt, lastError }) => ({
      id,
      imageCount,
      attempts,
      createdAt,
      lastError,
    })
  );
}

export async function getSessionUploadImageStatuses(): Promise<
  SessionUploadImageStatus[]
> {
  const [jobs, history, competitorJobs, competitorHistory] = await Promise.all([
    readQueue(),
    readUploadHistory(),
    readCompetitorQueue(),
    readCompetitorHistory(),
  ]);
  const pending = jobs.flatMap((job) =>
    {
      const uploadedKeys = new Set(job.uploadedObjectKeys ?? []);
      return job.images.map(({ imageUri }, index) => {
        const objectKey = job.batch?.uploads[index]?.object_key;
        const uploaded = Boolean(objectKey && uploadedKeys.has(objectKey));
        return {
          id: `${job.id}-${index}`,
          jobId: job.id,
          imageUri,
          status: uploaded
            ? ('uploaded' as const)
            : job.lastError
              ? ('failed' as const)
              : ('pending' as const),
          batchId: job.batch?.batch_id || job.options.batch_id,
          createdAt: job.createdAt,
          ...(!uploaded && job.lastError ? { lastError: job.lastError } : {}),
          source: 'session' as const,
        };
      });
    }
  );
  const competitorPending = competitorJobs.flatMap((job) =>
    job.images.map(({ imageUri }, index) => ({
      id: `competitor-${job.id}-${index}`,
      jobId: job.id,
      imageUri,
      // Competitor jobs remain retryable while queued, including when the last
      // attempt failed because the device was offline.
      status: 'pending' as const,
      createdAt: job.createdAt,
      lastError: job.lastError,
      source: 'competitor' as const,
      gtin: job.gtin,
    }))
  );
  const pendingIds = new Set(
    [...pending, ...competitorPending].map(({ id }) => id)
  );
  return [
    ...pending,
    ...competitorPending,
    ...history.filter(({ id }) => !pendingIds.has(id)),
    ...competitorHistory.filter(({ id }) => !pendingIds.has(id)),
  ].sort(
    (a, b) => b.createdAt.localeCompare(a.createdAt)
  );
}

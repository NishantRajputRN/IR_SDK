import AsyncStorage from '@react-native-async-storage/async-storage';
import type { AuditResult } from '../context/AuditContext';
import type { CaptureOrientation } from '../types/audit';
import { durableFiles } from '../native/DurableFiles';
import { getSDKAccessToken, getSDKAuthSession } from './auth';

const SESSION_QUEUE_KEY = '@ir-sdk/session-upload-queue-v1';
const SESSION_UPLOAD_HISTORY_KEY = '@ir-sdk/session-upload-history-v1';
const SESSION_ORIENTATION_KEY = '@ir-sdk/session-orientations-v1';
const SESSION_BATCH_MAP_KEY = '@ir-sdk/session-batch-map-v1';
const COMPETITOR_QUEUE_KEY = '@ir-sdk/competitor-upload-queue-v1';
const COMPETITOR_HISTORY_KEY = '@ir-sdk/competitor-upload-history-v1';
const PRESIGNED_URL_MAX_AGE_MS = 23 * 60 * 60 * 1000;

type UploadTarget = {
  image_id: string;
  object_key: string;
  upload_url: string;
};

type UploadBatch = {
  batch_id: string;
  createdAt: number;
  uploads: UploadTarget[];
};

type StartUploadResponse = {
  status: string;
  batch_id: string;
  image_count: number;
  uploads: UploadTarget[];
};

export type SessionUploadOptions = {
  metadata: string;
  app_version: string;
  user_id: string;
  store_id: string;
  project_id: string;
  app_id: string;
  category_id: string;
  category_name: string;
  sub_category?: string;
  shelf_type: string;
  /** JSON string containing the host SKU facing values for this capture session. */
  facing_count?: string;
  /** Return durable local image URIs without starting the session upload API. */
  skip_session_upload?: boolean;
  /** Enables multi-image panorama guidance/stitching for the host application. Defaults to true. */
  enable_panorama_stitching?: boolean;
  /** Shows the previous image edge over the live camera for guided overlap. */
  show_overlap_guide?: boolean;
  /** Percentage of the preview reserved for the previous-image guide. */
  overlap_guide_percent?: number;
  /** Existing server batch to append images to when resuming capture. */
  batch_id?: string;
  /** Orientation restored from the original capture session. */
  capture_orientation?: CaptureOrientation;
  /** Scan a GTIN before capture and submit images to the competitor endpoint. */
  competitor_mode?: boolean;
  /** Optional override for the competitor result endpoint. */
  competitor_upload_url?: string;
};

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
};

type StoredSessionUpload = PendingSessionUpload & {
  images: AuditResult[];
  options: SessionUploadOptions;
  batch?: UploadBatch;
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

async function updateJob(updated: StoredSessionUpload) {
  const jobs = await readQueue();
  await saveQueue(jobs.map((job) => (job.id === updated.id ? updated : job)));
}

async function removeJob(id: string) {
  const jobs = await readQueue();
  await saveQueue(jobs.filter((job) => job.id !== id));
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
  batchId?: string;
  batch_id?: string;
  gtin?: string;
  sessionId?: string;
  session_id?: string;
  imageNames?: string[];
  queued?: boolean;
  uploadStatus?: 'pending' | 'uploaded';
};

const sessionResult = (urls: string[], batchId?: string): SessionImageUrls => {
  const result = urls as SessionImageUrls;
  if (batchId) {
    result.batchId = batchId;
    result.batch_id = batchId;
  }
  return result;
};

type CompetitorUploadResponse = {
  success: boolean;
  session_id: string;
  image: string;
  gtin: string;
};

type StoredCompetitorUpload = {
  id: string;
  images: AuditResult[];
  options: SessionUploadOptions;
  gtin: string;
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

async function saveCompetitorHistory(
  job: StoredCompetitorUpload,
  batchId: string
) {
  const current = await readCompetitorHistory();
  const completed = job.images.map(({ imageUri }, index) => ({
    id: `competitor-${job.id}-${index}`,
    jobId: job.id,
    imageUri,
    status: 'uploaded' as const,
    batchId,
    createdAt: job.createdAt,
    source: 'competitor' as const,
    gtin: job.gtin,
  }));
  const completedIds = new Set(completed.map(({ id }) => id));
  await AsyncStorage.setItem(
    COMPETITOR_HISTORY_KEY,
    JSON.stringify(
      [...completed, ...current.filter(({ id }) => !completedIds.has(id))]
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

async function processCompetitorJob(
  job: StoredCompetitorUpload
): Promise<SessionImageUrls> {
  activeCompetitorJobIds.add(job.id);
  try {
    job.attempts += 1;
    job.lastError = undefined;
    await updateCompetitorJob(job);
    const authSession = await getSDKAuthSession();
    if (!authSession) throw new Error('IR SDK is not initialized.');
    const accessToken = await getSDKAccessToken();
    const startUrl = `${authSession.apiBaseUrl}/uploads/StartUpload`;
    const batchId = String(job.options.batch_id || '').trim();
    if (!batchId) {
      throw new Error('Competitor upload batch ID is missing.');
    }
    // StartIRSession creates this UUID before the barcode/camera flow starts.
    // The live StartUpload contract requires it even for a new competitor job.
    const startBody = {
      batch_id: batchId,
      image_count: job.images.length,
    };
    console.info('[IR SDK][Competitor] Presign request', {
      url: startUrl,
      gtin: job.gtin,
      attempt: job.attempts,
      body: startBody,
      authorization: accessToken
        ? __DEV__
          ? `Bearer ${accessToken}`
          : 'Bearer [redacted]'
        : 'Missing',
      accessTokenLength: accessToken.length,
    });
    const startResponse = await fetch(startUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify(startBody),
    });
    const batch = await parseJsonResponse<StartUploadResponse>(
      startResponse,
      'Starting competitor upload'
    );
    if (
      !batch.batch_id ||
      batch.batch_id !== batchId ||
      batch.uploads?.length !== job.images.length
    ) {
      throw new Error('StartUpload returned an invalid competitor upload batch.');
    }

    await Promise.all(
      batch.uploads.map(async (target, index) => {
        const image = job.images[index];
        if (!image) throw new Error(`Local image ${index + 1} is missing.`);
        const localResponse = await fetch(image.imageUri);
        if (!localResponse.ok) throw new Error(`Unable to read image ${index + 1}.`);
        const uploadResponse = await fetch(target.upload_url, {
          method: 'PUT',
          headers: { 'Content-Type': 'image/jpeg' },
          body: await localResponse.blob(),
        });
        if (!uploadResponse.ok) {
          throw new Error(`Uploading image ${index + 1} failed with HTTP ${uploadResponse.status}.`);
        }
      })
    );

    const imageNames = batch.uploads.map(({ object_key }) =>
      String(object_key).split('/').pop() || String(object_key)
    );
    const competitorUrl =
      job.options.competitor_upload_url ||
      'https://shelfassure.parinaam.in/competitor/uploadCompetitorImage';
    const competitorBody = {
      session_id: batch.batch_id,
      gtin: job.gtin,
      image: `[${imageNames.join(',')}]`,
    };
    console.info('[IR SDK][Competitor] API request', {
      url: competitorUrl,
      method: 'POST',
      body: competitorBody,
    });
    let competitorResponse: Response;
    try {
      competitorResponse = await fetch(competitorUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(competitorBody),
      });
    } catch (error) {
      console.error('[IR SDK][Competitor] API network error', {
        url: competitorUrl,
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
    const competitorResponseBody = await competitorResponse.text();
    console.info('[IR SDK][Competitor] API HTTP response', {
      url: competitorUrl,
      httpStatus: competitorResponse.status,
      ok: competitorResponse.ok,
      body: competitorResponseBody,
    });
    if (!competitorResponse.ok) {
      throw new Error(
        `Registering competitor images failed with HTTP ${competitorResponse.status}${
          competitorResponseBody ? `: ${competitorResponseBody}` : '.'
        }`
      );
    }
    let competitorResult: CompetitorUploadResponse;
    try {
      competitorResult = JSON.parse(
        competitorResponseBody
      ) as CompetitorUploadResponse;
    } catch {
      throw new Error(
        `Competitor image API returned a non-JSON response: ${competitorResponseBody
          .trim()
          .slice(0, 160)}`
      );
    }
    if (!competitorResult.success || !competitorResult.session_id) {
      throw new Error('Competitor image API returned an invalid response.');
    }
    console.info('[IR SDK][Competitor] API response', competitorResult);
    await saveCompetitorHistory(job, batch.batch_id);
    await removeCompetitorJob(job.id);

    const result = sessionResult(
      job.images.map(({ imageUri }) => imageUri),
      batch.batch_id
    );
    result.gtin = competitorResult.gtin || job.gtin;
    result.sessionId = competitorResult.session_id;
    result.session_id = competitorResult.session_id;
    result.imageNames = imageNames;
    result.queued = false;
    result.uploadStatus = 'uploaded';
    return result;
  } finally {
    activeCompetitorJobIds.delete(job.id);
  }
}

/** Upload competitor photos through presigned URLs, then register their GTIN. */
export async function uploadCompetitorImages(
  images: AuditResult[],
  options: SessionUploadOptions,
  gtin: string
): Promise<SessionImageUrls> {
  if (images.length === 0) return [];
  const normalizedGtin = String(gtin || '').trim();
  if (!normalizedGtin) throw new Error('Scan a valid product barcode first.');

  const persistentImages = await Promise.all(
    images.map(async (image) => ({
      ...image,
      imageUri: await durableFiles.persist(image.imageUri),
    }))
  );
  const job: StoredCompetitorUpload = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    images: persistentImages,
    options,
    gtin: normalizedGtin,
    attempts: 0,
    createdAt: new Date().toISOString(),
  };
  await updateCompetitorJob(job);
  try {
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
  const response = await fetch(
    `${authSession.apiBaseUrl}/uploads/StartUpload`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        image_count: job.images.length,
        ...(job.options.batch_id ? { batch_id: job.options.batch_id } : {}),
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
    result.uploads.length !== job.images.length
  ) {
    throw new Error('StartUpload returned an invalid upload batch.');
  }
  const batch = {
    batch_id: result.batch_id,
    uploads: result.uploads,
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

async function processJob(job: StoredSessionUpload): Promise<string[]> {
  activeJobIds.add(job.id);
  try {
    job.attempts += 1;
    job.lastError = undefined;
    await updateJob(job);

    let batch = job.batch;
    if (!batch || Date.now() - batch.createdAt >= PRESIGNED_URL_MAX_AGE_MS) {
      batch = await createBatch(job);
    }

    await Promise.all(
      batch.uploads.map(async (target, index) => {
        const image = job.images[index];
        if (!image) throw new Error(`Local image ${index + 1} is missing.`);

        const imageResponse = await fetch(image.imageUri);
        if (!imageResponse.ok) {
          throw new Error(`Unable to read local image ${index + 1}.`);
        }
        const uploadResponse = await fetch(target.upload_url, {
          method: 'PUT',
          headers: { 'Content-Type': 'image/jpeg' },
          body: await imageResponse.blob(),
        });
        if (!uploadResponse.ok) {
          throw new Error(
            `Uploading image ${index + 1} failed with HTTP ${uploadResponse.status}.`
          );
        }
      })
    );

    const authSession = await getSDKAuthSession();
    const accessToken = await getSDKAccessToken();
    if (!authSession) throw new Error('IR SDK is not initialized.');
    const confirmUrl = `${authSession.apiBaseUrl}/uploads/confirm`;
    const confirmBody = {
      batch_id: batch.batch_id,
      facing_count: job.options.facing_count || '[]',
      metadata: job.options.metadata,
      app_version: job.options.app_version,
      image_count: String(job.images.length),
      user_id: authSession?.appUserId || job.options.user_id,
      store_id: job.options.store_id,
      project_id: authSession?.projectId || job.options.project_id,
      app_id: job.options.app_id,
      category_id: job.options.category_id,
      category_name: job.options.category_name,
      sub_category: job.options.sub_category,
      shelf_type: job.options.shelf_type,
      images_list: batch.uploads.map(({ object_key }) => ({ object_key })),
    };
    console.info('[IR SDK][Session Upload] Confirm API request', {
      url: confirmUrl,
      method: 'POST',
      body: confirmBody,
    });
    let confirmResponse: Response;
    try {
      confirmResponse = await fetch(confirmUrl, {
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

    // The host application renders and persists these images after the SDK
    // closes, so return durable local device URIs instead of server URLs.
    const urls = job.images.map(({ imageUri }) => imageUri);
    try {
      await saveUploadedJobHistory(job, batch.batch_id);
    } catch {
      // Upload success must not be retried just because local UI history could
      // not be written.
    }
    await removeJob(job.id);
    return sessionResult(urls, batch.batch_id);
  } finally {
    activeJobIds.delete(job.id);
  }
}

async function recordFailure(job: StoredSessionUpload, error: unknown) {
  job.lastError = error instanceof Error ? error.message : String(error);
  if (/HTTP 403/.test(job.lastError)) job.batch = undefined;
  await updateJob(job);
}

/**
 * Persists and queues a session, obtains the real server batch ID, then
 * returns. Image PUTs and confirmation are intentionally detached so the
 * camera modal closes before the potentially long upload work completes.
 */
export async function uploadSessionImages(
  images: AuditResult[],
  options: SessionUploadOptions
): Promise<SessionImageUrls> {
  if (images.length === 0) return [];

  const persistentImages = await Promise.all(
    images.map(async (image) => ({
      ...image,
      imageUri: await durableFiles.persist(image.imageUri),
    }))
  );

  const job: StoredSessionUpload = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    images: persistentImages,
    imageCount: persistentImages.length,
    options,
    attempts: 0,
    createdAt: new Date().toISOString(),
  };
  await saveQueue([...(await readQueue()), job]);

  let batch: UploadBatch | undefined;
  try {
    // The SDK creates batch_id before capture. StartUpload only registers that
    // ID and returns upload targets for it.
    batch = await createBatch(job);
  } catch (error) {
    await recordFailure(job, error);
  }

  void processJob(job).catch(async (error) => {
    try {
      await recordFailure(job, error);
    } catch {
      // The durable queue was already written before upload started. A later
      // foreground retry can recover even if updating lastError fails.
    }
  });
  return sessionResult(
    persistentImages.map(({ imageUri }) => imageUri),
    job.options.batch_id || batch?.batch_id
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
    job.images.map(({ imageUri }, index) => ({
      id: `${job.id}-${index}`,
      jobId: job.id,
      imageUri,
      status: job.lastError ? ('failed' as const) : ('pending' as const),
      batchId: job.batch?.batch_id || job.options.batch_id,
      createdAt: job.createdAt,
      lastError: job.lastError,
      source: 'session' as const,
    }))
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

import AsyncStorage from '@react-native-async-storage/async-storage';
import type { AuditResult } from '../context/AuditContext';
import { durableFiles } from '../native/DurableFiles';

const DEFAULT_START_UPLOAD_URL =
  'https://shelfassure.parinaam.in/api/uploads/StartUpload';
const DEFAULT_CONFIRM_UPLOAD_URL =
  'https://shelfassure.parinaam.in/api/uploads/confirm';
const DEFAULT_FILE_URL_BASE =
  'https://shelfassure.parinaam.in/api/uploads/files/cpmindia';
const SESSION_QUEUE_KEY = '@ir-sdk/session-upload-queue-v1';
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
  shelf_type: string;
};

export type PendingSessionUpload = {
  id: string;
  imageCount: number;
  attempts: number;
  createdAt: string;
  lastError?: string;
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

async function updateJob(updated: StoredSessionUpload) {
  const jobs = await readQueue();
  await saveQueue(jobs.map((job) => (job.id === updated.id ? updated : job)));
}

async function removeJob(id: string) {
  const jobs = await readQueue();
  await saveQueue(jobs.filter((job) => job.id !== id));
}

async function parseJsonResponse<T>(response: Response, operation: string) {
  if (!response.ok) {
    const responseBody = await response.text();
    throw new Error(
      `${operation} failed with HTTP ${response.status}${responseBody ? `: ${responseBody}` : '.'}`
    );
  }
  return (await response.json()) as T;
}

const publicUrls = (batch: UploadBatch) =>
  batch.uploads.map(
    ({ object_key }) =>
      `${DEFAULT_FILE_URL_BASE}/${object_key
        .split('/')
        .map(encodeURIComponent)
        .join('/')}`
  );

async function createBatch(job: StoredSessionUpload): Promise<UploadBatch> {
  const response = await fetch(DEFAULT_START_UPLOAD_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ image_count: job.images.length }),
  });
  const result = await parseJsonResponse<StartUploadResponse>(
    response,
    'Starting upload'
  );
  if (
    result.status !== 'ok' ||
    !result.batch_id ||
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

    const confirmResponse = await fetch(DEFAULT_CONFIRM_UPLOAD_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        batch_id: batch.batch_id,
        metadata: job.options.metadata,
        app_version: job.options.app_version,
        image_count: String(job.images.length),
        user_id: job.options.user_id,
        store_id: job.options.store_id,
        project_id: job.options.project_id,
        app_id: job.options.app_id,
        category_id: job.options.category_id,
        category_name: job.options.category_name,
        shelf_type: job.options.shelf_type,
        images_list: batch.uploads.map(({ object_key }) => ({ object_key })),
      }),
    });
    if (!confirmResponse.ok) {
      const responseBody = await confirmResponse.text();
      throw new Error(
        `Confirming upload failed with HTTP ${confirmResponse.status}${responseBody ? `: ${responseBody}` : '.'}`
      );
    }

    const urls = publicUrls(batch);
    await removeJob(job.id);
    await Promise.all(
      job.images.map(({ imageUri }) =>
        durableFiles.delete(imageUri).catch(() => false)
      )
    );
    return urls;
  } finally {
    activeJobIds.delete(job.id);
  }
}

async function recordFailure(job: StoredSessionUpload, error: unknown) {
  job.lastError = error instanceof Error ? error.message : String(error);
  if (/HTTP 403/.test(job.lastError)) job.batch = undefined;
  await updateJob(job);
}

/** Persists a session before attempting upload, so offline captures are retained. */
export async function uploadSessionImages(
  images: AuditResult[],
  options: SessionUploadOptions
): Promise<string[]> {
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

  try {
    return await processJob(job);
  } catch (error) {
    await recordFailure(job, error);
    return job.batch
      ? publicUrls(job.batch)
      : persistentImages.map(({ imageUri }) => imageUri);
  }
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

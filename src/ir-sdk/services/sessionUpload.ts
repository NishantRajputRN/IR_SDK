import type { AuditResult } from '../context/AuditContext';

const DEFAULT_START_UPLOAD_URL =
  'https://shelfassure.parinaam.in/api/uploads/StartUpload';
const DEFAULT_CONFIRM_UPLOAD_URL =
  'https://shelfassure.parinaam.in/api/uploads/confirm';
const DEFAULT_FILE_URL_BASE =
  'https://shelfassure.parinaam.in/api/uploads/files/cpmindia';

type UploadTarget = {
  image_id: string;
  object_key: string;
  upload_url: string;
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

async function parseJsonResponse<T>(response: Response, operation: string) {
  if (!response.ok) {
    throw new Error(`${operation} failed with HTTP ${response.status}.`);
  }
  return (await response.json()) as T;
}

/** Uploads all local session images and confirms the completed batch. */
export async function uploadSessionImages(
  images: AuditResult[],
  options: SessionUploadOptions
): Promise<string[]> {
  if (images.length === 0) {
    return [];
  }

  const startResponse = await fetch(DEFAULT_START_UPLOAD_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ image_count: images.length }),
  });
  const batch = await parseJsonResponse<StartUploadResponse>(
    startResponse,
    'Starting upload'
  );

  if (
    batch.status !== 'ok' ||
    !batch.batch_id ||
    batch.uploads.length !== images.length
  ) {
    throw new Error('StartUpload returned an invalid upload batch.');
  }

  await Promise.all(
    batch.uploads.map(async (target, index) => {
      const image = images[index];
      if (!image) {
        throw new Error(`Local image ${index + 1} is missing.`);
      }

      const imageResponse = await fetch(image.imageUri);
      if (!imageResponse.ok) {
        throw new Error(`Unable to read local image ${index + 1}.`);
      }
      const imageBlob = await imageResponse.blob();
      const uploadResponse = await fetch(target.upload_url, {
        method: 'PUT',
        headers: { 'Content-Type': 'image/jpeg' },
        body: imageBlob,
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
      metadata: options.metadata,
      app_version: options.app_version,
      image_count: String(images.length),
      user_id: options.user_id,
      store_id: options.store_id,
      project_id: options.project_id,
      app_id: options.app_id,
      category_id: options.category_id,
      category_name: options.category_name,
      shelf_type: options.shelf_type,
      images_list: batch.uploads.map(({ object_key }) => ({ object_key })),
    }),
  });
  if (!confirmResponse.ok) {
    const responseBody = await confirmResponse.text();
    throw new Error(
      `Confirming upload failed with HTTP ${confirmResponse.status}${responseBody ? `: ${responseBody}` : '.'}`
    );
  }

  return batch.uploads.map(
    ({ object_key }) =>
      `${DEFAULT_FILE_URL_BASE}/${object_key
        .split('/')
        .map(encodeURIComponent)
        .join('/')}`
  );
}

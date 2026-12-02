import { sdkFetch } from './sdkFetch';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { AuditMetadata, CropRect } from '../types/audit';

const QUEUE_KEY = '@shelf-audit/upload-queue';
export type UploadJob = {
  id: string;
  uri: string;
  metadata: AuditMetadata;
  crop?: CropRect;
  attempts: number;
  createdAt: string;
};
const readQueue = async (): Promise<UploadJob[]> =>
  JSON.parse((await AsyncStorage.getItem(QUEUE_KEY)) ?? '[]');
const saveQueue = (jobs: UploadJob[]) =>
  AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(jobs));
export const uploadQueue = {
  enqueue: async (job: Omit<UploadJob, 'id' | 'attempts' | 'createdAt'>) => {
    const queued = {
      ...job,
      id: `${Date.now()}-${Math.random()}`,
      attempts: 0,
      createdAt: new Date().toISOString(),
    };
    const jobs = await readQueue();
    await saveQueue([...jobs, queued]);
    return queued;
  },
  upload: async (
    job: UploadJob,
    endpoint: string,
    onProgress: (progress: number) => void
  ) => {
    const body = new FormData();
    body.append('image', {
      uri: job.uri,
      name: 'shelf.jpg',
      type: 'image/jpeg',
    } as never);
    body.append(
      'metadata',
      JSON.stringify({ ...job.metadata, crop: job.crop })
    );
    onProgress(0.1);
    const response = await sdkFetch(endpoint, { method: 'POST', body });
    onProgress(1);
    if (!response.ok) {
      throw new Error(`Upload failed (${response.status})`);
    }
    const jobs = await readQueue();
    await saveQueue(jobs.filter((item) => item.id !== job.id));
  },
  retryAll: async (endpoint: string) => {
    for (const job of await readQueue()) {
      await uploadQueue.upload(job, endpoint, () => undefined);
    }
  },
};

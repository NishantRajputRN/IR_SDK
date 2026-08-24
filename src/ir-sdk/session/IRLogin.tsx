import { useEffect, useRef, useState } from 'react';
import { AppState, Modal } from 'react-native';
import Orientation from 'react-native-orientation-locker';
import type { AuditResult } from '../context/AuditContext';
import { AuditSDK } from '../components/AuditSDK';
import {
  uploadSessionImages,
  getPendingSessionUploads,
  retryPendingSessionUploads,
  type SessionUploadOptions,
  type SessionImageUrls,
} from '../services/sessionUpload';
import {
  saveStoreData,
  type SaveStoreDataOptions,
  type StoreDataPayload,
} from '../services/storeData';

export type IRSessionOptions = SessionUploadOptions;

type ActiveSession = {
  id: number;
  options: IRSessionOptions;
};

type PendingSession = ActiveSession & {
  resolve: (imageUrls: SessionImageUrls) => void;
};

type Listener = (session?: ActiveSession) => void;

let nextSessionId = 1;
let pendingSession: PendingSession | undefined;
const listeners = new Set<Listener>();

function emitSession() {
  const active = pendingSession
    ? { id: pendingSession.id, options: pendingSession.options }
    : undefined;
  listeners.forEach((listener) => listener(active));
}

function finishSession(imageUrls: SessionImageUrls) {
  const session = pendingSession;
  if (!session) {
    return;
  }
  Orientation.unlockAllOrientations();
  pendingSession = undefined;
  emitSession();
  session.resolve(imageUrls);
}

/** Imperative entry point for opening the image capture flow. */
export const IRLogin = {
  StartIRSession(options: IRSessionOptions): Promise<SessionImageUrls> {
    if (pendingSession) {
      return Promise.reject(new Error('An IR session is already active.'));
    }
    try {
      JSON.parse(options.metadata);
    } catch {
      return Promise.reject(
        new Error('IR session metadata must be a valid JSON string.')
      );
    }

    return new Promise<string[]>((resolve) => {
      pendingSession = {
        id: nextSessionId++,
        options,
        resolve,
      };
      emitSession();
    });
  },
  ResumeIRSession(
    batchId: string,
    options: IRSessionOptions
  ): Promise<SessionImageUrls> {
    const normalizedBatchId = String(batchId || '').trim();
    if (!normalizedBatchId) {
      return Promise.reject(new Error('A batch ID is required to resume an IR session.'));
    }
    return IRLogin.StartIRSession({
      ...options,
      batch_id: normalizedBatchId,
    });
  },
  retryPendingUploads: retryPendingSessionUploads,
  getPendingUploads: getPendingSessionUploads,
  saveStoreData(
    payload: StoreDataPayload,
    options?: SaveStoreDataOptions
  ): Promise<unknown> {
    return saveStoreData(payload, options);
  },
};

/**
 * Mount this once near the application root. It renders nothing until
 * IRLogin.StartIRSession() is called.
 */
export function IRSessionHost() {
  const capturedImages = useRef<AuditResult[]>([]);
  const [session, setSession] = useState<ActiveSession | undefined>(() =>
    pendingSession
      ? { id: pendingSession.id, options: pendingSession.options }
      : undefined
  );

  useEffect(() => {
    const retryUploads = () => {
      retryPendingSessionUploads().catch(() => undefined);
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
  }, [session?.id]);

  const completeImage = (result: AuditResult) => {
    if (
      !capturedImages.current.some(
        (captured) => captured.imageUri === result.imageUri
      )
    ) {
      capturedImages.current.push(result);
    }
  };

  const finish = async () => {
    if (!session) {
      return;
    }
    const uploadedImageUrls = await uploadSessionImages(
      capturedImages.current,
      session.options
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
      onRequestClose={() => finishSession([])}
    >
      {session && (
        <AuditSDK
          key={session.id}
          metadata={{
            storeName: getShopName(),
            shelfType: session.options.shelf_type,
            imageCounter: 1,
          }}
          onComplete={completeImage}
          onFinish={finish}
          onClose={() => finishSession([])}
        />
      )}
    </Modal>
  );
}

import { useEffect, useState } from 'react';
import { Modal } from 'react-native';
import Orientation from 'react-native-orientation-locker';
import type { AuditSDKConfig } from '../context/AuditContext';
import { AuditSDK } from '../components/AuditSDK';

export type IRSessionOptions = Pick<AuditSDKConfig, 'metadata' | 'uploadUrl'>;

type ActiveSession = {
  id: number;
  options: IRSessionOptions;
};

type PendingSession = ActiveSession & {
  resolve: (imageUrls: string[]) => void;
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

function finishSession(imageUrls: string[]) {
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
  StartIRSession(options: IRSessionOptions = {}): Promise<string[]> {
    if (pendingSession) {
      return Promise.reject(new Error('An IR session is already active.'));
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
};

/**
 * Mount this once near the application root. It renders nothing until
 * IRLogin.StartIRSession() is called.
 */
export function IRSessionHost() {
  const [session, setSession] = useState<ActiveSession | undefined>(() =>
    pendingSession
      ? { id: pendingSession.id, options: pendingSession.options }
      : undefined
  );

  useEffect(() => {
    listeners.add(setSession);
    return () => {
      listeners.delete(setSession);
    };
  }, []);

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
          {...session.options}
          onComplete={(result) => finishSession([result.imageUri])}
          onClose={() => finishSession([])}
        />
      )}
    </Modal>
  );
}

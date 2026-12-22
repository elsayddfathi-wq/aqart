import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { doc, enableNetwork, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
// Use native WebChannel transport targeting the provisioned named Firestore database.
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export { app, firebaseConfig };

export type FirestoreConnectionStatus = 'checking' | 'connected' | 'offline' | 'error';

export interface FirestoreConnectionState {
  status: FirestoreConnectionStatus;
  errorMessage: string;
  lastCheckedAt: string | null;
  latencyMs: number | null;
}

type ConnectionListener = (state: FirestoreConnectionState) => void;

const listeners = new Set<ConnectionListener>();

let connectionState: FirestoreConnectionState = {
  status: 'checking',
  errorMessage: '',
  lastCheckedAt: null,
  latencyMs: null,
};

function notifyConnectionListeners() {
  for (const listener of listeners) {
    listener(connectionState);
  }
}

function setConnectionState(next: FirestoreConnectionState) {
  connectionState = next;
  notifyConnectionListeners();
}

export function getFirestoreConnectionState(): FirestoreConnectionState {
  return connectionState;
}

export function subscribeFirestoreConnection(listener: ConnectionListener): () => void {
  listeners.add(listener);
  listener(connectionState);
  return () => {
    listeners.delete(listener);
  };
}

function extractErrorCodeAndMessage(error: unknown): { code: string; message: string } {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '').toLowerCase()
      : '';
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : String(error || '');
  return { code, message };
}

export function isPermissionDeniedError(error: unknown): boolean {
  const { code, message } = extractErrorCodeAndMessage(error);
  const lower = message.toLowerCase();
  return (
    code === 'permission-denied' ||
    lower.includes('permission_denied') ||
    lower.includes('permission-denied') ||
    lower.includes('missing or insufficient permissions')
  );
}

export function isTransientFirestoreConnectivityError(error: unknown): boolean {
  if (isPermissionDeniedError(error)) return false;
  const { code, message } = extractErrorCodeAndMessage(error);
  const lower = message.toLowerCase();

  if (
    code === 'unavailable' ||
    code === 'deadline-exceeded' ||
    code === 'aborted' ||
    code === 'cancelled'
  ) {
    return true;
  }

  return (
    lower.includes('the client is offline') ||
    lower.includes('could not reach cloud firestore backend') ||
    lower.includes('backend didn\'t respond') ||
    lower.includes('network-request-failed') ||
    lower.includes('failed to fetch') ||
    lower.includes('network error') ||
    lower.includes('unavailable') ||
    lower.includes('deadline-exceeded')
  );
}

export function formatArabicFirestoreError(error: unknown): string {
  const { code, message } = extractErrorCodeAndMessage(error);
  const lower = message.toLowerCase();

  if (isPermissionDeniedError(error)) {
    return 'تم رفض العملية بواسطة قواعد أمان قاعدة البيانات (صلاحيات غير كافية أو محاولة وصول لبيانات حساب آخر).';
  }
  if (
    code === 'unavailable' ||
    lower.includes('the client is offline') ||
    lower.includes('could not reach cloud firestore backend') ||
    lower.includes('failed to fetch') ||
    lower.includes('network')
  ) {
    return 'تعذر الوصول إلى خادم قاعدة البيانات (Cloud Firestore). يرجى التحقق من اتصال الإنترنت أو إعدادات الشبكة ثم إعادة المحاولة.';
  }
  if (code === 'deadline-exceeded' || lower.includes('deadline-exceeded')) {
    return 'انتهت مهلة الاتصال بقاعدة البيانات. يرجى المحاولة مرة أخرى.';
  }
  if (code === 'unauthenticated' || lower.includes('unauthenticated')) {
    return 'انتهت جلسة تسجيل الدخول. يرجى تسجيل الدخول مرة أخرى.';
  }
  if (code === 'not-found') {
    return 'السجل المطلوب غير موجود في قاعدة البيانات.';
  }
  if (code === 'resource-exhausted') {
    return 'تم الوصول إلى حد الاستخدام المؤقت في قاعدة البيانات المجانية. يرجى المحاولة بعد قليل.';
  }
  return message || 'حدث خطأ أثناء الاتصال بقاعدة البيانات.';
}

export function markFirestoreConnected(latencyMs: number | null = null) {
  if (
    connectionState.status === 'connected' &&
    connectionState.errorMessage === '' &&
    latencyMs === null
  ) {
    return;
  }
  setConnectionState({
    status: 'connected',
    errorMessage: '',
    lastCheckedAt: new Date().toISOString(),
    latencyMs: latencyMs ?? connectionState.latencyMs,
  });
}

export function reportFirestoreNetworkError(error: unknown) {
  if (isTransientFirestoreConnectivityError(error)) {
    setConnectionState({
      status: 'offline',
      errorMessage: formatArabicFirestoreError(error),
      lastCheckedAt: new Date().toISOString(),
      latencyMs: null,
    });
    return;
  }
  setConnectionState({
    status: 'error',
    errorMessage: formatArabicFirestoreError(error),
    lastCheckedAt: new Date().toISOString(),
    latencyMs: null,
  });
}

let inFlightProbe: Promise<FirestoreConnectionState> | null = null;

export async function checkFirestoreConnectionNow(
  explicitRetry = false
): Promise<FirestoreConnectionState> {
  if (typeof window === 'undefined') {
    return connectionState;
  }
  if (inFlightProbe) {
    return inFlightProbe;
  }

  inFlightProbe = (async () => {
    if (explicitRetry || connectionState.status !== 'connected') {
      setConnectionState({
        ...connectionState,
        status: 'checking',
      });
    }

    const start = performance.now();
    try {
      if (explicitRetry) {
        await enableNetwork(db).catch(() => {
          // Ignore if network already enabled
        });
      }
      await getDocFromServer(doc(db, 'test', 'connection'));
      const latencyMs = Math.max(1, Math.round(performance.now() - start));
      const okState: FirestoreConnectionState = {
        status: 'connected',
        errorMessage: '',
        lastCheckedAt: new Date().toISOString(),
        latencyMs,
      };
      setConnectionState(okState);
      return okState;
    } catch (error) {
      const latencyMs = Math.max(1, Math.round(performance.now() - start));
      // Receiving permission-denied from Firestore server confirms live backend reachability & enforced rules.
      if (isPermissionDeniedError(error)) {
        const connectedViaRules: FirestoreConnectionState = {
          status: 'connected',
          errorMessage: '',
          lastCheckedAt: new Date().toISOString(),
          latencyMs,
        };
        setConnectionState(connectedViaRules);
        return connectedViaRules;
      }

      if (isTransientFirestoreConnectivityError(error)) {
        console.error('Firestore connectivity check failed:', error);
        const offlineState: FirestoreConnectionState = {
          status: 'offline',
          errorMessage: formatArabicFirestoreError(error),
          lastCheckedAt: new Date().toISOString(),
          latencyMs: null,
        };
        setConnectionState(offlineState);
        return offlineState;
      }

      console.error('Firestore configuration/connection error:', error);
      const errState: FirestoreConnectionState = {
        status: 'error',
        errorMessage: formatArabicFirestoreError(error),
        lastCheckedAt: new Date().toISOString(),
        latencyMs: null,
      };
      setConnectionState(errState);
      return errState;
    } finally {
      inFlightProbe = null;
    }
  })();

  return inFlightProbe;
}

if (typeof window !== 'undefined') {
  void checkFirestoreConnectionNow(false);

  window.addEventListener('online', () => {
    void checkFirestoreConnectionNow(true);
  });

  window.addEventListener('offline', () => {
    setConnectionState({
      status: 'offline',
      errorMessage:
        'انقطع اتصال الإنترنت على جهازك. يتم العمل مؤقتاً بالبيانات المحلية حتى عودة الشبكة.',
      lastCheckedAt: new Date().toISOString(),
      latencyMs: null,
    });
  });
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  if (isTransientFirestoreConnectivityError(error)) {
    reportFirestoreNetworkError(error);
  }
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

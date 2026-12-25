import { initializeApp } from 'firebase/app';
import { initializeAppCheck, ReCaptchaV3Provider } from 'firebase/app-check';
import { getAuth } from 'firebase/auth';
import {
  doc,
  enableNetwork,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
} from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import firebaseConfig from '../firebase-applet-config.json';

const LONG_POLLING_SESSION_KEY = 'aqarati_firestore_long_polling';

function shouldUseDiagnosedLongPolling(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.sessionStorage.getItem(LONG_POLLING_SESSION_KEY) === '1';
  } catch {
    return false;
  }
}

const app = initializeApp(firebaseConfig);

let appCheckInitialized = false;
if (typeof window !== 'undefined') {
  const host = window.location.hostname;
  const isLocal = host === 'localhost' || host === '127.0.0.1';
  const siteKey = String((import.meta.env.VITE_RECAPTCHA_SITE_KEY as string | undefined) || '').trim();
  if (siteKey) {
    if (isLocal) {
      const debugToken = String(
        (import.meta.env.VITE_APPCHECK_DEBUG_TOKEN as string | undefined) || 'true'
      ).trim();
      (self as unknown as { FIREBASE_APPCHECK_DEBUG_TOKEN?: string | boolean }).FIREBASE_APPCHECK_DEBUG_TOKEN =
        debugToken === 'true' ? true : debugToken;
    }
    try {
      initializeAppCheck(app, {
        provider: new ReCaptchaV3Provider(siteKey),
        isTokenAutoRefreshEnabled: true,
      });
      appCheckInitialized = true;
    } catch (err) {
      console.warn('[AppCheck] init skipped:', err instanceof Error ? err.message : String(err));
    }
  } else if (isLocal) {
    (self as unknown as { FIREBASE_APPCHECK_DEBUG_TOKEN?: boolean }).FIREBASE_APPCHECK_DEBUG_TOKEN = true;
  }
}

function initFirestoreClient() {
  const useLongPolling = shouldUseDiagnosedLongPolling();
  try {
    if (useLongPolling) {
      return initializeFirestore(
        app,
        { experimentalForceLongPolling: true },
        firebaseConfig.firestoreDatabaseId
      );
    }
    return initializeFirestore(
      app,
      { experimentalAutoDetectLongPolling: true },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
}

export const db = initFirestoreClient();
export const auth = getAuth(app);
export const storage = getStorage(app);
export const isAppCheckActive = () => appCheckInitialized;
export { app, firebaseConfig };

export type FirestoreConnectionStatus = 'checking' | 'connected' | 'offline' | 'error';

export interface FirestoreConnectionState {
  status: FirestoreConnectionStatus;
  errorMessage: string;
  lastCheckedAt: string | null;
  latencyMs: number | null;
  canUseLongPollingFallback: boolean;
  usingLongPollingFallback: boolean;
}

type ConnectionListener = (state: FirestoreConnectionState) => void;

const listeners = new Set<ConnectionListener>();

let connectionState: FirestoreConnectionState = {
  status: 'checking',
  errorMessage: '',
  lastCheckedAt: null,
  latencyMs: null,
  canUseLongPollingFallback: false,
  usingLongPollingFallback: shouldUseDiagnosedLongPolling(),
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
  let message =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : String(error || '');
  if (message.startsWith('{')) {
    try {
      const parsed = JSON.parse(message) as { error?: unknown };
      if (parsed && typeof parsed.error === 'string') {
        message = parsed.error;
      }
    } catch {
      // Keep original message
    }
  }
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
    !connectionState.canUseLongPollingFallback &&
    latencyMs === null
  ) {
    return;
  }
  setConnectionState({
    status: 'connected',
    errorMessage: '',
    lastCheckedAt: new Date().toISOString(),
    latencyMs: latencyMs ?? connectionState.latencyMs,
    canUseLongPollingFallback: false,
    usingLongPollingFallback: shouldUseDiagnosedLongPolling(),
  });
}

export function reportFirestoreNetworkError(error: unknown) {
  if (isTransientFirestoreConnectivityError(error)) {
    setConnectionState({
      ...connectionState,
      status: 'offline',
      errorMessage: formatArabicFirestoreError(error),
      lastCheckedAt: new Date().toISOString(),
      latencyMs: null,
    });
    return;
  }
  setConnectionState({
    ...connectionState,
    status: 'error',
    errorMessage: formatArabicFirestoreError(error),
    lastCheckedAt: new Date().toISOString(),
    latencyMs: null,
  });
}

export function enableLongPollingFallbackAndReload(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(LONG_POLLING_SESSION_KEY, '1');
  } catch {
    // Ignore storage errors
  }
  window.location.reload();
}

type RestProbeResult = 'reachable' | 'config_error' | 'unreachable';

async function probeFirestoreRestEndpoint(): Promise<RestProbeResult> {
  if (typeof window === 'undefined' || typeof fetch === 'undefined') return 'unreachable';
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 5000);
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      firebaseConfig.projectId
    )}/databases/${encodeURIComponent(
      firebaseConfig.firestoreDatabaseId
    )}/documents/test/connection?key=${encodeURIComponent(firebaseConfig.apiKey)}`;
    const res = await fetch(url, { method: 'GET', signal: controller.signal });
    // 200 or 403 PERMISSION_DENIED proves the project, databaseId, and network reach Firestore.
    if (res.status === 200 || res.status === 403) {
      return 'reachable';
    }
    if (res.status === 400 || res.status === 404) {
      return 'config_error';
    }
    return 'unreachable';
  } catch {
    return 'unreachable';
  } finally {
    window.clearTimeout(timer);
  }
}

async function pingFirestoreViaSdk(): Promise<{ ok: boolean; latencyMs: number; error?: unknown }> {
  const start = performance.now();
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return { ok: true, latencyMs: Math.max(1, Math.round(performance.now() - start)) };
  } catch (error) {
    const latencyMs = Math.max(1, Math.round(performance.now() - start));
    if (isPermissionDeniedError(error)) {
      return { ok: true, latencyMs };
    }
    return { ok: false, latencyMs, error };
  }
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
    const usingLongPollingFallback = shouldUseDiagnosedLongPolling();

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      const offlineState: FirestoreConnectionState = {
        status: 'offline',
        errorMessage:
          'جهازك غير متصل بالإنترنت حالياً — يتم العمل بالبيانات المخزنة مؤقتاً حتى عودة الاتصال.',
        lastCheckedAt: new Date().toISOString(),
        latencyMs: null,
        canUseLongPollingFallback: false,
        usingLongPollingFallback,
      };
      setConnectionState(offlineState);
      return offlineState;
    }

    if (explicitRetry || connectionState.status !== 'connected') {
      setConnectionState({
        ...connectionState,
        status: 'checking',
      });
    }

    if (explicitRetry) {
      await enableNetwork(db).catch(() => {
        // Ignore if network already enabled
      });
    }

    let attempt = await pingFirestoreViaSdk();
    if (attempt.ok) {
      const okState: FirestoreConnectionState = {
        status: 'connected',
        errorMessage: '',
        lastCheckedAt: new Date().toISOString(),
        latencyMs: attempt.latencyMs,
        canUseLongPollingFallback: false,
        usingLongPollingFallback,
      };
      setConnectionState(okState);
      return okState;
    }

    const firstError = attempt.error;
    if (!isTransientFirestoreConnectivityError(firstError)) {
      console.error('Firestore configuration/connection error:', firstError);
      const errState: FirestoreConnectionState = {
        status: 'error',
        errorMessage: formatArabicFirestoreError(firstError),
        lastCheckedAt: new Date().toISOString(),
        latencyMs: null,
        canUseLongPollingFallback: false,
        usingLongPollingFallback,
      };
      setConnectionState(errState);
      return errState;
    }

    // Transient offline/timeout: diagnose whether Firestore REST endpoint is reachable.
    const restStatus = await probeFirestoreRestEndpoint();

    if (restStatus === 'config_error') {
      console.error('Firestore project/database configuration rejected by REST probe.');
      const cfgErrState: FirestoreConnectionState = {
        status: 'error',
        errorMessage:
          'تعذر التحقق من إعدادات قاعدة البيانات (Cloud Firestore). يرجى مراجعة ملف الإعدادات.',
        lastCheckedAt: new Date().toISOString(),
        latencyMs: null,
        canUseLongPollingFallback: false,
        usingLongPollingFallback,
      };
      setConnectionState(cfgErrState);
      return cfgErrState;
    }

    if (restStatus === 'reachable') {
      // Server is reachable: wake Firestore network and retry once cleanly after cold-boot settle.
      await new Promise((resolve) => window.setTimeout(resolve, 900));
      await enableNetwork(db).catch(() => {});
      attempt = await pingFirestoreViaSdk();
      if (attempt.ok) {
        const recoveredState: FirestoreConnectionState = {
          status: 'connected',
          errorMessage: '',
          lastCheckedAt: new Date().toISOString(),
          latencyMs: attempt.latencyMs,
          canUseLongPollingFallback: false,
          usingLongPollingFallback,
        };
        setConnectionState(recoveredState);
        return recoveredState;
      }
    }

    // Warn rather than throwing console.error on transient offline states; UI banner handles retry cleanly.
    console.warn(
      'Firestore connectivity check deferred (offline/unreachable):',
      firstError instanceof Error ? firstError.message : String(firstError)
    );

    const canFallback = restStatus === 'reachable' && !usingLongPollingFallback;
    const offlineState: FirestoreConnectionState = {
      status: 'offline',
      errorMessage: canFallback
        ? 'خادم قاعدة البيانات متاح، لكن الاتصال المباشر تعثر على الشبكة الحالية. اضغط «إعادة الاتصال» أو «وضع التوافق».'
        : formatArabicFirestoreError(firstError),
      lastCheckedAt: new Date().toISOString(),
      latencyMs: null,
      canUseLongPollingFallback: canFallback,
      usingLongPollingFallback,
    };
    setConnectionState(offlineState);
    return offlineState;
  })().finally(() => {
    inFlightProbe = null;
  });

  return inFlightProbe;
}

if (typeof window !== 'undefined') {
  void checkFirestoreConnectionNow(false);

  window.addEventListener('online', () => {
    void checkFirestoreConnectionNow(true);
  });

  window.addEventListener('offline', () => {
    setConnectionState({
      ...connectionState,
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

import { useEffect, useState } from 'react';
import { getMessaging, getToken, isSupported, onMessage } from 'firebase/messaging';
import { collection, doc, getDocs, query, serverTimestamp, setDoc, updateDoc, where, writeBatch } from 'firebase/firestore';
import { app, db } from '../firebase';

const FCM_SW_URL = '/firebase-messaging-sw.js';
const FCM_SW_SCOPE = '/firebase-cloud-messaging-push-scope';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export type WebPushStatus =
  | 'fcm_active'
  | 'missing_vapid'
  | 'invalid_vapid'
  | 'permission_denied'
  | 'unsupported'
  | 'sw_error'
  | 'token_error'
  | 'firestore_error';

export interface WebPushResult {
  granted: boolean;
  fcmToken: string | null;
  status: WebPushStatus;
  errorCode?: string;
  message: string;
}

export interface FcmDiagnostics {
  notificationSupported: boolean;
  permission: NotificationPermission | 'unsupported';
  swSupported: boolean;
  fcmSupported: boolean;
  fcmSwState: 'activated' | 'installing' | 'waiting' | 'none';
  vapidStatus: 'missing' | 'invalid_format' | 'configured';
}

let activeForegroundUnsub: (() => void) | null = null;

export function validateVapidKey(raw: string): { ok: boolean; reason?: 'missing' | 'invalid_format' } {
  const key = raw.trim();
  if (!key) return { ok: false, reason: 'missing' };
  if (!/^B[A-Za-z0-9_-]{80,95}$/.test(key)) {
    return { ok: false, reason: 'invalid_format' };
  }
  return { ok: true };
}

export async function getFcmDiagnostics(): Promise<FcmDiagnostics> {
  const notificationSupported = typeof window !== 'undefined' && 'Notification' in window;
  const permission: NotificationPermission | 'unsupported' = notificationSupported
    ? Notification.permission
    : 'unsupported';
  const swSupported = typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
  const fcmSupported = swSupported ? await isSupported().catch(() => false) : false;

  let fcmSwState: FcmDiagnostics['fcmSwState'] = 'none';
  if (swSupported) {
    try {
      const reg = await navigator.serviceWorker.getRegistration('/push/');
      if (reg?.active) fcmSwState = 'activated';
      else if (reg?.installing) fcmSwState = 'installing';
      else if (reg?.waiting) fcmSwState = 'waiting';
    } catch {
      fcmSwState = 'none';
    }
  }

  const vapidCheck = validateVapidKey(
    PUSH_VAPID_PUBLIC_KEY || String(import.meta.env.VITE_FIREBASE_VAPID_KEY || '')
  );
  const vapidStatus: FcmDiagnostics['vapidStatus'] = vapidCheck.ok
    ? 'configured'
    : vapidCheck.reason === 'invalid_format'
      ? 'invalid_format'
      : 'missing';

  return {
    notificationSupported,
    permission,
    swSupported,
    fcmSupported,
    fcmSwState,
    vapidStatus,
  };
}

async function deriveTokenDocId(fcmToken: string): Promise<string> {
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.subtle) {
    const encoded = new TextEncoder().encode(fcmToken);
    const digest = await globalThis.crypto.subtle.digest('SHA-256', encoded);
    const hex = Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    return `web_${hex.slice(0, 32)}`;
  }
  const tail = fcmToken.slice(-24).replace(/[^a-zA-Z0-9_-]/g, '_');
  const head = fcmToken.slice(0, 12).replace(/[^a-zA-Z0-9_-]/g, '_');
  return `web_${head}_${tail}`.slice(0, 80);
}

async function waitForActiveWorker(registration: ServiceWorkerRegistration): Promise<void> {
  if (registration.active) return;
  const worker = registration.installing || registration.waiting;
  if (!worker) return;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Service worker activation timeout')), 8000);
    worker.addEventListener('statechange', () => {
      if (worker.state === 'activated') {
        clearTimeout(timer);
        resolve();
      } else if (worker.state === 'redundant') {
        clearTimeout(timer);
        reject(new Error('Service worker became redundant'));
      }
    });
  });
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);

    const userAgent = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(userAgent));

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const install = async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return {
    isInstallable: !!deferredPrompt,
    isInstalled,
    isIOS,
    install,
  };
}

export function useOnlineStatus() {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return isOnline;
}

const PUSH_SW_URL = '/firebase-messaging-sw.js';
const PUSH_SW_SCOPE = '/push/';

/** Public VAPID key for this app. Public by design; the private half lives only
 *  in the edge worker secret. Kept in the bundle so the app works on every
 *  origin it is served from (Render and the workers domain). */
export const PUSH_VAPID_PUBLIC_KEY =
  'BPpuxvWTRwvd_3nZIIPlSHP7L4RzxIpO6Clwpic3iVAN8IW9NTAXSwE-DR5obGa1kIucvePDcuLjezyJjNciCrk';

/** The notifier lives on the edge worker, so it must be addressed absolutely. */
export const PUSH_API_BASE = 'https://aqart.elsayddfathi.workers.dev';

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

export interface StoredPushSubscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

async function fetchPushPublicKey(): Promise<string> {
  if (PUSH_VAPID_PUBLIC_KEY) return PUSH_VAPID_PUBLIC_KEY;
  const res = await fetch(`${PUSH_API_BASE}/api/push-key`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`push key unavailable (${res.status})`);
  const data = (await res.json()) as { key?: string };
  const key = String(data.key || '').trim();
  if (!key) throw new Error('push key empty');
  return key;
}

/**
 * Saves this device's push subscription on the owner record, and on every open
 * payment link so the tenant page can hand it to the notifier.
 */
async function savePushSubscription(
  ownerId: string,
  subscription: StoredPushSubscription
): Promise<void> {
  try {
    await setDoc(
      doc(db, 'owners', ownerId),
      { pushSubscription: subscription, pushUpdatedAt: serverTimestamp() },
      { merge: true }
    );
  } catch {
    // Optional copy; the payment links below are what the tenant page reads.
  }
  try {
    const snap = await getDocs(query(collection(db, 'paymentLinks'), where('ownerId', '==', ownerId)));
    const open = snap.docs.filter((d) => (d.data() as { status?: string }).status !== 'paid');
    for (let i = 0; i < open.length; i += 400) {
      const batch = writeBatch(db);
      for (const linkDoc of open.slice(i, i + 400)) {
        batch.update(doc(db, 'paymentLinks', linkDoc.id), {
          pushSubscription: subscription,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
  } catch (err) {
    throw err instanceof Error ? err : new Error(String(err));
  }
}

export async function requestWebPushPermission(ownerId: string): Promise<WebPushResult> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return {
      granted: false,
      fcmToken: null,
      status: 'unsupported',
      message: 'هذا المتصفح لا يدعم إشعارات الويب.',
    };
  }
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    return {
      granted: false,
      fcmToken: null,
      status: 'unsupported',
      message: 'هذا المتصفح لا يدعم إشعارات الويب (Push). جرّب Chrome على أندرويد أو ثبّت التطبيق على الآيفون.',
    };
  }

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    return {
      granted: false,
      fcmToken: null,
      status: 'permission_denied',
      message: 'تم رفض إذن الإشعارات من المتصفح. اسمح بها من إعدادات الموقع ثم حاول تاني.',
    };
  }

  let registration: ServiceWorkerRegistration;
  try {
    registration = await navigator.serviceWorker.register(PUSH_SW_URL, { scope: PUSH_SW_SCOPE });
    await waitForActiveWorker(registration);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return {
      granted: true,
      fcmToken: null,
      status: 'sw_error',
      errorCode: 'sw-registration-failed',
      message: `تعذر تسجيل Service Worker للإشعارات: ${detail}`,
    };
  }

  let subscriptionJson: StoredPushSubscription;
  try {
    const publicKey = await fetchPushPublicKey();
    const existing = await registration.pushManager.getSubscription();
    const subscription =
      existing ||
      (await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      }));
    const json = subscription.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
    if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
      throw new Error('subscription incomplete');
    }
    subscriptionJson = { endpoint: json.endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth } };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return {
      granted: true,
      fcmToken: null,
      status: 'token_error',
      errorCode: 'push-subscribe-failed',
      message: `تعذر إنشاء اشتراك الإشعارات: ${detail}`,
    };
  }

  try {
    await savePushSubscription(ownerId, subscriptionJson);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return {
      granted: true,
      fcmToken: null,
      status: 'firestore_error',
      errorCode: 'push-save-failed',
      message: `تم تفعيل الإشعارات على الجهاز لكن تعذر حفظها في حسابك: ${detail}`,
    };
  }

  return {
    granted: true,
    fcmToken: null,
    status: 'fcm_active',
    message: 'تم تفعيل الإشعارات على هذا الجهاز. هيوصلك تنبيه لحظة ما مستأجر يرفع إيصال.',
  };
}

export async function subscribeForegroundFcmMessages(): Promise<() => void> {
  if (typeof window === 'undefined' || !('Notification' in window)) return () => {};
  if (Notification.permission !== 'granted') return () => {};
  const supported = await isSupported().catch(() => false);
  if (!supported) return () => {};

  if (activeForegroundUnsub) {
    activeForegroundUnsub();
    activeForegroundUnsub = null;
  }

  const messaging = getMessaging(app);
  const unsubscribe = onMessage(messaging, (payload) => {
    const title = payload.notification?.title || payload.data?.title || 'عقاراتي — تنبيه إيجار';
    const body = payload.notification?.body || payload.data?.body || 'يوجد تحديث جديد في حسابك.';
    void showCairoNotification(title, body);
  });
  activeForegroundUnsub = unsubscribe;
  return () => {
    if (activeForegroundUnsub === unsubscribe) {
      activeForegroundUnsub = null;
    }
    unsubscribe();
  };
}

export async function showCairoNotification(title: string, body: string): Promise<boolean> {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  if (Notification.permission !== 'granted') return false;

  try {
    if ('serviceWorker' in navigator) {
      const fcmReg = await navigator.serviceWorker.getRegistration(FCM_SW_SCOPE);
      const reg = fcmReg || (await navigator.serviceWorker.getRegistration());
      if (reg) {
        await reg.showNotification(title, {
          body,
          icon: '/pwa-192x192.png',
          badge: '/pwa-192x192.png',
          dir: 'rtl',
          lang: 'ar',
        });
        return true;
      }
    }
    new Notification(title, {
      body,
      icon: '/pwa-192x192.png',
      dir: 'rtl',
      lang: 'ar',
    });
    return true;
  } catch {
    return false;
  }
}

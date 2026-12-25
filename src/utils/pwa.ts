import { useEffect, useState } from 'react';
import { getMessaging, getToken, isSupported, onMessage } from 'firebase/messaging';
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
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
      const reg = await navigator.serviceWorker.getRegistration(FCM_SW_SCOPE);
      if (reg?.active) fcmSwState = 'activated';
      else if (reg?.installing) fcmSwState = 'installing';
      else if (reg?.waiting) fcmSwState = 'waiting';
    } catch {
      fcmSwState = 'none';
    }
  }

  const vapidCheck = validateVapidKey(String(import.meta.env.VITE_FIREBASE_VAPID_KEY || ''));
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

export async function requestWebPushPermission(ownerId: string): Promise<WebPushResult> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return {
      granted: false,
      fcmToken: null,
      status: 'unsupported',
      message: 'هذا المتصفح لا يدعم إشعارات الويب.',
    };
  }

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    return {
      granted: false,
      fcmToken: null,
      status: 'permission_denied',
      message: 'تم رفض إذن الإشعارات من المتصفح. يرجى السماح بها من إعدادات الموقع ثم المحاولة مجددًا.',
    };
  }

  const supported = await isSupported().catch(() => false);
  if (!supported || !('serviceWorker' in navigator)) {
    return {
      granted: true,
      fcmToken: null,
      status: 'unsupported',
      message:
        'تم تفعيل إشعارات المتصفح المحلية، لكن هذا المتصفح/البيئة لا يدعم Firebase Cloud Messaging (Web Push).',
    };
  }

  let registration: ServiceWorkerRegistration;
  try {
    registration = await navigator.serviceWorker.register(FCM_SW_URL, {
      scope: FCM_SW_SCOPE,
    });
    await waitForActiveWorker(registration);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return {
      granted: true,
      fcmToken: null,
      status: 'sw_error',
      errorCode: 'sw-registration-failed',
      message: `تعذر تسجيل أو تفعيل Service Worker لإشعارات FCM: ${detail}`,
    };
  }

  const vapidKey = String(import.meta.env.VITE_FIREBASE_VAPID_KEY || '').trim();
  const vapidCheck = validateVapidKey(vapidKey);
  if (!vapidCheck.ok) {
    if (vapidCheck.reason === 'invalid_format') {
      return {
        granted: true,
        fcmToken: null,
        status: 'invalid_vapid',
        errorCode: 'invalid-vapid-key',
        message:
          'تم تفعيل الإشعارات المحلية وتسجيل Service Worker، لكن قيمة VITE_FIREBASE_VAPID_KEY غير صالحة (يجب أن تكون مفتاح Web Push العام بصيغة Base64URL يبدأ بـ B من Firebase Console، ومضبوطة في متغيرات Render).',
      };
    }
    return {
      granted: true,
      fcmToken: null,
      status: 'missing_vapid',
      errorCode: 'missing-vapid-key',
      message:
        'تم تفعيل إشعارات المتصفح المحلية وتسجيل Service Worker بنجاح، لكن متغيّر VITE_FIREBASE_VAPID_KEY غير مضاف في إعدادات Render. أضفه من Firebase Console (Cloud Messaging → Web Push certificates) ثم أعد البناء.',
    };
  }

  let fcmToken: string | null = null;
  try {
    const messaging = getMessaging(app);
    fcmToken = await getToken(messaging, {
      vapidKey,
      serviceWorkerRegistration: registration,
    });
  } catch (err) {
    const code = (err as { code?: string })?.code || 'fcm-token-failed';
    const detail = err instanceof Error ? err.message : String(err);
    return {
      granted: true,
      fcmToken: null,
      status: 'token_error',
      errorCode: code,
      message: `فشل إصدار رمز FCM (${code}): ${detail}`,
    };
  }

  if (!fcmToken) {
    return {
      granted: true,
      fcmToken: null,
      status: 'token_error',
      errorCode: 'empty-fcm-token',
      message: 'لم يرجع المتصفح رمز تسجيل FCM. تحقق من صحة مفتاح VAPID ومن صلاحية الإشعارات.',
    };
  }

  try {
    const tokenId = await deriveTokenDocId(fcmToken);
    const tokenRef = doc(db, 'owners', ownerId, 'fcmTokens', tokenId);
    const existingSnap = await getDoc(tokenRef);
    const deviceLabel = navigator.userAgent.slice(0, 100);
    if (existingSnap.exists()) {
      await updateDoc(tokenRef, {
        token: fcmToken.slice(0, 500),
        deviceLabel,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(tokenRef, {
        ownerId,
        token: fcmToken.slice(0, 500),
        deviceLabel,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    const code = (err as { code?: string })?.code || 'firestore-write-failed';
    const detail = err instanceof Error ? err.message : String(err);
    return {
      granted: true,
      fcmToken,
      status: 'firestore_error',
      errorCode: code,
      message: `تم إصدار رمز FCM لكن تعذر حفظه في Firestore (${code}): ${detail}`,
    };
  }

  await subscribeForegroundFcmMessages().catch(() => {});

  return {
    granted: true,
    fcmToken,
    status: 'fcm_active',
    message: 'تم تفعيل FCM Web Push وإصدار رمز الجهاز وحفظه بنجاح.',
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

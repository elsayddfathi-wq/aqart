// Service worker handler for Web Push notifications (FCM & standard Push API)
self.addEventListener('install', function () {
  self.skipWaiting();
});

function sanitizeNotificationUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return '/';
  try {
    const parsed = new URL(rawUrl, self.location.origin);
    if (parsed.origin === self.location.origin) {
      return parsed.pathname + parsed.search + parsed.hash;
    }
    return '/';
  } catch {
    return '/';
  }
}

self.addEventListener('push', function (event) {
  let payload = {
    title: 'عقاراتي — تنبيه إيجار',
    body: 'يوجد تحديث جديد على مستحقات الإيجار.',
    url: '/',
    tag: 'aqarati-notification',
  };

  try {
    if (event.data) {
      const parsed = event.data.json();
      const notif = parsed.notification || parsed.data || parsed;
      const rawUrl =
        (parsed.fcmOptions && parsed.fcmOptions.link) ||
        (parsed.data && parsed.data.url) ||
        notif.url ||
        '/';
      payload = {
        title: notif.title || payload.title,
        body: notif.body || payload.body,
        url: sanitizeNotificationUrl(rawUrl),
        tag: notif.tag || (parsed.data && parsed.data.tag) || payload.tag,
      };
    }
  } catch {
    if (event.data) {
      payload.body = event.data.text();
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      dir: 'rtl',
      lang: 'ar',
      tag: payload.tag,
      renotify: true,
      data: { url: payload.url },
    })
  );
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  const rawUrl = event.notification.data && event.notification.data.url;
  const targetUrl = sanitizeNotificationUrl(rawUrl);
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (clientList) {
      for (const client of clientList) {
        if ('focus' in client) {
          return client.focus();
        }
      }
      if (clients.openWindow) {
        return clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});

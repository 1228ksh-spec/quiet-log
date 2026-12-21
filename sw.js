self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let data = { title: 'Quiet Log', body: '새 댓글이 달렸어요!', url: '/' };
  try {
    if (event.data) data = Object.assign(data, event.data.json());
  } catch {}
  event.waitUntil(
    self.registration.showNotification(data.title || 'Quiet Log', {
      body: data.body || '새 댓글이 달렸어요!',
      icon: '/icon-512.png?v=2',
      badge: '/icon-512.png?v=2',
      data: { url: data.url || '/' },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || '/';
  const fullUrl = new URL(targetUrl, self.location.origin).href;
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (list) => {
      for (const c of list) {
        if (c.url.startsWith(self.location.origin) && 'focus' in c) {
          await c.focus();
          if (typeof c.postMessage === 'function') {
            c.postMessage({ type: 'OPEN_TARGET', url: targetUrl });
            return;
          }
          if ('navigate' in c) {
            try { await c.navigate(fullUrl); } catch {}
          }
          return;
        }
      }
      if (clients.openWindow) return clients.openWindow(fullUrl);
    })
  );
});

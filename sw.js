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
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if (c.url.startsWith(self.location.origin) && 'focus' in c) {
          return c.focus();
        }
      }
      if (clients.openWindow) return clients.openWindow(targetUrl);
    })
  );
});

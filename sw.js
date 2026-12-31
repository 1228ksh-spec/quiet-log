self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

// Persistent unread push count for app icon badge (Badging API)
function openBadgeDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('ql-badge-db', 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('state');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getBadgeCount() {
  try {
    const db = await openBadgeDb();
    return await new Promise((resolve) => {
      const tx = db.transaction('state', 'readonly');
      const req = tx.objectStore('state').get('count');
      req.onsuccess = () => resolve(Number(req.result) || 0);
      req.onerror = () => resolve(0);
    });
  } catch { return 0; }
}

async function setBadgeCount(n) {
  const val = Math.max(0, Math.floor(Number(n) || 0));
  try {
    const db = await openBadgeDb();
    await new Promise((resolve) => {
      const tx = db.transaction('state', 'readwrite');
      tx.objectStore('state').put(val, 'count');
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {}
  try {
    if (self.navigator && typeof self.navigator.setAppBadge === 'function') {
      if (val > 0) await self.navigator.setAppBadge(val);
      else if (typeof self.navigator.clearAppBadge === 'function') await self.navigator.clearAppBadge();
    }
  } catch {}
}

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'CLEAR_BADGE') {
    event.waitUntil(setBadgeCount(0));
  }
});

self.addEventListener('push', (event) => {
  let data = { title: 'Quiet Log', body: '새 댓글이 달렸어요!', url: '/' };
  try {
    if (event.data) data = Object.assign(data, event.data.json());
  } catch {}
  event.waitUntil((async () => {
    // Drop stale pushes older than 30 min (e.g., PC turned back on after being off all day)
    if (data.sentAt && (Date.now() - Number(data.sentAt) > 30 * 60 * 1000)) {
      return;
    }
    const title = data.title || 'Quiet Log';
    const body = data.body || '새 댓글이 달렸어요!';
    const url = data.url || '/';
    // v200: 앱이 화면에 떠 있으면 인앱 알림음(QL_PUSH_RECEIVED)을 울리도록 알려준다.
    // (백그라운드에서는 이 메시지를 받을 화면이 없으므로 기기 기본 알림·소리만 그대로 울린다)
    // v115: 화면에 떠 있는 창이 있으면 아이콘 배지를 올리지 않는다(인앱 알림음만) — 배지 카운트도 0으로 맞춘다
    let hasVisibleClient = false;
    try {
      const clientList = await clients.matchAll({ type: 'window', includeUncontrolled: true });
      clientList.forEach((c) => {
        if (c && (c.visibilityState === 'visible' || c.focused === true) && typeof c.postMessage === 'function') {
          hasVisibleClient = true;
          try {
            c.postMessage({ type: 'QL_PUSH_RECEIVED', title, body, url, sentAt: data.sentAt || Date.now() });
          } catch {}
        }
      });
    } catch {}
    const nextCount = hasVisibleClient ? 0 : (await getBadgeCount()) + 1;
    await self.registration.showNotification(title, {
      body,
      icon: '/icon-512.png?v=100',
      badge: '/icon-512.png?v=100',
      data: { url },
    });
    await setBadgeCount(nextCount);
  })());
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

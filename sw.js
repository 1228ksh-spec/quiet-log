/* v8: 버전 쿼리(?v=…)가 붙은 동일 출처 정적 자산만 CacheFirst 캐시.
   index.html·네비게이션(/), /api/*, Supabase 요청, 버전 없는 assets/ 파일은 절대 캐시하지 않는다
   (HTML은 항상 네트워크 최신본 → 배포 즉시 새 app.js?v=XXX가 로드된다).
   v1.1.23: 무기 도감 스프라이트 21종(/assets/raid/weapon-00~20.webp · 합계 약 121KB)은 버전 쿼리 없이도 CacheFirst 캐시 */
const STATIC_CACHE = 'ql-static-v1';
const STATIC_CACHE_PREFIX = 'ql-static-';
const VERSIONED_ASSET_RE = /\.(?:js|mjs|css|png|jpe?g|webp|gif|svg|ico|woff2?|mp3|wav)$/i;
const WEAPON_SPRITE_RE = /^\/assets\/raid\/weapon-(?:0\d|1\d|20)\.webp$/;

function isVersionedStaticAsset(url) {
  if (!url || url.origin !== self.location.origin) return false;
  if (url.pathname === '/' || url.pathname === '/index.html' || url.pathname === '/sw.js') return false;
  if (url.pathname.startsWith('/api/')) return false;
  if (WEAPON_SPRITE_RE.test(url.pathname)) return true;   // v1.1.23: 무기 스프라이트는 버전 쿼리 없이 CacheFirst
  if (!url.searchParams.has('v')) return false;   // 버전 쿼리가 붙은 것만
  return VERSIONED_ASSET_RE.test(url.pathname);
}

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    try {
      const keys = await caches.keys();
      await Promise.all(keys
        .filter(k => k.startsWith(STATIC_CACHE_PREFIX) && k !== STATIC_CACHE)
        .map(k => caches.delete(k)));
    } catch (e) {}
    try { await self.clients.claim(); } catch (e) {}
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (!req || req.method !== 'GET') return;
  if (req.mode === 'navigate' || req.destination === 'document') return;   // HTML/네비게이션은 항상 네트워크
  if (req.headers && req.headers.has('range')) return;
  let url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (!isVersionedStaticAsset(url)) return;   // /api/*, Supabase, 버전 없는 파일은 그대로 통과
  event.respondWith((async () => {
    const cache = await caches.open(STATIC_CACHE);
    const cached = await cache.match(req);
    if (cached) return cached;
    const res = await fetch(req);
    if (res && res.ok && res.type === 'basic') {
      try { await cache.put(req, res.clone()); } catch (e) {}
      try {
        // 같은 경로의 옛 버전(?v=이전) 캐시는 정리해 최신 버전만 남긴다
        const keys = await cache.keys();
        await Promise.all(keys.filter(k => {
          try { const ku = new URL(k.url); return ku.pathname === url.pathname && ku.search !== url.search; }
          catch (e) { return false; }
        }).map(k => cache.delete(k)));
      } catch (e) {}
    }
    return res;
  })());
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
      badge: '/badge-96.png?v=1',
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

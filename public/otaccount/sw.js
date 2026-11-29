// ============================================================================
// sw.js — OTACCOUNT service worker
// ============================================================================
// Kept deliberately small: an inventory app that shows wrong numbers because a
// stale cache won a race is worse than no offline mode at all.
//
//   /api/ot/*   network only, never cached  (the stock must always be live)
//   HTML        network first, cache as the fallback
//   static      cache first (icons, fonts, the vendored libraries)
// ============================================================================
const CACHE = 'otaccount-v1';
const SHELL = [
  './',
  './index.html',
  './firestore-shim.js',
  './ot-bootstrap.js',
  './manifest.webmanifest',
  './pwa-192x192.png',
  './pwa-512x512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(SHELL))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // The API is never intercepted - a cached stock count would be a lie.
  if (url.pathname.includes('/api/ot/')) return;

  // Our own files (page, data layer, bootstrap): network first, so a fix that
  // lands on the server is the fix the browser runs.
  if (url.origin === self.location.origin) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
          return res;
        })
        // Only a page navigation may fall back to the cached shell; answering an
        // image or a script with index.html gives a confusing MIME error.
        .catch(() => caches.match(req).then((hit) => {
          if (hit) return hit;
          if (req.mode === 'navigate') return caches.match('./index.html');
          throw new Error('offline: ' + url.pathname);
        }))
    );
    return;
  }

  // Cross-origin statics (the PDF/Excel libraries, webfonts): cache first.
  event.respondWith(
    caches.match(req).then((hit) => {
      if (hit) return hit;
      return fetch(req).then((res) => {
        if (res && (res.ok || res.type === 'opaque')) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      });
    })
  );
});

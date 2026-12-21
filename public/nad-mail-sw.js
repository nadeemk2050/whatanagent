// NAD Mail — offline-capable app shell cache.
// Scoped to /mail (and /nad-mail) only, matching the commission-sw.js pattern.
const CACHE = 'nad-mail-shell-v2';
const SHELL = [
  '/mail',
  '/nad-mail.html',
  '/nad-mail.css',
  '/nad-mail.js',
  '/nad-mail.webmanifest',
  '/nad-mail-icon.svg',
  '/icon-192.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .catch(() => null)
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((k) => k.startsWith('nad-mail-shell-') && k !== CACHE)
          .map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Never cache cross-origin mail API calls (Cloudflare Worker / D1).
  if (url.origin !== location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  if (req.mode === 'navigate' && (url.pathname === '/mail' || url.pathname === '/mail/' || url.pathname === '/nad-mail' || url.pathname === '/nad-mail/' || url.pathname === '/nad-mail.html')) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put('/mail', copy)).catch(() => {});
          return res;
        })
        .catch(() => caches.match('/mail').then((hit) => hit || caches.match('/nad-mail.html')))
    );
    return;
  }

  // Network-first for NAD Mail shell assets so deploys show immediately.
  if (/\.(css|js|webmanifest|png|svg)$/.test(url.pathname) && url.pathname.startsWith('/nad-mail')) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
          return res;
        })
        .catch(() => caches.match(req).then((hit) => hit || Response.error()))
    );
  }
});

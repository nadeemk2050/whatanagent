// Boss AI PWA service worker — offline shell, network-first for API.
const CACHE = 'boss-ai-v2';
const SHELL = ['/boss/', '/boss/index.html', '/boss/kb.html', '/boss/manifest.webmanifest', '/boss/boss-icon-180.png', '/boss/boss-icon-192.png', '/boss/boss-icon-512.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.pathname.startsWith('/api/')) return; // never cache API
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).catch(() => caches.match('/boss/index.html')));
    return;
  }
  e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => {
    const copy = res.clone();
    caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
    return res;
  }).catch(() => hit)));
});

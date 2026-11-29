// Quran Juzz — service worker
// Shell is precached on install so the app opens with no network. The mushaf
// PDFs are large (33 MB total), so they are cached the first time a juzz is
// opened and can all be fetched ahead of time from Settings → Download.

const VERSION = 'v3';
const SHELL = 'qw-shell-' + VERSION;
const PDFS = 'qw-pdf-' + VERSION;

const SHELL_FILES = [
  './',
  'index.html',
  'styles.css',
  'app.js',
  'manifest.webmanifest',
  'data/surahs.json',
  'data/ayah-index.json',
  'data/pagecounts.json',
  'vendor/pdf.min.mjs',
  'vendor/pdf.worker.min.mjs',
  'icons/icon-192.png',
  'icons/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL)
      .then((cache) => cache.addAll(SHELL_FILES))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== SHELL && k !== PDFS).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data === 'skip-waiting') self.skipWaiting();
});

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(request, { ignoreSearch: true });
  if (hit) return hit;
  const res = await fetch(request);
  if (res && (res.ok || res.type === 'opaque')) cache.put(request, res.clone());
  return res;
}

async function networkFirst(request) {
  const cache = await caches.open(SHELL);
  try {
    const res = await fetch(request);
    if (res && res.ok) cache.put(request, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(request, { ignoreSearch: true });
    if (hit) return hit;
    if (request.mode === 'navigate') {
      const shell = await cache.match('index.html');
      if (shell) return shell;
    }
    throw err;
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Mushaf pages: cache first, they never change.
  if (url.pathname.includes('/pdf/')) {
    event.respondWith(cacheFirst(req, PDFS).catch(() => new Response('', { status: 504 })));
    return;
  }

  // Data and navigation: network first so a new deploy is picked up immediately.
  if (req.mode === 'navigate' || url.pathname.endsWith('.json')) {
    event.respondWith(networkFirst(req));
    return;
  }

  // Everything else (css/js/vendor/icons): cache first.
  event.respondWith(cacheFirst(req, SHELL));
});

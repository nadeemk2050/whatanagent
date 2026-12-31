const CACHE = 'myprocloud-shell-v11';
const SHARE_CACHE = 'myprocloud-shared-inbox-v1';
const OFFLINE_CACHE = 'myprocloud-offline-v1';
const SHELL = [
  '/myprocloud',
  '/myprocloud/static/style.css',
  '/myprocloud/static/app.js',
  '/myprocloud/static/icon-64.png',
  '/myprocloud/static/icon-192.png',
  '/myprocloud/static/icon-512.png',
  '/myprocloud/manifest.webmanifest'
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== CACHE && k !== SHARE_CACHE && k !== OFFLINE_CACHE)
          .map((k) => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);

  // Android Share Target: save shared files into SHARE_CACHE, then open app
  if (url.pathname === '/myprocloud/share' && e.request.method === 'POST') {
    e.respondWith((async () => {
      try {
        const formData = await e.request.formData();
        const files = formData.getAll('files');
        const cache = await caches.open(SHARE_CACHE);
        let idx = 0;
        for (const f of files) {
          if (f && typeof f === 'object' && f.size >= 0 && f.name) {
            idx += 1;
            const key = `/myprocloud/__shared__/${Date.now()}_${idx}_${encodeURIComponent(f.name)}`;
            await cache.put(key, new Response(f, {
              headers: {
                'Content-Type': f.type || 'application/octet-stream',
                'X-Shared-Name': encodeURIComponent(f.name)
              }
            }));
          }
        }
      } catch (err) { /* ignore share parse error */ }
      return Response.redirect('/myprocloud?shared=1', 303);
    })());
    return;
  }

  // Serve cached offline files/thumbnails if available when offline
  if (url.pathname.startsWith('/myprocloud/api/files/') && (url.pathname.endsWith('/thumb') || url.pathname.endsWith('/download'))) {
    e.respondWith(
      fetch(e.request).catch(async () => {
        const hit = await caches.open(OFFLINE_CACHE).then((c) => c.match(e.request.url));
        return hit || new Response('Offline', { status: 503 });
      })
    );
    return;
  }

  if (url.pathname.startsWith('/myprocloud/api/')) {
    return; // Live network for API calls
  }
  if (e.request.method !== 'GET') return;
  e.respondWith(
    fetch(e.request)
      .then((resp) => {
        if (resp && resp.ok && url.pathname.startsWith('/myprocloud')) {
          const copy = resp.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy)).catch(() => {});
        }
        return resp;
      })
      .catch(() => caches.match(e.request))
  );
});

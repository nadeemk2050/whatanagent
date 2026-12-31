const CACHE = 'myprocloud-shell-v12';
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

// Logout wipe: clears all private offline files, thumbnails, and share inbox caches.
self.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'CLEAR_USER_CACHES') {
    e.waitUntil(
      Promise.all([
        caches.delete(OFFLINE_CACHE),
        caches.delete(SHARE_CACHE)
      ]).catch(() => {})
    );
  }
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

  // Never serve private API files from shared CACHE.
  // Only check OFFLINE_CACHE on network failure, and require owner-bound query string (u + exp + sig).
  if (url.pathname.startsWith('/myprocloud/api/files/') && (url.pathname.endsWith('/thumb') || url.pathname.endsWith('/download'))) {
    e.respondWith(
      fetch(e.request).catch(async () => {
        if (!url.searchParams.get('u') || !url.searchParams.get('sig') || !url.searchParams.get('exp')) {
          return new Response('Unauthorized', { status: 401 });
        }
        const hit = await caches.open(OFFLINE_CACHE).then((c) => c.match(e.request.url));
        return hit || new Response('Offline', { status: 503 });
      })
    );
    return;
  }

  // Never cache any /myprocloud/api/* response in the shared cache
  if (url.pathname.startsWith('/myprocloud/api/')) {
    return;
  }
  if (e.request.method !== 'GET') return;

  // Static shell assets only (no query-string user data)
  e.respondWith(
    fetch(e.request)
      .then((resp) => {
        if (resp && resp.ok && url.pathname.startsWith('/myprocloud/static/')) {
          const copy = resp.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy)).catch(() => {});
        }
        return resp;
      })
      .catch(() => caches.match(e.request))
  );
});

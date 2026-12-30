// Boss AI PWA service worker — offline shell, network-first for API, Web Share Target handler.
const CACHE = 'boss-ai-v4';
const SHARE_CACHE = 'boss-share-tmp-v1';
const SHELL = [
  '/boss/',
  '/boss/index.html',
  '/boss/kb.html',
  '/boss/vessels.html',
  '/boss/manifest.webmanifest',
  '/boss/boss-icon-180.png',
  '/boss/boss-icon-192.png',
  '/boss/boss-icon-512.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k !== CACHE && k !== SHARE_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);

  // Intercept Android/Chrome Web Share Target POST -> store temporarily in Cache API -> redirect to kb.html
  if (req.method === 'POST' && url.pathname === '/boss/share-target') {
    e.respondWith((async () => {
      try {
        const formData = await req.formData();
        const title = String(formData.get('title') || '').trim();
        const text = String(formData.get('text') || '').trim();
        const link = String(formData.get('url') || '').trim();
        const file = formData.get('media');
        const cache = await caches.open(SHARE_CACHE);

        // Clear any previous shared payload first
        await cache.delete('/boss/__shared_meta__');
        await cache.delete('/boss/__shared_file__');

        let fileMeta = null;
        if (file && typeof file === 'object' && file.size > 0) {
          const buf = await file.arrayBuffer();
          const mime = file.type || (/\.pdf$/i.test(file.name || '') ? 'application/pdf' : 'image/jpeg');
          const fname = String(file.name || (mime.includes('pdf') ? 'shared-document.pdf' : 'shared-image.jpg'));
          await cache.put('/boss/__shared_file__', new Response(buf, {
            headers: {
              'Content-Type': mime,
              'X-File-Name': encodeURIComponent(fname),
              'X-File-Size': String(file.size)
            }
          }));
          fileMeta = { name: fname, type: mime, size: file.size };
        }

        await cache.put('/boss/__shared_meta__', new Response(JSON.stringify({
          title, text, url: link, file: fileMeta, at: Date.now()
        }), { headers: { 'Content-Type': 'application/json' } }));

        return Response.redirect('/boss/kb.html?shared=1', 303);
      } catch (err) {
        return Response.redirect('/boss/kb.html?shared=err', 303);
      }
    })());
    return;
  }

  if (req.method !== 'GET') return;
  if (url.pathname.startsWith('/api/')) return; // never cache API
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).catch(() => caches.match(url.pathname === '/boss/kb.html' ? '/boss/kb.html' : '/boss/index.html')));
    return;
  }
  e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => {
    const copy = res.clone();
    caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
    return res;
  }).catch(() => hit)));
});

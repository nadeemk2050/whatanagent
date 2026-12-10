/*
 * Retired ProformaTracker origin — dismantle the old offline app shell.
 *
 * The old build registered this worker at the site root. Browsers that still have it
 * will fetch this replacement on their next update check, clear the old static caches,
 * then unregister themselves. No fetch handler is installed, so once this activates,
 * requests go straight to the network (which serves the redirect page).
 *
 * This worker must NOT touch localStorage, IndexedDB or OPFS: the business database
 * lives there and is unrelated to the static app shell.
 */
self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    try {
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key)));
    } finally {
      await self.registration.unregister();
    }
  })());
});

# Retire the old ProformaTracker Firebase site

`https://proformatrackerpro.web.app/` is retired. This folder is a tiny Firebase Hosting
deployment that replaces **only that site's static files** with a redirect to the canonical app:

```
https://whatanagent.duckdns.org/proforma/
```

## What it touches — and what it never touches

| Touched | Not touched |
| --- | --- |
| The `proformatrackerpro` Hosting site's static release | Firestore (databases, customers, proformas, invoices, BLs, containers, payments) |
| The old site's service worker (it unregisters itself) | Google Drive files and folders |
| The old site's CacheStorage (static app shell only) | Firebase Auth users, Realtime Database, Storage |
| | The canonical app on the VPS |
| | The browser's local SQLite/IndexedDB/OPFS business data |

`public/index.html` forwards the browser and explicitly clears only the old **static shell**
cache. `public/sw.js` replaces the old worker, deletes its caches and unregisters itself.
Neither file deletes `localStorage`, IndexedDB or OPFS.

## Deploy (one command)

```sh
cd deploy/proforma-redirect
npx firebase-tools deploy --only hosting --project proformatracker
```

The deploy output must say `hosting[proformatrackerpro]`. The sibling sites in the same
project (`proformatracker.web.app`, `customsclearance-tracker.web.app`) are not part of this
configuration and are not deployed.

## Verify

```sh
curl -sS https://proformatrackerpro.web.app/ | grep -i "has moved"
curl -sS -o /dev/null -w '%{http_code}\n' https://whatanagent.duckdns.org/proforma/
```

## Important

- If any other repository or CI pipeline still deploys the `proformatrackerpro` site, disable
  that deployment; otherwise the next deploy will overwrite this redirect.
- `https://containersandlots.web.app/` is **not** this site. It is a separate Firebase project
  (`easyinvoicing-b6908`) with its own Firestore data, so do not point it here — that would
  cross two different datasets.

## Rollback

Redeploy the ProformaTracker build to the `proformatrackerpro` site from the project that
owns that build. This folder contains no application code and no business data, so deleting
it changes nothing else.

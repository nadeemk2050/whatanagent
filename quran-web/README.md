# Quran Juzz — browser / PWA

The same 29 mushaf PDFs as the Android app, rendered in Chrome (or any modern
browser) with PDF.js, installable as an app, and usable fully offline.

**Live:** https://whatanagent.duckdns.org/quran/

## Why this works without rewriting anything

The pages are PDFs, so the browser can render them directly. PDF.js (vendored in
`vendor/`, no CDN) draws each page to a canvas. The index files — `data/surahs.json`,
`data/ayah-index.json`, `data/pagecounts.json` — are the same data the Android app
uses, exported once.

## Files

```
quran-web/
  index.html              shell: shelf + reader + modal
  styles.css              mobile-first, dark chrome, RTL-aware UI
  app.js                  reader: paging, zoom, bookmarks, GO TO, share, PWA
  manifest.webmanifest    install prompt, icons, standalone display
  sw.js                   shell precache + PDF runtime cache (offline)
  data/
    surahs.json           114 surahs with exact juzz/page from the PDF outlines
    ayah-index.json       exact ayah -> page map (same file as the app assets)
    pagecounts.json       pages per juzz (2093 total, juzz 29 missing)
  vendor/
    pdf.min.mjs           PDF.js 4 (self-hosted for offline)
    pdf.worker.min.mjs
  icons/                  192 + 512 launcher icons
  pdf/                    NOT in git: the 29 PDFs are served from the VPS
```

`pdf/` lives only on the server (`/opt/whatanagent/public/quran/pdf/`) because it
is 33 MB. The Android app keeps its own copy in `src/main/assets/quran/`.

## What is implemented

- Shelf of 29 juzz (juzz 29 shown disabled while its PDF is missing)
- Continuous reading across juzz boundaries
- **Right-to-left page turn always** (swipe right = next), independent of UI language
- **Vertical mode** (swipe up = next) — Menu → Reading direction
- Pinch zoom, double-tap zoom, drag to pan while zoomed
- Fit page / Fit width
- Warm screen dim, Hifz mode (hide page, tap to reveal, reveals counted)
- Bookmarks with a note (max 50, same JSON shape as the Android app), list + delete
- **GO TO**: juzz grid, searchable surah list, ayah (exact from the index, estimate
  otherwise), page number
- Share the current page as a JPEG (Web Share API, falls back to download)
- Last page remembered; screen wake lock while reading
- PWA: installable, offline shell, PDFs cached on first view, "Download all" in the menu
- UI languages: English + اردو (more to come)

## Not in this version yet

- Progress stats (streak / minutes) — present in the Android app, not here
- Coloured bookmark palette (the field is stored, the picker is not built)
- Roman Urdu / Hindi / Bangla / Arabic UI strings
- Two-page landscape spread

## Offline behaviour

- On first visit the shell (HTML, CSS, JS, data, icons, PDF.js) is precached.
- Opening a juzz caches that PDF. The menu has **Download all** for the full 29.
- The shelf footer shows how many juzz are already stored (`n/29`).
- Bump `VERSION` in `sw.js` whenever shell files change, otherwise old caches win.

## Redeploy

```bash
# shell
scp -i ~/.ssh/whatanagent_tencent quran-web/{index.html,styles.css,app.js,manifest.webmanifest,sw.js} \
    ubuntu@43.156.245.176:/opt/whatanagent/public/quran/
scp -i ~/.ssh/whatanagent_tencent -r quran-web/{data,vendor,icons} \
    ubuntu@43.156.245.176:/opt/whatanagent/public/quran/

# PDFs (only when a juzz is added or replaced)
scp -i ~/.ssh/whatanagent_tencent android-kotlin/quran/src/main/assets/quran/*.pdf \
    ubuntu@43.156.245.176:/opt/whatanagent/public/quran/pdf/
```

## When the ayah index improves

Replace `data/ayah-index.json` and re-upload that one file. GO TO → Ayah picks it
up on the next load; nothing else changes.

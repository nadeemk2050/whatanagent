# OCR data — exact ayah → page index

The mushaf PDFs carry no usable text layer, so the verse numbers printed inside the
ornamental markers were read with a vision model (Gemini). This folder keeps the raw
result so the index can be rebuilt, audited or extended without re-running the OCR.

## What the data is

`ayah_all.jsonl` — **one JSON object per mushaf page**, one page per line:

```json
{"j": 3, "p": 2, "verses": [[2, 254], [2, 255]]}
```

| field | meaning |
|---|---|
| `j` | juzz number (1–30, 29 missing) |
| `p` | **zero-based** page inside that juzz (0 = first page of the PDF) |
| `verses` | every `[surah, ayah]` number visible on that page, in reading order |

A page with no markers (cover, blank, or a long ayah that spans the whole page) is
stored as `"verses": []`. That is data, not a failure.

Coverage: **2,092 of 2,093 pages**, zero parse failures after the token fix.

## From raw data to the shipped index

```
ayah_all.jsonl
   │  build        (start page of ayah X = page of marker X−1)
   ▼
ayah-index.json  { "surahs": { "2": [[3,2], [3,2], ...] } }   one [juzz,page] per ayah
   │  align        (surah-start pages from the PDF outline + monotonic clamp)
   ▼
android-kotlin/quran/src/main/assets/ayah-index.json
quran-web/data/ayah-index.json
```

Commands (on the VPS, where the PDFs and the API key live):

```bash
python3 tools/build_ayah_index.py extract /tmp/qocr/pdf/*.pdf --out /tmp/qocr/ayah_all.jsonl
python3 tools/build_ayah_index.py build   /tmp/qocr/ayah_all.jsonl --out /tmp/qocr/ayah-index.json
node tools/align_surah_starts.mjs          # outline + monotonicity
node tools/verify_ayah_index.mjs           # gate: must print PASS
```

`extract` is resumable — pages already in the JSONL are skipped, so re-running only
retries what failed.

## Where the files live

| File | Path | Purpose |
|---|---|---|
| Raw pages | `android-kotlin/quran/tools/ocr/ayah_all.jsonl` (this folder) | source of truth for rebuilds |
| Raw pages (server) | `~/qocr-data/ayah_all.jsonl` | survives `/tmp` being wiped |
| Built index | `/tmp/qocr/ayah-index-final.json` | intermediate |
| **Shipped index** | `android-kotlin/quran/src/main/assets/ayah-index.json` | bundled in the APK |
| **Shipped index (web)** | `quran-web/data/ayah-index.json` | served to the PWA |

`/tmp` is volatile: the copies above (`tools/ocr/` and `~/qocr-data/`) are the durable ones.

## Current quality (verified, not assumed)

```
start page exact    : 103/103  (100%)   vs the PDF outline bookmarks
other mismatches    : 0
backwards jumps     : 0
page anomalies      : 21   (mostly long ayahs that span a whole page — expected)
empty surahs        : 67–77 (juzz 29 PDF is not in the bundle yet)
unmapped verses     : 431  = exactly the ayah count of surahs 67–77
```

Known-good anchors: **2:255 → Juzz 3, page 2** · **18:1 → Juzz 15, page 41** ·
**78:1 → Juzz 30, page 1**.

## What this data unlocks

- **Exact GO TO ayah** in the Android app and the web PWA (no proportional estimate).
- **Ayah-level features** later: bookmark/highlight a verse, resume at a verse, share a
  verse as an image, deep links like `#/surah/2/255`.
- **SEO pages** on the web build: one stable URL per surah/ayah reference.
- **One dataset, every client**: Android now, the browser PWA now, anything later.
- **Audit trail**: any suspicious jump can be traced back to the page it came from.

When juzz 29 arrives: drop the PDF in, re-run `extract` for it, rebuild, align, verify.
Surahs 67–77 stop being empty and the 431 unmapped verses disappear.

#!/usr/bin/env python3
"""Build an exact ayah -> page map for this Quran edition.

The PDFs are scans with no usable text layer, so the verse numbers inside the
decorative markers are read with a vision model (Gemini), then aligned against the
canonical verse sequence.

    python3 build_ayah_index.py extract <juzz.pdf> [<juzz.pdf> ...] --out /tmp/ayah.jsonl
    python3 build_ayah_index.py build /tmp/ayah.jsonl --out ayah-index.json
    python3 build_ayah_index.py report /tmp/ayah.jsonl

Extraction is resumable: pages already present in the JSONL are skipped.
"""
import base64
import json
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed

ENV = "/opt/whatanagent/.env"
MODEL = "gemini-3.8-flash"
DPI = 250
WORKERS = 4
PROMPT = (
    "Read this Quran page (Arabic with Urdu translation). Every verse ends with a decorative "
    "ornament containing its number in Arabic-Indic digits (٠١٢٣٤٥٦٧٨٩); the Urdu translation "
    "repeats it in brackets. Return JSON only, no prose:\n"
    '{"verses": [[surah, ayah], ...]}\n'
    "One pair for every verse number visible on the page, in reading order. "
    "If the page continues a surah, repeat that surah number for each verse."
)

# Canonical verse counts (surah 1..114) — used to validate and fill gaps.
AYAH_COUNTS = [
    7, 286, 200, 176, 120, 165, 206, 75, 129, 109, 123, 111, 43, 52, 99, 128, 111, 110,
    98, 135, 112, 78, 118, 64, 77, 227, 93, 88, 69, 60, 34, 30, 73, 54, 45, 83, 182, 88,
    75, 85, 54, 53, 89, 59, 37, 35, 38, 29, 18, 45, 60, 49, 62, 55, 78, 96, 29, 22, 24,
    13, 14, 11, 11, 18, 12, 12, 30, 52, 52, 44, 28, 28, 20, 56, 40, 31, 50, 40, 46, 42,
    29, 19, 36, 25, 22, 17, 19, 26, 30, 20, 15, 21, 11, 8, 8, 19, 5, 8, 8, 11, 11, 8, 3,
    9, 5, 4, 7, 3, 6, 3, 5, 4, 5, 6,
]


def salvage_pairs(text):
    """Recover [surah, ayah] pairs from a truncated or fenced model response."""
    out = []
    for a, b in re.findall(r"\[\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\]", text):
        out.append([int(a), int(b)])
    return out


def parse_verses(text):
    """Return validated pairs, or raise so the page is retried.

    Dense pages used to overflow maxOutputTokens and lose the whole answer.
    A broken JSON body still yields whatever pairs are readable, and every pair
    is range-checked against the canonical verse counts.
    """
    body = text.split("```")[1] if "```" in text else text
    if body.lstrip().startswith("json"):
        body = body.lstrip()[4:]

    pairs = None
    match = re.search(r"\{.*\}", body, re.S)
    if match:
        try:
            pairs = json.loads(match.group(0)).get("verses", [])
        except Exception:
            pairs = None
    if pairs is None:
        pairs = salvage_pairs(body)
    if not pairs:
        raise ValueError("no json: " + text[:80])

    clean = []
    for a, b in pairs:
        try:
            a, b = int(a), int(b)
        except Exception:
            continue
        if 1 <= a <= 114 and 1 <= b <= AYAH_COUNTS[a - 1]:
            clean.append([a, b])
    if not clean:
        raise ValueError("no valid pairs: " + text[:80])
    return clean


def api_key():
    with open(ENV, encoding="utf-8") as f:
        for line in f:
            if line.startswith("GEMINI_API_KEY="):
                return line.split("=", 1)[1].strip()
    raise SystemExit("GEMINI_API_KEY not found")


def read_page(path, key, tries=3):
    data = base64.b64encode(open(path, "rb").read()).decode()
    body = {
        "contents": [{"parts": [{"text": PROMPT}, {"inline_data": {"mime_type": "image/png", "data": data}}]}],
        "generationConfig": {
            "temperature": 0,
            "maxOutputTokens": 1500,
            "thinkingConfig": {"thinkingBudget": 0},
        },
    }
    url = "https://generativelanguage.googleapis.com/v1beta/models/" + MODEL + ":generateContent?key=" + key
    for attempt in range(tries):
        try:
            req = urllib.request.Request(
                url, data=json.dumps(body).encode(), headers={"content-type": "application/json"}
            )
            with urllib.request.urlopen(req, timeout=120) as r:
                out = json.loads(r.read().decode())
            text = out["candidates"][0]["content"]["parts"][0]["text"]
            return parse_verses(text)
        except Exception as exc:
            if attempt == tries - 1:
                print("  page error:", type(exc).__name__, str(exc)[:120], flush=True)
                return None
            time.sleep(1.5 * (attempt + 1))


def extract(pdfs, out_jsonl):
    key = api_key()
    done = {}
    if os.path.exists(out_jsonl):
        for line in open(out_jsonl, encoding="utf-8"):
            try:
                row = json.loads(line)
                done.setdefault(row["j"], set()).add(row["p"])
            except Exception:
                pass

    for pdf in pdfs:
        juzz = int(os.path.basename(pdf)[5:7])
        tmp = "/tmp/qocr/pages_%02d" % juzz
        shutil.rmtree(tmp, ignore_errors=True)
        os.makedirs(tmp, exist_ok=True)
        print("rendering", pdf, flush=True)
        subprocess.run(["pdftoppm", "-r", str(DPI), "-png", pdf, os.path.join(tmp, "pg")], check=True)
        files = sorted(os.listdir(tmp))
        seen = done.get(juzz, set())
        pending = [(i, os.path.join(tmp, f)) for i, f in enumerate(files) if i not in seen]
        print("  %d pages, %d already done" % (len(files), len(files) - len(pending)), flush=True)

        def work(index, path):
            return index, read_page(path, key)

        with ThreadPoolExecutor(max_workers=WORKERS) as pool:
            futures = [pool.submit(work, i, p) for i, p in pending]
            for n, fut in enumerate(as_completed(futures), 1):
                index, verses = fut.result()
                if verses is None:
                    print("  FAIL page", index, flush=True)
                    continue
                with open(out_jsonl, "a", encoding="utf-8") as fh:
                    fh.write(json.dumps({"j": juzz, "p": index, "verses": verses}) + "\n")
                if n % 20 == 0:
                    print("  %d/%d" % (n, len(pending)), flush=True)
        shutil.rmtree(tmp, ignore_errors=True)
        print("done juzz", juzz, flush=True)


def load(jsonl_path):
    rows = []
    for line in open(jsonl_path, encoding="utf-8"):
        try:
            rows.append(json.loads(line))
        except Exception:
            pass
    rows.sort(key=lambda r: (r["j"], r["p"]))
    return rows


def build(jsonl_path, out_path):
    rows = load(jsonl_path)
    if not rows:
        raise SystemExit("no rows")

    marker_page = {}
    for row in rows:
        page = (row["j"], row["p"])
        for surah, ayah in row["verses"]:
            key = (surah, ayah)
            if key not in marker_page or page < marker_page[key]:
                marker_page[key] = page

    missing = 0
    surahs = {}
    for surah in range(1, 115):
        total = AYAH_COUNTS[surah - 1]
        markers = {a: p for (s, a), p in marker_page.items() if s == surah}
        keys = sorted(markers)

        def start_page(ayah):
            """Where the verse begins: the page its previous marker ends on."""
            before = [k for k in keys if k < ayah]
            if before:
                return markers[before[-1]]
            after = [k for k in keys if k >= ayah]
            return markers[after[0]] if after else None

        pages = []
        for ayah in range(1, total + 1):
            page = start_page(ayah)
            if page is None:
                missing += 1
                pages.append(None)
            else:
                pages.append(list(page))

        if pages and pages[0] is None:
            surahs[str(surah)] = []
        else:
            fixed = []
            for p in pages:
                fixed.append(p if p is not None else fixed[-1])
            surahs[str(surah)] = fixed

    data = {"model": MODEL, "surahs": surahs}
    with open(out_path, "w", encoding="utf-8") as fh:
        json.dump(data, fh, separators=(",", ":"))
    print("wrote", out_path, "| pages:", len(rows), "| unmapped verses:", missing)


def report(jsonl_path):
    rows = load(jsonl_path)
    markers = sum(len(r["verses"]) for r in rows)
    prev = None
    bad = 0
    for r in rows:
        for pair in r["verses"]:
            cur = tuple(pair)
            if prev is not None and cur < prev:
                bad += 1
            prev = cur
    print("pages:", len(rows), "markers:", markers, "out-of-order:", bad)
    for r in rows[:3]:
        print(r["j"], r["p"], r["verses"])


def main():
    args = sys.argv[1:]
    if not args:
        raise SystemExit(__doc__)
    if args[0] == "extract":
        out = args[args.index("--out") + 1]
        extract([a for a in args[1:] if a.endswith(".pdf")], out)
    elif args[0] == "build":
        build(args[1], args[args.index("--out") + 1])
    elif args[0] == "report":
        report(args[1])
    else:
        raise SystemExit(__doc__)


if __name__ == "__main__":
    main()

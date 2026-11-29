#!/usr/bin/env node
// ============================================================================
// Normalise ayah-index.json against the PDF outline
// ============================================================================
//   node android-kotlin/quran/tools/align_surah_starts.mjs
//
// Two corrections, both safe and both needed after every rebuild:
//
//  1. Surah start pages come from the PDF's own outline bookmarks (Surahs.kt),
//     which are exact. The vision index can be one page late when a surah begins
//     at the foot of a page and the ayah-1 marker lands on the next one.
//
//  2. A marker misread with the wrong surah number can make an ayah jump
//     backwards (e.g. juzz 12 then juzz 11), which would send the reader to an
//     unrelated part of the mushaf. The sequence is clamped to stay monotonic.
// ============================================================================
import fs from 'node:fs';

const indexPath = process.argv[2] || 'android-kotlin/quran/src/main/assets/ayah-index.json';
const surahsPath = process.argv[3] || 'android-kotlin/quran/src/main/java/com/emarkaz/quran/data/Surahs.kt';

const root = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
const kt = fs.readFileSync(surahsPath, 'utf8');

const outline = new Map();
const re = /Surah\((\d+),\s*"[^"]*",\s*"[^"]*",\s*(\d+),\s*(\d+),\s*\d+\)/g;
let m;
while ((m = re.exec(kt))) outline.set(Number(m[1]), [Number(m[2]), Number(m[3])]);

let aligned = 0;
for (const [n, want] of outline) {
  const pages = root.surahs[String(n)];
  if (!Array.isArray(pages) || !pages.length) continue;
  const got = pages[0];
  if (got[0] !== want[0] || got[1] !== want[1]) {
    pages[0] = [want[0], want[1]];
    aligned++;
  }
}

let clamped = 0;
for (const pages of Object.values(root.surahs)) {
  if (!Array.isArray(pages)) continue;
  for (let i = 1; i < pages.length; i++) {
    const prev = pages[i - 1];
    const cur = pages[i];
    if (!Array.isArray(prev) || !Array.isArray(cur)) continue;
    if (cur[0] < prev[0] || (cur[0] === prev[0] && cur[1] < prev[1])) {
      pages[i] = [prev[0], prev[1]];
      clamped++;
    }
  }
}

fs.writeFileSync(indexPath, JSON.stringify(root), 'utf8');
console.log('aligned ' + aligned + ' surah start(s) with the PDF outline');
console.log('clamped ' + clamped + ' backwards page jump(s)');
console.log('written -> ' + indexPath);

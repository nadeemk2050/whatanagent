#!/usr/bin/env node
// ============================================================================
// Verify ayah-index.json against the exact Surah start pages in Surahs.kt
// ============================================================================
//   node android-kotlin/quran/tools/verify_ayah_index.mjs [index.json]
//
// Surahs.kt was generated from the PDF outline bookmarks, so its (juzz, page)
// for every Surah is exact. The ayah index is built from vision-read verse
// markers, which can misread a page. This gate compares the two:
//
//   * surah start page in the index  vs  the outline page in Surahs.kt
//   * monotonicity inside each surah (a page that goes backwards or jumps)
//
// Exit code 1 when fewer than 90% of the comparable surahs match exactly.
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';

const TEAM = 0.9;
const root = path.resolve(process.argv[2] ? path.dirname(process.argv[2]) : 'android-kotlin/quran/src/main/assets');
const indexPath = process.argv[2] || path.join(root, 'ayah-index.json');
const surahsPath = process.argv[3] || 'android-kotlin/quran/src/main/java/com/emarkaz/quran/data/Surahs.kt';

if (!fs.existsSync(indexPath)) { console.error('missing index: ' + indexPath); process.exit(2); }
if (!fs.existsSync(surahsPath)) { console.error('missing Surahs.kt: ' + surahsPath); process.exit(2); }

const index = JSON.parse(fs.readFileSync(indexPath, 'utf8')).surahs || {};
const kt = fs.readFileSync(surahsPath, 'utf8');

const outline = new Map();
const re = /Surah\((\d+),\s*"[^"]*",\s*"[^"]*",\s*(\d+),\s*(\d+),\s*\d+\)/g;
let m;
while ((m = re.exec(kt))) outline.set(Number(m[1]), [Number(m[2]), Number(m[3])]);

const cmp = (a, b) => (a[0] - b[0]) || (a[1] - b[1]);

let exact = 0, offByOne = 0, wrong = 0;
const wrongList = [];
const jumps = [];

for (const [surahStr, pages] of Object.entries(index)) {
  const n = Number(surahStr);
  if (!Array.isArray(pages) || !pages.length) continue;

  // 1) start page vs the PDF outline
  const want = outline.get(n);
  const got = pages[0];
  if (want) {
    if (got[0] === want[0] && got[1] === want[1]) exact++;
    else if (got[0] === want[0] && Math.abs(got[1] - want[1]) === 1) { offByOne++; wrongList.push([n, 'off-by-one', want, got]); }
    else { wrong++; wrongList.push([n, 'mismatch', want, got]); }
  }

  // 2) monotonic pages inside the surah
  for (let i = 1; i < pages.length; i++) {
    const prev = pages[i - 1], cur = pages[i];
    if (!Array.isArray(prev) || !Array.isArray(cur)) continue;
    if (cmp(cur, prev) < 0) jumps.push([n, i + 1, prev, cur, 'backwards']);
    else if (cur[0] === prev[0] && cur[1] - prev[1] > 1) jumps.push([n, i + 1, prev, cur, 'jump']);
  }
}

const comparable = exact + offByOne + wrong;
const rate = comparable ? exact / comparable : 0;

console.log('ayah-index          : ' + indexPath);
console.log('surahs in index     : ' + Object.keys(index).length);
console.log('surahs with outline : ' + outline.size);
console.log('start page exact    : ' + exact + '/' + comparable + '  (' + Math.round(rate * 100) + '%)');
console.log('off by one page     : ' + offByOne);
console.log('other mismatches    : ' + wrong);
console.log('page anomalies      : ' + jumps.length);

if (wrongList.length) {
  console.log('\nsurah  kind          outline      index');
  for (const [n, kind, want, got] of wrongList.slice(0, 25)) {
    console.log(String(n).padStart(5) + '  ' + kind.padEnd(13) + ' ' + JSON.stringify(want).padEnd(12) + ' ' + JSON.stringify(got));
  }
  if (wrongList.length > 25) console.log('  ... ' + (wrongList.length - 25) + ' more');
}

if (jumps.length) {
  console.log('\npage anomalies (surah, ayah, from, to):');
  for (const j of jumps.slice(0, 15)) console.log('  ' + j[0] + ' ayah ' + j[1] + '  ' + JSON.stringify(j[2]) + ' -> ' + JSON.stringify(j[3]) + '  [' + j[4] + ']');
  if (jumps.length > 15) console.log('  ... ' + (jumps.length - 15) + ' more');
}

const emptySurahs = Object.entries(index).filter(([, p]) => !p.length).map(([n]) => Number(n));
if (emptySurahs.length) console.log('\nempty surahs (no markers found): ' + emptySurahs.join(', '));

const pass = rate >= TEAM && wrong === 0;
console.log('\n' + (pass ? 'PASS' : 'FAIL') + ' - ' + (pass
  ? 'the index agrees with the PDF outline.'
  : 'fix the markers here before bundling (need >= ' + TEAM * 100 + '% exact and 0 mismatches).'));
process.exit(pass ? 0 : 1);

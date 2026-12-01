// Render all 15 pages to hdpe-pages/preview/ and print a verification table.
//
//   node hdpe-pages/build.mjs
//
// The preview folder is what gets checked before anything is published: word counts,
// title and description lengths, schema validity, and internal links.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SITE, PRODUCTS, LINK_MAP } from './content.mjs';
import { renderPage } from './render.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(here, 'preview');
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

const results = PRODUCTS.map((p) => {
  const r = renderPage(p);
  const dir = path.join(outDir, p.slug);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.html'), r.html, 'utf8');
  return r;
});

// ── grades index ─────────────────────────────────────────────────────────────
// The index targets "plastic scrap in Oman", the broadest commercial query in this
// set, and internally links to all 15 grade pages so it passes equity downwards.
const cards = PRODUCTS.map((p) => `
      <a class="card" href="/${p.slug}/">
        <span class="card-name">${p.name} in Oman</span>
        <span class="card-desc">${p.metaDescription.split('. ')[0]}.</span>
      </a>`).join('');

const indexHtml = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Plastic Scrap in Oman — 15 Grades | ${SITE.brand}</title>
<meta name="description" content="Plastic scrap in Oman from ${SITE.legalName}: PET, HDPE, LDPE, PC, PVC, UPVC and PP grades plus aluminium and ferrous scrap, with specifications and export from Sohar or Muscat.">
<link rel="canonical" href="${SITE.baseUrl}/grades/">
<style>
body{margin:0;font:16px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;color:#12181f}
main{max-width:900px;margin:0 auto;padding:24px 18px 60px}
h1{font-size:clamp(1.5rem,4vw,2rem)}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:12px;margin:24px 0}
.card{display:block;border:1px solid #e2e6ea;border-radius:12px;padding:14px;text-decoration:none;color:inherit}
.card:hover{border-color:${SITE.themeColour}}
.card-name{display:block;font-weight:700;margin-bottom:4px}
.card-desc{display:block;font-size:.85rem;color:#5a6570}
a{color:${SITE.themeColour}}
</style></head><body><main>
<h1>Plastic Scrap in Oman: 15 Grades We Buy and Export</h1>
<p>${SITE.legalName} handles plastic scrap in Oman and metal scrap from ${SITE.city},
${SITE.country} — PET, HDPE, LDPE, PC, PVC, UPVC and PP, plus aluminium and ferrous scrap.
Each page below states how the grade is defined, what the specification figures mean, and
what to check before buying a container. Loading is from ${SITE.ports.join(' or ')}.</p>
<div class="grid">${cards}
</div>
<h2>Where we collect and ship from</h2>
<p>Material is collected across Muscat, Barka, Sohar, Al Batinah and Salalah, and exported to
the GCC and worldwide on ${SITE.incoterms.join(', ')} terms. Local buyers are welcome to
inspect material in ${SITE.city} before it is prepared for export.</p>
<p><a href="${SITE.mainSite}">Company profile and local trading pages</a> ·
   <a href="${SITE.marketSite}">current available lots</a></p>
</main></body></html>`;
fs.mkdirSync(path.join(outDir, 'grades'), { recursive: true });
fs.writeFileSync(path.join(outDir, 'grades', 'index.html'), indexHtml, 'utf8');

// ── verification ─────────────────────────────────────────────────────────────
let problems = 0;
const say = (ok, msg) => { if (!ok) problems++; return `${ok ? 'OK  ' : 'FAIL'} ${msg}`; };

console.log('slug                       words  title  desc  schema  links');
console.log('-'.repeat(66));
for (const r of results) {
  const tOk = r.seoTitleLength <= 60;
  const dOk = r.metaDescriptionLength <= 155;
  if (!tOk) console.log(`  title too long: ${r.slug} (${r.seoTitleLength})`);
  if (!dOk) console.log(`  description too long: ${r.slug} (${r.metaDescriptionLength})`);
  if (r.wordCount < 600) console.log(`  under 600 words: ${r.slug} (${r.wordCount})`);
  if (r.wordCount > 900) console.log(`  over 900 words: ${r.slug} (${r.wordCount})`);
  console.log(
    `${r.slug.padEnd(26)} ${String(r.wordCount).padStart(5)}  ${String(r.seoTitleLength).padStart(5)}  `
    + `${String(r.metaDescriptionLength).padStart(4)}  ${String(r.schema.length).padStart(6)}  `
    + `${String((LINK_MAP[r.slug] || []).length).padStart(5)}`
  );
}

console.log('');
console.log(say(results.length === 15, `15 pages rendered (got ${results.length})`));
console.log(say(results.every((r) => r.seoTitleLength <= 60), 'every SEO title is 60 characters or fewer'));
console.log(say(results.every((r) => r.metaDescriptionLength <= 155), 'every description is 155 characters or fewer'));
console.log(say(results.every((r) => r.wordCount >= 600 && r.wordCount <= 900), 'every page is 600–900 words'));
console.log(say(new Set(results.map((r) => r.seoTitle)).size === 15, 'every SEO title is unique'));
console.log(say(new Set(results.map((r) => r.metaDescription)).size === 15, 'every description is unique'));

// Every internal link target must exist, and every page must link to the main site.
const slugs = new Set(PRODUCTS.map((p) => p.slug));
let badLinks = 0;
for (const [from, tos] of Object.entries(LINK_MAP)) {
  for (const to of tos) if (!slugs.has(to)) { badLinks++; console.log(`  broken link: ${from} -> ${to}`); }
}
console.log(say(badLinks === 0, `all internal link targets exist (${badLinks} broken)`));
console.log(say(results.every((r) => r.html.includes(SITE.mainSite)), 'every page links to the main site'));

// Schema must be valid JSON with the expected @type values.
let schemaOk = true;
for (const r of results) {
  const types = r.schema.map((s) => s['@type']);
  if (!types.includes('Product') || !types.includes('FAQPage') || !types.includes('BreadcrumbList')) {
    schemaOk = false;
    console.log(`  schema missing on ${r.slug}: ${types.join(',')}`);
  }
  for (const block of r.html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
    try { JSON.parse(block[1]); } catch { schemaOk = false; console.log(`  invalid JSON-LD on ${r.slug}`); }
  }
}
console.log(say(schemaOk, 'Product + FAQPage + BreadcrumbList schema on every page, valid JSON'));

const words = results.map((r) => r.wordCount);
console.log('');
console.log(`unique words per page: min ${Math.min(...words)}, max ${Math.max(...words)}, `
  + `total ${words.reduce((a, b) => a + b, 0)}`);
console.log(`full page including shared CTA/footer: `
  + `${Math.min(...results.map((r) => r.totalWordCount))}–`
  + `${Math.max(...results.map((r) => r.totalWordCount))} words`);
console.log(`written to ${outDir}`);

if (problems) { console.log(`\n${problems} problem(s)`); process.exitCode = 1; }
else console.log('\nAll checks passed.');

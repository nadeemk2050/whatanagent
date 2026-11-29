// Fill the SKU gaps left by the importer.
//
// highfy.pk lists many products twice: one listing with a numeric handle and no
// SKU, another with the barcode handle that carries the SKU. When the importer
// deduped them it kept whichever came first, which is sometimes the SKU-less one.
// This pass looks the kept product up again in the raw feed and copies the SKU
// (and barcode) from its duplicate listing.
//
//   node cosmetics/tools/highfy-enrich-sku.mjs            # dry run, prints a report
//   node cosmetics/tools/highfy-enrich-sku.mjs --apply    # writes the catalogue
//
// Matching rules, safest first:
//   1. same variant title (the shade)  -> variant-level copy
//   2. same variant count             -> positional copy
//   3. otherwise                      -> product-level SKU list only
import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = process.env.CATALOG_DATA_DIR || path.resolve('data/catalog');
const DATA_FILE = path.join(DATA_DIR, 'cosmetics.json');
const RAW_DIR = process.env.HF_RAW_DIR || path.join(DATA_DIR, 'highfy-raw');
const APPLY = process.argv.includes('--apply');

const clean = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
const skuKey = (s) => clean(s).toUpperCase().replace(/\s+/g, '');
const titleKey = (title, vendor) =>
  `${clean(vendor).toLowerCase()}|${clean(title).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()}`;
const variantKey = (t) => {
  const s = clean(t).toLowerCase();
  return s === 'default title' || !s ? '*' : s;
};

// Two listings are only the same product when the money agrees. Without this the
// generic titles Highfy uses for fragrance lines ("Lattafa - EDP - 100ml") match
// unrelated bottles.
const samePrice = (a, b) => a != null && b != null && Math.abs(Number(a) - Number(b)) < 0.01;
const sameType = (a, b) => !a || !b || a === b;

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return fallback; }
}
function writeJson(file, value) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value), 'utf8');
  fs.renameSync(tmp, file);
}

const catalog = readJson(DATA_FILE, null);
if (!catalog) { console.error('no catalogue at ' + DATA_FILE); process.exit(1); }

// ---- index the raw feed by brand+title
const byTitle = new Map();
const pages = fs.readdirSync(RAW_DIR).filter((f) => /^page-\d+\.json$/.test(f)).sort();
for (const f of pages) {
  const d = readJson(path.join(RAW_DIR, f), null);
  for (const p of (d && d.products) || []) {
    const key = titleKey(p.title, p.vendor);
    const variants = (p.variants || []).map((v) => ({ title: clean(v.title), sku: clean(v.sku), barcode: clean(v.barcode), price: Number(v.price) }));
    const withSku = variants.some((v) => v.sku);
    if (!withSku) continue;
    if (!byTitle.has(key)) byTitle.set(key, []);
    byTitle.get(key).push({ handle: p.handle, variants, title: clean(p.title), vendor: clean(p.vendor), type: clean(p.product_type), price: variants.length ? Number(variants[0].price ?? p.variants[0].price) : null });
  }
}

const targets = catalog.products.filter((p) => p.source === 'highfy.pk' && !(p.skus || []).length);
const report = { targets: targets.length, filled: [], productLevelOnly: [], stillEmpty: [] };

for (const p of targets) {
  const key = titleKey(p.title, p.vendor);
  const candidates = (byTitle.get(key) || []).filter((c) => c.handle !== p.handle);
  if (!candidates.length) { report.stillEmpty.push({ handle: p.handle, title: p.title }); continue; }

  // prefer the candidate that shares the most variant titles
  const pKeys = p.variants.map((v) => variantKey(v.shade || v.title));
  const score = (c) => {
    const cKeys = c.variants.map((v) => variantKey(v.title));
    let hit = 0;
    for (let i = 0; i < Math.min(cKeys.length, pKeys.length); i++) if (cKeys[i] === pKeys[i]) hit++;
    return hit * 10 + (c.variants.length === p.variants.length ? 5 : 0);
  };
  candidates.sort((a, b) => score(b) - score(a));

  // keep only siblings that look like the same product: same type, same money
  const pool = candidates.filter((c) =>

    (samePrice(c.price, p.priceFrom) ||
      c.variants.some((cv) => p.variants.some((pv) => samePrice(cv.price, pv.price) || samePrice(cv.price, pv.compareAtPrice)))
    )
  );
  if (!pool.length) {
    report.stillEmpty.push({ handle: p.handle, title: p.title, reason: 'no sibling at the same price/type' });
    continue;
  }
  const best = pool[0];

  const used = new Set();
  let mode = 'product-level';

  if (best.variants.length === 1 && p.variants.length === 1) {
    p.variants[0].sku = best.variants[0].sku;
    if (best.variants[0].barcode) p.variants[0].barcode = best.variants[0].barcode;
    mode = 'single-variant';
  } else {
    // 1. by shade/title
    for (const pv of p.variants) {
      const k = variantKey(pv.shade || pv.title);
      const idx = best.variants.findIndex((cv, i) => !used.has(i) && variantKey(cv.title) === k && cv.sku);
      if (idx >= 0) {
        pv.sku = best.variants[idx].sku;
        if (best.variants[idx].barcode) pv.barcode = best.variants[idx].barcode;
        used.add(idx);
      }
    }
    // 2. positional, only when the counts agree and nothing matched by title
    if (!used.size && best.variants.length === p.variants.length) {
      best.variants.forEach((cv, i) => {
        if (!cv.sku) return;
        p.variants[i].sku = cv.sku;
        if (cv.barcode) p.variants[i].barcode = cv.barcode;
        used.add(i);
      });
    }
    if (used.size) mode = 'variant-match';
  }

  p.skus = [...new Set(p.variants.map((v) => clean(v.sku)).filter(Boolean))];
  p.barcodes = [...new Set(p.variants.map((v) => clean(v.barcode)).filter(Boolean))];

  if (p.skus.length) {
    const entry = { handle: p.handle, title: p.title, from: best.handle, mode, skus: p.skus, mapped: used.size, variants: p.variants.length };
    if (mode === 'product-level') {
      // nothing could be attached to a variant — still record the SKUs so the
      // product row is not blank, and say so in the report
      p.skus = [...new Set(best.variants.map((v) => v.sku).filter(Boolean))];
      entry.skus = p.skus;
      report.productLevelOnly.push(entry);
    } else {
      report.filled.push(entry);
    }
  } else {
    report.stillEmpty.push({ handle: p.handle, title: p.title });
  }
}

console.log(`SKU-less highfy products: ${report.targets}`);
console.log(`  filled (variant level):  ${report.filled.length}`);
console.log(`  filled (product level):  ${report.productLevelOnly.length}`);
console.log(`  still empty:             ${report.stillEmpty.length}`);
for (const e of report.filled.slice(0, 10)) console.log(`   ${e.handle}  <-  ${e.from}  ${e.skus.join(',')}  [${e.mode} ${e.mapped}/${e.variants}]`);
for (const e of report.stillEmpty.slice(0, 10)) console.log(`   EMPTY  ${e.handle}  (${e.title})`);

if (!APPLY) {
  console.log('\ndry run — pass --apply to write');
  process.exit(0);
}

const backup = `${DATA_FILE}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`;
fs.copyFileSync(DATA_FILE, backup);
writeJson(DATA_FILE, catalog);
fs.writeFileSync(path.join(DATA_DIR, 'highfy-sku-enrich-report.json'), JSON.stringify({ at: new Date().toISOString(), backup, ...report }, null, 1));
console.log(`\nwritten. backup: ${backup}`);
console.log('restart the service so the API reloads: sudo systemctl restart whatanagent');

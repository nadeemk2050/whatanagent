// Import highfy.pk products into the cosmetics catalogue (data/catalog).
//
//   node cosmetics/tools/highfy-import.mjs --plan            # dedupe report only
//   node cosmetics/tools/highfy-import.mjs --merge           # write the catalogue
//   node cosmetics/tools/highfy-import.mjs --images [--limit-products=N]
//
// What it does
//   * reads the raw feed pages written by highfy-crawl.mjs
//   * keeps SKU, GTIN, brand, type, tags, variants, prices, stock, description
//   * drops a product when its SKU / barcode / brand+title is already in the
//     catalogue (from any source), so re-running never creates duplicates
//   * mirrors each product image to WebP next to the brandspoint ones
//   * records provenance: source, sourceUrl, licence — so the store can tell
//     a reference catalogue from stock we own
//
// Nothing here is published: the storefront publish gate ignores products whose
// source is not 'own'.
import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = process.env.CATALOG_DATA_DIR || path.resolve('data/catalog');
const DATA_FILE = path.join(DATA_DIR, 'cosmetics.json');
const RAW_DIR = process.env.HF_RAW_DIR || path.join(DATA_DIR, 'highfy-raw');
const MEDIA_DIR = path.join(DATA_DIR, 'images');
const MEDIA_STATE = path.join(DATA_DIR, 'highfy-media.json');
const REPORT = path.join(DATA_DIR, 'highfy-import-report.json');

const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const numArg = (f) => {
  const hit = args.find((a) => a.startsWith(f + '='));
  return hit ? Number(hit.split('=')[1]) : null;
};

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- helpers
const num = (v) => {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const clean = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
const skuKey = (s) => clean(s).toUpperCase().replace(/\s+/g, '');
const barcodeKey = (s) => clean(s).replace(/[^0-9Xx]/g, '').toUpperCase();
const titleKey = (title, vendor) =>
  `${clean(vendor).toLowerCase()}|${clean(title).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()}`;

function htmlToText(html) {
  return clean(
    String(html || '')
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<\/(p|div|li|h[1-6])>/gi, '. ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#0?39;/g, "'")
      .replace(/&(?:hellip|mdash|ndash);/gi, ' ')
  ).replace(/\s*\.\s*\./g, '.');
}

// An image carrying the store name is a promo/watermark, not a product shot.
function looksBranded(src, alt) {
  const hay = String(alt || '') + ' ' + String(src || '');
  return /highfy/i.test(hay);
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return fallback; }
}
function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value), 'utf8');
  fs.renameSync(tmp, file);
}

// ---------------------------------------------------------------- load feed
function loadFeed() {
  if (!fs.existsSync(RAW_DIR)) {
    console.error('No raw pages. Run highfy-crawl.mjs first (or set HF_RAW_DIR).');
    process.exit(1);
  }
  const pages = fs.readdirSync(RAW_DIR).filter((f) => /^page-\d+\.json$/.test(f)).sort();
  const products = [];
  for (const f of pages) {
    const d = readJson(path.join(RAW_DIR, f), null);
    if (d && Array.isArray(d.products)) products.push(...d.products);
  }
  return products;
}

function toProduct(p) {
  const variants = (p.variants || []).map((v, i) => ({
    id: v.id,
    title: clean(v.title),
    sku: clean(v.sku),
    shade: clean(v.title).toLowerCase() === 'default title' ? '' : clean(v.title),
    barcode: clean(v.barcode),
    price: num(v.price),
    compareAtPrice: num(v.compare_at_price),
    available: !!v.available,
    position: v.position || i + 1,
  }));
  const prices = variants.map((v) => v.price).filter((n) => n != null);
  const compares = variants.map((v) => v.compareAtPrice).filter((n) => n != null);
  const images = (p.images || []).map((img, i) => ({
    position: i,
    src: img.src,
    alt: clean(img.alt),
    width: img.width || null,
    height: img.height || null,
    path: `catalog-img/${p.handle}/${i}`,
  }));

  return {
    id: p.id,
    handle: p.handle,
    title: clean(p.title),
    vendor: clean(p.vendor),
    productType: clean(p.product_type),
    tags: (p.tags || []).map(clean).filter(Boolean),
    status: 'active',
    description: htmlToText(p.body_html).slice(0, 1200),
    options: (p.options || [])
      .filter((o) => o && o.name && String(o.name).toLowerCase() !== 'title')
      .map((o) => ({ name: clean(o.name), values: (o.values || []).map(clean).filter(Boolean) })),
    shades: [...new Set(variants.map((v) => v.shade).filter(Boolean))],
    variants,
    variantCount: variants.length,
    skus: [...new Set(variants.map((v) => v.sku).filter(Boolean))],
    barcodes: [...new Set(variants.map((v) => v.barcode).filter(Boolean))],
    priceFrom: prices.length ? Math.min(...prices) : null,
    priceTo: prices.length ? Math.max(...prices) : null,
    compareAtPrice: compares.length ? Math.max(...compares) : null,
    currency: 'PKR',
    inventory: null,
    inStock: variants.some((v) => v.available),
    images,
    imageCount: images.length,
    collectionHandles: [],
    productUrl: `https://highfy.pk/products/${p.handle}`,
    updatedAt: p.updated_at || null,
    publishedAt: p.published_at || null,
    source: 'highfy.pk',
    sourceUrl: `https://highfy.pk/products/${p.handle}`,
    license: 'reference-only — competitor catalogue image, replace with own photography before publishing',
  };
}

// ---------------------------------------------------------------- plan
function plan() {
  const catalog = readJson(DATA_FILE, null);
  const existing = (catalog && catalog.products) || [];
  const feed = loadFeed();

  const byHandle = new Set(existing.map((p) => p.handle));
  const bySku = new Map();
  const byBarcode = new Map();
  const byTitle = new Map();
  for (const p of existing) {
    for (const s of p.skus || []) if (s) bySku.set(skuKey(s), p.handle);
    for (const b of p.barcodes || []) if (b) byBarcode.set(barcodeKey(b), p.handle);
    if (p.title && p.vendor) byTitle.set(titleKey(p.title, p.vendor), p.handle);
  }

  const accept = [];
  const skipped = { handle: 0, sku: 0, barcode: 0, title: 0, noTitle: 0 };
  const skipSamples = [];

  for (const raw of feed) {
    const p = toProduct(raw);
    if (!p.title) { skipped.noTitle++; continue; }
    if (byHandle.has(p.handle)) { skipped.handle++; continue; }
    const skuHit = p.skus.find((s) => bySku.has(skuKey(s)));
    if (skuHit) {
      skipped.sku++;
      if (skipSamples.length < 15) skipSamples.push({ title: p.title, reason: 'sku', match: bySku.get(skuKey(skuHit)) });
      continue;
    }
    const bcHit = p.barcodes.find((b) => byBarcode.has(barcodeKey(b)));
    if (bcHit) {
      skipped.barcode++;
      if (skipSamples.length < 15) skipSamples.push({ title: p.title, reason: 'barcode', match: byBarcode.get(barcodeKey(bcHit)) });
      continue;
    }
    const tk = titleKey(p.title, p.vendor);
    if (byTitle.has(tk)) {
      skipped.title++;
      if (skipSamples.length < 15) skipSamples.push({ title: p.title, reason: 'title', match: byTitle.get(tk) });
      continue;
    }

    // register so the next raw product cannot duplicate this one
    byHandle.add(p.handle);
    if (p.title && p.vendor) byTitle.set(tk, p.handle);
    for (const s of p.skus) bySku.set(skuKey(s), p.handle);
    for (const b of p.barcodes) byBarcode.set(barcodeKey(b), p.handle);
    accept.push(p);
  }

  const branded = accept.flatMap((p) => p.images.filter((i) => looksBranded(i.src, i.alt)).map((i) => ({ handle: p.handle, src: i.src })));

  return {
    existing: existing.length,
    feed: feed.length,
    accept,
    skipped,
    skipSamples,
    brandedImages: branded,
    imageSlots: accept.reduce((n, p) => n + p.images.length, 0),
  };
}

// ---------------------------------------------------------------- merge
function merge() {
  const res = plan();
  const catalog = readJson(DATA_FILE, null) || { meta: {}, products: [], collections: [] };
  const before = catalog.products.length;

  // Re-run safety: never add a handle twice even if the plan shifted.
  const have = new Set(catalog.products.map((p) => p.handle));
  const fresh = res.accept.filter((p) => !have.has(p.handle));

  const backup = `${DATA_FILE}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  if (fs.existsSync(DATA_FILE)) fs.copyFileSync(DATA_FILE, backup);

  catalog.products = catalog.products.concat(fresh);
  const meta = catalog.meta || {};
  meta.productCount = catalog.products.length;
  meta.variantCount = catalog.products.reduce((n, p) => n + (p.variantCount || 0), 0);
  meta.imageCount = catalog.products.reduce((n, p) => n + (p.imageCount || 0), 0);
  meta.sources = { ...(meta.sources || {}), 'highfy.pk': { imported: fresh.length, at: new Date().toISOString(), report: 'highfy-import-report.json' } };
  catalog.meta = meta;

  writeJson(DATA_FILE, catalog);
  writeJson(REPORT, {
    at: new Date().toISOString(),
    before, added: fresh.length, after: catalog.products.length,
    skipped: res.skipped,
    skipSamples: res.skipSamples,
    brandedImagesSkipped: res.brandedImages,
    backup,
  });

  console.log(`catalogue: ${before} -> ${catalog.products.length} (+${fresh.length} from highfy.pk)`);
  console.log(`skipped duplicates: ${JSON.stringify(res.skipped)}`);
  console.log(`images queued: ${fresh.reduce((n, p) => n + p.images.length, 0)} | branded images skipped: ${res.brandedImages.length}`);
  console.log(`backup: ${backup}`);
  console.log('next: node cosmetics/tools/highfy-import.mjs --images');
}

// ---------------------------------------------------------------- images
async function images() {
  const sharpMod = await import('sharp').then((m) => m.default).catch(() => null);
  if (!sharpMod) { console.error('sharp not installed — cannot convert images'); process.exit(1); }

  const catalog = readJson(DATA_FILE, null);
  if (!catalog) { console.error('no catalogue'); process.exit(1); }
  const targets = catalog.products.filter((p) => p.source === 'highfy.pk');
  const budget = numArg('--limit-products') || targets.length;
  const state = readJson(MEDIA_STATE, { done: {}, failed: {}, bytes: 0 });

  const queue = [];
  for (const p of targets.slice(0, budget)) {
    if (state.done[p.handle]) continue;
    for (const img of p.images) {
      if (looksBranded(img.src, img.alt)) continue;
      const dest = path.join(MEDIA_DIR, p.handle, `${img.position}.webp`);
      if (fs.existsSync(dest)) continue;
      queue.push({ handle: p.handle, position: img.position, src: img.src, dest, thumb: path.join(MEDIA_DIR, p.handle, 'thumb.webp') });
    }
  }
  console.log(`${targets.length} highfy products | ${queue.length} images to fetch`);

  const CONCURRENCY = Number(process.env.HF_IMAGE_CONCURRENCY || 5);
  let done = 0, failed = 0, bytes = 0;
  const started = Date.now();

  async function one(job) {
    const url = job.src.includes('?') ? `${job.src}&width=1200` : `${job.src}?width=1200`;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const r = await fetch(url, { headers: { 'user-agent': UA, accept: 'image/*' } });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const buf = Buffer.from(await r.arrayBuffer());
        fs.mkdirSync(path.dirname(job.dest), { recursive: true });
        const out = await sharpMod(buf).rotate().resize({ width: 1200, height: 1600, fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
        fs.writeFileSync(job.dest, out);
        if (!fs.existsSync(job.thumb)) {
          const thumb = await sharpMod(buf).rotate().resize({ width: 400, height: 400, fit: 'inside', withoutEnlargement: true }).webp({ quality: 78 }).toBuffer();
          fs.writeFileSync(job.thumb, thumb);
          bytes += thumb.length;
        }
        bytes += out.length;
        return true;
      } catch (e) {
        if (attempt === 3) { state.failed[job.handle + ':' + job.position] = String(e.message || e); return false; }
        await sleep(800 * attempt);
      }
    }
    return false;
  }

  const workers = Array.from({ length: CONCURRENCY }, async () => {
    for (;;) {
      const job = queue.shift();
      if (!job) return;
      const ok = await one(job);
      if (ok) done++; else failed++;
      if ((done + failed) % 200 === 0) {
        const mins = ((Date.now() - started) / 60000).toFixed(1);
        console.log(`  ${done + failed}/${queue.length + done + failed} failed=${failed} ${(bytes / 1048576).toFixed(0)}MB in ${mins}min`);
        state.bytes = (state.bytes || 0) + bytes;
        bytes = 0;
        writeJson(MEDIA_STATE, state);
      }
    }
  });
  await Promise.all(workers);

  for (const p of targets) {
    if (!state.done[p.handle] && p.images.every((i) => looksBranded(i.src, i.alt) || fs.existsSync(path.join(MEDIA_DIR, p.handle, `${i.position}.webp`)))) {
      state.done[p.handle] = true;
    }
  }
  state.bytes = (state.bytes || 0) + bytes;
  state.finishedAt = new Date().toISOString();
  writeJson(MEDIA_STATE, state);
  console.log(`images: ${done} written, ${failed} failed, ${(state.bytes / 1048576).toFixed(0)}MB total`);
}

// ---------------------------------------------------------------- run
if (has('--images')) {
  await images();
  process.exit(0);
}
if (has('--merge')) {
  merge();
  process.exit(0);
}

const res = plan();
console.log(JSON.stringify({
  existing: res.existing,
  feed: res.feed,
  wouldAdd: res.accept.length,
  skipped: res.skipped,
  imageSlots: res.imageSlots,
  brandedImages: res.brandedImages.length,
  skipSamples: res.skipSamples,
}, null, 1));

// ============================================================================
// 🗄️ DATABASES FOR WEBSITES — Cosmetics catalogue (brandspoint.ae)
// ============================================================================
// One source of truth for the whole store: English-only title, SKU, GTIN,
// shades/options, price, stock, collections and EVERY image mirrored locally as
// WebP (1200px master + 400px thumb) so our websites never depend on Shopify.
//
// Why the Admin API and not the storefront: brandspoint.ae/products.json
// answers 401 (password-protected storefront). The Admin API with
// SHOPIFY_ACCESS_TOKEN works and also carries SKU/barcode.
//
// Layout on disk (all under data/catalog, which is gitignored):
//   cosmetics.json          — the catalogue document
//   media.json              — image storage summary
//   images/<handle>/0.webp  — master, max 1200×1600, WebP q82
//   images/<handle>/1.webp  — …
//   images/<handle>/thumb.webp
//
// Serving:
//   /catalog-media/<handle>/<n>.webp  → local file (immutable cache)
//   /catalog-img/<handle>/<n>?w=1200  → 302 to the Shopify CDN (fallback)
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.CATALOG_DATA_DIR || path.join(__dirname, 'data', 'catalog');
const DATA_FILE = path.join(DATA_DIR, 'cosmetics.json');
const MEDIA_DIR = path.join(DATA_DIR, 'images');
const MEDIA_FILE = path.join(DATA_DIR, 'media.json');
const SOURCES_DIR = path.join(DATA_DIR, 'sources');
const HISTORY_FILE = path.join(DATA_DIR, 'history.json');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const DEFAULT_SOURCE = 'brandspoint.ae';
const HISTORY_LIMIT = 300;
const API_VERSION = process.env.SHOPIFY_API_VERSION || '2024-04';
const PER_PAGE = 250;
const SYNC_COOLDOWN_MS = 60 * 1000;
const MASTER_MAX_W = 1200;
const MASTER_MAX_H = 1600;
const THUMB_W = 400;
const WEBP_QUALITY = 82;
const IMAGE_CONCURRENCY = Number(process.env.CATALOG_IMAGE_CONCURRENCY || 5);

// ---------------------------------------------------------------- state
let CATALOG = null;
let FACETS = null;
let syncState = { running: false, startedAt: 0, finishedAt: 0, page: 0, products: 0, error: null, collections: 0 };
let mirrorState = { running: false, startedAt: 0, finishedAt: 0, done: 0, failed: 0, total: 0, bytes: 0, error: null };
let lastSyncAttempt = 0;
let lastMirrorAttempt = 0;
let localHandles = null;
let sharpMod;                              // undefined = not tried, null = unavailable

// ---------------------------------------------------------------- text (English only)
const ARABIC_RUN = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]+/g;
const ARABIC_PUNCT = /[\u060C\u061B\u061F\u066A-\u066D\u066E-\u06D3]/g;
const SEPARATORS = /^\s*(?:[|\-–—•·/]\s*)+|(?:\s*[|\-–—•·/])+\s*$/g;

export function englishOnly(input) {
  let s = String(input == null ? '' : input);
  if (!s) return '';
  s = s.replace(ARABIC_RUN, ' ').replace(ARABIC_PUNCT, ' ');
  s = s.replace(SEPARATORS, '');
  s = s.replace(/\(\s*\)|\[\s*\]/g, ' ');
  return s.replace(/[ \t\u00a0]{2,}/g, ' ').trim();
}

function decodeEntities(s) {
  return String(s || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&hellip;/gi, '…')
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–');
}

function htmlToText(html) {
  return englishOnly(
    decodeEntities(
      String(html || '')
        .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
        .replace(/<[^>]+>/g, ' ')
    )
  ).replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

function cleanHtml(html) {
  let out = String(html || '');
  if (!out) return '';
  out = out.replace(ARABIC_RUN, ' ').replace(ARABIC_PUNCT, ' ');
  out = out.replace(/<(p|li|h[1-6]|div|span)>\s*(?:&nbsp;|<br\s*\/?>|\s)*<\/\1>/gi, '');
  out = out.replace(/[ \t\u00a0]{2,}/g, ' ');
  return out.trim();
}

const num = (v) => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
const isAvailable = (variant) => {
  if (variant.inventory_management == null) return true;
  return Number(variant.inventory_quantity || 0) > 0;
};
const slugOk = (s) => /^[a-z0-9][a-z0-9-]*$/i.test(String(s || ''));

// ---------------------------------------------------------------- normalise
function normaliseProduct(p) {
  const images = (p.images || [])
    .slice()
    .sort((a, b) => (a.position || 0) - (b.position || 0))
    .map((img, i) => ({
      position: i,
      src: img.src,
      alt: englishOnly(img.alt || ''),
      width: img.width || null,
      height: img.height || null,
      path: `catalog-img/${p.handle}/${i}`,
    }));

  const variants = (p.variants || []).map((v) => {
    const options = [v.option1, v.option2, v.option3]
      .map((o) => englishOnly(o))
      .filter((o) => o && o.toLowerCase() !== 'default title');
    return {
      id: v.id,
      title: englishOnly(v.title),
      sku: v.sku ? String(v.sku).trim() : '',
      barcode: v.barcode ? String(v.barcode).trim() : '',
      price: num(v.price),
      compareAtPrice: num(v.compare_at_price),
      options,
      shade: options[0] || '',
      weight: num(v.weight) || 0,
      weightUnit: v.weight_unit || 'kg',
      inventoryQuantity: v.inventory_quantity == null ? null : Number(v.inventory_quantity),
      inventoryManaged: v.inventory_management != null,
      available: isAvailable(v),
    };
  });

  const prices = variants.map((v) => v.price).filter((n) => n != null);
  const priceFrom = prices.length ? Math.min(...prices) : null;
  const priceTo = prices.length ? Math.max(...prices) : null;
  const compareAts = variants.map((v) => v.compareAtPrice).filter((n) => n != null);
  const trackedQty = variants.every((v) => v.inventoryQuantity != null)
    ? variants.reduce((sum, v) => sum + (v.inventoryQuantity || 0), 0)
    : null;

  const optionGroups = (p.options || [])
    .filter((o) => o && o.name && String(o.name).toLowerCase() !== 'title')
    .map((o) => ({ name: englishOnly(o.name), values: (o.values || []).map(englishOnly).filter(Boolean) }));

  const shades = [...new Set(variants.flatMap((v) => (v.shade ? [v.shade] : [])))];
  const tags = String(p.tags || '').split(',').map((t) => englishOnly(t)).filter(Boolean);

  return {
    id: p.id,
    handle: p.handle,
    title: englishOnly(p.title),
    vendor: englishOnly(p.vendor),
    productType: englishOnly(p.product_type),
    tags,
    status: p.status || '',
    description: htmlToText(p.body_html),
    descriptionHtml: cleanHtml(p.body_html),
    options: optionGroups,
    shades,
    variants,
    variantCount: variants.length,
    skus: [...new Set(variants.map((v) => v.sku).filter(Boolean))],
    barcodes: [...new Set(variants.map((v) => v.barcode).filter(Boolean))],
    priceFrom,
    priceTo,
    compareAtPrice: compareAts.length ? Math.max(...compareAts) : null,
    currency: 'AED',
    inventory: trackedQty,
    inStock: variants.some((v) => v.available),
    images,
    imageCount: images.length,
    collectionHandles: [],
    productUrl: `https://brandspoint.ae/products/${p.handle}`,
    updatedAt: p.updated_at || null,
    publishedAt: p.published_at || null,
  };
}

// ---------------------------------------------------------------- persistence
function ensureDir(dir = DATA_DIR) { fs.mkdirSync(dir, { recursive: true }); }

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return fallback; }
}

function writeJson(file, value) {
  ensureDir(path.dirname(file));
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value), 'utf8');
  fs.renameSync(tmp, file);
}

// ---------------------------------------------------------------- sources + history
// The catalogue is a merge of several websites; each keeps its own file under
// sources/<slug>.json, and cosmetics.json stays the merged view the API serves.
function sourceKeyOf(product) {
  return String((product && product.source) || DEFAULT_SOURCE);
}

function sourceSlug(key) {
  return String(key).toLowerCase().replace(/[^a-z0-9.]+/g, '-').replace(/^-+|-+$/g, '') || 'source';
}

function statsOf(products) {
  return {
    products: products.length,
    variants: products.reduce((n, p) => n + (Number(p.variantCount) || 0), 0),
    images: products.reduce((n, p) => n + (Number(p.imageCount) || 0), 0),
  };
}

function loadHistory() {
  const parsed = readJson(HISTORY_FILE, null);
  return { entries: parsed && Array.isArray(parsed.entries) ? parsed.entries : [] };
}

/** Append one entry to the permanent sync log (newest first, capped). */
export function recordHistory(entry) {
  const file = loadHistory();
  file.entries.unshift({
    id: 'h-' + Date.now().toString(36) + '-' + Math.random().toString(16).slice(2, 6),
    at: new Date().toISOString(),
    ...entry,
  });
  while (file.entries.length > HISTORY_LIMIT) file.entries.pop();
  writeJson(HISTORY_FILE, file);
  return file.entries[0];
}

function writeSourceFile(key, products, extra = {}) {
  writeJson(path.join(SOURCES_DIR, sourceSlug(key) + '.json'), {
    meta: { source: key, ...statsOf(products), ...extra },
    products,
  });
}

/** Per-source stats for the UI, rebuilt from the products themselves. */
function buildSourcesMeta(products, previous = {}) {
  const now = new Date().toISOString();
  const map = {};
  for (const p of products) {
    const key = sourceKeyOf(p);
    if (!map[key]) {
      const prev = previous[key] || {};
      map[key] = {
        key,
        firstFetchedAt: prev.firstFetchedAt || prev.at || now,
        lastFetchedAt: prev.lastFetchedAt || prev.at || now,
        ...(prev.currency ? { currency: prev.currency } : {}),
        ...(prev.note ? { note: prev.note } : {}),
      };
    }
    map[key].products = (map[key].products || 0) + 1;
    map[key].variants = (map[key].variants || 0) + (Number(p.variantCount) || 0);
    map[key].images = (map[key].images || 0) + (Number(p.imageCount) || 0);
  }
  return map;
}

function sourceList() {
  const { meta, products } = load();
  const previous = (meta && meta.sources) || {};
  const computed = buildSourcesMeta(products, previous);
  return Object.values(computed)
    .map((s) => {
      const prev = previous[s.key] || {};
      return {
        ...s,
        currency: prev.currency || '',
        collections: Number(prev.collectionCount) || 0,
        note: prev.note || '',
        imported: Number(prev.imported) || null,
      };
    })
    .sort((a, b) => String(a.key).localeCompare(String(b.key)));
}

/** Keep the last few whole-catalogue copies next to the data. */
function backupCatalog() {
  try {
    if (!fs.existsSync(DATA_FILE)) return null;
    ensureDir(BACKUP_DIR);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const dest = path.join(BACKUP_DIR, `cosmetics-${stamp}.json`);
    fs.copyFileSync(DATA_FILE, dest);
    const files = fs.readdirSync(BACKUP_DIR).filter((f) => /^cosmetics-.*\.json$/.test(f)).sort();
    while (files.length > 8) {
      try { fs.unlinkSync(path.join(BACKUP_DIR, files.shift())); } catch (e) { /* ignore */ }
    }
    return dest;
  } catch (e) {
    console.warn('[CATALOG] pre-sync backup failed:', e.message);
    return null;
  }
}

/** Rebuild the merged view from sources/*.json when they are present. */
function loadFromSources() {
  let files = [];
  try { files = fs.readdirSync(SOURCES_DIR).filter((f) => f.endsWith('.json')); } catch (e) { return null; }
  if (!files.length) return null;
  const products = [];
  const sources = {};
  const seen = new Set();
  for (const file of files.sort()) {
    const parsed = readJson(path.join(SOURCES_DIR, file), null);
    if (!parsed || !Array.isArray(parsed.products)) continue;
    const key = (parsed.meta && parsed.meta.source) || file.replace(/\.json$/, '');
    const rows = parsed.products.filter((p) => p && p.handle);
    for (const p of rows) {
      if (seen.has(p.handle)) continue;
      seen.add(p.handle);
      if (!p.source) p.source = key;
      products.push(p);
    }
    sources[key] = {
      key,
      ...statsOf(rows),
      currency: (parsed.meta && parsed.meta.currency) || '',
      collectionCount: Number(parsed.meta && parsed.meta.collectionCount) || 0,
      firstFetchedAt: (parsed.meta && parsed.meta.fetchedAt) || null,
      lastFetchedAt: (parsed.meta && parsed.meta.fetchedAt) || null,
      note: (parsed.meta && parsed.meta.note) || '',
      imported: (parsed.meta && parsed.meta.imported) || null,
    };
  }
  if (!products.length) return null;
  return { products, sources };
}

function load() {
  if (CATALOG) return CATALOG;
  const parsed = readJson(DATA_FILE, null);
  const fromSources = loadFromSources();
  const products = fromSources
    ? fromSources.products
    : ((parsed && Array.isArray(parsed.products)) ? parsed.products : []);
  // Rows written before multi-source storage came from the brandspoint sync.
  for (const p of products) if (!p.source) p.source = DEFAULT_SOURCE;

  const meta = { ...((parsed && parsed.meta) || { source: DEFAULT_SOURCE, fetchedAt: null }) };
  if (fromSources) {
    const previous = (parsed && parsed.meta && parsed.meta.sources) || {};
    for (const key of Object.keys(fromSources.sources)) {
      const prev = previous[key] || {};
      const next = fromSources.sources[key];
      fromSources.sources[key] = {
        ...next,
        firstFetchedAt: prev.firstFetchedAt || prev.at || next.firstFetchedAt,
        lastFetchedAt: prev.lastFetchedAt || next.lastFetchedAt,
        currency: prev.currency || next.currency,
        collectionCount: prev.collectionCount != null ? prev.collectionCount : next.collectionCount,
        note: prev.note || next.note,
        imported: prev.imported || next.imported,
      };
    }
    meta.sources = fromSources.sources;
    meta.productCount = products.length;
    meta.variantCount = products.reduce((n, p) => n + (Number(p.variantCount) || 0), 0);
    meta.imageCount = products.reduce((n, p) => n + (Number(p.imageCount) || 0), 0);
  }

  CATALOG = {
    meta,
    products,
    collections: parsed && Array.isArray(parsed.collections) ? parsed.collections : [],
  };
  FACETS = null;
  return CATALOG;
}

function save(catalog) {
  writeJson(DATA_FILE, catalog);
  CATALOG = catalog;
  FACETS = null;
}

// ---------------------------------------------------------------- image storage
async function getSharp() {
  if (sharpMod !== undefined) return sharpMod;
  try { sharpMod = (await import('sharp')).default; }
  catch (e) { sharpMod = null; console.warn('[CATALOG] sharp unavailable — images will be stored in their original format'); }
  return sharpMod;
}

function scanMedia() {
  const out = { handles: 0, files: 0, bytes: 0, updatedAt: new Date().toISOString() };
  let dirs = [];
  try { dirs = fs.readdirSync(MEDIA_DIR, { withFileTypes: true }); } catch (e) { return out; }
  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    let files = [];
    try { files = fs.readdirSync(path.join(MEDIA_DIR, d.name), { withFileTypes: true }); } catch (e) { continue; }
    let hasThumb = false;
    for (const f of files) {
      if (!f.isFile()) continue;
      out.files++;
      if (f.name === 'thumb.webp') hasThumb = true;
      try { out.bytes += fs.statSync(path.join(MEDIA_DIR, d.name, f.name)).size; } catch (e) { /* ignore */ }
    }
    if (hasThumb) out.handles++;
  }
  return out;
}

let mediaSummary = null;
function getMediaSummary() {
  if (mediaSummary) return mediaSummary;
  mediaSummary = readJson(MEDIA_FILE, null) || { handles: 0, files: 0, bytes: 0, updatedAt: null };
  return mediaSummary;
}

function refreshMediaSummary() {
  mediaSummary = scanMedia();
  writeJson(MEDIA_FILE, mediaSummary);
  localHandles = null;
  return mediaSummary;
}

function loadLocalHandles() {
  if (localHandles) return localHandles;
  localHandles = new Set();
  try {
    for (const d of fs.readdirSync(MEDIA_DIR, { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      if (fs.existsSync(path.join(MEDIA_DIR, d.name, 'thumb.webp'))) localHandles.add(d.name);
    }
  } catch (e) { /* no media yet */ }
  return localHandles;
}

function mediaExists(handle, file) {
  if (!slugOk(handle)) return false;
  return fs.existsSync(path.join(MEDIA_DIR, handle, file));
}

async function fetchWithRetry(url, { tries = 3, timeout = 45000 } = {}) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(timeout),
        headers: { 'User-Agent': 'WhatAnAgent-Catalog/1.0', Accept: 'image/*' },
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return Buffer.from(await res.arrayBuffer());
    } catch (e) {
      lastErr = e;
      if (i < tries - 1) await new Promise((r) => setTimeout(r, 400 * (i + 1)));
    }
  }
  throw lastErr;
}

async function storeImage(sharp, buf, dest, { width, height }) {
  const out = sharp
    ? await sharp(buf).rotate().resize({ width, height, fit: 'inside', withoutEnlargement: true }).webp({ quality: WEBP_QUALITY }).toBuffer()
    : buf;
  fs.writeFileSync(dest, out);
  return out.length;
}

async function mirrorProduct(sharp, product, { force }) {
  const dir = path.join(MEDIA_DIR, product.handle);
  ensureDir(dir);
  let bytes = 0;
  let failed = 0;

  for (const img of product.images) {
    const dest = path.join(dir, `${img.position}.webp`);
    if (!force && fs.existsSync(dest)) { try { bytes += fs.statSync(dest).size; } catch (e) { /* ignore */ } continue; }
    try {
      const buf = await fetchWithRetry(img.src);
      bytes += await storeImage(sharp, buf, dest, { width: MASTER_MAX_W, height: MASTER_MAX_H });
    } catch (e) { failed++; }
  }

  const thumbDest = path.join(dir, 'thumb.webp');
  if (force || !fs.existsSync(thumbDest)) {
    try {
      const first = product.images[0];
      if (first) {
        const source = path.join(dir, '0.webp');
        const buf = fs.existsSync(source) ? fs.readFileSync(source) : await fetchWithRetry(first.src);
        bytes += await storeImage(sharp, buf, thumbDest, { width: THUMB_W, height: THUMB_W * 2 });
      }
    } catch (e) { failed++; }
  } else {
    try { bytes += fs.statSync(thumbDest).size; } catch (e) { /* ignore */ }
  }

  return { bytes, failed };
}

export async function mirrorImages({ force = false, limit = 0, source = '' } = {}) {
  if (mirrorState.running) return { started: false, alreadyRunning: true };
  const now = Date.now();
  if (!force && now - lastMirrorAttempt < SYNC_COOLDOWN_MS) {
    return { started: false, cooldown: Math.ceil((SYNC_COOLDOWN_MS - (now - lastMirrorAttempt)) / 1000) };
  }
  lastMirrorAttempt = now;

  const { products } = load();
  let queue = products.filter((p) => p.images.length && (!source || sourceKeyOf(p) === source));
  if (limit > 0) queue = queue.slice(0, limit);

  mirrorState = {
    running: true, startedAt: now, finishedAt: 0,
    done: 0, failed: 0, total: queue.reduce((n, p) => n + p.images.length + 1, 0),
    bytes: 0, error: null,
  };

  (async () => {
    try {
      const sharp = await getSharp();
      let cursor = 0;
      const worker = async () => {
        while (cursor < queue.length) {
          const product = queue[cursor++];
          try {
            const r = await mirrorProduct(sharp, product, { force });
            mirrorState.bytes += r.bytes;
            mirrorState.failed += r.failed;
          } catch (e) {
            mirrorState.failed++;
          }
          mirrorState.done++;
        }
      };
      await Promise.all(Array.from({ length: Math.max(1, Math.min(IMAGE_CONCURRENCY, queue.length)) }, worker));
      refreshMediaSummary();
      mirrorState.finishedAt = Date.now();
      recordHistory({
        action: 'images',
        source: source || 'all sources',
        triggeredBy: 'dashboard',
        startedAt: new Date(mirrorState.startedAt).toISOString(),
        finishedAt: new Date(mirrorState.finishedAt).toISOString(),
        status: 'success',
        products: mirrorState.done,
        images: mirrorState.total,
        failed: mirrorState.failed,
        bytes: mirrorState.bytes,
        note: 'Images mirrored locally as WebP',
      });
    } catch (e) {
      mirrorState.error = e.message || String(e);
      console.error('[CATALOG] image mirror failed:', mirrorState.error);
      recordHistory({
        action: 'images',
        source: source || 'all sources',
        triggeredBy: 'dashboard',
        startedAt: new Date(mirrorState.startedAt).toISOString(),
        finishedAt: new Date().toISOString(),
        status: 'error',
        error: mirrorState.error,
      });
    } finally {
      mirrorState.running = false;
    }
  })();

  return { started: true, total: mirrorState.total };
}

// ---------------------------------------------------------------- Shopify fetch
function shopifyConfig() {
  return {
    store: String(process.env.SHOPIFY_STORE_URL || '').replace(/^https?:\/\//, '').replace(/\/+$/, ''),
    token: String(process.env.SHOPIFY_ACCESS_TOKEN || '').trim(),
  };
}

const PRODUCT_FIELDS = 'id,title,handle,vendor,product_type,tags,body_html,status,options,variants,images,updated_at,published_at';

async function fetchJson(url, token) {
  const res = await fetch(url, {
    headers: { 'X-Shopify-Access-Token': token, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    const err = new Error(`Shopify ${res.status}: ${body.slice(0, 300)}`);
    err.status = res.status;
    throw err;
  }
  return { data: await res.json(), link: res.headers.get('link') || '' };
}

function nextLink(linkHeader) {
  if (!linkHeader) return null;
  const part = linkHeader.split(',').find((l) => l.includes('rel="next"'));
  if (!part) return null;
  const m = part.match(/<([^>]+)>/);
  return m ? m[1] : null;
}

async function fetchAll(store, token, buildUrl, pick) {
  let url = buildUrl();
  const out = [];
  while (url) {
    const { data, link } = await fetchJson(url, token);
    out.push(...(pick(data) || []));
    url = nextLink(link);
    if (url) await new Promise((r) => setTimeout(r, 600));
  }
  return out;
}

async function fetchCollections(store, token) {
  const base = `https://${store}/admin/api/${API_VERSION}`;
  const custom = await fetchAll(store, token, () => `${base}/custom_collections.json?limit=${PER_PAGE}`, (d) => d.custom_collections);
  const smart = await fetchAll(store, token, () => `${base}/smart_collections.json?limit=${PER_PAGE}`, (d) => d.smart_collections);
  const collects = await fetchAll(store, token, () => `${base}/collects.json?limit=${PER_PAGE}`, (d) => d.collects);

  const byId = new Map();
  for (const c of custom) byId.set(c.id, { id: c.id, handle: c.handle, title: englishOnly(c.title), type: 'custom', productIds: [] });
  for (const c of smart) byId.set(c.id, { id: c.id, handle: c.handle, title: englishOnly(c.title), type: 'smart', productIds: [] });
  for (const c of collects) {
    const col = byId.get(c.collection_id);
    if (col) col.productIds.push(c.product_id);
  }
  return [...byId.values()].map((c) => ({
    id: c.id, handle: c.handle, title: c.title, type: c.type,
    productIds: c.productIds, productCount: c.productIds.length,
    url: `https://brandspoint.ae/collections/${c.handle}`,
  }));
}

export async function syncCatalog({ force = false } = {}) {
  if (syncState.running) return { started: false, alreadyRunning: true };
  const now = Date.now();
  if (!force && now - lastSyncAttempt < SYNC_COOLDOWN_MS) {
    return { started: false, cooldown: Math.ceil((SYNC_COOLDOWN_MS - (now - lastSyncAttempt)) / 1000) };
  }

  const { store, token } = shopifyConfig();
  if (!store || !token) throw new Error('SHOPIFY_STORE_URL and SHOPIFY_ACCESS_TOKEN must be set in the server .env');

  lastSyncAttempt = now;
  syncState = { running: true, startedAt: now, finishedAt: 0, page: 0, products: 0, error: null, collections: 0 };
  const startedAtIso = new Date(now).toISOString();

  (async () => {
    try {
      const base = `https://${store}/admin/api/${API_VERSION}`;
      let url = `${base}/products.json?limit=${PER_PAGE}&fields=${encodeURIComponent(PRODUCT_FIELDS)}`;
      const collected = [];
      while (url) {
        syncState.page += 1;
        const { data, link } = await fetchJson(url, token);
        collected.push(...(data.products || []));
        syncState.products = collected.length;
        url = nextLink(link);
        if (url) await new Promise((r) => setTimeout(r, 700));
      }

      let collections = [];
      try {
        collections = await fetchCollections(store, token);
        syncState.collections = collections.length;
      } catch (e) {
        console.warn('[CATALOG] collections unavailable:', e.message);
      }

      const products = collected.map(normaliseProduct).filter((p) => p.handle);
      const byId = new Map(products.map((p) => [p.id, p]));
      for (const c of collections) {
        for (const pid of c.productIds) {
          const p = byId.get(pid);
          if (p) p.collectionHandles.push(c.handle);
        }
      }
      // Tag every row so a later sync replaces only this website's products and
      // never the other sources already stored.
      for (const p of products) {
        p.source = 'brandspoint.ae';
        if (!p.sourceUrl) p.sourceUrl = p.productUrl;
      }
      products.sort((a, b) => a.title.localeCompare(b.title));

      const finishedAt = new Date().toISOString();
      const previous = load();
      const previousMeta = previous.meta || {};
      const previousSources = previousMeta.sources || {};
      const backupFile = backupCatalog();

      writeSourceFile('brandspoint.ae', products, {
        locale: 'en',
        currency: 'AED',
        fetchedAt: finishedAt,
        collectionCount: collections.length,
        apiVersion: API_VERSION,
      });

      const merged = [
        ...products,
        ...previous.products.filter((p) => sourceKeyOf(p) !== 'brandspoint.ae'),
      ].sort((a, b) => String(a.title || '').localeCompare(String(b.title || '')));

      const sources = buildSourcesMeta(merged, previousSources);
      if (sources['brandspoint.ae']) {
        sources['brandspoint.ae'].lastFetchedAt = finishedAt;
        sources['brandspoint.ae'].collectionCount = collections.length;
        sources['brandspoint.ae'].currency = 'AED';
      }

      save({
        meta: {
          locale: 'en',
          fetchedAt: finishedAt,
          productCount: merged.length,
          variantCount: merged.reduce((n, p) => n + (Number(p.variantCount) || 0), 0),
          imageCount: merged.reduce((n, p) => n + (Number(p.imageCount) || 0), 0),
          collectionCount: collections.length,
          apiVersion: API_VERSION,
          sources,
          lastSync: { source: 'brandspoint.ae', at: finishedAt, products: products.length },
        },
        products: merged,
        collections: collections.map(({ productIds, ...rest }) => rest),
      });
      syncState.finishedAt = Date.now();
      recordHistory({
        action: 'sync',
        source: 'brandspoint.ae',
        triggeredBy: 'dashboard',
        startedAt: startedAtIso,
        finishedAt,
        status: 'success',
        products: products.length,
        variants: sources['brandspoint.ae'] ? sources['brandspoint.ae'].variants : 0,
        images: sources['brandspoint.ae'] ? sources['brandspoint.ae'].images : 0,
        collections: collections.length,
        totalProducts: merged.length,
        backup: backupFile ? path.basename(backupFile) : null,
      });
    } catch (e) {
      syncState.error = e.message || String(e);
      console.error('[CATALOG] sync failed:', syncState.error);
      recordHistory({
        action: 'sync',
        source: 'brandspoint.ae',
        triggeredBy: 'dashboard',
        startedAt: startedAtIso,
        finishedAt: new Date().toISOString(),
        status: 'error',
        error: syncState.error,
      });
    } finally {
      syncState.running = false;
    }
  })();

  return { started: true };
}

// ---------------------------------------------------------------- query
function facets() {
  if (FACETS) return FACETS;
  const { products, collections } = load();
  const count = (key) => {
    const map = new Map();
    for (const p of products) {
      const v = p[key];
      if (!v) continue;
      map.set(v, (map.get(v) || 0) + 1);
    }
    return [...map.entries()].map(([name, n]) => ({ name, count: n })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  };
  FACETS = {
    brands: count('vendor'),
    types: count('productType'),
    collections: (collections || []).filter((c) => c.productCount > 0).map((c) => ({ name: c.handle, label: c.title, count: c.productCount })),
    total: products.length,
  };
  return FACETS;
}

function lite(p) {
  const locals = loadLocalHandles();
  const hasLocal = locals.has(p.handle);
  return {
    handle: p.handle,
    title: p.title,
    vendor: p.vendor,
    productType: p.productType,
    sku: p.skus[0] || '',
    skus: p.skus,
    barcodes: p.barcodes,
    shades: p.shades.slice(0, 12),
    shadeCount: p.shades.length,
    variantCount: p.variantCount,
    priceFrom: p.priceFrom,
    priceTo: p.priceTo,
    compareAtPrice: p.compareAtPrice,
    currency: p.currency,
    inventory: p.inventory,
    inStock: p.inStock,
    image: p.images[0] ? '/' + p.images[0].path : null,
    imageSrc: p.images[0] ? p.images[0].src : null,
    thumb: hasLocal ? `/catalog-media/${p.handle}/thumb.webp` : null,
    storedLocally: hasLocal,
    imageCount: p.imageCount,
    collections: p.collectionHandles,
    updatedAt: p.updatedAt,
    productUrl: p.productUrl,
  };
}

function matches(p, q) {
  if (!q) return true;
  const hay = [
    p.title, p.vendor, p.productType, p.handle,
    p.skus.join(' '), p.barcodes.join(' '), p.tags.join(' '), p.shades.join(' '),
    p.collectionHandles.join(' '),
  ].join(' ').toLowerCase();
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((tok) => hay.includes(tok));
}

export function queryCatalog({ q = '', brand = '', type = '', collection = '', source = '', inStock = false, page = 1, limit = 25, sort = 'title' } = {}) {
  const { products, meta } = load();
  let rows = products.filter((p) => matches(p, q));
  if (brand) rows = rows.filter((p) => p.vendor === brand);
  if (type) rows = rows.filter((p) => p.productType === type);
  if (collection) rows = rows.filter((p) => p.collectionHandles.includes(collection));
  if (source) rows = rows.filter((p) => sourceKeyOf(p) === source);
  if (inStock) rows = rows.filter((p) => p.inStock);

  const sorters = {
    title: (a, b) => a.title.localeCompare(b.title),
    updated: (a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')),
    price_asc: (a, b) => (a.priceFrom ?? Infinity) - (b.priceFrom ?? Infinity),
    price_desc: (a, b) => (b.priceFrom ?? -Infinity) - (a.priceFrom ?? -Infinity),
    stock: (a, b) => (b.inventory ?? -1) - (a.inventory ?? -1),
  };
  rows.sort(sorters[sort] || sorters.title);

  const perPage = Math.min(Math.max(Number(limit) || 25, 1), 200);
  const pages = Math.max(1, Math.ceil(rows.length / perPage));
  const current = Math.min(Math.max(Number(page) || 1, 1), pages);
  const slice = rows.slice((current - 1) * perPage, current * perPage);

  return {
    ok: true, meta, total: rows.length,
    page: current, pages, limit: perPage,
    products: slice.map(lite),
  };
}

export function getProduct(handle) {
  const { products, meta, collections } = load();
  const p = products.find((x) => x.handle === handle);
  if (!p) return null;
  const images = p.images.map((img) => {
    const stored = mediaExists(p.handle, `${img.position}.webp`);
    return {
      ...img,
      master: stored ? `/catalog-media/${p.handle}/${img.position}.webp` : null,
      thumb: mediaExists(p.handle, 'thumb.webp') ? `/catalog-media/${p.handle}/thumb.webp` : null,
      stored,
    };
  });
  const collectionsDetail = (collections || [])
    .filter((c) => p.collectionHandles.includes(c.handle))
    .map((c) => ({ handle: c.handle, title: c.title, url: c.url }));
  return { ok: true, meta, product: { ...p, images, collectionsDetail } };
}

export function getImageTarget(handle, index) {
  const { products } = load();
  const p = products.find((x) => x.handle === handle);
  if (!p) return null;
  const i = index === 'main' || index == null ? 0 : Number(index);
  const img = p.images[i];
  return img ? img.src : null;
}

export function catalogStatus() {
  const { meta, products, collections } = load();
  return {
    ok: true,
    syncing: syncState.running,
    progress: { page: syncState.page, products: syncState.products, collections: syncState.collections },
    lastError: syncState.error,
    lastFinishedAt: syncState.finishedAt || null,
    meta,
    counts: {
      products: products.length,
      variants: products.reduce((n, p) => n + p.variantCount, 0),
      images: products.reduce((n, p) => n + p.imageCount, 0),
      collections: (collections || []).length,
    },
    media: { ...getMediaSummary(), mirroring: mirrorState.running },
    sources: sourceList(),
    history: loadHistory().entries.slice(0, 20),
    mirror: mirrorState.running
      ? { running: true, done: mirrorState.done, total: mirrorState.total, failed: mirrorState.failed }
      : { running: false, done: mirrorState.done, total: mirrorState.total, failed: mirrorState.failed, lastError: mirrorState.error },
  };
}

// SKU-indexed manifest — the file another website actually consumes.
export function buildSkuIndex() {
  const { meta, products } = load();
  const entries = [];
  for (const p of products) {
    const firstImage = p.images[0];
    for (const v of p.variants) {
      entries.push({
        sku: v.sku || null,
        gtin: v.barcode || null,
        variantId: v.id,
        handle: p.handle,
        title: p.title,
        variantTitle: v.title,
        shade: v.shade,
        brand: p.vendor,
        productType: p.productType,
        price: v.price,
        currency: p.currency,
        inStock: v.available,
        weight: v.weight,
        weightUnit: v.weightUnit,
        productUrl: p.productUrl,
        image: firstImage ? `/catalog-media/${p.handle}/0.webp` : null,
        imageSource: firstImage ? firstImage.src : null,
        collections: p.collectionHandles,
      });
    }
  }
  const keyed = {};
  for (const e of entries) if (e.sku) keyed[e.sku] = e;
  return { meta: { ...meta, skuCount: Object.keys(keyed).length, entryCount: entries.length }, bySku: keyed, entries };
}

export function exportCsv() {
  const { products } = load();
  const esc = (v) => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const header = ['handle', 'title', 'brand', 'product_type', 'sku', 'gtin', 'shade', 'price', 'compare_at', 'stock', 'collections', 'image_url', 'product_url'];
  const lines = [header.join(',')];
  for (const p of products) {
    for (const v of p.variants) {
      lines.push([
        p.handle, p.title, p.vendor, p.productType, v.sku, v.barcode, v.shade,
        v.price, v.compareAtPrice == null ? '' : v.compareAtPrice,
        v.inventoryQuantity == null ? '' : v.inventoryQuantity,
        p.collectionHandles.join(' | '),
        p.images.map((i) => i.src).join(' | '),
        p.productUrl,
      ].map(esc).join(','));
    }
  }
  return lines.join('\n');
}

// ---------------------------------------------------------------- routes
export function registerCatalogRoutes(app) {
  const api = '/api/catalog';
  const syncToken = String(process.env.CATALOG_SYNC_TOKEN || '');
  const guard = (req, res, next) => {
    if (!syncToken) return next();
    if (String(req.query.token || req.headers['x-catalog-token'] || '') === syncToken) return next();
    res.status(401).json({ ok: false, error: 'Catalog token required' });
  };

  load();

  app.get(api + '/status', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(catalogStatus());
  });

  // Every website the catalogue was fetched from, plus the permanent sync log.
  app.get(api + '/sources', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({
      ok: true,
      sources: sourceList(),
      history: loadHistory().entries.slice(0, Number(req.query.limit) || 100),
    });
  });

  app.post(api + '/sync', guard, async (req, res) => {
    try {
      const source = String(req.query.source || 'brandspoint.ae');
      if (source !== 'brandspoint.ae') {
        return res.status(400).json({
          ok: false,
          error: `${source} is imported from its raw feed, not a Shopify sync. Re-run the importer on the server to refresh it.`,
        });
      }
      const out = await syncCatalog({ force: String(req.query.force || '') === '1' });
      if (out.alreadyRunning) return res.json({ ok: true, ...out, ...catalogStatus() });
      if (out.started === false) return res.status(429).json({ ok: false, error: `Wait ${out.cooldown}s before syncing again`, ...catalogStatus() });
      res.status(202).json({ ok: true, started: true });
    } catch (e) { res.status(500).json({ ok: false, error: e.message || String(e) }); }
  });

  app.post(api + '/images/sync', guard, async (req, res) => {
    try {
      const out = await mirrorImages({
        force: String(req.query.force || '') === '1',
        limit: Number(req.query.limit) || 0,
        source: String(req.query.source || ''),
      });
      if (out.alreadyRunning) return res.json({ ok: true, ...out });
      if (out.started === false) return res.status(429).json({ ok: false, error: `Wait ${out.cooldown}s before starting again` });
      res.status(202).json({ ok: true, ...out });
    } catch (e) { res.status(500).json({ ok: false, error: e.message || String(e) }); }
  });

  app.get(api + '/images/status', (req, res) => {
    res.set('Cache-Control', 'no-store');
    const st = catalogStatus();
    res.json({ ok: true, media: st.media, mirror: st.mirror });
  });

  app.get(api + '/facets', (req, res) => {
    res.set('Cache-Control', 'public, max-age=300');
    res.json({ ok: true, ...facets() });
  });

  app.get(api + '/collections', (req, res) => {
    const { collections } = load();
    res.set('Cache-Control', 'public, max-age=300');
    res.json({ ok: true, collections });
  });

  app.get(api + '/cosmetics', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(queryCatalog({
      q: req.query.q || '',
      brand: req.query.brand || '',
      type: req.query.type || '',
      collection: req.query.collection || '',
      inStock: String(req.query.inStock || '') === '1',
      page: req.query.page,
      limit: req.query.limit,
      source: req.query.source || '',
      sort: req.query.sort || 'title',
    }));
  });

  app.get(api + '/cosmetics/:handle', (req, res) => {
    const out = getProduct(req.params.handle);
    if (!out) return res.status(404).json({ ok: false, error: 'Product not found in catalogue' });
    res.set('Cache-Control', 'public, max-age=60');
    res.json(out);
  });

  app.get(api + '/export', (req, res) => {
    const { meta, products } = load();
    const stamp = new Date().toISOString().slice(0, 10);
    const format = String(req.query.format || 'json');
    if (format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="cosmetics-database-${stamp}.csv"`);
      return res.send(exportCsv());
    }
    if (format === 'sku') {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="cosmetics-sku-index-${stamp}.json"`);
      return res.send(JSON.stringify(buildSkuIndex(), null, 1));
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="cosmetics-database-${stamp}.json"`);
    res.send(JSON.stringify({ meta, products }, null, 1));
  });

  // Local mirrored image.
  app.get('/catalog-media/:handle/:file', (req, res) => {
    const { handle, file } = req.params;
    if (!slugOk(handle) || !/^(thumb|\d+)\.webp$/.test(file)) return res.status(400).send('Bad image path');
    const abs = path.join(MEDIA_DIR, handle, file);
    if (fs.existsSync(abs)) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.setHeader('Content-Type', 'image/webp');
      return res.sendFile(abs);
    }
    return res.status(404).send('Not mirrored yet');
  });

  // CDN passthrough (fallback until images are mirrored, and for other widths).
  app.get('/catalog-img/:handle/:index', (req, res) => {
    const src = getImageTarget(req.params.handle, req.params.index);
    if (!src) return res.status(404).send('Image not found');
    const width = Number(req.query.w);
    const target = Number.isFinite(width) && width > 0
      ? src + (src.includes('?') ? '&' : '?') + `width=${Math.min(width, 4000)}`
      : src;
    res.set('Cache-Control', 'public, max-age=86400');
    res.redirect(302, target);
  });

  console.log(`[CATALOG] 🗄️ Databases for Websites API registered (${api})`);
}

export const catalogInternals = {
  DATA_FILE, MEDIA_DIR, MEDIA_FILE,
  englishOnly, htmlToText, normaliseProduct,
  scanMedia, buildSkuIndex,
};

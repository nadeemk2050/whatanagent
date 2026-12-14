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
//   media.json               — local (VPS) image storage summary
//   drive-media.json         — "<mediaKey>/<n>" -> Google Drive file id (full-size masters)
//   images/<handle>/0.webp   — full-size master (temporary: moved to Drive, then deleted)
//   images/<handle>/1.webp   — …
//   images/<handle>/thumb.webp — 400px thumbnail (ALWAYS kept on the VPS for a fast picker)
//
// On Google Drive the masters are grouped by website, so one shop's photography can be
// found (or downloaded) on its own, and each file is named after the product title:
//   <root>/whatanagent-catalog/<source-slug>/<Product title> (n).webp
// e.g. whatanagent-catalog/alfatah.pk/DIY FIRE TRUCK BUILD PLAY 106 PCS 3 YEAR (1).webp
// No website prefix and no handle slug, so a product can be found by its name in Drive.
//
// Serving:
//   /catalog-media/<handle>/<n>.webp  → local file, or streamed from Google Drive on demand
//   /catalog-img/<handle>/<n>?w=1200  → our mirror first (local/Drive), else 302 to the source CDN
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';
import dns from 'node:dns/promises';
import zlib from 'node:zlib';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.CATALOG_DATA_DIR || path.join(__dirname, 'data', 'catalog');
const DATA_FILE = path.join(DATA_DIR, 'cosmetics.json');
const MEDIA_DIR = path.join(DATA_DIR, 'images');
const MEDIA_FILE = path.join(DATA_DIR, 'media.json');
const SOURCES_DIR = path.join(DATA_DIR, 'sources');
const HISTORY_FILE = path.join(DATA_DIR, 'history.json');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const SNAPSHOT_FILE = path.join(DATA_DIR, 'snapshot.json');
const COSMETICS_EXTRA_FILE = path.join(DATA_DIR, 'cosmetics-extra.json');
const DEFAULT_SOURCE = 'brandspoint.ae';
const HISTORY_LIMIT = 300;

// ☁️ Hybrid image storage: the small 400px thumbnail stays on the VPS (fast product picker),
// the full-size master goes to Google Drive and is streamed back on demand through gdriveService
// (driveFor refreshes the access token from the stored refresh token automatically).
const DRIVE_MAP_FILE = path.join(DATA_DIR, 'drive-media.json');   // "<mediaKey>/<position>" -> Drive file id
const DRIVE_ORGANISE_FILE = path.join(DATA_DIR, 'drive-organize.json'); // one-off rename/move progress
const DRIVE_FOLDER_NAME = String(process.env.CATALOG_GDRIVE_FOLDER || 'whatanagent-catalog').trim() || 'whatanagent-catalog';
const DRIVE_ACCOUNT_ID = Number(process.env.CATALOG_GDRIVE_ACCOUNT_ID) || 0;
// Drive throttles bursts; retry transient 429/5xx errors with exponential backoff.
const DRIVE_UPLOAD_TRIES = Math.max(1, Math.min(Number(process.env.CATALOG_DRIVE_UPLOAD_TRIES) || 5, 10));
// The source already treats each size / colour variant as its own product, so 5 photos is enough.
const MAX_IMAGES_PER_PRODUCT = Math.max(1, Math.min(Number(process.env.CATALOG_MAX_IMAGES) || 5, 20));
const API_VERSION = process.env.SHOPIFY_API_VERSION || '2024-04';
const PER_PAGE = 250;
const SYNC_COOLDOWN_MS = 60 * 1000;
const MASTER_MAX_W = 1200;

// Optional outbound proxy for websites that block datacenter IPs. Only source-site
// traffic (feed/API/scrape requests and source image downloads) is routed through it;
// Google Drive and the rest of the service keep using the server's direct connection.
//   CATALOG_IMPORT_PROXY=http://user:pass@proxy-host:port
//   CATALOG_IMPORT_PROXY_HOSTS=dwatson.pk,caretobeauty.com   (empty = every source)
const IMPORT_PROXY = String(process.env.CATALOG_IMPORT_PROXY || '').trim();
const IMPORT_PROXY_HOSTS = String(process.env.CATALOG_IMPORT_PROXY_HOSTS || '')
  .split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
let importProxyAgent = null;
let importProxyMod = null;
let importProxyModPromise = null;
let proxyWarnAt = 0;

function warnProxy(msg) {
  if (Date.now() - proxyWarnAt < 60000) return;
  proxyWarnAt = Date.now();
  console.warn('[CATALOG PROXY] ' + msg + ' (further proxy warnings suppressed for 60s)');
}

function shouldProxyUrl(url) {
  if (!IMPORT_PROXY) return false;
  if (!IMPORT_PROXY_HOSTS.length) return true;
  try {
    const host = new URL(url).hostname.toLowerCase();
    return IMPORT_PROXY_HOSTS.some((h) => host === h || host.endsWith('.' + h));
  } catch (e) { return false; }
}

// undici is imported lazily so an older Node without it never stops the server booting.
async function sourceFetch(url, opts) {
  if (!shouldProxyUrl(url)) return fetch(url, opts);
  if (!importProxyModPromise) {
    importProxyModPromise = import('undici')
      .then((m) => { importProxyMod = m; return m; })
      .catch((e) => { warnProxy('undici unavailable: ' + ((e && e.message) || e)); return null; });
  }
  await importProxyModPromise;
  if (!importProxyMod) return fetch(url, opts);
  try {
    if (!importProxyAgent) importProxyAgent = new importProxyMod.ProxyAgent(IMPORT_PROXY);
    return await importProxyMod.fetch(url, { ...opts, dispatcher: importProxyAgent });
  } catch (e) {
    warnProxy('request failed via proxy, falling back to direct: ' + ((e && e.message) || e));
    return fetch(url, opts);
  }
}

// Route a single request through the optional outbound proxy even when the target
// host is not in CATALOG_IMPORT_PROXY_HOSTS. Used by the storefront preview so
// Cloudflare-WAF sites remain reachable from the VPS. Returns null when no proxy
// is configured or the request fails, letting the caller try a direct fetch.
export function hasImportProxy() {
  return !!IMPORT_PROXY;
}

export async function proxyFetch(url, opts = {}) {
  if (!IMPORT_PROXY) return null;
  if (!importProxyModPromise) {
    importProxyModPromise = import('undici')
      .then((m) => { importProxyMod = m; return m; })
      .catch((e) => { warnProxy('undici unavailable: ' + ((e && e.message) || e)); return null; });
  }
  await importProxyModPromise;
  if (!importProxyMod) return null;
  try {
    if (!importProxyAgent) importProxyAgent = new importProxyMod.ProxyAgent(IMPORT_PROXY);
    return await importProxyMod.fetch(url, { ...opts, dispatcher: importProxyAgent });
  } catch (e) {
    warnProxy('preview proxy request failed: ' + ((e && e.message) || e));
    return null;
  }
}

export function proxyStatus() {
  return { enabled: !!IMPORT_PROXY, hosts: IMPORT_PROXY_HOSTS };
}
const MASTER_MAX_H = 1600;
const THUMB_W = 400;
const WEBP_QUALITY = 82;
const IMAGE_CONCURRENCY = Number(process.env.CATALOG_IMAGE_CONCURRENCY || 5);

// ---------------------------------------------------------------- state
let CATALOG = null;
let FACETS = null;
let FACETS_ALL = null;
let syncState = { running: false, startedAt: 0, finishedAt: 0, page: 0, products: 0, error: null, collections: 0 };
let mirrorState = { running: false, startedAt: 0, finishedAt: 0, done: 0, failed: 0, total: 0, bytes: 0, error: null };
let organizeState = null;                    // drive rename/move job, see organizeDriveMasters
let organizePromise = null;
let purgeState = null;                      // source purge job (products + thumbnails + Drive masters)
let purgePromise = null;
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
function normaliseProduct(p, { currency = 'AED', baseUrl = 'https://brandspoint.ae' } = {}) {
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
    currency,
    inventory: trackedQty,
    inStock: variants.some((v) => v.available),
    images,
    imageCount: images.length,
    collectionHandles: [],
    productUrl: `${String(baseUrl).replace(/\/+$/, '')}/products/${p.handle}`,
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

// Brandspoint and highfy already have images under images/<handle>. New sources
// get their own folder so two shops selling the same product slug never overwrite
// each other's photos.
const HANDLE_MEDIA_SOURCES = new Set(['brandspoint.ae', 'highfy.pk']);
// Media folder names must pass slugOk (letters, digits, dashes only), so the dot
// in a hostname is replaced here. Source file names keep their dots.
function mediaSlug(key) {
  return sourceSlug(key).replace(/\./g, '-');
}
function mediaKeyFor(product) {
  const handle = String((product && product.handle) || '');
  if (!handle) return '';
  const key = sourceKeyOf(product);
  return HANDLE_MEDIA_SOURCES.has(key) ? handle : `${mediaSlug(key)}--${handle}`;
}

// Drive file name from the English product title. Removes HTML, handle-style separators,
// the store prefix and punctuation, so the master is findable by product name in Drive:
//   "3202-7 DIY FIRE TRUCK BUILD & PLAY 106PCS (3+ YEAR) A.I"
//     -> "DIY FIRE TRUCK BUILD PLAY 106 PCS 3 YEAR A.I (1).webp"
function driveFileNameFor(product, position) {
  let s = String((product && product.title) || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#\d+;/g, ' ')
    .replace(/[\u0000-\u001f<>:"/\\|?*]+/g, ' ')
    .replace(/\s*&\s*/g, ' ')
    .replace(/[()\[\]{}]+/g, ' ')
    .replace(/[+_=,;]+/g, ' ')
    .replace(/(\d)([A-Za-z]{2,})/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
  // Drop a leading purely numeric model code ("3202-7 …") but keep short sizes ("100 ML").
  s = s.replace(/^([0-9][0-9\-/.]{2,})\s+/, (m, tok) => (tok.replace(/\D/g, '').length >= 4 ? '' : m));
  if (s.length > 110) s = s.slice(0, 110).replace(/\s+\S*$/, '').trim();
  if (!s) s = String((product && product.handle) || 'image');
  return `${s} (${Number(position) + 1}).webp`;
}

// ---------------------------------------------------------------- cosmetics scope
// The catalogue can be merged from many websites, including general-merchandise
// stores (groceries, stationery, footwear) imported for sourcing. Those must not
// appear in the Cosmetics database or in image matching — otherwise searching
// "CeraVe cleanser" can surface a supermarket's "Nimco" snacks and shoes.
//
// A source counts as cosmetics when most of its products look like beauty items.
// Override the automatic guess with CATALOG_COSMETICS_SOURCES (comma-separated
// source keys), e.g. "brandspoint.ae,highfy.pk,colorshow.pk".
const BEAUTY_RE = /(cosmetic|beaut|cleans|toner|serum|moistur|makeup|make-up|make up|lipstick|\blips?\b|\beyes?\b|eyeliner|eyeshadow|mascara|foundation|concealer|blush|bronzer|highlighter|primer|\bpowder\b|palette|\bbrows?\b|\blash|\bnails?\b|fragrance|perfum|\bhair\b|shampoo|conditioner|skincare|skin care|sunscreen|\bspf\b|acne|exfolia|\bbalms?\b|lotion|shade|complexion|contour|setting spray|essence|ampoule|retinol|niacinamide|hyaluronic|ceramide|glycolic|salicylic)/i;

let cosmeticSourceCache = null;

function looksCosmeticProduct(p) {
  const hay = `${p.productType || ''} ${p.title || ''}`;
  return BEAUTY_RE.test(hay);
}

/** Source keys that belong in the Cosmetics database (env override, else detected). */
export function cosmeticSourceKeys() {
  const forced = String(process.env.CATALOG_COSMETICS_SOURCES || '').trim();
  const extra = loadCosmeticsExtra();
  if (forced) {
    return new Set([...forced.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean), ...extra]);
  }
  if (cosmeticSourceCache && !extra.length) return cosmeticSourceCache;
  const { products } = load();
  const counts = new Map();
  for (const p of products) {
    const key = sourceKeyOf(p);
    const c = counts.get(key) || { total: 0, beauty: 0 };
    c.total += 1;
    if (looksCosmeticProduct(p)) c.beauty += 1;
    counts.set(key, c);
  }
  const set = new Set(extra);
  for (const [key, c] of counts) {
    if (key === DEFAULT_SOURCE) { set.add(key); continue; } // our own store is always cosmetics
    if (c.total > 0 && c.beauty / c.total >= 0.5) set.add(key);
  }
  cosmeticSourceCache = set;
  return set;
}

// Explicit "include this website in the Cosmetics database" list, editable from the
// dashboard/API when a general store should still appear in the beauty catalogue.
function loadCosmeticsExtra() {
  const data = readJson(COSMETICS_EXTRA_FILE, null);
  if (!Array.isArray(data)) return [];
  return [...new Set(data.map((s) => String(s || '').trim().toLowerCase()).filter(Boolean))];
}

function saveCosmeticsExtra(list) {
  writeJson(COSMETICS_EXTRA_FILE, [...new Set(list.map((s) => String(s || '').trim().toLowerCase()).filter(Boolean))]);
  cosmeticSourceCache = null;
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

// Measured on this server: a 1200px WebP master averages ~41 KB and one 400px
// product thumb ~7 KB. The card estimate is intentionally approximate.
const WEBP_BYTES_PER_IMAGE = 41 * 1024;
const WEBP_BYTES_PER_PRODUCT = 7 * 1024;

export function sourceList() {
  const { meta, products } = load();
  const previous = (meta && meta.sources) || {};
  const computed = buildSourcesMeta(products, previous);
  const cosmetics = cosmeticSourceKeys();
  const stats = downloadStats(products);
  return Object.values(computed)
    .map((s) => {
      const prev = previous[s.key] || {};
      const media = stats.get(s.key) || { done: 0, total: 0, productsDone: 0 };
      return {
        ...s,
        cosmetic: cosmetics.has(s.key),
        currency: prev.currency || '',
        collections: Number(prev.collectionCount) || 0,
        note: prev.note || '',
        imported: Number(prev.imported) || null,
        driveFolder: DRIVE_FOLDER_NAME + '/' + sourceSlug(s.key),
        imagesDone: media.done,
        imagesMirrorable: media.total,
        productsMirrored: media.productsDone,
        maxImagesPerProduct: MAX_IMAGES_PER_PRODUCT,
        estimatedBytes: Math.round((Number(s.images) || 0) * WEBP_BYTES_PER_IMAGE + (Number(s.products) || 0) * WEBP_BYTES_PER_PRODUCT),
      };
    })
    .sort((a, b) => String(a.key).localeCompare(String(b.key)));
}

// ---------------------------------------------------------------- backups + snapshots
// Backups are gzipped with a stream (never loading the whole catalogue into memory).
// Two stay on the VPS for a fast local rollback; older copies are archived to Google
// Drive under whatanagent-catalog/_backups/ and removed locally.
const BACKUP_KEEP_LOCAL = 2;
const BACKUP_KEEP_DRIVE = 10;
const SNAPSHOT_KEEP_DRIVE = 8;
const SNAPSHOT_EVERY_MS = 7 * 24 * 60 * 60 * 1000;
let driveBackupFolderCache = '';
let driveBackupFolderPromise = null;

function gzipFile(src, dest) {
  return new Promise((resolve, reject) => {
    const input = fs.createReadStream(src);
    const gz = zlib.createGzip({ level: zlib.constants.Z_BEST_SPEED });
    const output = fs.createWriteStream(dest);
    let settled = false;
    const fail = (e) => {
      if (settled) return;
      settled = true;
      try { input.destroy(); } catch (_) { /* ignore */ }
      try { gz.destroy(); } catch (_) { /* ignore */ }
      try { output.destroy(); } catch (_) { /* ignore */ }
      try { fs.unlinkSync(dest); } catch (_) { /* ignore */ }
      reject(e);
    };
    input.on('error', fail);
    gz.on('error', fail);
    output.on('error', fail);
    output.on('finish', () => { if (settled) return; settled = true; resolve(dest); });
    input.pipe(gz).pipe(output);
  });
}

async function ensureBackupFolder(store) {
  if (driveBackupFolderCache) return driveBackupFolderCache;
  if (!driveBackupFolderPromise) {
    driveBackupFolderPromise = (async () => {
      const parent = await ensureCatalogFolder(store);
      const id = await store.ensureFolder(store.account, '_backups', parent);
      driveBackupFolderCache = id;
      console.log('[CATALOG BACKUP] Drive folder ' + id + ' ("' + DRIVE_FOLDER_NAME + '/_backups")');
      return id;
    })().finally(() => { driveBackupFolderPromise = null; });
  }
  return driveBackupFolderPromise;
}

async function pruneDriveBackups(store) {
  const folderId = await ensureBackupFolder(store);
  const files = await store.listFolderFiles(store.account, folderId);
  const pick = (re) => files.filter((f) => re.test(String(f.name || ''))).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const catalogue = pick(/^cosmetics-.*\.json\.gz$/);
  const snapshots = pick(/^snapshot-.*\.json\.gz$/);
  for (const f of catalogue.slice(0, Math.max(0, catalogue.length - BACKUP_KEEP_DRIVE))) {
    try { await store.deleteRemote(store.account, f.id); } catch (e) { /* retry next time */ }
  }
  for (const f of snapshots.slice(0, Math.max(0, snapshots.length - SNAPSHOT_KEEP_DRIVE))) {
    try { await store.deleteRemote(store.account, f.id); } catch (e) { /* retry next time */ }
  }
}

async function rotateBackups() {
  let files = [];
  try { files = fs.readdirSync(BACKUP_DIR).filter((f) => /^cosmetics-.*\.json\.gz$/.test(f)).sort(); } catch (e) { return; }
  const store = await getDriveStore().catch(() => null);
  const keepLocal = store ? BACKUP_KEEP_LOCAL : 8;
  while (files.length > keepLocal) {
    const name = files.shift();
    const full = path.join(BACKUP_DIR, name);
    if (store) {
      try {
        const folderId = await ensureBackupFolder(store);
        await store.uploadLocalFile(store.account, full, name, 'application/gzip', folderId);
        try { fs.unlinkSync(full); } catch (e) { /* ignore */ }
        continue;
      } catch (e) {
        console.warn('[CATALOG BACKUP] Drive archive failed, keeping local ' + name + ': ' + ((e && e.message) || e));
        break;
      }
    }
    try { fs.unlinkSync(full); } catch (e) { /* ignore */ }
  }
  if (store) { try { await pruneDriveBackups(store); } catch (e) { /* retry later */ } }
}

/** Gzip a whole-catalogue copy, then rotate old copies to Drive. */
export async function backupCatalog() {
  try {
    if (!fs.existsSync(DATA_FILE)) return null;
    ensureDir(BACKUP_DIR);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const dest = path.join(BACKUP_DIR, `cosmetics-${stamp}.json.gz`);
    await gzipFile(DATA_FILE, dest);
    await rotateBackups();
    return dest;
  } catch (e) {
    console.warn('[CATALOG] pre-sync backup failed:', e.message);
    return null;
  }
}

let snapshotBusy = false;

/** One gzipped catalogue snapshot per week, uploaded to Drive (kept out of the VPS). */
async function maybeWeeklySnapshot() {
  if (snapshotBusy) return;
  const state = readJson(SNAPSHOT_FILE, null) || {};
  const lastAt = Number(state.lastAt) || 0;
  if (!lastAt) {
    // First boot after this feature: start the seven-day clock instead of uploading
    // immediately (a pending purge of an unwanted source may not have run yet).
    try { writeJson(SNAPSHOT_FILE, { lastAt: Date.now(), note: 'initialised' }); } catch (e) { /* ignore */ }
    return;
  }
  if (Date.now() - lastAt < SNAPSHOT_EVERY_MS) return;
  if (purgePromise) return;
  snapshotBusy = true;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = path.join(BACKUP_DIR, `snapshot-${stamp}.json.gz`);
  try {
    const store = await getDriveStore();
    if (!store) return;
    await gzipFile(DATA_FILE, dest);
    const folderId = await ensureBackupFolder(store);
    await store.uploadLocalFile(store.account, dest, path.basename(dest), 'application/gzip', folderId);
    try { fs.unlinkSync(dest); } catch (e) { /* ignore */ }
    writeJson(SNAPSHOT_FILE, { lastAt: Date.now(), name: path.basename(dest) });
    recordHistory({ action: 'snapshot', source: 'all sources', triggeredBy: 'scheduler', status: 'success', note: 'Weekly catalogue snapshot uploaded to Google Drive (' + path.basename(dest) + ')' });
    try { await pruneDriveBackups(store); } catch (e) { /* retry next week */ }
    console.log('[CATALOG BACKUP] weekly snapshot uploaded: ' + path.basename(dest));
  } catch (e) {
    console.warn('[CATALOG BACKUP] weekly snapshot failed: ' + ((e && e.message) || e));
    try { if (fs.existsSync(dest)) fs.unlinkSync(dest); } catch (_) { /* ignore */ }
  } finally {
    snapshotBusy = false;
  }
}

// Check every six hours; the first run only starts the clock.
const snapshotTimer = setInterval(() => { maybeWeeklySnapshot(); }, 6 * 60 * 60 * 1000);
if (snapshotTimer.unref) snapshotTimer.unref();
const snapshotWarmup = setTimeout(() => { maybeWeeklySnapshot(); }, 10 * 60 * 1000);
if (snapshotWarmup.unref) snapshotWarmup.unref();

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
      const dedupeKey = key + '\u0000' + p.handle;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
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
  FACETS_ALL = null;
  cosmeticSourceCache = null;
  return CATALOG;
}

function save(catalog) {
  writeJson(DATA_FILE, catalog);
  CATALOG = catalog;
  FACETS = null;
  FACETS_ALL = null;
  cosmeticSourceCache = null;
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
  downloadStatsCache = { at: 0, data: null };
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

// How many of each website's images have actually been mirrored (thumbnail on the VPS or
// master on Google Drive). The mirror stores at most MAX_IMAGES_PER_PRODUCT photos per
// product, so the denominator is that capped count, not the raw imageCount.
let downloadStatsCache = { at: 0, data: null };

function computeDownloadStats(products) {
  const locals = loadLocalHandles();
  const stats = new Map();
  for (const p of products) {
    const key = sourceKeyOf(p);
    let st = stats.get(key);
    if (!st) { st = { done: 0, total: 0, productsDone: 0, products: 0 }; stats.set(key, st); }
    const mediaKey = mediaKeyFor(p);
    const need = Math.min(Number(p.imageCount) || 0, MAX_IMAGES_PER_PRODUCT);
    let have = 0;
    if (mediaKey && need) {
      const local = locals.has(mediaKey);
      for (let pos = 0; pos < need; pos++) {
        if (driveIdFor(mediaKey, pos)) have++;
        else if (pos === 0 && local) have++;
        else if (local && mediaExists(mediaKey, pos + '.webp')) have++;
      }
    }
    st.done += have;
    st.total += need;
    st.products++;
    if (need && have >= need) st.productsDone++;
  }
  return stats;
}

function downloadStats(products) {
  if (downloadStatsCache.data && Date.now() - downloadStatsCache.at < 15000) return downloadStatsCache.data;
  const data = computeDownloadStats(products);
  downloadStatsCache = { at: Date.now(), data };
  return data;
}

function mediaExists(mediaKey, file) {
  if (!slugOk(mediaKey)) return false;
  return fs.existsSync(path.join(MEDIA_DIR, mediaKey, file));
}

// ---------------------------------------------------------------- Google Drive masters
// undefined = not resolved yet, null = unavailable (no account / module missing).
let driveStoreMod;
let driveStorePromise = null;
let driveStoreRetryAt = 0;
let driveFolderCache = '';
let driveFolderPromise = null;
const driveSourceFolders = new Map();    // sourceKey -> Drive folder id
const driveSourcePromises = new Map();   // sourceKey -> pending lookup
let driveMapCache = null;

function loadDriveMap() {
  if (driveMapCache) return driveMapCache;
  driveMapCache = readJson(DRIVE_MAP_FILE, {}) || {};
  return driveMapCache;
}
function saveDriveMap() {
  try { writeJson(DRIVE_MAP_FILE, driveMapCache || {}); } catch (e) { /* disk issue - ids stay in memory */ }
}
function driveKey(mediaKey, position) { return mediaKey + '/' + Number(position); }
function driveIdFor(mediaKey, position) { return loadDriveMap()[driveKey(mediaKey, position)] || ''; }

async function getDriveStore() {
  if (driveStoreMod !== undefined) return driveStoreMod;
  if (Date.now() < driveStoreRetryAt) return null;   // no account yet / transient error - retry later
  if (!driveStorePromise) {
    driveStorePromise = (async () => {
      try {
        const [dbMod, driveMod] = await Promise.all([
          import('./gdriveService/db.mjs'),
          import('./gdriveService/drive.mjs'),
        ]);
        const accounts = dbMod.listAccounts();
        let account = null;
        if (DRIVE_ACCOUNT_ID) account = dbMod.getAccount(DRIVE_ACCOUNT_ID);
        if (!account) account = accounts.find((a) => a && a.status !== 'inactive') || accounts[0] || null;
        if (account) {
          driveStoreMod = { account, ...driveMod };
          console.log('[CATALOG GDRIVE] ☁️ full-size images -> Google Drive account #' + account.id + ' <' + (account.email || '') + '>');
        } else {
          // The gdriveService seeds its first account ~8s after boot; retry soon instead of caching "none".
          console.log('[CATALOG GDRIVE] no Drive account configured yet — full-size images stay on the VPS (will retry)');
          driveStoreRetryAt = Date.now() + 30000;
        }
      } catch (e) {
        console.warn('[CATALOG GDRIVE] not available (' + ((e && e.message) || e) + ') — full-size images stay on the VPS (will retry)');
        driveStoreRetryAt = Date.now() + 30000;
      }
      driveStorePromise = null;
      return driveStoreMod === undefined ? null : driveStoreMod;
    })();
  }
  return driveStorePromise;
}

async function ensureCatalogFolder(store) {
  if (driveFolderCache) return driveFolderCache;
  if (!driveFolderPromise) {
    driveFolderPromise = store.ensureClientFolder(store.account, DRIVE_FOLDER_NAME)
      .then((id) => {
        driveFolderCache = id;
        console.log('[CATALOG GDRIVE] using Drive folder ' + id + ' ("' + DRIVE_FOLDER_NAME + '")');
        return id;
      })
      .finally(() => { driveFolderPromise = null; });
  }
  return driveFolderPromise;
}

// One subfolder per website inside the catalogue folder. Files stay flat inside it
// (a folder per product would mean tens of thousands of folders, which Drive lists
// slowly); the file name already carries the handle, so nothing collides.
async function ensureSourceFolder(store, sourceKey) {
  const key = String(sourceKey || DEFAULT_SOURCE);
  if (driveSourceFolders.has(key)) return driveSourceFolders.get(key);
  if (!driveSourcePromises.has(key)) {
    driveSourcePromises.set(key, (async () => {
      const parent = await ensureCatalogFolder(store);
      const slug = sourceSlug(key);
      const id = await store.ensureFolder(store.account, slug, parent);
      driveSourceFolders.set(key, id);
      console.log('[CATALOG GDRIVE] using Drive folder ' + id + ' ("' + DRIVE_FOLDER_NAME + '/' + slug + '") for ' + key);
      return id;
    })().finally(() => { driveSourcePromises.delete(key); }));
  }
  return driveSourcePromises.get(key);
}

// Upload one master (if not already on Drive), then delete the VPS copy. The thumbnail is a
// separate file and is never touched. If the upload fails we keep the local master so nothing
// is lost and the next sync retries it. Transient Drive errors (rate limit / 5xx) are retried
// with exponential backoff so a big catalogue does not lose images to throttling.
function isTransientDriveError(e) {
  const msg = String((e && (e.message || (e.response && e.response.data && e.response.data.error && e.response.data.error.message))) || e || '');
  const code = Number(e && (e.code || e.status || (e.response && e.response.status)));
  return [429, 500, 502, 503, 504].includes(code)
    || /rate.?limit|quota|userRateLimitExceeded|backendError|internalError|timeout|ETIMEDOUT|ECONNRESET|EAI_AGAIN|socket hang up/i.test(msg);
}

async function withDriveRetry(fn, label) {
  let lastErr = null;
  for (let attempt = 1; attempt <= DRIVE_UPLOAD_TRIES; attempt++) {
    try { return await fn(); }
    catch (e) {
      lastErr = e;
      if (attempt >= DRIVE_UPLOAD_TRIES || !isTransientDriveError(e)) break;
      const wait = Math.min(30000, 800 * Math.pow(2, attempt - 1)) + Math.floor(Math.random() * 400);
      console.warn('[CATALOG GDRIVE] retry ' + attempt + '/' + DRIVE_UPLOAD_TRIES + ' for ' + label + ' in ' + wait + 'ms: ' + ((e && e.message) || e));
      await new Promise((r) => setTimeout(r, wait));
    }
  }
  throw lastErr;
}

async function uploadMasterAndEvict(store, mediaKey, position, localPath, product) {
  if (!store) return false;
  const key = driveKey(mediaKey, position);
  const map = loadDriveMap();
  if (!map[key]) {
    let folderId;
    try { folderId = await ensureSourceFolder(store, sourceKeyOf(product)); }
    catch (e) {
      console.warn('[CATALOG GDRIVE] folder unavailable for ' + key + ': ' + ((e && e.message) || e));
      return false;
    }
    const name = driveFileNameFor(product, position);
    let lastErr = null;
    for (let attempt = 1; attempt <= DRIVE_UPLOAD_TRIES; attempt++) {
      try {
        const r = await store.uploadLocalFile(store.account, localPath, name, 'image/webp', folderId);
        if (!r || !r.id) throw new Error('upload returned no file id');
        map[key] = r.id;
        saveDriveMap();
        lastErr = null;
        if (mirrorState && mirrorState.running) mirrorState.driveUploaded = (mirrorState.driveUploaded || 0) + 1;
        break;
      } catch (e) {
        lastErr = e;
        if (attempt >= DRIVE_UPLOAD_TRIES || !isTransientDriveError(e)) break;
        const wait = Math.min(30000, 800 * Math.pow(2, attempt - 1)) + Math.floor(Math.random() * 400);
        console.warn('[CATALOG GDRIVE] upload retry ' + attempt + '/' + DRIVE_UPLOAD_TRIES + ' for ' + key + ' in ' + wait + 'ms: ' + ((e && e.message) || e));
        await new Promise((r) => setTimeout(r, wait));
      }
    }
    if (lastErr) {
      console.warn('[CATALOG GDRIVE] upload failed for ' + key + ': ' + ((lastErr && lastErr.message) || lastErr));
      if (mirrorState && mirrorState.running) mirrorState.driveFailed = (mirrorState.driveFailed || 0) + 1;
      return false;
    }
  }
  try { fs.unlinkSync(localPath); } catch (e) { /* already gone */ }
  return true;
}

// Read a master buffer from the local disk, or from Drive when the local copy was evicted.
async function masterBuffer(store, mediaKey, position, localPath) {
  if (fs.existsSync(localPath)) return fs.readFileSync(localPath);
  const id = store && driveIdFor(mediaKey, position);
  if (store && id) {
    const stream = await store.downloadRemote(store.account, id);
    const chunks = [];
    for await (const c of stream) chunks.push(c);
    return Buffer.concat(chunks);
  }
  return null;
}

// ---------------------------------------------------------------- Drive organiser (one-off)
// Masters uploaded before the per-website/title layout are flat in the catalogue folder with
// handle-based names. This job renames each one from its product title and moves it into the
// per-website sub-folder. It is resumable: finished keys are written to drive-organize.json,
// so a restart continues instead of repeating 11k Drive calls.
let driveOrganiseCache = null;

function loadOrganiseMap() {
  if (!driveOrganiseCache) driveOrganiseCache = readJson(DRIVE_ORGANISE_FILE, {}) || {};
  return driveOrganiseCache;
}
function saveOrganiseMap() {
  try { writeJson(DRIVE_ORGANISE_FILE, driveOrganiseCache || {}); } catch (e) { /* ignore disk issues */ }
}

async function moveAndRename(store, fileId, name, folderId, rootId) {
  try {
    return await store.updateRemoteFile(store.account, fileId, { name, addParents: folderId, removeParents: rootId });
  } catch (e) {
    const msg = String((e && e.message) || e || '');
    // Already in the target folder (or Drive no longer lists the root as a parent).
    if (!/notfound|not found|404|not a parent/i.test(msg)) throw e;
    return store.updateRemoteFile(store.account, fileId, { name, addParents: folderId });
  }
}

async function organizeDriveMasters(state) {
  const store = await getDriveStore();
  if (!store) throw new Error('Google Drive is not configured');
  const rootId = await ensureCatalogFolder(store);
  const { products } = load();
  const byMedia = new Map();
  for (const p of products) {
    const mk = mediaKeyFor(p);
    if (mk && !byMedia.has(mk)) byMedia.set(mk, p);
  }
  const map = loadDriveMap();
  const finished = loadOrganiseMap();
  const keys = Object.keys(map).filter((k) => !finished[k]);
  state.total = keys.length;

  const concurrency = Math.max(1, Math.min(Number(process.env.CATALOG_DRIVE_ORGANIZE_CONCURRENCY) || 5, 12));
  let cursor = 0;
  let sinceSave = 0;
  const worker = async () => {
    while (true) {
      const i = cursor++;
      if (i >= keys.length) return;
      const key = keys[i];
      const slash = key.lastIndexOf('/');
      const mediaKey = slash > 0 ? key.slice(0, slash) : '';
      const position = Number(key.slice(slash + 1));
      const product = mediaKey ? byMedia.get(mediaKey) : null;
      state.current = key;
      if (!product || !Number.isFinite(position)) {
        state.skipped++;
        finished[key] = true;
      } else {
        try {
          const folderId = await ensureSourceFolder(store, sourceKeyOf(product));
          const name = driveFileNameFor(product, position);
          await withDriveRetry(() => moveAndRename(store, map[key], name, folderId, rootId), key);
          state.renamed++;
          state.moved++;
          finished[key] = true;
        } catch (e) {
          state.failed++;
          console.warn('[CATALOG GDRIVE] organize failed for ' + key + ': ' + ((e && e.message) || e));
        }
      }
      state.done++;
      if (++sinceSave >= 50) { sinceSave = 0; saveOrganiseMap(); }
    }
  };
  try {
    await Promise.all(Array.from({ length: concurrency }, () => worker()));
  } catch (e) {
    state.error = (e && e.message) || String(e);
  } finally {
    saveOrganiseMap();
    state.running = false;
    state.finishedAt = new Date().toISOString();
    console.log('[CATALOG GDRIVE] organise finished: renamed=' + state.renamed + ' failed=' + state.failed + ' skipped=' + state.skipped);
  }
  return state;
}

function startDriveOrganize() {
  if (organizePromise) return { alreadyRunning: true, job: organizeState };
  const state = {
    running: true, startedAt: new Date().toISOString(), finishedAt: '',
    total: 0, done: 0, renamed: 0, moved: 0, skipped: 0, failed: 0, error: null, current: '',
  };
  organizeState = state;
  organizePromise = organizeDriveMasters(state)
    .catch((e) => { state.error = (e && e.message) || String(e); state.running = false; state.finishedAt = new Date().toISOString(); console.warn('[CATALOG GDRIVE] organise failed: ' + state.error); })
    .finally(() => { organizePromise = null; });
  return { started: true, job: state };
}

// ---------------------------------------------------------------- purge a source
// Removes every trace of one website: its products from the merged catalogue, the
// per-source JSON, local thumbnails/masters, Drive masters, organiser bookkeeping,
// sync history and pre-purge backups (which still contain its data).
async function purgeSource(sourceKey, state) {
  const key = String(sourceKey || '').trim().toLowerCase();
  const catalog = load();
  const slugPrefix = mediaSlug(key) + '--';
  const remove = catalog.products.filter((p) => sourceKeyOf(p) === key);
  const mediaSet = new Set();
  for (const p of remove) { const mk = mediaKeyFor(p); if (mk) mediaSet.add(mk); }
  try {
    for (const d of fs.readdirSync(MEDIA_DIR, { withFileTypes: true })) {
      if (d.isDirectory() && d.name.startsWith(slugPrefix)) mediaSet.add(d.name);
    }
  } catch (e) { /* no media yet */ }
  for (const k of Object.keys(loadDriveMap())) {
    const slash = k.lastIndexOf('/');
    const mk = slash > 0 ? k.slice(0, slash) : k;
    if (mediaSet.has(mk) || mk.startsWith(slugPrefix)) mediaSet.add(mk);
  }
  state.products = remove.length;
  state.mediaKeys = mediaSet.size;

  // 1) products first, so the site disappears from the app immediately
  state.phase = 'Removing products from the catalogue';
  const remaining = catalog.products.filter((p) => sourceKeyOf(p) !== key);
  const prevSources = (catalog.meta && catalog.meta.sources) || {};
  const sources = buildSourcesMeta(remaining, prevSources);
  delete sources[key];
  const meta = { ...(catalog.meta || {}) };
  meta.productCount = remaining.length;
  meta.variantCount = remaining.reduce((n, p) => n + (Number(p.variantCount) || 0), 0);
  meta.imageCount = remaining.reduce((n, p) => n + (Number(p.imageCount) || 0), 0);
  meta.sources = sources;
  save({ meta, products: remaining, collections: catalog.collections || [] });
  try { fs.unlinkSync(path.join(SOURCES_DIR, sourceSlug(key) + '.json')); } catch (e) { /* already gone */ }

  // 2) local thumbnails (and any master not yet moved to Drive)
  state.phase = 'Deleting VPS thumbnails';
  for (const mk of mediaSet) {
    try { fs.rmSync(path.join(MEDIA_DIR, mk), { recursive: true, force: true }); state.thumbsDeleted++; }
    catch (e) { /* ignore */ }
  }
  refreshMediaSummary();

  // 3) Drive masters
  state.phase = 'Deleting Google Drive masters';
  const store = await getDriveStore();
  const map = loadDriveMap();
  const driveKeys = Object.keys(map).filter((k) => {
    const slash = k.lastIndexOf('/');
    const mk = slash > 0 ? k.slice(0, slash) : k;
    return mediaSet.has(mk) || mk.startsWith(slugPrefix);
  });
  state.driveTotal = driveKeys.length;
  if (store) {
    let cursor = 0;
    let sinceSave = 0;
    const worker = async () => {
      while (cursor < driveKeys.length) {
        const k = driveKeys[cursor++];
        try {
          await withDriveRetry(() => store.deleteRemote(store.account, map[k]), 'purge ' + k);
          state.driveDeleted++;
        } catch (e) {
          state.driveFailed++;
        }
        delete map[k];
        if (++sinceSave >= 50) { sinceSave = 0; saveDriveMap(); }
      }
    };
    await Promise.all(Array.from({ length: 5 }, () => worker()));
  }
  // Even without a Drive account now, drop stale ids so a later reconnect does not
  // resurrect deleted products in the mapping.
  for (const k of driveKeys) delete map[k];
  if (driveKeys.length) saveDriveMap();

  // 4) organiser bookkeeping, backups and history
  state.phase = 'Cleaning bookkeeping and backups';
  try {
    const org = loadOrganiseMap();
    for (const k of Object.keys(org)) {
      const slash = k.lastIndexOf('/');
      const mk = slash > 0 ? k.slice(0, slash) : k;
      if (mediaSet.has(mk) || mk.startsWith(slugPrefix)) delete org[k];
    }
    saveOrganiseMap();
  } catch (e) { /* ignore */ }
  try {
    for (const f of fs.readdirSync(BACKUP_DIR)) {
      try { fs.unlinkSync(path.join(BACKUP_DIR, f)); } catch (e) { /* ignore */ }
    }
  } catch (e) { /* no backups */ }
  if (store) {
    try {
      const folderId = await ensureBackupFolder(store);
      const files = await store.listFolderFiles(store.account, folderId);
      for (const f of files) { try { await store.deleteRemote(store.account, f.id); } catch (e) { /* ignore */ } }
    } catch (e) { /* no archive folder */ }
  }
  try {
    const hist = loadHistory();
    const kept = hist.entries.filter((e) => String(e.source || '').toLowerCase() !== key);
    writeJson(HISTORY_FILE, { entries: kept });
  } catch (e) { /* ignore */ }

  // 5) caches
  downloadStatsCache = { at: 0, data: null };
  localHandles = null;
  cosmeticSourceCache = null;
  driveOrganiseCache = null;

  state.phase = 'Done';
  recordHistory({
    action: 'purge', source: key, triggeredBy: 'dashboard', status: 'success',
    note: `Removed ${remove.length} products, ${state.thumbsDeleted} thumbnail folders and ${state.driveDeleted} Drive masters.`,
  });
  return state;
}

export function startSourcePurge(sourceKey) {
  const key = String(sourceKey || '').trim().toLowerCase();
  if (!key) throw new Error('A source key is required');
  if (key === DEFAULT_SOURCE) throw new Error('brandspoint.ae is managed by its own sync and cannot be purged here.');
  if (purgePromise) return { alreadyRunning: true, job: purgeState };
  const state = {
    running: true, source: key, startedAt: new Date().toISOString(), finishedAt: '', phase: 'Starting',
    products: 0, mediaKeys: 0, thumbsDeleted: 0, driveTotal: 0, driveDeleted: 0, driveFailed: 0, error: null,
  };
  purgeState = state;
  purgePromise = purgeSource(key, state)
    .catch((e) => { state.error = (e && e.message) || String(e); console.warn('[CATALOG PURGE] failed: ' + state.error); })
    .finally(() => {
      state.running = false;
      state.finishedAt = new Date().toISOString();
      purgePromise = null;
    });
  return { started: true, job: state };
}

function fileBytes(p) {
  try { return fs.statSync(p).size; } catch (e) { return 0; }
}

function folderStats(dir) {
  let bytes = 0;
  let files = 0;
  try {
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!d.isFile()) continue;
      const n = fileBytes(path.join(dir, d.name));
      if (n) { bytes += n; files++; }
    }
  } catch (e) { /* missing */ }
  return { bytes, files };
}

async function fetchWithRetry(url, { tries = 3, timeout = 45000 } = {}) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await sourceFetch(url, {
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
  const mediaKey = mediaKeyFor(product);
  const dir = path.join(MEDIA_DIR, mediaKey);
  ensureDir(dir);
  const store = await getDriveStore();
  const images = product.images.slice(0, MAX_IMAGES_PER_PRODUCT);
  let bytes = 0;
  let failed = 0;

  for (const img of images) {
    const dest = path.join(dir, `${img.position}.webp`);
    // Already safely in Drive -> nothing to download (never re-fetch a master we moved away).
    if (!force && store && driveIdFor(mediaKey, img.position)) continue;
    if (!force && fs.existsSync(dest)) { try { bytes += fs.statSync(dest).size; } catch (e) { /* ignore */ } continue; }
    try {
      const buf = await fetchWithRetry(img.src);
      bytes += await storeImage(sharp, buf, dest, { width: MASTER_MAX_W, height: MASTER_MAX_H });
    } catch (e) { failed++; }
  }

  const thumbDest = path.join(dir, 'thumb.webp');
  if (force || !fs.existsSync(thumbDest)) {
    try {
      const first = images[0] || product.images[0];
      if (first) {
        const buf = await masterBuffer(store, mediaKey, first.position, path.join(dir, `${first.position}.webp`))
          || await fetchWithRetry(first.src);
        bytes += await storeImage(sharp, buf, thumbDest, { width: THUMB_W, height: THUMB_W * 2 });
      }
    } catch (e) { failed++; }
  } else {
    try { bytes += fs.statSync(thumbDest).size; } catch (e) { /* ignore */ }
  }

  // Move the full-size masters to Drive and free the VPS copy (thumbnail stays local).
  if (store) {
    for (const img of images) {
      const dest = path.join(dir, `${img.position}.webp`);
      if (fs.existsSync(dest)) await uploadMasterAndEvict(store, mediaKey, img.position, dest, product);
    }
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

  const imagesTotal = queue.reduce((n, p) => n + Math.min(p.images.length, MAX_IMAGES_PER_PRODUCT), 0);
  const thumbsTotal = queue.length;
  const filesTotal = imagesTotal + thumbsTotal;

  mirrorState = {
    running: true, startedAt: now, finishedAt: 0,
    source: source || '',
    productsTotal: queue.length, productsDone: 0,
    imagesTotal, imagesDone: 0,
    thumbsTotal, thumbsDone: 0,
    filesTotal, filesDone: 0,
    total: filesTotal, done: 0,
    failed: 0, bytes: 0, driveUploaded: 0, driveFailed: 0, error: null,
  };

  (async () => {
    try {
      const sharp = await getSharp();
      let cursor = 0;
      const worker = async () => {
        while (cursor < queue.length) {
          const product = queue[cursor++];
          const files = Math.min(product.images.length, MAX_IMAGES_PER_PRODUCT) + 1;
          try {
            const r = await mirrorProduct(sharp, product, { force });
            mirrorState.bytes += r.bytes;
            mirrorState.failed += r.failed;
          } catch (e) {
            mirrorState.failed += files;
          }
          mirrorState.productsDone++;
          mirrorState.imagesDone += Math.min(product.images.length, MAX_IMAGES_PER_PRODUCT);
          mirrorState.thumbsDone++;
          mirrorState.filesDone += files;
          mirrorState.done = mirrorState.filesDone;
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
        products: mirrorState.productsDone,
        images: mirrorState.imagesTotal,
        failed: mirrorState.failed,
        bytes: mirrorState.bytes,
        note: 'Images mirrored as WebP (thumbnails on the VPS, full-size masters on Google Drive when configured)',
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
      const backupFile = await backupCatalog();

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

// ---------------------------------------------------------------- website import
// Paste a store address; the importer tries, in order: Shopify products.json,
// WooCommerce Store API, Magento REST (/rest/V1/products), then sitemap discovery with
// JSON-LD / Open Graph product extraction. The server rejects private/internal addresses
// (SSRF guard).
const IMPORT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let importState = { running: false, startedAt: 0, finishedAt: 0, source: '', phase: '', page: 0, products: 0, error: null, kind: '', added: 0 };

export function importStatus() { return { ...importState }; }

function isPrivateAddress(host) {
  const h = String(host || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return true;
  const v4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const a = Number(v4[1]);
    const b = Number(v4[2]);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (h.includes(':')) return h === '::1' || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80');
  return false;
}

async function assertPublicUrl(raw) {
  let u;
  try { u = new URL(String(raw || '').trim()); } catch (e) { throw new Error('Enter a full address like https://store.com'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('Only http and https links are supported.');
  if (u.username || u.password) throw new Error('Remove the username and password from the address.');
  if (isPrivateAddress(u.hostname)) throw new Error('That address is not reachable from the server.');
  try {
    const { address } = await dns.lookup(u.hostname);
    if (isPrivateAddress(address)) throw new Error('That address is not reachable from the server.');
  } catch (e) {
    if (/not reachable/.test(e.message)) throw e;
    throw new Error('Could not resolve that website: ' + u.hostname);
  }
  return u;
}

async function safeFetch(url, hops = 0, extraHeaders = {}) {
  const res = await sourceFetch(url, {
    redirect: 'manual',
    headers: { 'user-agent': IMPORT_UA, accept: 'application/json, text/plain, */*', ...extraHeaders },
    signal: AbortSignal.timeout(30000),
  });
  if ([301, 302, 303, 307, 308].includes(res.status) && hops < 5) {
    const loc = res.headers.get('location');
    if (!loc) return res;
    const next = new URL(loc, url).href;
    await assertPublicUrl(next);
    return safeFetch(next, hops + 1, extraHeaders);
  }
  return res;
}

async function fetchJsonSafe(url) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await safeFetch(url);
    if (res.status === 429 || res.status === 503) {
      const wait = Number(res.headers.get('retry-after')) * 1000 || 3000;
      await sleep(Math.min(wait, 15000));
      continue;
    }
    if (!res.ok) return { ok: false, status: res.status };
    try { return { ok: true, data: await res.json() }; } catch (e) { return { ok: false, status: res.status, error: 'not json' }; }
  }
  return { ok: false, status: 0 };
}

function guessCurrency(host) {
  const h = String(host || '').toLowerCase();
  if (h.endsWith('.pk')) return 'PKR';
  if (h.endsWith('.ae')) return 'AED';
  if (h.endsWith('.in')) return 'INR';
  if (h.endsWith('.sa')) return 'SAR';
  if (h.endsWith('.uk')) return 'GBP';
  if (h.endsWith('.eu')) return 'EUR';
  return 'USD';
}

async function fetchShopifyFeed(origin, job) {
  const rows = [];
  for (let page = 1; page <= 120; page++) {
    job.phase = 'Shopify products.json';
    job.page = page;
    const r = await fetchJsonSafe(`${origin}/products.json?limit=250&page=${page}`);
    if (!r.ok) return page === 1 ? null : rows;
    const batch = Array.isArray(r.data && r.data.products) ? r.data.products : null;
    if (!batch) return page === 1 ? null : rows;
    if (!batch.length) break;
    rows.push(...batch);
    job.products = rows.length;
    if (batch.length < 250) break;
    await sleep(1200);
  }
  return rows.length ? rows : null;
}

function currencyOfWoo(p) {
  return (p && p.prices && (p.prices.currency_code || p.prices.currencyCode)) || '';
}

function wooToShopifyLike(p, currency) {
  const minor = p.prices && p.prices.currency_minor_unit != null ? Number(p.prices.currency_minor_unit) : 2;
  const range = p.prices && p.prices.price_range;
  const rawPrice = Number((range && range.min_amount) || (p.prices && p.prices.price));
  const price = Number.isFinite(rawPrice) ? rawPrice / (10 ** minor) : null;
  const inStock = p.is_in_stock !== false;
  return {
    id: p.id,
    handle: p.slug || String(p.name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
    title: p.name || '',
    vendor: '',
    product_type: (p.categories && p.categories[0] && p.categories[0].name) || '',
    tags: (p.tags || []).map((t) => t.name).join(', '),
    status: 'active',
    body_html: p.description || p.short_description || '',
    options: [],
    variants: [{
      id: p.id, title: 'Default', sku: p.sku || '', barcode: '',
      price, compare_at_price: null, option1: null,
      inventory_quantity: inStock ? 1 : 0,
      inventory_management: 'woo',
      weight: 0, weight_unit: 'kg',
    }],
    images: (p.images || []).map((im, i) => ({ src: im.src, alt: im.alt || '', position: i })),
    updated_at: null,
    published_at: null,
  };
}

async function fetchWooFeed(origin, job) {
  const rows = [];
  for (let page = 1; page <= 200; page++) {
    job.phase = 'WooCommerce Store API';
    job.page = page;
    const r = await fetchJsonSafe(`${origin}/wp-json/wc/store/products?per_page=100&page=${page}`);
    if (!r.ok) return page === 1 ? null : { rows, currency: currencyOfWoo(rows[0]) };
    if (!Array.isArray(r.data)) return page === 1 ? null : { rows, currency: currencyOfWoo(rows[0]) };
    if (!r.data.length) break;
    rows.push(...r.data);
    job.products = rows.length;
    if (r.data.length < 100) break;
    await sleep(400);
  }
  return rows.length ? { rows, currency: currencyOfWoo(rows[0]) } : null;
}

// ---------------------------------------------------------------- Magento + sitemap scraping
// Not every store is Shopify or WooCommerce. Two more strategies are attempted:
//   1. Magento 2 REST (/rest/V1/products) — public on some stores (dwatson.pk)
//   2. sitemap discovery + JSON-LD / Open Graph product extraction — works on any store
//      that publishes a product sitemap and readable product pages (naheed.pk)
// Stores behind a bot challenge (Cloudflare “Just a moment…”) cannot be read this way; the
// importer reports that clearly instead of pretending the site has no products.

function gunzipIfNeeded(buf) {
  try {
    if (buf && buf.length > 2 && buf[0] === 0x1f && buf[1] === 0x8b) return zlib.gunzipSync(buf);
  } catch (e) { /* not gzip */ }
  return buf;
}

async function fetchTextSafe(url, accept) {
  for (let attempt = 0; attempt < 3; attempt++) {
    let res;
    try { res = await safeFetch(url, 0, { accept: accept || 'text/html,application/xhtml+xml,*/*' }); }
    catch (e) { if (attempt === 2) throw e; await sleep(800 * (attempt + 1)); continue; }
    if (res.status === 429 || res.status === 503) {
      const wait = Number(res.headers.get('retry-after')) * 1000 || 3000;
      await sleep(Math.min(wait, 15000));
      continue;
    }
    if (!res.ok) return { ok: false, status: res.status };
    const buf = gunzipIfNeeded(Buffer.from(await res.arrayBuffer()));
    return { ok: true, status: res.status, text: buf.toString('utf8'), contentType: res.headers.get('content-type') || '' };
  }
  return { ok: false, status: 0 };
}

function extractJsonLdObjects(html) {
  const out = [];
  const re = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) {
    const raw = m[1].trim().replace(/^<!\[CDATA\[/, '').replace(/\]\]>$/, '');
    try {
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        out.push(item);
        if (Array.isArray(item['@graph'])) out.push(...item['@graph'].filter((x) => x && typeof x === 'object'));
        if (item.mainEntity && typeof item.mainEntity === 'object') out.push(item.mainEntity);
      }
    } catch (e) { /* broken block */ }
  }
  return out;
}

function ldHasType(obj, type) {
  const t = obj && obj['@type'];
  const list = Array.isArray(t) ? t : [t];
  return list.some((x) => String(x || '').toLowerCase() === type);
}

function extractLocs(xml) {
  return [...String(xml || '').matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/gi)].map((m) => m[1].trim()).filter(Boolean);
}

function looksLikeBotChallenge(html) {
  const h = String(html || '').slice(0, 6000).toLowerCase();
  return /just a moment|cf-challenge|challenge-platform|attention required|enable javascript and cookies|access denied|bot protection|are you a robot|captcha/.test(h);
}

function extractUrlEntries(xml) {
  const entries = [];
  const re = /<url>([\s\S]*?)<\/url>/gi;
  let m;
  while ((m = re.exec(xml))) {
    const block = m[1];
    const loc = (block.match(/<loc>\s*([^<]+?)\s*<\/loc>/i) || [])[1];
    if (!loc) continue;
    const priority = Number((block.match(/<priority>\s*([\d.]+)/i) || [])[1]);
    entries.push({ loc: decodeEntities(loc.trim()), priority: Number.isFinite(priority) ? priority : null });
  }
  return entries;
}

const SKIP_URL_SEGMENTS = /(^|\/)(blog|news|magazine|articles?|category|categories|collection|collections|catalog|cart|checkout|account|customer|wishlist|compare|search|cms|pages?|contact|about|faq|help|stores?|store-locator|brands?|manufacturers?|media|static|app|reviews?|gallery|events?|privacy|terms|shipping|returns?|login|register|orders?|track|sitemap|feed|rss|tags?|author|password|newsletter|careers?|jobs?|lookbook|guides?)(\/|$)/i;

function likelyProductUrl(entry, usePriority) {
  let u;
  try { u = new URL(entry.loc); } catch (e) { return false; }
  const p = u.pathname;
  if (!p || p === '/') return false;
  if (/\.(jpe?g|png|webp|gif|svg|ico|pdf|xml|gz|css|js|json|woff2?|mp4|zip)$/i.test(p)) return false;
  if (SKIP_URL_SEGMENTS.test(p)) return false;
  if (usePriority && entry.priority != null && entry.priority < 0.7) return false;
  return (p.split('/').filter(Boolean).pop() || '').length >= 3;
}

function metaContents(html, key) {
  const out = [];
  const esc = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp('<meta[^>]*(?:property|name)=["\']' + esc + '["\'][^>]*>', 'gi');
  for (const m of String(html || '').matchAll(re)) {
    const c = (m[0].match(/content=["\']([^"\']*)["\']/i) || [])[1];
    if (c) out.push(c);
  }
  const re2 = new RegExp('<meta[^>]*content=["\']([^"\']*)["\'][^>]*(?:property|name)=["\']' + esc + '["\'][^>]*>', 'gi');
  for (const m of String(html || '').matchAll(re2)) out.push(m[1]);
  return out;
}

const BAD_IMAGE_WORD_RE = /(ellipsis|no[-_]?image|default[-_]?image|placeholder|sprite|spinner|loader)/i;
const BAD_IMAGE_NAME_RE = /(^|[-_.@])(logo|icon|chevron|caret|arrow|hamburger|close|menu|search|cart|user|account|heart|star|rating|social|facebook|instagram|twitter|youtube|whatsapp|play|video|zoom|flag|favicon|swatch|badge|payment|visa|mastercard|amex|paypal|avatar|blank|transparent|pixel|tracking)([-_.@]|$)/i;
const UI_IMAGE_PATH_RE = /\/(static|frontend|theme|skin|assets|icons?|images\/(?:icons?|ui|flags?|payments?))\//i;
const PRODUCT_IMAGE_PATH_RE = /\/(catalog\/product|media\/catalog\/product|products?\/|product\/|files\/|cdn\/|uploads?\/|media\/)/i;

function imageNameOf(url) {
  try { return decodeURIComponent(new URL(url).pathname.split('/').pop() || ''); }
  catch (e) { return String(url || '').split('/').pop() || ''; }
}

function imageLooksUi(url) {
  const name = imageNameOf(url);
  if (BAD_IMAGE_WORD_RE.test(name) || BAD_IMAGE_NAME_RE.test(name)) return true;
  try { if (UI_IMAGE_PATH_RE.test(new URL(url).pathname)) return true; } catch (e) { /* ignore */ }
  return false;
}

function isProductishImage(url) {
  if (imageLooksUi(url)) return false;
  try { return PRODUCT_IMAGE_PATH_RE.test(new URL(url).pathname); } catch (e) { return false; }
}

function cleanImageUrl(raw) {
  let s = String(raw || '').trim().replace(/\\\//g, '/');
  if (!s || /^data:/i.test(s)) return '';
  if (s.startsWith('//')) s = 'https:' + s;
  if (/^http:\/\//i.test(s)) s = 'https://' + s.slice(7);
  if (!/^https?:\/\//i.test(s)) return '';
  s = s.split(/["'<>]/)[0].trim();
  // Magento keeps resized copies under /cache/<hash>/ — the original sits one level up.
  s = s.replace(/\/cache\/[0-9a-f]{16,}\//i, '/').split('#')[0];
  // OpenCart keeps resized copies under /image/cache/catalog/ with a -WxH suffix;
  // the original is /image/catalog/… without the size suffix.
  if (/\/image\/cache\/catalog\//i.test(s)) {
    s = s.replace(/\/image\/cache\/catalog\//i, '/image/catalog/');
    s = s.replace(/-\d+x\d+[wh]?((?:\.(?:jpe?g|png|webp|avif)))(?:\.webp)?$/i, '$1');
  }
  if (BAD_IMAGE_WORD_RE.test(imageNameOf(s))) return '';
  if (!/\.(jpe?g|png|webp|avif)(\?|$)/i.test(s)) return '';
  return s;
}

function imageCandidatesFromPage(html, ld) {
  const flat = String(html || '').replace(/\\\//g, '/');
  const found = [];
  const push = (u) => { const c = cleanImageUrl(u); if (c) found.push(c); };
  const ldImg = ld && ld.image;
  if (typeof ldImg === 'string') push(ldImg);
  else if (Array.isArray(ldImg)) ldImg.forEach((x) => push(typeof x === 'string' ? x : (x && x.url)));
  else if (ldImg && ldImg.url) push(ldImg.url);
  metaContents(html, 'og:image').forEach(push);
  metaContents(html, 'og:image:secure_url').forEach(push);
  metaContents(html, 'twitter:image').forEach(push);
  for (const m of flat.matchAll(/https?:\/\/[^"'\s<>]+?\.(?:jpe?g|png|webp|avif)(?:\?[^"'\s<>]*)?/gi)) push(m[0]);

  const seen = new Set();
  const unique = [];
  for (const u of found) {
    const key = u.split('?')[0].toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(u);
  }
  // Prefer images that live under a product/media path; UI icons and carousel arrows
  // share the page but are not photography.
  const productish = unique.filter(isProductishImage);
  const keep = productish.length ? productish : unique.filter((u) => !imageLooksUi(u));
  return keep.slice(0, 8);
}

function decodeJsEscapes(s) {
  return String(s || '').replace(/\\u([0-9a-f]{4})/gi, (m, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\\//g, '/');
}

function skuFromPage(html, ld) {
  const direct = String((ld && (ld.sku || ld.mpn)) || '').trim();
  if (direct) return direct;
  const m = String(html || '').match(/productSku\s*:\s*["']([^"']+)["']/i);
  if (m) return decodeJsEscapes(m[1]).trim();
  const m2 = String(html || '').match(/["']sku["']\s*:\s*["']([^"']+)["']/i);
  return m2 ? decodeJsEscapes(m2[1]).trim() : '';
}

async function scrapeProductPage(url, host) {
  let r;
  try { r = await fetchTextSafe(url, 'text/html,application/xhtml+xml'); }
  catch (e) { return { product: null, error: true }; }
  if (!r.ok) return { product: null, blocked: r.status === 403 || r.status === 429 || r.status === 503 };
  const html = r.text || '';
  if (html.length < 200) return { product: null };
  if (looksLikeBotChallenge(html)) return { product: null, blocked: true };
  const objects = extractJsonLdObjects(html);
  const ld = objects.find((o) => ldHasType(o, 'product') || ldHasType(o, 'productgroup'));
  const ogType = (metaContents(html, 'og:type')[0] || '').toLowerCase();
  if (!ld && !ogType.includes('product')) return { product: null };

  const offersRaw = ld && ld.offers;
  const offer = Array.isArray(offersRaw) ? (offersRaw.find(Boolean) || {}) : (offersRaw || {});
  const spec = (offer && offer.priceSpecification) || {};
  const price = num(offer.price != null ? offer.price : (spec.price != null ? spec.price : (offer.lowPrice != null ? offer.lowPrice : null)));
  const currency = String(offer.priceCurrency || spec.priceCurrency || metaContents(html, 'product:price:currency')[0] || guessCurrency(host)).toUpperCase();
  const avail = String(offer.availability || metaContents(html, 'product:availability')[0] || '');
  const inStock = !/outofstock|out of stock|sold ?out|discontinued|unavailable/i.test(avail);
  const title = String((ld && ld.name) || metaContents(html, 'og:title')[0] || '').trim();
  if (!title) return { product: null };

  let pathname = '/';
  try { pathname = new URL(url).pathname; } catch (e) { /* ignore */ }
  let handle = decodeURIComponent(pathname.split('/').filter(Boolean).pop() || '').replace(/\.html?$/i, '');
  handle = handle.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  if (!handle) handle = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

  const brandRaw = ld && ld.brand;
  const vendor = typeof brandRaw === 'string' ? brandRaw : ((brandRaw && brandRaw.name) || '');
  let category = '';
  if (ld && ld.category) category = Array.isArray(ld.category) ? String(ld.category[0] || '') : String(ld.category);
  if (!category) {
    const crumbs = objects.find((o) => ldHasType(o, 'breadcrumblist'));
    if (crumbs && Array.isArray(crumbs.itemListElement)) {
      const names = crumbs.itemListElement.map((x) => (x.item && (x.item.name || x.name)) || x.name).filter(Boolean);
      category = names.slice(-1)[0] || '';
    }
  }
  const sku = skuFromPage(html, ld);
  const barcode = String((ld && (ld.gtin13 || ld.gtin12 || ld.gtin14 || ld.gtin)) || '').trim();
  const description = String((ld && ld.description) || metaContents(html, 'og:description')[0] || '');
  const images = imageCandidatesFromPage(html, ld);

  return {
    product: {
      id: 'web-' + handle,
      handle,
      title,
      vendor,
      product_type: category,
      tags: '',
      status: 'active',
      body_html: description,
      options: [],
      variants: [{
        id: 'web-' + handle, title: 'Default', sku, barcode,
        price, compare_at_price: null,
        inventory_quantity: inStock ? 1 : 0, inventory_management: 'web',
        weight: 0, weight_unit: 'kg',
      }],
      images: images.map((src, i) => ({ src, alt: '', position: i })),
      updated_at: null,
      published_at: null,
      productUrl: url,
      currency,
    },
  };
}

async function collectSitemapEntries(origin, job) {
  const seed = [];
  try {
    const rb = await fetchTextSafe(`${origin}/robots.txt`, 'text/plain');
    if (rb.ok) for (const m of rb.text.matchAll(/^\s*sitemap:\s*(\S+)/gim)) seed.push(m[1].trim());
  } catch (e) { /* no robots */ }
  for (const p of ['/sitemap.xml', '/sitemap_index.xml', '/sitemap-index.xml', '/pub/media/sitemap.xml', '/media/sitemap.xml', '/sitemap_index.xml.gz']) {
    seed.push(new URL(p, origin).href);
  }
  const queue = [...new Set(seed)];
  const seen = new Set();
  const entries = [];
  let fetched = 0;
  let blocked = 0;
  while (queue.length && fetched < 60) {
    const url = queue.shift();
    if (seen.has(url)) continue;
    seen.add(url);
    let r;
    try { r = await fetchTextSafe(url, 'application/xml,text/xml,*/*'); } catch (e) { continue; }
    if (!r.ok) {
      if (r.status === 403 || r.status === 429 || r.status === 503) blocked++;
      continue;
    }
    if (looksLikeBotChallenge(r.text)) { blocked++; continue; }
    if (!/<(sitemapindex|urlset)\b/i.test(r.text)) continue;
    fetched++;
    job.phase = 'Reading sitemaps';
    const locs = extractLocs(r.text);
    if (/<sitemapindex\b/i.test(r.text)) {
      // When an index covers many locales, keep the English set only.
      const english = locs.filter((l) => /([/_\-]en([/_\-]|$))/i.test(l));
      for (const loc of (english.length ? english : locs)) if (!seen.has(loc)) queue.push(loc);
    } else {
      entries.push(...extractUrlEntries(r.text));
    }
    await sleep(120);
  }
  return { entries, blocked };
}

async function fetchScrapedFeed(origin, job, { maxPages = 5000 } = {}) {
  const host = new URL(origin).hostname;
  job.phase = 'Looking for a sitemap';
  const sitemap = await collectSitemapEntries(origin, job);
  const entries = sitemap.entries;
  if (!entries.length) {
    if (sitemap.blocked) {
      throw new Error('This website blocks automated access (HTTP 403/429) — it is behind a bot challenge, so neither its sitemap nor its product pages can be read from the server.');
    }
    return null;
  }
  const candidates = [];
  const seen = new Set();
  // Some sitemaps mark products with a high priority and categories lower (naheed.pk).
  // Others use one priority everywhere, so only filter when the sitemap actually separates them.
  const maxPriority = entries.reduce((m, e) => Math.max(m, e.priority == null ? 0 : e.priority), 0);
  const usePriority = maxPriority >= 0.9;
  for (const e of entries) {
    if (!likelyProductUrl(e, usePriority)) continue;
    const key = e.loc.replace(/[?#].*$/, '');
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push(e.loc);
    if (candidates.length >= maxPages) break;
  }
  if (!candidates.length) {
    if (sitemap.blocked) {
      throw new Error('This website blocks automated access (HTTP 403/429) — its product sitemap is behind a bot challenge, so the catalogue cannot be read from the server.');
    }
    return null;
  }

  job.phase = 'Reading product pages';
  job.page = 0;
  const rows = [];
  let cursor = 0;
  let blocked = 0;
  let errors = 0;
  const concurrency = Math.max(1, Math.min(Number(process.env.CATALOG_IMPORT_CONCURRENCY) || 6, 10));
  const worker = async () => {
    while (cursor < candidates.length) {
      const i = cursor++;
      job.page = cursor;
      try {
        const out = await scrapeProductPage(candidates[i], host);
        if (out.blocked) blocked++;
        else if (out.product) { rows.push(out.product); job.products = rows.length; }
      } catch (e) { errors++; }
      await sleep(60 + Math.floor(Math.random() * 140));
    }
  };
  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  if (!rows.length) {
    if (blocked) {
      throw new Error('This website blocks automated access (HTTP 403/429). It is behind a bot challenge, so its product pages cannot be read from the server.');
    }
    return null;
  }
  return { rows, blocked, errors, pages: candidates.length };
}

async function fetchMagentoRest(origin, job) {
  const rows = [];
  const pageSize = 100;
  const maxPages = Math.max(1, Math.min(Number(process.env.CATALOG_IMPORT_MAGENTO_MAX_PAGES) || 400, 400));
  for (let page = 1; page <= maxPages; page++) {
    job.phase = 'Magento REST /rest/V1/products';
    job.page = page;
    const r = await fetchJsonSafe(`${origin}/rest/V1/products?searchCriteria%5BpageSize%5D=${pageSize}&searchCriteria%5BcurrentPage%5D=${page}`);
    if (!r.ok) return page === 1 ? null : rows;
    const items = r.data && r.data.items;
    if (!Array.isArray(items)) return page === 1 ? null : rows;
    if (!items.length) break;
    // Skip disabled products and child products that are "not visible individually".
    for (const it of items) {
      if (Number(it.status) !== 1) continue;
      if (Number(it.visibility) === 1) continue;
      rows.push(it);
    }
    job.products = rows.length;
    const total = Number(r.data.total_count) || 0;
    if (total && rows.length >= total) break;
    if (items.length < pageSize) break;
    await sleep(300);
  }
  return rows.length ? rows : null;
}

async function magentoLookups(origin) {
  const brands = new Map();
  const cats = new Map();
  try {
    const r = await fetchJsonSafe(`${origin}/rest/V1/products/attributes/manufacturer/options`);
    if (r.ok && Array.isArray(r.data)) {
      for (const o of r.data) if (o && o.value != null && o.label) brands.set(String(o.value), String(o.label));
    }
  } catch (e) { /* optional */ }
  try {
    const r = await fetchJsonSafe(`${origin}/rest/V1/categories`);
    if (r.ok && r.data) {
      const walk = (node) => {
        if (!node || typeof node !== 'object') return;
        if (node.id != null && node.name) cats.set(String(node.id), { name: String(node.name), level: Number(node.level) || 0 });
        for (const c of node.children_data || []) walk(c);
      };
      walk(r.data);
    }
  } catch (e) { /* optional */ }
  return { brands, cats };
}

async function magentoSuffix(origin, handle) {
  if (!handle) return '';
  for (const suffix of ['.html', '']) {
    try {
      const r = await sourceFetch(`${origin}/${handle}${suffix}`, {
        redirect: 'follow',
        headers: { 'user-agent': IMPORT_UA },
        signal: AbortSignal.timeout(15000),
      });
      if (r.ok) { try { if (r.body) await r.body.cancel(); } catch (e) { /* ignore */ } return suffix; }
    } catch (e) { /* try next */ }
  }
  return '';
}

function magentoToShopifyLike(p, origin, lookups, urlSuffix = '') {
  const attrs = {};
  for (const a of p.custom_attributes || []) if (a && a.attribute_code) attrs[a.attribute_code] = a.value;
  const handle = String(attrs.url_key || p.sku || p.id || '').trim();
  const media = (p.media_gallery_entries || [])
    .filter((m) => m && !m.disabled && String(m.media_type || 'image') === 'image' && m.file)
    .sort((a, b) => (Number(a.position) || 0) - (Number(b.position) || 0));
  let ids = attrs.category_ids;
  if (typeof ids === 'string') { try { ids = JSON.parse(ids); } catch (e) { ids = ids.split(','); } }
  const chosenCat = Array.isArray(ids)
    ? ids.map((id) => lookups.cats.get(String(id))).filter(Boolean).sort((a, b) => b.level - a.level)[0]
    : null;
  return {
    id: 'magento-' + (p.id || p.sku),
    handle,
    title: p.name || '',
    vendor: lookups.brands.get(String(attrs.manufacturer || '')) || '',
    product_type: chosenCat ? chosenCat.name : '',
    tags: '',
    status: Number(p.status) === 1 ? 'active' : 'draft',
    body_html: attrs.description || attrs.short_description || '',
    options: [],
    variants: [{
      id: p.id, title: 'Default', sku: p.sku || '', barcode: '',
      price: p.price, compare_at_price: null,
      inventory_quantity: null, inventory_management: null,
      weight: Number(p.weight) || 0, weight_unit: 'kg',
    }],
    images: media.map((m, i) => ({
      src: `${origin}/media/catalog/product${m.file}`,
      alt: m.label || '',
      position: Number(m.position) || i,
    })),
    updated_at: p.updated_at || null,
    published_at: null,
    productUrl: `${origin}/${handle}${urlSuffix}`,
  };
}

/** Fetch a store by URL and merge it in as a new source. Runs in the background. */
export async function importSourceFromUrl({ url, maxPages = 0 } = {}) {
  if (importState.running) return { started: false, alreadyRunning: true, job: importStatus() };
  const u = await assertPublicUrl(url);
  const origin = u.origin;
  const sourceKey = u.hostname.replace(/^www\./i, '').toLowerCase();
  if (sourceKey === 'brandspoint.ae') {
    throw new Error('brandspoint.ae already has its own Shopify sync — use Fetch products on its card.');
  }
  const pageCap = Math.max(50, Number(maxPages) || Number(process.env.CATALOG_IMPORT_MAX_PAGES) || 5000);
  const startedAt = new Date().toISOString();
  importState = { running: true, startedAt: Date.now(), finishedAt: 0, source: sourceKey, phase: 'Detecting the product feed', page: 0, products: 0, error: null, kind: '', added: 0 };

  (async () => {
    try {
      let kind = '';
      let raw = [];
      let currency = guessCurrency(sourceKey);

      const shopify = await fetchShopifyFeed(origin, importState);
      if (shopify && shopify.length) {
        kind = 'shopify';
        raw = shopify;
      }
      if (!raw.length) {
        const woo = await fetchWooFeed(origin, importState);
        if (woo && woo.rows.length) {
          kind = 'woocommerce';
          currency = woo.currency || currency;
          raw = woo.rows.map((p) => wooToShopifyLike(p));
        }
      }
      if (!raw.length) {
        const magento = await fetchMagentoRest(origin, importState);
        if (magento && magento.length) {
          const lookups = await magentoLookups(origin);
          const firstAttrs = {};
          for (const a of (magento[0].custom_attributes || [])) if (a && a.attribute_code) firstAttrs[a.attribute_code] = a.value;
          const suffix = await magentoSuffix(origin, String(firstAttrs.url_key || magento[0].sku || '').trim());
          kind = 'magento';
          raw = magento.map((p) => magentoToShopifyLike(p, origin, lookups, suffix));
        }
      }
      if (!raw.length) {
        const scraped = await fetchScrapedFeed(origin, importState, { maxPages: pageCap });
        if (scraped && scraped.rows.length) {
          kind = 'sitemap';
          raw = scraped.rows;
        }
      }
      if (!raw.length) {
        throw new Error('No public product data found. Tried Shopify, WooCommerce, Magento REST and sitemap scraping. The website may hide its catalogue behind a login or a bot challenge.');
      }

      // Handles must be unique: two products can share a slug (e.g. a category and a product).
      const seenHandles = new Set();
      for (const p of raw) {
        let h = String(p.handle || '').trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
        if (!h) continue;
        h = h.slice(0, 140);
        if (seenHandles.has(h)) {
          let n = 2;
          while (seenHandles.has(`${h}-${n}`)) n++;
          h = `${h}-${n}`;
        }
        p.handle = h;
        seenHandles.add(h);
      }

      importState.phase = 'Saving';
      const list = [];
      for (const p of raw) {
        const np = normaliseProduct(p, { currency, baseUrl: origin });
        if (!np.handle) continue;
        if (p.productUrl) np.productUrl = p.productUrl;
        list.push(np);
      }
      if (!list.length) throw new Error('The website returned products but none had a usable handle.');
      for (const p of list) { p.source = sourceKey; p.sourceUrl = p.productUrl; }

      const finishedAt = new Date().toISOString();
      const previous = load();
      const merged = [...list, ...previous.products.filter((p) => sourceKeyOf(p) !== sourceKey)]
        .sort((a, b) => String(a.title || '').localeCompare(String(b.title || '')));
      const sources = buildSourcesMeta(merged, previous.meta.sources || {});
      if (sources[sourceKey]) {
        sources[sourceKey].lastFetchedAt = finishedAt;
        sources[sourceKey].currency = currency;
      }
      writeSourceFile(sourceKey, list, { fetchedAt: finishedAt, currency, kind, origin });
      save({
        meta: {
          ...previous.meta,
          productCount: merged.length,
          variantCount: merged.reduce((n, p) => n + (Number(p.variantCount) || 0), 0),
          imageCount: merged.reduce((n, p) => n + (Number(p.imageCount) || 0), 0),
          sources,
          lastSync: { source: sourceKey, at: finishedAt, products: list.length },
        },
        products: merged,
        collections: previous.collections || [],
      });
      importState.kind = kind;
      importState.added = list.length;
      importState.products = list.length;
      importState.finishedAt = Date.now();
      recordHistory({
        action: 'import',
        source: sourceKey,
        triggeredBy: 'dashboard',
        startedAt,
        finishedAt,
        status: 'success',
        products: list.length,
        variants: list.reduce((n, p) => n + (Number(p.variantCount) || 0), 0),
        images: list.reduce((n, p) => n + (Number(p.imageCount) || 0), 0),
        totalProducts: merged.length,
        note: `Imported from ${origin} (${kind}).`,
      });
    } catch (e) {
      importState.error = e.message || String(e);
      recordHistory({
        action: 'import', source: sourceKey, triggeredBy: 'dashboard',
        startedAt, finishedAt: new Date().toISOString(), status: 'error',
        error: importState.error,
      });
    } finally {
      importState.running = false;
      if (!importState.finishedAt) importState.finishedAt = Date.now();
    }
  })();

  return { started: true, source: sourceKey };
}

// ---------------------------------------------------------------- query
function facets(all = false) {
  if (all && FACETS_ALL) return FACETS_ALL;
  if (!all && FACETS) return FACETS;
  const { products, collections } = load();
  const scopeKeys = all ? null : cosmeticSourceKeys();
  const scoped = scopeKeys ? products.filter((p) => scopeKeys.has(sourceKeyOf(p))) : products;
  const count = (key) => {
    const map = new Map();
    for (const p of scoped) {
      const v = p[key];
      if (!v) continue;
      map.set(v, (map.get(v) || 0) + 1);
    }
    return [...map.entries()].map(([name, n]) => ({ name, count: n })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  };
  const out = {
    brands: count('vendor'),
    types: count('productType'),
    collections: (collections || []).filter((c) => c.productCount > 0).map((c) => ({ name: c.handle, label: c.title, count: c.productCount })),
    total: scoped.length,
  };
  if (all) FACETS_ALL = out; else FACETS = out;
  return out;
}

function lite(p) {
  const locals = loadLocalHandles();
  const mediaKey = mediaKeyFor(p);
  const hasLocal = locals.has(mediaKey);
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
    thumb: hasLocal ? `/catalog-media/${mediaKey}/thumb.webp` : null,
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

export function queryCatalog({ q = '', brand = '', type = '', collection = '', source = '', inStock = false, page = 1, limit = 25, sort = 'title', all = false } = {}) {
  const { products, meta } = load();
  // Browsing one specific source, or all=1, shows everything. Otherwise the
  // Cosmetics database is limited to beauty sources so general stores cannot
  // pollute it with groceries, stationery or footwear.
  const scopeKeys = (all || source) ? null : cosmeticSourceKeys();
  let rows = products.filter((p) => !scopeKeys || scopeKeys.has(sourceKeyOf(p)));
  rows = rows.filter((p) => matches(p, q));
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
    const mediaKey = mediaKeyFor(p);
    const storedLocal = mediaExists(mediaKey, `${img.position}.webp`);
    const driveId = driveIdFor(mediaKey, img.position);
    const stored = storedLocal || !!driveId;
    return {
      ...img,
      master: stored ? `/catalog-media/${mediaKey}/${img.position}.webp` : null,
      thumb: mediaExists(mediaKey, 'thumb.webp') ? `/catalog-media/${mediaKey}/thumb.webp` : null,
      stored,
      drive: !!driveId,
    };
  });
  const collectionsDetail = (collections || [])
    .filter((c) => p.collectionHandles.includes(c.handle))
    .map((c) => ({ handle: c.handle, title: c.title, url: c.url }));
  return { ok: true, meta, product: { ...p, images, collectionsDetail } };
}

/**
 * Cross-source lookup used by the e-commerce agent: exact SKU, barcode or cleaned
 * title first, then a conservative token-overlap match (spelling and size-safe).
 * Returns full product data (description, tags, images, prices).
 */
export function findCatalogueMatches({ sku = '', barcode = '', title = '', brand = '' } = {}, limit = 5, opts = {}) {
  const { products: allProducts } = load();
  const scopeKeys = opts.all ? null : cosmeticSourceKeys();
  const products = scopeKeys ? allProducts.filter((p) => scopeKeys.has(sourceKeyOf(p))) : allProducts;
  const clean = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const norm = (s) => clean(s)
    .replace(/moisturis/g, 'moisturiz')
    .replace(/colour/g, 'color')
    .replace(/favour/g, 'favor')
    .replace(/serum/g, 'serum');
  const STOP = new Set(['and', 'for', 'the', 'with', 'to', 'of', 'in', 'a', 'an', 'by', 'skin', 'new', 'pcs', 'pc', 'size', 'oz', 'ml', 'gm', 'gram', 'grams', 'kg', 'ltr']);
  const tokens = (s) => norm(s).split(' ').filter((t) => t
    && !STOP.has(t)
    && !/^\d+$/.test(t)
    && !/^\d+(ml|g|oz|kg|l|pcs?|x\d+)$/.test(t)
    && t.length >= 3);

  const wantSku = String(sku || '').trim().toLowerCase();
  const wantBarcode = String(barcode || '').trim();
  const wantTitle = clean(title);

  const matchIn = (list) => {
    let rows = list.filter((p) => {
      if (wantSku && (p.skus || []).some((s) => String(s).toLowerCase() === wantSku)) return true;
      if (wantBarcode && (p.barcodes || []).includes(wantBarcode)) return true;
      if (wantTitle && clean(p.title) === wantTitle) return true;
      return false;
    });

    if (!rows.length) {
      const query = tokens(title);
      if (query.length >= 3) {
        const brandKey = tokens(brand)[0] || '';
        const scored = [];
        for (const p of list) {
          const pt = new Set(tokens(p.title));
          let overlap = 0;
          for (const t of query) if (pt.has(t)) overlap++;
          const ratio = overlap / query.length;
          if (overlap < 3 || ratio < 0.7) continue;
          const vendorHit = brandKey && norm(p.vendor).includes(brandKey) ? 1 : 0;
          scored.push({ p, overlap, ratio, vendorHit });
        }
        scored.sort((a, b) => (b.vendorHit - a.vendorHit) || (b.overlap - a.overlap) || (a.p.handle.length - b.p.handle.length));
        rows = scored.slice(0, limit).map((x) => x.p);
      }
    }
    return rows;
  };

  // Prefer cosmetics sources, but fall back to the full catalogue so a product that
  // only a general store stocks (e.g. a cleanser on a supermarket feed) still matches.
  let rows = matchIn(products);
  if (!rows.length && scopeKeys) rows = matchIn(allProducts);

  return rows.slice(0, limit).map((p) => ({
    source: p.source || '',
    handle: p.handle,
    title: p.title,
    vendor: p.vendor,
    productType: p.productType,
    tags: p.tags || [],
    description: p.description || '',
    descriptionHtml: p.descriptionHtml || '',
    skus: p.skus || [],
    barcodes: p.barcodes || [],
    priceFrom: p.priceFrom,
    priceTo: p.priceTo,
    currency: p.currency,
    productUrl: p.productUrl,
    images: (p.images || []).map((i) => ({ src: i.src, alt: i.alt })),
  }));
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
    media: { ...getMediaSummary(), mirroring: mirrorState.running, driveMasters: Object.keys(loadDriveMap()).length },
    sources: sourceList(),
    history: loadHistory().entries.slice(0, 20),
    mirror: {
      running: mirrorState.running,
      source: mirrorState.source || '',
      done: mirrorState.filesDone,
      total: mirrorState.filesTotal,
      filesDone: mirrorState.filesDone,
      filesTotal: mirrorState.filesTotal,
      imagesDone: mirrorState.imagesDone,
      imagesTotal: mirrorState.imagesTotal,
      productsDone: mirrorState.productsDone,
      productsTotal: mirrorState.productsTotal,
      failed: mirrorState.failed,
      bytes: mirrorState.bytes,
      driveUploaded: mirrorState.driveUploaded || 0,
      driveFailed: mirrorState.driveFailed || 0,
      percent: mirrorState.filesTotal
        ? Math.min(100, Math.round((mirrorState.filesDone / mirrorState.filesTotal) * 100))
        : 0,
      lastError: mirrorState.error,
    },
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
        image: firstImage ? `/catalog-media/${mediaKeyFor(p)}/0.webp` : null,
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
// ---------------------------------------------------------------- verified image by barcode
// Open Beauty Facts is barcode-exact and open (ODbL), so a photo it returns belongs
// to the same GTIN as the product — far safer than a keyword image search. Disable
// with CATALOG_OBF_ENRICH=0.
const OBF_DISABLED = String(process.env.CATALOG_OBF_ENRICH || '1') === '0';
const OBF_CACHE = new Map();

export async function lookupBarcodeImage(barcode) {
  const code = String(barcode || '').replace(/[^0-9]/g, '');
  if (code.length < 8 || code.length > 14) return null;
  if (OBF_CACHE.has(code)) return OBF_CACHE.get(code);
  const fields = 'code,product_name,product_name_en,brands,brands_tags,image_front_url,image_url,selected_images,categories_tags,product_type';
  const url = `https://world.openbeautyfacts.org/api/v2/product/${code}.json?fields=${encodeURIComponent(fields)}`;
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'WhatAnAgent/1.0 (product image lookup)' },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) { OBF_CACHE.set(code, null); return null; }
    const data = await res.json();
    const p = data && data.product;
    if (!p) { OBF_CACHE.set(code, null); return null; }
    const images = [];
    const add = (u) => { if (u && !images.includes(u)) images.push(u); };
    const sel = p.selected_images && p.selected_images.front;
    if (sel) {
      if (sel.display && sel.display.en) add(sel.display.en);
      if (sel.small && sel.small.en) add(sel.small.en);
      if (sel.thumb && sel.thumb.en) add(sel.thumb.en);
    }
    add(p.image_front_url);
    add(p.image_url);
    if (!images.length) { OBF_CACHE.set(code, null); return null; }
    const out = {
      source: 'openbeautyfacts',
      barcode: code,
      brand: String(p.brands || '').trim(),
      name: String(p.product_name || p.product_name_en || '').trim(),
      categories: (p.categories_tags || []).map((c) => String(c).replace(/^[a-z]{2}:/, '')),
      images: images.slice(0, 4),
    };
    OBF_CACHE.set(code, out);
    return out;
  } catch (e) {
    OBF_CACHE.set(code, null);
    return null;
  }
}

export function registerCatalogRoutes(app) {
  const api = '/api/catalog';
  const syncToken = String(process.env.CATALOG_SYNC_TOKEN || '');
  const guard = (req, res, next) => {
    if (!syncToken) return next();
    if (String(req.query.token || req.headers['x-catalog-token'] || '') === syncToken) return next();
    res.status(401).json({ ok: false, error: 'Catalog token required' });
  };

  load();

  app.get(api + '/status', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const st = catalogStatus();
    st.organize = organizeState;
    st.purge = purgeState;
    st.import = importStatus();
    st.proxy = proxyStatus();
    try {
      const store = await getDriveStore();
      st.drive = store
        ? { enabled: true, accountId: store.account.id, email: store.account.email || '', folder: DRIVE_FOLDER_NAME }
        : { enabled: false };
    } catch (e) { st.drive = { enabled: false, error: (e && e.message) || String(e) }; }
    res.json(st);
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

  // Add a website by URL (Shopify, WooCommerce, Magento REST or a sitemap scraper).
  app.post(api + '/sources/import', guard, async (req, res) => {
    try {
      const body = req.body || {};
      const out = await importSourceFromUrl({
        url: body.url || req.query.url,
        maxPages: Number(body.maxPages || req.query.maxPages) || 0,
      });
      if (out.alreadyRunning) return res.json({ ok: true, ...out });
      res.status(202).json({ ok: true, ...out });
    } catch (e) {
      res.status(400).json({ ok: false, error: e.message || String(e) });
    }
  });

  app.get(api + '/sources/import/status', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ ok: true, job: importStatus() });
  });

  // Product lookup for the e-commerce agent (SKU / barcode / title, with images).
  app.get(api + '/match', (req, res) => {
    res.set('Cache-Control', 'no-store');
    const matches = findCatalogueMatches({
      sku: req.query.sku || '',
      barcode: req.query.barcode || '',
      title: req.query.title || '',
      brand: req.query.brand || '',
    }, Math.min(Number(req.query.limit) || 3, 10), { all: String(req.query.all || '') === '1' });
    res.json({ ok: true, matches });
  });

  // Verified product photo by GTIN/EAN via Open Beauty Facts (barcode-exact).
  app.get(api + '/image-by-barcode', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (OBF_DISABLED) {
      return res.status(503).json({ ok: false, error: 'Barcode image lookup is disabled (set CATALOG_OBF_ENRICH=1).' });
    }
    const barcode = String(req.query.barcode || '').trim();
    if (!barcode) return res.status(400).json({ ok: false, error: 'barcode is required' });
    const found = await lookupBarcodeImage(barcode);
    if (!found) return res.json({ ok: true, found: false, barcode });
    const wantBrand = String(req.query.brand || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ')[0] || '';
    const hay = `${found.brand} ${found.name}`.toLowerCase();
    const brandMatch = !wantBrand || !found.brand || hay.includes(wantBrand);
    res.json({ ok: true, found: true, barcode, brandMatch, ...found });
  });

  // Lightweight search used by the agent's image picker. Scoped to cosmetics
  // sources by default; pass all=1 to search every imported website.
  app.get(api + '/search', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(queryCatalog({
      q: req.query.q || '',
      brand: req.query.brand || '',
      type: req.query.type || '',
      source: req.query.source || '',
      inStock: String(req.query.inStock || '') === '1',
      page: req.query.page,
      limit: req.query.limit,
      sort: req.query.sort || 'title',
      all: String(req.query.all || '') === '1',
    }));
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

  // One-off, idempotent: rename masters already on Drive to their product titles and move
  // them into the per-website sub-folders. Runs in the background; poll …/status below.
  app.post(api + '/drive/organize', guard, (req, res) => {
    const confirm = String((req.body && req.body.confirm) || req.query.confirm || '');
    if (confirm !== 'organize-drive') {
      return res.status(400).json({ ok: false, error: 'Pass {"confirm":"organize-drive"} to start' });
    }
    try { res.status(202).json({ ok: true, ...startDriveOrganize() }); }
    catch (e) { res.status(500).json({ ok: false, error: e.message || String(e) }); }
  });

  app.get(api + '/drive/organize/status', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ ok: true, job: organizeState });
  });

  // Remove one website completely (products, source file, VPS thumbnails, Drive masters,
  // backup copies and history). Confirm with {"confirm":"purge-source"}.
  app.post(api + '/sources/purge', guard, (req, res) => {
    const body = req.body || {};
    if (String(body.confirm || req.query.confirm || '') !== 'purge-source') {
      return res.status(400).json({ ok: false, error: 'Pass {"source":"alfatah.pk","confirm":"purge-source"} to start' });
    }
    try {
      const out = startSourcePurge(body.source || req.query.source);
      res.status(out.alreadyRunning ? 200 : 202).json({ ok: true, ...out });
    } catch (e) { res.status(400).json({ ok: false, error: e.message || String(e) }); }
  });

  app.get(api + '/sources/purge/status', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ ok: true, job: purgeState });
  });

  // Force a website in (or out of) the Cosmetics database even when its products are
  // mostly general merchandise (e.g. a supermarket with a beauty aisle).
  app.post(api + '/sources/cosmetic', guard, (req, res) => {
    const body = req.body || {};
    const source = String(body.source || req.query.source || '').trim().toLowerCase();
    if (!source) return res.status(400).json({ ok: false, error: 'source is required' });
    const cosmetic = !(body.cosmetic === false || req.query.cosmetic === '0');
    const list = loadCosmeticsExtra();
    const next = cosmetic ? [...new Set([...list, source])] : list.filter((s) => s !== source);
    saveCosmeticsExtra(next);
    res.json({ ok: true, source, cosmetic, extra: next });
  });

  // Storage/RAM summary (public, no secrets) for watching growth without the admin token.
  app.get(api + '/storage', (req, res) => {
    res.set('Cache-Control', 'no-store');
    const { products } = load();
    const thumb = getMediaSummary();
    const snap = readJson(SNAPSHOT_FILE, null) || {};
    const mem = process.memoryUsage();
    let disk = { total: 0, free: 0 };
    try {
      const st = fs.statfsSync(DATA_DIR);
      disk = { total: st.blocks * st.bsize, free: st.bavail * st.bsize };
    } catch (e) { /* ignore */ }
    res.json({
      ok: true,
      at: new Date().toISOString(),
      products: products.length,
      catalogue: { bytes: fileBytes(DATA_FILE) },
      sources: folderStats(SOURCES_DIR),
      backups: folderStats(BACKUP_DIR),
      thumbnails: { bytes: Number(thumb.bytes) || 0, files: Number(thumb.files) || 0, handles: Number(thumb.handles) || 0 },
      drive: { masters: Object.keys(loadDriveMap()).length },
      snapshot: { lastAt: Number(snap.lastAt) || 0, name: snap.name || '' },
      app: { rss: mem.rss, heapUsed: mem.heapUsed, heapTotal: mem.heapTotal, uptimeSec: Math.round(process.uptime()) },
      system: { totalMem: os.totalmem(), freeMem: os.freemem(), load1: Number(os.loadavg()[0].toFixed(2)), disk },
    });
  });

  // Live product-page image lookup for a website that is not imported as a database.
  // Paste a product URL; the server reads Open Graph / JSON-LD images from that page.
  // Nothing is written to the catalogue. Uses the optional outbound proxy.
  const liveImageCache = new Map();
  app.get(api + '/live-images', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const raw = String(req.query.url || '').trim();
    if (!raw) return res.status(400).json({ ok: false, error: 'Pass ?url=<product page address>' });
    try {
      const u = await assertPublicUrl(raw);
      // A direct image URL needs no page parsing (and no server download): the browser
      // can preview it and Shopify can fetch it when the image is saved.
      if (/\.(?:jpe?g|png|webp|avif|gif)(?:$|\?)/i.test(u.pathname + u.search)) {
        const direct = { url: u.href, source: u.hostname.replace(/^www\./i, ''), title: '', images: [u.href], price: null, currency: guessCurrency(u.hostname), sku: '', direct: true };
        return res.json({ ok: true, ...direct });
      }
      const hit = liveImageCache.get(u.href);
      if (hit && Date.now() - hit.at < 10 * 60 * 1000) return res.json({ ok: true, cached: true, ...hit.data });

      const r = await fetchTextSafe(u.href, 'text/html,application/xhtml+xml');
      if (!r.ok) {
        const blocked = r.status === 403 || r.status === 429 || r.status === 503;
        return res.status(502).json({
          ok: false,
          blocked,
          error: blocked
            ? 'This website blocks the server (HTTP ' + r.status + '). Configure CATALOG_IMPORT_PROXY to fetch it through a proxy.'
            : 'The page returned HTTP ' + r.status + '.',
        });
      }
      if (looksLikeBotChallenge(r.text)) {
        return res.status(502).json({ ok: false, blocked: true, error: 'This website is behind a bot challenge. Configure CATALOG_IMPORT_PROXY (or an unblocker) so the server can read it.' });
      }

      const objects = extractJsonLdObjects(r.text);
      const ld = objects.find((o) => ldHasType(o, 'product') || ldHasType(o, 'productgroup'));
      let title = String(
        (ld && ld.name)
        || metaContents(r.text, 'og:title')[0]
        || (r.text.match(/<title>([\s\S]*?)<\/title>/i) || [])[1]
        || ''
      ).trim();
      const images = imageCandidatesFromPage(r.text, ld);
      const offersRaw = ld && ld.offers;
      const offer = Array.isArray(offersRaw) ? (offersRaw.find(Boolean) || {}) : (offersRaw || {});
      const spec = (offer && offer.priceSpecification) || {};
      const price = num(offer.price != null ? offer.price : (spec.price != null ? spec.price : (offer.lowPrice != null ? offer.lowPrice : null)));
      let currency = String(offer.priceCurrency || spec.priceCurrency || metaContents(r.text, 'product:price:currency')[0] || guessCurrency(u.hostname)).toUpperCase();
      if (/stylishop\.com$/i.test(u.hostname)) {
        // Styli's og:title carries SEO text and its prices are client-side; fix the label
        // and the currency from the regional path.
        title = title.replace(/\s*\|\s*Styli\s*$/i, '').replace(/\s+For (Men|Women|Kids|Boys|Girls) at [A-Za-z ]+$/i, '').trim();
        const region = (u.pathname.match(/^\/([a-z]{2})\//i) || [])[1];
        const CURRENCY = { sa: 'SAR', ae: 'AED', qa: 'QAR', kw: 'KWD', bh: 'BHD', om: 'OMR' };
        if (region && CURRENCY[region.toLowerCase()]) currency = CURRENCY[region.toLowerCase()];
      }
      const sku = skuFromPage(r.text, ld);
      const data = { url: u.href, source: u.hostname.replace(/^www\./i, ''), title, images, price, currency, sku };
      liveImageCache.set(u.href, { at: Date.now(), data });
      if (liveImageCache.size > 200) liveImageCache.delete(liveImageCache.keys().next().value);
      res.json({ ok: true, ...data });
    } catch (e) {
      res.status(400).json({ ok: false, error: e.message || String(e) });
    }
  });

  app.get(api + '/facets', (req, res) => {
    res.set('Cache-Control', 'public, max-age=300');
    res.json({ ok: true, ...facets(String(req.query.all || '') === '1') });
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
      all: String(req.query.all || '') === '1',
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

  // Mirrored image: served from the VPS when present (thumbnail/not-yet-moved master), otherwise
  // streamed from Google Drive on demand. Immutable so browsers and any CDN cache it for good.
  app.get('/catalog-media/:handle/:file', async (req, res) => {
    const { handle, file } = req.params;
    if (!slugOk(handle) || !/^(thumb|\d+)\.webp$/.test(file)) return res.status(400).send('Bad image path');
    const abs = path.join(MEDIA_DIR, handle, file);
    if (fs.existsSync(abs)) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.setHeader('Content-Type', 'image/webp');
      return res.sendFile(abs);
    }
    // Full-size master moved to Drive -> stream it back (rare: only when actually opened).
    const m = /^(\d+)\.webp$/.exec(file);
    if (m) {
      try {
        const store = await getDriveStore();
        const id = store && driveIdFor(handle, Number(m[1]));
        if (store && id) {
          const stream = await store.downloadRemote(store.account, id);
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          res.setHeader('Content-Type', 'image/webp');
          stream.on('error', (e) => {
            console.warn('[CATALOG GDRIVE] stream error for ' + handle + '/' + file + ': ' + ((e && e.message) || e));
            try { res.destroy(); } catch (_) { /* ignore */ }
          });
          return stream.pipe(res);
        }
      } catch (e) {
        console.warn('[CATALOG GDRIVE] download failed for ' + handle + '/' + file + ': ' + ((e && e.message) || e));
        if (!res.headersSent) return res.status(502).send('Image is unavailable from Drive right now');
        return;
      }
    }
    return res.status(404).send('Not mirrored yet');
  });

  // Image passthrough. Prefer our own mirror (local or Drive) so the full image still works even
  // if the source CDN is gone; small width requests get the local thumbnail so pickers stay fast.
  app.get('/catalog-img/:handle/:index', (req, res) => {
    const { products } = load();
    const p = products.find((x) => x.handle === req.params.handle);
    const width = Number(req.query.w);
    const wantsSmall = Number.isFinite(width) && width > 0 && width <= 480;
    if (p) {
      const mediaKey = mediaKeyFor(p);
      const pos = req.params.index === 'main' || req.params.index == null ? 0 : Number(req.params.index);
      if (Number.isFinite(pos) && pos >= 0) {
        if (wantsSmall && mediaExists(mediaKey, 'thumb.webp')) {
          return res.redirect(302, '/catalog-media/' + mediaKey + '/thumb.webp');
        }
        if (mediaExists(mediaKey, pos + '.webp') || driveIdFor(mediaKey, pos)) {
          return res.redirect(302, '/catalog-media/' + mediaKey + '/' + pos + '.webp');
        }
      }
    }
    // Not mirrored yet -> fall back to the source CDN exactly as before.
    const src = getImageTarget(req.params.handle, req.params.index);
    if (!src) return res.status(404).send('Image not found');
    const target = Number.isFinite(width) && width > 0
      ? src + (src.includes('?') ? '&' : '?') + `width=${Math.min(width, 4000)}`
      : src;
    res.set('Cache-Control', 'public, max-age=86400');
    res.redirect(302, target);
  });

  console.log(`[CATALOG] 🗄️ Databases for Websites API registered (${api})`);
}

export const catalogInternals = {
  DATA_FILE, MEDIA_DIR, MEDIA_FILE, DRIVE_MAP_FILE,
  englishOnly, htmlToText, normaliseProduct,
  scanMedia, buildSkuIndex,
};

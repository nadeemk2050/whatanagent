// ============================================================================
// 🔎 STOREFRONT AI SEARCH — search assistant for brandloversofficialpk.com
// ============================================================================
// Runs on the existing VPS next to the optimisation agent, as a module of the
// same server (own route file + own SQLite file). Every public response carries
// `fallback` and answers within the timeout budget, so the shop never breaks if
// the AI server is slow.
//
// Pipeline: normalise → cache → dictionary (Roman Urdu / Urdu / typo) → local
// catalog index (typo tolerant) or Shopify suggest → optional Qwen rewrite
// (daily cost cap) → cache → SQLite log.
//
// Env:
//   SHOPIFY_STORES / SHOPIFY_STORE_URL / SHOPIFY_ACCESS_TOKEN  (existing)
//   STOREFRONT_SEARCH_BASE      default https://brandloversofficialpk.com
//   SEARCH_ENABLED              false disables the assistant (falls back)
//   SEARCH_AI_ENABLED           false disables LLM rewrites only
//   SEARCH_DAILY_COST_CAP_USD   default 1.00 (paid model calls stop above it)
//   SEARCH_CACHE_TTL_MS         default 3600000 (1h)
//   SEARCH_CACHE_MAX            default 2000 entries
//   SEARCH_SYNC_INTERVAL_MS     default 300000 (5 min catalog sync)
//   SEARCH_CATALOG_SYNC         false disables the background sync
//   SEARCH_VOICE_ENABLED        false disables /voice-search
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { orderParts, cacheStats, cachedTokensFrom, logCacheShape, stableFingerprint } from './promptCache.mjs';
import { QWEN_TEXT_MODEL } from './aiProviders.mjs';
import { recordAiCall } from './aiTracker.mjs';
import { makeAdminGuard } from './adminGuard.mjs';
import { transcribeAudioBuffer } from './waWebClient.js';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------
const flag = (name, dflt = true) => {
  const v = String(process.env[name] ?? '').trim().toLowerCase();
  if (v === '') return dflt;
  return !['false', '0', 'no', 'off', 'n'].includes(v);
};
const num = (name, dflt) => {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? n : dflt;
};

const SEARCH_ENABLED = flag('SEARCH_ENABLED', true);
const AI_ENABLED = flag('SEARCH_AI_ENABLED', true);
const VOICE_ENABLED = flag('SEARCH_VOICE_ENABLED', true);
const CATALOG_SYNC_ENABLED = flag('SEARCH_CATALOG_SYNC', true);
const DAILY_CAP_USD = num('SEARCH_DAILY_COST_CAP_USD', 1.0);
const CACHE_TTL_MS = num('SEARCH_CACHE_TTL_MS', 60 * 60 * 1000);
const NEG_CACHE_TTL_MS = num('SEARCH_NEG_CACHE_TTL_MS', 5 * 60 * 1000);
const CACHE_MAX = num('SEARCH_CACHE_MAX', 2000);
const SYNC_INTERVAL_MS = num('SEARCH_SYNC_INTERVAL_MS', 5 * 60 * 1000);
const STALE_MS = num('SEARCH_CATALOG_STALE_MS', 60 * 60 * 1000);
const UPSTREAM_TIMEOUT_MS = num('SEARCH_UPSTREAM_TIMEOUT_MS', 2200);
const AI_TIMEOUT_MS = num('SEARCH_AI_TIMEOUT_MS', 1800);
const API_VERSION = process.env.SHOPIFY_API_VERSION || '2024-10';

const DB_DIR = path.join(__dirname, 'data', 'storefront-search');
const DB_FILE = path.join(DB_DIR, 'search.db');

// Qwen prices per 1M tokens (see aiProviders.mjs / aiTracker.mjs)
const QWEN_PRICE = { inPerM: 0.16, cacheInPerM: 0.016, outPerM: 0.47 };

// ---------------------------------------------------------------------------
// Tiny LRU + TTL cache behind a stable interface (swap for Redis later)
// ---------------------------------------------------------------------------
export function createCache({ max = CACHE_MAX, ttlMs = CACHE_TTL_MS } = {}) {
  const map = new Map();
  let hits = 0, misses = 0, sets = 0;
  const trim = () => {
    while (map.size > max) {
      const oldest = map.keys().next().value;
      if (oldest === undefined) break;
      map.delete(oldest);
    }
  };
  return {
    get(key) {
      const hit = map.get(key);
      if (!hit) { misses++; return null; }
      if (Date.now() > hit.exp) { map.delete(key); misses++; return null; }
      map.delete(key); map.set(key, hit);
      hits++;
      return hit.value;
    },
    set(key, value, ttl = ttlMs) {
      if (map.has(key)) map.delete(key);
      map.set(key, { value, exp: Date.now() + ttl });
      sets++;
      trim();
    },
    del(key) { map.delete(key); },
    clear() { map.clear(); },
    stats() {
      const total = hits + misses;
      return { size: map.size, max, hits, misses, sets, hitRate: total ? Math.round((hits / total) * 100) : 0 };
    }
  };
}

// ---------------------------------------------------------------------------
// SQLite (node:sqlite, Node 22.5+) with in-memory fallback if unavailable
// ---------------------------------------------------------------------------
let db = null;
const mem = {
  queries: [], synonyms: new Map(), pending: [], products: [], meta: new Map(), nextPendingId: 1
};

function openDb() {
  let DatabaseSync;
  try { ({ DatabaseSync } = require('node:sqlite')); } catch (e) { return null; }
  if (!DatabaseSync) return null;
  try {
    fs.mkdirSync(DB_DIR, { recursive: true });
    const d = new DatabaseSync(DB_FILE);
    d.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS queries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts INTEGER NOT NULL,
        raw_query TEXT NOT NULL,
        normalized TEXT,
        rewritten TEXT,
        language TEXT,
        source TEXT,
        result_count INTEGER DEFAULT 0,
        clicked_product TEXT,
        latency_ms INTEGER,
        est_cost REAL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_queries_ts ON queries(ts);
      CREATE INDEX IF NOT EXISTS idx_queries_norm ON queries(normalized);
      CREATE TABLE IF NOT EXISTS synonyms (
        term TEXT PRIMARY KEY,
        canonical TEXT NOT NULL,
        lang TEXT DEFAULT 'roman',
        weight REAL DEFAULT 1,
        source TEXT DEFAULT 'seed',
        created_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS pending_changes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts INTEGER NOT NULL,
        kind TEXT NOT NULL,
        payload TEXT NOT NULL,
        status TEXT DEFAULT 'pending',
        decided_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS products (
        id TEXT PRIMARY KEY,
        title TEXT, handle TEXT, product_type TEXT, vendor TEXT,
        tags TEXT, description TEXT, price REAL, available INTEGER,
        image TEXT, updated_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
    `);
    return d;
  } catch (e) {
    console.warn('[SEARCH] SQLite unavailable, using memory store:', e.message);
    return null;
  }
}

function metaGet(k) {
  try {
    if (db) return db.prepare('SELECT v FROM meta WHERE k = ?').get(k)?.v ?? null;
  } catch (e) { /* fallthrough */ }
  return mem.meta.has(k) ? mem.meta.get(k) : null;
}
function metaSet(k, v) {
  const s = String(v);
  try {
    if (db) { db.prepare('INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run(k, s); return; }
  } catch (e) { /* fallthrough */ }
  mem.meta.set(k, s);
}

// ---------------------------------------------------------------------------
// Synonyms dictionary (Roman Urdu / Urdu / common typos)
// ---------------------------------------------------------------------------
const SEED_SYNONYMS = [
  ['lipstik', 'lipstick', 'roman'], ['lip stick', 'lipstick', 'roman'],
  ['foundaton', 'foundation', 'roman'], ['fondation', 'foundation', 'roman'], ['foudation', 'foundation', 'roman'],
  ['maskara', 'mascara', 'roman'], ['kohl', 'kajal', 'roman'], ['surma', 'kajal', 'roman'], ['surmah', 'kajal', 'roman'],
  ['eye liner', 'eyeliner', 'roman'], ['nailpolish', 'nail polish', 'roman'], ['nailpaint', 'nail polish', 'roman'], ['nail paint', 'nail polish', 'roman'],
  ['facewash', 'face wash', 'roman'], ['face wash', 'face wash', 'roman'],
  ['sunblock', 'sunscreen', 'roman'], ['sun block', 'sunscreen', 'roman'], ['sun screen', 'sunscreen', 'roman'],
  ['moisturiser', 'moisturizer', 'roman'], ['moisterizer', 'moisturizer', 'roman'],
  ['make up', 'makeup', 'roman'], ['lipgloss', 'lip gloss', 'roman'], ['lipbalm', 'lip balm', 'roman'], ['lipliner', 'lip liner', 'roman'],
  ['hairoil', 'hair oil', 'roman'], ['hairserum', 'hair serum', 'roman'], ['khushbu', 'perfume', 'roman'], ['khusboo', 'perfume', 'roman'],
  ['deo', 'deodorant', 'roman'], ['shampo', 'shampoo', 'roman'], ['conditionar', 'conditioner', 'roman'],
  ['blusher', 'blush', 'roman'], ['pallete', 'palette', 'roman'], ['brushes', 'brush', 'roman'],
  ['eyeshaow', 'eyeshadow', 'roman'], ['eye shadow', 'eyeshadow', 'roman'],
  // Urdu script
  ['لپ اسٹک', 'lipstick', 'ur'], ['لپسٹک', 'lipstick', 'ur'], ['فاؤنڈیشن', 'foundation', 'ur'], ['فائونڈیشن', 'foundation', 'ur'],
  ['کریم', 'cream', 'ur'], ['سرمہ', 'kajal', 'ur'], ['سرمے', 'kajal', 'ur'], ['کاجل', 'kajal', 'ur'],
  ['پاؤڈر', 'powder', 'ur'], ['پاوڈر', 'powder', 'ur'], ['ماسکارا', 'mascara', 'ur'], ['بلش', 'blush', 'ur'],
  ['پرائمر', 'primer', 'ur'], ['کنسیلر', 'concealer', 'ur'], ['پرفیوم', 'perfume', 'ur'], ['خوشبو', 'perfume', 'ur'],
  ['نیل پالش', 'nail polish', 'ur'], ['سان اسکرین', 'sunscreen', 'ur'], ['سن اسکرین', 'sunscreen', 'ur'],
  ['لوشن', 'lotion', 'ur'], ['شیمپو', 'shampoo', 'ur'], ['تیل', 'oil', 'ur'], ['آئل', 'oil', 'ur'],
  ['مساج', 'massage', 'ur'], ['سیرم', 'serum', 'ur'], ['ٹونر', 'toner', 'ur'], ['سکرب', 'scrub', 'ur'],
  ['پالش', 'polish', 'ur'], ['بال', 'hair', 'ur'], ['ہونٹ', 'lip', 'ur'], ['آنکھ', 'eye', 'ur'],
  ['جلد', 'skin', 'ur'], ['چہرہ', 'face', 'ur'], ['چہرے', 'face', 'ur'], ['ہاتھ', 'hand', 'ur'], ['جسم', 'body', 'ur']
];

let synonymList = [];

function normalizeQuery(s) {
  return String(s == null ? '' : s)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u200c\u200d]/g, '')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function loadSynonyms() {
  const map = new Map();
  if (db) {
    try {
      for (const r of db.prepare('SELECT term, canonical, lang, weight, source FROM synonyms').all()) {
        map.set(normalizeQuery(r.term), { term: r.term, canonical: r.canonical, lang: r.lang || 'roman', weight: r.weight || 1, source: r.source || 'db' });
      }
    } catch (e) { console.warn('[SEARCH] loadSynonyms:', e.message); }
  }
  for (const [k, v] of mem.synonyms) {
    if (!map.has(k)) map.set(k, { ...v });
  }
  for (const [term, canonical, lang] of SEED_SYNONYMS) {
    const key = normalizeQuery(term);
    if (key && !map.has(key)) map.set(key, { term, canonical, lang, weight: 1, source: 'seed' });
  }
  if (db) {
    try {
      const ins = db.prepare('INSERT OR IGNORE INTO synonyms (term, canonical, lang, weight, source, created_at) VALUES (?, ?, ?, ?, ?, ?)');
      const now = Date.now();
      db.exec('BEGIN');
      try {
        for (const [term, canonical, lang] of SEED_SYNONYMS) ins.run(normalizeQuery(term), canonical, lang, 1, 'seed', now);
        db.exec('COMMIT');
      } catch (e) { try { db.exec('ROLLBACK'); } catch (_) {} }
    } catch (e) { /* memory copy still works */ }
  }
  synonymList = [...map.values()]
    .map(s => ({ ...s, key: normalizeQuery(s.term) }))
    .filter(s => s.key)
    .sort((a, b) => b.key.length - a.key.length);
}

function upsertSynonym(term, canonical, lang = 'roman', source = 'admin') {
  const key = normalizeQuery(term);
  const canon = normalizeQuery(canonical);
  if (!key || !canon) throw new Error('term and canonical are required');
  if (db) {
    db.prepare(`INSERT INTO synonyms (term, canonical, lang, weight, source, created_at)
      VALUES (?, ?, ?, 1, ?, ?)
      ON CONFLICT(term) DO UPDATE SET canonical = excluded.canonical, lang = excluded.lang, source = excluded.source`)
      .run(key, canon, lang || 'roman', source, Date.now());
  } else {
    mem.synonyms.set(key, { term: key, canonical: canon, lang, weight: 1, source });
  }
  loadSynonyms();
  return { term: key, canonical: canon, lang: lang || 'roman', source };
}

function deleteSynonym(term) {
  const key = normalizeQuery(term);
  if (!key) return false;
  if (db) db.prepare('DELETE FROM synonyms WHERE term = ?').run(key);
  mem.synonyms.delete(key);
  loadSynonyms();
  return true;
}

function applyDictionary(normalized) {
  if (!normalized || !synonymList.length) return normalized;
  let out = normalized;
  for (const s of synonymList) {
    if (!s.key || s.key === s.canonical) continue;
    const escaped = s.key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp('(?<![\\p{L}\\p{N}])' + escaped + '(?![\\p{L}\\p{N}])', 'gu');
    if (re.test(out)) { re.lastIndex = 0; out = out.replace(re, s.canonical); }
  }
  return out.replace(/\s+/g, ' ').trim();
}

const ROMAN_URDU_WORDS = /\b(hai|hain|ka|ki|ke|ko|se|me|mein|liye|chahiye|chaiye|kya|kia|kitne|kitna|kitni|wala|wali|wale|acha|achi|mujhe|mujhy|muje|mery|mera|meri|sasta|saste|mehnga|rate|price|batao|bataen|dikhao|dikhaen|kaunsa|kaunsi|konsa|konsi|aur|ya|par|pe|liya|lena|dena|de|le|ho|gaya|gayi|nahi|nhi|bohat|bohot|bahut|zabardast|best|sab|sabse|sasta|sasti|kahan|kaha|kaise|kis)\b/;

function detectLanguage(s) {
  if (/[\u0600-\u06FF]/.test(s)) return 'ur';
  if (ROMAN_URDU_WORDS.test(String(s).toLowerCase())) return 'roman-ur';
  return 'en';
}

// ---------------------------------------------------------------------------
// Local catalog index (typo tolerant, in-memory, synced from Shopify Admin)
// ---------------------------------------------------------------------------
let catalog = [];
let catalogUpdatedAt = 0;
let catalogVersion = 0;

function tokenizeField(s) {
  const n = normalizeQuery(s);
  return n ? n.split(' ').filter(Boolean) : [];
}

function stripHtml(html) {
  return String(html || '').replace(/<[^>]*>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ').trim();
}

function prepareProduct(r) {
  return {
    id: String(r.id),
    title: r.title || '',
    handle: r.handle || '',
    product_type: r.product_type || '',
    vendor: r.vendor || '',
    tags: r.tags || '',
    price: Number(r.price) || 0,
    available: !!r.available,
    image: r.image || '',
    url: '/products/' + (r.handle || ''),
    _title: tokenizeField(r.title),
    _tags: tokenizeField(String(r.tags || '').replace(/,/g, ' ')),
    _type: tokenizeField(r.product_type || ''),
    _vendor: tokenizeField(r.vendor || ''),
    _desc: tokenizeField(r.description || ''),
    _titleText: normalizeQuery(r.title)
  };
}

function loadCatalogFromDb() {
  if (!db) { catalog = []; return; }
  try {
    const expected = resolveShopifyAdmin();
    const savedStore = metaGet('catalog_store') || '';
    if (expected && savedStore !== expected.domain) {
      // The cached rows belong to another store (or predate store tagging). Never
      // serve a different shop's products/prices; wait for the fresh sync.
      const hadRows = !!metaGet('catalog_synced_at');
      catalog = [];
      catalogUpdatedAt = 0;
      catalogVersion++;
      if (hadRows || savedStore) {
        console.warn(`[SEARCH] ignoring cached catalog from ${savedStore || 'unknown store'}; syncing ${expected.domain}`);
      }
      return;
    }
    const rows = db.prepare('SELECT id, title, handle, product_type, vendor, tags, description, price, available, image FROM products').all();
    catalog = rows.map(prepareProduct);
    catalogUpdatedAt = Number(metaGet('catalog_synced_at') || 0);
    catalogVersion++;
  } catch (e) { console.warn('[SEARCH] loadCatalog:', e.message); catalog = []; }
}

function levenshtein(a, b, max = 2) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const prev = new Array(b.length + 1);
  const cur = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    let rowMin = cur[0];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (cur[j] < rowMin) rowMin = cur[j];
    }
    if (rowMin > max) return max + 1;
    for (let j = 0; j <= b.length; j++) prev[j] = cur[j];
  }
  return prev[b.length];
}

function bestTokenScore(qTok, fieldTokens) {
  let best = 0;
  for (const ft of fieldTokens) {
    if (ft === qTok) return 1;
    if (qTok.length >= 3 && ft.startsWith(qTok)) best = Math.max(best, 0.75);
    else if (ft.length >= 3 && qTok.startsWith(ft)) best = Math.max(best, 0.65);
    if (best < 1 && qTok.length >= 4) {
      const maxD = qTok.length >= 7 ? 2 : 1;
      if (Math.abs(ft.length - qTok.length) <= maxD) {
        const d = levenshtein(qTok, ft, maxD);
        if (d <= maxD) best = Math.max(best, d === 1 ? 0.62 : 0.45);
      }
    }
    if (best === 1) break;
  }
  return best;
}

function publicProduct(p) {
  return {
    id: p.id, title: p.title, handle: p.handle, url: p.url,
    price: p.price, image: p.image, available: p.available,
    product_type: p.product_type, vendor: p.vendor
  };
}

function localSearch(query, limit = 8) {
  if (!catalog.length) return [];
  const q = normalizeQuery(query);
  if (!q) return [];
  const tokens = q.split(' ').filter(Boolean);
  if (!tokens.length) return [];
  const scored = [];
  for (const p of catalog) {
    let score = 0, matched = 0;
    for (const t of tokens) {
      const s = Math.max(
        bestTokenScore(t, p._title) * 5,
        bestTokenScore(t, p._tags) * 3,
        bestTokenScore(t, p._type) * 3,
        bestTokenScore(t, p._vendor) * 1.5,
        bestTokenScore(t, p._desc) * 0.5
      );
      if (s > 0.3) matched++;
      score += s;
    }
    if (matched === 0 || matched / tokens.length < 0.5) continue;
    if (p._titleText.includes(q)) score += 4;
    if (matched === tokens.length) score += 2;
    if (p.available) score += 0.5;
    scored.push({ p, score });
  }
  scored.sort((a, b) => b.score - a.score || (b.p.available - a.p.available) || a.p.title.localeCompare(b.p.title));
  return scored.slice(0, limit).map(({ p }) => publicProduct(p));
}

// ---------------------------------------------------------------------------
// Shopify credentials + catalog sync + storefront suggest
// ---------------------------------------------------------------------------
// Storefront AI search always belongs to Brand Lovers (brandloversofficialpk.com).
// Resolve ONLY that store's credentials — never fall back to SHOPIFY_STORE_URL
// because that is the default store (brandspoint.ae) and would index/serve the
// wrong shop's products and prices.
function cleanShopDomain(v) {
  return String(v || '').trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '')
    .replace(/\/+$/, '')
    .toLowerCase();
}

function resolveShopifyAdmin() {
  let parsed = {};
  if (process.env.SHOPIFY_STORES) {
    try { parsed = JSON.parse(process.env.SHOPIFY_STORES); } catch (e) { /* ignore */ }
  }
  for (const [key, value] of Object.entries(parsed)) {
    if (!value || typeof value !== 'object') continue;
    const hay = (key + ' ' + (value.domain || value.store || '')).toLowerCase();
    if (!hay.includes('brandlover')) continue;
    const domain = cleanShopDomain(value.domain || value.store || '');
    const token = String(value.token || '').trim();
    const clientId = String(value.clientId || '').trim();
    const clientSecret = String(value.clientSecret || '').trim();
    if (!domain) continue;
    if (!token && !(clientId && clientSecret)) continue;
    return { base: 'https://' + domain, domain, token, clientId, clientSecret, storeKey: key };
  }

  // Also support the dedicated BRANDLOVERS_* values written by deploy/set-shopify-env.sh.
  const envDomain = cleanShopDomain(
    process.env.BRANDLOVERS_STORE_URL ||
    process.env.SHOPIFY_THEME_STORE ||
    ''
  );
  const envToken = String(process.env.BRANDLOVERS_ACCESS_TOKEN || '').trim();
  const envClientId = String(process.env.BRANDLOVERS_CLIENT_ID || '').trim();
  const envClientSecret = String(process.env.BRANDLOVERS_CLIENT_SECRET || '').trim();
  if (envDomain && (envToken || (envClientId && envClientSecret))) {
    return {
      base: 'https://' + envDomain,
      domain: envDomain,
      token: envToken,
      clientId: envClientId,
      clientSecret: envClientSecret,
      storeKey: 'brandloversofficialpk.com'
    };
  }
  return null;
}

// Client-credential stores (Dev Dashboard apps) issue 24h tokens. Cache per domain.
const SHOPIFY_TOKEN_CACHE = new Map();
async function getShopifyAdminToken(shop) {
  if (!shop) throw new Error('Brand Lovers Shopify admin credentials are not configured');
  if (shop.token) return shop.token;
  const cached = SHOPIFY_TOKEN_CACHE.get(shop.domain);
  if (cached && cached.expiresAt > Date.now() + 5000) return cached.token;
  if (!shop.clientId || !shop.clientSecret) {
    throw new Error('Brand Lovers Shopify store has neither an admin token nor client credentials');
  }
  if (!/\.myshopify\.com$/i.test(shop.domain)) {
    throw new Error(`Brand Lovers client credentials require a *.myshopify.com domain (got "${shop.domain}")`);
  }
  const res = await fetch(`https://${shop.domain}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: shop.clientId,
      client_secret: shop.clientSecret
    }),
    signal: AbortSignal.timeout(20000)
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Shopify token request failed ${res.status}: ${text.replace(/\s+/g, ' ').slice(0, 160)}`);
  let json = {};
  try { json = JSON.parse(text); } catch (e) { throw new Error('Shopify token endpoint returned non-JSON'); }
  if (!json.access_token) throw new Error('Shopify token response had no access_token');
  const ttl = Number(json.expires_in) || 86399;
  SHOPIFY_TOKEN_CACHE.set(shop.domain, {
    token: json.access_token,
    expiresAt: Date.now() + Math.max(60, ttl - 300) * 1000
  });
  return json.access_token;
}

let lastSyncError = '';
async function syncCatalog() {
  const shop = resolveShopifyAdmin();
  if (!shop) throw new Error('Brand Lovers Shopify admin credentials are not configured');
  const token = await getShopifyAdminToken(shop);
  const started = Date.now();
  let url = `${shop.base}/admin/api/${API_VERSION}/products.json?limit=250&fields=id,title,handle,product_type,vendor,tags,variants,images,body_html,updated_at`;
  const all = [];
  let pages = 0;
  while (url && pages < 80) {
    const res = await fetch(url, {
      headers: { 'X-Shopify-Access-Token': token, Accept: 'application/json' },
      signal: AbortSignal.timeout(20000)
    });
    if (!res.ok) throw new Error('Shopify Admin HTTP ' + res.status);
    const j = await res.json();
    const products = Array.isArray(j.products) ? j.products : [];
    all.push(...products);
    const link = res.headers.get('link') || '';
    const m = link.match(/<([^>]+)>;\s*rel="next"/);
    url = m ? m[1] : '';
    pages++;
  }
  const rows = all.map(p => {
    const variants = Array.isArray(p.variants) ? p.variants : [];
    const prices = variants.map(v => Number(v.price)).filter(n => Number.isFinite(n) && n > 0);
    const available = variants.length === 0 || variants.some(v => v.inventory_management == null || Number(v.inventory_quantity || 0) > 0 || v.inventory_policy === 'continue');
    return {
      id: String(p.id),
      title: String(p.title || '').trim(),
      handle: String(p.handle || ''),
      product_type: String(p.product_type || ''),
      vendor: String(p.vendor || ''),
      tags: String(p.tags || ''),
      description: stripHtml(p.body_html).slice(0, 600),
      price: prices.length ? Math.min(...prices) : 0,
      available: available ? 1 : 0,
      image: (p.images && p.images[0] && p.images[0].src) || '',
      updated_at: Date.parse(p.updated_at || '') || Date.now()
    };
  });
  if (db) {
    const ins = db.prepare(`INSERT INTO products (id, title, handle, product_type, vendor, tags, description, price, available, image, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET title=excluded.title, handle=excluded.handle, product_type=excluded.product_type,
        vendor=excluded.vendor, tags=excluded.tags, description=excluded.description, price=excluded.price,
        available=excluded.available, image=excluded.image, updated_at=excluded.updated_at`);
    db.exec('BEGIN');
    try {
      db.exec('DELETE FROM products');
      for (const r of rows) ins.run(r.id, r.title, r.handle, r.product_type, r.vendor, r.tags, r.description, r.price, r.available, r.image, r.updated_at);
      db.exec('COMMIT');
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch (_) {}
      throw e;
    }
  } else {
    mem.products = rows;
  }
  catalog = rows.map(prepareProduct);
  catalogUpdatedAt = Date.now();
  catalogVersion++;
  lastSyncError = '';
  metaSet('catalog_synced_at', catalogUpdatedAt);
  metaSet('catalog_count', rows.length);
  metaSet('catalog_store', shop.domain);
  metaSet('catalog_store_key', shop.storeKey || shop.domain);
  cache.clear();
  console.log(`[SEARCH] catalog synced from ${shop.storeKey || shop.domain} (${shop.domain}): ${rows.length} products in ${Date.now() - started}ms (pages: ${pages})`);
  return { count: rows.length, ms: Date.now() - started, pages, store: shop.storeKey || shop.domain, domain: shop.domain };
}

let lastSuggestError = '';
async function shopifySuggest(query, limit = 8) {
  const base = (process.env.STOREFRONT_SEARCH_BASE || 'https://brandloversofficialpk.com').replace(/\/+$/, '');
  const u = `${base}/search/suggest.json?q=${encodeURIComponent(query)}` +
    `&resources[type]=product&resources[limit]=${Math.min(10, limit)}` +
    `&resources[options][unavailable_products]=last&resources[options][fields]=title,product_type,variants.title,vendor`;
  const res = await fetch(u, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) });
  if (!res.ok) throw new Error('Storefront suggest HTTP ' + res.status);
  const j = await res.json();
  const products = (j && j.resources && j.resources.results && j.resources.results.products) ||
    (j && j.results && j.results.resources && j.results.resources.products) || [];
  lastSuggestError = '';
  return products.slice(0, limit).map(p => ({
    id: String(p.id || p.handle || ''),
    title: p.title || '',
    handle: p.handle || '',
    url: p.url || ('/products/' + (p.handle || '')),
    price: Number(p.price) || 0,
    image: p.image || (p.featured_image && p.featured_image.url) || '',
    available: p.available !== false,
    product_type: p.product_type || '',
    vendor: p.vendor || ''
  }));
}

async function searchCatalog(query, limit = 8) {
  const fresh = catalog.length > 0 && (Date.now() - catalogUpdatedAt) < STALE_MS;
  if (fresh) return localSearch(query, limit);
  if (catalog.length > 0) {
    const local = localSearch(query, limit);
    if (local.length) return local;
  }
  try {
    const s = await shopifySuggest(query, limit);
    if (s.length) return s;
  } catch (e) { lastSuggestError = e.message; }
  if (catalog.length > 0) return localSearch(query, limit);
  return [];
}

// ---------------------------------------------------------------------------
// AI rewrite (Qwen via DashScope, cached prefix, daily cost cap)
// ---------------------------------------------------------------------------
const SEARCH_AI_RULES = [
  'You rewrite a shopper search query for a Pakistani beauty & cosmetics online store.',
  'Return ONLY a short English search phrase (max 6 words), no quotes, no explanation.',
  'Fix spelling, translate Roman Urdu / Urdu / Sindhi words to the product term shoppers use (lipstick, foundation, kajal, face wash, sunscreen, etc.).',
  'Use only words from the catalog titles below when possible. If nothing matches, keep the closest product category.'
].join('\n');

function catalogHint() {
  if (!catalog.length) return '';
  const titles = catalog.slice(0, 60).map(p => p.title).filter(Boolean).join(' | ');
  return ('Catalog product titles for vocabulary reference:\n' + titles).slice(0, 3000);
}

let lastShapeFp = '';
function buildAiMessages(raw, language) {
  const stable = SEARCH_AI_RULES;
  const semi = catalogHint();
  const volatile = `Shopper query (${language}): ${raw}`;
  const fp = stableFingerprint(stable + '\n' + semi);
  if (fp !== lastShapeFp) {
    lastShapeFp = fp;
    logCacheShape('storefront-search', cacheStats({ stable: [stable], semi: [semi], volatile: [volatile] }), fp);
  }
  return [
    { role: 'system', content: orderParts({ stable: [stable], semi: [semi] }) },
    { role: 'user', content: volatile }
  ];
}

function todayKey() { return new Date().toISOString().slice(0, 10); }
function dailyCostUsd() {
  const v = Number(metaGet('cost:' + todayKey()) || 0);
  return Number.isFinite(v) ? v : 0;
}
function addDailyCost(usd) {
  const next = +(dailyCostUsd() + (Number(usd) || 0)).toFixed(6);
  metaSet('cost:' + todayKey(), next);
  return next;
}
function aiAllowed() {
  if (!SEARCH_ENABLED || !AI_ENABLED) return false;
  if (dailyCostUsd() >= DAILY_CAP_USD) return false;
  return !!(process.env.QWEN_API_KEY || process.env.DASHSCOPE_API_KEY);
}

let lastAiError = '';
async function aiRewrite(raw, language) {
  if (!aiAllowed()) return null;
  const key = process.env.QWEN_API_KEY || process.env.DASHSCOPE_API_KEY;
  const base = (process.env.QWEN_BASE_URL || 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1').replace(/\/+$/, '');
  const messages = buildAiMessages(raw, language);
  const res = await fetch(base + '/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
    body: JSON.stringify({
      model: process.env.SEARCH_AI_MODEL || QWEN_TEXT_MODEL,
      messages,
      max_tokens: 60,
      temperature: 0.1,
      enable_thinking: false,
      stream: false
    }),
    signal: AbortSignal.timeout(AI_TIMEOUT_MS)
  });
  if (!res.ok) { lastAiError = 'DashScope HTTP ' + res.status; return null; }
  const data = await res.json();
  const text = normalizeQuery(data?.choices?.[0]?.message?.content || '').slice(0, 120);
  const tokensIn = Number(data?.usage?.prompt_tokens) || 0;
  const tokensOut = Number(data?.usage?.completion_tokens) || 0;
  const cachedTokens = cachedTokensFrom(data?.usage);
  const freshIn = Math.max(0, tokensIn - cachedTokens);
  const costUsd = (freshIn * QWEN_PRICE.inPerM + cachedTokens * QWEN_PRICE.cacheInPerM + tokensOut * QWEN_PRICE.outPerM) / 1e6;
  addDailyCost(costUsd);
  try {
    recordAiCall({
      provider: 'qwen',
      model: process.env.SEARCH_AI_MODEL || QWEN_TEXT_MODEL,
      area: 'Storefront Search',
      tokensIn, tokensOut, cachedTokens,
      prompt: messages[0].content + '\n' + messages[1].content,
      response: text,
      isAutoFetch: false
    });
  } catch (e) { /* tracking must never break search */ }
  lastAiError = '';
  return { text, tokensIn, tokensOut, cachedTokens, costUsd };
}

// ---------------------------------------------------------------------------
// Pending changes (approval queue) — the agent may only PROPOSE
// ---------------------------------------------------------------------------
function safeJson(s) { try { return JSON.parse(s); } catch (_) { return s; } }

function addPendingChange(kind, payload) {
  try {
    const s = JSON.stringify(payload);
    if (db) {
      const dup = db.prepare("SELECT id FROM pending_changes WHERE kind = ? AND payload = ? AND status = 'pending' LIMIT 1").get(kind, s);
      if (dup) return Number(dup.id);
      const r = db.prepare('INSERT INTO pending_changes (ts, kind, payload, status) VALUES (?, ?, ?, ?)').run(Date.now(), kind, s, 'pending');
      return Number(r.lastInsertRowid || 0);
    }
    if (mem.pending.some(p => p.kind === kind && p.payload === s && p.status === 'pending')) return 0;
    const id = mem.nextPendingId++;
    mem.pending.push({ id, ts: Date.now(), kind, payload: s, status: 'pending', decided_at: null });
    return id;
  } catch (e) { return 0; }
}

function listPendingChanges(status = 'pending') {
  try {
    if (db) {
      return db.prepare('SELECT id, ts, kind, payload, status, decided_at FROM pending_changes WHERE status = ? ORDER BY id DESC LIMIT 200').all(status)
        .map(r => ({ ...r, payload: safeJson(r.payload) }));
    }
    return mem.pending.filter(p => p.status === status).map(p => ({ ...p, payload: safeJson(p.payload) }));
  } catch (e) { return []; }
}

function decidePendingChange(id, approve) {
  const now = Date.now();
  let row = null;
  if (db) {
    row = db.prepare('SELECT id, kind, payload FROM pending_changes WHERE id = ?').get(Number(id));
    if (!row) return null;
  } else {
    row = mem.pending.find(p => p.id === Number(id));
    if (!row) return null;
  }
  const payload = safeJson(row.payload);
  if (approve && row.kind === 'synonym' && payload && payload.term && payload.canonical) {
    upsertSynonym(payload.term, payload.canonical, payload.lang || 'roman', 'approved');
  }
  const status = approve ? 'approved' : 'rejected';
  if (db) db.prepare('UPDATE pending_changes SET status = ?, decided_at = ? WHERE id = ?').run(status, now, Number(id));
  else { row.status = status; row.decided_at = now; }
  return { id: Number(id), status };
}

// ---------------------------------------------------------------------------
// Query logging + report helpers
// ---------------------------------------------------------------------------
function logQuery(entry) {
  try {
    const row = {
      ts: Date.now(),
      raw_query: String(entry.raw || '').slice(0, 200),
      normalized: String(entry.normalized || '').slice(0, 200),
      rewritten: String(entry.rewritten || '').slice(0, 200),
      language: entry.language || 'en',
      source: entry.source || 'plain',
      result_count: Number(entry.result_count) || 0,
      clicked_product: entry.clicked_product || null,
      latency_ms: Number(entry.latency_ms) || 0,
      est_cost: Number(entry.est_cost) || 0
    };
    if (db) {
      db.prepare(`INSERT INTO queries (ts, raw_query, normalized, rewritten, language, source, result_count, clicked_product, latency_ms, est_cost)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(row.ts, row.raw_query, row.normalized, row.rewritten, row.language, row.source, row.result_count, row.clicked_product, row.latency_ms, row.est_cost);
    } else {
      mem.queries.push(row);
      if (mem.queries.length > 5000) mem.queries.shift();
    }
  } catch (e) { /* logging must never break search */ }
}

/** Read-only access for the existing optimisation agent. */
export function readQueryLog({ sinceMs = 0, untilMs = Date.now(), limit = 1000, onlyZero = false } = {}) {
  try {
    if (db) {
      const lim = Math.min(Math.max(Number(limit) || 500, 1), 5000);
      const sql = `SELECT ts, raw_query, normalized, rewritten, language, source, result_count, clicked_product, latency_ms, est_cost
        FROM queries WHERE ts >= ? AND ts <= ? ${onlyZero ? 'AND result_count = 0' : ''} ORDER BY ts DESC LIMIT ?`;
      return db.prepare(sql).all(Number(sinceMs), Number(untilMs), lim);
    }
    return mem.queries.filter(q => q.ts >= sinceMs && q.ts <= untilMs && (!onlyZero || q.result_count === 0)).slice(-Number(limit || 500)).reverse();
  } catch (e) { return []; }
}

export function getWeeklyReport(days = 7) {
  const since = Date.now() - days * 24 * 60 * 60 * 1000;
  const report = {
    ok: true,
    generatedAt: new Date().toISOString(),
    windowDays: days,
    totals: { queries: 0, cacheHits: 0, zeroResults: 0, avgLatencyMs: 0, costUsd: 0 },
    sources: [],
    topQueries: [],
    zeroResultQueries: [],
    lowClickQueries: [],
    dailyCost: [],
    pendingChanges: listPendingChanges('pending')
  };
  try {
    if (db) {
      const t = db.prepare(`SELECT COUNT(*) total,
        SUM(CASE WHEN source='cache' THEN 1 ELSE 0 END) cache_hits,
        SUM(CASE WHEN result_count=0 THEN 1 ELSE 0 END) zero_results,
        AVG(latency_ms) avg_latency, SUM(est_cost) cost
        FROM queries WHERE ts >= ?`).get(since);
      report.totals = {
        queries: Number(t?.total) || 0,
        cacheHits: Number(t?.cache_hits) || 0,
        zeroResults: Number(t?.zero_results) || 0,
        avgLatencyMs: Math.round(Number(t?.avg_latency) || 0),
        costUsd: +(Number(t?.cost) || 0).toFixed(4)
      };
      report.sources = db.prepare('SELECT source, COUNT(*) n FROM queries WHERE ts >= ? GROUP BY source ORDER BY n DESC').all(since);
      report.topQueries = db.prepare(`SELECT normalized, COUNT(*) n, MAX(result_count) last_results FROM queries
        WHERE ts >= ? AND normalized <> '' GROUP BY normalized ORDER BY n DESC LIMIT 25`).all(since);
      report.zeroResultQueries = db.prepare(`SELECT normalized, COUNT(*) n FROM queries
        WHERE ts >= ? AND result_count = 0 AND normalized <> '' GROUP BY normalized ORDER BY n DESC LIMIT 25`).all(since);
      report.lowClickQueries = db.prepare(`SELECT normalized, COUNT(*) n FROM queries
        WHERE ts >= ? AND result_count > 0 AND clicked_product IS NULL GROUP BY normalized ORDER BY n DESC LIMIT 25`).all(since);
      report.dailyCost = db.prepare(`SELECT date(ts/1000, 'unixepoch') d, COUNT(*) n, ROUND(SUM(est_cost), 4) costUsd
        FROM queries WHERE ts >= ? GROUP BY d ORDER BY d`).all(since);
    } else {
      const rows = mem.queries.filter(q => q.ts >= since);
      report.totals.queries = rows.length;
      report.totals.cacheHits = rows.filter(q => q.source === 'cache').length;
      report.totals.zeroResults = rows.filter(q => !q.result_count).length;
      report.totals.costUsd = +rows.reduce((s, q) => s + (q.est_cost || 0), 0).toFixed(4);
    }
  } catch (e) { report.error = e.message; }
  return report;
}

// ---------------------------------------------------------------------------
// Main search pipeline
// ---------------------------------------------------------------------------
const cache = createCache();

async function performSearch(rawQuery, { limit = 8 } = {}) {
  const started = Date.now();
  const raw = String(rawQuery || '').trim().slice(0, 160);
  const normalized = normalizeQuery(raw);
  const language = detectLanguage(raw);

  if (!normalized) {
    return { ok: true, query: raw, normalized, rewritten: '', language, source: 'empty', results: [], count: 0, fallback: false, aiUsed: false, tookMs: 0 };
  }

  const lim = Math.min(Math.max(Number(limit) || 8, 1), 12);
  const cacheKey = `search:v1:${normalized}:${lim}`;
  const cached = cache.get(cacheKey);
  if (cached) {
    logQuery({ raw, normalized, rewritten: cached.rewritten, language: cached.language || language, source: 'cache', result_count: cached.results.length, latency_ms: Date.now() - started, est_cost: 0 });
    return { ...cached, source: 'cache', cached: true, tookMs: Date.now() - started };
  }

  let rewritten = applyDictionary(normalized);
  let source = rewritten !== normalized ? 'dictionary' : 'plain';
  let results = await searchCatalog(rewritten, lim).catch(() => []);
  let aiUsed = false;
  let estCost = 0;

  if (results.length < 3 && aiAllowed()) {
    try {
      const ai = await aiRewrite(raw, language);
      if (ai && ai.text) {
        aiUsed = true;
        estCost = ai.costUsd || 0;
        const aiRewritten = normalizeQuery(ai.text);
        if (aiRewritten && aiRewritten !== rewritten) {
          const aiResults = await searchCatalog(aiRewritten, lim).catch(() => []);
          if (aiResults.length > results.length) {
            results = aiResults;
            rewritten = aiRewritten;
            source = 'llm';
          }
          if (aiRewritten !== normalized) addPendingChange('synonym', { term: normalized, canonical: aiRewritten, lang: language, source: 'ai' });
        }
      }
    } catch (e) { lastAiError = e.message; }
  }

  const payload = {
    ok: true,
    query: raw,
    normalized,
    rewritten,
    language,
    source,
    results,
    count: results.length,
    fallback: false,
    aiUsed,
    tookMs: Date.now() - started
  };
  cache.set(cacheKey, payload, results.length ? CACHE_TTL_MS : NEG_CACHE_TTL_MS);
  logQuery({ raw, normalized, rewritten, language, source, result_count: results.length, latency_ms: Date.now() - started, est_cost: estCost });
  return payload;
}

// ---------------------------------------------------------------------------
// Rate limiting (in-memory; Nginx remains the outer layer)
// ---------------------------------------------------------------------------
function clientIp(req) {
  const xff = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return xff || req.ip || req.socket?.remoteAddress || 'unknown';
}

function rateLimit({ windowMs, max, prefix }) {
  const hits = new Map();
  let lastSweep = Date.now();
  return (req, res, next) => {
    const now = Date.now();
    const key = prefix + ':' + clientIp(req);
    let arr = hits.get(key) || [];
    arr = arr.filter(t => now - t < windowMs);
    if (arr.length >= max) {
      const retry = Math.ceil((windowMs - (now - arr[0])) / 1000);
      res.set('Retry-After', String(Math.max(1, retry)));
      return res.status(429).json({ ok: false, fallback: true, error: 'rate_limited' });
    }
    arr.push(now);
    hits.set(key, arr);
    if (now - lastSweep > 60000) {
      lastSweep = now;
      for (const [k, v] of hits) {
        const keep = v.filter(t => now - t < windowMs);
        if (keep.length) hits.set(k, keep); else hits.delete(k);
      }
    }
    next();
  };
}

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------
export function getSearchStatus() {
  const lastSync = Number(metaGet('catalog_synced_at') || catalogUpdatedAt) || 0;
  return {
    enabled: SEARCH_ENABLED,
    aiEnabled: AI_ENABLED,
    voiceEnabled: VOICE_ENABLED,
    cache: cache.stats(),
    catalog: {
      products: catalog.length,
      version: catalogVersion,
      lastSync,
      ageSec: lastSync ? Math.round((Date.now() - lastSync) / 1000) : null,
      stale: !lastSync || (Date.now() - lastSync) > STALE_MS,
      lastError: lastSyncError || null
    },
    dailyCost: { date: todayKey(), usd: +dailyCostUsd().toFixed(6), capUsd: DAILY_CAP_USD, aiAllowed: aiAllowed() },
    upstream: {
      shopifyAdminConfigured: !!resolveShopifyAdmin(),
      shopifyStore: (() => {
        const shop = resolveShopifyAdmin();
        return shop ? { key: shop.storeKey, domain: shop.domain, auth: shop.token ? 'admin-token' : 'client-credentials' } : null;
      })(),
      catalogStore: metaGet('catalog_store') || null,
      qwenKeyConfigured: !!(process.env.QWEN_API_KEY || process.env.DASHSCOPE_API_KEY),
      storefrontBase: process.env.STOREFRONT_SEARCH_BASE || 'https://brandloversofficialpk.com',
      lastSuggestError: lastSuggestError || null,
      lastAiError: lastAiError || null
    },
    db: { mode: db ? 'sqlite' : 'memory', file: db ? DB_FILE : null }
  };
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------
function sendFallback(res, query, reason, started) {
  res.set('Cache-Control', 'no-store');
  return res.json({
    ok: false, fallback: true, error: reason || 'unavailable',
    query: String(query || ''), results: [], count: 0, tookMs: Date.now() - started
  });
}

export function registerStorefrontSearchRoutes(app, dbArg) {
  if (dbArg) attachDb(dbArg);
  if (!db) db = openDb();
  loadSynonyms();
  loadCatalogFromDb();
  if (!db && !catalog.length && mem.products.length) catalog = mem.products.map(prepareProduct);

  const adminGuard = makeAdminGuard({ adminToken: process.env.ADMIN_TOKEN, label: 'storefront-search' });

  const searchLimiter = rateLimit({ windowMs: 60 * 1000, max: num('SEARCH_RATE_LIMIT_PER_MIN', 60), prefix: 'search' });
  const clickLimiter = rateLimit({ windowMs: 60 * 1000, max: num('SEARCH_CLICK_RATE_LIMIT_PER_MIN', 120), prefix: 'click' });
  const voiceLimiter = rateLimit({ windowMs: 60 * 1000, max: num('SEARCH_VOICE_RATE_LIMIT_PER_MIN', 6), prefix: 'voice' });

  // Public storefront CORS (the theme lives on brandloversofficialpk.com)
  const allowedOrigins = String(process.env.STOREFRONT_ALLOWED_ORIGINS ||
    'https://brandloversofficialpk.com,https://www.brandloversofficialpk.com,https://whatanagent.duckdns.org,https://whatanagent-a1e59.web.app,https://whatanagent-a1e59.firebaseapp.com,http://localhost:3000')
    .split(',').map(s => s.trim()).filter(Boolean);
  app.use('/api/storefront', (req, res, next) => {
    const origin = req.headers.origin;
    if (origin && (allowedOrigins.includes(origin) || allowedOrigins.includes('*'))) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', req.headers['access-control-request-headers'] || 'Content-Type, Authorization');
    res.setHeader('Access-Control-Max-Age', '86400');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });

  async function handleSearch(req, res) {
    const started = Date.now();
    const q = String((req.method === 'POST' ? (req.body?.q ?? req.body?.query) : (req.query.q ?? req.query.query)) || '').slice(0, 160);
    if (!SEARCH_ENABLED) return sendFallback(res, q, 'search_disabled', started);
    if (!q.trim()) return res.json({ ok: true, query: '', results: [], count: 0, fallback: false, tookMs: 0 });
    try {
      const result = await performSearch(q, { limit: req.query.limit || req.body?.limit });
      res.set('Cache-Control', 'public, max-age=30');
      res.json(result);
    } catch (e) {
      console.warn('[SEARCH] search error:', e.message);
      sendFallback(res, q, 'search_error', started);
    }
  }

  app.get('/api/storefront/ai-search', searchLimiter, handleSearch);
  app.post('/api/storefront/ai-search', searchLimiter, handleSearch);

  // Click tracking (no personal data; stores product id against the latest query)
  app.post('/api/storefront/click', clickLimiter, (req, res) => {
    try {
      const q = normalizeQuery(req.body?.query || req.body?.q || '');
      const productId = String(req.body?.productId || req.body?.product_id || '').slice(0, 80);
      if (!q || !productId) return res.status(400).json({ ok: false, error: 'query and productId required' });
      if (db) {
        const row = db.prepare('SELECT id FROM queries WHERE normalized = ? ORDER BY id DESC LIMIT 1').get(q);
        if (row) db.prepare('UPDATE queries SET clicked_product = ? WHERE id = ?').run(productId, row.id);
      } else {
        for (let i = mem.queries.length - 1; i >= 0; i--) {
          if (mem.queries[i].normalized === q) { mem.queries[i].clicked_product = productId; break; }
        }
      }
      res.json({ ok: true });
    } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
  });

  // Voice search (push-to-talk WAV/WebM → transcript → search)
  let uploadSingle = null;
  try {
    const multer = require('multer');
    uploadSingle = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } }).single('audio');
  } catch (e) { console.warn('[SEARCH] multer unavailable, voice-search disabled:', e.message); }

  if (uploadSingle) {
    app.post('/api/storefront/voice-search', voiceLimiter, (req, res) => {
      if (!SEARCH_ENABLED || !VOICE_ENABLED) return sendFallback(res, '', 'voice_disabled', Date.now());
      uploadSingle(req, res, async (err) => {
        if (err) return res.status(400).json({ ok: false, fallback: true, error: err.message });
        const file = req.file;
        if (!file || !file.buffer || !file.buffer.length) return res.status(400).json({ ok: false, fallback: true, error: 'audio file required (field: audio)' });
        if (!aiAllowed()) return res.status(429).json({ ok: false, fallback: true, error: 'daily_ai_cap_reached' });
        try {
          const transcript = await transcribeAudioBuffer(file.buffer, file.mimetype || 'audio/webm');
          if (!transcript || !transcript.trim()) return res.status(422).json({ ok: false, fallback: true, error: 'could_not_transcribe' });
          const result = await performSearch(transcript, { limit: req.body?.limit || req.query.limit });
          res.set('Cache-Control', 'no-store');
          res.json({ ...result, transcript: transcript.trim(), voice: true });
        } catch (e) {
          console.warn('[SEARCH] voice error:', e.message);
          sendFallback(res, '', 'voice_error', Date.now());
        }
      });
    });
  }

  // Health (both /health and scoped alias)
  const healthHandler = (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ ok: true, service: 'storefront-search', ...getSearchStatus(), uptimeSec: Math.round(process.uptime()) });
  };
  app.get('/health', healthHandler);
  app.get('/api/storefront/search/health', healthHandler);

  // Admin panel page (stats, synonyms, pending approvals, log, test search)
  const searchAdminPage = path.join(__dirname, 'public', 'storefront-search.html');
  app.get(['/storefront-search', '/storefront-search/'], (req, res) => {
    res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    res.sendFile(searchAdminPage);
  });

  // ---- Admin (approval queue, synonyms, report, manual sync) ----
  app.get('/api/storefront/search/stats', adminGuard, (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ ok: true, status: getSearchStatus(), report: getWeeklyReport(Number(req.query.days) || 7) });
  });

  app.get('/api/storefront/search/report', adminGuard, (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(getWeeklyReport(Number(req.query.days) || 7));
  });

  app.get('/api/storefront/search/log', adminGuard, (req, res) => {
    const days = Number(req.query.days) || 7;
    const sinceMs = req.query.since ? Number(req.query.since) : Date.now() - days * 24 * 60 * 60 * 1000;
    res.set('Cache-Control', 'no-store');
    res.json({ ok: true, rows: readQueryLog({ sinceMs, limit: req.query.limit, onlyZero: req.query.zero === '1' }) });
  });

  app.get('/api/storefront/search/synonyms', adminGuard, (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ ok: true, synonyms: synonymList.map(({ term, canonical, lang, weight, source }) => ({ term, canonical, lang, weight, source })) });
  });

  app.post('/api/storefront/search/synonyms', adminGuard, (req, res) => {
    try {
      const { term, canonical, lang } = req.body || {};
      res.json({ ok: true, synonym: upsertSynonym(term, canonical, lang || 'roman', 'admin') });
    } catch (e) { res.status(400).json({ ok: false, error: e.message }); }
  });

  app.delete('/api/storefront/search/synonyms', adminGuard, (req, res) => {
    const term = (req.body && req.body.term) || req.query.term;
    const ok = deleteSynonym(term);
    res.json({ ok, term });
  });

  app.get('/api/storefront/search/pending', adminGuard, (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ ok: true, pending: listPendingChanges(req.query.status || 'pending') });
  });

  app.post('/api/storefront/search/pending/:id/approve', adminGuard, (req, res) => {
    const r = decidePendingChange(req.params.id, true);
    if (!r) return res.status(404).json({ ok: false, error: 'not_found' });
    res.json({ ok: true, ...r });
  });

  app.post('/api/storefront/search/pending/:id/reject', adminGuard, (req, res) => {
    const r = decidePendingChange(req.params.id, false);
    if (!r) return res.status(404).json({ ok: false, error: 'not_found' });
    res.json({ ok: true, ...r });
  });

  app.post('/api/storefront/search/sync', adminGuard, async (req, res) => {
    try {
      const r = await syncCatalog();
      res.json({ ok: true, ...r });
    } catch (e) {
      lastSyncError = e.message;
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  // Background catalog sync (self-throttled, never blocks boot)
  if (CATALOG_SYNC_ENABLED) {
    const doSync = () => syncCatalog().catch(e => { lastSyncError = e.message; if (!/not configured/.test(e.message)) console.warn('[SEARCH] sync failed:', e.message); });
    setTimeout(doSync, 6000).unref?.();
    setInterval(doSync, SYNC_INTERVAL_MS).unref?.();
  }

  console.log(`[SEARCH] storefront search ready · db=${db ? 'sqlite' : 'memory'} · catalog=${catalog.length} · cache=${CACHE_MAX}`);
  return { performSearch, syncCatalog, getSearchStatus };
}

// Minimal hook so index.js can pass Firestore db if a future version needs settings
let firestoreDb = null;
function attachDb(d) { firestoreDb = d; }

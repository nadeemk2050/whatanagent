// Brand Lovers PK — inventory reconciliation engine
// ================================================
// Makes the live Shopify inventory match the OTACCOUNT "Current Stock Inventory
// Report" PDF exactly, at product+variant level.
//
// It is idempotent, backs up before writing, and is DRY-RUN by default.
//
//   node scripts/brandlovers-inventory-sync.mjs                       # plan only (public)
//   node scripts/brandlovers-inventory-sync.mjs --store brandlovers   # plan via Admin API
//   node scripts/brandlovers-inventory-sync.mjs --store brandlovers --apply
//
// Credentials (never in the repo):
//   SHOPIFY_STORES='{"brandloversofficialpk.com":{"domain":"brandloversofficialpk.myshopify.com","token":"shpat_..."}}'
//   or BRANDLOVERS_STORE_URL + BRANDLOVERS_ACCESS_TOKEN
//
// Rules implemented:
//   • PDF row matched to a variant  -> set that variant's stock to the PDF qty.
//   • matched product not active    -> activate + publish it.
//   • PDF qty 0                     -> keep/activate, tag sold-out + back-soon + wishlist.
//   • website variant missing in PDF-> stock 0, tag sold-out + back-soon.
//   • PDF row not on the website    -> create it (SKU, price & copy enriched from the
//                                      cosmetics database), with an optimised WebP image
//                                      and alt text. Competitor store names are scrubbed.
//
// Nothing is guessed: every low-confidence match is reported, not written.

// The PDF parser is loaded lazily: when rows are supplied (VPS / CI) the
// pdfjs dependency is not needed at all.
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';

const API_VERSION = process.env.SHOPIFY_API_VERSION || '2024-04';
const PDF_DEFAULT = 'tmp-inventory/report.pdf';
const CATALOG = process.env.BRANDLOVERS_COSMETICS_CATALOG || 'data/catalog/cosmetics.json';
const OUT_DIR = 'tmp-inventory';
const BACKUP_DIR = path.join('backups', 'brandlovers-inventory');

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const opt = (name, dflt = '') => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt;
};
const APPLY = flag('--apply');
const PUBLIC = flag('--public');
const NO_CREATE = flag('--no-create');
const STOCK_ONLY = flag('--stock-only');
const CREATE_ONLY = flag('--create-only');
const CREATE_MAX_SCORE = Number(opt('--create-max-score', '0.70')) || 0.70;
const DRY_CREATE = flag('--dry-create');
const ZERO_UNLISTED = flag('--zero-unlisted');
const ALLOW_UNMATCHED = flag('--allow-unmatched');
const ALLOW_AMBIGUOUS = flag('--allow-ambiguous');
const EXPECT_TOTAL = Number(opt('--expect-total', '0')) || 0;
const LIMIT = Number(opt('--limit', '0')) || 0;
const STORE_KEY = opt('--store', '');
const PDF = opt('--pdf', PDF_DEFAULT);
const ROWS_FILE = opt('--rows', '');
const NOW = new Date().toISOString().replace(/[:.]/g, '-');

// ─────────────────────────────────────────────────────────── credentials
function resolveStore() {
  const env = process.env;
  let registry = {};
  try { registry = JSON.parse(env.SHOPIFY_STORES || '{}'); } catch { registry = {}; }
  const wanted = STORE_KEY || 'brandlovers';
  for (const [key, entry] of Object.entries(registry)) {
    const hay = (key + ' ' + (entry.domain || '')).toLowerCase();
    if (hay.includes(wanted.toLowerCase()) || hay.includes('brandlovers')) {
      return { key, domain: entry.domain, token: entry.token || '', clientId: entry.clientId || '', clientSecret: entry.clientSecret || '' };
    }
  }
  // Standalone fallback: static token OR client-credentials (no static token).
  const blDomain = (env.BRANDLOVERS_STORE_URL || '').trim();
  const blToken = (env.BRANDLOVERS_ACCESS_TOKEN || '').trim();
  const blClientId = (env.BRANDLOVERS_CLIENT_ID || '').trim();
  const blClientSecret = (env.BRANDLOVERS_CLIENT_SECRET || '').trim();
  if (blDomain && (blToken || (blClientId && blClientSecret))) {
    return { key: 'brandloversofficialpk.com', domain: blDomain, token: blToken, clientId: blClientId, clientSecret: blClientSecret };
  }
  const domain = env.SHOPIFY_STORE_URL || '';
  const token = env.SHOPIFY_ACCESS_TOKEN || '';
  if (/brandlovers/i.test(domain) && token) return { key: domain, domain, token };
  if (!PUBLIC) {
    throw new Error('No Admin API credentials for brandlovers. Set SHOPIFY_STORES, or BRANDLOVERS_STORE_URL + BRANDLOVERS_ACCESS_TOKEN. Use --public for a read-only plan.');
  }
  return { key: 'brandloversofficialpk.com', domain: 'brandloversofficialpk.com', token: '' };
}

async function getToken(store) {
  if (store.token) return store.token;
  if (!store.clientId || !store.clientSecret) return '';
  const res = await fetch(`https://${store.domain}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: store.clientId, client_secret: store.clientSecret }).toString()
  });
  if (!res.ok) throw new Error(`Token exchange failed: ${res.status} ${await res.text()}`);
  return (await res.json()).access_token;
}

const store = resolveStore();
const TOKEN = PUBLIC ? '' : await getToken(store);
const BASE = `https://${store.domain}/admin/api/${API_VERSION}`;

async function api(endpoint, { method = 'GET', body } = {}) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const res = await fetch(`${BASE}${endpoint}`, {
      method,
      headers: { 'X-Shopify-Access-Token': TOKEN, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined
    });
    if (res.status === 429) {
      const wait = Number(res.headers.get('Retry-After') || 2) * 1000;
      await sleep(wait);
      continue;
    }
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`${method} ${endpoint} -> ${res.status} ${await res.text()}`);
    await sleep(180);
    return res.status === 204 ? null : res.json();
  }
  throw new Error(`${method} ${endpoint} -> rate limited`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ─────────────────────────────────────────────────────────── PDF
function groupLines(items) {
  const byY = new Map();
  for (const it of items) {
    if (!it.str || !it.str.trim()) continue;
    const key = Math.round(it.transform[5] * 2) / 2;
    if (!byY.has(key)) byY.set(key, []);
    byY.get(key).push({ x: it.transform[4], str: it.str });
  }
  const lines = [];
  for (const [y, arr] of byY) {
    arr.sort((a, b) => a.x - b.x);
    lines.push({ y, text: arr.map((t) => t.str).join(' ').replace(/\s+/g, ' ').trim() });
  }
  return lines.sort((a, b) => b.y - a.y);
}

async function parsePdf(file) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await getDocument({ data: new Uint8Array(fs.readFileSync(file)), disableWorker: true }).promise;
  const rows = [];
  let pending = '';
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    for (const { text } of groupLines((await page.getTextContent()).items)) {
      let s = text;
      if (!s) continue;
      if (/^Name\s*Stock$/i.test(s) || /^Current Stock Inventory Report/i.test(s)
        || /^Total Stock Quantity:/i.test(s) || /^Item Types\b/i.test(s)) continue;
      s = s.replace(/^--\s*\d+\s*of\s*\d+\s*--\s*/, '').replace(/\s*--\s*\d+\s*of\s*\d+\s*--\s*$/, '').trim();
      if (!s) continue;
      const m = s.match(/^(.*?)\s+(\d+)$/);
      if (!m) { pending += (pending ? ' ' : '') + s; continue; }
      const name = (pending + (pending ? ' ' : '') + m[1]).replace(/\s+/g, ' ').trim();
      pending = '';
      if (name) rows.push({ name, qty: Number(m[2]), page: p });
    }
  }
  return rows;
}

// ─────────────────────────────────────────────────────────── catalogue
async function fetchAdminProducts() {
  const all = [];
  let url = `/products.json?limit=250&fields=id,title,handle,status,published_at,vendor,product_type,tags,variants,images,body_html`;
  while (url) {
    const res = await fetch(`${BASE}${url}`, { headers: { 'X-Shopify-Access-Token': TOKEN, 'Content-Type': 'application/json' } });
    if (res.status === 429) { await sleep(Number(res.headers.get('Retry-After') || 2) * 1000); continue; }
    if (!res.ok) throw new Error(`products -> ${res.status} ${await res.text()}`);
    all.push(...(await res.json()).products);
    const link = res.headers.get('Link') || '';
    const next = link.match(/<([^>]+)>;\s*rel="next"/);
    url = next ? next[1].replace(`https://${store.domain}/admin/api/${API_VERSION}`, '') : null;
  }
  return all;
}

async function fetchPublicProducts() {
  const out = [];
  for (let page = 1; page <= 20; page++) {
    const viaProxy = `https://r.jina.ai/https://${store.domain}/products.json?limit=250&page=${page}`;
    let data = null;
    try {
      const res = await fetch(viaProxy, { headers: { 'X-Return-Format': 'text' } });
      if (res.ok) data = JSON.parse(await res.text());
    } catch { /* fall through */ }
    if (!data) {
      const res = await fetch(`https://${store.domain}/products.json?limit=250&page=${page}`);
      if (!res.ok) throw new Error(`public products -> ${res.status}`);
      data = await res.json();
    }
    out.push(...(data.products || []));
    if ((data.products || []).length < 250) break;
  }
  return out;
}

// ─────────────────────────────────────────────────────────── matching
const STOP = new Set(['the', 'a', 'an', 'and', 'of', 'for', 'with', 'by', 'to', 'in', 'on', 'at', 'ml', 'l', 'g', 'gm', 'gms', 'oz', 'fl', 'spf', 'size', 'sized', 'full', 'pcs', 'pc']);
const norm = (s) => String(s || '')
  .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[\u2018\u2019\u201b`´]/g, "'")
  .replace(/[º°№]/g, 'no')
  .replace(/\bn\s*[\*#.]\s*(\d)/gi, 'no $1')
  .replace(/&/g, ' and ')
  .replace(/%/g, ' percent ')
  .replace(/[^a-z0-9' ]+/gi, ' ')
  .toLowerCase()
  .replace(/\be\s+l\s+f\b/g, 'elf')
  .replace(/\bn\s+y\s+x\b/g, 'nyx')
  .replace(/\bmade in (france|usa|italy|korea|japan|uk)\b/g, ' ')
  .replace(/\b100 percent (authentic|original)\b/g, ' ')
  .replace(/\b(full ?size[d]?|travel size|with ?out box|with box|damaged box)\b/g, ' ')
  .replace(/\s+/g, ' ').trim();
const toks = (n) => n.split(' ').filter((t) => t && !STOP.has(t));
const compact = (n) => n.replace(/\s+/g, '');

function triSet(s) { const t = new Set(); for (let i = 0; i < s.length - 2; i++) t.add(s.slice(i, i + 3)); return t; }
function dice(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return (2 * inter) / (a.size + b.size);
}
function lev(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}

function variantCandidates(products) {
  const out = [];
  for (const p of products) {
    const pn = norm(p.title);
    for (const v of p.variants || []) {
      const vt = v.title && !/^default title$/i.test(v.title) ? norm(v.title) : '';
      const cand = `${pn} ${vt}`.trim();
      out.push({
        productId: p.id,
        handle: p.handle,
        productTitle: p.title,
        status: p.status || (p.published_at ? 'active' : 'draft'),
        publishedAt: p.published_at || null,
        vendor: p.vendor,
        productType: p.product_type,
        tags: p.tags || [],
        bodyHtml: p.body_html || '',
        images: p.images || [],
        variantId: v.id,
        inventoryItemId: v.inventory_item_id,
        variantTitle: v.title,
        sku: v.sku,
        price: v.price,
        available: v.available,
        sizes: sizesRaw(`${p.title} ${v.title || ''}`),
        norm: cand, c: compact(cand), tri: triSet(compact(cand)), toks: toks(cand)
      });
    }
  }
  return out;
}

// Extract stated sizes (e.g. "40ml", "3.4g") so a PDF row can't bind to a
// differently-sized variant. If either side states no size, the guard is lenient.
function sizesRaw(str) {
  const s = new Set();
  const re = /(\d+(?:[.,]\d+)?)\s*(ml|g|gm|gms|gr|oz)\b/gi;
  let m;
  while ((m = re.exec(String(str || '')))) { const v = parseFloat(m[1].replace(',', '.')); s.add(v + m[2][0].toLowerCase()); }
  return s;
}
function sizeOk(pdfSizes, candSizes) {
  if (!pdfSizes || !candSizes || !pdfSizes.size || !candSizes.size) return true;
  for (const x of pdfSizes) if (candSizes.has(x)) return true;
  return false;
}

// Brand guard: the leading meaningful token of a PDF row must appear in the
// store candidate, so "CeraVe cream" can never bind to "Cetaphil cream".
function firstBrand(normName) {
  const t = normName.split(' ').find((x) => x && x.length >= 3 && !STOP.has(x));
  return t || '';
}
function sharesBrand(brand, tokenList, compactStr) {
  if (!brand) return true;
  if (tokenList.some((t) => t === brand || (t.length >= 3 && (t.startsWith(brand) || brand.startsWith(t))))) return true;
  if (brand.length >= 4 && compactStr && compactStr.includes(brand)) return true;
  return false;
}

// Generic cosmetics words carry no shade/identity signal.
const GENERIC = new Set(['cream','lotion','serum','oil','blush','lipstick','lip','foundation','palette','spray','primer','mascara','conditioner','shampoo','powder','tint','gloss','cleanser','toner','mask','kit','set','makeup','beauty','cosmetics','concealer','highlighter','bronzer','eyeshadow','liner','brow','gel','balm','stick','pencil','stain','paint','glow','radiant','booster','filter','finish','size','mini','travel','authentic','original','liquid','face','eye','cheek','skin','hair']);
function distinctive(normName) { return toks(normName).filter((t) => t.length >= 4 && !GENERIC.has(t) && !/^\d+$/.test(t)); }
function distinctiveCoverage(P, cand) {
  const d = distinctive(P.pn);
  if (!d.length) return 1;
  const cnorm = cand.norm, ct = toks(cnorm);
  let hit = 0;
  for (const t of d) if (cnorm.includes(t)) hit++;
    else if (ct.some((x) => !GENERIC.has(x) && (x === t || (x.length >= 4 && (x.startsWith(t) || t.startsWith(x)))))) hit++;
  return hit / d.length;
}

function scoreCandidate(pdfNorm, pdfC, pdfTri, cand) {
  // Trigram similarity is cheap; use it to prune before the O(n·m) edit distance.
  const tri = dice(pdfTri, cand.tri);
  if (tri < 0.28) return { score: 0.40 * tri, coverB: 0, coverA: 0, tri, lev: 0, contains: false };
  const pset = new Set(toks(pdfNorm));
  let inter = 0;
  for (const t of cand.toks) {
    if (pset.has(t)) { inter++; continue; }
    if (t.length >= 4 && [...pset].some((p) => p.length >= 4 && (p.startsWith(t) || t.startsWith(p) || lev(p, t) === 1))) inter++;
  }
  const coverB = cand.toks.length ? inter / cand.toks.length : 0;
  const coverA = pset.size ? inter / pset.size : 0;
  const l = 1 - lev(pdfNorm, cand.norm) / Math.max(pdfNorm.length, cand.norm.length, 1);
  const contains = pdfC.includes(cand.c) || cand.c.includes(pdfC);
  const score = 0.40 * tri + 0.28 * coverB + 0.14 * coverA + 0.18 * l + (contains ? 0.08 : 0);
  return { score, coverB, coverA, tri, lev: l, contains };
}

function buildProductIndex(candidates) {
  const byProduct = new Map();
  for (const c of candidates) {
    if (!byProduct.has(c.productId)) byProduct.set(c.productId, { productId: c.productId, productTitle: c.productTitle, variants: [] });
    byProduct.get(c.productId).variants.push(c);
  }
  return [...byProduct.values()].map((g) => {
    const pn = norm(g.productTitle), pc = compact(pn);
    return { ...g, pn, pc, ptri: triSet(pc), ptoks: toks(pn) };
  });
}

// Score a PDF row against a whole product title (shade-independent).
function scoreProduct(pdfNorm, pdfC, pdfTri, prod) {
  const tri = dice(pdfTri, prod.ptri);
  if (tri < 0.30) return { score: 0.40 * tri, coverB: 0, coverA: 0, tri };
  const pset = new Set(toks(pdfNorm));
  let inter = 0;
  for (const t of prod.ptoks) {
    if (pset.has(t)) { inter++; continue; }
    if (t.length >= 4 && [...pset].some((p) => p.length >= 4 && (p.startsWith(t) || t.startsWith(p) || lev(p, t) === 1))) inter++;
  }
  const coverB = prod.ptoks.length ? inter / prod.ptoks.length : 0;
  const coverA = pset.size ? inter / pset.size : 0;
  const l = 1 - lev(pdfNorm, prod.pn) / Math.max(pdfNorm.length, prod.pn.length, 1);
  const contains = pdfC.includes(prod.pc) || prod.pc.includes(pdfC);
  const score = 0.40 * tri + 0.30 * coverB + 0.14 * coverA + 0.16 * l + (contains ? 0.08 : 0);
  return { score, coverB, coverA, tri, lev: l, contains };
}

// Two-tier, globally-unique assignment:
//   Tier 1 binds a PDF row straight to a store variant (title + shade).
//   Tier 2 binds to a product, then lets the shade tokens pick the variant.
// A variant is never assigned twice; leftover rows stay unmatched (to create).
function matchRows(rows, candidates, productIndex) {
  const prepped = rows.map((r, idx) => {
    const pn = norm(r.name), pc = compact(pn), pt = triSet(pc);
    return { idx, r, pn, pc, pt, sizes: sizesRaw(r.name) };
  });
  for (const P of prepped) {
    P.brand = firstBrand(P.pn);
    const rowCands = candidates.filter((c) => sharesBrand(P.brand, c.toks, c.c));
    const vs = rowCands.map((c) => ({ c, s: scoreCandidate(P.pn, P.pc, P.pt, c) })).sort((a, b) => b.s.score - a.s.score);
    P.vBest = vs[0]; P.vSecond = vs[1];
    P.vAccepted = P.vBest && P.vBest.s.score >= 0.62 && P.vBest.s.coverB >= 0.55 && P.vBest.s.tri >= 0.45;
    const rowProds = productIndex.filter((pr) => sharesBrand(P.brand, pr.ptoks, pr.pc));
    const ps = rowProds.map((pr) => ({ pr, s: scoreProduct(P.pn, P.pc, P.pt, pr) })).sort((a, b) => b.s.score - a.s.score);
    P.pBest = ps[0];
    P.priority = Math.max(P.vAccepted ? P.vBest.s.score : 0, P.pBest ? P.pBest.s.score : 0);
  }
  const used = new Set();
  const out = new Array(prepped.length);
  // Highest-confidence rows pick first, so a strong match never loses its variant.
  const order = [...prepped].sort((a, b) => b.priority - a.priority);
  for (const P of order) {
    let chosen = null, tier = 0, note = null;
    if (P.vAccepted && P.vBest && !used.has(P.vBest.c.variantId) && sizeOk(P.sizes, P.vBest.c.sizes)) {
      const second = P.vSecond;
      const tight = second && (P.vBest.s.score - second.s.score) < 0.05 && second.c.productId !== P.vBest.c.productId && !used.has(second.c.variantId);
      if (!tight) { chosen = P.vBest.c; tier = 1; }
      else note = { a: P.vBest.c.productTitle, b: second.c.productTitle };
    }
    if (!chosen && P.pBest && P.pBest.s.score >= 0.60 && P.pBest.s.coverB >= 0.50) {
      const pr = P.pBest.pr;
      const vs = pr.variants.map((v) => ({ v, s: scoreCandidate(P.pn, P.pc, P.pt, v) })).sort((a, b) => b.s.score - a.s.score);
      const free = vs.filter((x) => !used.has(x.v.variantId) && sizeOk(P.sizes, x.v.sizes) && distinctiveCoverage(P, x.v) >= 0.6);
      if (free.length) {
        if (pr.variants.length === 1) { chosen = free[0].v; tier = 2; }
        else {
          const top = free[0], margin = free[1] ? top.s.score - free[1].s.score : 1;
          if (top.s.score >= 0.58 && margin >= 0.05) { chosen = free[0].v; tier = 2; }
          else note = { a: pr.productTitle, b: free[1] ? 'variant ambiguity' : 'single variant' };
        }
      }
    }
    if (chosen) {
      used.add(chosen.variantId);
      out[P.idx] = { ...P.r, best: { c: chosen, s: { score: tier === 1 ? P.vBest.s.score : P.pBest.s.score } }, status: 'matched', tier };
    } else if (note) {
      out[P.idx] = { ...P.r, status: 'ambiguous', a: note.a, b: note.b };
    } else {
      out[P.idx] = { ...P.r, status: 'unmatched', best: P.pBest ? { c: P.pBest.pr.variants[0], s: P.pBest.s } : null };
    }
  }
  return out;
}

// ─────────────────────────────────────────────────────────── cosmetics DB enrichment
function loadCatalog() {
  try { return JSON.parse(fs.readFileSync(CATALOG, 'utf8')).products || []; } catch { return []; }
}
function buildCatalogIndex(catalog) {
  return catalog.map((p) => {
    const n = norm(`${p.title} ${p.vendor || ''}`);
    return { p, n, c: compact(n), tri: triSet(compact(n)), toks: toks(n) };
  });
}
function enrichFromCatalog(pdfName, idx) {
  const pn = norm(pdfName), pc = compact(pn), pt = triSet(pc);
  const brand = firstBrand(pn);
  let best = null;
  for (const e of idx) {
    // Only the same brand can enrich this row — prevents attaching a stranger's
    // image/description — and a cheap trigram prune avoids the O(n·m) edit distance.
    if (brand && !sharesBrand(brand, e.toks, e.c)) continue;
    const tri = dice(pt, e.tri);
    if (tri < 0.22) continue;
    const l = 1 - lev(pn, e.n) / Math.max(pn.length, e.n.length, 1);
    const score = 0.6 * tri + 0.4 * l;
    if (!best || score > best.score) best = { e, score, tri, l };
  }
  if (!best || best.score < 0.62) return null;
  const p = best.e.p;
  const v = (p.variants || [])[0] || {};
  // The cosmetics DB mixes AED and PKR. Only trust PKR prices so we never
  // publish a dirham figure as a rupee price. AED items still yield an image.
  const currency = String(p.currency || '').toUpperCase();
  const rate = Number(process.env.AED_PKR_RATE || '76.5') || 76.5;
  const rawP = Number(v.price || p.priceFrom || 0) || 0;
  let price = '';
  if (rawP > 0) {
    if (currency === 'PKR') price = String(rawP);
    else if (currency === 'AED') price = String(Math.round(rawP * rate));
  }
  return {
    handle: p.handle,
    title: p.title,
    vendor: p.vendor,
    productType: p.productType,
    description: p.description || '',
    sku: v.sku || '',
    price,
    currency,
    image: (p.images && p.images[0] && (p.images[0].src || p.images[0].url)) || '',
    score: Number(best.score.toFixed(3))
  };
}

// ─────────────────────────────────────────────────────────── copy hygiene
// Never leak another store's name into our product copy or alt text.
const COMPETITORS = ['highfy', 'colorshow', 'kbeautyvanity', 'daraz', 'amazon', 'noon', 'iherb', 'lookfantastic', 'cult beauty', 'cultbeauty', 'notino', 'sephora', 'ulta', 'walmart', 'target', 'boots', 'bloomingdale', 'brandspoint', 'brands point'];
function scrub(text) {
  let s = String(text || '');
  s = s.replace(/<div[^>]*source-inline-chip-container[\s\S]*?<\/div>/gi, ' ');
  s = s.replace(/<button[\s\S]*?<\/button>/gi, ' ');
  s = s.replace(/<sup[^>]*>[\s\S]*?<\/sup>/gi, ' ');
  s = s.replace(/https?:\/\/\S+/gi, ' ');
  // Drop sentences that name another store.
  const blocked = new RegExp(`\\b(${COMPETITORS.map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\b`, 'i');
  const parts = s.split(/(?<=[.!?])\s+/);
  s = parts.filter((x) => !blocked.test(x)).join(' ');
  return s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}
const altText = (title, shade, size) =>
  [title, shade, size].filter(Boolean).join(' - ').slice(0, 120).trim();

function makeSku(name, brand) {
  const base = `${brand || 'BL'}-${name}`.toUpperCase()
    .replace(/&/g, 'AND').replace(/[^A-Z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const hash = crypto.createHash('sha1').update(name).digest('hex').slice(0, 4).toUpperCase();
  return `${base.slice(0, 44)}-${hash}`;
}

// ─────────────────────────────────────────────────────────── image optimisation
async function optimiseImage(url) {
  try {
    const sharp = (await import('sharp')).default;
    const res = await fetch(url);
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return await sharp(buf).rotate().resize(1200, 1200, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82 }).toBuffer();
  } catch { return null; }
}

// ─────────────────────────────────────────────────────────── plan
// Rows can come from a plain JSON file, a gzipped base64 env var (CI secret),
// or the PDF itself. This keeps the stock list out of a public repo.
function rowsFromEnv() {
  const b64 = process.env.STOCK_ROWS_GZ_B64;
  if (!b64) return null;
  try {
    const json = zlib.gunzipSync(Buffer.from(b64, 'base64')).toString('utf8');
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed : parsed.rows;
  } catch { return null; }
}

let pdfRows;
if (ROWS_FILE) pdfRows = JSON.parse(fs.readFileSync(ROWS_FILE, 'utf8')).rows || JSON.parse(fs.readFileSync(ROWS_FILE, 'utf8'));
else if (!fs.existsSync(PDF) && rowsFromEnv()) pdfRows = rowsFromEnv();
else pdfRows = await parsePdf(PDF);

if (!Array.isArray(pdfRows) || !pdfRows.length) throw new Error('No stock rows found (PDF missing and no rows file / STOCK_ROWS_GZ_B64).');
const receiptTotal = pdfRows.reduce((a, r) => a + Number(r.qty || 0), 0);
const receiptTypes = pdfRows.filter((r) => Number(r.qty) > 0).length;
console.log(`Stock report: ${pdfRows.length} rows · ${receiptTypes} item types · ${receiptTotal} units`);

let products;
if (PUBLIC) products = await fetchPublicProducts();
else products = await fetchAdminProducts();

if (flag('--dump-products')) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, 'products-dump.json'), JSON.stringify(products));
  console.log('dumped', products.length, 'products');
  process.exit(0);
}

const candidates = variantCandidates(products);
const productIndex = buildProductIndex(candidates);
const pdfTriList = pdfRows.map((r) => triSet(compact(norm(r.name))));
const matched = matchRows(pdfRows, candidates, productIndex);
const catalogIdx = buildCatalogIndex(loadCatalog());

let locationId = null;
if (!PUBLIC) {
  const loc = await api('/locations.json');
  const active = (loc.locations || []).find((l) => l.active);
  locationId = active?.id || (loc.locations || [])[0]?.id;
}

const usedVariant = new Set();
const plan = { actions: [], unmatched: [], ambiguous: [], newProducts: [], stats: {} };

for (const m of matched) {
  if (m.status === 'ambiguous') { plan.ambiguous.push({ name: m.name, qty: m.qty, a: m.a ?? m.best?.c?.productTitle, b: m.b ?? m.second?.c?.productTitle }); continue; }
  if (m.status !== 'matched') { plan.unmatched.push({ name: m.name, qty: m.qty, page: m.page, top: m.best ? { title: m.best.c.productTitle, variant: m.best.c.variantTitle, score: Number(m.best.s.score.toFixed(3)) } : null }); continue; }
  const c = m.best.c;
  if (usedVariant.has(c.variantId)) { plan.ambiguous.push({ name: m.name, qty: m.qty, a: c.productTitle, b: 'duplicate variant' }); continue; }
  usedVariant.add(c.variantId);
  const needsActivate = !PUBLIC && Number(c.price) > 0 && (c.status !== 'active' || !c.publishedAt);
  const zero = m.qty <= 0;
  plan.actions.push({
    kind: 'stock',
    name: m.name,
    qty: m.qty,
    productId: c.productId,
    variantId: c.variantId,
    inventoryItemId: c.inventoryItemId,
    productTitle: c.productTitle,
    variantTitle: c.variantTitle,
    activate: needsActivate,
    tags: zero ? ['sold-out', 'back-soon', 'wishlist'] : [],
    score: Number(m.best.s.score.toFixed(3))
  });
}

// Website variants the PDF does not mention. Zeroing these is destructive, so it
// only happens when the operator explicitly passes --zero-unlisted.
const storeZeroPlan = [];
if (!PUBLIC && ZERO_UNLISTED) {
  for (const c of candidates) {
    if (usedVariant.has(c.variantId)) continue;
    // Reverse-match guard: only zero a variant the PDF truly does not mention.
    let maxd = 0;
    for (const pt of pdfTriList) { const d = dice(c.tri, pt); if (d > maxd) { maxd = d; if (maxd >= 0.45) break; } }
    if (maxd >= 0.45) continue;
    storeZeroPlan.push({ kind: 'zero', productId: c.productId, variantId: c.variantId, inventoryItemId: c.inventoryItemId, productTitle: c.productTitle, variantTitle: c.variantTitle, status: c.status, tags: ['sold-out', 'back-soon'] });
  }
}

// PDF-only -> create (enriched from the cosmetics database).
if (!NO_CREATE) {
  for (const u of plan.unmatched) {
    if (u.qty <= 0) continue;
    const e = enrichFromCatalog(u.name, catalogIdx);
    plan.newProducts.push({
      name: u.name, qty: u.qty,
      title: e?.title || u.name.replace(/\s+\d+(\.\d+)?\s*(ml|g|gms|oz)\b.*$/i, '').trim() || u.name,
      brand: e?.vendor || '', sku: e?.sku || makeSku(u.name, e?.vendor), price: e?.price || '',
      enrich: e, image: e?.image || '', matchScore: u.top ? u.top.score : 0
    });
  }
}

plan.stats = {
  mode: PUBLIC ? 'public (read-only)' : 'admin',
  store: store.domain,
  pdfRows: pdfRows.length,
  pdfPositiveRows: receiptTypes,
  pdfUnits: receiptTotal,
  storeProducts: products.length,
  storeVariants: candidates.length,
  matchedRows: plan.actions.length,
  matchedUnits: plan.actions.reduce((a, r) => a + r.qty, 0),
  coveredUnits: plan.actions.reduce((a, r) => a + (r.qty > 0 ? r.qty : 0), 0)
    + plan.newProducts.reduce((a, r) => a + r.qty, 0),
  toActivate: plan.actions.filter((a) => a.activate).length,
  zeroTagged: plan.actions.filter((a) => a.qty <= 0).length,
  storeVariantsToZero: storeZeroPlan.length,
  unmatchedRows: plan.unmatched.length,
  unmatchedPositiveRows: plan.unmatched.filter((u) => u.qty > 0).length,
  toCreate: plan.newProducts.length,
  toCreateWithImage: plan.newProducts.filter((p) => p.image).length,
  toCreateWithoutPrice: plan.newProducts.filter((p) => !(Number(p.price) > 0)).length,
  ambiguous: plan.ambiguous.length
};

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(path.join(OUT_DIR, `plan-${NOW}.json`), JSON.stringify({ plan, storeZeroPlan }, null, 2));
console.log('RECONCILIATION PLAN');
console.log(JSON.stringify(plan.stats, null, 2));

// ─────────────────────────────────────────────────────────── apply
function mergeTags(existing, add) {
  const set = new Set(String(existing || '').split(',').map((s) => s.trim()).filter(Boolean));
  for (const t of add) set.add(t);
  return [...set].join(', ');
}

async function setLevel(inventoryItemId, available) {
  if (!inventoryItemId || !locationId) return;
  try {
    await api('/inventory_levels/set.json', { method: 'POST', body: { inventory_item_id: inventoryItemId, location_id: locationId, available } });
  } catch (e) {
    // Items with inventory tracking disabled can't be set; skip them.
    if (!/tracking|not been stocked|422/i.test(String(e))) throw e;
  }
}

async function ensureActive(productId, tags = []) {
  const cur = await api(`/products/${productId}.json?fields=id,tags,status,published_at`);
  if (!cur?.product) return;
  const body = { id: productId, status: 'active', published: true };
  if (tags.length) body.tags = mergeTags(cur.product.tags, tags);
  await api(`/products/${productId}.json`, { method: 'PUT', body: { product: body } });
}

async function createProduct(np, asDraft = false) {
  const desc = scrub(np.enrich?.description || '');
  const bodyHtml = [
    !asDraft && np.qty <= 0 ? '<p><strong>Sold out — back soon.</strong> Add it to your wishlist and we will notify you.</p>' : '',
    desc ? `<p>${desc}</p>` : ''
  ].join('\n');
  const product = {
    title: np.title,
    body_html: bodyHtml,
    vendor: np.brand || 'Brand Lovers',
    product_type: np.enrich?.productType || '',
    status: asDraft ? 'draft' : 'active',
    published: !asDraft,
    tags: [np.brand, np.enrich?.productType, asDraft ? 'needs-price' : '', np.qty <= 0 ? 'sold-out' : '', np.qty <= 0 ? 'back-soon' : ''].filter(Boolean).join(', '),
    variants: [{
      sku: np.sku,
      price: np.price || '0.00',
      inventory_management: 'shopify',
      inventory_policy: 'deny',
      requires_shipping: true
    }]
  };
  if (np.image) product.images = [{ src: np.image, alt: altText(np.title, np.enrich?.shade, np.enrich?.size) }];
  const seoTitle = `${np.title} | Brand Lovers Pakistan`;
  product.metafields = [
    { namespace: 'global', key: 'title_tag', value: seoTitle.slice(0, 60), type: 'single_line_text_field' },
    { namespace: 'global', key: 'description_tag', value: (desc || `${np.title} available in Pakistan at Brand Lovers with original stock and fast delivery.`).slice(0, 155), type: 'single_line_text_field' }
  ];
  const created = (await api('/products.json', { method: 'POST', body: { product } }))?.product;
  if (!created) return null;
  const v = created.variants?.[0];
  if (v?.inventory_item_id) await setLevel(v.inventory_item_id, np.qty);

  // Replace the remote image with an optimised WebP when possible.
  if (np.image) {
    const webp = await optimiseImage(np.image);
    if (webp) {
      const imgId = created.images?.[0]?.id;
      if (imgId) await api(`/products/${created.id}/images/${imgId}.json`, { method: 'DELETE' }).catch(() => null);
      await api(`/products/${created.id}/images.json`, {
        method: 'POST',
        body: { image: { attachment: webp.toString('base64'), filename: `${np.sku || 'product'}.webp`, alt: altText(np.title, np.enrich?.shade, np.enrich?.size) } }
      });
    }
  }
  return created;
}

// ─────────────────────────────────────────────────────────── create-only (curated)
// Turns the residual "missing" rows into products: PKR-priced+imaged → live,
// everything else → draft (inventory recorded, not published at Rs 0).
// Dedupe stops it cloning items that already exist under verbose store titles.
function buildShadeTitle(np) {
  const tidy = (s) => String(s).replace(/\s*\|.*$/, '').replace(/\bUAE\b/gi, '').replace(/\s+/g, ' ').trim();
  let t;
  if (np.enrich && np.enrich.title) {
    t = tidy(np.enrich.title);
  } else {
    t = String(np.name || '')
      .replace(/\bmade in [a-z ]+$/i, '')
      .replace(/\binfused with[^]*?\boil\b/gi, ' ')
      .replace(/\bbuildable stain\b[^]*$/i, ' ')
      .replace(/\bshade(?=[A-Z])/g, ' ')
      .replace(/\bshade\b\s*/gi, ' ')
      .replace(/\s+\d+(\.\d+)?\s*(ml|g|gms|gm|oz)\b.*$/i, '')
      .replace(/\s+/g, ' ').trim();
    t = t.replace(/(^|\s)([a-z])/g, (m, sp, c) => sp + c.toUpperCase());
  }
  t = tidy(t);
  // Append the shade if the catalogue title dropped it (e.g. palette shades).
  const tn = norm(t);
  const haveToks = new Set(toks(tn));
  const skip = new Set(['made','france','usa','uae','italy','korea','japan','visage','pour','finisj','finis','blushs','teint','moyen','clair','multi']);
  const miss = distinctive(norm(np.name)).filter((x) => /^[a-z]{3,14}$/.test(x) && !skip.has(x) && !tn.includes(x) && !haveToks.has(x));
  if (miss.length) t += ' - ' + miss.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
  return t;
}

async function runCreateOnly() {
  const storeTokens = new Set();
  for (const p of products) for (const w of toks(norm(`${p.title} ${p.vendor || ''}`))) storeTokens.add(w);
  const presentCoverage = (np) => { const d = distinctive(norm(np.name)); if (!d.length) return 0; return d.filter((t) => storeTokens.has(t)).length / d.length; };
  const existingTitles = new Set(products.map((p) => norm(p.title)));
  const createdTitles = new Set();
  const log = { created: [], drafts: [], skipped: [], failed: [] };
  const list = LIMIT ? plan.newProducts.slice(0, LIMIT) : plan.newProducts;
  for (const np of list) {
    const ms = Number(np.matchScore || 0);
    if (ms >= CREATE_MAX_SCORE) { log.skipped.push({ name: np.name, reason: `likely-present score=${ms.toFixed(3)}` }); continue; }
    const title = buildShadeTitle(np);
    const tn = norm(title);
    if (!title || existingTitles.has(tn) || createdTitles.has(tn)) { log.skipped.push({ name: np.name, reason: `title exists: ${title}` }); continue; }
    const asDraft = !(Number(np.price) > 0);
    const item = { ...np, title };
    if (DRY_CREATE) {
      (asDraft ? log.drafts : log.created).push({ title, sku: item.sku, qty: item.qty, price: item.price, currency: item.enrich && item.enrich.currency });
      createdTitles.add(tn);
      continue;
    }
    try {
      const made = await createProduct(item, asDraft);
      if (!made) { log.failed.push({ name: np.name, reason: 'create returned null' }); continue; }
      createdTitles.add(tn);
      (asDraft ? log.drafts : log.created).push({ id: made.id, title: made.title, sku: item.sku, qty: item.qty });
      console.log((asDraft ? 'draft ' : 'live  ') + made.id + ' ' + made.title);
    } catch (e) { log.failed.push({ name: np.name, reason: String(e).slice(0, 160) }); }
  }
  fs.writeFileSync(path.join(OUT_DIR, `create-${NOW}.json`), JSON.stringify(log, null, 2));
  console.log(`CREATE-ONLY done — live:${log.created.length} drafts:${log.drafts.length} skipped:${log.skipped.length} failed:${log.failed.length}. Log: tmp-inventory/create-${NOW}.json`);
}

if (CREATE_ONLY) {
  if (PUBLIC) { console.error('--create-only needs Admin credentials.'); process.exit(1); }
  await runCreateOnly();
  process.exit(0);
}

if (APPLY && PUBLIC) {
  console.error('Refusing to apply in public mode — no Admin API credentials.');
  process.exit(1);
}

// Hard safety gates: never write a half-matched inventory.
if (APPLY && !STOCK_ONLY) {
  const problems = [];
  if (EXPECT_TOTAL && plan.stats.coveredUnits !== EXPECT_TOTAL) {
    problems.push(`matched + to-create units ${plan.stats.coveredUnits} != expected ${EXPECT_TOTAL}`);
  }
  if (!ALLOW_UNMATCHED && plan.stats.unmatchedPositiveRows > 0) {
    problems.push(`${plan.stats.unmatchedPositiveRows} positive PDF rows are unmatched`);
  }
  if (!ALLOW_AMBIGUOUS && plan.stats.ambiguous > 0) {
    problems.push(`${plan.stats.ambiguous} ambiguous matches`);
  }
  if (!EXPECT_TOTAL) problems.push('pass --expect-total (3131) to confirm the intended stock total');
  if (problems.length) {
    console.error('APPLY BLOCKED:\n  - ' + problems.join('\n  - '));
    console.error('Re-run with --allow-unmatched / --allow-ambiguous only after reviewing the plan.');
    process.exit(2);
  }
}

if (APPLY) {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const backupFile = path.join(BACKUP_DIR, `${NOW}.json`);
  fs.writeFileSync(backupFile, JSON.stringify({ store: store.domain, locationId, products, plan }, null, 2));
  console.log('Backup written:', backupFile);

  for (const a of plan.actions) {
    await setLevel(a.inventoryItemId, a.qty);
    if (a.activate || a.tags.length) await ensureActive(a.productId, a.tags);
  }
  // Zero the variants the stock report does not mention.
  if (storeZeroPlan.length) {
    // Back up current levels for every variant we are about to zero.
    try {
      const ids = storeZeroPlan.map((z) => z.inventoryItemId).filter(Boolean);
      const levels = {};
      for (let i = 0; i < ids.length; i += 50) {
        const chunk = ids.slice(i, i + 50);
        const r = await api(`/inventory_levels.json?inventory_item_ids=${chunk.join(',')}&location_ids=${locationId}`);
        for (const l of r?.inventory_levels || []) levels[l.inventory_item_id] = l.available;
      }
      fs.writeFileSync(path.join(BACKUP_DIR, `levels-${NOW}.json`), JSON.stringify(levels, null, 2));
      console.log('Level backup written:', Object.keys(levels).length, 'variants');
    } catch (e) { console.error('Level backup failed:', e.message); }
  }
  for (const z of storeZeroPlan) {
    await setLevel(z.inventoryItemId, 0);
    // Keep already-live products as "sold out / coming soon"; never publish a draft here.
    if (z.status !== 'draft') { try { await ensureActive(z.productId, z.tags); } catch { /* skip */ } }
  }
  // Create missing items. A product with no price is never published.
  const createdItemIds = [];
  for (const np of (STOCK_ONLY ? [] : plan.newProducts).slice(0, LIMIT || undefined)) {
    if (!(Number(np.price) > 0)) { console.log('skipped (no price):', np.title); continue; }
    const made = await createProduct(np);
    if (made) {
      const itemId = made.variants?.[0]?.inventory_item_id;
      if (itemId) createdItemIds.push(itemId);
      console.log('created', made.id, made.title);
    }
  }

  // Verify only the items this run touched: their levels must add up to the PDF.
  let sum = 0;
  for (const a of plan.actions) {
    if (!a.inventoryItemId) continue;
    const lv = await api(`/inventory_levels.json?inventory_item_ids=${a.inventoryItemId}&location_ids=${locationId}`);
    for (const l of lv?.inventory_levels || []) sum += l.available || 0;
  }
  for (const itemId of createdItemIds) {
    const lv = await api(`/inventory_levels.json?inventory_item_ids=${itemId}&location_ids=${locationId}`);
    for (const l of lv?.inventory_levels || []) sum += l.available || 0;
  }
  const expected = plan.actions.reduce((a, x) => a + (x.qty > 0 ? x.qty : 0), 0)
    + (STOCK_ONLY ? 0 : plan.newProducts.reduce((a, x) => a + (Number(x.price) > 0 ? x.qty : 0), 0));
  console.log(`VERIFY touched items: ${sum} units (expected ${expected}; PDF ${receiptTotal}${STOCK_ONLY ? '; STOCK-ONLY' : ''})`);
  fs.writeFileSync(path.join(OUT_DIR, `verify-${NOW}.json`), JSON.stringify({ sum, expected, receiptTotal, created: createdItemIds.length, locationId }, null, 2));
  if (sum !== expected) { console.error('VERIFICATION FAILED — see verify file.'); process.exitCode = 3; }
}

console.log('\nDone. Plan file: tmp-inventory/plan-' + NOW + '.json');

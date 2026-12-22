// ============================================================================
// Motors & Properties Database API
// - Admin routes (fail-closed admin guard) for listing, importing Dubizzle HTML
//   (1. Motors / 2. Property), and deleting entries.
// - White-label public read-only route for partner sharing (never exposes
//   Dubizzle name, source URLs, or import controls).
// ============================================================================
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as cheerio from 'cheerio';
import multer from 'multer';
import { makeAdminGuard } from './adminGuard.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const COLLECTION = 'motors_property_items';
const LOCAL_FALLBACK_DIR = path.join(__dirname, 'data');
const LOCAL_FALLBACK_FILE = path.join(LOCAL_FALLBACK_DIR, 'motors-property-db.json');

let firestoreDb = null;

function cleanText(v, maxLen = 400) {
  return String(v == null ? '' : v)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

// Strip source-site branding so partner-facing views never leak the origin.
function stripSourceBranding(v, maxLen = 400) {
  return cleanText(v, maxLen)
    .replace(/\b(on|from|via|at|by)?\s*dubizzle(\.com|\s+uae|\s+dubai|\s+sharjah|\s+abu\s+dhabi|\s+ajman)?\b/gi, '')
    .replace(/\s*\|\s*$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function parsePriceAed(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.round(raw);
  const str = String(raw || '');
  const m = str.match(/AED\s*([\d,]+(?:\.\d+)?)/i) || str.match(/([\d]{1,3}(?:,\d{3})+|\d{4,})/);
  if (!m) return 0;
  const n = Number(m[1].replace(/,/g, ''));
  return Number.isFinite(n) ? Math.round(n) : 0;
}

function parseYear(raw) {
  const m = String(raw || '').match(/\b(19[89]\d|20[0-3]\d)\b/);
  return m ? Number(m[1]) : 0;
}

function parseKm(raw) {
  const m = String(raw || '').match(/([\d,]+)\s*km\b/i);
  if (!m) return 0;
  const n = Number(m[1].replace(/,/g, ''));
  return Number.isFinite(n) ? Math.round(n) : 0;
}

function parseSpecs(raw) {
  const m = String(raw || '').match(/\b(GCC|American|Japanese|European|Chinese|Korean|Canadian|Australian|Other)\s*Specs?\b/i);
  return m ? `${m[1]} Specs` : '';
}

function parseSteering(raw) {
  if (/\bleft\s*hand\b/i.test(raw)) return 'Left Hand';
  if (/\bright\s*hand\b/i.test(raw)) return 'Right Hand';
  return '';
}

function parseBeds(raw) {
  if (/\bstudio\b/i.test(raw)) return 'Studio';
  const m = String(raw || '').match(/\b(\d+)\s*(?:bed(?:room)?s?|br)\b/i);
  return m ? `${m[1]} Beds` : '';
}

function parseBaths(raw) {
  const m = String(raw || '').match(/\b(\d+)\s*(?:bath(?:room)?s?|ba)\b/i);
  return m ? `${m[1]} Baths` : '';
}

function parseAreaSqft(raw) {
  const m = String(raw || '').match(/([\d,]+(?:\.\d+)?)\s*(?:sq\.?\s*ft\.?|sqft|sqm|sq\.?\s*m)/i);
  return m ? `${m[1]} ${/sqm|sq\.?\s*m/i.test(m[0]) ? 'sqm' : 'sqft'}` : '';
}

function isUsableImageUrl(url) {
  const u = String(url || '').trim();
  if (!u) return false;
  if (/^data:/i.test(u)) return false;
  if (/\.svg(\?|$)/i.test(u)) return false;
  if (/avatar|logo|icon|badge|placeholder|sprite|favicon|static-assets|google|facebook|doubleclick/i.test(u)) return false;
  return /^https?:\/\//i.test(u);
}

function normalizeImageUrl(url) {
  let u = String(url || '').trim();
  if (u.startsWith('//')) u = 'https:' + u;
  return u;
}

function hashId(type, item) {
  const key = [
    type,
    (item.title || '').toLowerCase(),
    item.priceAed || 0,
    (item.location || '').toLowerCase(),
    item.year || '',
    item.kilometers || '',
    item.bedrooms || '',
    item.area || ''
  ].join('|');
  return 'mp_' + crypto.createHash('sha1').update(key).digest('hex').slice(0, 16);
}

function toPartnerView(item) {
  // Explicitly omit any source identifiers / URLs for partner safety.
  return {
    id: item.id,
    type: item.type,
    title: stripSourceBranding(item.title, 260),
    priceAed: Number(item.priceAed) || 0,
    location: stripSourceBranding(item.location, 200),
    images: Array.isArray(item.images) ? item.images.filter(isUsableImageUrl).slice(0, 8) : [],
    // Motors fields
    make: cleanText(item.make, 80),
    model: cleanText(item.model, 80),
    trim: cleanText(item.trim, 80),
    year: Number(item.year) || 0,
    kilometers: Number(item.kilometers) || 0,
    specs: cleanText(item.specs, 60),
    steering: cleanText(item.steering, 40),
    // Property fields
    bedrooms: cleanText(item.bedrooms, 40),
    bathrooms: cleanText(item.bathrooms, 40),
    area: cleanText(item.area, 60),
    propertyType: cleanText(item.propertyType, 60),
    purpose: cleanText(item.purpose, 40),
    sellerName: stripSourceBranding(item.sellerName, 120),
    notes: stripSourceBranding(item.notes, 400),
    createdAt: item.createdAt || ''
  };
}

// ----------------------------------------------------------------------------
// Storage helpers (Firestore primary, local JSON fallback if db missing)
// ----------------------------------------------------------------------------
function readLocalAll() {
  try {
    if (!fs.existsSync(LOCAL_FALLBACK_FILE)) return [];
    const parsed = JSON.parse(fs.readFileSync(LOCAL_FALLBACK_FILE, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalAll(rows) {
  try {
    fs.mkdirSync(LOCAL_FALLBACK_DIR, { recursive: true });
    fs.writeFileSync(LOCAL_FALLBACK_FILE, JSON.stringify(rows, null, 2), 'utf8');
  } catch (e) {
    console.warn('[MOTORS-PROP] local fallback write failed:', e.message);
  }
}

async function listAllItems() {
  if (firestoreDb) {
    try {
      const snap = await firestoreDb.collection(COLLECTION).get();
      const rows = [];
      snap.forEach((doc) => rows.push({ id: doc.id, ...doc.data() }));
      rows.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
      return rows;
    } catch (e) {
      console.warn('[MOTORS-PROP] Firestore read failed, using local fallback:', e.message);
    }
  }
  return readLocalAll().sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}

async function saveItemsBatch(items) {
  if (!items.length) return { imported: 0, skipped: 0 };
  const existing = await listAllItems();
  const existingIds = new Set(existing.map((x) => x.id));
  const fresh = [];
  let skipped = 0;

  for (const raw of items) {
    const id = raw.id || hashId(raw.type, raw);
    if (existingIds.has(id)) {
      skipped++;
      continue;
    }
    existingIds.add(id);
    fresh.push({ ...raw, id, createdAt: raw.createdAt || new Date().toISOString() });
  }

  if (firestoreDb && fresh.length) {
    try {
      const chunkSize = 400;
      for (let i = 0; i < fresh.length; i += chunkSize) {
        const batch = firestoreDb.batch();
        for (const item of fresh.slice(i, i + chunkSize)) {
          batch.set(firestoreDb.collection(COLLECTION).doc(item.id), item, { merge: true });
        }
        await batch.commit();
      }
      return { imported: fresh.length, skipped };
    } catch (e) {
      console.warn('[MOTORS-PROP] Firestore batch write failed, using local fallback:', e.message);
    }
  }

  if (fresh.length) {
    const merged = [...fresh, ...existing];
    writeLocalAll(merged);
  }
  return { imported: fresh.length, skipped };
}

async function deleteItemById(id) {
  if (firestoreDb) {
    try {
      await firestoreDb.collection(COLLECTION).doc(id).delete();
      return true;
    } catch (e) {
      console.warn('[MOTORS-PROP] Firestore delete failed, using local fallback:', e.message);
    }
  }
  const rows = readLocalAll().filter((x) => x.id !== id);
  writeLocalAll(rows);
  return true;
}

async function clearItemsByType(type) {
  const rows = await listAllItems();
  const targets = type ? rows.filter((x) => x.type === type) : rows;
  if (firestoreDb && targets.length) {
    try {
      const chunkSize = 400;
      for (let i = 0; i < targets.length; i += chunkSize) {
        const batch = firestoreDb.batch();
        for (const item of targets.slice(i, i + chunkSize)) {
          batch.delete(firestoreDb.collection(COLLECTION).doc(item.id));
        }
        await batch.commit();
      }
      return targets.length;
    } catch (e) {
      console.warn('[MOTORS-PROP] Firestore clear failed, using local fallback:', e.message);
    }
  }
  const keep = type ? rows.filter((x) => x.type !== type) : [];
  writeLocalAll(keep);
  return targets.length;
}

// ----------------------------------------------------------------------------
// HTML Parser (supports __NEXT_DATA__ JSON, DOM cards, and JSON-LD fallback)
// ----------------------------------------------------------------------------
function extractFromNextData(html, type) {
  const out = [];
  const m = html.match(/<script[^>]*id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
  if (!m) return out;
  let data;
  try {
    data = JSON.parse(m[1]);
  } catch {
    return out;
  }

  const visited = new Set();
  const candidates = [];

  function walk(node, depth = 0) {
    if (!node || typeof node !== 'object' || depth > 14 || visited.has(node)) return;
    visited.add(node);
    if (Array.isArray(node)) {
      for (const el of node) walk(el, depth + 1);
      return;
    }
    // Heuristic for a Dubizzle listing object inside Next.js props
    const hasPrice = typeof node.price === 'number' || (node.price && typeof node.price === 'object' && node.price.value != null);
    const hasName = typeof node.name === 'object' || typeof node.name === 'string' || typeof node.title === 'string';
    const hasPhotos = Array.isArray(node.photos) || Array.isArray(node.images) || typeof node.photo === 'string';
    if (hasPrice && hasName && (hasPhotos || node.absolute_url || node.uuid)) {
      candidates.push(node);
    }
    for (const k of Object.keys(node)) {
      if (k === 'facets' || k === 'aggregations') continue;
      walk(node[k], depth + 1);
    }
  }

  walk(data);

  for (const n of candidates) {
    const titleRaw =
      (typeof n.name === 'string' ? n.name : n.name?.en) ||
      (typeof n.title === 'string' ? n.title : n.title?.en) ||
      '';
    const title = stripSourceBranding(titleRaw, 260);
    if (!title) continue;

    const priceVal = typeof n.price === 'number' ? n.price : Number(n.price?.value ?? n.price?.amount ?? 0);
    const priceAed = Number.isFinite(priceVal) ? Math.round(priceVal) : parsePriceAed(n.price);
    if (!priceAed) continue;

    const locParts = [];
    if (n.location) {
      if (typeof n.location === 'string') locParts.push(n.location);
      else {
        if (n.location.name?.en || n.location.name) locParts.push(n.location.name?.en || n.location.name);
        if (n.location.area?.en || n.location.area) locParts.push(n.location.area?.en || n.location.area);
      }
    }
    if (!locParts.length && n.location_list && Array.isArray(n.location_list)) {
      const en = n.location_list.map((x) => x?.en || x?.name?.en || x).filter((x) => typeof x === 'string');
      if (en.length) locParts.push(en.slice(-2).join(', '));
    }
    const location = stripSourceBranding(locParts.join(', '), 200);

    const imgs = [];
    const photoArr = Array.isArray(n.photos) ? n.photos : Array.isArray(n.images) ? n.images : [];
    for (const p of photoArr) {
      const u = typeof p === 'string' ? p : (p?.main || p?.url || p?.src || p?.thumb || '');
      const nu = normalizeImageUrl(u);
      if (isUsableImageUrl(nu) && !imgs.includes(nu)) imgs.push(nu);
    }
    if (!imgs.length && typeof n.photo === 'string') {
      const nu = normalizeImageUrl(n.photo);
      if (isUsableImageUrl(nu)) imgs.push(nu);
    }

    const attrs = n.details || n.attributes || n;
    const item = {
      type,
      title,
      priceAed,
      location,
      images: imgs.slice(0, 8),
      sellerName: stripSourceBranding(n.agency?.name?.en || n.agency?.name || n.seller_name || '', 120),
      make: '',
      model: '',
      trim: '',
      year: 0,
      kilometers: 0,
      specs: '',
      steering: '',
      bedrooms: '',
      bathrooms: '',
      area: '',
      propertyType: '',
      purpose: ''
    };

    if (type === 'motors') {
      item.year = Number(attrs.year || n.year) || parseYear(title);
      item.kilometers = Number(attrs.kilometers || n.kilometers) || parseKm(JSON.stringify(attrs));
      item.specs = cleanText(attrs.regional_specs?.en || attrs.regional_specs || parseSpecs(title), 60);
      item.steering = cleanText(attrs.steering_side?.en || attrs.steering_side || '', 40);
      item.make = cleanText(n.make?.en || n.make || '', 80);
      item.model = cleanText(n.model?.en || n.model || '', 80);
      item.trim = cleanText(n.trim?.en || n.trim || '', 80);
    } else {
      const beds = attrs.bedrooms ?? n.bedrooms;
      const baths = attrs.bathrooms ?? n.bathrooms;
      const size = attrs.size ?? n.size ?? attrs.area;
      item.bedrooms = beds != null ? (String(beds).toLowerCase() === 'studio' || Number(beds) === 0 ? 'Studio' : `${beds} Beds`) : parseBeds(title);
      item.bathrooms = baths != null ? `${baths} Baths` : parseBaths(title);
      item.area = size ? `${size} sqft` : parseAreaSqft(title);
      item.propertyType = cleanText(attrs.property_type?.en || attrs.category?.en || '', 60);
      item.purpose = /rent/i.test(String(n.purpose || n.absolute_url || '')) ? 'For Rent' : 'For Sale';
    }

    item.id = hashId(type, item);
    out.push(item);
  }
  return out;
}

function extractFromDom($, type) {
  const out = [];
  const seen = new Set();

  // Dubizzle listing cards are usually wrapped in <a> pointing to individual ads
  // or elements with data-testid="listing-<id>".
  const cardSelector = [
    '[data-testid^="listing-"]',
    'article',
    'a[href*="/motors/used-cars/"]',
    'a[href*="/property-for-sale/"]',
    'a[href*="/property-for-rent/"]'
  ].join(', ');

  function elementText($node) {
    const htmlChunk = $node.html() || '';
    const spaced = htmlChunk
      .replace(/<\/?(?:div|p|span|li|br|h[1-6]|section|article|tr|td|th|a|strong|em|b|i|label)[^>]*>/gi, ' ')
      .replace(/<[^>]+>/g, ' ');
    return cleanText(cheerio.load(`<span>${spaced}</span>`).text(), 1400);
  }

  $(cardSelector).each((_, el) => {
    const $el = $(el);
    // Avoid double-matching nested elements inside an already processed listing card
    const href = $el.is('a') ? ($el.attr('href') || '') : ($el.find('a[href]').first().attr('href') || '');
    if (type === 'motors' && href && /\/motors\/used-cars\/[^/]+\/[^/]*\/?$/.test(href) && !/\/\d{4}\/\d{2}\//.test(href)) {
      // Likely a category/brand pill link rather than a listing ad
      const textLen = elementText($el).length;
      if (textLen < 40) return;
    }

    const rawText = elementText($el);
    if (rawText.length < 25) return;

    const priceAed = parsePriceAed(rawText);
    if (!priceAed || priceAed < 500) return;

    // Pick title from heading or data-testid or descriptive line
    let title = '';
    const titleEl = $el.find('[data-testid*="title"], h2, h3, [class*="title" i]').first();
    if (titleEl.length) title = stripSourceBranding(titleEl.text(), 260);
    if (!title || title.length < 6) {
      // Try finding the first img alt that looks descriptive
      const alt = $el.find('img[alt]').first().attr('alt') || '';
      if (alt.length > 10) title = stripSourceBranding(alt, 260);
    }
    if (!title || /^AED\s*[\d,]+$/i.test(title)) {
      title = stripSourceBranding(rawText.replace(/AED\s*[\d,]+/i, '').slice(0, 140), 260);
    }
    if (!title || title.length < 6) return;

    // Extract location
    let location = '';
    const locEl = $el.find('[data-testid*="location"], [class*="location" i]').first();
    if (locEl.length) location = stripSourceBranding(locEl.text(), 200);
    if (!location) {
      const lm = rawText.match(/([A-Za-z0-9\s()'-]+,\s*(?:Dubai|Sharjah|Abu Dhabi|Ajman|Ras Al Khaimah|Fujairah|Umm Al Quwain|Al Ain))/i);
      if (lm) location = stripSourceBranding(lm[1], 200);
    }

    // Collect images from src, data-src, srcset
    const images = [];
    $el.find('img').each((__, img) => {
      const $img = $(img);
      const candidates = [
        $img.attr('src'),
        $img.attr('data-src'),
        $img.attr('data-lazy-src'),
        ...(String($img.attr('srcset') || '').split(',').map((s) => s.trim().split(' ')[0]))
      ];
      for (const c of candidates) {
        const nu = normalizeImageUrl(c);
        if (isUsableImageUrl(nu) && !images.includes(nu)) {
          images.push(nu);
          break;
        }
      }
    });

    // Optional seller / agency name from dealer logo alt if present
    let sellerName = '';
    const agencyImg = $el.find('[data-testid*="agency"] img, img[alt*="motors" i], img[alt*="cars" i], img[alt*="real estate" i], img[alt*="properties" i]').first();
    if (agencyImg.length) sellerName = stripSourceBranding(agencyImg.attr('alt') || '', 120);

    const item = {
      type,
      title,
      priceAed,
      location,
      images: images.slice(0, 8),
      sellerName,
      make: '',
      model: '',
      trim: '',
      year: 0,
      kilometers: 0,
      specs: '',
      steering: '',
      bedrooms: '',
      bathrooms: '',
      area: '',
      propertyType: '',
      purpose: ''
    };

    if (type === 'motors') {
      item.year = parseYear(rawText);
      item.kilometers = parseKm(rawText);
      item.specs = parseSpecs(rawText);
      item.steering = parseSteering(rawText);
      // Try parsing "Toyota • Corolla • XLI" breadcrumb line inside card
      const dotLine = $el.text().match(/([A-Za-z]+)\s*[•·]\s*([A-Za-z0-9\s-]+?)(?:\s*[•·]\s*([A-Za-z0-9\s+-]+))?(?:\s|$)/);
      if (dotLine) {
        item.make = cleanText(dotLine[1], 60);
        item.model = cleanText(dotLine[2], 60);
        if (dotLine[3]) item.trim = cleanText(dotLine[3], 60);
      }
    } else {
      item.bedrooms = parseBeds(rawText);
      item.bathrooms = parseBaths(rawText);
      item.area = parseAreaSqft(rawText);
      item.purpose = /property-for-rent|\bfor rent\b|\byearly\b|\bmonthly\b/i.test(href + ' ' + rawText) ? 'For Rent' : 'For Sale';
      const pt = rawText.match(/\b(Apartment|Villa|Townhouse|Penthouse|Office|Shop|Warehouse|Land|Plot|Studio|Building|Duplex)\b/i);
      if (pt) item.propertyType = pt[1];
    }

    const id = hashId(type, item);
    if (seen.has(id)) return;
    seen.add(id);
    item.id = id;
    out.push(item);
  });

  return out;
}

export function parseDubizzleHtml(html, type) {
  const safeType = type === 'property' ? 'property' : 'motors';
  const raw = String(html || '');
  if (!raw.trim()) return [];

  // Prefer structured Next.js payload when available (richest data)
  let items = extractFromNextData(raw, safeType);

  // Merge or fallback to DOM extraction
  const $ = cheerio.load(raw);
  const domItems = extractFromDom($, safeType);
  if (!items.length) {
    items = domItems;
  } else if (domItems.length > items.length) {
    const existingIds = new Set(items.map((x) => x.id));
    for (const d of domItems) {
      if (!existingIds.has(d.id)) {
        existingIds.add(d.id);
        items.push(d);
      }
    }
  }

  return items;
}

function applyFilters(rows, q = {}) {
  let out = rows.slice();
  if (q.type === 'motors' || q.type === 'property') {
    out = out.filter((x) => x.type === q.type);
  }
  const search = cleanText(q.q || '', 120).toLowerCase();
  if (search) {
    out = out.filter((x) => {
      const hay = [
        x.title, x.location, x.make, x.model, x.trim, x.specs,
        x.bedrooms, x.propertyType, x.purpose, x.sellerName, x.year
      ].join(' ').toLowerCase();
      return hay.includes(search);
    });
  }
  const minPrice = Number(q.minPrice || 0);
  const maxPrice = Number(q.maxPrice || 0);
  if (minPrice > 0) out = out.filter((x) => (Number(x.priceAed) || 0) >= minPrice);
  if (maxPrice > 0) out = out.filter((x) => (Number(x.priceAed) || 0) <= maxPrice);

  switch (q.sort) {
    case 'price_asc':
      out.sort((a, b) => (a.priceAed || 0) - (b.priceAed || 0));
      break;
    case 'price_desc':
      out.sort((a, b) => (b.priceAed || 0) - (a.priceAed || 0));
      break;
    case 'year_desc':
      out.sort((a, b) => (b.year || 0) - (a.year || 0));
      break;
    default:
      out.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  }
  return out;
}

export function registerMotorsPropertyRoutes(app, db) {
  firestoreDb = db || null;
  const guard = makeAdminGuard({ adminToken: process.env.ADMIN_TOKEN, label: 'motors-property' });
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 25 * 1024 * 1024 }
  });

  // White-label partner catalog page (no Dubizzle branding, no admin controls)
  app.get('/motors-properties-catalog', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'motors-properties-catalog.html'));
  });

  // White-label public read-only JSON feed for partners
  app.get('/api/public/motors-property', async (req, res) => {
    try {
      const all = await listAllItems();
      const filtered = applyFilters(all, req.query || {}).map(toPartnerView);
      const motorsCount = all.filter((x) => x.type === 'motors').length;
      const propertyCount = all.filter((x) => x.type === 'property').length;
      res.json({ ok: true, items: filtered, counts: { total: all.length, motors: motorsCount, property: propertyCount } });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  // Admin API routes
  const api = '/api/motors-property';
  app.use(api, guard);

  app.get(api, async (req, res) => {
    try {
      const all = await listAllItems();
      const filtered = applyFilters(all, req.query || {}).map(toPartnerView);
      const motorsCount = all.filter((x) => x.type === 'motors').length;
      const propertyCount = all.filter((x) => x.type === 'property').length;
      res.json({ ok: true, items: filtered, counts: { total: all.length, motors: motorsCount, property: propertyCount } });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  app.post(api + '/import-html', upload.single('file'), async (req, res) => {
    try {
      const rawType = String(req.body?.type || '').toLowerCase().trim();
      if (rawType !== 'motors' && rawType !== 'property') {
        return res.status(400).json({ ok: false, error: 'Please select database type: 1. Motors or 2. Property.' });
      }
      if (!req.file || !req.file.buffer) {
        return res.status(400).json({ ok: false, error: 'Please upload a saved HTML file.' });
      }
      const html = req.file.buffer.toString('utf8');
      const parsed = parseDubizzleHtml(html, rawType);
      if (!parsed.length) {
        return res.status(422).json({
          ok: false,
          error: 'No listings were detected in this HTML file. Make sure you saved the filtered results page as HTML.'
        });
      }
      const result = await saveItemsBatch(parsed);
      const all = await listAllItems();
      res.json({
        ok: true,
        type: rawType,
        found: parsed.length,
        imported: result.imported,
        skipped: result.skipped,
        counts: {
          total: all.length,
          motors: all.filter((x) => x.type === 'motors').length,
          property: all.filter((x) => x.type === 'property').length
        }
      });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  app.delete(api + '/:id', async (req, res) => {
    try {
      await deleteItemById(req.params.id);
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  app.delete(api, async (req, res) => {
    try {
      const t = req.query?.type === 'motors' || req.query?.type === 'property' ? req.query.type : '';
      const deleted = await clearItemsByType(t);
      res.json({ ok: true, deleted });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  console.log('[MOTORS-PROP] Motors and Properties Database API registered');
}

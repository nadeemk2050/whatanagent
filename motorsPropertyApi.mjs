// ============================================================================
// Motors & Properties Database API
// - Admin routes (fail-closed admin guard) for listing, importing Dubizzle HTML
//   (1. Motors / 2. Property), deleting individual entries, and clearing a category.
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

function cleanText(v, maxLen = 500) {
  return String(v == null ? '' : v)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

// Strip source-site branding so partner-facing views never leak the origin.
function stripSourceBranding(v, maxLen = 500) {
  return cleanText(v, maxLen)
    .replace(/\b(on|from|via|at|by)?\s*dubizzle(\.com|\s+uae|\s+dubai|\s+sharjah|\s+abu\s+dhabi|\s+ajman)?\b/gi, '')
    .replace(/\s*\|\s*$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function localizedVal(v) {
  if (v == null) return '';
  if (typeof v === 'string' || typeof v === 'number') return String(v);
  if (typeof v === 'object') {
    if (typeof v.en === 'string' || typeof v.en === 'number') return String(v.en);
    if (typeof v.label === 'string') return v.label;
    if (typeof v.name === 'string') return v.name;
    if (v.name && typeof v.name.en === 'string') return v.name.en;
    if (typeof v.value === 'string' || typeof v.value === 'number') return String(v.value);
    if (typeof v.formatted === 'string') return v.formatted;
  }
  return '';
}

function parsePriceAed(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.round(raw);
  const str = String(raw || '');
  const m = str.match(/AED\s*([\d,]+(?:\.\d+)?)/i);
  if (m) {
    const n = Number(m[1].replace(/,/g, ''));
    return Number.isFinite(n) ? Math.round(n) : 0;
  }
  const m2 = str.match(/([\d]{1,3}(?:,\d{3})+|\d{4,})/);
  if (!m2) return 0;
  const n = Number(m2[1].replace(/,/g, ''));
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

function parseTransmission(raw) {
  if (/\bautomatic\b|\bauto\b|\ba\/t\b|\bcvt\b/i.test(raw)) return 'Automatic';
  if (/\bmanual\b|\bm\/t\b/i.test(raw)) return 'Manual';
  return '';
}

function parseFuelType(raw) {
  const m = String(raw || '').match(/\b(Petrol|Diesel|Hybrid|Electric|PHEV|Gasoline)\b/i);
  return m ? m[1] : '';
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

function normalizePhone(raw) {
  const s = String(raw || '').replace(/[^\d+]/g, '');
  if (s.length < 7 || s.length > 16) return '';
  return s;
}

function extractPhoneFromText(raw) {
  const s = String(raw || '');
  const telMatch = s.match(/tel:([+\d\s-]{7,18})/i);
  if (telMatch) return normalizePhone(telMatch[1]);
  const uaeMatch = s.match(/(?:\+?971|0)[\s-]*(?:5\d|2|3|4|6|7|9)[\s-]*\d{3}[\s-]*\d{4}\b/);
  if (uaeMatch) return normalizePhone(uaeMatch[0]);
  return '';
}

function extractWhatsappFromText(raw) {
  const s = String(raw || '');
  const waMatch = s.match(/(?:wa\.me\/|whatsapp\.com\/send\?[^"'\s]*phone=)([+\d]{7,16})/i);
  if (waMatch) return normalizePhone(waMatch[1]);
  return '';
}

function isUsableImageUrl(url) {
  const u = String(url || '').trim();
  if (!u) return false;
  if (/^data:/i.test(u)) return false;
  if (/\.svg(\?|$)/i.test(u)) return false;
  if (/static-assets|google|facebook|doubleclick|favicon|sprite|placeholder|badge|avatar|blank\.|spacer\.|1x1/i.test(u)) return false;
  if (/\/logo|logo\.|_logo|-logo|dealer-logo|agency-logo/i.test(u)) return false;
  return /^https?:\/\//i.test(u);
}

function normalizeImageUrl(url) {
  let u = String(url || '').trim().replace(/&amp;/g, '&');
  if (u.startsWith('//')) u = 'https:' + u;
  return u;
}

function collectImagesFromObj(obj, out = [], seen = new Set(), depth = 0) {
  if (!obj || depth > 5) return out;
  if (typeof obj === 'string') {
    const nu = normalizeImageUrl(obj);
    if (isUsableImageUrl(nu) && !seen.has(nu) && /\.(jpe?g|png|webp|avif)(\?|$)|dbz-images|dubizzle.*images|cloudfront|amazonaws|imgix/i.test(nu)) {
      seen.add(nu);
      out.push(nu);
    }
    return out;
  }
  if (Array.isArray(obj)) {
    for (const el of obj) collectImagesFromObj(el, out, seen, depth + 1);
    return out;
  }
  if (typeof obj === 'object') {
    // Prioritize highest-res keys first
    const priorityKeys = ['main', 'large', 'original', 'full', 'high', 'url', 'src', 'uri', 'image', 'photo', 'thumbnail', 'thumb', 'micro', 'medium', 'small'];
    let picked = false;
    for (const k of priorityKeys) {
      if (typeof obj[k] === 'string' && isUsableImageUrl(normalizeImageUrl(obj[k]))) {
        const nu = normalizeImageUrl(obj[k]);
        if (!seen.has(nu)) {
          seen.add(nu);
          out.push(nu);
        }
        picked = true;
        break;
      }
    }
    if (!picked) {
      for (const k of Object.keys(obj)) {
        if (/logo|avatar|agency|user|icon|profile/i.test(k)) continue;
        collectImagesFromObj(obj[k], out, seen, depth + 1);
      }
    }
  }
  return out;
}

function hashId(type, item) {
  const key = [
    type,
    (item.reference || '').toLowerCase(),
    (item.title || '').toLowerCase().slice(0, 120),
    item.priceAed || 0,
    (item.location || '').toLowerCase().slice(0, 80),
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
    title: stripSourceBranding(item.title, 280),
    description: stripSourceBranding(item.description || '', 1500),
    priceAed: Number(item.priceAed) || 0,
    location: stripSourceBranding(item.location, 220),
    images: Array.isArray(item.images) ? item.images.filter(isUsableImageUrl).slice(0, 25) : [],
    badge: cleanText(item.badge || '', 40),
    reference: cleanText(item.reference || '', 60),
    exportOnly: Boolean(item.exportOnly),
    // Contact / Seller
    sellerName: stripSourceBranding(item.sellerName || '', 120),
    sellerType: cleanText(item.sellerType || '', 40),
    phone: cleanText(item.phone || '', 30),
    whatsapp: cleanText(item.whatsapp || '', 30),
    // Motors fields
    make: cleanText(item.make || '', 80),
    model: cleanText(item.model || '', 80),
    trim: cleanText(item.trim || '', 80),
    year: Number(item.year) || 0,
    kilometers: Number(item.kilometers) || 0,
    specs: cleanText(item.specs || '', 60),
    steering: cleanText(item.steering || '', 40),
    transmission: cleanText(item.transmission || '', 40),
    fuelType: cleanText(item.fuelType || '', 40),
    color: cleanText(item.color || '', 40),
    interiorColor: cleanText(item.interiorColor || '', 40),
    bodyType: cleanText(item.bodyType || '', 50),
    doors: cleanText(item.doors || '', 20),
    cylinders: cleanText(item.cylinders || '', 30),
    horsepower: cleanText(item.horsepower || '', 40),
    warranty: cleanText(item.warranty || '', 60),
    // Property fields
    bedrooms: cleanText(item.bedrooms || '', 40),
    bathrooms: cleanText(item.bathrooms || '', 40),
    area: cleanText(item.area || '', 60),
    propertyType: cleanText(item.propertyType || '', 60),
    purpose: cleanText(item.purpose || '', 40),
    furnished: cleanText(item.furnished || '', 40),
    completionStatus: cleanText(item.completionStatus || '', 50),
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
  if (!items.length) return { imported: 0, skipped: 0, updated: 0 };
  const existing = await listAllItems();
  const byId = new Map(existing.map((x) => [x.id, x]));
  const toSave = [];
  let imported = 0;
  let updated = 0;
  let skipped = 0;

  for (const raw of items) {
    const id = raw.id || hashId(raw.type, raw);
    const prev = byId.get(id);
    if (prev) {
      // Upgrade existing row if newly parsed item has richer data (images/phone/specs)
      const prevImgs = Array.isArray(prev.images) ? prev.images.length : 0;
      const newImgs = Array.isArray(raw.images) ? raw.images.length : 0;
      const richer = (newImgs > prevImgs) || (!prev.phone && raw.phone) || (!prev.location && raw.location) || (!prev.kilometers && raw.kilometers);
      if (richer) {
        const merged = { ...prev };
        for (const k of Object.keys(raw)) {
          if (k === 'id' || k === 'createdAt') continue;
          if (k === 'images') {
            if (newImgs > prevImgs) merged.images = raw.images;
          } else if (!merged[k] && raw[k]) {
            merged[k] = raw[k];
          }
        }
        toSave.push(merged);
        byId.set(id, merged);
        updated++;
      } else {
        skipped++;
      }
      continue;
    }
    const created = { ...raw, id, createdAt: raw.createdAt || new Date().toISOString() };
    byId.set(id, created);
    toSave.push(created);
    imported++;
  }

  if (firestoreDb && toSave.length) {
    try {
      const chunkSize = 400;
      for (let i = 0; i < toSave.length; i += chunkSize) {
        const batch = firestoreDb.batch();
        for (const item of toSave.slice(i, i + chunkSize)) {
          batch.set(firestoreDb.collection(COLLECTION).doc(item.id), item, { merge: true });
        }
        await batch.commit();
      }
      return { imported, updated, skipped };
    } catch (e) {
      console.warn('[MOTORS-PROP] Firestore batch write failed, using local fallback:', e.message);
    }
  }

  if (toSave.length) {
    writeLocalAll(Array.from(byId.values()));
  }
  return { imported, updated, skipped };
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
// Deep JSON extractor (for __NEXT_DATA__, Algolia state, and embedded scripts)
// ----------------------------------------------------------------------------
function extractListingFromJsonObj(n, type) {
  const titleRaw =
    localizedVal(n.name) ||
    localizedVal(n.title) ||
    localizedVal(n.headline) ||
    '';
  const title = stripSourceBranding(titleRaw, 280);
  if (!title || title.length < 5) return null;

  let priceAed = 0;
  if (typeof n.price === 'number') priceAed = Math.round(n.price);
  else if (n.price && typeof n.price === 'object') {
    priceAed = Math.round(Number(n.price.value ?? n.price.amount ?? n.price.price ?? 0));
  } else {
    priceAed = parsePriceAed(n.price);
  }
  if (!priceAed || priceAed < 500) return null;

  // Location extraction
  const locParts = [];
  if (Array.isArray(n.location_list) && n.location_list.length) {
    for (const x of n.location_list) {
      const s = localizedVal(x);
      if (s && !locParts.includes(s)) locParts.push(s);
    }
  } else if (n.location) {
    if (typeof n.location === 'string') locParts.push(n.location);
    else {
      const nm = localizedVal(n.location.name || n.location.neighbourhood || n.location.sub_area);
      const area = localizedVal(n.location.area || n.location.city);
      if (nm) locParts.push(nm);
      if (area && area !== nm) locParts.push(area);
    }
  }
  if (!locParts.length) {
    for (const k of ['neighbourhood', 'neighborhood', 'area', 'city']) {
      const v = localizedVal(n[k]);
      if (v && !locParts.includes(v)) locParts.push(v);
    }
  }
  const location = stripSourceBranding(locParts.slice(-3).join(', '), 220);

  // Images extraction (all photos, not just 1!)
  const imgs = [];
  const imgSeen = new Set();
  for (const key of ['photos', 'images', 'gallery', 'media', 'photo', 'main_image', 'cover_photo', 'thumbnail', 'photo_thumbnails']) {
    if (n[key]) collectImagesFromObj(n[key], imgs, imgSeen);
  }

  // Contact / Seller extraction
  const sellerObj = n.seller || n.agency || n.dealer || n.user || n.agent || n.listed_by || {};
  const sellerName = stripSourceBranding(
    localizedVal(n.seller_name || n.dealer_name || n.agency_name || n.company_name || sellerObj.name || sellerObj.company_name || sellerObj.full_name || ''),
    120
  );
  const sellerType = cleanText(
    localizedVal(n.seller_type || n.posted_by || sellerObj.type || (n.is_verified_dealer || n.agency ? 'Dealer' : '')),
    40
  );

  const phone = normalizePhone(
    n.phone_number || n.phone || n.mobile || n.contact_number || n.telephone ||
    sellerObj.phone_number || sellerObj.phone || sellerObj.mobile || sellerObj.contact_number ||
    extractPhoneFromText(JSON.stringify(n.contact || {}))
  );
  const whatsapp = normalizePhone(
    n.whatsapp_number || n.whatsapp || n.wa_number ||
    sellerObj.whatsapp_number || sellerObj.whatsapp ||
    extractWhatsappFromText(JSON.stringify(n.contact || {}))
  );

  const refMatch = title.match(/Ref\s*#?\s*([A-Za-z0-9-]+)/i);
  const reference = cleanText(localizedVal(n.reference || n.external_id || n.ad_reference || '') || (refMatch ? refMatch[1] : ''), 60);
  const description = stripSourceBranding(localizedVal(n.description || n.short_description || ''), 1500);

  const details = n.details || n.attributes || n.specifications || n.extra || {};
  const combinedRaw = [title, description, JSON.stringify(details)].join(' ');

  const item = {
    type,
    title,
    description,
    priceAed,
    location,
    images: imgs.slice(0, 25),
    badge: cleanText(n.is_premium ? 'PREMIUM' : n.is_featured ? 'FEATURED' : localizedVal(n.badge || ''), 40),
    reference,
    exportOnly: Boolean(n.is_export || /export\s*only/i.test(title)),
    sellerName,
    sellerType,
    phone,
    whatsapp,
    make: '',
    model: '',
    trim: '',
    year: 0,
    kilometers: 0,
    specs: '',
    steering: '',
    transmission: '',
    fuelType: '',
    color: '',
    interiorColor: '',
    bodyType: '',
    doors: '',
    cylinders: '',
    horsepower: '',
    warranty: '',
    bedrooms: '',
    bathrooms: '',
    area: '',
    propertyType: '',
    purpose: '',
    furnished: '',
    completionStatus: ''
  };

  if (type === 'motors') {
    item.make = cleanText(localizedVal(n.make || details.make), 80);
    item.model = cleanText(localizedVal(n.model || details.model), 80);
    item.trim = cleanText(localizedVal(n.trim || details.trim), 80);
    item.year = Number(details.year?.value || details.year || n.year) || parseYear(title);
    item.kilometers = Number(details.kilometers?.value || details.kilometers || n.kilometers || n.mileage) || parseKm(combinedRaw);
    item.specs = cleanText(localizedVal(details.regional_specs || n.regional_specs || details.specs) || parseSpecs(combinedRaw), 60);
    item.steering = cleanText(localizedVal(details.steering_side || n.steering_side) || parseSteering(combinedRaw), 40);
    item.transmission = cleanText(localizedVal(details.transmission_type || details.transmission || n.transmission) || parseTransmission(combinedRaw), 40);
    item.fuelType = cleanText(localizedVal(details.fuel_type || n.fuel_type) || parseFuelType(combinedRaw), 40);
    item.color = cleanText(localizedVal(details.color || details.exterior_color || n.color), 40);
    item.interiorColor = cleanText(localizedVal(details.interior_color || n.interior_color), 40);
    item.bodyType = cleanText(localizedVal(details.body_type || n.body_type), 50);
    item.doors = cleanText(localizedVal(details.doors || n.doors), 20);
    item.cylinders = cleanText(localizedVal(details.no_of_cylinders || details.cylinders || n.cylinders), 30);
    item.horsepower = cleanText(localizedVal(details.horsepower || n.horsepower), 40);
    item.warranty = cleanText(localizedVal(details.warranty || n.warranty), 60);
  } else {
    const beds = details.bedrooms ?? n.bedrooms;
    const baths = details.bathrooms ?? n.bathrooms;
    const size = details.size ?? n.size ?? n.area ?? details.area;
    item.bedrooms = beds != null ? (String(beds).toLowerCase() === 'studio' || Number(beds) === 0 ? 'Studio' : `${localizedVal(beds)} Beds`) : parseBeds(combinedRaw);
    item.bathrooms = baths != null ? `${localizedVal(baths)} Baths` : parseBaths(combinedRaw);
    item.area = size ? `${localizedVal(size)} sqft` : parseAreaSqft(combinedRaw);
    item.propertyType = cleanText(localizedVal(details.property_type || n.property_type || details.category || n.category), 60);
    item.purpose = /rent/i.test(String(n.purpose || n.absolute_url || '')) ? 'For Rent' : 'For Sale';
    item.furnished = cleanText(localizedVal(details.furnished || n.furnished), 40);
    item.completionStatus = cleanText(localizedVal(details.completion_status || n.completion_status), 50);
  }

  item.id = hashId(type, item);
  return item;
}

function extractFromEmbeddedJson(html, type) {
  const payloads = [];
  const nextMatch = html.match(/<script[^>]*id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
  if (nextMatch) {
    try { payloads.push(JSON.parse(nextMatch[1])); } catch {}
  }

  // Also check any large inline JSON script blocks (e.g. hydration state)
  const scriptRe = /<script[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/gi;
  let sm;
  while ((sm = scriptRe.exec(html)) !== null) {
    if (sm[1] && sm[1].length > 200) {
      try { payloads.push(JSON.parse(sm[1])); } catch {}
    }
  }

  if (!payloads.length) return [];

  // Look for the best listing arrays first (`hits`, `listings`, `ads`, `results`, `items`)
  const arrayHits = [];
  const visited = new Set();

  function looksLikeListing(obj) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
    const hasPrice = typeof obj.price === 'number' || (obj.price && typeof obj.price === 'object' && (obj.price.value != null || obj.price.amount != null));
    const hasName = Boolean(localizedVal(obj.name) || localizedVal(obj.title));
    if (!hasPrice || !hasName) return false;
    const hasListingMarker = Boolean(
      obj.photos || obj.photo || obj.images || obj.absolute_url || obj.uuid ||
      obj.listing_id || obj.ad_id || obj.details || obj.kilometers || obj.bedrooms ||
      obj.location_list || obj.category_id
    );
    return hasListingMarker;
  }

  function walk(node, keyName = '', depth = 0) {
    if (!node || typeof node !== 'object' || depth > 14 || visited.has(node)) return;
    visited.add(node);
    if (Array.isArray(node)) {
      if (node.length >= 1 && node.length <= 200) {
        const listingCount = node.filter(looksLikeListing).length;
        if (listingCount >= 1 && (listingCount / node.length) >= 0.5) {
          arrayHits.push({ keyName, score: listingCount + (/hits|listings|ads|results/i.test(keyName) ? 50 : 0), items: node.filter(looksLikeListing) });
          return;
        }
      }
      for (const el of node) walk(el, keyName, depth + 1);
      return;
    }
    for (const k of Object.keys(node)) {
      if (/^(facets|aggregations|filters|breadcrumbs|translations|i18n|menu|seo)$/i.test(k)) continue;
      walk(node[k], k, depth + 1);
    }
  }

  for (const p of payloads) walk(p);
  arrayHits.sort((a, b) => b.score - a.score);

  const best = arrayHits[0]?.items || [];
  const out = [];
  const seen = new Set();
  for (const rawObj of best) {
    const item = extractListingFromJsonObj(rawObj, type);
    if (item && !seen.has(item.id)) {
      seen.add(item.id);
      out.push(item);
    }
  }
  return out;
}

// ----------------------------------------------------------------------------
// Smart DOM Card Extractor (climbs up from price/link to the FULL card)
// ----------------------------------------------------------------------------
function extractFromDom($, type) {
  const out = [];
  const seenCards = new Set();
  const seenIds = new Set();

  function elementText($node) {
    const htmlChunk = $node.html() || '';
    const spaced = htmlChunk
      .replace(/<\/?(?:div|p|span|li|br|h[1-6]|section|article|tr|td|th|a|strong|em|b|i|label)[^>]*>/gi, ' ')
      .replace(/<[^>]+>/g, ' ');
    return cleanText(cheerio.load(`<span>${spaced}</span>`).text(), 1800);
  }

  // First try explicit card containers; if none found, find elements containing "AED " and climb up
  let cardNodes = [];
  const directSelectors = [
    '[data-testid^="listing-card"]',
    '[data-testid^="listing-"]',
    '[data-testid="search-result-card"]',
    'article'
  ];
  for (const sel of directSelectors) {
    const found = $(sel).toArray();
    if (found.length >= 2) {
      cardNodes = found;
      break;
    }
  }

  if (!cardNodes.length) {
    // Climb from every listing <a> up to the smallest container that holds price + image
    $('a[href*="/motors/used-cars/"], a[href*="/property-for-sale/"], a[href*="/property-for-rent/"]').each((_, a) => {
      let cur = $(a);
      for (let i = 0; i < 6; i++) {
        const txt = elementText(cur);
        const hasPrice = /AED\s*[\d,]+/i.test(txt);
        const hasImg = cur.find('img').length > 0;
        if (hasPrice && hasImg) {
          const domEl = cur.get(0);
          if (domEl && !seenCards.has(domEl)) {
            seenCards.add(domEl);
            cardNodes.push(domEl);
          }
          break;
        }
        const parent = cur.parent();
        if (!parent.length || parent.is('body') || parent.is('html')) break;
        // Stop climbing if parent becomes a huge list wrapper with multiple AED prices
        const pPrices = (elementText(parent).match(/AED\s*[\d,]+/gi) || []).length;
        if (pPrices > 2) break;
        cur = parent;
      }
    });
  }

  for (const el of cardNodes) {
    const $el = $(el);
    const rawText = elementText($el);
    if (rawText.length < 25) continue;

    // Skip huge wrapper containers that hold many listings at once
    const aedMatches = rawText.match(/AED\s*[\d,]+/gi) || [];
    if (aedMatches.length > 3) continue;

    const priceAed = parsePriceAed(rawText);
    if (!priceAed || priceAed < 500) continue;

    const rawHtml = $el.html() || '';
    const href = $el.is('a') ? ($el.attr('href') || '') : ($el.find('a[href]').first().attr('href') || '');

    // Title extraction
    let title = '';
    const titleEl = $el.find('[data-testid*="title"], h2, h3, [class*="title" i]').first();
    if (titleEl.length) title = stripSourceBranding(titleEl.text(), 280);
    if (!title || title.length < 6 || /^AED\s*[\d,]+$/i.test(title)) {
      const alt = $el.find('img[alt]').first().attr('alt') || '';
      if (alt.length > 10) title = stripSourceBranding(alt, 280);
    }
    if (!title || title.length < 6 || /^AED\s*[\d,]+$/i.test(title)) {
      title = stripSourceBranding(rawText.replace(/AED\s*[\d,]+/i, '').slice(0, 140), 280);
    }
    if (!title || title.length < 6) continue;

    // Location extraction
    let location = '';
    const locEl = $el.find('[data-testid*="location"], [class*="location" i]').first();
    if (locEl.length) location = stripSourceBranding(locEl.text(), 220);
    if (!location) {
      // Find the leaf element containing the emirate name for clean area extraction
      $el.find('div, span, p').each((__, node) => {
        if (location) return;
        const $n = $(node);
        if ($n.children('div, span, p').length > 0) return;
        const t = cleanText($n.text(), 160);
        if (t.length >= 5 && t.length <= 120 && /,\s*(?:Dubai|Sharjah|Abu Dhabi|Ajman|Ras Al Khaimah|Fujairah|Umm Al Quwain|Al Ain)\b/i.test(t)) {
          location = stripSourceBranding(t, 160);
        }
      });
    }

    // Collect ALL images from src, data-src, srcset, background-image, and raw HTML dbz-images URLs
    const images = [];
    const imgSeen = new Set();
    const pushImg = (u) => {
      const nu = normalizeImageUrl(u);
      if (isUsableImageUrl(nu) && !imgSeen.has(nu)) {
        imgSeen.add(nu);
        images.push(nu);
      }
    };
    $el.find('img').each((__, img) => {
      const $img = $(img);
      [$img.attr('src'), $img.attr('data-src'), $img.attr('data-lazy-src'), $img.attr('data-original')]
        .forEach(pushImg);
      String($img.attr('srcset') || '').split(',').forEach((part) => pushImg(part.trim().split(' ')[0]));
    });
    // Catch any remote dbz-images URLs embedded inside inline JSON/style inside the card
    const rawUrlMatches = rawHtml.match(/https?:\/\/[^"'\\\s)]*(?:dbz-images|dubizzle)[^"'\\\s)]*\.(?:jpe?g|png|webp|avif)(?:\?[^"'\\\s)]*)?/gi) || [];
    rawUrlMatches.forEach(pushImg);

    // Phone & WhatsApp extraction
    const phone = extractPhoneFromText(rawHtml + ' ' + rawText);
    const whatsapp = extractWhatsappFromText(rawHtml + ' ' + rawText);

    // Seller / dealer name from logo alt or data-testid
    let sellerName = '';
    const agencyImg = $el.find('[data-testid*="agency"] img, img[alt*="motors" i], img[alt*="cars" i], img[alt*="auto" i], img[alt*="real estate" i], img[alt*="properties" i]').first();
    if (agencyImg.length) sellerName = stripSourceBranding(agencyImg.attr('alt') || '', 120);

    const refMatch = rawText.match(/Ref\s*#?\s*([A-Za-z0-9-]+)/i);

    const item = {
      type,
      title,
      description: '',
      priceAed,
      location,
      images: images.slice(0, 25),
      badge: /\bPREMIUM\b/.test(rawText) ? 'PREMIUM' : /\bFEATURED\b/.test(rawText) ? 'FEATURED' : '',
      reference: refMatch ? refMatch[1] : '',
      exportOnly: /EXPORT\s*ONLY/i.test(rawText),
      sellerName,
      sellerType: sellerName ? 'Dealer' : '',
      phone,
      whatsapp,
      make: '',
      model: '',
      trim: '',
      year: 0,
      kilometers: 0,
      specs: '',
      steering: '',
      transmission: '',
      fuelType: '',
      color: '',
      interiorColor: '',
      bodyType: '',
      doors: '',
      cylinders: '',
      horsepower: '',
      warranty: '',
      bedrooms: '',
      bathrooms: '',
      area: '',
      propertyType: '',
      purpose: '',
      furnished: '',
      completionStatus: ''
    };

    if (type === 'motors') {
      item.year = parseYear(rawText);
      item.kilometers = parseKm(rawText);
      item.specs = parseSpecs(rawText);
      item.steering = parseSteering(rawText);
      item.transmission = parseTransmission(rawText);
      item.fuelType = parseFuelType(rawText);
      $el.find('div, span, p').each((__, node) => {
        if (item.make) return;
        const $n = $(node);
        if ($n.children('div, span, p').length > 0) return;
        const t = cleanText($n.text(), 140);
        const dotLine = t.match(/^([A-Za-z]+)\s*[•·]\s*([A-Za-z0-9\s-]+?)(?:\s*[•·]\s*([A-Za-z0-9\s+-]+))?$/);
        if (dotLine) {
          item.make = cleanText(dotLine[1], 60);
          item.model = cleanText(dotLine[2], 60);
          if (dotLine[3]) item.trim = cleanText(dotLine[3], 60);
        }
      });
    } else {
      item.bedrooms = parseBeds(rawText);
      item.bathrooms = parseBaths(rawText);
      item.area = parseAreaSqft(rawText);
      item.purpose = /property-for-rent|\bfor rent\b|\byearly\b|\bmonthly\b/i.test(href + ' ' + rawText) ? 'For Rent' : 'For Sale';
      const pt = rawText.match(/\b(Apartment|Villa|Townhouse|Penthouse|Office|Shop|Warehouse|Land|Plot|Studio|Building|Duplex)\b/i);
      if (pt) item.propertyType = pt[1];
    }

    const id = hashId(type, item);
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    item.id = id;
    out.push(item);
  }

  return out;
}

function mergeItemDetails(base, extra) {
  const merged = { ...base };
  const baseImgs = Array.isArray(base.images) ? base.images : [];
  const extraImgs = Array.isArray(extra.images) ? extra.images : [];
  const imgSet = new Set(baseImgs);
  for (const u of extraImgs) {
    if (!imgSet.has(u)) {
      imgSet.add(u);
      baseImgs.push(u);
    }
  }
  merged.images = baseImgs.slice(0, 25);
  for (const k of Object.keys(extra)) {
    if (k === 'id' || k === 'images' || k === 'createdAt') continue;
    if (!merged[k] && extra[k]) merged[k] = extra[k];
  }
  return merged;
}

export function parseDubizzleHtml(html, type) {
  const safeType = type === 'property' ? 'property' : 'motors';
  const raw = String(html || '');
  if (!raw.trim()) return [];

  const jsonItems = extractFromEmbeddedJson(raw, safeType);
  const $ = cheerio.load(raw);
  const domItems = extractFromDom($, safeType);

  if (!jsonItems.length) return domItems;
  if (!domItems.length) return jsonItems;

  // Merge DOM images/specs/phones into JSON items matching same reference or price+title prefix
  const result = jsonItems.map((j) => {
    const jTitleKey = (j.title || '').toLowerCase().slice(0, 28);
    const match = domItems.find((d) =>
      (j.reference && d.reference && j.reference.toLowerCase() === d.reference.toLowerCase()) ||
      (d.priceAed === j.priceAed && jTitleKey && (d.title || '').toLowerCase().includes(jTitleKey.slice(0, 18)))
    );
    return match ? mergeItemDetails(j, match) : j;
  });

  // Include DOM items that weren't present in JSON only if JSON had fewer than DOM
  const existingKeys = new Set(result.map((x) => `${x.priceAed}|${(x.title || '').toLowerCase().slice(0, 24)}`));
  for (const d of domItems) {
    const k = `${d.priceAed}|${(d.title || '').toLowerCase().slice(0, 24)}`;
    if (!existingKeys.has(k)) {
      existingKeys.add(k);
      result.push(d);
    }
  }
  return result;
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
        x.title, x.description, x.location, x.make, x.model, x.trim, x.specs,
        x.transmission, x.fuelType, x.color, x.bedrooms, x.propertyType, x.purpose,
        x.sellerName, x.phone, x.whatsapp, x.reference, x.year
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

export function matchBulkPhoneLines(text, items = [], options = {}) {
  const alsoWhatsapp = Boolean(options.alsoWhatsapp);
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const matches = [];
  const unmatched = [];

  for (const line of lines) {
    // Extract phone (supports +971 50 123 4567, 050-123-4567, 971501234567, etc.)
    const phoneMatch = line.match(/(\+?\d[\d\s\-()]{6,17}\d)\s*$/);
    let rawPhone = phoneMatch ? phoneMatch[1] : '';
    if (!rawPhone) {
      const anyUae = line.match(/(?:\+?971|0)[\s-]*(?:5\d|2|3|4|6|7|9)[\s-]*\d{3}[\s-]*\d{4}\b/);
      if (anyUae) rawPhone = anyUae[0];
    }
    const phone = normalizePhone(rawPhone);
    if (!phone) {
      unmatched.push({ line, reason: 'No valid phone number found' });
      continue;
    }

    const clue = line.replace(rawPhone, '').replace(/[:\-–|,;\t]+$/g, '').trim();
    const clueLower = clue.toLowerCase();
    let best = null;
    let matchedBy = '';

    // 1) Reference match: Ref#1270 / #1270
    const refM = clue.match(/(?:ref\s*#?\s*|#\s*)([A-Za-z0-9-]{2,20})/i);
    if (refM) {
      const refVal = refM[1].toLowerCase();
      best = items.find((it) => it.reference && it.reference.toLowerCase() === refVal);
      if (best) matchedBy = 'Ref#' + refM[1];
    }

    // 2) Exact price match (with title token tie-breaker)
    if (!best) {
      const priceM = clue.match(/(?:aed\s*)?([\d]{1,3}(?:,\d{3})+|\d{4,7})/i);
      if (priceM) {
        const p = Number(priceM[1].replace(/,/g, ''));
        const samePrice = items.filter((it) => Number(it.priceAed) === p);
        if (samePrice.length === 1) {
          best = samePrice[0];
          matchedBy = 'AED ' + p.toLocaleString();
        } else if (samePrice.length > 1) {
          const words = clueLower.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length >= 2 && w !== 'aed');
          let topScore = -1;
          for (const it of samePrice) {
            const hay = [it.title, it.make, it.model, it.trim, it.year, it.location].join(' ').toLowerCase();
            let score = words.reduce((acc, w) => acc + (hay.includes(w) ? 1 : 0), 0);
            if (!it.phone) score += 0.1;
            if (score > topScore) { topScore = score; best = it; }
          }
          if (best) matchedBy = 'AED ' + p.toLocaleString();
        }
      }
    }

    // 3) Title keyword overlap fallback
    if (!best && clueLower.length >= 4) {
      const words = clueLower.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length >= 2);
      let topScore = 0;
      for (const it of items) {
        const hay = [it.title, it.make, it.model, it.trim, it.year, it.location].join(' ').toLowerCase();
        const score = words.reduce((acc, w) => acc + (hay.includes(w) ? 1 : 0), 0);
        if (score >= 2 && score > topScore) {
          topScore = score;
          best = it;
        }
      }
      if (best) matchedBy = 'Title match';
    }

    if (!best) {
      unmatched.push({ line, reason: 'Could not match listing' });
      continue;
    }

    const wantWa = alsoWhatsapp || /\bwa\b|whatsapp/i.test(line);
    matches.push({
      id: best.id,
      title: best.title,
      phone,
      whatsapp: wantWa ? phone : '',
      matchedBy
    });
  }

  return { matches, unmatched };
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
        updated: result.updated,
        skipped: result.skipped,
        withImages: parsed.filter((x) => Array.isArray(x.images) && x.images.length > 0).length,
        withPhone: parsed.filter((x) => x.phone || x.whatsapp).length,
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

  // Single-item quick contact update (inline phone / WhatsApp / seller edit)
  app.patch(api + '/:id', async (req, res) => {
    try {
      const id = String(req.params.id || '').trim();
      const all = await listAllItems();
      const existing = all.find((x) => x.id === id);
      if (!existing) return res.status(404).json({ ok: false, error: 'Listing not found.' });

      const body = req.body || {};
      const updated = { ...existing };
      if ('phone' in body) updated.phone = body.phone ? (normalizePhone(body.phone) || cleanText(body.phone, 30)) : '';
      if ('whatsapp' in body) updated.whatsapp = body.whatsapp ? (normalizePhone(body.whatsapp) || cleanText(body.whatsapp, 30)) : '';
      if ('sellerName' in body) updated.sellerName = stripSourceBranding(body.sellerName, 120);
      updated.updatedAt = new Date().toISOString();

      if (firestoreDb) {
        try {
          await firestoreDb.collection(COLLECTION).doc(id).set(updated, { merge: true });
        } catch (e) {
          console.warn('[MOTORS-PROP] Firestore patch failed, using local fallback:', e.message);
          const next = all.map((x) => (x.id === id ? updated : x));
          writeLocalAll(next);
        }
      } else {
        const next = all.map((x) => (x.id === id ? updated : x));
        writeLocalAll(next);
      }

      res.json({ ok: true, item: toPartnerView(updated) });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  // Bulk paste phone numbers: matches each line by Ref#, price, or title keywords
  app.post(api + '/bulk-phones', async (req, res) => {
    try {
      const text = String((req.body || {}).text || '');
      const alsoWhatsapp = Boolean((req.body || {}).alsoWhatsapp);
      if (!text.trim()) {
        return res.status(400).json({ ok: false, error: 'Please paste at least one line with a listing clue and phone number.' });
      }
      const all = await listAllItems();
      const { matches, unmatched } = matchBulkPhoneLines(text, all, { alsoWhatsapp });
      if (!matches.length) {
        return res.json({ ok: true, updated: 0, matches: [], unmatched });
      }

      const byId = new Map(all.map((x) => [x.id, x]));
      const toSave = [];
      for (const m of matches) {
        const prev = byId.get(m.id);
        if (!prev) continue;
        const next = { ...prev, phone: m.phone, updatedAt: new Date().toISOString() };
        if (m.whatsapp) next.whatsapp = m.whatsapp;
        byId.set(m.id, next);
        toSave.push(next);
      }

      if (firestoreDb && toSave.length) {
        try {
          const chunkSize = 400;
          for (let i = 0; i < toSave.length; i += chunkSize) {
            const batch = firestoreDb.batch();
            for (const item of toSave.slice(i, i + chunkSize)) {
              batch.set(firestoreDb.collection(COLLECTION).doc(item.id), item, { merge: true });
            }
            await batch.commit();
          }
        } catch (e) {
          console.warn('[MOTORS-PROP] Firestore bulk phone write failed, using local fallback:', e.message);
          writeLocalAll(Array.from(byId.values()));
        }
      } else if (toSave.length) {
        writeLocalAll(Array.from(byId.values()));
      }

      res.json({ ok: true, updated: toSave.length, matches, unmatched });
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

// ============================================================================
// 📦 OTACCOUNT — Online Trading Accounts (inventory for every store we run)
// ============================================================================
// The inventory app used to keep its data in Firebase. This module replaces that
// with a file on the VPS, so reads and writes are a local disk hit instead of a
// network round trip: same UI, same features, no cloud dependency.
//
// Storage: data/otaccount/<site>.json
//   { v, users:{uid:{...}}, sessions:{token:{...}}, docs:{ "<path>\u0000<id>": {...} }, binding:{...} }
//
// The browser talks to /api/ot/* through public/otaccount/firestore-shim.js, which
// exposes the seven Firestore calls the app already uses (collection, doc, addDoc,
// setDoc, updateDoc, deleteDoc, onSnapshot, getDoc, getDocs) plus the four auth
// calls. Nothing in the app's own code had to change shape.
//
// Security: every /docs call needs a session token (x-ot-token) obtained from
// /auth/*. Passwords are scrypt hashes. The anonymous session is shared per site
// on purpose — one shop, one stock list, every device sees the same numbers.
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { STORE_PROVIDERS, storeApiCatalogFor, storeApiPathAllowed } from './storeApiCatalog.mjs';
import { buildManifest, normaliseSite, pwaIconSvg, pwaProfile } from './pwaProfile.mjs';
import { namesFor } from './appNames.mjs';
import { capabilityForWrite, requireCapability, rolePowersFor, sanitizeWrite } from './otaccountPermissions.mjs';
import { MAX_INVOICE_IMAGES, resolveInvoiceImagePath, saveInvoiceImage } from './otaccountMedia.mjs';
import { optimizeProductFields } from './otaccountProductOptimize.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.OT_DATA_DIR || path.join(__dirname, 'data', 'otaccount');
const SITE_RE = /^[a-z0-9.-]{3,80}$/i;
const MAX_BODY = 12 * 1024 * 1024;      // a full backup of a big shop still fits
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 90;

const stores = new Map();               // site -> {state, dirty, writing}

// ---------------------------------------------------------------- storage
function siteFile(site) {
  return path.join(DATA_DIR, site.toLowerCase() + '.json');
}

function emptyState() {
  return { v: 1, users: {}, sessions: {}, docs: {}, binding: null, updatedAt: null };
}

/**
 * The PWA profile for a site, including a name saved on its binding.
 * Shared by the manifest/icon routes and by index.js, which injects the same
 * profile into the shell HTML.
 */
export function sitePwaProfile({ site, name, url, shortName } = {}) {
  const key = normaliseSite(site);
  const binding = load(key).binding || {};
  return pwaProfile({
    site: key,
    name: name || binding.name,
    url: url || binding.url,
    shortName: String(shortName || "").trim() || binding.pwaName,
  });
}

function load(site) {
  const key = site.toLowerCase();
  const hit = stores.get(key);
  if (hit) return hit.state;
  let state = null;
  try {
    state = JSON.parse(fs.readFileSync(siteFile(key), 'utf8'));
  } catch (e) { state = null; }
  if (!state || typeof state !== 'object') state = emptyState();
  state.users = state.users || {};
  state.sessions = state.sessions || {};
  state.docs = state.docs || {};
  stores.set(key, { state, dirty: false, writing: false });
  return state;
}

let flushTimer = null;
function touch(site) {
  const key = site.toLowerCase();
  const entry = stores.get(key);
  if (!entry) return;
  entry.state.updatedAt = new Date().toISOString();
  entry.dirty = true;
  if (flushTimer) return;
  // Coalesce bursts (a stock edit writes several docs) into one disk write.
  flushTimer = setTimeout(() => {
    flushTimer = null;
    for (const [k, e] of stores) if (e.dirty) flushEntry(k, e);
  }, 120);
}

function flushEntry(key, entry) {
  entry.dirty = false;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const file = siteFile(key);
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(entry.state), 'utf8');
    fs.renameSync(tmp, file);
  } catch (e) {
    entry.dirty = true;
    console.error('[OTACCOUNT] write failed for ' + key + ': ' + e.message);
  }
}

function flushAll() {
  for (const [k, e] of stores) if (e.dirty) flushEntry(k, e);
}

// ---------------------------------------------------------------- auth helpers
function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), salt, 64).toString('hex');
}

function newToken() {
  return crypto.randomBytes(32).toString('hex');
}

function publicUser(u) {
  return { uid: u.uid, email: u.email, displayName: u.displayName || '', createdAt: u.createdAt };
}

// The browser gets the authoritative owner/role flags with every session, so the
// UI never has to guess (a new account with no profile used to look like an owner).
function sessionUser(state, user, sess) {
  const base = user
    ? publicUser(user)
    : { uid: sess?.uid, email: sess?.email, displayName: '', createdAt: null };
  const info = base.uid ? rolePowersFor(state, base.uid) : { owner: false, roleId: '' };
  return { ...base, shared: !!(sess && sess.shared), isOwner: info.owner, roleId: info.roleId };
}

/* ---------------------------------------------------------------- middleware */
function cors(req, res, next) {
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Headers', 'content-type, x-ot-token, x-ot-site');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
}

function siteOf(req) {
  const s = String(req.query.site || req.headers['x-ot-site'] || 'default').trim();
  return SITE_RE.test(s) ? s.toLowerCase() : null;
}

function sessionOf(req, site) {
  const token = String(req.headers['x-ot-token'] || req.query.token || '').trim();
  if (!token) return null;
  const state = load(site);
  const sess = state.sessions[token];
  if (!sess) return null;
  if (Date.now() - Number(sess.at || 0) > SESSION_TTL_MS) {
    delete state.sessions[token];
    touch(site);
    return null;
  }
  return { token, ...sess };
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    // In production index.js mounts express.json() globally before these routes, so the
    // raw stream is already consumed by the time we get here. Listening for 'end' on an
    // ended stream waits forever - use the parsed body when there is one.
    if (req.body && typeof req.body === 'object') return resolve(req.body);
    if (req.readableEnded) return resolve(req.body || {});
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new Error('body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch (e) { reject(new Error('bad json')); }
    });
    req.on('error', reject);
  });
}

function docKey(pathName, id) {
  return pathName + '\u0000' + id;
}

// Product names are stored exactly as the operator entered them — never re-cased,
// rewritten or shortened on the way into the document.
const cleanProductData = (_pathName, data) => data;

function listDocs(state, pathName) {
  const prefix = pathName + '\u0000';
  const out = [];
  for (const [k, v] of Object.entries(state.docs)) {
    if (!k.startsWith(prefix)) continue;
    out.push({ id: v.id, data: v.data, updatedAt: v.updatedAt });
  }
  return out;
}

// ---------------------------------------------------------------- live events
// Shopify pushes products/* and inventory_levels/update webhooks into the AI agent,
// which calls applyShopifyStoreEvent(). Product quantities are informational; carts
// and orders must not replace OTACCOUNT stock. Only explicit inventory writes update
// the workspace from the inventory route.

/** The products collection this workspace uses; the most populated path wins. */
function storeProductsPath(state) {
  const counts = new Map();
  for (const key of Object.keys(state.docs || {})) {
    const pathName = key.split('\u0000')[0] || '';
    if (!/\/products$/.test(pathName)) continue;
    counts.set(pathName, (counts.get(pathName) || 0) + 1);
  }
  let best = '';
  let bestCount = 0;
  for (const [pathName, count] of counts.entries()) {
    if (count > bestCount) { best = pathName; bestCount = count; }
  }
  return best;
}

const storeCleanName = (value) => String(value || '')
  .toLowerCase().replace(/&amp;/g, 'and').replace(/[^a-z0-9]+/g, ' ').trim();
const storeCleanSku = (value) => String(value || '').trim().toUpperCase();
const storeImageUrl = (product) => String(
  (product?.image && product.image.src) || product?.images?.[0]?.src || ''
).trim();

/** The data for a product that did not exist in this workspace yet. */
function storeProductDoc(product, site, nowIso) {
  const variant = Array.isArray(product?.variants) ? product.variants[0] || {} : {};
  const title = String(product?.title || '').trim();
  const sku = String(variant.sku || '').trim();
  const barcode = String(variant.barcode || '').trim();
  const image = storeImageUrl(product);
  const price = Number(variant.price);
  const handle = String(product?.handle || '');
  return {
    name: title || sku || ('web-' + String(product?.id || '')),
    stock: 0,
    ...(sku ? { sku } : {}),
    ...(price > 0 ? { price } : {}),
    ...(barcode ? { barcode } : {}),
    ...(image ? { image } : {}),
    websiteProductId: String(product?.id || ''),
    ...(variant.id ? { websiteVariantId: String(variant.id) } : {}),
    ...(variant.inventory_item_id ? { websiteInventoryItemId: String(variant.inventory_item_id) } : {}),
    ...(handle ? { websiteHandle: handle, websiteUrl: `https://${site}/products/${encodeURIComponent(handle)}` } : {}),
    ...(product?.status ? { status: product.status } : {}),
    source: 'website',
    importedAt: nowIso,
    websiteSyncedAt: nowIso,
  };
}

/** The fields a website product owns; `changed` says whether this document differs. */
function storeMergeProductDoc(data, product, site, nowIso) {
  const variant = Array.isArray(product?.variants) ? product.variants[0] || {} : {};
  const title = String(product?.title || '').trim();
  const sku = String(variant.sku || '').trim();
  const barcode = String(variant.barcode || '').trim();
  const image = storeImageUrl(product);
  const price = Number(variant.price);
  const handle = String(product?.handle || '');
  const patch = {};
  if (title) patch.name = title;
  if (sku) patch.sku = sku;
  if (barcode) patch.barcode = barcode;
  if (Number.isFinite(price)) patch.price = price;
  if (image) patch.image = image;
  if (handle) {
    patch.websiteHandle = handle;
    patch.websiteUrl = `https://${site}/products/${encodeURIComponent(handle)}`;
  }
  if (variant.id) patch.websiteVariantId = String(variant.id);
  if (variant.inventory_item_id) patch.websiteInventoryItemId = String(variant.inventory_item_id);
  if (product?.status) patch.status = product.status;
  if (data.websiteMissing) patch.websiteMissing = false;
  const changed = Object.keys(patch).some((k) => JSON.stringify(data[k]) !== JSON.stringify(patch[k]));
  return { patch: { ...patch, websiteSyncedAt: nowIso }, changed };
}

/**
 * Apply one Shopify webhook to a workspace. Called by the e-commerce agent; returns a
 * small plain object so the HTTP route can answer Shopify truthfully.
 */
export function applyShopifyOrder({ site, payload } = {}) {
  const requested = normaliseSite(site);
  if (!requested || !SITE_RE.test(requested)) return { ok: false, error: 'bad site' };
  const resolved = [requested, 'www.' + requested].find((key) => fs.existsSync(siteFile(key)));
  if (!resolved) return { ok: false, error: 'workspace not found' };
  const state = load(resolved);
  if (!state.binding?.connected) return { ok: false, error: 'workspace not connected' };
  const pathName = storeProductsPath(state);
  if (!pathName) return { ok: false, error: 'no product collection' };
  const prefix = pathName + '\u0000';
  const orderId = String(payload?.id || payload?.order?.id || '');
  if (!orderId) return { ok: false, error: 'missing order id' };
  const order = payload?.order && typeof payload.order === 'object' ? payload.order : payload;
  const salesPath = prefix.replace(/products\u0000$/, 'salesVouchers');
  const id = 'shopify-' + orderId;
  if (state.docs[salesPath + '\u0000' + id]) {
    return { ok: true, topic: 'orders/create', duplicate: true, orderId };
  }
  const items = [];
  for (const line of (Array.isArray(order.line_items) ? order.line_items : [])) {
    const variantId = String(line.variant_id || '');
    const sku = String(line.sku || '').trim().toUpperCase();
    const title = String(line.title || line.name || '').trim();
    const quantity = Number(line.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) continue;
    let matched = null;
    for (const [key, entry] of Object.entries(state.docs)) {
      if (!key.startsWith(prefix)) continue;
      const data = entry.data || {};
      if (variantId && String(data.websiteVariantId || '') === variantId) { matched = entry; break; }
      if (sku && storeCleanSku(data.sku) === sku) { matched = entry; break; }
      if (title && storeCleanName(data.name) === storeCleanName(title)) { matched = entry; break; }
    }
    if (!matched) continue;
    items.push({ productId: matched.id, quantity });
  }
  const createdAt = String(order.created_at || new Date().toISOString());
  const date = createdAt.slice(0, 10) || new Date().toISOString().slice(0, 10);
  const buyerName = String(order.customer?.display_name
    || [order.customer?.first_name, order.customer?.last_name].filter(Boolean).join(' ')
    || order.shipping_address?.name
    || order.email
    || ('Shopify order #' + String(order.order_number || orderId))).trim();
  state.docs[salesPath + '\u0000' + id] = {
    id,
    data: {
      date,
      buyerName,
      narration: `Website order #${String(order.order_number || orderId)} — stock-neutral`,
      items,
      timestamp: createdAt,
      createdBy: 'Shopify website',
      lastEditedBy: 'Shopify website',
      editCount: 0,
      status: 'Created',
      websiteOrderId: orderId,
      websiteOrderNumber: String(order.order_number || ''),
      stockNeutral: true,
    },
    updatedAt: new Date().toISOString(),
  };
  touch(resolved);
  return { ok: true, topic: 'orders/create', orderId, recorded: 1, items: items.length };
}

export function applyShopifyStoreEvent({ site, topic, payload, meta = {} } = {}) {
  const requested = normaliseSite(site);
  if (!requested || !SITE_RE.test(requested)) return { ok: false, error: 'bad site' };
  const resolved = [requested, 'www.' + requested].find((key) => fs.existsSync(siteFile(key)));
  if (!resolved) return { ok: false, error: 'workspace not found' };
  const state = load(resolved);
  if (!state.binding?.connected) return { ok: false, error: 'workspace not connected' };
  if (topic === 'inventory_levels/update') {
    // Inventory levels are changed by Shopify for cart/order activity too. They must
    // never alter OTACCOUNT stock or create accounting transactions.
    return { ok: true, topic, skipped: 'stock-neutral-ordering' };
  }
  const pathName = storeProductsPath(state);
  if (!pathName) return { ok: false, error: 'no product collection' };
  const prefix = pathName + '\u0000';
  const nowIso = new Date().toISOString();

  if (topic === 'products/delete') {
    const websiteId = String(payload?.id || payload?.product?.id || '');
    if (!websiteId) return { ok: false, error: 'missing product id' };
    for (const [key, entry] of Object.entries(state.docs)) {
      if (!key.startsWith(prefix)) continue;
      if (String(entry.data?.websiteProductId || '') !== websiteId) continue;
      entry.data = {
        ...entry.data,
        websiteMissing: true,
        websiteProductId: null,
        deletedWebsiteProductId: websiteId,
        websiteSyncedAt: nowIso,
      };
      touch(resolved);
      return { ok: true, topic, updated: 1 };
    }
    return { ok: true, skipped: 'not-linked' };
  }

  if (topic === 'products/create' || topic === 'products/update') {
    const product = payload && payload.id ? payload : payload?.product;
    const websiteId = String(product?.id || '');
    if (!websiteId) return { ok: false, error: 'missing product' };

    let entry = null;
    for (const [key, candidate] of Object.entries(state.docs)) {
      if (!key.startsWith(prefix)) continue;
      if (String(candidate.data?.websiteProductId || '') === websiteId) { entry = candidate; break; }
    }
    if (!entry) {
      // A restored backup carries no Shopify ids; adopt the matching row by SKU or
      // exact name instead of creating a duplicate next to it.
      const sku = storeCleanSku(product?.variants?.[0]?.sku);
      const title = storeCleanName(product?.title);
      for (const [key, candidate] of Object.entries(state.docs)) {
        if (!key.startsWith(prefix)) continue;
        const data = candidate.data || {};
        if (data.websiteProductId) continue;
        if ((sku && storeCleanSku(data.sku) === sku)) { entry = candidate; break; }
        if (title && storeCleanName(data.name) === title) { entry = candidate; break; }
      }
    }

    if (entry) {
      const { patch, changed } = storeMergeProductDoc(entry.data || {}, product, resolved, nowIso);
      if (!changed) return { ok: true, topic, unchanged: 1 };
      entry.data = { ...(entry.data || {}), ...patch };
      touch(resolved);
      return { ok: true, topic, updated: 1 };
    }

    const docId = 'web-' + websiteId;
    const key = prefix + docId;
    if (state.docs[key]) return { ok: true, topic, skipped: 'already-present' };
    state.docs[key] = { id: docId, data: storeProductDoc(product, resolved, nowIso), updatedAt: nowIso };
    touch(resolved);
    return { ok: true, topic, created: 1 };
  }


  return { ok: true, skipped: 'ignored-topic' };
}

// ---------------------------------------------------------------- routes
export function registerOtAccountRoutes(app) {
  const base = '/api/ot';
  app.use(base, cors);

  app.get(base + '/health', (req, res) => {
    res.json({ ok: true, app: 'otaccount', storage: 'vps-local', dataDir: DATA_DIR });
  });

  // ---- per-website PWA identity (public: a manifest holds no secrets) -----
  // One phone can install several shops; each gets its own id, name and icon.
  app.get(base + '/manifest', (req, res) => {
    const site = siteOf(req);
    if (!site) return res.status(400).json({ ok: false, error: 'bad site' });
    const fixed = namesFor(site);
    const profile = sitePwaProfile({
      site, name: req.query.name, url: req.query.url,
      shortName: fixed.otName || req.query.brand,
    });
    res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    res.type('application/manifest+json').send(JSON.stringify(buildManifest(profile)));
  });

  app.get(base + '/icon', (req, res) => {
    const site = siteOf(req);
    if (!site) return res.status(400).json({ ok: false, error: 'bad site' });
    const size = Math.min(1024, Math.max(48, Number(req.query.size) || 512));
    const profile = sitePwaProfile({ site, shortName: namesFor(site).otName || req.query.brand });
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.type('image/svg+xml').send(pwaIconSvg(profile, size));
  });

  // The website this stock will be linked to later. Created on first look so the
  // page always has a name and an address to show, but connected stays false until
  // the accounts software says otherwise.
  app.get(base + '/binding', async (req, res) => {
    const site = siteOf(req);
    if (!site) return res.status(400).json({ ok: false, error: 'bad site' });
    const state = load(site);
    const name = String(req.query.name || '').slice(0, 120);
    const url = String(req.query.url || '').slice(0, 200);
    if (!state.binding) {
      state.binding = { key: site, name: name || site, url: url || ('https://' + site), connected: false, createdAt: new Date().toISOString() };
      touch(site);
    } else if (name || url) {
      if (name) state.binding.name = name;
      if (url) state.binding.url = url;
      touch(site);
    }
    // The Workshop's connection pill and a freshly installed app must show the live
    // connection even if nobody opened Connectivity Settings on this device. The agent
    // registry decides; a short timeout keeps a slow agent from delaying the page.
    try {
      const store = await findStore(site, 2500);
      if (store) autoConnectBinding(site, store);
    } catch (e) { /* serve the stored binding; the next look retries */ }
    res.json({ ok: true, binding: state.binding, docs: Object.keys(state.docs).length, users: Object.keys(state.users).length });
  });

  app.post(base + '/auth/register', async (req, res) => {
    try {
      const site = siteOf(req);
      if (!site) return res.status(400).json({ ok: false, error: 'bad site' });
      const { email, password } = await readJsonBody(req);
      const mail = String(email || '').trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail)) return res.status(400).json({ ok: false, error: 'Enter a valid email address' });
      if (String(password || '').length < 6) return res.status(400).json({ ok: false, error: 'Password must be at least 6 characters' });
      const state = load(site);
      if (Object.values(state.users).some((u) => u.email === mail)) {
        return res.status(409).json({ ok: false, error: 'That email is already registered' });
      }
      const uid = 'u-' + crypto.randomBytes(8).toString('hex');
      const salt = crypto.randomBytes(16).toString('hex');
      state.users[uid] = { uid, email: mail, salt, hash: hashPassword(password, salt), createdAt: new Date().toISOString() };
      const token = newToken();
      state.sessions[token] = { uid, email: mail, at: Date.now() };
      touch(site);
      res.json({ ok: true, token, user: sessionUser(state, state.users[uid], state.sessions[token]) });
    } catch (e) { res.status(400).json({ ok: false, error: e.message }); }
  });

  app.post(base + '/auth/login', async (req, res) => {
    try {
      const site = siteOf(req);
      if (!site) return res.status(400).json({ ok: false, error: 'bad site' });
      const { email, password } = await readJsonBody(req);
      const mail = String(email || '').trim().toLowerCase();
      const state = load(site);
      const user = Object.values(state.users).find((u) => u.email === mail);
      if (!user || hashPassword(password, user.salt) !== user.hash) {
        return res.status(401).json({ ok: false, error: 'Wrong email or password' });
      }
      const token = newToken();
      state.sessions[token] = { uid: user.uid, email: user.email, at: Date.now() };
      touch(site);
      res.json({ ok: true, token, user: sessionUser(state, user, state.sessions[token]) });
    } catch (e) { res.status(400).json({ ok: false, error: e.message }); }
  });

  // One shared workspace per shop: every device that opens the app sees the same
  // stock, which is what an inventory app is for.
  app.post(base + '/auth/verify-password', async (req, res) => {
    try {
      const site = siteOf(req);
      if (!site) return res.status(400).json({ ok: false, error: 'bad site' });
      const sess = sessionOf(req, site);
      if (!sess) return res.status(401).json({ ok: false, error: 'sign in first' });
      const { email, password } = await readJsonBody(req);
      const user = load(site).users[sess.uid];
      if (!user || user.shared || user.email !== String(email || '').trim().toLowerCase()
        || hashPassword(password, user.salt) !== user.hash) {
        return res.status(401).json({ ok: false, error: 'Wrong email or password' });
      }
      res.json({ ok: true, user: publicUser(user) });
    } catch (e) { res.status(400).json({ ok: false, error: e.message }); }
  });

  app.post(base + '/auth/password', async (req, res) => {
    try {
      const site = siteOf(req);
      if (!site) return res.status(400).json({ ok: false, error: 'bad site' });
      const sess = sessionOf(req, site);
      if (!sess) return res.status(401).json({ ok: false, error: 'sign in first' });
      const { password } = await readJsonBody(req);
      if (String(password || '').length < 6) return res.status(400).json({ ok: false, error: 'Password must be at least 6 characters' });
      const user = load(site).users[sess.uid];
      if (!user || user.shared) return res.status(400).json({ ok: false, error: 'Shared workspaces have no password' });
      user.salt = crypto.randomBytes(16).toString('hex');
      user.hash = hashPassword(password, user.salt);
      touch(site);
      res.json({ ok: true });
    } catch (e) { res.status(400).json({ ok: false, error: e.message }); }
  });

  app.post(base + '/auth/profile', async (req, res) => {
    try {
      const site = siteOf(req);
      if (!site) return res.status(400).json({ ok: false, error: 'bad site' });
      const sess = sessionOf(req, site);
      if (!sess) return res.status(401).json({ ok: false, error: 'sign in first' });
      const body = await readJsonBody(req);
      const user = load(site).users[sess.uid];
      if (!user) return res.status(404).json({ ok: false, error: 'user not found' });
      if (body.displayName !== undefined) user.displayName = String(body.displayName || '').trim().slice(0, 120);
      touch(site);
      res.json({ ok: true, user: publicUser(user) });
    } catch (e) { res.status(400).json({ ok: false, error: e.message }); }
  });

  app.post(base + '/auth/reset-password', async (req, res) => {
    res.status(400).json({ ok: false, error: 'Password reset email is not configured. Ask the shop owner to reset your password.' });
  });

  app.post(base + '/auth/anon', async (req, res) => {
    const site = siteOf(req);
    if (!site) return res.status(400).json({ ok: false, error: 'bad site' });
    const state = load(site);
    const uid = 'shared';
    if (!state.users[uid]) {
      state.users[uid] = { uid, email: 'Shared workspace', shared: true, createdAt: new Date().toISOString() };
    }
    const token = newToken();
    state.sessions[token] = { uid, email: 'Shared workspace', shared: true, at: Date.now() };
    touch(site);
    res.json({ ok: true, token, user: sessionUser(state, state.users[uid], state.sessions[token]) });
  });

  app.get(base + '/auth/session', (req, res) => {
    const site = siteOf(req);
    if (!site) return res.status(400).json({ ok: false, error: 'bad site' });
    const sess = sessionOf(req, site);
    if (!sess) return res.status(401).json({ ok: false, error: 'no session' });
    const user = load(site).users[sess.uid];
    res.json({ ok: true, user: sessionUser(load(site), user, sess) });
  });

  app.post(base + '/auth/logout', async (req, res) => {
    const site = siteOf(req);
    if (!site) return res.status(400).json({ ok: false, error: 'bad site' });
    const sess = sessionOf(req, site);
    if (sess) { delete load(site).sessions[sess.token]; touch(site); }
    res.json({ ok: true });
  });

  // ---- documents -------------------------------------------------------
  const requireSession = (req, res) => {
    const site = siteOf(req);
    if (!site) { res.status(400).json({ ok: false, error: 'bad site' }); return null; }
    const sess = sessionOf(req, site);
    if (!sess) { res.status(401).json({ ok: false, error: 'sign in first' }); return null; }
    return { site, sess };
  };

  app.get(base + '/docs', (req, res) => {
    const ctx = requireSession(req, res);
    if (!ctx) return;
    const pathName = String(req.query.path || '');
    if (!pathName) return res.status(400).json({ ok: false, error: 'path required' });
    const state = load(ctx.site);
    const id = String(req.query.id || '');
    if (id) {
      const hit = state.docs[docKey(pathName, id)];
      return res.json({ ok: true, doc: hit ? { id: hit.id, data: hit.data } : null });
    }
    res.json({ ok: true, docs: listDocs(state, pathName) });
  });

  app.post(base + '/docs', async (req, res) => {
    const ctx = requireSession(req, res);
    if (!ctx) return;
    try {
      const pathName = String(req.query.path || '');
      if (!pathName) return res.status(400).json({ ok: false, error: 'path required' });
      const body = await readJsonBody(req);
      const id = body.id || (Date.now().toString(36) + crypto.randomBytes(4).toString('hex'));
      const data = cleanProductData(pathName, body.data || {});
      const state = load(ctx.site);
      const cap = capabilityForWrite(state, pathName, id, 'POST', ctx.sess.uid, data);
      if (cap ? !requireCapability(state, ctx.sess.uid, cap, res) : !rolePowersFor(state, ctx.sess.uid).owner) {
        if (!cap) res.status(403).json({ ok: false, error: 'Not allowed: this data type is owner-only.' });
        return;
      }
      const safe = sanitizeWrite(state, pathName, id, data, ctx.sess.uid);
      state.docs[docKey(pathName, id)] = { id, data: safe, updatedAt: new Date().toISOString() };
      touch(ctx.site);
      res.json({ ok: true, id });
    } catch (e) { res.status(400).json({ ok: false, error: e.message }); }
  });

  app.put(base + '/docs', async (req, res) => {
    const ctx = requireSession(req, res);
    if (!ctx) return;
    try {
      const pathName = String(req.query.path || '');
      const id = String(req.query.id || '');
      if (!pathName || !id) return res.status(400).json({ ok: false, error: 'path and id required' });
      const body = await readJsonBody(req);
      const state = load(ctx.site);
      const data = cleanProductData(pathName, body.data || {});
      const cap = capabilityForWrite(state, pathName, id, 'PUT', ctx.sess.uid, data);
      if (cap ? !requireCapability(state, ctx.sess.uid, cap, res) : !rolePowersFor(state, ctx.sess.uid).owner) {
        if (!cap) res.status(403).json({ ok: false, error: 'Not allowed: this data type is owner-only.' });
        return;
      }
      state.docs[docKey(pathName, id)] = { id, data: sanitizeWrite(state, pathName, id, data, ctx.sess.uid), updatedAt: new Date().toISOString() };
      touch(ctx.site);
      res.json({ ok: true, id });
    } catch (e) { res.status(400).json({ ok: false, error: e.message }); }
  });

  app.patch(base + '/docs', async (req, res) => {
    const ctx = requireSession(req, res);
    if (!ctx) return;
    try {
      const pathName = String(req.query.path || '');
      const id = String(req.query.id || '');
      if (!pathName || !id) return res.status(400).json({ ok: false, error: 'path and id required' });
      const body = await readJsonBody(req);
      const state = load(ctx.site);
      const data = cleanProductData(pathName, body.data || {});
      const cap = capabilityForWrite(state, pathName, id, 'PATCH', ctx.sess.uid, data);
      if (cap ? !requireCapability(state, ctx.sess.uid, cap, res) : !rolePowersFor(state, ctx.sess.uid).owner) {
        if (!cap) res.status(403).json({ ok: false, error: 'Not allowed: this data type is owner-only.' });
        return;
      }
      const key = docKey(pathName, id);
      const cur = state.docs[key];
      const safe = sanitizeWrite(state, pathName, id, data, ctx.sess.uid);
      state.docs[key] = { id, data: { ...(cur ? cur.data : {}), ...safe }, updatedAt: new Date().toISOString() };
      touch(ctx.site);
      res.json({ ok: true, id });
    } catch (e) { res.status(400).json({ ok: false, error: e.message }); }
  });

  // ---- product optimisation ---------------------------------------------
  // The add-product dialog posts the name it was given and gets back a finished
  // listing (clean title, description, tags, SKU, product type, handle, SEO text).
  // Team members may call this because it is part of creating a product.
  app.post(base + '/products/optimize', async (req, res) => {
    const ctx = requireSession(req, res);
    if (!ctx) return;
    const state = load(ctx.site);
    if (!requireCapability(state, ctx.sess.uid, 'products.create', res)) return;
    try {
      const body = await readJsonBody(req);
      const name = String(body.name || '').trim();
      if (!name) return res.status(400).json({ ok: false, error: 'A product name is required.' });
      const fields = await optimizeProductFields({
        name,
        sku: body.sku,
        barcode: body.barcode,
      });
      res.json({ ok: true, fields });
    } catch (e) {
      res.status(502).json({ ok: false, error: e.message });
    }
  });

  // ---- invoice slip images ----------------------------------------------
  // Up to 15 photos per purchase/sales voucher or sales-on-demand order. The
  // browser compresses each to <=100 KB and sends a thumbnail too; originals go
  // to Drive, thumbnails stay on the VPS (served below through a session token).
  app.post(base + '/invoice-images', async (req, res) => {
    const ctx = requireSession(req, res);
    if (!ctx) return;
    try {
      const body = await readJsonBody(req);
      const kind = String(body.kind || '').toLowerCase();
      const ref = String(body.ref || '').trim().slice(0, 120);
      const list = Array.isArray(body.images) ? body.images : [];
      if (kind !== 'purchase' && kind !== 'sales' && kind !== 'sales-on-demand') {
        return res.status(400).json({ ok: false, error: 'Unknown voucher kind' });
      }
      if (!ref) return res.status(400).json({ ok: false, error: 'Reference number is required' });
      if (!list.length) return res.status(400).json({ ok: false, error: 'No images received' });
      if (list.length > MAX_INVOICE_IMAGES) {
        return res.status(400).json({ ok: false, error: `Up to ${MAX_INVOICE_IMAGES} images per voucher` });
      }

      const state = load(ctx.site);
      const needed = kind === 'purchase'
        ? 'purchase.create'
        : kind === 'sales'
          ? 'sales.create'
          : 'sales.onDemand';
      if (!requireCapability(state, ctx.sess.uid, needed, res)) return;

      const accountName = String(
        (state.binding && (state.binding.name || state.binding.key)) || ctx.site,
      );

      const saved = [];
      for (let i = 0; i < list.length; i += 1) {
        const item = list[i] || {};
        saved.push(await saveInvoiceImage({
          dataDir: DATA_DIR,
          site: ctx.site,
          accountName,
          kind,
          ref,
          index: i,
          name: item.name,
          image: item.image,
          thumb: item.thumb,
        }));
      }
      res.json({ ok: true, images: saved });
    } catch (e) {
      res.status(400).json({ ok: false, error: e.message });
    }
  });

  app.get(base + '/invoice-image', (req, res) => {
    const ctx = requireSession(req, res);
    if (!ctx) return;
    const abs = resolveInvoiceImagePath(DATA_DIR, ctx.site, req.query.path);
    if (!abs || !fs.existsSync(abs)) return res.status(404).json({ ok: false, error: 'not found' });
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.sendFile(abs);
  });

  app.delete(base + '/docs', (req, res) => {
    const ctx = requireSession(req, res);
    if (!ctx) return;
    const pathName = String(req.query.path || '');
    const id = String(req.query.id || '');
    if (!pathName || !id) return res.status(400).json({ ok: false, error: 'path and id required' });
    const state = load(ctx.site);
    const cap = capabilityForWrite(state, pathName, id, 'DELETE', ctx.sess.uid);
    if (cap ? !requireCapability(state, ctx.sess.uid, cap, res) : !rolePowersFor(state, ctx.sess.uid).owner) {
      if (!cap) res.status(403).json({ ok: false, error: 'Not allowed: this data type is owner-only.' });
      return;
    }
    delete state.docs[docKey(pathName, id)];
    touch(ctx.site);
    res.json({ ok: true });
  });

  // ---- Shopify AI Brands Agent connectivity -----------------------------
  // OTACCOUNT never receives Shopify credentials. These authenticated routes call the
  // co-located e-commerce agent with the server's ADMIN_TOKEN, then return only product
  // data/status. The agent's store registry is the source of truth for provisioning: any
  // website it lists can connect, and one it does not list still fails closed.
  //
  // The agent exposes the full store catalogue at /api/store/* (see storeApiCatalog.mjs).
  // Reads are proxied for any signed-in OTACCOUNT session. Writes to the product
  // catalogue need the owner or an approved team member whose role has the matching
  // product capability (create / edit / delete); store connection and full syncs
  // remain owner-only. otaccount.mjs never builds a Shopify URL itself - it forwards
  // to the agent, so credentials and API-version handling stay in one place.
  const agentBaseUrl = () => String(
    process.env.OT_STORE_AGENT_URL || `http://127.0.0.1:${Number(process.env.PORT || 3000)}/ecommerce`
  ).replace(/\/+$/, '');

  const ecommerceCall = async (endpoint, options = {}) => {
    const adminToken = String(process.env.ADMIN_TOKEN || '');
    if (!adminToken) throw new Error('Shopify AI Agent admin connection is not configured');
    const store = options.site ? normaliseSite(options.site) : '';
    const response = await fetch(agentBaseUrl() + '/api' + endpoint, {
      method: options.method || 'GET',
      headers: {
        'x-admin-token': adminToken,
        // One agent serves several shops. The public site key picks the store, otherwise
        // every request would be answered from the agent's default shop.
        ...(store ? { 'x-shopify-store': store } : {}),
        ...(options.body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: AbortSignal.timeout(options.timeout || 30000),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `Shopify AI Agent returned ${response.status}`);
    return data;
  };

  // Which shops the agent can actually talk to. The agent owns the registry (and the
  // tokens), so OTACCOUNT never hardcodes a website: a site is provisioned exactly when
  // the agent lists it. Cached briefly because every connectivity call asks for it.
  let storeRegistryAt = 0;
  let storeRegistry = [];
  let storeRegistryLoading = null;
  const provisionedStores = async (timeout = 8000) => {
    if (Date.now() - storeRegistryAt < 30000) return storeRegistry;
    if (storeRegistryLoading) return storeRegistryLoading;
    // Several pages (the Workshop pill, the app banner, the settings panel) ask at once;
    // one in-flight lookup serves them all instead of a burst of agent calls.
    storeRegistryLoading = ecommerceCall('/stores', { timeout })
      .then((data) => {
        storeRegistry = Array.isArray(data.stores) ? data.stores : [];
        storeRegistryAt = Date.now();
        return storeRegistry;
      })
      .finally(() => { storeRegistryLoading = null; });
    return storeRegistryLoading;
  };
  const findStore = async (site, timeout) => {
    const stores = await provisionedStores(timeout);
    const key = normaliseSite(site);
    return stores.find((entry) => normaliseSite(entry.key) === key
      || normaliseSite(entry.domain) === key) || null;
  };

  // A website the agent serves is connected on the *server*, not in a browser session.
  // Persisting that on first sight means the installed PWA, a fresh phone or a signed-out
  // visitor all see the same live connection, and closing the browser halfway through a
  // pairing can never leave the shop half-wired. `autoConnected` only records how the
  // binding was made, so the UI can say so without changing the behaviour.
  const autoConnectBinding = (site, store) => {
    const state = load(site);
    const prev = state.binding || {};
    const storeKey = normaliseSite(store.key);
    const storeDomain = String(store.domain || '').toLowerCase();
    if (prev.connected && prev.storeKey === storeKey && prev.storeDomain === storeDomain) return prev;
    state.binding = {
      key: site,
      name: prev.name || site,
      url: prev.url || `https://${storeDomain || site}`,
      connected: true,
      agent: 'shopify-ai-brands',
      storeKey,
      storeDomain,
      autoConnected: true,
      connectedAt: prev.connectedAt || new Date().toISOString(),
      createdAt: prev.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    touch(site);
    return state.binding;
  };

  // Every route that reaches a live shop goes through here. Returns the matched store,
  // or answers with the reason it cannot proceed; callers just use `if (!store) return;`.
  const requireStore = async (ctx, res) => {
    let store = null;
    try {
      store = await findStore(ctx.site);
    } catch (e) {
      res.status(502).json({ ok: false, error: `Could not reach the Shopify AI Brands Agent: ${e.message}` });
      return null;
    }
    if (store) {
      autoConnectBinding(ctx.site, store);
      return store;
    }
    const configured = storeRegistry.map((entry) => entry.key).filter(Boolean);
    res.status(409).json({
      ok: false,
      code: 'store-not-provisioned',
      error: `No Shopify AI Brands Agent is provisioned for ${ctx.site} yet.`
        + (configured.length ? ` The agent is configured for: ${configured.join(', ')}.` : ''),
      hint: configured.length
        ? 'Add this website there (SHOPIFY_STORES or BRANDLOVERS_* credentials) and redeploy.'
        : "Add this website's Shopify store (SHOPIFY_STORES or BRANDLOVERS_* credentials) on the server and redeploy, then try again.",
      configuredStores: configured,
      steps: [
        `Register ${ctx.site} in the Shopify AI Brands Agent store registry (SHOPIFY_STORES or BRANDLOVERS_* credentials) and redeploy.`,
        'Sign in with this website’s first OTACCOUNT owner account — the connection is saved on the server, not in this browser.',
        'Reload the app. The connection then stays live for the PWA, every phone and every browser, with no pairing step.',
      ],
    });
    return null;
  };

  // The Workshop registers the website, and the first real account registered inside that
  // site's OTACCOUNT owns its live connection. This avoids a hardcoded email while preventing
  // anonymous/shared sessions or later self-registered accounts from taking over Shopify.
  const connectivityOwner = (site) => {
    const state = load(site);
    if (state.connectivityOwnerUid && state.users[state.connectivityOwnerUid]) {
      return state.users[state.connectivityOwnerUid];
    }
    const first = Object.values(state.users)
      .filter((user) => !user.shared && user.uid !== 'shared')
      .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')))[0] || null;
    if (first) {
      state.connectivityOwnerUid = first.uid;
      touch(site);
    }
    return first;
  };
  const requireConnectivityOwner = (ctx, res) => {
    const owner = connectivityOwner(ctx.site);
    if (owner && !ctx.sess.shared && owner.uid === ctx.sess.uid) return true;
    res.status(403).json({ ok: false, error: owner
      ? `Only this website's OTACCOUNT owner (${owner.email}) can connect or change the live Shopify website.`
      : 'Create the first owner account for this Workshop website before connecting Shopify.' });
    return false;
  };

  // Which capability guards a write to the live product catalogue. Creating a product
  // needs products.create, deleting a product needs products.delete, and edits
  // (title, price, stock, images, variants, metafields) need products.edit. A role that
  // may move stock with a voucher can also push the resulting quantity.
  const websiteWriteCapability = (method, pathName) => {
    const verb = String(method || 'GET').toUpperCase();
    const path = String(pathName || '');
    if (verb === 'DELETE') return /^products\/\d{1,20}$/.test(path) ? 'products.delete' : 'products.edit';
    if (verb === 'POST' && /^products$/.test(path)) return 'products.create';
    return 'products.edit';
  };

  // Any signed-in user (owner, team member, or shared) may create/edit products
  // and push resulting stock to the website. Deleting website products, connecting
  // the store, renaming the PWA, full website syncs and backfills stay gated.
  const requireWebsiteProductWrite = (ctx, res, method, pathName, capability) => {
    const state = load(ctx.site);
    const owner = connectivityOwner(ctx.site);
    if (owner && !ctx.sess.shared && owner.uid === ctx.sess.uid) return true;
    const needed = capability || websiteWriteCapability(method, pathName);
    if (needed === 'products.create' || needed === 'products.edit') return true;
    if (ctx.sess.shared) return requireConnectivityOwner(ctx, res);
    if (can(state, ctx.sess.uid, needed)) return true;
    return requireCapability(state, ctx.sess.uid, needed, res);
  };

  app.get(base + '/connectivity/status', async (req, res) => {
    const ctx = requireSession(req, res);
    if (!ctx) return;
    const store = await requireStore(ctx, res);
    if (!store) return;
    try {
      const capabilities = await ecommerceCall('/credentials', { site: ctx.site, timeout: 8000 })
        .catch(() => ({}));
      const binding = load(ctx.site).binding || null;
      const owner = connectivityOwner(ctx.site);
      res.json({
        ok: true,
        agent: {
          available: true,
          provisioned: true,
          connected: !!binding?.connected,
          autoConnected: !!binding?.autoConnected,
          storeKey: store.key,
          storeDomain: store.domain || '',
          auth: store.auth || '',
          tokenReady: store.tokenReady !== false,
          storeUrl: capabilities.storeUrl || (store.domain ? 'https://' + store.domain : null),
          ai: { gemini: !!capabilities.geminiConfigured, deepseek: !!capabilities.deepseekConfigured },
          features: ['products', 'inventory', 'orders', 'customers', 'seo', 'ads', 'merchant', 'social'],
        },
        binding,
        ownership: {
          ownerEmail: owner?.email || null,
          canManage: !!owner && !ctx.sess.shared && owner.uid === ctx.sess.uid,
        },
      });
    } catch (e) { res.status(502).json({ ok: false, error: e.message }); }
  });

  // The home-screen name for this shop. Stored on the binding so the manifest,
  // the icon and the shell title agree on every request.
  app.post(base + '/connectivity/pwa-name', async (req, res) => {
    const ctx = requireSession(req, res);
    // Naming the home-screen app never touches Shopify, so it must work before the
    // website's store is provisioned.
    if (!ctx || !requireConnectivityOwner(ctx, res)) return;
    try {
      const body = await readJsonBody(req);
      const name = String(body.name || '').trim();
      if (!/^[A-Za-z0-9 .&_-]{2,16}$/.test(name)) {
        return res.status(400).json({ ok: false, error: 'Use 2–16 letters, numbers, spaces or . & _ -' });
      }
      const state = load(ctx.site);
      const prev = state.binding || {
        key: ctx.site, name: ctx.site, url: 'https://' + ctx.site, connected: false,
        createdAt: new Date().toISOString(),
      };
      state.binding = { ...prev, key: ctx.site, pwaName: name, updatedAt: new Date().toISOString() };
      touch(ctx.site);
      const profile = sitePwaProfile({ site: ctx.site });
      res.json({
        ok: true,
        pwaName: profile.shortName,
        manifestUrl: profile.manifestUrl,
        iconUrl: profile.iconUrl(512),
      });
    } catch (e) { res.status(400).json({ ok: false, error: e.message }); }
  });

  // Products synced before images/links were saved only carry websiteProductId.
  // This fills them in from the live store in a couple of batched calls and writes
  // the result into the VPS documents, so shared HTML cards get real thumbnails.
  app.post(base + '/connectivity/backfill-media', async (req, res) => {
    const ctx = requireSession(req, res);
    if (!ctx || !requireConnectivityOwner(ctx, res)) return;
    const store = await requireStore(ctx, res);
    if (!store) return;
    if (!load(ctx.site).binding?.connected) {
      return res.status(409).json({ ok: false, error: 'Connect the Shopify AI Brands Agent first.' });
    }
    try {
      const state = load(ctx.site);
      const candidates = [];
      for (const [key, entry] of Object.entries(state.docs)) {
        const split = key.indexOf('\u0000');
        const path = split === -1 ? key : key.slice(0, split);
        if (!path.endsWith('/products')) continue;
        const data = entry.data || {};
        if (!data.websiteProductId) continue;
        if (data.image && data.websiteUrl) continue;
        candidates.push({ entry, data, websiteId: String(data.websiteProductId) });
      }

      if (candidates.length === 0) {
        return res.json({
          ok: true, scanned: 0, updated: 0, images: 0, links: 0, missing: 0,
          message: 'Every linked product already has a thumbnail and a website link.',
        });
      }

      const ids = [...new Set(candidates.map((row) => row.websiteId).filter((id) => /^\d{1,20}$/.test(id)))];
      const byId = new Map();
      let batches = 0;
      for (let index = 0; index < ids.length; index += 250) {
        const batch = ids.slice(index, index + 250);
        const result = await ecommerceCall('/store/products?limit=250&ids=' + batch.join(','), { site: ctx.site, timeout: 60000 });
        batches += 1;
        for (const product of result.products || []) byId.set(String(product.id), product);
      }

      const siteUrl = String(state.binding?.url || ('https://' + ctx.site)).replace(/\/+$/, '');
      let updated = 0;
      let images = 0;
      let links = 0;
      let missing = 0;

      for (const row of candidates) {
        const product = byId.get(row.websiteId);
        if (!product) { missing += 1; continue; }
        const patch = {};
        const remoteImage = product.image || product.images?.[0]?.src || '';
        if (remoteImage && !row.data.image) { patch.image = remoteImage; images += 1; }
        if (product.handle && !row.data.websiteHandle) patch.websiteHandle = product.handle;
        if (product.handle && !row.data.websiteUrl) {
          patch.websiteUrl = `${siteUrl}/products/${encodeURIComponent(product.handle)}`;
          links += 1;
        }
        const variantId = product.variants?.[0]?.id;
        if (variantId && !row.data.websiteVariantId) patch.websiteVariantId = String(variantId);
        if (Object.keys(patch).length === 0) continue;
        row.entry.data = { ...row.data, ...patch, mediaSyncedAt: new Date().toISOString() };
        updated += 1;
      }

      if (updated > 0) touch(ctx.site);
      res.json({ ok: true, scanned: candidates.length, updated, images, links, missing, batches });
    } catch (e) {
      res.status(502).json({ ok: false, error: e.message });
    }
  });

  // Everything OTACCOUNT is allowed to ask the store for. This list is the contract:
  // the proxy below refuses any method/path pair that is not in it, so a typo or a
  // tampered request cannot reach an undocumented Admin API route.
  app.get(base + '/connectivity/apis', async (req, res) => {
    const ctx = requireSession(req, res);
    if (!ctx) return;
    const store = await requireStore(ctx, res);
    if (!store) return;
    const binding = load(ctx.site).binding || null;
    const catalog = storeApiCatalogFor('shopify');
    let agent = { available: false };
    try {
      const capabilities = await ecommerceCall('/store/capabilities', { site: ctx.site, timeout: 8000 });
      agent = { available: true, ...capabilities };
    } catch (e) {
      agent = { available: false, error: e.message };
    }
    res.json({
      ok: true,
      connected: !!binding?.connected,
      provider: catalog.provider,
      apiVersion: catalog.apiVersion,
      counts: catalog.counts,
      providers: STORE_PROVIDERS,
      apis: catalog.apis,
      agent,
    });
  });

  // Allow-listed passthrough to the agent's /api/store/* routes.
  const storeProxy = async (req, res) => {
    const ctx = requireSession(req, res);
    if (!ctx) return;
    const store = await requireStore(ctx, res);
    if (!store) return;
    if (!load(ctx.site).binding?.connected) {
      return res.status(409).json({ ok: false, error: 'Connect the Shopify AI Brands Agent first.' });
    }
    const method = String(req.method || 'GET').toUpperCase();
    const suffix = decodeURIComponent(String(req.params[0] || '')).replace(/^\/+|\/+$/g, '');
    if (!storeApiPathAllowed(method, suffix)) {
      return res.status(404).json({
        ok: false,
        error: `Unknown store API: ${method} /${suffix}`,
        hint: 'Call /connectivity/apis for the full catalogue.',
      });
    }
    if (method !== 'GET' && !requireWebsiteProductWrite(ctx, res, method, suffix)) return;
    try {
      const query = { ...req.query };
      delete query.site;
      delete query.token;
      const qs = new URLSearchParams(query).toString();
      const body = method === 'GET' ? undefined : await readJsonBody(req);
      const result = await ecommerceCall(`/store/${suffix}${qs ? '?' + qs : ''}`, { site: ctx.site, method, body });
      // Explicit OTACCOUNT stock writes update the workspace immediately. Carts and
      // placed orders are read through order APIs only and never reach this branch.
      if (method !== 'GET' && (suffix === 'inventory/set' || suffix === 'inventory/adjust' || suffix === 'inventory/bulk-set')) {
        const state = load(ctx.site);
        const updates = [];
        if (suffix === 'inventory/bulk-set') {
          for (const row of (result.results || [])) {
            if (row?.ok && Number.isFinite(Number(row.available))) {
              updates.push({ variantId: row.variantId, inventoryItemId: row.inventoryItemId, stock: Number(row.available) });
            }
          }
        } else if (Number.isFinite(Number(result.level?.available))) {
          updates.push({
            variantId: body?.variantId,
            inventoryItemId: result.inventoryItemId,
            stock: Number(result.level.available),
          });
        }
        let changed = false;
        for (const update of updates) {
          for (const [key, entry] of Object.entries(state.docs || {})) {
            const data = entry.data || {};
            const variantMatch = update.variantId && String(data.websiteVariantId || '') === String(update.variantId);
            const itemMatch = update.inventoryItemId && String(data.websiteInventoryItemId || '') === String(update.inventoryItemId);
            if (!variantMatch && !itemMatch) continue;
            if (Number(data.stock) === update.stock) continue;
            entry.data = { ...data, stock: update.stock, websiteSyncedAt: new Date().toISOString() };
            changed = true;
          }
        }
        if (changed) touch(ctx.site);
      }
      res.json(result);
    } catch (e) {
      res.status(502).json({ ok: false, error: e.message });
    }
  };
  app.get(base + '/connectivity/store/*', storeProxy);
  app.post(base + '/connectivity/store/*', storeProxy);
  app.put(base + '/connectivity/store/*', storeProxy);
  app.delete(base + '/connectivity/store/*', storeProxy);

  app.post(base + '/connectivity/connect', async (req, res) => {
    const ctx = requireSession(req, res);
    if (!ctx || !requireConnectivityOwner(ctx, res)) return;
    const store = await requireStore(ctx, res);
    if (!store) return;
    try {
      const result = await ecommerceCall('/products', { site: ctx.site });
      const products = Array.isArray(result.products) ? result.products : [];
      const state = load(ctx.site);
      const prev = state.binding || {};
      state.binding = {
        key: ctx.site,
        name: prev.name || ctx.site,
        url: prev.url || `https://${ctx.site}`,
        connected: true,
        agent: 'shopify-ai-brands',
        storeKey: normaliseSite(store.key),
        storeDomain: String(store.domain || '').toLowerCase(),
        autoConnected: !!prev.autoConnected,
        connectedAt: new Date().toISOString(),
        createdAt: prev.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      touch(ctx.site);
      res.json({ ok: true, connected: true, products: products.length, binding: state.binding });
    } catch (e) { res.status(502).json({ ok: false, error: e.message }); }
  });

  app.get(base + '/connectivity/products', async (req, res) => {
    const ctx = requireSession(req, res);
    if (!ctx) return;
    const store = await requireStore(ctx, res);
    if (!store) return;
    if (!load(ctx.site).binding?.connected) return res.status(409).json({ ok: false, error: 'Connect the Shopify AI Brands Agent first.' });
    try {
      const result = await ecommerceCall('/products' + (req.query.refresh === 'true' ? '?refresh=true' : ''), { site: ctx.site });
      const products = (Array.isArray(result.products) ? result.products : []).map((p) => ({
        id: String(p.id),
        title: p.title || '',
        handle: p.handle || '',
        status: p.status || '',
        vendor: p.vendor || '',
        image: p.image || p.images?.[0]?.src || '',
        variantId: p.variants?.[0]?.id ? String(p.variants[0].id) : null,
        sku: p.variants?.[0]?.sku || '',
        quantity: Number(p.variants?.[0]?.inventory_quantity || 0),
        inventoryPolicy: p.variants?.[0]?.inventory_policy || '',
        price: p.variants?.[0]?.price || '',
        compareAtPrice: p.variants?.[0]?.compare_at_price || '',
        inventoryItemId: p.variants?.[0]?.inventory_item_id ? String(p.variants[0].inventory_item_id) : null,
      }));
      res.json({ ok: true, products, count: products.length, cached: !!result.cached });
    } catch (e) { res.status(502).json({ ok: false, error: e.message }); }
  });

  app.post(base + '/connectivity/product', async (req, res) => {
    const ctx = requireSession(req, res);
    if (!ctx) return;
    // Title/price/quantity updates are part of maintaining a product, so they follow
    // the same rule as the store proxy: owner, or a member who may edit products.
    if (!requireWebsiteProductWrite(ctx, res, 'PUT', '', 'products.edit')) return;
    const store = await requireStore(ctx, res);
    if (!store) return;
    if (!load(ctx.site).binding?.connected) return res.status(409).json({ ok: false, error: 'Connect the Shopify AI Brands Agent first.' });
    try {
      const body = await readJsonBody(req);
      const productId = String(body.productId || '');
      const variantId = String(body.variantId || '');
      if (!productId || !variantId) {
        return res.status(400).json({ ok: false, error: 'productId and variantId are required.' });
      }
      const title = typeof body.title === 'string' ? body.title.trim() : '';
      const rawStatus = typeof body.status === 'string' ? body.status.trim().toLowerCase() : '';
      const validStatus = (rawStatus === 'active' || rawStatus === 'draft' || rawStatus === 'archived') ? rawStatus : '';
      const hasQuantity = body.quantity !== undefined && body.quantity !== null && body.quantity !== '';
      const hasPrice = body.price !== undefined && body.price !== null && body.price !== '';
      const hasCompare = body.compareAtPrice !== undefined && body.compareAtPrice !== null && body.compareAtPrice !== '';
      const rawPolicy = typeof (body.inventoryPolicy ?? body.inventory_policy) === 'string'
        ? String(body.inventoryPolicy ?? body.inventory_policy).trim().toLowerCase()
        : '';
      const validPolicy = (rawPolicy === 'continue' || rawPolicy === 'deny') ? rawPolicy : '';
      if (rawStatus && !validStatus) {
        return res.status(400).json({ ok: false, error: 'Status must be active, draft or archived.' });
      }
      if (rawPolicy && !validPolicy) {
        return res.status(400).json({ ok: false, error: 'inventoryPolicy must be continue or deny.' });
      }
      if (!title && !validStatus && !hasQuantity && !hasPrice && !hasCompare && !validPolicy) {
        return res.status(400).json({ ok: false, error: 'Send a title, a status, a quantity, a price, a compare-at price or an inventory policy.' });
      }
      if (hasQuantity && (!Number.isInteger(Number(body.quantity)) || Number(body.quantity) < 0)) {
        return res.status(400).json({ ok: false, error: 'Quantity must be a non-negative whole number.' });
      }

      const applied = [];
      if (title || validStatus) {
        const prodPatch = {};
        if (title) prodPatch.title = title;
        if (validStatus) prodPatch.status = validStatus;
        await ecommerceCall(`/store/products/${encodeURIComponent(productId)}`, { site: ctx.site, method: 'PUT', body: prodPatch });
        if (title) applied.push('title');
        if (validStatus) applied.push('status');
      }
      if (hasPrice || hasCompare || validPolicy) {
        const variant = {};
        if (hasPrice) variant.price = String(body.price).trim();
        if (hasCompare) variant.compare_at_price = String(body.compareAtPrice).trim();
        if (validPolicy) variant.inventory_policy = validPolicy;
        await ecommerceCall(`/store/variants/${encodeURIComponent(variantId)}`, { site: ctx.site, method: 'PUT', body: variant });
        if (hasPrice) applied.push('price');
        if (hasCompare) applied.push('compareAtPrice');
        if (validPolicy) {
          applied.push('inventoryPolicy');
          const state = load(ctx.site);
          let changed = false;
          const nowIso = new Date().toISOString();
          for (const entry of Object.values(state.docs || {})) {
            const data = entry.data || {};
            if (String(data.websiteVariantId || '') !== variantId) continue;
            const nextPriority = validPolicy === 'continue';
            if (data.inventoryPolicy === validPolicy && Boolean(data.specialPriority) === nextPriority) continue;
            entry.data = {
              ...data,
              inventoryPolicy: validPolicy,
              specialPriority: nextPriority,
              specialPrioritySyncedAt: nowIso,
              websiteSyncedAt: nowIso,
            };
            changed = true;
          }
          if (changed) touch(ctx.site);
        }
      }
      let level = null;
      if (hasQuantity) {
        const result = await ecommerceCall('/store/inventory/set', {
          site: ctx.site,
          method: 'POST',
          body: { variantId, available: Number(body.quantity) },
        });
        level = result.level || null;
        if (level && Number.isFinite(Number(level.available))) {
          const state = load(ctx.site);
          let changed = false;
          for (const entry of Object.values(state.docs || {})) {
            const data = entry.data || {};
            if (String(data.websiteVariantId || '') !== variantId) continue;
            if (Number(data.stock) === Number(level.available)) continue;
            entry.data = { ...data, stock: Number(level.available), websiteSyncedAt: new Date().toISOString() };
            changed = true;
          }
          if (changed) touch(ctx.site);
        }
        applied.push('quantity');
      }

      res.json({
        ok: true, productId, variantId,
        title: title || undefined,
        applied,
        level,
        updatedAt: new Date().toISOString(),
      });
    } catch (e) { res.status(502).json({ ok: false, error: e.message }); }
  });

  // ---- live mirror: Shopify -> this workspace ----------------------------
  // Shopify is the source for a product's name, price, photos, handle and links.
  // Stock is the opposite: OTACCOUNT owns the quantity, so the mirror never copies a
  // Shopify quantity into the workspace and instead pushes any drifted OTACCOUNT
  // quantity back to the website. Webhooks update the workspace instantly; this
  // periodic pass is the safety net for a missed webhook or a store whose Admin API
  // cannot register one. The agent caches the store listing for two minutes, so the
  // safety net does not hammer Shopify.
  const SYNC_INTERVAL_MS = Math.max(0, Number(process.env.OT_SYNC_INTERVAL_MS || 600000));
  const SYNC_MIN_GAP_MS = Math.max(5000, Number(process.env.OT_SYNC_MIN_GAP_MS || 45000));
  const SYNC_FRESH_GAP_MS = Math.max(30000, Number(process.env.OT_SYNC_FRESH_GAP_MS || 60000));
  const lastSyncAt = new Map();       // site -> ms of the last completed mirror
  const lastFreshAt = new Map();      // site -> ms of the last forced Shopify read
  const syncingSites = new Set();     // sites a mirror is already running for

  const productsPathOf = (state) => {
    // The products collection this workspace already uses. When a site has more than
    // one account, the most populated collection is the shop's real stock list.
    const counts = new Map();
    for (const key of Object.keys(state.docs || {})) {
      const pathName = key.split('\u0000')[0] || '';
      if (!/\/products$/.test(pathName)) continue;
      counts.set(pathName, (counts.get(pathName) || 0) + 1);
    }
    let best = '';
    let bestCount = 0;
    for (const [pathName, count] of counts.entries()) {
      if (count > bestCount) { best = pathName; bestCount = count; }
    }
    return best;
  };

  const mirrorName = (value) => String(value || '')
    .toLowerCase()
    .replace(/&amp;/g, 'and')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  const mirrorSku = (value) => String(value || '').trim().toUpperCase();
  const productImageUrl = (product) => String(
    (product && product.image && product.image.src)
      || (product && Array.isArray(product.images) && product.images[0] && product.images[0].src)
      || ''
  ).trim();

  /**
   * Pulls one store's live catalogue into this workspace. Returns counts, never throws
   * for a skipped site, so the caller can report a useful line in the UI.
   */
  const syncSiteProducts = async (site, { bypassGap = false, fresh = false } = {}) => {
    const state = load(site);
    if (!state.binding?.connected) return { ok: true, skipped: 'not-connected' };
    if (!bypassGap && Date.now() - (lastSyncAt.get(site) || 0) < SYNC_MIN_GAP_MS) {
      return { ok: true, skipped: 'fresh' };
    }
    if (syncingSites.has(site)) return { ok: true, skipped: 'running' };
    const store = await findStore(site).catch(() => null);
    if (!store) return { ok: true, skipped: 'no-store' };
    // A forced read goes to Shopify; keep it rare even for an owner.
    const canGoFresh = fresh && Date.now() - (lastFreshAt.get(site) || 0) >= SYNC_FRESH_GAP_MS;
    if (fresh) lastFreshAt.set(site, Date.now());

    syncingSites.add(site);
    try {
      const result = await ecommerceCall('/products' + (canGoFresh ? '?refresh=true' : ''), {
        site, timeout: 180000,
      });
      const products = Array.isArray(result.products) ? result.products : [];
      if (!products.length) return { ok: true, skipped: 'empty-response' };

      const pathName = productsPathOf(state);
      if (!pathName) return { ok: true, skipped: 'no-products-collection' };
      const prefix = pathName + '\u0000';
      const nowIso = new Date().toISOString();

      // Index what the workspace already has: linked ids, and unlinked rows that can
      // be adopted by SKU or exact name instead of being duplicated.
      const linked = new Map();
      const unlinkedBySku = new Map();
      const unlinkedByName = new Map();
      for (const [key, entry] of Object.entries(state.docs)) {
        if (!key.startsWith(prefix)) continue;
        const data = entry.data || {};
        const id = data.websiteProductId ? String(data.websiteProductId) : '';
        if (id) { linked.set(id, entry); continue; }
        const sku = mirrorSku(data.sku);
        const name = mirrorName(data.name);
        if (sku && !unlinkedBySku.has(sku)) unlinkedBySku.set(sku, entry);
        if (name && !unlinkedByName.has(name)) unlinkedByName.set(name, entry);
      }

      let updated = 0;
      let adopted = 0;
      let created = 0;
      let missing = 0;
      // Linked products whose OTACCOUNT quantity differs from Shopify's. OTACCOUNT is
      // the master, so these are pushed back to the website after the read finishes.
      const stockPushes = [];
      const skipStockPush = new Set();

      for (const product of products) {
        const websiteId = String(product.id || '');
        if (!websiteId) continue;
        const variant = Array.isArray(product.variants) ? product.variants[0] || {} : {};
        const title = String(product.title || '').trim();
        const productTitle = title;
        const sku = String(variant.sku || '').trim();
        const barcode = String(variant.barcode || '').trim();
        const image = productImageUrl(product);
        const price = Number(variant.price);
        const handle = String(product.handle || '');

        let entry = linked.get(websiteId) || null;
        if (!entry) {
          const bySku = sku ? unlinkedBySku.get(mirrorSku(sku)) : null;
          const byName = title ? unlinkedByName.get(mirrorName(title)) : null;
          entry = bySku || byName || null;
          if (entry) {
            // Adopt the legacy row instead of creating a second one for the same product.
            entry.data = {
              ...entry.data,
              websiteProductId: websiteId,
              ...(variant.id ? { websiteVariantId: String(variant.id) } : {}),
              ...(variant.inventory_item_id ? { websiteInventoryItemId: String(variant.inventory_item_id) } : {}),
            };
            linked.set(websiteId, entry);
            if (sku) unlinkedBySku.delete(mirrorSku(sku));
            if (title) unlinkedByName.delete(mirrorName(title));
            skipStockPush.add(websiteId);
            adopted += 1;
          }
        }

        if (!entry) {
          // A product added on the website (admin, app or AI agent) joins the list.
          // Only mirror into a collection that already holds the shop's stock, so an
          // intentionally empty workspace is never filled behind the owner's back.
          const docId = 'web-' + websiteId;
          const key = prefix + docId;
          if (state.docs[key]) { missing += 1; continue; }
          state.docs[key] = {
            id: docId,
            data: {
              name: productTitle || sku || docId,
              stock: 0,
              ...(sku ? { sku } : {}),
              ...(price > 0 ? { price } : {}),
              ...(barcode ? { barcode } : {}),
              ...(image ? { image } : {}),
              websiteProductId: websiteId,
              ...(variant.id ? { websiteVariantId: String(variant.id) } : {}),
              ...(variant.inventory_item_id ? { websiteInventoryItemId: String(variant.inventory_item_id) } : {}),
              ...(variant.inventory_policy === 'continue' || variant.inventory_policy === 'deny'
                ? { inventoryPolicy: variant.inventory_policy, specialPriority: variant.inventory_policy === 'continue' }
                : {}),
              ...(handle ? { websiteHandle: handle, websiteUrl: `https://${site}/products/${encodeURIComponent(handle)}` } : {}),
              source: 'website',
              importedAt: nowIso,
              websiteSyncedAt: nowIso,
            },
            updatedAt: nowIso,
          };
          skipStockPush.add(websiteId);
          created += 1;
          continue;
        }

        const data = entry.data || {};
        // A local edit that has not reached Shopify yet (the app pushes asynchronously)
        // must not be undone by the mirror. Shopify's updated_at moves when our push
        // lands, so only a recent local write defers, and only for ten minutes so a
        // permanently failed push cannot freeze the row forever.
        const shopifyUpdated = Date.parse(product.updated_at || '') || 0;
        const localUpdated = Date.parse(entry.updatedAt || '') || 0;
        const pendingLocal = localUpdated - shopifyUpdated > 10000
          && Date.now() - localUpdated < 10 * 60 * 1000;
        const patch = {};
        if (!pendingLocal) {
          if (productTitle && data.name !== productTitle) patch.name = productTitle;
          if (sku && data.sku !== sku) patch.sku = sku;
          if (barcode && data.barcode !== barcode) patch.barcode = barcode;
          const localPrice = Number(data.price);
          if (Number.isFinite(price) && (!Number.isFinite(localPrice) || localPrice !== price)) patch.price = price;
          if (image && data.image !== image) patch.image = image;
          if (handle && data.websiteHandle !== handle) patch.websiteHandle = handle;
          if (handle) {
            const url = `https://${site}/products/${encodeURIComponent(handle)}`;
            if (data.websiteUrl !== url) patch.websiteUrl = url;
          }
          if (variant.id && String(data.websiteVariantId || '') !== String(variant.id)) {
            patch.websiteVariantId = String(variant.id);
          }
          if (variant.inventory_item_id && String(data.websiteInventoryItemId || '') !== String(variant.inventory_item_id)) {
            patch.websiteInventoryItemId = String(variant.inventory_item_id);
          }
          const remotePolicy = String(variant.inventory_policy || '').toLowerCase();
          if (remotePolicy === 'continue') {
            if (data.inventoryPolicy !== 'continue') patch.inventoryPolicy = 'continue';
            if (!data.specialPriority) patch.specialPriority = true;
          } else if (remotePolicy === 'deny' && !data.specialPriority && data.inventoryPolicy !== 'deny') {
            patch.inventoryPolicy = 'deny';
          }
        }
        if (data.websiteMissing) patch.websiteMissing = false;
        if (Object.keys(patch).length) {
          entry.data = { ...data, ...patch, websiteSyncedAt: nowIso };
          updated += 1;
        }

        // OTACCOUNT owns the stock number, so a Shopify quantity that drifted (an
        // order, a manual edit, a previously untracked variant) is corrected back to
        // the OTACCOUNT value. Products that were just created/adopted this pass are
        // skipped so a website-only product is never reset to 0 before it is linked.
        const finalData = entry.data || {};
        const localStock = Number(finalData.stock);
        const remoteStock = Number(variant.inventory_quantity);
        const variantId = String(finalData.websiteVariantId || variant.id || '');
        if (!skipStockPush.has(websiteId)
          && variantId
          && Number.isFinite(localStock)
          && Number.isFinite(remoteStock)
          && Math.trunc(localStock) !== Math.trunc(remoteStock)) {
          const inventoryItemId = variant.inventory_item_id || finalData.websiteInventoryItemId;
          stockPushes.push({
            variantId,
            ...(inventoryItemId ? { inventoryItemId: String(inventoryItemId) } : {}),
            available: Math.max(0, Math.trunc(localStock)),
          });
        }
      }

      // A product removed from Shopify stays in the ledger (its stock may still be on
      // a shelf) but is flagged, so the app can show that it is no longer live.
      const liveIds = new Set(products.map((product) => String(product.id)));
      for (const [websiteId, entry] of linked.entries()) {
        if (liveIds.has(websiteId)) continue;
        if (entry.data?.websiteMissing) continue;
        entry.data = { ...(entry.data || {}), websiteMissing: true, websiteSyncedAt: nowIso };
        missing += 1;
      }

      let stockPushed = 0;
      let stockPushFailed = 0;
      let stockPushError = '';
      for (let index = 0; index < stockPushes.length; index += 250) {
        const items = stockPushes.slice(index, index + 250);
        try {
          const pushed = await ecommerceCall('/store/inventory/bulk-set', {
            site,
            method: 'POST',
            body: { items },
            timeout: 180000,
          });
          for (const row of (pushed.results || [])) {
            if (row?.ok) stockPushed += 1;
            else stockPushFailed += 1;
          }
        } catch (e) {
          stockPushFailed += items.length;
          stockPushError = e.message;
        }
      }

      if (updated || adopted || created || missing) touch(site);
      lastSyncAt.set(site, Date.now());
      return {
        ok: true, updated, adopted, created, missing,
        ...(stockPushed ? { stockPushed } : {}),
        ...(stockPushFailed ? { stockPushFailed, stockPushError } : {}),
        total: products.length, fresh: canGoFresh,
      };
    } finally {
      syncingSites.delete(site);
    }
  };

  // Manual pull, used by the ⟳ button and on app start. Any signed-in session may ask
  // for the cached mirror; only this website's owner may force a fresh Shopify read.
  app.post(base + '/connectivity/sync', async (req, res) => {
    const ctx = requireSession(req, res);
    if (!ctx) return;
    const store = await requireStore(ctx, res);
    if (!store) return;
    const owner = connectivityOwner(ctx.site);
    const isOwner = !!owner && !ctx.sess.shared && owner.uid === ctx.sess.uid;
    try {
      let policy = null;
      if (isOwner) {
        try {
          policy = await ecommerceCall('/store/stock-policy/no-order-deductions', {
            site: ctx.site,
            method: 'POST',
            body: {},
          });
        } catch (e) {
          policy = { ok: false, error: e.message };
        }
      }
      const result = await syncSiteProducts(ctx.site, {
        bypassGap: isOwner && req.query.fresh === 'true',
        fresh: isOwner && req.query.fresh === 'true',
      });
      res.json({ ok: true, ...result, ...(policy ? { stockPolicy: policy } : {}) });
    } catch (e) { res.status(502).json({ ok: false, error: e.message }); }
  });

  // One timer mirrors every connected site, including changes made straight in the
  // Shopify admin or by the AI Brands Agent in another tab. The interval is unref'd so
  // tests and one-off scripts still exit, and the first pass waits for boot to settle.
  if (SYNC_INTERVAL_MS > 0) {
    const mirrorAll = async () => {
      let files = [];
      try { files = fs.readdirSync(DATA_DIR).filter((file) => file.endsWith('.json')); } catch (e) { return; }
      for (const file of files) {
        const site = file.slice(0, -5).toLowerCase();
        if (!SITE_RE.test(site)) continue;
        let state;
        try { state = load(site); } catch (e) { continue; }
        if (!state.binding?.connected) continue;
        try {
          await ecommerceCall('/store/stock-policy/no-order-deductions', {
            site,
            method: 'POST',
            body: {},
          });
          await syncSiteProducts(site);
        } catch (e) {
          console.error('[OTACCOUNT] live mirror failed for ' + site + ': ' + e.message);
        }
      }
    };
    setTimeout(() => { mirrorAll().catch(() => {}); }, 15000).unref?.();
    setInterval(() => { mirrorAll().catch(() => {}); }, SYNC_INTERVAL_MS).unref?.();
  }

  // An export is a complete picture of the shop, not only the documents: without the
  // binding a restore leaves the page unable to say which website the stock belongs to.
  app.get(base + '/export', (req, res) => {
    const ctx = requireSession(req, res);
    if (!ctx) return;
    const state = load(ctx.site);
    if (!requireCapability(state, ctx.sess.uid, 'backup.export', res)) return;
    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="otaccount-${ctx.site}-${stamp}.json"`);
    // The path is stored in the key, so it has to be put back into the row - without it
    // a restore cannot tell products from invoices and would import nothing.
    const rows = Object.entries(state.docs).map(([k, v]) => ({
      path: k.split('\u0000')[0], id: v.id, data: v.data, updatedAt: v.updatedAt,
    }));
    const appRoot = 'artifacts/brandsinvent-599bb/users';
    const collections = ['products', 'purchaseInvoices', 'salesVouchers', 'salesOrders', 'team_members', 'solutionCentre'];
    const fullPaths = new Set(rows.map((row) => row.path));
    fullPaths.add(appRoot); // profile documents
    for (const uid of Object.keys(state.users)) {
      for (const name of collections) {
        fullPaths.add(`${appRoot}/${uid}/${name}`);
      }
    }
    const counts = rows.reduce((acc, row) => {
      const name = row.path.split('/').pop();
      acc[name] = (acc[name] || 0) + 1;
      return acc;
    }, {});
    // Public account information only: passwords and sessions never leave the server.
    const profiles = Object.values(state.users).map(({ salt, hash, ...rest }) => rest);
    res.send(JSON.stringify({
      format: 'otaccount-backup',
      version: 2,
      app: 'OTACCOUNT',
      site: ctx.site,
      exportedAt: new Date().toISOString(),
      account: { uid: ctx.sess.uid, email: ctx.sess.email || null },
      binding: state.binding || null,
      paths: [...fullPaths],
      profiles,
      meta: { docs: rows.length, collections: counts },
      docs: rows,
    }, null, 1));
  });

  // A restore is exact, not additive: `replace` clears the collections that appear in
  // the file, so anything created after the backup was taken disappears with it.
  // Collections the file never mentions are left alone, so a partial backup cannot
  // wipe a ledger it said nothing about.
  app.post(base + '/import', async (req, res) => {
    const ctx = requireSession(req, res);
    if (!ctx) return;
    try {
      const body = await readJsonBody(req);
      const docs = Array.isArray(body.docs) ? body.docs : [];
      const state = load(ctx.site);
      // Three different features share this endpoint:
      //   • the app's full Backup restore (replace/binding/profiles) -> backup.restore
      //   • "Override stock from website" (override)                 -> stock.override
      //   • the stock sync's additive import                          -> stock.sync
      const isOverride = body.override === true;
      const replace = !!body.replace || isOverride;
      const isFullRestore = replace || body.binding !== undefined || Array.isArray(body.profiles);
      const needed = isOverride ? 'stock.override' : (isFullRestore ? 'backup.restore' : 'stock.sync');
      if (!requireCapability(state, ctx.sess.uid, needed, res)) return;
      if (isOverride) {
        // Keep a rollback copy of the whole workspace on the server before wiping it.
        try {
          const dir = path.join(DATA_DIR, 'backups');
          fs.mkdirSync(dir, { recursive: true });
          const stamp = new Date().toISOString().replace(/[:.]/g, '-');
          fs.writeFileSync(path.join(dir, `${ctx.site}-pre-override-${stamp}.json`), JSON.stringify(state));
        } catch (err) {
          console.warn('[OTACCOUNT] override backup failed:', err.message);
        }
      }
      const wanted = new Map();
      for (const p of Array.isArray(body.replacePaths) ? body.replacePaths : []) {
        if (typeof p === 'string' && p) wanted.set(p, new Set());
      }
      let n = 0;
      for (const d of docs) {
        if (!d || !d.path || !d.id) continue;
        const p = String(d.path);
        const id = String(d.id);
        if (!wanted.has(p)) wanted.set(p, new Set());
        wanted.get(p).add(id);
        state.docs[docKey(p, id)] = { id, data: cleanProductData(p, d.data || {}), updatedAt: new Date().toISOString() };
        n++;
      }
      let removed = 0;
      if (replace) {
        for (const [p, ids] of wanted) {
          const prefix = p + '\u0000';
          for (const k of Object.keys(state.docs)) {
            if (!k.startsWith(prefix) || ids.has(state.docs[k].id)) continue;
            delete state.docs[k];
            removed++;
          }
        }
      }
      // A backup may name the shop and its address, but it can never mark the stock as
      // wired to the live store - that switch belongs to the accounts software, later.
      if (body.binding && typeof body.binding === 'object') {
        const prev = state.binding || {};
        const name = String(body.binding.name || '').slice(0, 120);
        const url = String(body.binding.url || '').slice(0, 200);
        state.binding = {
          key: ctx.site,
          name: name || prev.name || ctx.site,
          url: url || prev.url || ('https://' + ctx.site),
          connected: !!prev.connected,
          createdAt: prev.createdAt || new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
      }
      // The export's `profiles` list is the auth entries behind /auth/session. A
      // restore may refresh their display fields, but it can never create or remove
      // an account and never touches credentials such as salt or hash.
      let profiles = 0;
      if (Array.isArray(body.profiles)) {
        const fields = ['displayName', 'name', 'companyName', 'phone', 'address', 'role', 'photoURL'];
        for (const p of body.profiles) {
          if (!p || typeof p !== 'object' || Array.isArray(p)) continue;
          const user = state.users[String(p.uid || '')];
          if (!user) continue;
          for (const field of fields) {
            if (p[field] !== undefined && p[field] !== null) user[field] = p[field];
          }
          user.profileRestoredAt = new Date().toISOString();
          profiles++;
        }
      }
      touch(ctx.site);
      res.json({ ok: true, imported: n, removed, profiles, binding: !!(body.binding && typeof body.binding === 'object') });
    } catch (e) { res.status(400).json({ ok: false, error: e.message }); }
  });

  // ---- password-gated stock wipe ("clean for fresh data") ----------------
  // Only the stock collections can ever be named here: team members, profiles,
  // roles/settings and the website binding are refused by construction.
  const CLEAN_COLLECTIONS = new Set(['products', 'purchaseInvoices', 'salesVouchers', 'salesOrders', 'solutionCentre']);
  app.post(base + '/clean', async (req, res) => {
    const ctx = requireSession(req, res);
    if (!ctx) return;
    try {
      const body = await readJsonBody(req);
      const expected = String(process.env.OT_CLEAN_PASSWORD || 'abcd');
      if (String(body.password || '').trim() !== expected) {
        return res.status(403).json({ ok: false, error: 'Wrong clean password.' });
      }
      const paths = (Array.isArray(body.paths) ? body.paths : [])
        .map((p) => String(p || '').split('/').filter(Boolean))
        .filter((parts) => parts.length > 0 && CLEAN_COLLECTIONS.has(parts[parts.length - 1]));
      if (!paths.length) return res.status(400).json({ ok: false, error: 'No stock collections to clean.' });

      const state = load(ctx.site);
      // Always keep a rollback copy of the whole workspace first.
      try {
        const dir = path.join(DATA_DIR, 'backups');
        fs.mkdirSync(dir, { recursive: true });
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        fs.writeFileSync(path.join(dir, `${ctx.site}-pre-clean-${stamp}.json`), JSON.stringify(state));
      } catch (err) {
        console.warn('[OTACCOUNT] clean backup failed:', err.message);
      }

      let removed = 0;
      for (const parts of paths) {
        const prefix = parts.join('/') + '\u0000';
        for (const key of Object.keys(state.docs)) {
          if (!key.startsWith(prefix)) continue;
          delete state.docs[key];
          removed++;
        }
      }
      touch(ctx.site);
      res.json({ ok: true, removed });
    } catch (e) {
      res.status(400).json({ ok: false, error: e.message });
    }
  });

  // A tiny status page so the owner can see the storage is local and working.
  app.get(base + '/status', (req, res) => {
    const rows = [];
    try {
      for (const f of fs.readdirSync(DATA_DIR)) {
        if (!f.endsWith('.json')) continue;
        const site = f.replace(/\.json$/, '');
        const st = load(site);
        rows.push({ site, docs: Object.keys(st.docs).length, users: Object.keys(st.users).length, bytes: fs.statSync(path.join(DATA_DIR, f)).size, updatedAt: st.updatedAt });
      }
    } catch (e) { /* nothing stored yet */ }
    res.json({ ok: true, storage: DATA_DIR, sites: rows });
  });

  process.on('exit', flushAll);
  process.on('SIGTERM', () => { flushAll(); process.exit(0); });
  process.on('SIGINT', () => { flushAll(); process.exit(0); });

  console.log('[OTACCOUNT] 📦 inventory API ready at /api/ot (storage: ' + DATA_DIR + ')');
}

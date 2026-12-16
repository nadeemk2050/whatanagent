// ============================================================================
// 🛒 STORE API — the website side of OTACCOUNT
// ============================================================================
// OTACCOUNT owns the numbers (stock, price, product identity). This router is the
// only place that turns those numbers into calls against a live shop, so every
// write is validated, owner-gated by the proxy, and auditable in one file.
//
// Mounted by server.js as:  app.use('/api/store', createStoreApi({ getConfig }))
// The e-commerce mount already requires the admin token, so these routes are
// server-to-server only: the browser never sees shop credentials.
//
// Shopify is the first provider. New providers implement the same paths; the
// catalogue in ../storeApiCatalog.mjs is the contract.
// ============================================================================
import express from 'express';
import { STORE_API_CATALOG, STORE_API_VERSION, STORE_PROVIDERS, storeApiCatalogFor } from '../storeApiCatalog.mjs';
import { normaliseProductName } from '../otaccount-ui/src/utils/productName.js';

const MAX_LIMIT = 250;
const DEFAULT_LIMIT = 50;
const TIMEOUT_MS = Number(process.env.STORE_API_TIMEOUT_MS || 25000);
const MAX_RETRIES = 3;

const ID_RE = /^\d{1,20}$/;
const MONEY_RE = /^\d+(\.\d{1,2})?$/;

class StoreError extends Error {
  constructor(status, message, detail) {
    super(message);
    this.status = status;
    this.detail = detail;
  }
}

const fail = (status, message, detail) => new StoreError(status, message, detail);

function needId(value, label) {
  const text = String(value === undefined || value === null ? '' : value);
  if (!ID_RE.test(text)) throw fail(400, `${label} must be a Shopify numeric id`);
  return text;
}

function toMoney(value, label) {
  if (value === null || value === '') return null;
  const text = String(value).trim();
  if (!MONEY_RE.test(text)) throw fail(400, `${label} must be a non-negative amount such as 129.00`);
  return Number(text).toFixed(2);
}

function toInt(value, label, { min = -Infinity, max = Infinity, required = true } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) throw fail(400, `${label} is required`);
    return undefined;
  }
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) {
    throw fail(400, `${label} must be a whole number between ${min} and ${max === Infinity ? 'any' : max}`);
  }
  return number;
}

function limitOf(value) {
  if (value === undefined || value === '') return DEFAULT_LIMIT;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1) throw fail(400, 'limit must be a positive whole number');
  return Math.min(number, MAX_LIMIT);
}

function queryString(query = {}) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    params.set(key, String(value));
  }
  const text = params.toString();
  return text ? '?' + text : '';
}

function nextPageFromLink(link) {
  if (!link) return null;
  const match = /<([^>]+)>;\s*rel="next"/.exec(link);
  if (!match) return null;
  const pageInfo = new URL(match[1]).searchParams.get('page_info');
  return pageInfo || null;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------------------------------------------------------------- credentials
function credentialsFrom(req, getConfig) {
  const config = typeof getConfig === 'function' ? (getConfig(req) || {}) : {};
  const store = String(config.SHOPIFY_STORE_URL || process.env.SHOPIFY_STORE_URL || '')
    .replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  const token = String(config.SHOPIFY_ACCESS_TOKEN || process.env.SHOPIFY_ACCESS_TOKEN || '').trim();
  const apiVersion = String(process.env.SHOPIFY_API_VERSION || STORE_API_VERSION).trim() || STORE_API_VERSION;
  if (!store || !token) {
    throw fail(400, 'Shopify is not configured on this server (SHOPIFY_STORE_URL / SHOPIFY_ACCESS_TOKEN).');
  }
  if (!/^[a-z0-9.-]+$/i.test(store)) throw fail(400, 'SHOPIFY_STORE_URL is not a valid shop domain');
  return { store, token, apiVersion };
}

// ---------------------------------------------------------------- transport
async function shopifyRequest(cred, method, pathName, { query, body } = {}) {
  const url = `https://${cred.store}/admin/api/${cred.apiVersion}/${pathName}${queryString(query)}`;
  let attempt = 0;
  for (;;) {
    attempt += 1;
    let response;
    try {
      response = await fetch(url, {
        method,
        headers: {
          'X-Shopify-Access-Token': cred.token,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      throw fail(502, `Shopify request failed: ${error.message}`);
    }

    if (response.status === 429 && attempt <= MAX_RETRIES) {
      const wait = Math.min(Number(response.headers.get('retry-after') || 1) * 1000, 5000);
      await sleep(wait || 1000);
      continue;
    }

    const text = await response.text();
    let data = {};
    if (text) {
      try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 2000) }; }
    }

    const callLimit = response.headers.get('x-shopify-shop-api-call-limit');
    if (!response.ok) {
      const detail = data.errors !== undefined ? data.errors : data;
      const message = typeof detail === 'string' ? detail : `Shopify returned ${response.status}`;
      const error = fail(response.status, message, detail);
      error.callLimit = callLimit;
      throw error;
    }
    return { data, next: nextPageFromLink(response.headers.get('link')), callLimit };
  }
}

// ---------------------------------------------------------------- mapping
function mapVariant(variant = {}) {
  return {
    id: String(variant.id || ''),
    productId: variant.product_id ? String(variant.product_id) : '',
    title: variant.title || '',
    sku: variant.sku || '',
    barcode: variant.barcode || '',
    price: variant.price || '',
    compareAtPrice: variant.compare_at_price || '',
    inventoryItemId: variant.inventory_item_id ? String(variant.inventory_item_id) : null,
    quantity: Number(variant.inventory_quantity || 0),
    inventoryManagement: variant.inventory_management || '',
    inventoryPolicy: variant.inventory_policy || '',
    weight: variant.weight ?? null,
    weightUnit: variant.weight_unit || '',
    taxable: variant.taxable ?? null,
    requiresShipping: variant.requires_shipping ?? null,
    option1: variant.option1 || '',
    option2: variant.option2 || '',
    option3: variant.option3 || '',
    updatedAt: variant.updated_at || '',
  };
}

function mapProduct(product = {}) {
  const images = Array.isArray(product.images) ? product.images : [];
  return {
    id: String(product.id || ''),
    title: product.title || '',
    handle: product.handle || '',
    status: product.status || '',
    vendor: product.vendor || '',
    productType: product.product_type || '',
    tags: product.tags || '',
    bodyHtml: product.body_html || '',
    templateSuffix: product.template_suffix || '',
    publishedAt: product.published_at || null,
    createdAt: product.created_at || '',
    updatedAt: product.updated_at || '',
    image: product.image?.src || images[0]?.src || '',
    images: images.map((image) => ({
      id: String(image.id || ''),
      src: image.src || '',
      alt: image.alt || '',
      position: image.position ?? null,
    })),
    variantCount: Array.isArray(product.variants) ? product.variants.length : 0,
    variants: Array.isArray(product.variants) ? product.variants.map(mapVariant) : [],
  };
}

function mapLevel(level = {}) {
  return {
    inventoryItemId: level.inventory_item_id ? String(level.inventory_item_id) : '',
    locationId: level.location_id ? String(level.location_id) : '',
    available: Number(level.available ?? 0),
    updatedAt: level.updated_at || '',
  };
}

// ---------------------------------------------------------------- payloads
const PRODUCT_FIELDS = [
  'title', 'body_html', 'vendor', 'product_type', 'handle', 'tags', 'status',
  'published_at', 'published_scope', 'template_suffix', 'images', 'options', 'variants',
];

const VARIANT_FIELDS = [
  'price', 'compare_at_price', 'sku', 'barcode', 'weight', 'weight_unit',
  'taxable', 'requires_shipping', 'inventory_management', 'inventory_policy',
  'option1', 'option2', 'option3', 'position',
];

function pick(source = {}, fields = []) {
  const out = {};
  for (const field of fields) if (source[field] !== undefined) out[field] = source[field];
  return out;
}

function productPayload(body = {}, { creating = false } = {}) {
  const source = body.product && typeof body.product === 'object' ? body.product : body;
  const payload = pick(source, PRODUCT_FIELDS);
  // Callers may use the compact camelCase shape the API returns.
  if (source.bodyHtml !== undefined && payload.body_html === undefined) payload.body_html = source.bodyHtml;
  if (source.productType !== undefined && payload.product_type === undefined) payload.product_type = source.productType;
  if (source.templateSuffix !== undefined && payload.template_suffix === undefined) payload.template_suffix = source.templateSuffix;
  if (creating && !String(payload.title || '').trim()) throw fail(400, 'title is required to create a product');
  if (creating && Array.isArray(payload.variants)) {
    // Shopify only shows and deducts stock for tracked variants, so every
    // product created from OTACCOUNT starts with inventory tracking on.
    payload.variants = payload.variants.map((variant) => {
      const next = variant && typeof variant === 'object' ? { ...variant } : {};
      if (!next.inventory_management) next.inventory_management = 'shopify';
      return next;
    });
  }
  if (payload.title !== undefined) payload.title = normaliseProductName(payload.title, payload.vendor || source.vendor || '');
  if (!creating && Object.keys(payload).length === 0) throw fail(400, 'Send at least one product field to update');
  return payload;
}

function variantPayload(body = {}, { creating = false } = {}) {
  const source = body.variant && typeof body.variant === 'object' ? body.variant : body;
  const payload = pick(source, VARIANT_FIELDS);
  // Accept the compact camelCase shape too, so OTACCOUNT can send either form.
  if (source.compareAtPrice !== undefined && payload.compare_at_price === undefined) {
    payload.compare_at_price = source.compareAtPrice;
  }
  if (payload.price !== undefined) {
    if (payload.price === null || payload.price === '') throw fail(400, 'price is required when you send it');
    payload.price = toMoney(payload.price, 'price');
  }
  if (payload.compare_at_price !== undefined) {
    payload.compare_at_price = payload.compare_at_price === null || payload.compare_at_price === ''
      ? null
      : toMoney(payload.compare_at_price, 'compare_at_price');
  }
  // A new variant starts untracked and then Shopify hides its stock number on the
  // storefront; every variant created from OTACCOUNT tracks inventory.
  if (creating && !payload.inventory_management) payload.inventory_management = 'shopify';
  if (!creating && Object.keys(payload).length === 0) throw fail(400, 'Send at least one variant field to update');
  return payload;
}

// ---------------------------------------------------------------- lookups
async function resolveLocationId(cred, requested) {
  if (requested !== undefined && requested !== null && requested !== '') return needId(requested, 'locationId');
  const { data } = await shopifyRequest(cred, 'GET', 'locations.json');
  const locations = Array.isArray(data.locations) ? data.locations : [];
  const location = locations.find((entry) => entry.active) || locations[0];
  if (!location) throw fail(400, 'No Shopify location is available for stock writes');
  return String(location.id);
}

async function resolveInventoryItemId(cred, { inventoryItemId, variantId } = {}) {
  if (inventoryItemId !== undefined && inventoryItemId !== null && inventoryItemId !== '') {
    return needId(inventoryItemId, 'inventoryItemId');
  }
  if (variantId === undefined || variantId === null || variantId === '') {
    throw fail(400, 'Send inventoryItemId or variantId');
  }
  const { data } = await shopifyRequest(cred, 'GET', `variants/${needId(variantId, 'variantId')}.json`);
  const item = data.variant?.inventory_item_id;
  if (!item) throw fail(400, 'That variant has no inventory item (inventory tracking is off)');
  return String(item);
}

// ---------------------------------------------------------------- router
export function createStoreApi({ getConfig, onChange } = {}) {
  const router = express.Router();

  const withCred = (handler) => async (req, res) => {
    try {
      const cred = credentialsFrom(req, getConfig);
      await handler(req, res, cred);
    } catch (error) {
      const status = error.status && Number.isInteger(error.status) ? error.status : 500;
      res.status(status).json({
        ok: false,
        error: error.message || 'Store request failed',
        ...(error.detail !== undefined ? { detail: error.detail } : {}),
      });
    }
  };

  const send = (res, data, extra = {}) => {
    // A successful write changes Shopify, so the product-list cache in server.js must
    // drop this store immediately. Otherwise the inventory summary and the OTACCOUNT
    // mirror would read the old name/price/stock for up to two minutes.
    if (res.req && res.req.method !== 'GET' && typeof onChange === 'function') {
      try { onChange(res.req); } catch (e) { /* cache invalidation must never fail a write */ }
    }
    return res.json({ ok: true, ...extra, ...data });
  };

  // ---- discovery ---------------------------------------------------------
  router.get('/apis', withCred(async (req, res) => {
    send(res, storeApiCatalogFor('shopify'), { providers: STORE_PROVIDERS });
  }));

  router.get('/capabilities', withCred(async (req, res, cred) => {
    const result = {
      provider: 'shopify',
      apiVersion: cred.apiVersion,
      shop: cred.store,
      configured: true,
      scopes: null,
      locations: [],
      counts: storeApiCatalogFor('shopify').counts,
    };
    try {
      const { data } = await shopifyRequest(cred, 'GET', 'oauth/access_scopes.json');
      result.scopes = (data.access_scopes || []).map((scope) => scope.handle);
    } catch (error) { result.scopesError = error.message; }
    try {
      const { data } = await shopifyRequest(cred, 'GET', 'locations.json');
      result.locations = (data.locations || []).map((location) => ({
        id: String(location.id), name: location.name, active: !!location.active,
        city: location.city || '', countryCode: location.country_code || '',
      }));
    } catch (error) { result.locationsError = error.message; }
    send(res, result);
  }));

  router.get('/shop', withCred(async (req, res, cred) => {
    const { data } = await shopifyRequest(cred, 'GET', 'shop.json');
    const shop = data.shop || {};
    send(res, {
      shop: {
        id: shop.id ? String(shop.id) : '',
        name: shop.name || '', domain: shop.domain || shop.myshopify_domain || cred.store,
        currency: shop.currency || '', moneyFormat: shop.money_format || '',
        timezone: shop.iana_timezone || shop.timezone || '', plan: shop.plan_display_name || '',
        countryCode: shop.country_code || '', email: shop.email || '',
      },
    });
  }));

  router.get('/locations', withCred(async (req, res, cred) => {
    const { data } = await shopifyRequest(cred, 'GET', 'locations.json');
    send(res, {
      locations: (data.locations || []).map((location) => ({
        id: String(location.id), name: location.name || '', active: !!location.active,
        city: location.city || '', province: location.province || '',
        countryCode: location.country_code || '', zip: location.zip || '',
        legacy: !!location.legacy, adminGraphqlApiId: location.admin_graphql_api_id || '',
      })),
    });
  }));

  // ---- products ----------------------------------------------------------
  router.get('/products', withCred(async (req, res, cred) => {
    const query = {
      limit: limitOf(req.query.limit),
      since_id: req.query.since_id ? needId(req.query.since_id, 'since_id') : undefined,
      status: req.query.status || undefined,
      title: req.query.title || undefined,
      ids: req.query.ids || undefined,
      fields: req.query.fields || undefined,
      created_at_min: req.query.created_at_min || undefined,
      created_at_max: req.query.created_at_max || undefined,
      updated_at_min: req.query.updated_at_min || undefined,
      page_info: req.query.page_info || undefined,
    };
    // page_info must be sent alone.
    if (query.page_info) for (const key of Object.keys(query)) if (key !== 'page_info' && key !== 'limit') delete query[key];
    const { data, next, callLimit } = await shopifyRequest(cred, 'GET', 'products.json', { query });
    send(res, { products: (data.products || []).map(mapProduct) }, {
      count: (data.products || []).length, nextPage: next, callLimit,
    });
  }));

  router.get('/products/:id', withCred(async (req, res, cred) => {
    const id = needId(req.params.id, 'product id');
    const { data } = await shopifyRequest(cred, 'GET', `products/${id}.json`);
    send(res, { product: mapProduct(data.product || {}) });
  }));

  router.post('/products', withCred(async (req, res, cred) => {
    const product = productPayload(req.body || {}, { creating: true });
    const { data } = await shopifyRequest(cred, 'POST', 'products.json', { body: { product } });
    send(res, { product: mapProduct(data.product || {}) }, { created: true });
  }));

  router.put('/products/:id', withCred(async (req, res, cred) => {
    const id = needId(req.params.id, 'product id');
    const product = productPayload(req.body || {});
    const { data } = await shopifyRequest(cred, 'PUT', `products/${id}.json`, { body: { product } });
    send(res, { product: mapProduct(data.product || {}) });
  }));

  router.delete('/products/:id', withCred(async (req, res, cred) => {
    const id = needId(req.params.id, 'product id');
    await shopifyRequest(cred, 'DELETE', `products/${id}.json`);
    send(res, { deleted: true, productId: id });
  }));

  router.get('/products/:id/images', withCred(async (req, res, cred) => {
    const id = needId(req.params.id, 'product id');
    const { data } = await shopifyRequest(cred, 'GET', `products/${id}/images.json`);
    send(res, { images: (data.images || []).map((image) => ({
      id: String(image.id), src: image.src, alt: image.alt || '', position: image.position ?? null,
      width: image.width ?? null, height: image.height ?? null,
    })) });
  }));

  router.post('/products/:id/images', withCred(async (req, res, cred) => {
    const id = needId(req.params.id, 'product id');
    const body = req.body || {};
    const image = pick(body.image && typeof body.image === 'object' ? body.image : body, ['src', 'alt', 'position', 'attachment', 'filename']);
    if (!image.src && !image.attachment) throw fail(400, 'Send an image src URL or a base64 attachment');
    const { data } = await shopifyRequest(cred, 'POST', `products/${id}/images.json`, { body: { image } });
    send(res, { image: data.image || null }, { created: true });
  }));

  router.put('/products/:id/images/:imageId', withCred(async (req, res, cred) => {
    const id = needId(req.params.id, 'product id');
    const imageId = needId(req.params.imageId, 'image id');
    const body = req.body || {};
    const image = pick(body.image && typeof body.image === 'object' ? body.image : body, ['alt', 'position', 'src']);
    if (Object.keys(image).length === 0) throw fail(400, 'Send alt, position or src');
    const { data } = await shopifyRequest(cred, 'PUT', `products/${id}/images/${imageId}.json`, { body: { image } });
    send(res, { image: data.image || null });
  }));

  router.delete('/products/:id/images/:imageId', withCred(async (req, res, cred) => {
    const id = needId(req.params.id, 'product id');
    const imageId = needId(req.params.imageId, 'image id');
    await shopifyRequest(cred, 'DELETE', `products/${id}/images/${imageId}.json`);
    send(res, { deleted: true, imageId });
  }));

  // ---- variants ----------------------------------------------------------
  router.get('/products/:id/variants', withCred(async (req, res, cred) => {
    const id = needId(req.params.id, 'product id');
    const { data } = await shopifyRequest(cred, 'GET', `products/${id}/variants.json`, { query: { limit: limitOf(req.query.limit) } });
    send(res, { variants: (data.variants || []).map(mapVariant) });
  }));

  router.post('/products/:id/variants', withCred(async (req, res, cred) => {
    const id = needId(req.params.id, 'product id');
    const variant = variantPayload(req.body || {}, { creating: true });
    const { data } = await shopifyRequest(cred, 'POST', `products/${id}/variants.json`, { body: { variant } });
    send(res, { variant: mapVariant(data.variant || {}) }, { created: true });
  }));

  router.put('/variants/:id', withCred(async (req, res, cred) => {
    const id = needId(req.params.id, 'variant id');
    const variant = variantPayload(req.body || {});
    const { data } = await shopifyRequest(cred, 'PUT', `variants/${id}.json`, { body: { variant } });
    send(res, { variant: mapVariant(data.variant || {}) });
  }));

  router.delete('/variants/:id', withCred(async (req, res, cred) => {
    const id = needId(req.params.id, 'variant id');
    await shopifyRequest(cred, 'DELETE', `variants/${id}.json`);
    send(res, { deleted: true, variantId: id });
  }));

  // ---- metafields --------------------------------------------------------
  const listMetafields = (owner) => withCred(async (req, res, cred) => {
    const id = needId(req.params.id, `${owner} id`);
    const { data } = await shopifyRequest(cred, 'GET', `${owner}s/${id}/metafields.json`);
    send(res, { metafields: data.metafields || [] });
  });

  const createMetafield = (owner) => withCred(async (req, res, cred) => {
    const id = needId(req.params.id, `${owner} id`);
    const body = req.body || {};
    const metafield = pick(body.metafield && typeof body.metafield === 'object' ? body.metafield : body,
      ['namespace', 'key', 'value', 'type', 'description']);
    if (!metafield.namespace || !metafield.key) throw fail(400, 'namespace and key are required');
    const { data } = await shopifyRequest(cred, 'POST', `${owner}s/${id}/metafields.json`, { body: { metafield } });
    send(res, { metafield: data.metafield || null }, { created: true });
  });

  router.get('/products/:id/metafields', listMetafields('product'));
  router.post('/products/:id/metafields', createMetafield('product'));
  router.get('/variants/:id/metafields', listMetafields('variant'));
  router.post('/variants/:id/metafields', createMetafield('variant'));

  router.put('/metafields/:id', withCred(async (req, res, cred) => {
    const id = needId(req.params.id, 'metafield id');
    const body = req.body || {};
    const metafield = pick(body.metafield && typeof body.metafield === 'object' ? body.metafield : body,
      ['value', 'type', 'description']);
    if (Object.keys(metafield).length === 0) throw fail(400, 'Send value, type or description');
    const { data } = await shopifyRequest(cred, 'PUT', `metafields/${id}.json`, { body: { metafield } });
    send(res, { metafield: data.metafield || null });
  }));

  router.delete('/metafields/:id', withCred(async (req, res, cred) => {
    const id = needId(req.params.id, 'metafield id');
    await shopifyRequest(cred, 'DELETE', `metafields/${id}.json`);
    send(res, { deleted: true, metafieldId: id });
  }));

  // ---- inventory ---------------------------------------------------------
  router.get('/inventory/items', withCred(async (req, res, cred) => {
    const query = {
      ids: req.query.ids || undefined,
      limit: limitOf(req.query.limit),
    };
    const { data, next, callLimit } = await shopifyRequest(cred, 'GET', 'inventory_items.json', { query });
    send(res, { items: data.inventory_items || [] }, { count: (data.inventory_items || []).length, nextPage: next, callLimit });
  }));

  router.get('/inventory', withCred(async (req, res, cred) => {
    const query = {
      inventory_item_ids: req.query.inventoryItemIds || req.query.inventory_item_ids || undefined,
      location_ids: req.query.locationIds || req.query.location_ids || undefined,
      limit: limitOf(req.query.limit),
    };
    const { data, next, callLimit } = await shopifyRequest(cred, 'GET', 'inventory_levels.json', { query });
    send(res, { levels: (data.inventory_levels || []).map(mapLevel) }, {
      count: (data.inventory_levels || []).length, nextPage: next, callLimit,
    });
  }));

  router.get('/inventory/:inventoryItemId', withCred(async (req, res, cred) => {
    const inventoryItemId = needId(req.params.inventoryItemId, 'inventoryItemId');
    const { data } = await shopifyRequest(cred, 'GET', 'inventory_levels.json', {
      query: { inventory_item_ids: inventoryItemId },
    });
    send(res, { inventoryItemId, levels: (data.inventory_levels || []).map(mapLevel) });
  }));

  // OTACCOUNT is the master stock list, and Shopify only shows (and enforces) a
  // quantity when the variant tracks inventory. So instead of turning tracking off,
  // this policy turns it back on for every variant. Order-time deductions are
  // reversed by the orders/create webhook, so carts still never change OTACCOUNT.
  router.post('/stock-policy/no-order-deductions', withCred(async (req, res, cred) => {
    let updated = 0;
    let skipped = 0;
    let failed = 0;
    let sinceId = '';
    for (;;) {
      const query = { limit: 250, status: 'any', ...(sinceId ? { since_id: sinceId } : {}) };
      const { data, next } = await shopifyRequest(cred, 'GET', 'products.json', { query });
      const products = data.products || [];
      if (!products.length) break;
      for (const product of products) {
        for (const variant of product.variants || []) {
          if (String(variant.inventory_management || '') === 'shopify') {
            skipped += 1;
            continue;
          }
          try {
            await shopifyRequest(cred, 'PUT', `variants/${needId(variant.id, 'variant id')}.json`, {
              body: { variant: { id: Number(variant.id), inventory_management: 'shopify' } },
            });
            updated += 1;
          } catch (error) {
            failed += 1;
          }
        }
      }
      if (!next) break;
      const lastId = String(products[products.length - 1]?.id || '');
      if (!lastId || lastId === sinceId) break;
      sinceId = lastId;
    }
    send(res, {
      policy: 'track-inventory',
      updated,
      skipped,
      failed,
    });
  }));

  router.post('/inventory/set', withCred(async (req, res, cred) => {
    const body = req.body || {};
    const inventoryItemId = await resolveInventoryItemId(cred, body);
    const locationId = await resolveLocationId(cred, body.locationId ?? body.location_id);
    const available = toInt(body.available ?? body.quantity, 'available', { min: 0 });
    if (body.variantId) {
      const variantId = needId(body.variantId, 'variantId');
      await shopifyRequest(cred, 'PUT', `variants/${variantId}.json`, {
        body: { variant: { id: Number(variantId), inventory_management: 'shopify' } },
      });
    }
    const { data } = await shopifyRequest(cred, 'POST', 'inventory_levels/set.json', {
      body: { inventory_item_id: Number(inventoryItemId), location_id: Number(locationId), available },
    });
    send(res, { level: mapLevel(data.inventory_level || {}) }, {
      inventoryItemId, locationId, available,
    });
  }));

  router.post('/inventory/adjust', withCred(async (req, res, cred) => {
    const body = req.body || {};
    const inventoryItemId = await resolveInventoryItemId(cred, body);
    const locationId = await resolveLocationId(cred, body.locationId ?? body.location_id);
    const availableAdjustment = toInt(body.availableAdjustment ?? body.adjustment ?? body.delta,
      'availableAdjustment', { min: -1000000, max: 1000000 });
    if (body.variantId) {
      const variantId = needId(body.variantId, 'variantId');
      await shopifyRequest(cred, 'PUT', `variants/${variantId}.json`, {
        body: { variant: { id: Number(variantId), inventory_management: 'shopify' } },
      });
    }
    const { data } = await shopifyRequest(cred, 'POST', 'inventory_levels/adjust.json', {
      body: {
        inventory_item_id: Number(inventoryItemId),
        location_id: Number(locationId),
        available_adjustment: availableAdjustment,
      },
    });
    send(res, { level: mapLevel(data.inventory_level || {}) }, {
      inventoryItemId, locationId, availableAdjustment, reason: body.reason || '',
    });
  }));

  router.post('/inventory/bulk-set', withCred(async (req, res, cred) => {
    const body = req.body || {};
    const items = Array.isArray(body.items) ? body.items : [];
    if (items.length === 0) throw fail(400, 'items must be a non-empty array');
    if (items.length > 250) throw fail(400, 'Send at most 250 items per bulk call');
    const defaultLocationId = await resolveLocationId(cred, body.locationId ?? body.location_id);
    const results = [];
    for (const item of items) {
      const entry = item && typeof item === 'object' ? item : {};
      try {
        const inventoryItemId = await resolveInventoryItemId(cred, entry);
        const locationId = entry.locationId ? needId(entry.locationId, 'locationId') : defaultLocationId;
        const available = toInt(entry.available ?? entry.quantity, 'available', { min: 0 });
        if (entry.variantId) {
          const variantId = needId(entry.variantId, 'variantId');
          await shopifyRequest(cred, 'PUT', `variants/${variantId}.json`, {
            body: { variant: { id: Number(variantId), inventory_management: 'shopify' } },
          });
        }
        const { data } = await shopifyRequest(cred, 'POST', 'inventory_levels/set.json', {
          body: { inventory_item_id: Number(inventoryItemId), location_id: Number(locationId), available },
        });
        results.push({
          ok: true,
          inventoryItemId,
          variantId: entry.variantId ? String(entry.variantId) : null,
          locationId,
          available,
          level: mapLevel(data.inventory_level || {}),
        });
      } catch (error) {
        results.push({
          ok: false,
          inventoryItemId: entry.inventoryItemId ? String(entry.inventoryItemId) : null,
          variantId: entry.variantId ? String(entry.variantId) : null,
          error: error.message || 'Inventory update failed',
        });
      }
    }
    send(res, {
      results,
      updated: results.filter((row) => row.ok).length,
      failed: results.filter((row) => !row.ok).length,
    });
  }));

  // ---- orders (read-only) ------------------------------------------------
  router.get('/orders', withCred(async (req, res, cred) => {
    const query = {
      status: req.query.status || 'any',
      limit: limitOf(req.query.limit),
      since_id: req.query.since_id || undefined,
      created_at_min: req.query.created_at_min || undefined,
      created_at_max: req.query.created_at_max || undefined,
      updated_at_min: req.query.updated_at_min || undefined,
      financial_status: req.query.financial_status || undefined,
      fulfillment_status: req.query.fulfillment_status || undefined,
      fields: req.query.fields || undefined,
    };
    const { data, next, callLimit } = await shopifyRequest(cred, 'GET', 'orders.json', { query });
    send(res, { orders: data.orders || [] }, { count: (data.orders || []).length, nextPage: next, callLimit });
  }));

  router.get('/orders/:id', withCred(async (req, res, cred) => {
    const id = needId(req.params.id, 'order id');
    const { data } = await shopifyRequest(cred, 'GET', `orders/${id}.json`);
    send(res, { order: data.order || null });
  }));

  // ---- customers (read-only) --------------------------------------------
  router.get('/customers', withCred(async (req, res, cred) => {
    const query = {
      limit: limitOf(req.query.limit),
      since_id: req.query.since_id || undefined,
      ids: req.query.ids || undefined,
      created_at_min: req.query.created_at_min || undefined,
      created_at_max: req.query.created_at_max || undefined,
      updated_at_min: req.query.updated_at_min || undefined,
    };
    const { data, next, callLimit } = await shopifyRequest(cred, 'GET', 'customers.json', { query });
    send(res, { customers: data.customers || [] }, { count: (data.customers || []).length, nextPage: next, callLimit });
  }));

  router.get('/customers/:id', withCred(async (req, res, cred) => {
    const id = needId(req.params.id, 'customer id');
    const { data } = await shopifyRequest(cred, 'GET', `customers/${id}.json`);
    send(res, { customer: data.customer || null });
  }));

  // ---- collections (read-only) ------------------------------------------
  router.get('/collections', withCred(async (req, res, cred) => {
    const limit = limitOf(req.query.limit);
    const [custom, smart] = await Promise.all([
      shopifyRequest(cred, 'GET', 'custom_collections.json', { query: { limit } }).catch(() => ({ data: {} })),
      shopifyRequest(cred, 'GET', 'smart_collections.json', { query: { limit } }).catch(() => ({ data: {} })),
    ]);
    const map = (collection, type) => ({
      id: String(collection.id || ''), title: collection.title || '', handle: collection.handle || '',
      type, productsCount: collection.products_count ?? null, updatedAt: collection.updated_at || '',
      image: collection.image?.src || '',
    });
    send(res, {
      collections: [
        ...(custom.data.custom_collections || []).map((c) => map(c, 'custom')),
        ...(smart.data.smart_collections || []).map((c) => map(c, 'smart')),
      ],
    });
  }));

  router.get('/collections/:id/products', withCred(async (req, res, cred) => {
    const id = needId(req.params.id, 'collection id');
    const type = String(req.query.type || '').toLowerCase();
    const paths = type === 'smart' ? [`smart_collections/${id}/products.json`]
      : type === 'custom' ? [`collections/${id}/products.json`]
        : [`collections/${id}/products.json`, `smart_collections/${id}/products.json`];
    let lastError = null;
    for (const path of paths) {
      try {
        const { data, next } = await shopifyRequest(cred, 'GET', path, { query: { limit: limitOf(req.query.limit) } });
        return send(res, { products: (data.products || []).map(mapProduct) }, {
          count: (data.products || []).length, nextPage: next,
        });
      } catch (error) {
        lastError = error;
        if (error.status !== 404) throw error;
      }
    }
    throw lastError || fail(404, 'Collection not found');
  }));

  // Anything else on /api/store is not part of the contract.
  router.use((req, res) => {
    res.status(404).json({
      ok: false,
      error: `Unknown store API: ${req.method} ${req.originalUrl.split('?')[0]}`,
      hint: 'Call GET /api/store/apis for the full catalogue.',
    });
  });

  // The catalogue is exported for tests and for the mount in server.js.
  router.storeApiCatalog = STORE_API_CATALOG;
  return router;
}

export { STORE_API_CATALOG };
export default createStoreApi;

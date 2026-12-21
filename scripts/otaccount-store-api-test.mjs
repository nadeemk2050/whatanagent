// ============================================================================
// 🛒 OTACCOUNT ↔ STORE API — contract test
// ============================================================================
// Proves three things without touching a live shop:
//   1. the catalogue is the allow-list (unknown paths never reach a store)
//   2. OTACCOUNT forwards the exact method/path/body to the agent
//   3. reads need a session, writes need the website owner, unconnected sites fail closed
//
// A stub stands in for the e-commerce agent, so this runs offline:
//   node scripts/otaccount-store-api-test.mjs
// ============================================================================
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import { storeApiCatalogFor, storeApiPathAllowed } from '../storeApiCatalog.mjs';
import { normaliseProductName as normaliseTest } from '../otaccount-ui/src/utils/productName.js';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'otaccount-store-'));
const SITE = 'brandspoint.ae';

process.env.OT_DATA_DIR = TMP;
process.env.ADMIN_TOKEN = process.env.ADMIN_TOKEN || 'test-admin-token';
// Keep the background mirror out of the test's timing; the route is tested directly.
process.env.OT_SYNC_INTERVAL_MS = '0';

const results = [];
const check = (label, cond, extra) => results.push([!!cond, label, extra]);

// ---------------------------------------------------------------------------
// 0. the catalogue itself
// ---------------------------------------------------------------------------
const catalog = storeApiCatalogFor('shopify');
const paths = new Set(catalog.apis.map((api) => `${api.method} ${api.path}`));
check('catalogue lists inventory writes', paths.has('POST inventory/set') && paths.has('POST inventory/adjust') && paths.has('POST inventory/bulk-set'));
check('catalogue covers products, variants, orders and locations',
  paths.has('GET products') && paths.has('PUT variants/:id') && paths.has('GET orders') && paths.has('GET locations'));
check('catalogue counts add up', catalog.counts.total === catalog.counts.read + catalog.counts.write && catalog.counts.write > 0, catalog.counts);
check('write entries are marked', catalog.apis.filter((a) => a.write).every((a) => a.method !== 'GET'));
check('unknown paths are refused', !storeApiPathAllowed('GET', 'products/1/../../shop')
  && !storeApiPathAllowed('POST', 'inventory/set/extra') && !storeApiPathAllowed('DELETE', 'shop'));
check('declared paths are allowed', storeApiPathAllowed('GET', 'products') && storeApiPathAllowed('PUT', 'variants/123')
  && storeApiPathAllowed('POST', 'inventory/bulk-set') && storeApiPathAllowed('GET', 'collections/9/products'));

// ---------------------------------------------------------------------------
// 1. stub agent (any path we forward must land here)
// ---------------------------------------------------------------------------
const calls = [];
const stub = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (chunk) => { raw += chunk; });
  req.on('end', () => {
    const url = new URL(req.url, 'http://stub');
    const body = raw ? JSON.parse(raw) : undefined;
    calls.push({
      method: req.method,
      path: url.pathname.replace(/^\/ecommerce\/api/, ''),
      query: url.search,
      admin: req.headers['x-admin-token'],
      store: req.headers['x-shopify-store'],
      body,
    });
    const send = (status, payload) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(payload));
    };
    // The agent owns the store registry; OTACCOUNT asks it which sites it can serve.
    if (req.method === 'GET' && url.pathname === '/ecommerce/api/stores') {
      return send(200, {
        ok: true,
        default: 'brandspoint.ae',
        stores: [
          { key: 'brandspoint.ae', domain: 'brandspointae.myshopify.com', configured: true },
          { key: 'brandloversofficialpk.com', domain: 'brandloversofficial.myshopify.com', configured: true },
        ],
      });
    }
    if (req.method === 'GET' && url.pathname === '/ecommerce/api/products') {
      return send(200, {
        products: [{
          id: 501, title: 'ABH Cool Brown Lip Velvet', handle: 'abh-lip', status: 'active', vendor: 'Brands Point',
          updated_at: new Date().toISOString(),
          images: [], variants: [{ id: 9001, sku: 'ABH-CLB-LV', price: '100.00', compare_at_price: '120.00', inventory_quantity: 7, inventory_item_id: 777 }],
        }],
      });
    }
    if (req.method === 'GET' && url.pathname === '/ecommerce/api/store/capabilities') {
      return send(200, { ok: true, provider: 'shopify', apiVersion: '2024-04', locations: [{ id: '1', name: 'Main', active: true }] });
    }
    if (req.method === 'GET' && url.pathname === '/ecommerce/api/store/products') {
      return send(200, { ok: true, products: [{
        id: '501', title: 'ABH Cool Brown Lip Velvet', price: '100.00',
        handle: 'abh-lip', image: 'https://cdn.example.com/abh.jpg',
        variants: [{ id: '9001', sku: 'ABH-CLB-LV' }],
      }] });
    }
    if (req.method === 'PUT' && url.pathname === '/ecommerce/api/store/variants/9001') {
      return send(200, { ok: true, variant: { id: '9001', price: body?.price || '100.00' } });
    }
    if (req.method === 'PUT' && url.pathname === '/ecommerce/api/store/products/501') {
      return send(200, { ok: true, product: { id: '501', title: body?.title || '' } });
    }
    if (req.method === 'POST' && url.pathname === '/ecommerce/api/store/inventory/set') {
      return send(200, {
        ok: true,
        level: { inventoryItemId: '777', locationId: '1', available: body?.available },
      });
    }
    if (req.method === 'POST' && url.pathname === '/ecommerce/api/store/inventory/bulk-set') {
      const rows = Array.isArray(body?.items) ? body.items : [];
      return send(200, {
        ok: true,
        results: rows.map((item) => ({
          ok: true,
          variantId: item.variantId || null,
          inventoryItemId: item.inventoryItemId || null,
          available: Number(item.available),
          level: { available: Number(item.available) },
        })),
        updated: rows.length,
        failed: 0,
      });
    }
    if (req.method === 'POST' && url.pathname === '/ecommerce/api/store/stock-policy/no-order-deductions') {
      return send(200, {
        ok: true,
        policy: 'track-inventory',
        updated: 1,
        skipped: 0,
        failed: 0,
      });
    }
    return send(404, { ok: false, error: 'stub has no route for ' + req.method + ' ' + url.pathname });
  });
});
await new Promise((resolve) => stub.listen(0, '127.0.0.1', resolve));
process.env.OT_STORE_AGENT_URL = `http://127.0.0.1:${stub.address().port}/ecommerce`;

const { registerOtAccountRoutes, applyShopifyStoreEvent, applyShopifyOrder } = await import('../otaccount.mjs');

const app = express();
app.use(express.json({ limit: '30mb' }));   // exactly like index.js
registerOtAccountRoutes(app);
const BASE = await new Promise((resolve) => {
  globalThis.__storeSrv = app.listen(0, () => resolve('http://127.0.0.1:' + globalThis.__storeSrv.address().port));
});
const srv = globalThis.__storeSrv;

const request = async (method, url, body, headers = {}) => {
  const response = await fetch(BASE + '/api/ot' + url, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
  return { status: response.status, body: await response.json().catch(() => null) };
};

// ---------------------------------------------------------------------------
// 2. session rules
// ---------------------------------------------------------------------------
let r = await request('GET', '/binding?site=' + SITE + '&name=Brandspoint&url=https://brandspoint.ae');
check('a provisioned site connects on the binding read',
  r.status === 200 && r.body.binding.connected === true && r.body.binding.autoConnected === true, r.body.binding);

r = await request('POST', '/auth/anon?site=' + SITE, {});
const shared = { 'x-ot-token': r.body.token, 'x-ot-site': SITE };
check('shared session available', r.body.user.uid === 'shared');

r = await request('GET', '/connectivity/apis?site=' + SITE, undefined, shared);
check('catalogue readable by a signed-in session', r.status === 200 && r.body.counts.total > 20
  && r.body.apis.some((api) => api.path === 'inventory/set'), r.body.counts);

r = await request('POST', '/connectivity/connect?site=' + SITE, {}, shared);
check('shared session cannot connect the store', r.status === 403, r.body);

r = await request('POST', '/auth/register?site=' + SITE, { email: 'owner@example.com', password: 'secret1' });
const owner = { 'x-ot-token': r.body.token, 'x-ot-site': SITE };
check('first account becomes the website owner', r.status === 200, r.body);

r = await request('POST', '/connectivity/connect?site=' + SITE, {}, owner);
check('owner connects the agent', r.status === 200 && r.body.connected === true, r.body);
check('connect reached the agent with the admin token', calls.some((c) => c.path === '/products' && c.admin === process.env.ADMIN_TOKEN));
check('the shop key is forwarded so the right store is read',
  calls.some((c) => c.path === '/products' && c.store === SITE), calls.filter((c) => c.path === '/products'));

// ---------------------------------------------------------------------------
// 3. reads are proxied, writes are owner-gated and allow-listed
// ---------------------------------------------------------------------------
r = await request('GET', '/connectivity/store/products?site=' + SITE, undefined, shared);
check('GET products is proxied for any session', r.status === 200 && r.body.products[0].id === '501', r.body);

r = await request('POST', '/connectivity/store/inventory/set?site=' + SITE, { variantId: '9001', available: 12 }, shared);
check('shared session can write product/stock updates', r.status === 200 && r.body.level.available === 12, r.body);

const beforeDel = calls.length;
r = await request('DELETE', '/connectivity/store/products/501?site=' + SITE, undefined, shared);
check('product deletes remain refused for a shared session', r.status === 403 && calls.length === beforeDel, r.body);

r = await request('POST', '/connectivity/store/inventory/set?site=' + SITE, { variantId: '9001', available: 12 }, owner);
const setCall = calls[calls.length - 1];
check('owner inventory write is forwarded', r.status === 200 && r.body.level.available === 12, r.body);
check('forwarded body is exactly what the UI sent', setCall.path === '/store/inventory/set' && setCall.body.variantId === '9001' && setCall.body.available === 12, setCall);
check('no Shopify credentials leave the server', setCall.admin === process.env.ADMIN_TOKEN && !JSON.stringify(setCall).includes('SHOPIFY'));

r = await request('GET', '/connectivity/store/webhooks?site=' + SITE, undefined, owner);
check('undocumented path is refused before forwarding', r.status === 404 && /Unknown store API/.test(r.body.error), r.body);

r = await request('DELETE', '/connectivity/store/shop?site=' + SITE, undefined, shared);
check('undocumented delete is refused', r.status === 404, r.body);

// ---------------------------------------------------------------------------
// 4b. backfill images + links for products synced before those fields existed
// ---------------------------------------------------------------------------
const BACKFILL_PATH = 'artifacts/brandsinvent-599bb/users/shared/products';
await request('POST', '/docs?path=' + encodeURIComponent(BACKFILL_PATH), {
  id: 'backfill-1', data: { name: 'ABH', stock: 3, websiteProductId: '501' },
}, owner);

r = await request('POST', '/connectivity/backfill-media?site=' + SITE, {}, shared);
check('backfill is owner-gated', r.status === 403, r.body);

r = await request('POST', '/connectivity/backfill-media?site=' + SITE, {}, owner);
check('backfill reports what it filled in', r.status === 200 && r.body.updated === 1
  && r.body.images === 1 && r.body.links === 1, r.body);

r = await request('GET', '/docs?path=' + encodeURIComponent(BACKFILL_PATH) + '&id=backfill-1', undefined, owner);
const backfilled = r.body.doc.data;
check('backfill stores the thumbnail in the VPS document', backfilled.image === 'https://cdn.example.com/abh.jpg', backfilled);
check('backfill stores the website link for the dashboard and shared HTML',
  backfilled.websiteUrl === 'https://brandspoint.ae/products/abh-lip' && backfilled.websiteHandle === 'abh-lip', backfilled);
check('backfill stores the variant id for later stock writes', backfilled.websiteVariantId === '9001', backfilled);

r = await request('POST', '/connectivity/backfill-media?site=' + SITE, {}, owner);
check('a second backfill is a no-op', r.body.scanned === 0 && r.body.updated === 0, r.body);

// ---------------------------------------------------------------------------
// 4c. the live mirror pulls website changes into the workspace
// ---------------------------------------------------------------------------
r = await request('POST', '/connectivity/sync?site=' + SITE, {}, owner);
check('sync reports the mirrored product', r.status === 200 && r.body.updated >= 1, r.body);
check('sync applies the stock policy that keeps storefront tracking on',
  r.status === 200 && r.body.stockPolicy?.policy === 'track-inventory', r.body.stockPolicy);
check('OTACCOUNT stock overrides a drifted Shopify quantity',
  calls.some((c) => c.path === '/store/inventory/bulk-set'
    && Array.isArray(c.body?.items)
    && c.body.items.some((item) => item.variantId === '9001' && item.available === 3)),
  calls.filter((c) => c.path === '/store/inventory/bulk-set'));

r = await request('GET', '/docs?path=' + encodeURIComponent(BACKFILL_PATH) + '&id=backfill-1', undefined, owner);
const mirrored = r.body.doc.data;
check('a website rename reaches the workspace name', mirrored.name === 'ABH Cool Brown Lip Velvet', mirrored);
check('website cart/order quantity does not replace OTACCOUNT stock', Number(mirrored.stock) === 3, mirrored);
check('website price is still mirrored independently', Number(mirrored.price) === 100, mirrored);

// ---------------------------------------------------------------------------
// 4d. webhooks reach the workspace without waiting for the mirror
// ---------------------------------------------------------------------------
let event = applyShopifyStoreEvent({
  site: SITE,
  topic: 'products/update',
  payload: {
    id: 501, title: 'ABH Lip Velvet — Website Edit', handle: 'abh-lip', status: 'active',
    variants: [{ id: 9001, sku: 'ABH-CLB-LV', price: '111.00', inventory_quantity: 9, inventory_item_id: 777 }],
  },
});
check('a product webhook updates the workspace instantly', event.ok && event.updated === 1, event);
r = await request('GET', '/docs?path=' + encodeURIComponent(BACKFILL_PATH) + '&id=backfill-1', undefined, owner);
check('the webhook name is stored', r.body.doc.data.name === 'ABH Lip Velvet — Website Edit', r.body.doc.data);
check('a product webhook quantity is not copied into OTACCOUNT stock', Number(r.body.doc.data.stock) === 3, r.body.doc.data);
check('the webhook stores the inventory item for stock events', String(r.body.doc.data.websiteInventoryItemId) === '777', r.body.doc.data);

event = applyShopifyStoreEvent({
  site: SITE,
  topic: 'inventory_levels/update',
  payload: { inventory_item_id: 777, location_id: 1, available: 12 },
  meta: { locationCount: 1 },
});
check('an inventory webhook never changes OTACCOUNT stock', event.ok && event.skipped === 'stock-neutral-ordering', event);
r = await request('GET', '/docs?path=' + encodeURIComponent(BACKFILL_PATH) + '&id=backfill-1', undefined, owner);
check('the inventory webhook leaves OTACCOUNT stock unchanged', Number(r.body.doc.data.stock) === 3, r.body.doc.data);

event = applyShopifyOrder({
  site: SITE,
  payload: {
    id: 456789,
    order_number: 1001,
    created_at: '2026-12-07T14:00:00Z',
    customer: { first_name: 'Trial', last_name: 'Buyer' },
    line_items: [{ variant_id: 9001, sku: 'ABH-CLB-LV', title: 'ABH Lip Velvet', quantity: 1 }],
  },
});
check('a Shopify order creates a separate OTACCOUNT website order', event.ok && event.recorded === 1 && event.items === 1, event);
r = await request('GET', '/docs?path=' + encodeURIComponent('artifacts/brandsinvent-599bb/users/shared/salesVouchers') + '&id=shopify-456789', undefined, owner);
check('the order is stock-neutral and does not contain a stock deduction',
  r.status === 200 && r.body.doc.data.stockNeutral === true
  && r.body.doc.data.items[0].quantity === 1, r.body.doc.data);
r = await request('GET', '/docs?path=' + encodeURIComponent(BACKFILL_PATH) + '&id=backfill-1', undefined, owner);
check('recording the website order leaves product stock unchanged', Number(r.body.doc.data.stock) === 3, r.body.doc.data);

event = applyShopifyStoreEvent({ site: SITE, topic: 'products/delete', payload: { id: 501 } });
check('a delete webhook flags the row without erasing it', event.ok && event.updated === 1, event);
r = await request('GET', '/docs?path=' + encodeURIComponent(BACKFILL_PATH) + '&id=backfill-1', undefined, owner);
check('the deleted product is flagged and unlinked', r.body.doc.data.websiteMissing === true
  && r.body.doc.data.websiteProductId === null, r.body.doc.data);

// ---------------------------------------------------------------------------
// 4e. product names are stored exactly as entered, never re-cased or cut
// ---------------------------------------------------------------------------
const longProductName = 'Make up for ever Matte Velvet Skin Full coverage foundation new Generation matte life like full coverage  2.5 ml';
await request('POST', '/docs?path=' + encodeURIComponent(BACKFILL_PATH), {
  id: 'lower-name', data: { name: 'nars natural radiant longwear foundation 30 ml', stock: 1 },
}, owner);
r = await request('GET', '/docs?path=' + encodeURIComponent(BACKFILL_PATH) + '&id=lower-name', undefined, owner);
check('a lowercase product name is saved exactly as entered',
  r.body.doc.data.name === 'nars natural radiant longwear foundation 30 ml', r.body.doc.data);
await request('POST', '/docs?path=' + encodeURIComponent(BACKFILL_PATH), {
  id: 'long-name', data: { name: longProductName, stock: 1 },
}, owner);
r = await request('GET', '/docs?path=' + encodeURIComponent(BACKFILL_PATH) + '&id=long-name', undefined, owner);
check('a long product name is not shortened', r.body.doc.data.name === longProductName, r.body.doc.data);
check('brand casing is preserved when the brand is known',
  normaliseTest('ysl touche eclat blur primer 30 ml', 'YSL') === 'YSL Touche Eclat Blur Primer 30 ml');

// ---------------------------------------------------------------------------
// 5. the combo the UI uses: title + price + quantity in one save
// ---------------------------------------------------------------------------
const beforeCombo = calls.length;
r = await request('POST', '/connectivity/product?site=' + SITE, {
  productId: '501', variantId: '9001', title: 'ABH Lip Velvet', quantity: 4, price: '105.50',
}, owner);
const combo = calls.slice(beforeCombo).map((c) => c.method + ' ' + c.path);
check('combo writes title, price and quantity', r.status === 200
  && r.body.applied.includes('title') && r.body.applied.includes('price') && r.body.applied.includes('quantity'), r.body);
check('combo uses the catalogue routes', combo.includes('PUT /store/products/501')
  && combo.includes('PUT /store/variants/9001') && combo.includes('POST /store/inventory/set'), combo);
check('combo sends the price as a Shopify string', calls.find((c) => c.path === '/store/variants/9001' && c.method === 'PUT')?.body.price === '105.50');

r = await request('POST', '/connectivity/product?site=' + SITE, { productId: '501', variantId: '9001' }, owner);
check('combo with nothing to change is rejected', r.status === 400, r.body);

r = await request('POST', '/connectivity/product?site=' + SITE, { productId: '501', variantId: '9001', quantity: -3 }, owner);
check('negative quantity is rejected before Shopify', r.status === 400, r.body);

// ---------------------------------------------------------------------------
// 4b. a second provisioned shop is allowed, keyed by its own site
// ---------------------------------------------------------------------------
r = await request('POST', '/auth/anon?site=brandloversofficialpk.com', {});
const brandlovers = { 'x-ot-token': r.body.token, 'x-ot-site': 'brandloversofficialpk.com' };
r = await request('GET', '/connectivity/apis?site=brandloversofficialpk.com', undefined, brandlovers);
check('a second provisioned shop is allowed', r.status === 200 && r.body.ok === true, r.body);
check('its calls carry its own shop key',
  calls.some((c) => c.path === '/store/capabilities' && c.store === 'brandloversofficialpk.com'),
  calls.filter((c) => c.path === '/store/capabilities'));

// ---------------------------------------------------------------------------
// 5. another site fails closed
// ---------------------------------------------------------------------------
r = await request('POST', '/auth/anon?site=anotherstore.pk', {});
const other = { 'x-ot-token': r.body.token, 'x-ot-site': 'anotherstore.pk' };
r = await request('GET', '/connectivity/store/products?site=anotherstore.pk', undefined, other);
check('a site without a provisioned agent is refused', r.status === 409, r.body);
check('the refusal carries setup guidance for the UI',
  Array.isArray(r.body.steps) && r.body.steps.length > 0
    && Array.isArray(r.body.configuredStores) && r.body.configuredStores.includes(SITE), r.body);
r = await request('GET', '/binding?site=anotherstore.pk');
check('an unprovisioned site is not auto-connected', r.status === 200 && r.body.binding.connected === false);

// ---------------------------------------------------------------------------
console.log('\n' + '='.repeat(70));
let failed = 0;
for (const [ok, label, extra] of results) {
  if (!ok) { failed++; console.log('❌ ' + label + (extra === undefined ? '' : ' → ' + JSON.stringify(extra))); }
  else console.log('✅ ' + label);
}
console.log('='.repeat(70));
console.log(`${results.length - failed}/${results.length} checks passed`);
await new Promise((resolve) => srv.close(resolve));
await new Promise((resolve) => stub.close(resolve));
process.exit(failed === 0 ? 0 : 1);

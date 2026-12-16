// ============================================================================
// 🛒 STORE API PROVIDER — contract test (no network, no credentials)
// ============================================================================
// Replaces global fetch for https://shop.example.com only, so the Shopify
// implementation is exercised end-to-end: URL building, payload whitelists,
// money formatting, inventory-item lookup, 429 retry, and the validation that
// stops a bad number before it can reach a real shop.
//
//   node scripts/store-api-contract-test.mjs
// ============================================================================
import express from 'express';
import { createStoreApi } from '../brandspoint-agent/storeApi.mjs';

process.env.SHOPIFY_STORE_URL = 'shop.example.com';
process.env.SHOPIFY_ACCESS_TOKEN = 'test-token';

const results = [];
const check = (label, cond, extra) => results.push([!!cond, label, extra]);
const realFetch = globalThis.fetch;
const shopifyCalls = [];
let throttleOnce = true;

const fixture = (pathName) => {
  if (pathName === 'shop.json') {
    return { shop: { id: 1, name: 'Brands Point', domain: 'brandspoint.ae', currency: 'AED', iana_timezone: 'Asia/Dubai' } };
  }
  if (pathName === 'oauth/access_scopes.json') {
    return { access_scopes: [{ handle: 'read_products' }, { handle: 'write_inventory' }] };
  }
  if (pathName === 'locations.json') {
    return { locations: [{ id: 1, name: 'Main Warehouse', active: true, city: 'Dubai', country_code: 'AE' }] };
  }
  if (pathName === 'products.json') {
    return {
      products: [{
        id: 501, title: 'ABH Cool Brown Lip Velvet', handle: 'abh-lip', status: 'active', vendor: 'Brands Point',
        product_type: 'Lipstick', tags: 'lip, brown',
        images: [{ id: 77, src: 'https://cdn.example.com/lip.webp', alt: 'Lip', position: 1 }],
        variants: [{ id: 9001, product_id: 501, sku: 'ABH-CLB-LV', barcode: '689304151030', price: '100.00', compare_at_price: '120.00', inventory_item_id: 777, inventory_quantity: 7, inventory_management: null, inventory_policy: 'deny' }],
      }],
    };
  }
  if (pathName === 'products/501.json') {
    return { product: { id: 501, title: 'Updated title', variants: [{ id: 9001 }] } };
  }
  if (pathName === 'variants/9001.json') {
    return { variant: { id: 9001, product_id: 501, inventory_item_id: 777, price: '105.50' } };
  }
  if (pathName === 'products/501/variants.json') {
    return { variants: [{ id: 9001, inventory_item_id: 777 }] };
  }
  if (pathName === 'inventory_levels.json') {
    return { inventory_levels: [{ inventory_item_id: 777, location_id: 1, available: 7 }] };
  }
  if (pathName === 'inventory_levels/set.json') {
    return { inventory_level: { inventory_item_id: 777, location_id: 1, available: 3 } };
  }
  if (pathName === 'inventory_levels/adjust.json') {
    return { inventory_level: { inventory_item_id: 777, location_id: 1, available: 9 } };
  }
  if (pathName === 'customers.json') return { customers: [{ id: 5, email: 'a@b.c' }] };
  if (pathName === 'orders.json') return { orders: [{ id: 9, name: '#1001' }] };
  if (pathName === 'custom_collections.json') return { custom_collections: [{ id: 3, title: 'Lips' }] };
  if (pathName === 'smart_collections.json') return { smart_collections: [] };
  return null;
};

globalThis.fetch = async (input, init = {}) => {
  const url = new URL(String(input));
  if (url.hostname !== 'shop.example.com') return realFetch(input, init);
  const pathName = url.pathname.replace(/^\/admin\/api\/[^/]+\//, '');
  const body = init.body ? JSON.parse(init.body) : undefined;
  shopifyCalls.push({ method: init.method || 'GET', pathName, search: url.search, body, token: init.headers?.['X-Shopify-Access-Token'] });

  if (pathName === 'products.json' && url.searchParams.get('limit') === '1') {
    if (throttleOnce) {
      throttleOnce = false;
      return new Response(JSON.stringify({ errors: 'Throttled' }), { status: 429, headers: { 'retry-after': '0' } });
    }
  }
  const data = fixture(pathName);
  if (!data) return new Response(JSON.stringify({ errors: 'not found' }), { status: 404 });
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { 'content-type': 'application/json', 'x-shopify-shop-api-call-limit': '2/40' },
  });
};

// ---------------------------------------------------------------------------
const app = express();
app.use(express.json());
app.use('/api/store', createStoreApi({
  getConfig: () => ({
    SHOPIFY_STORE_URL: process.env.SHOPIFY_STORE_URL,
    SHOPIFY_ACCESS_TOKEN: process.env.SHOPIFY_ACCESS_TOKEN,
  }),
}));
const BASE = await new Promise((resolve) => {
  globalThis.__storeApiSrv = app.listen(0, () => resolve('http://127.0.0.1:' + globalThis.__storeApiSrv.address().port));
});

const call = async (method, pathName, body) => {
  const response = await realFetch(BASE + '/api/store' + pathName, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: await response.json().catch(() => null) };
};

// ---------------------------------------------------------------------------
let r = await call('GET', '/apis');
check('catalogue is served by the provider', r.status === 200 && r.body.apis.length > 20 && r.body.provider.id === 'shopify', r.body.counts);

r = await call('GET', '/capabilities');
check('capabilities report scopes and locations', r.status === 200
  && r.body.scopes.includes('write_inventory') && r.body.locations[0].id === '1', r.body);

r = await call('GET', '/products?limit=50');
check('products are mapped to the OTACCOUNT shape', r.status === 200
  && r.body.products[0].variants[0].inventoryItemId === '777'
  && r.body.products[0].variants[0].quantity === 7
  && r.body.products[0].image === 'https://cdn.example.com/lip.webp', r.body.products?.[0]);

r = await call('GET', '/products?limit=1');
check('429 is retried instead of failing the read', r.status === 200 && r.body.products.length === 1
  && shopifyCalls.filter((c) => c.pathName === 'products.json' && c.search.includes('limit=1')).length === 2, r.status);

r = await call('PUT', '/variants/9001', { price: '105.5', compareAtPrice: null });
const variantPut = shopifyCalls.find((c) => c.pathName === 'variants/9001.json' && c.method === 'PUT');
check('variant price is formatted and sent', r.status === 200 && variantPut.body.variant.price === '105.50', variantPut.body);
check('compact camelCase compare-at price is accepted', variantPut.body.variant.compare_at_price === null, variantPut.body);

r = await call('PUT', '/variants/9001', { price: 'free' });
check('a non-numeric price is refused before Shopify', r.status === 400 && /price must be/.test(r.body.error), r.body);

r = await call('PUT', '/variants/abc', { price: '10.00' });
check('a non-numeric id is refused before Shopify', r.status === 400 && /numeric id/.test(r.body.error), r.body);

r = await call('POST', '/stock-policy/no-order-deductions');
const trackingOn = shopifyCalls.find((c) => c.pathName === 'variants/9001.json'
  && c.method === 'PUT' && c.body?.variant?.inventory_management === 'shopify');
check('stock policy keeps inventory tracking on so the storefront shows stock',
  r.status === 200 && r.body.policy === 'track-inventory' && r.body.updated === 1
  && trackingOn, r.body);

r = await call('POST', '/inventory/set', { variantId: '9001', available: 3 });
const setCall = shopifyCalls.filter((c) => c.pathName === 'inventory_levels/set.json').pop();
check('inventory set resolves the item and location', r.status === 200
  && setCall.body.inventory_item_id === 777 && setCall.body.location_id === 1 && setCall.body.available === 3, setCall.body);
check('set returns the level the UI can display', r.body.level.available === 3 && r.body.level.locationId === '1', r.body.level);

r = await call('POST', '/inventory/adjust', { inventoryItemId: '777', locationId: '1', availableAdjustment: -2 });
const adjustCall = shopifyCalls.filter((c) => c.pathName === 'inventory_levels/adjust.json').pop();
check('inventory adjust sends a signed delta', r.status === 200 && adjustCall.body.available_adjustment === -2, adjustCall.body);

r = await call('POST', '/inventory/bulk-set', { items: [
  { variantId: '9001', available: 5 },
  { inventoryItemId: '777', available: -1 },
] });
check('bulk-set reports per-row outcomes', r.status === 200 && r.body.updated === 1 && r.body.failed === 1, r.body);

r = await call('POST', '/inventory/set', { variantId: '9001', available: 1.5 });
check('fractional stock is refused', r.status === 400, r.body);

r = await call('PUT', '/products/501', { title: 'Updated title' });
const productPut = shopifyCalls.find((c) => c.pathName === 'products/501.json' && c.method === 'PUT');
check('product update sends a whitelisted payload', r.status === 200 && productPut.body.product.title === 'Updated title'
  && productPut.body.product.price === undefined, productPut.body);

r = await call('POST', '/products', { title: '' });
check('creating a product without a title is refused', r.status === 400, r.body);

r = await call('GET', '/customers');
check('customers are proxied', r.status === 200 && r.body.customers.length === 1);
r = await call('GET', '/orders');
check('orders are read-only and proxied', r.status === 200 && r.body.orders[0].id === 9);
r = await call('GET', '/collections');
check('collections combine custom and smart', r.status === 200 && r.body.collections[0].type === 'custom');

r = await call('GET', '/webhooks');
check('undocumented routes answer 404 with the hint', r.status === 404 && /full catalogue/.test(r.body.hint), r.body);

process.env.SHOPIFY_ACCESS_TOKEN = '';
const missingConfig = express();
missingConfig.use(express.json());
missingConfig.use('/api/store', createStoreApi({ getConfig: () => ({ SHOPIFY_STORE_URL: 'shop.example.com', SHOPIFY_ACCESS_TOKEN: '' }) }));
const BASE2 = await new Promise((resolve) => {
  globalThis.__storeApiSrv2 = missingConfig.listen(0, () => resolve('http://127.0.0.1:' + globalThis.__storeApiSrv2.address().port));
});
const noCred = await realFetch(BASE2 + '/api/store/products');
check('missing credentials are reported clearly', noCred.status === 400 && /not configured/.test((await noCred.json()).error));

// ---------------------------------------------------------------------------
console.log('\n' + '='.repeat(70));
let failed = 0;
for (const [ok, label, extra] of results) {
  if (!ok) { failed++; console.log('❌ ' + label + (extra === undefined ? '' : ' → ' + JSON.stringify(extra))); }
  else console.log('✅ ' + label);
}
console.log('='.repeat(70));
console.log(`${results.length - failed}/${results.length} checks passed`);
await new Promise((resolve) => globalThis.__storeApiSrv.close(resolve));
await new Promise((resolve) => globalThis.__storeApiSrv2.close(resolve));
process.exit(failed === 0 ? 0 : 1);

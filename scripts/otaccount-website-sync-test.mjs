// ============================================================================
// 🔗 WEBSITE SYNC — contract test
// ============================================================================
//   node scripts/otaccount-website-sync-test.mjs
//
// The helper is exercised with a fake OTACCOUNT datasource and a fake
// window.OT.connectivity, so it proves what is sent to the website without a
// live shop:
//   * purchases/sales send the ABSOLUTE stock after the write
//   * name and price go through the same call
//   * unlinked products never touch the network
//   * a product without a variant id is resolved once and cached
// ============================================================================
globalThis.window = globalThis;

const calls = { update: [], store: [] };
const cached = [];
const db = new Map([
  ['p1', { id: 'p1', name: 'ABH Lip', stock: 5, price: 100, websiteProductId: '501', websiteVariantId: '9001' }],
  ['p2', { id: 'p2', name: 'Local only', stock: 2 }],
  ['p3', { id: 'p3', name: 'No variant cached', stock: 1, websiteProductId: '502' }],
  ['p4', { id: 'p4', name: 'Fails', stock: 9, websiteProductId: '503', websiteVariantId: '9003' }],
]);

globalThis.OT = {
  connectivity: {
    updateProduct: async (body) => {
      if (body.productId === '503') {
        const error = new Error('Shopify said no');
        error.status = 500;
        throw error;
      }
      calls.update.push(body);
      return { ok: true };
    },
    store: async (path) => {
      calls.store.push(path);
      if (path.includes('502')) return { product: { variants: [{ id: '7777' }] } };
      return { product: { variants: [] } };
    },
  },
};

const { pushLocalProducts, pushProduct, syncNote, matchLocalToWebsite, linkLocalProducts, summarisePush, createWebsiteProduct, syncWebsiteProductImages } = await import('../otaccount-ui/src/connectivity/syncToWebsite.js');

const deps = {
  readProduct: async (id) => (db.has(id) ? { ...db.get(id) } : null),
  cacheVariant: (id, variantId) => cached.push([id, variantId]),
};

const results = [];
const check = (label, cond, extra) => results.push([!!cond, label, extra]);

// ---------------------------------------------------------------------------
// 1. stock after a purchase / sale
// ---------------------------------------------------------------------------
let outcome = await pushLocalProducts({
  appId: 'brandsinvent-599bb', scope: 'u-1', productIds: ['p1', 'p2', 'p3'], fields: ['stock'], deps,
});

check('linked product sends absolute stock', calls.update[0].productId === '501'
  && calls.update[0].variantId === '9001' && calls.update[0].quantity === 5, calls.update[0]);
check('unlinked product is skipped', !calls.update.some((c) => c.productId === 'p2'));
check('missing variant id is resolved through the store API', calls.store[0] === 'products/502', calls.store);
check('resolved variant is cached on the product', cached.some(([id, variant]) => id === 'p3' && variant === '7777'), cached);
check('resolved product is still written', calls.update.some((c) => c.productId === '502' && c.quantity === 1));
check('summary counts updates and skips', outcome.updated.length === 2 && outcome.skipped.length === 1, outcome);

// Sending stock twice must be identical (absolute, not a delta).
const before = calls.update.length;
await pushLocalProducts({ appId: 'x', scope: 's', productIds: ['p1'], fields: ['stock'], deps });
const resent = calls.update[calls.update.length - 1];
check('replaying a sync sends the same absolute value', calls.update.length === before + 1 && resent.quantity === 5, resent);

// ---------------------------------------------------------------------------
// 2. name and price
// ---------------------------------------------------------------------------
calls.update.length = 0;
db.set('p1', { ...db.get('p1'), name: 'ABH Lip Renamed', price: 105.5 });
outcome = await pushLocalProducts({ appId: 'x', scope: 's', productIds: ['p1'], fields: ['name', 'price'], deps });
const renamed = calls.update[0];
check('name is sent as the Shopify title', renamed.title === 'ABH Lip Renamed', renamed);
check('price is formatted for Shopify', renamed.price === '105.50', renamed);
check('name/price sync does not send a stray quantity', renamed.quantity === undefined, renamed);

// ---------------------------------------------------------------------------
// 3. failures and skips
// ---------------------------------------------------------------------------
calls.update.length = 0;
outcome = await pushLocalProducts({ appId: 'x', scope: 's', productIds: ['p4'], fields: ['stock'], deps });
check('a store failure is reported, not hidden', outcome.failed.length === 1 && /Shopify said no/.test(outcome.failed[0].error), outcome);

globalThis.OT.connectivity.updateProduct = async () => {
  const error = new Error('Connect the Shopify AI Brands Agent first.');
  error.status = 409;
  throw error;
};
outcome = await pushLocalProducts({ appId: 'x', scope: 's', productIds: ['p1'], fields: ['stock'], deps });
check('an unconnected site is skipped quietly', outcome.skipped.length === 1 && outcome.failed.length === 0, outcome);

delete globalThis.OT.connectivity.updateProduct;
const skipped = await pushProduct({ id: 'p1', name: 'x', websiteProductId: '501' }, { stock: 1 }, { deps });
check('no connectivity helper means no request', skipped.status === 'skipped', skipped);

// ---------------------------------------------------------------------------
// 4. UI note
// ---------------------------------------------------------------------------
check('sync note names the website update', syncNote({ updated: ['a'], skipped: [], failed: [] }).includes('1 updated on website'));
check('sync note explains failures', syncNote({ updated: [], skipped: [], failed: [{ error: 'boom' }] }).includes('boom'));
check('sync note is empty when nothing happened', syncNote({ updated: [], skipped: ['a'], failed: [] }) === '');

// ---------------------------------------------------------------------------
// 5. restored backups: link by SKU or name, then count what a push would do
// ---------------------------------------------------------------------------
const catalogue = [
  { id: '501', variantId: '9001', title: 'ABH Cool Brown Lip Velvet', sku: 'ABH-CLB-LV', handle: 'abh-lip', image: 'https://cdn/abh.jpg', quantity: 3 },
  { id: '502', variantId: '9002', title: 'Amika Perk Up Dry Shampoo', sku: 'AMK-1', handle: 'amika', quantity: 1 },
];
const restored = [
  { id: 'r1', name: 'something else entirely', sku: 'abh-clb-lv', stock: 12 },
  { id: 'r2', name: 'Amika Perk Up Dry Shampoo', stock: 4 },
  { id: 'r3', name: 'Not on the website', stock: 7 },
  { id: 'r4', name: 'Already linked', stock: 9, websiteProductId: '999' },
];
const matched = matchLocalToWebsite(restored, catalogue, 'https://brandspoint.ae');
check('SKU links a restored product to the live one', matched.links.some((link) => link.id === 'r1'
  && link.patch.websiteProductId === '501' && link.patch.websiteVariantId === '9001'), matched.links);
check('exact name links when there is no SKU', matched.links.some((link) => link.id === 'r2'
  && link.patch.websiteProductId === '502'), matched.links);
check('linked products are never re-linked', !matched.links.some((link) => link.id === 'r4'));
check('unknown items stay unmatched for the Solution Centre', matched.unmatched.length === 1
  && matched.unmatched[0].id === 'r3', matched.unmatched.map((p) => p.id));
check('the website link and image are stored', matched.links.find((link) => link.id === 'r1').patch.websiteUrl
  === 'https://brandspoint.ae/products/abh-lip'
  && matched.links.find((link) => link.id === 'r1').patch.image === 'https://cdn/abh.jpg');

const written = [];
const linkResult = await linkLocalProducts({
  appId: 'app', scope: 'u', localProducts: restored, websiteProducts: catalogue, siteBase: 'https://brandspoint.ae',
  deps: { writeProduct: async (id, patch) => { written.push({ id, patch }); } },
});
check('linking writes only the matched products', linkResult.linked.length === 2 && written.length === 2, written);

const summary = summarisePush([
  ...written.map((row, index) => ({ id: index, websiteProductId: row.patch.websiteProductId, stock: 12 })),
  { id: 'x', name: 'Unlinked', stock: 7 },
]);
check('push summary counts products and units before writing', summary.linked === 2 && summary.unlinked === 1
  && summary.linkedStock === 24 && summary.unlinkedStock === 7, summary);

// ---------------------------------------------------------------------------
// 6. creating a product with images, and later image edits
// ---------------------------------------------------------------------------
const imageCalls = [];
let websiteImages = [];
let nextImageId = 3;
globalThis.OT.connectivity.updateProduct = async () => ({ ok: true });
globalThis.OT.connectivity.setStock = async (payload) => {
  imageCalls.push({ kind: 'stock', ...payload });
  return { ok: true, level: { available: payload.available } };
};
globalThis.OT.connectivity.store = async (path, { method = 'GET', body } = {}) => {
  imageCalls.push({ kind: 'store', path, method, body });
  if (path === 'products' && method === 'POST') {
    websiteImages = [
      { id: '1', src: 'https://cdn.example.com/a.jpg', alt: body.title, position: 1 },
      { id: '2', src: 'https://cdn.example.com/b.jpg', alt: body.title, position: 2 },
    ];
    return { ok: true, product: { id: '601', handle: 'new-product', variants: [{ id: '9101' }], images: websiteImages } };
  }
  if (path === 'products/601' && method === 'GET') return { ok: true, product: { id: '601', images: websiteImages } };
  if (path === 'products/601/images' && method === 'POST') {
    const image = { id: String(nextImageId++), src: `https://cdn.example.com/${imageCalls.length}.jpg`, alt: body.image.alt || '' };
    websiteImages.push(image);
    return { ok: true, image };
  }
  if (path.startsWith('products/601/images/') && method === 'DELETE') {
    const id = path.split('/').pop();
    websiteImages = websiteImages.filter((image) => image.id !== id);
    return { ok: true, deleted: true, imageId: id };
  }
  return { ok: true };
};

const created = await createWebsiteProduct({
  name: 'Test Product With Images',
  price: '99.5',
  stock: 4,
  images: [
    { attachment: 'BASE64A', filename: 'a.jpg', alt: '' },
    { attachment: 'data:image/jpeg;base64,BASE64B', filename: 'b.jpg', alt: '' },
  ],
});
const createCall = imageCalls.find((c) => c.kind === 'store' && c.path === 'products' && c.method === 'POST');
check('create sends every image to the website', created.linked && Array.isArray(createCall.body.images)
  && createCall.body.images.length === 2 && createCall.body.images[0].attachment === 'BASE64A'
  && createCall.body.images[1].attachment === 'BASE64B', createCall?.body);
check('create turns inventory tracking on', createCall.body.variants[0].inventory_management === 'shopify');
check('create sets the starting stock right away', imageCalls.some((c) => c.kind === 'stock'
  && c.variantId === '9101' && c.available === 4));
check('create returns the website images', created.image === 'https://cdn.example.com/a.jpg'
  && created.images.length === 2, created);

const syncOut = await syncWebsiteProductImages(
  { id: 'p9', name: 'Test Product With Images', websiteProductId: '601' },
  {
    add: [{ attachment: 'BASE64C', filename: 'c.jpg', alt: '' }],
    remove: [{ src: 'https://cdn.example.com/a.jpg' }],
  },
);
check('editing uploads the new image', syncOut.uploaded.length === 1 && imageCalls.some((c) => c.kind === 'store'
  && c.path === 'products/601/images' && c.method === 'POST' && c.body.image.attachment === 'BASE64C'), imageCalls);
check('editing deletes the removed image by its website id', syncOut.deleted.includes('1')
  && imageCalls.some((c) => c.kind === 'store' && c.method === 'DELETE' && c.path === 'products/601/images/1'), syncOut);
check('editing returns the final website image list', syncOut.read === true && syncOut.images.length === 2
  && syncOut.images.some((image) => image.src === 'https://cdn.example.com/b.jpg')
  && syncOut.images.some((image) => image.id === '3'), syncOut.images);

const unlinkedImages = await syncWebsiteProductImages({ id: 'p10', name: 'Local only' }, { add: [{ attachment: 'X' }] });
check('an unlinked product skips website image edits', unlinkedImages.skipped === true && unlinkedImages.uploaded.length === 0, unlinkedImages);

// ---------------------------------------------------------------------------
console.log('\n' + '='.repeat(70));
let failed = 0;
for (const [ok, label, extra] of results) {
  if (!ok) { failed += 1; console.log('❌ ' + label + (extra === undefined ? '' : ' → ' + JSON.stringify(extra))); }
  else console.log('✅ ' + label);
}
console.log('='.repeat(70));
console.log(`${results.length - failed}/${results.length} checks passed`);
process.exit(failed === 0 ? 0 : 1);

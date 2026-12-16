// ============================================================================
// 🔁 INVENTORY SYNC — pure-function contract test
// ============================================================================
// No browser, no network, no Firebase: only parsing, matching and the document
// shapes that the Stage 3 flow writes into OTACCOUNT.
//
//   node scripts/otaccount-inventory-sync-test.mjs
// ============================================================================
import {
  analyseRows, buildImportDocs, buildWebsiteProductPayload, buildWebsiteSeedDocs, cleanName, cleanSku,
  compareInventories, normaliseSiteBase, openingInvoice, parseDelimited, rowsFromMatrix, solutionRecord, toNumber, websiteUrlFor,
} from '../otaccount-ui/src/connectivity/inventorySync.js';

const results = [];
const check = (label, cond, extra) => results.push([!!cond, label, extra]);

const APPID = 'brandsinvent-599bb';
const SCOPE = 'shared';
const PRODUCTS = `artifacts/${APPID}/users/${SCOPE}/products`;
const INVOICES = `artifacts/${APPID}/users/${SCOPE}/purchaseInvoices`;

// ---------------------------------------------------------------------------
// 1. file parsing
// ---------------------------------------------------------------------------
const csv = '\uFEFFProduct Name,SKU,Quantity,Price\n'
  + '"Lipstick, Brown",ABH-1,5,"AED 100.00"\n'
  + '"Multi\nline",SKU-2,0,12\n';
const matrix = parseDelimited(csv);
check('quoted commas stay inside one cell', matrix[1][0] === 'Lipstick, Brown', matrix[1]);
check('quoted newlines stay inside one cell', matrix[2][0] === 'Multi\nline', matrix[2][0]);
check('BOM is stripped from the first header', matrix[0][0] === 'Product Name');

let rows = rowsFromMatrix(matrix);
check('header aliases map name/sku/qty/price', rows.length === 2
  && rows[0].name === 'Lipstick, Brown' && rows[0].sku === 'ABH-1'
  && rows[0].qty === 5 && rows[0].price === 100, rows[0]);
check('currency text is parsed out of a price', rows[0].price === 100 && toNumber('1,234.50') === 1234.5);

check('semicolon files are detected', parseDelimited('a;b;c\nProduct;X;1')[1][0] === 'Product');
check('tab files are detected', parseDelimited('name\tqty\nProduct\t3')[1][1] === '3');

// ---------------------------------------------------------------------------
// 2. matching
// ---------------------------------------------------------------------------
const website = [
  { id: '501', variantId: '9001', title: 'ABH Cool Brown Lip Velvet - Velvety Matte Liquid Lipstick', sku: 'ABH-CLB-LV', handle: 'abh-lip', quantity: 3, price: '100.00' },
  { id: '502', variantId: '9002', title: 'Amika Perk Up Dry Shampoo', sku: 'AMK-1', handle: 'amika-perk-up', quantity: 1, price: '80.00' },
];
const analysed = analyseRows([
  { name: 'Whatever the file calls it', sku: 'abh-clb-lv', qty: 9, price: 100 },
  { name: 'Amika Perk Up Dry Shampoo', sku: '', qty: 2, price: null },
  { name: 'ABH Cool Brown Lip Velvet Lipstick', sku: '', qty: 4, price: null },
  { name: 'Unrelated Widget', sku: 'W-1', qty: 1, price: null },
  { name: 'Lipstick', sku: 'ABH-CLB-LV', qty: 1, price: null },
  { name: 'Broken row', sku: 'BAD-1', qty: 'abc', price: null },
], website);

check('SKU match wins (case-insensitive)', analysed[0].status === 'matched' && analysed[0].matchType === 'sku' && analysed[0].websiteMatch.id === '501', analysed[0]);
check('exact name match', analysed[1].status === 'matched' && analysed[1].matchType === 'name' && analysed[1].websiteMatch.id === '502', analysed[1]);
check('close name becomes fuzzy, not silent', analysed[2].status === 'fuzzy' && analysed[2].websiteMatch.id === '501', analysed[2]);
check('nothing similar becomes missing', analysed[3].status === 'missing' && analysed[3].websiteMatch === null, analysed[3]);
check('repeated SKU becomes duplicate and points at the first row', analysed[4].status === 'duplicate' && analysed[4].duplicateOf === 0, analysed[4]);
check('bad quantity becomes invalid', analysed[5].status === 'invalid', analysed[5]);

// ---------------------------------------------------------------------------
// 3. Fetch & Save documents
// ---------------------------------------------------------------------------
const existingLocal = [{ id: 'local-1', name: 'Amika Perk Up Dry Shampoo', sku: 'AMK-1', stock: 40 }];
const seed = buildWebsiteSeedDocs({
  websiteProducts: [
    { id: '501', variantId: '9001', title: 'ABH Lip', sku: 'ABH-CLB-LV', handle: 'abh-lip', image: 'https://cdn.example.com/abh.jpg', quantity: 3, price: '100.00' },
    { id: '502', variantId: '9002', title: 'Amika Perk Up Dry Shampoo', sku: 'AMK-1', handle: 'amika-perk-up', quantity: 1, price: '80.00' },
    { id: '503', variantId: '9003', title: 'Zero Stock Item', sku: 'Z-1', handle: 'zero-stock', quantity: 0, price: '10.00' },
    { id: '504', variantId: '9004', title: 'Second In Stock', sku: 'S-2', handle: 'second-in-stock', quantity: 2, price: '20.00' },
  ],
  localProducts: existingLocal,
  appId: APPID, scope: SCOPE, date: '2026-01-15', createInvoices: true, actor: 'owner@example.com',
  siteBase: 'https://brandspoint.ae',
});

const seedProducts = seed.docs.filter((d) => d.path === PRODUCTS);
const seedInvoices = seed.docs.filter((d) => d.path === INVOICES);
check('fetch & save skips items already in OTACCOUNT', seed.skipped === 1 && seedProducts.length === 3, { seed });
check('zero-stock item is saved as an item', seedProducts.some((d) => d.id === 'web-503' && d.data.stock === 0));
check('zero-stock item gets no purchase voucher', !seedInvoices.some((d) => d.id.includes('web-503')), seedInvoices.map((d) => d.id));
check('in-stock items get one voucher each', seedInvoices.length === 2 && seed.invoices === 2, seedInvoices.map((d) => d.id));
check('every opening voucher uses the selected date', seedInvoices.every((d) => d.data.date === '2026-01-15' && d.data.refNo === 'OPENING-2026-01-15'));
check('voucher line points at the new product id and quantity', seedInvoices.find((d) => d.id.includes('web-501'))
  ?.data.items[0].productId === 'web-501' && seedInvoices.find((d) => d.id.includes('web-501')).data.items[0].quantity === 3);
check('website ids are stored for later syncs', seedProducts.find((d) => d.id === 'web-501').data.websiteVariantId === '9001');
check('website product link is stored for the dashboard button', seedProducts.find((d) => d.id === 'web-501').data.websiteUrl === 'https://brandspoint.ae/products/abh-lip'
  && seedProducts.find((d) => d.id === 'web-501').data.websiteHandle === 'abh-lip');
check('website thumbnail is stored for the shared cards', seedProducts.find((d) => d.id === 'web-501').data.image === 'https://cdn.example.com/abh.jpg');

const invoice = openingInvoice({ date: '2026-01-15', productId: 'p1', quantity: 2, actor: 'owner' });
check('invoice matches the app shape', invoice.status === 'Created' && invoice.editCount === 0
  && invoice.items[0].productId === 'p1' && invoice.items[0].quantity === 2, invoice);

// ---------------------------------------------------------------------------
// 4. upload documents
// ---------------------------------------------------------------------------
const importable = analyseRows([
  { name: 'ABH Cool Brown Lip Velvet', sku: 'ABH-CLB-LV', qty: 5, price: 105 },
  { name: 'New Counting Item', sku: 'NEW-1', qty: 7, price: 12.5 },
  { name: 'New Counting Item', sku: 'NEW-1', qty: 7, price: 12.5 },
  { name: 'Bad', sku: 'BAD', qty: null, price: null },
], website);
const built = buildImportDocs({
  rows: importable, localProducts: [{ id: 'local-abh', name: 'ABH Cool Brown', sku: 'ABH-CLB-LV', stock: 1 }],
  appId: APPID, scope: SCOPE, date: '2026-01-15', createInvoices: true, actor: 'owner', siteBase: 'https://brandspoint.ae',
});
const builtProducts = built.docs.filter((d) => d.path === PRODUCTS);
const builtInvoices = built.docs.filter((d) => d.path === INVOICES);
check('upload updates an existing item instead of duplicating it', builtProducts.some((d) => d.id === 'local-abh' && d.data.stock === 5) && built.updated === 1, builtProducts);
check('upload creates a new item for unmatched rows', builtProducts.some((d) => d.id === 'imp-new-1' && d.data.stock === 7), builtProducts.map((d) => d.id));
check('duplicate and invalid rows are not imported', builtProducts.length === 2, builtProducts.map((d) => d.id));
check('only new in-stock rows get an opening voucher', builtInvoices.length === 1 && builtInvoices[0].id.startsWith('open-imp-new-1'), builtInvoices.map((d) => d.id));
check('uploaded doc links the website product', builtProducts.find((d) => d.id === 'local-abh').data.websiteProductId === '501');
check('uploaded doc stores the link for the dashboard button', builtProducts.find((d) => d.id === 'local-abh').data.websiteUrl === 'https://brandspoint.ae/products/abh-lip');

// Renaming an uploaded row (usually from the cosmetics database) must update the
// same local product, not create a second one under the corrected name.
const renamedImport = buildImportDocs({
  rows: analyseRows([
    { name: 'Amika Perk Up Dry Shampoo 250ml', sourceName: 'Amika Perk Up Dry Shampoo', sku: '', qty: 6, price: null },
  ], website).map((row) => ({ ...row, sourceName: row.sourceName })),
  localProducts: [{ id: 'local-amika', name: 'Amika Perk Up Dry Shampoo', stock: 2 }],
  appId: APPID, scope: SCOPE, date: '2026-01-15', createInvoices: false, actor: 'owner', siteBase: 'https://brandspoint.ae',
});
const renamedProduct = renamedImport.docs.find((d) => d.path === PRODUCTS);
check('a renamed row updates the item it came from', renamedProduct?.id === 'local-amika'
  && renamedProduct.data.name === 'Amika Perk Up Dry Shampoo 250ml' && renamedImport.updated === 1, renamedImport);
check('link helper tolerates bare domains', normaliseSiteBase('brandspoint.ae') === 'https://brandspoint.ae'
  && websiteUrlFor('https://brandspoint.ae/', { handle: 'a b' }) === 'https://brandspoint.ae/products/a%20b');

const solution = solutionRecord(analysed[3], 'missing');
check('solution record keeps everything needed to decide', solution.reason === 'missing'
  && solution.name === 'Unrelated Widget' && solution.qty === 1 && solution.status === 'open', solution);
check('normalisers are stable', cleanSku(' abh-clb-lv ') === 'ABH-CLB-LV' && cleanName('ABH &amp; Co. — Lip') === 'abh and co lip');

// ---------------------------------------------------------------------------
// 5. new product payload for the Solution Centre
// ---------------------------------------------------------------------------
const createPayload = buildWebsiteProductPayload({
  title: 'ABH Lip', sku: 'ABH-1', barcode: '123', price: '105.5',
  descriptionHtml: '<p>Hi</p>', vendor: 'Brands Point', productType: 'Lipstick',
  tags: ['lip', 'new'], imageUrl: 'https://cdn.example.com/lip.jpg',
});
check('new product payload carries title, SKU and price', createPayload.title === 'ABH Lip'
  && createPayload.variants[0].sku === 'ABH-1' && createPayload.variants[0].barcode === '123'
  && createPayload.variants[0].price === '105.50', createPayload);
check('new product payload carries catalogue fields', createPayload.vendor === 'Brands Point'
  && createPayload.product_type === 'Lipstick' && createPayload.tags === 'lip, new'
  && createPayload.body_html === '<p>Hi</p>');
check('new product payload can use a URL image', createPayload.images[0].src === 'https://cdn.example.com/lip.jpg');
const uploaded = buildWebsiteProductPayload({ title: 'X', price: 0, imageAttachment: 'BASE64', imageFilename: 'x.png' });
check('new product payload can use an uploaded image', uploaded.images[0].attachment === 'BASE64'
  && uploaded.images[0].filename === 'x.png' && uploaded.variants[0].price === '0.00', uploaded);
check('new product payload tracks inventory on Shopify', createPayload.variants[0].inventory_management === 'shopify');
const multi = buildWebsiteProductPayload({
  title: 'Multi Image', price: '12.5',
  images: [
    { attachment: 'data:image/jpeg;base64,AAA', filename: 'one.jpg', alt: 'One' },
    { attachment: 'BBB' },
    { src: 'https://cdn.example.com/three.jpg' },
  ],
});
check('new product payload carries multiple images in order', multi.images.length === 3
  && multi.images[0].attachment === 'AAA' && multi.images[0].filename === 'one.jpg'
  && multi.images[1].attachment === 'BBB' && multi.images[1].filename === 'multi-image.jpg'
  && multi.images[2].src === 'https://cdn.example.com/three.jpg', multi.images);
check('new product payload turns data URL images into attachments',
  buildWebsiteProductPayload({ title: 'Data', price: 1, imageUrl: 'data:image/png;base64,CCC' }).images[0].attachment === 'CCC');
let titleRefused = false;
try { buildWebsiteProductPayload({ price: 10 }); } catch { titleRefused = true; }
check('a new product needs a title', titleRefused);

// ---------------------------------------------------------------------------
// 6. website vs OTACCOUNT comparison
// ---------------------------------------------------------------------------
const comparison = compareInventories([
  { id: 'l1', name: 'Huda Beauty Lip Stick', stock: 5 },
  { id: 'l2', name: 'Amika Perk Up Dry Shampoo', stock: 2 },
  { id: 'l3', name: 'La Roche Posay Cicaplast 40ml', stock: 3 },
  { id: 'l4', name: 'Maybelline Lash Mascara', stock: 1 },
  { id: 'l5', name: 'Only Local Item', stock: 8 },
  { id: 'l6', name: 'The Ordinary Serum', stock: 1 },
  { id: 'l7', name: 'TheOrdinary Serum', stock: 4 },
], [
  { id: 'w1', title: 'Huda Beauty-Lip Stick', quantity: 4 },
  { id: 'w2', title: 'Amika Perk Up Dry Shampoo', quantity: 2 },
  { id: 'w3', title: 'La Roche Posay Cicaplast 50ml', quantity: 7 },
  { id: 'w4', title: 'Maybelline Lash Mascaraa', quantity: 2 },
  { id: 'w5', title: 'Website Only Item', quantity: 9 },
]);

check('comparison finds identical names regardless of punctuation', comparison.exact.length === 2,
  comparison.exact.map((row) => row.websiteName));
check('quantities are compared only on identical names', comparison.qtyMismatch.length === 1
  && comparison.qtyMismatch[0].websiteName === 'Huda Beauty-Lip Stick'
  && comparison.qtyMismatch[0].difference === 1, comparison.qtyMismatch);
check('a number/size difference is flagged as a variant, not a typo', comparison.near.some((pair) =>
  pair.websiteName === 'La Roche Posay Cicaplast 50ml' && pair.kind === 'digits'), comparison.near);
check('a spelling typo is flagged', comparison.near.some((pair) => pair.kind === 'spelling'), comparison.near);
check('OTACCOUNT-only names are listed', comparison.otOnly.some((p) => p.name === 'Only Local Item'));
check('website-only names are listed', comparison.websiteOnly.some((p) => (p.title || p.name) === 'Website Only Item'));
check('duplicates inside one list are found', comparison.duplicates.ot.some((pair) => pair.kind === 'spacing'),
  comparison.duplicates.ot);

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

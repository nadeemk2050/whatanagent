// ============================================================================
// 🔎 INVENTORY FILTERS + SHARE EXPORTS — contract test
// ============================================================================
//   node scripts/otaccount-inventory-filters-test.mjs
// ============================================================================
import {
  applyFilters, buildCsv, buildInteractiveHtml, buildTextList, describeFilters,
  newFilter, productLink,
} from '../otaccount-ui/src/connectivity/inventoryFilters.js';

const results = [];
const check = (label, cond, extra) => results.push([!!cond, label, extra]);

const siteBase = 'https://brandspoint.ae';
const products = [
  { id: 'p1', name: 'ABH Lip Velvet', sku: 'ABH-1', stock: 3, price: 100, websiteUrl: 'https://brandspoint.ae/products/abh-lip', image: 'https://cdn.example.com/abh.jpg', source: 'website' },
  { id: 'p2', name: 'Amika Shampoo', sku: 'AMK-1', stock: 0, price: '80.00', websiteProductId: '502', source: 'import' },
  { id: 'p3', name: 'Zero Item', sku: 'Z-1', stock: 12, price: 10, websiteHandle: 'zero-item', source: 'website' },
  { id: 'p4', name: 'Plain <b>Item</b>', sku: '', stock: 5, price: '', source: 'solution' },
];

const filter = (field, op, value, value2) => ({ ...newFilter(field), field, op, value, value2 });

// ---------------------------------------------------------------- filtering
let result = applyFilters(products, { mode: 'and', rows: [filter('name', 'contains', 'lip')] });
check('name contains', result.length === 1 && result[0].id === 'p1', result.map((p) => p.id));

result = applyFilters(products, { mode: 'and', rows: [filter('name', 'contains', 'LIP'), filter('stock', 'gt', '2')] });
check('AND combines conditions', result.length === 1 && result[0].id === 'p1');

result = applyFilters(products, { mode: 'or', rows: [filter('stock', 'eq', '0'), filter('stock', 'gt', '10')] });
check('OR combines conditions', result.length === 2 && result.map((p) => p.id).join() === 'p2,p3', result.map((p) => p.id));

result = applyFilters(products, { mode: 'and', rows: [filter('stock', 'between', '2', '11')] });
check('between is inclusive', result.length === 2 && result.map((p) => p.id).join() === 'p1,p4', result.map((p) => p.id));

result = applyFilters(products, { mode: 'and', rows: [filter('price', 'gte', '80')] });
check('numeric price compares through strings', result.length === 2 && result.map((p) => p.id).join() === 'p1,p2', result.map((p) => p.id));

result = applyFilters(products, { mode: 'and', rows: [filter('website', 'has')] });
check('has-link filter finds materialised links', result.length === 3, result.map((p) => p.id));

result = applyFilters(products, { mode: 'and', rows: [filter('source', 'equals', 'import')] });
check('source filter', result.length === 1 && result[0].id === 'p2');

result = applyFilters(products, { mode: 'and', rows: [filter('sku', 'equals', '')] });
check('an incomplete row is ignored, not treated as empty-match', result.length === 4);

const many = Array.from({ length: 40 }, () => filter('name', 'contains', 'item'));
result = applyFilters([{ id: 'x', name: 'Item 1', stock: 1 }, { id: 'y', name: 'Other', stock: 0 }], { mode: 'and', rows: many });
check('40 filters are allowed (no cap)', result.length === 1 && result[0].id === 'x', result.length);

check('summary explains the filter set', describeFilters({ mode: 'and', rows: [filter('stock', 'between', '2', '11')] }).includes('Stock quantity between 2–11'));

// ---------------------------------------------------------------- links
check('stored websiteUrl wins', productLink(products[0], siteBase) === 'https://brandspoint.ae/products/abh-lip');
check('handle builds the product link', productLink(products[2], siteBase) === 'https://brandspoint.ae/products/zero-item');
check('id-only products fall back to shop search', productLink(products[1], siteBase) === 'https://brandspoint.ae/search?q=AMK-1');
check('bare domain site base is normalised', productLink(products[2], 'brandspoint.ae') === 'https://brandspoint.ae/products/zero-item');

// ---------------------------------------------------------------- exports
const listHtml = buildInteractiveHtml({ products, layout: 'list', siteBase, title: 'Test list', includeImages: true });
check('list html is a clickable self-contained page', listHtml.startsWith('<!doctype html>')
  && listHtml.includes('href="https://brandspoint.ae/products/abh-lip"') && listHtml.includes('target="_blank"'));
check('list html shows quantities', listHtml.includes('Qty 3') && listHtml.includes('Qty 0'));
check('list html has a live search box', listHtml.includes('id="q"') && listHtml.includes('data-search='));
check('list html escapes product names', listHtml.includes('Plain &lt;b&gt;Item&lt;/b&gt;') && !listHtml.includes('<b>Item</b>'));

const cardsHtml = buildInteractiveHtml({ products, layout: 'cards', siteBase, title: 'Cards', includeImages: true });
check('cards html renders thumbnail boxes', cardsHtml.includes('class="card"') && cardsHtml.includes('class="badge"'));
check('cards html embeds the product image', cardsHtml.includes('src="https://cdn.example.com/abh.jpg"'));
check('cards html is clickable too', cardsHtml.includes('href="https://brandspoint.ae/products/abh-lip"'));

const noImages = buildInteractiveHtml({ products: [products[0]], layout: 'cards', siteBase, includeImages: false });
check('images can be switched off', !noImages.includes('<img') && noImages.includes('class="thumb ph"'));

const text = buildTextList(products, siteBase, 'Stock list');
check('text list carries name, quantity and link', text.includes('ABH Lip Velvet') && text.includes('Qty: 3')
  && text.includes('https://brandspoint.ae/products/abh-lip'));

const csv = buildCsv(products, siteBase);
check('csv has a header and one row per product', csv.split('\r\n').length === products.length + 1
  && csv.includes('"Product Name","SKU","Stock","Price","Website Link"'));
check('csv quotes embedded quotes safely', buildCsv([{ name: 'A "quote"', stock: 1 }], siteBase).includes('"A ""quote"""'));

// ----------------------------------------------------------------
console.log('\n' + '='.repeat(70));
let failed = 0;
for (const [ok, label, extra] of results) {
  if (!ok) { failed += 1; console.log('❌ ' + label + (extra === undefined ? '' : ' → ' + JSON.stringify(extra))); }
  else console.log('✅ ' + label);
}
console.log('='.repeat(70));
console.log(`${results.length - failed}/${results.length} checks passed`);
process.exit(failed === 0 ? 0 : 1);

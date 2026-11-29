#!/usr/bin/env node
// ============================================================================
// COSMETICS E-COMMERCE BACKEND - item importer
// ============================================================================
//   node cosmetics/tools/import-items.mjs cosmetics/db/items.batch-01.csv
//   node cosmetics/tools/import-items.mjs <csv> --out cosmetics/db/out/import.sql
//   node cosmetics/tools/import-items.mjs <csv> --strict   (exit 1 on any warning)
//
// Reads the product CSV, validates it, and writes one SQL file of idempotent
// upserts. It never touches the database itself - review the file, then:
//   psql cosmetics -f cosmetics/db/out/import.sql
//
// CSV contract (one row = one sellable SKU):
//   sku, slug, brand, title, product_type, shade, size, price, compare_at,
//   stock_status, stock_qty, category, concerns, skin_types, status,
//   image_source_url, image_kind, notes
//
//   concerns / skin_types : pipe separated  -> "acne|redness"
//   stock_status          : in_stock | low | out
//   status                : draft | active | archived
//   image_kind            : own_photo | brand_kit | supplier | placeholder | none
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const csvPath = args.find((a) => !a.startsWith('--'));
const outArg = args.find((a) => a.startsWith('--out='));
const strict = args.includes('--strict');

if (!csvPath) {
  console.error('Usage: node cosmetics/tools/import-items.mjs <csv> [--out=file.sql] [--strict]');
  process.exit(2);
}

// ------------------------------------------------------------------ csv parse
function parseCsv(text) {
  const rows = [];
  let row = [], field = '', inQuotes = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inQuotes) {
      if (c === '"' && src[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') inQuotes = false;
      else field += c;
      continue;
    }
    if (c === '"') inQuotes = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c !== '\r') field += c;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((v) => v.trim() !== ''));
}

const rows = parseCsv(fs.readFileSync(csvPath, 'utf8'));
const header = rows.shift().map((h) => h.trim());
const idx = Object.fromEntries(header.map((h, i) => [h, i]));
const get = (r, k) => (idx[k] === undefined ? '' : String(r[idx[k]] ?? '').trim());

// ------------------------------------------------------------------- helpers
const q = (v) => (v === '' || v == null ? 'null' : "'" + String(v).replace(/'/g, "''") + "'");
const int = (v) => (v === '' || v == null || Number.isNaN(Number(v)) ? 'null' : String(Math.round(Number(v))));
const arr = (v) =>
  v === '' ? "'{}'" : 'array[' + v.split('|').map((x) => x.trim()).filter(Boolean).map((x) => q(x)).join(',') + ']';
// Brand slugs that would read badly in a URL (/brand/e-l-f -> /brand/elf).
const BRAND_SLUG = { 'e-l-f': 'elf' };
const brandSlug = (name) => {
  const raw = slugify(name);
  return BRAND_SLUG[raw] || raw;
};
const titleCase = (s) => String(s).replace(/(^|s)([a-z])/g, (m, pre, c) => pre + c.toUpperCase());
const slugify = (s) =>
  String(s).toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, ' ').replace(/\s+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');

const warnings = [];
const errors = [];
const seenSku = new Set();
const brands = new Map();
const categories = new Map();
const products = [];
const variants = [];
const images = [];

for (const r of rows) {
  const rowNo = rows.indexOf(r) + 2;
  const sku = get(r, 'sku');
  const slug = get(r, 'slug') || slugify(get(r, 'title'));
  const title = get(r, 'title');
  const brand = get(r, 'brand');
  const price = get(r, 'price');
  const compareAt = get(r, 'compare_at');
  const status = get(r, 'status') || 'draft';
  const stockStatus = get(r, 'stock_status') || 'in_stock';

  if (!sku) errors.push(`row ${rowNo}: missing sku`);
  if (!title) errors.push(`row ${rowNo}: missing title`);
  if (!brand) errors.push(`row ${rowNo}: missing brand`);
  if (sku && seenSku.has(sku)) errors.push(`row ${rowNo}: duplicate sku ${sku}`);
  if (sku) seenSku.add(sku);

  const priceNum = price === '' ? null : Number(price);
  if (priceNum === null) warnings.push(`row ${rowNo}: no price (${sku || title}) - cannot publish until filled`);
  else if (!Number.isFinite(priceNum) || priceNum <= 0) errors.push(`row ${rowNo}: bad price "${price}"`);
  if (compareAt !== '' && priceNum !== null && Number(compareAt) < priceNum) {
    warnings.push(`row ${rowNo}: compare_at (${compareAt}) below price (${price}) - ignored`);
  }
  if (!['in_stock', 'low', 'out'].includes(stockStatus)) errors.push(`row ${rowNo}: bad stock_status "${stockStatus}"`);
  if (!['draft', 'active', 'archived'].includes(status)) errors.push(`row ${rowNo}: bad status "${status}"`);

  const imageUrl = get(r, 'image_source_url');
  const imageKind = get(r, 'image_kind') || (imageUrl ? 'placeholder' : 'none');
  if (status === 'active' && imageKind === 'placeholder') {
    errors.push(`row ${rowNo}: active row with a placeholder image - publish gate would block it`);
  }

  if (brand) brands.set(brandSlug(brand), brand);
  const category = get(r, 'category');
  if (category) categories.set(slugify(category), titleCase(category));

  products.push({ sku, slug, brand, title, productType: get(r, 'product_type'), category,
    concerns: get(r, 'concerns'), skinTypes: get(r, 'skin_types'), status, notes: get(r, 'notes') });
  variants.push({ sku, slug, shade: get(r, 'shade'), size: get(r, 'size'), price: priceNum,
    compareAt: compareAt === '' ? null : Number(compareAt), stockStatus, stockQty: int(get(r, 'stock_qty')) });
  if (imageUrl && imageKind !== 'none') images.push({ slug, url: imageUrl, kind: imageKind });
}

// ------------------------------------------------------------------ sql build
const L = [];
L.push('-- generated by cosmetics/tools/import-items.mjs');
L.push('-- source: ' + path.basename(csvPath));
L.push('begin;');

for (const [slug, name] of brands) {
  L.push(`insert into brands (slug, name) values (${q(slug)}, ${q(name)}) on conflict (slug) do update set name = excluded.name;`);
}
for (const [slug, name] of categories) {
  L.push(`insert into categories (slug, name) values (${q(slug)}, ${q(name)}) on conflict (slug) do update set name = excluded.name;`);
}

for (const p of products) {
  L.push(
    `insert into products (sku, slug, brand_id, title, product_type, concerns, skin_types, status, published_at)\n` +
    `values (${q(p.sku)}, ${q(p.slug)}, (select id from brands where slug = ${q(brandSlug(p.brand))}), ${q(p.title)}, ` +
    `${q(p.productType)}, ${arr(p.concerns)}, ${arr(p.skinTypes)}, ${q(p.status)}, ` +
    `${p.status === 'active' ? 'now()' : 'null'})\n` +
    `on conflict (slug) do update set sku = excluded.sku, brand_id = excluded.brand_id, title = excluded.title, ` +
    `product_type = excluded.product_type, concerns = excluded.concerns, skin_types = excluded.skin_types, ` +
    `status = excluded.status, updated_at = now();`
  );
  if (p.category) {
    L.push(
      `insert into product_categories (product_id, category_id)\n` +
      `select p.id, c.id from products p, categories c where p.slug = ${q(p.slug)} and c.slug = ${q(slugify(p.category))}\n` +
      `on conflict do nothing;`
    );
  }
}

for (const v of variants) {
  L.push(
    `insert into variants (product_id, sku, shade, size, price, compare_at, stock_status, stock_qty)\n` +
    `values ((select id from products where slug = ${q(v.slug)}), ${q(v.sku)}, ${q(v.shade)}, ${q(v.size)}, ` +
    `${int(v.price)}, ${int(v.compareAt)}, ${q(v.stockStatus)}, ${int(v.stockQty)})\n` +
    `on conflict (sku) do update set price = excluded.price, compare_at = excluded.compare_at, ` +
    `shade = excluded.shade, size = excluded.size, stock_status = excluded.stock_status, ` +
    `stock_qty = excluded.stock_qty, updated_at = now();`
  );
}

for (const [i, img] of images.entries()) {
  L.push(
    `insert into product_images (product_id, storage_key, source_url, source_kind, license_status, position)\n` +
    `select p.id, ${q('seed/' + img.slug + '-' + (i + 1) + '.webp')}, ${q(img.url)}, ${q(img.kind)}, ` +
    `${q(img.kind === 'placeholder' ? 'replace_before_launch' : 'pending')}, ${i}\n` +
    `from products p where p.slug = ${q(img.slug)}\n` +
    `and not exists (select 1 from product_images pi where pi.product_id = p.id and pi.source_url = ${q(img.url)});`
  );
}

L.push('commit;');

// --------------------------------------------------------------------- write
const outPath = outArg ? outArg.slice(6) : path.join('cosmetics', 'db', 'out', 'import.sql');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, L.join('\n') + '\n', 'utf8');

// -------------------------------------------------------------------- report
console.log('');
console.log('--- import report ---');
console.log('rows            : ' + rows.length);
console.log('brands          : ' + brands.size);
console.log('categories      : ' + categories.size);
console.log('products        : ' + products.length);
console.log('variants        : ' + variants.length);
console.log('images          : ' + images.length + '  (placeholders: ' + images.filter((i) => i.kind === 'placeholder').length + ')');
console.log('price missing   : ' + variants.filter((v) => v.price === null).length);
console.log('sql written     : ' + outPath);
if (warnings.length) { console.log('\nwarnings (' + warnings.length + ')'); warnings.forEach((w) => console.log('  - ' + w)); }
if (errors.length) { console.error('\nerrors (' + errors.length + ')'); errors.forEach((e) => console.error('  - ' + e)); }
if (errors.length || (strict && warnings.length)) { console.error('\nNOT SAFE TO APPLY until the errors above are fixed.'); process.exit(1); }
console.log('\nOK - review the SQL, then: psql cosmetics -f ' + outPath);

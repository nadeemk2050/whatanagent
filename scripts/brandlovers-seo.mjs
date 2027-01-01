// Brand Lovers PK — SEO audit and (optionally) metadata repair.
//
// Runs in GitHub Actions, where the repository secrets already are, so the client
// secret never leaves the runner and is never printed.
//
//   AUDIT (default, read-only):
//     node scripts/brandlovers-seo.mjs
//
//   FIX product SEO titles/descriptions that are empty or too long:
//     FIX=1 node scripts/brandlovers-seo.mjs
//
// Exchanges the Dev Dashboard client ID + secret for a 24-hour Admin token, so no
// long-lived credential is needed here.
//
// FIX can also be a comma-separated list of extra workshop tasks to run in the same
// workflow dispatch: policies, alt, faq, h1 (add 1 for the SEO repair).
//   FIX=policies,faq,h1 node scripts/brandlovers-seo.mjs

import { spawnSync } from 'node:child_process';

const API_VERSION = '2026-10';
const STORE = (process.env.BRANDLOVERS_STORE_URL || 'brandloversofficial.myshopify.com')
  .replace(/^https?:\/\//, '')
  .replace(/\/+$/, '');
const CLIENT_ID = String(process.env.BRANDLOVERS_CLIENT_ID || '').trim();
const CLIENT_SECRET = String(process.env.BRANDLOVERS_CLIENT_SECRET || '').trim();
const FIX_RAW = String(process.env.FIX || '').trim();
const FIX_TOKENS = FIX_RAW.split(',').map((s) => s.trim()).filter(Boolean);
const FIX = FIX_TOKENS.includes('1');
const MAX_WRITES = Number(process.env.MAX_WRITES || 0);   // 0 = no cap

if (!CLIENT_ID || !CLIENT_SECRET) {
  console.error('BRANDLOVERS_CLIENT_ID and BRANDLOVERS_CLIENT_SECRET must be set.');
  process.exit(1);
}

// ── token ───────────────────────────────────────────────────────────────────
async function getToken() {
  const res = await fetch(`https://${STORE}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET
    })
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`token exchange failed ${res.status}: ${text.slice(0, 200)}`);
  const json = JSON.parse(text);
  if (!json.access_token) throw new Error('token response had no access_token');
  const scopes = String(json.scope || '').split(',').filter(Boolean);
  console.log(`Token acquired. Granted scopes (${scopes.length}):`);
  console.log('  ' + scopes.sort().join(', '));
  return json.access_token;
}

// ── graphql ─────────────────────────────────────────────────────────────────
function makeClient(token) {
  return async function gql(query, variables) {
    const res = await fetch(`https://${STORE}/admin/api/${API_VERSION}/graphql.json`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Access-Token': token
      },
      body: JSON.stringify({ query, variables })
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`GraphQL HTTP ${res.status}: ${text.slice(0, 300)}`);
    let json;
    try {
      json = JSON.parse(text);
    } catch (e) {
      throw new Error(`GraphQL returned non-JSON: ${text.slice(0, 200)}`);
    }
    if (json.errors) throw new Error('GraphQL errors: ' + JSON.stringify(json.errors).slice(0, 400));
    return json.data;
  };
}

// Shopify throttles by calculated query cost and answers with a THROTTLED error or a
// 429 rather than waiting. Retry with backoff so a 1,000-product run does not die
// halfway through.
function withRetry(fn, attempt = 0) {
  return fn().catch(async (err) => {
    const msg = String(err && err.message || '');
    const throttled = /THROTTLED|Throttled|429|rate limit/i.test(msg);
    if (!throttled || attempt >= 6) throw err;
    const wait = Math.min(30000, 1500 * Math.pow(2, attempt));
    console.log(`  throttled, waiting ${wait}ms (retry ${attempt + 1})`);
    await new Promise((r) => setTimeout(r, wait));
    return withRetry(fn, attempt + 1);
  });
}

const PRODUCTS_QUERY = `
query Products($cursor: String) {
  products(first: 50, after: $cursor) {
    pageInfo { hasNextPage endCursor }
    edges {
      node {
        id
        title
        handle
        status
        publishedAt
        onlineStoreUrl
        seo { title description }
        descriptionHtml
        productType
        vendor
        tags
        featuredMedia { id }
        variants(first: 1) { edges { node { price sku } } }
      }
    }
  }
}`;

const COLLECTIONS_QUERY = `
query Collections($cursor: String) {
  collections(first: 50, after: $cursor) {
    pageInfo { hasNextPage endCursor }
    edges { node { id title handle seo { title description } descriptionHtml } }
  }
}`;

const PAGES_QUERY = `
query Pages($cursor: String) {
  pages(first: 50, after: $cursor) {
    pageInfo { hasNextPage endCursor }
    edges { node { id title handle } }
  }
}`;

async function all(gql, query, extract, label) {
  const out = [];
  let cursor = null;
  for (;;) {
    const data = await gql(query, { cursor });
    const conn = extract(data);
    for (const edge of conn.edges) out.push(edge.node);
    if (!conn.pageInfo.hasNextPage) break;
    cursor = conn.pageInfo.endCursor;
    if (out.length % 500 === 0) console.log(`  ${label}: ${out.length}…`);
  }
  return out;
}

// ── helpers ─────────────────────────────────────────────────────────────────
const stripHtml = (html) =>
  String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();

const truncate = (s, n) => {
  const t = String(s || '').trim();
  if (t.length <= n) return t;
  const cut = t.slice(0, n - 1);
  const space = cut.lastIndexOf(' ');
  return (space > n * 0.6 ? cut.slice(0, space) : cut).trim() + '…';
};

// Hard clip at a word boundary, no ellipsis — the caller controls the tail.
function clip(s, n) {
  const t = String(s || '').trim();
  if (t.length <= n) return t;
  const c = t.slice(0, n);
  const space = c.lastIndexOf(' ');
  return (space > n * 0.6 ? c.slice(0, space) : c).trim();
}

// Compose a title so the TAIL always survives truncation. Without this, a long
// product title swallows the differentiator and every collision variant becomes
// identical — which is exactly how duplicates survived the first repair.
function composeTitle(base, tail, max = 60) {
  const t = String(tail || '').trim();
  if (!t) return clip(base, max);
  const room = max - t.length - 2;
  if (room < 8) return clip(`${base} ${t}`, max);
  return `${clip(base, room)} ${t}`.slice(0, max).trim();
}

// Deterministic, factual metadata. Uses only fields the product actually has, so
// nothing about delivery, authenticity or price is invented.
function buildSeo(p) {
  const vendor = String(p.vendor || '').trim();
  const type = String(p.productType || '').trim();
  const sku = String(p.variants?.edges?.[0]?.node?.sku || '').trim();
  const base = `${p.title}${vendor ? ` by ${vendor}` : ''}`;
  const TAGS = '| Brand Lovers PK';
  const title = composeTitle(base, TAGS, 60);

  const body = stripHtml(p.descriptionHtml);
  let description;
  if (body.length >= 70) {
    description = truncate(body, 155);
  } else {
    const bits = [p.title];
    if (vendor) bits.push(`by ${vendor}`);
    if (type) bits.push(type);
    description = truncate(`${bits.join(' ')} — available online at Brand Lovers PK.`, 155);
  }

  // Collision breakers. The differentiator goes in the TAIL so truncation cannot
  // remove it; that is what keeps the variants distinct.
  const alts = [];
  if (sku) alts.push(composeTitle(p.title, `${sku} ${TAGS}`, 60));
  if (type) alts.push(composeTitle(p.title, `${type} ${TAGS}`, 60));
  if (vendor) alts.push(composeTitle(p.title, `${vendor} ${TAGS}`, 60));
  return { title, description, alts, handle: p.handle };
}

const UPDATE_MUTATION = `
mutation UpdateSeo($product: ProductUpdateInput!) {
  productUpdate(product: $product) {
    product { id seo { title description } }
    userErrors { field message }
  }
}`;

const COLLECTION_UPDATE_MUTATION = `
mutation UpdateCollectionSeo($collection: CollectionUpdateInput!) {
  collectionUpdate(collection: $collection) {
    collection { id seo { title description } }
    userErrors { field message }
  }
}`;

function buildCollectionSeo(c) {
  const title = truncate(`${c.title} | Brand Lovers PK`, 60);
  const body = stripHtml(c.descriptionHtml);
  const description = body.length >= 70
    ? truncate(body, 155)
    : truncate(`Shop ${c.title} at Brand Lovers PK — available online in Pakistan.`, 155);
  return { title, description };
}

// ── main ────────────────────────────────────────────────────────────────────
const token = await getToken();
const gql = makeClient(token);

console.log(`\nReading the shop…`);
const shop = (await gql(`{ shop { name myshopifyDomain currencyCode primaryDomain { host } } }`)).shop;
console.log(`  ${shop.name} · ${shop.myshopifyDomain} · ${shop.currencyCode} · ${shop.primaryDomain.host}`);

console.log('Reading products…');
const products = await all(gql, PRODUCTS_QUERY, (d) => d.products, 'products');
console.log('Reading collections…');
const collections = await all(gql, COLLECTIONS_QUERY, (d) => d.collections, 'collections');
console.log('Reading pages…');
const pages = await all(gql, PAGES_QUERY, (d) => d.pages, 'pages');

// ── product analysis ────────────────────────────────────────────────────────
const byStatus = {};
let unpublished = 0;
let noSeoTitle = 0;
let noSeoDesc = 0;
let longSeoTitle = 0;
let longSeoDesc = 0;
let noBody = 0;
let noImage = 0;
let noVariantPrice = 0;
const seoTitleCounts = new Map();

for (const p of products) {
  byStatus[p.status] = (byStatus[p.status] || 0) + 1;
  const isPublished = Boolean(p.publishedAt && p.onlineStoreUrl);
  if (!isPublished) unpublished++;

  const sTitle = String(p.seo?.title || '').trim();
  const sDesc = String(p.seo?.description || '').trim();
  if (!sTitle) noSeoTitle++;
  if (!sDesc) noSeoDesc++;
  if (sTitle.length > 60) longSeoTitle++;
  if (sDesc.length > 160) longSeoDesc++;
  if (stripHtml(p.descriptionHtml).length === 0) noBody++;
  if (!p.featuredMedia) noImage++;
  const price = p.variants?.edges?.[0]?.node?.price;
  if (!price || Number(price) <= 0) noVariantPrice++;

  const key = sTitle.toLowerCase();
  if (key) seoTitleCounts.set(key, (seoTitleCounts.get(key) || 0) + 1);
}

// Products whose SEO title is empty, over-long, or shared with another product all
// need rewriting. Duplicates count: two products competing on one title is a real
// ranking problem, not a cosmetic one.
const titleGroups = new Map();
for (const p of products) {
  const t = String(p.seo?.title || '').trim().toLowerCase();
  if (!t) continue;
  if (!titleGroups.has(t)) titleGroups.set(t, []);
  titleGroups.get(t).push(p);
}
const duplicateSeoTitles = [...titleGroups.values()].filter((g) => g.length > 1).length;

const needsRepair = new Set();
for (const p of products) {
  const sTitle = String(p.seo?.title || '').trim();
  const sDesc = String(p.seo?.description || '').trim();
  if (!sTitle || !sDesc || sTitle.length > 60 || sDesc.length > 160) needsRepair.add(p.id);
}
for (const group of titleGroups.values()) {
  if (group.length > 1) for (const p of group) needsRepair.add(p.id);
}
const repairList = products.filter((p) => needsRepair.has(p.id));

// ── collection / page analysis ──────────────────────────────────────────────
const collNoSeoDesc = collections.filter((c) => !String(c.seo?.description || '').trim()).length;
const collNoSeoTitle = collections.filter((c) => !String(c.seo?.title || '').trim()).length;
// Page.seo does not exist in this API version; pages carry their meta via metafields,
// so they are counted only.

// ── report ──────────────────────────────────────────────────────────────────
const pct = (n, d) => (d ? `${((n / d) * 100).toFixed(1)}%` : '0%');

console.log('\n════════════ SEO AUDIT ════════════');
console.log(`Products            ${products.length}`);
console.log(`  by status         ${Object.entries(byStatus).map(([k, v]) => `${k}=${v}`).join('  ') || 'none'}`);
console.log(`  NOT published     ${unpublished}  (${pct(unpublished, products.length)})`);
console.log(`  missing SEO title ${noSeoTitle}  (${pct(noSeoTitle, products.length)})`);
console.log(`  missing SEO desc  ${noSeoDesc}  (${pct(noSeoDesc, products.length)})`);
console.log(`  SEO title > 60    ${longSeoTitle}`);
console.log(`  SEO desc  > 160   ${longSeoDesc}`);
console.log(`  duplicate titles  ${duplicateSeoTitles}`);
console.log(`  no description    ${noBody}`);
console.log(`  no image          ${noImage}`);
console.log(`  no price          ${noVariantPrice}`);
console.log(`Collections         ${collections.length}  (no SEO desc: ${collNoSeoDesc}, no SEO title: ${collNoSeoTitle})`);
console.log(`Pages               ${pages.length}`);
console.log(`Need SEO repair     ${repairList.length}`);
console.log('═══════════════════════════════════\n');

// ── extra workshop tasks (policies / alt text / theme FAQ / theme H1) ─────────
const runTask = (names, script, args = [], extraEnv = {}) => {
  if (!names.some((name) => FIX_TOKENS.includes(name))) return;
  console.log(`\n── ${script} ${args.join(' ')} ──`);
  const result = spawnSync(process.execPath, [script, ...args], {
    stdio: 'inherit',
    env: { ...process.env, ...extraEnv }
  });
  if (result.status !== 0) {
    console.log(`Task ${script} exited with status ${result.status}`);
    process.exitCode = 1;
  }
};
runTask(['policies'], 'scripts/brandlovers-policies.mjs');
runTask(['alt'], 'scripts/brandlovers-alt-text.mjs', [], { APPLY: 'true' });
runTask(['faq'], 'scripts/brandlovers-push-theme.mjs', ['--section']);
runTask(['h1'], 'scripts/brandlovers-push-theme.mjs', ['--h1']);
runTask(['header'], 'scripts/brandlovers-push-theme.mjs', ['--header-search']);
runTask(['images'], 'scripts/brandlovers-fix-images.mjs');
runTask(['images-apply'], 'scripts/brandlovers-fix-images.mjs', [], { APPLY: '1' });
runTask(['phase-a'], 'scripts/brandlovers-phase-a.mjs', ['redirects']);
runTask(['phase-a'], 'scripts/brandlovers-phase-a.mjs', ['draft-zero']);
runTask(['phase-a'], 'scripts/brandlovers-phase-a.mjs', ['blog']);
runTask(['phase-a-apply'], 'scripts/brandlovers-phase-a.mjs', ['redirects'], { APPLY: '1' });
runTask(['phase-a-apply'], 'scripts/brandlovers-phase-a.mjs', ['draft-zero'], { APPLY: '1' });
runTask(['phase-a-apply'], 'scripts/brandlovers-phase-a.mjs', ['blog'], { APPLY: '1' });
runTask(['phase-b-apply'], 'scripts/brandlovers-phase-a.mjs', ['redirects-collections'], { APPLY: '1' });
runTask(['phase-b-apply'], 'scripts/brandlovers-phase-a.mjs', ['blog'], { APPLY: '1' });
runTask(['top6'], 'scripts/brandlovers-upgrade-top6.mjs');
runTask(['top6-apply'], 'scripts/brandlovers-upgrade-top6.mjs', [], { APPLY: '1' });

// ── optional repair ─────────────────────────────────────────────────────────
if (!FIX) {
  console.log('Audit only' + (FIX_TOKENS.length ? ` (extra tasks: ${FIX_TOKENS.join(', ')})` : '') + '. Re-run with FIX=1 to write the missing SEO titles/descriptions.');
  process.exit(process.exitCode || 0);
}

if (!repairList.length) {
  console.log('Nothing to repair.');
  process.exit(0);
}

const limit = MAX_WRITES > 0 ? Math.min(MAX_WRITES, repairList.length) : repairList.length;
console.log(`Repairing ${limit} product(s)${MAX_WRITES ? ` (MAX_WRITES=${MAX_WRITES})` : ''}…`);

let ok = 0;
let failed = 0;
// Titles already taken by products we are NOT rewriting. A generated title that
// collides with one of these is bumped to its SKU/type variant, then to a counter.
const usedTitles = new Set(
  products
    .filter((p) => !needsRepair.has(p.id))
    .map((p) => String(p.seo?.title || '').trim().toLowerCase())
    .filter(Boolean)
);
for (let i = 0; i < limit; i++) {
  const p = repairList[i];
  const built = buildSeo(p);
  let title = built.title;
  if (usedTitles.has(title.toLowerCase())) {
    title = (built.alts.find((a) => !usedTitles.has(a.toLowerCase()))) || title;
  }
  let n = 2;
  while (usedTitles.has(title.toLowerCase()) && n < 500) {
    title = composeTitle(p.title, `${n} | Brand Lovers PK`, 60);
    n++;
  }
  usedTitles.add(title.toLowerCase());
  const seo = { title, description: built.description };
  try {
    const data = await withRetry(() => gql(UPDATE_MUTATION, { product: { id: p.id, seo } }));
    const errs = data.productUpdate.userErrors || [];
    if (errs.length) throw new Error(JSON.stringify(errs).slice(0, 200));
    ok++;
  } catch (e) {
    failed++;
    console.log(`  FAILED ${p.handle}: ${e.message}`);
  }
  if ((i + 1) % 25 === 0) console.log(`  ${i + 1}/${limit} (ok ${ok}, failed ${failed})`);
}

console.log(`\nProducts: updated ${ok}, failed ${failed}.`);

// ── collection repair ───────────────────────────────────────────────────────
const collNeedingSeo = collections.filter(
  (c) => !String(c.seo?.title || '').trim() || !String(c.seo?.description || '').trim()
);
let cOk = 0;
let cFailed = 0;
console.log(`Repairing ${collNeedingSeo.length} collection(s)…`);
for (const c of collNeedingSeo) {
  const seo = buildCollectionSeo(c);
  try {
    const data = await withRetry(() => gql(COLLECTION_UPDATE_MUTATION, { collection: { id: c.id, seo } }));
    const errs = data.collectionUpdate.userErrors || [];
    if (errs.length) throw new Error(JSON.stringify(errs).slice(0, 200));
    cOk++;
  } catch (e) {
    cFailed++;
    console.log(`  FAILED ${c.handle}: ${e.message}`);
  }
}
console.log(`Collections: updated ${cOk}, failed ${cFailed}.`);

if (failed || cFailed) process.exitCode = 1;

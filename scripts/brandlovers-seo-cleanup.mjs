// Brand Lovers PK — remove the store's own name from product SEO metadata.
//
// WHY THIS EXISTS
// The first repair pass built titles as "<product> by <vendor> | Brand Lovers PK".
// This store's vendor field is "brandloversofficial" — the store itself — so the
// result was e.g.
//
//   "Glamglow Clearing Cream-to-Foam Cleanser 150g by brandloversofficial | Brand…"
//
// and the theme then appends its own suffix:
//
//   <title>{{ page_title }}{% unless page_title contains shop.name %} &ndash; {{ shop.name }}{% endunless %}</title>
//
// Because the shop name is "brand lovers official" (not "brandloversofficial"), the
// `contains` guard never matched, so every page rendered BOTH brand strings — 79 to
// 89 characters, with the product name pushed out of the visible window.
//
// The fix: the theme already supplies the brand suffix, so the SEO title must not
// repeat it. Titles become the product name alone, plus a genuine product differentiator
// (SKU or type) only where two products would otherwise collide.
//
//   DRY RUN (default, writes nothing):
//     node scripts/brandlovers-seo-cleanup.mjs
//
//   APPLY:
//     FIX=1 node scripts/brandlovers-seo-cleanup.mjs

const API_VERSION = '2026-10';
const STORE = (process.env.BRANDLOVERS_STORE_URL || 'brandloversofficial.myshopify.com')
  .replace(/^https?:\/\//, '')
  .replace(/\/+$/, '');
const CLIENT_ID = String(process.env.BRANDLOVERS_CLIENT_ID || '').trim();
const CLIENT_SECRET = String(process.env.BRANDLOVERS_CLIENT_SECRET || '').trim();
const FIX = String(process.env.FIX || '') === '1';
const ONLY = String(process.env.ONLY || '').trim().toLowerCase();  // 'active' | '' (all)
const LIMIT = Number(process.env.LIMIT || 0);                       // 0 = no cap

const TITLE_MAX = 60;
const DESC_MAX = 160;

if (!CLIENT_ID || !CLIENT_SECRET) {
  console.error('BRANDLOVERS_CLIENT_ID and BRANDLOVERS_CLIENT_SECRET must be set.');
  process.exit(1);
}

// ── token + graphql ─────────────────────────────────────────────────────────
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
  return json.access_token;
}

function makeClient(token) {
  return async function gql(query, variables) {
    const res = await fetch(`https://${STORE}/admin/api/${API_VERSION}/graphql.json`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': token },
      body: JSON.stringify({ query, variables })
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`GraphQL HTTP ${res.status}: ${text.slice(0, 300)}`);
    const json = JSON.parse(text);
    if (json.errors) throw new Error('GraphQL errors: ' + JSON.stringify(json.errors).slice(0, 400));
    return json.data;
  };
}

function withRetry(fn, attempt = 0) {
  return fn().catch(async (err) => {
    const msg = String((err && err.message) || '');
    if (!/THROTTLED|Throttled|429|rate limit/i.test(msg) || attempt >= 6) throw err;
    const wait = Math.min(30000, 1500 * Math.pow(2, attempt));
    console.log(`  throttled, waiting ${wait}ms (retry ${attempt + 1})`);
    await new Promise((r) => setTimeout(r, wait));
    return withRetry(fn, attempt + 1);
  });
}

// ── text helpers ────────────────────────────────────────────────────────────
const stripHtml = (html) =>
  String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&rsquo;|&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();

function truncate(s, n) {
  const t = String(s || '').trim();
  if (t.length <= n) return t;
  const cut = t.slice(0, n - 1);
  const space = cut.lastIndexOf(' ');
  return (space > n * 0.6 ? cut.slice(0, space) : cut).trim() + '…';
}

function clip(s, n) {
  const t = String(s || '').trim();
  if (t.length <= n) return t;
  const c = t.slice(0, n);
  const space = c.lastIndexOf(' ');
  return (space > n * 0.6 ? c.slice(0, space) : c).trim();
}

// Reserve room for the tail so a long product name cannot swallow the differentiator.
function composeTitle(base, tail, max = TITLE_MAX) {
  const t = String(tail || '').trim();
  if (!t) return clip(base, max);
  const room = max - t.length - 2;
  if (room < 8) return clip(`${base} ${t}`, max);
  return `${clip(base, room)} ${t}`.slice(0, max).trim();
}

// Words that must never end a title. A clip that leaves "…with Glycolic and" reads as
// broken in a search result, so these are trimmed after cutting at a word boundary.
const WEAK_TAIL = new Set([
  'and', 'or', 'for', 'with', 'the', 'a', 'an', 'of', 'to', 'in', 'on', 'by',
  'from', 'at', 'as', 'is', '&', '+', '-', '–', '—', '|', ','
]);

function trimWeakTail(s) {
  let words = String(s || '').trim().split(/\s+/).filter(Boolean);
  while (words.length > 1 && WEAK_TAIL.has(words[words.length - 1].toLowerCase())) words.pop();
  return words.join(' ').replace(/[\s,&\-–—|+]+$/, '').trim();
}

// Clip to a length at a word boundary, then remove any dangling connective so the
// stored title always ends on a meaningful word.
function clipClean(s, n) {
  const t = String(s || '').trim();
  if (t.length <= n) return trimWeakTail(t);
  let cut = t.slice(0, n);
  // Prefer a natural break (comma, dash, slash) if one sits late in the cut.
  const natural = Math.max(cut.lastIndexOf(', '), cut.lastIndexOf(' - '), cut.lastIndexOf(' / '));
  if (natural > n * 0.55) cut = cut.slice(0, natural);
  else {
    const space = cut.lastIndexOf(' ');
    if (space > n * 0.5) cut = cut.slice(0, space);
  }
  return trimWeakTail(cut);
}

// ── brand detection ─────────────────────────────────────────────────────────
// The store sells other brands too, so only suppress the vendor when the vendor IS
// the store. Everything is compared on letters and digits only, which makes
// "brand lovers official", "BrandLoversOfficial" and "brand-lovers-official" equal.
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '').replace(/^www/, '');
let BRAND_KEYS = new Set([
  'brandloversofficial',
  'brandloversofficialpk',
  'brandlovers',
  'brandloverspk',
  'brandloversofficialpkcom'
]);
const isStoreName = (s) => {
  const k = norm(s);
  if (!k) return false;
  if (BRAND_KEYS.has(k)) return true;
  // Anything that is just the brand plus a generic suffix still counts as the store.
  return /^brandlovers(?:official|pk|officialpk|store|shop)?(?:com)?$/.test(k);
};

// Filled in from the shop query, because the theme's title suffix depends on it.
let SHOP_NAME = '';

// ── graphql documents ───────────────────────────────────────────────────────
const PRODUCTS_QUERY = `#graphql
query Products($cursor: String, $q: String) {
  products(first: 100, after: $cursor, query: $q) {
    edges {
      node {
        id
        title
        handle
        vendor
        productType
        status
        seo { title description }
        descriptionHtml
        variants(first: 1) { edges { node { sku barcode } } }
      }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;

const COLLECTIONS_QUERY = `#graphql
query Collections($cursor: String) {
  collections(first: 100, after: $cursor) {
    edges {
      node { id title handle seo { title description } descriptionHtml }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;

const PRODUCTS_UPDATE = `#graphql
mutation SeoUpdate($product: ProductUpdateInput!) {
  productUpdate(product: $product) {
    product { id seo { title description } }
    userErrors { field message }
  }
}`;

const COLLECTIONS_UPDATE = `#graphql
mutation SeoUpdate($collection: CollectionUpdateInput!) {
  collectionUpdate(collection: $collection) {
    collection { id seo { title description } }
    userErrors { field message }
  }
}`;

async function pageAll(gql, query, extract, variables = {}) {
  const out = [];
  let cursor = null;
  for (;;) {
    const data = await withRetry(() => gql(query, { ...variables, cursor }));
    const conn = extract(data);
    for (const e of conn.edges) out.push(e.node);
    if (!conn.pageInfo.hasNextPage) break;
    cursor = conn.pageInfo.endCursor;
    if (out.length % 500 === 0) console.log(`  fetched ${out.length}…`);
  }
  return out;
}

// ── clean builders ──────────────────────────────────────────────────────────
function cleanVendorAppend(title, vendor) {
  if (!vendor || isStoreName(vendor)) return title;
  // A real third-party brand is worth keeping, but only if it is not already stated.
  if (title.toLowerCase().includes(vendor.toLowerCase())) return title;
  const candidate = `${title} by ${vendor}`;
  return candidate.length <= TITLE_MAX ? candidate : title;
}

function shortDifferentiator(p) {
  const sku = String((p.variants && p.variants.edges[0] && p.variants.edges[0].node.sku) || '').trim();
  const barcode = String((p.variants && p.variants.edges[0] && p.variants.edges[0].node.barcode) || '').trim();
  const type = String(p.productType || '').trim();
  const vendor = String(p.vendor || '').trim();
  const cands = [];
  if (sku && sku.length <= 18) cands.push(sku);
  if (type && type.length <= 22) cands.push(type);
  if (vendor && !isStoreName(vendor) && vendor.length <= 22) cands.push(vendor);
  if (barcode && barcode.length <= 18) cands.push(barcode);
  return cands;
}

function buildProductSeo(products) {
  // A null seo.title means "inherit the product title", which is what Shopify itself
  // stores when the override adds nothing. It is the correct value for a unique
  // product: the page renders the full title, instead of a clipped one that ends
  // mid-phrase ("...Glycolic and", "...CLEANSER 117").
  //
  // An explicit override is only written where two products share a title and need a
  // differentiator to stay distinct.
  const titleCount = new Map();
  for (const p of products) {
    const base = cleanVendorAppend(String(p.title || '').trim(), String(p.vendor || '').trim());
    const k = base.toLowerCase();
    titleCount.set(k, (titleCount.get(k) || 0) + 1);
  }

  const used = new Set();
  const result = [];
  for (const p of products) {
    const vendor = String(p.vendor || '').trim();
    const base = cleanVendorAppend(String(p.title || '').trim(), vendor);
    const shared = (titleCount.get(base.toLowerCase()) || 0) > 1;
    let title = null;

    if (base && shared) {
      // Two products with the same name need an explicit, distinct title.
      const cands = shortDifferentiator(p);
      for (const c of cands) {
        const cand = clipClean(composeTitle(base, c, TITLE_MAX), TITLE_MAX);
        if (cand && !used.has(cand.toLowerCase())) { title = cand; break; }
      }
      if (!title) {
        let n = 2;
        while (n < 500) {
          const cand = clipClean(`${base} ${n}`, TITLE_MAX);
          if (cand && !used.has(cand.toLowerCase())) { title = cand; break; }
          n++;
        }
      }
    } else if (base && base.length > TITLE_MAX) {
      // Long enough to be cut by the search result anyway: store a clean cut rather
      // than letting the full title render and lose its last words.
      title = clipClean(base, TITLE_MAX);
    }
    // Otherwise leave it null and let Shopify render the full product title.

    // Two different product names can still clip to the same string (ARDELL ", CHROME"
    // and ", PINK"). Rather than write a duplicate, inherit the full distinct title.
    if (title && used.has(title.toLowerCase())) title = null;
    if (title) used.add(title.toLowerCase());

    // Clearing a title is done by writing the value Shopify itself treats as "no
    // override": the product title. Sending null is a no-op, but this normalises to
    // null and, if a version ever stops normalising, still renders identically.
    const sendTitle = title == null ? base : title;

    result.push({ product: p, title, sendTitle, description: buildProductDescription(p, vendor) });
  }
  return result;
}

function buildProductDescription(p, vendor) {
  const existing = String((p.seo && p.seo.description) || '').trim();
  const repeatsStore = /by\s*brand\s*lovers\s*official/i.test(existing)
    || /by\s*brandloversofficial/i.test(existing);

  // Keep a good, already-clean description exactly as it is.
  if (existing && !repeatsStore && existing.length <= DESC_MAX) return existing;

  const body = stripHtml(p.descriptionHtml);
  if (body.length >= 70) return truncate(body, DESC_MAX - 5);

  const bits = [String(p.title || '').trim()];
  if (vendor && !isStoreName(vendor)) bits.push(vendor);
  if (p.productType) bits.push(String(p.productType).trim());
  return truncate(`${bits.filter(Boolean).join(' — ')}. Shop online at Brand Lovers PK.`, DESC_MAX - 5);
}

function buildCollectionSeo(collections) {
  const baseCount = new Map();
  for (const c of collections) {
    const k = String(c.title || '').trim().toLowerCase();
    baseCount.set(k, (baseCount.get(k) || 0) + 1);
  }
  const used = new Set();
  const result = [];
  for (const c of collections) {
    const base = String(c.title || '').trim();
    let title = clip(base, TITLE_MAX);
    if ((baseCount.get(base.toLowerCase()) || 0) > 1) {
      let n = 2;
      while (used.has(title.toLowerCase()) && n < 500) {
        title = composeTitle(base, String(n), TITLE_MAX);
        n++;
      }
    }
    used.add(title.toLowerCase());

    const existing = String((c.seo && c.seo.description) || '').trim();
    const repeatsStore = /brand\s*lovers\s*official/i.test(existing)
      && !/Brand Lovers PK/.test(existing);
    let description = existing;
    if (!existing || existing.length > DESC_MAX || repeatsStore) {
      const body = stripHtml(c.descriptionHtml);
      description = body.length >= 70
        ? truncate(body, DESC_MAX - 5)
        : truncate(`Shop ${base} at Brand Lovers PK — available online in Pakistan.`, DESC_MAX - 5);
    }
    result.push({ collection: c, title, description });
  }
  return result;
}

// ── main ────────────────────────────────────────────────────────────────────
(async () => {
  const token = await getToken();
  const gql = makeClient(token);

  // Learn the real shop name so brand detection is grounded, not guessed.
  const shop = (await gql(`#graphql
    query { shop { name } }`)).shop || {};
  const shopName = String(shop.name || '').trim();
  SHOP_NAME = shopName;
  BRAND_KEYS.add(norm(shopName));
  const THEME_SUFFIX = shopName ? shopName.length + 3 : 0;

  console.log(`Shop name : ${JSON.stringify(shopName)}`);
  console.log(`Brand keys: ${[...BRAND_KEYS].filter(Boolean).join(', ')}`);
  console.log(`The theme appends "${' – ' + shopName}" (${THEME_SUFFIX} chars) to any title that does not already contain the shop name.`);
  console.log(`Mode      : ${FIX ? 'APPLY (writes)' : 'DRY RUN (no writes)'}`);
  console.log('');

  const q = ONLY === 'active' ? 'status:active' : null;
  console.log('Reading products…');
  const products = await pageAll(gql, PRODUCTS_QUERY, (d) => d.products, { q });
  console.log(`  ${products.length} product(s)`);

  console.log('Reading collections…');
  const collections = await pageAll(gql, COLLECTIONS_QUERY, (d) => d.collections);
  console.log(`  ${collections.length} collection(s)`);

  const productPlan = buildProductSeo(products);
  const collectionPlan = buildCollectionSeo(collections);

  // ── diff ──────────────────────────────────────────────────────────────────
  // A null title is a real target value ("inherit the product title"), so it must be
  // compared as '' rather than stringified to the text "null".
  const normTitle = (t) => String(t == null ? '' : t);
  const productChanges = productPlan.filter((r) => {
    const cur = r.product.seo || {};
    return normTitle(cur.title) !== normTitle(r.title)
      || String(cur.description || '') !== r.description;
  });
  const collectionChanges = collectionPlan.filter((r) => {
    const cur = r.collection.seo || {};
    return normTitle(cur.title) !== normTitle(r.title)
      || String(cur.description || '') !== r.description;
  });

  const junkTitles = products.filter((p) => /brandloversofficial/i.test(String((p.seo && p.seo.title) || ''))).length;
  const junkDescs = products.filter((p) => /brandloversofficial/i.test(String((p.seo && p.seo.description) || ''))).length;

  // What the browser <title> will actually be: the override when present, otherwise
  // the product title, plus whatever the theme appends.
  function effectiveTitle(override, productTitle) {
    const t = String(override == null ? productTitle || '' : override);
    const suffix = t && t.includes(SHOP_NAME) ? 0 : THEME_SUFFIX;
    return { text: t, rendered: t.length + suffix };
  }

  function renderedStats(items, useTarget) {
    const lens = items.map((r) => effectiveTitle(
      useTarget ? r.title : (r.product.seo && r.product.seo.title),
      r.product.title
    ).rendered);
    const over = lens.filter((n) => n > TITLE_MAX).length;
    const worst = lens.length ? Math.max(...lens) : 0;
    const avg = lens.length ? Math.round(lens.reduce((a, b) => a + b, 0) / lens.length) : 0;
    return { over, worst, avg, total: lens.length };
  }

  const beforeProducts = renderedStats(productPlan, false);
  const afterProducts = renderedStats(productPlan, true);

  console.log('\n' + '='.repeat(70));
  console.log('FINDINGS');
  console.log('='.repeat(70));
  console.log(`Product titles containing the store's own vendor string : ${junkTitles} / ${products.length}`);
  console.log(`Product descriptions containing it                      : ${junkDescs} / ${products.length}`);
  console.log(`Product titles needing a rewrite                        : ${productChanges.length}`);
  console.log(`Collection titles needing a rewrite                     : ${collectionChanges.length}`);
  console.log('');
  console.log(`Rendered title length (title + theme suffix), products:`);
  console.log(`  before: avg ${beforeProducts.avg}, worst ${beforeProducts.worst}, over ${TITLE_MAX} chars: ${beforeProducts.over}/${beforeProducts.total}`);
  console.log(`  after : avg ${afterProducts.avg}, worst ${afterProducts.worst}, over ${TITLE_MAX} chars: ${afterProducts.over}/${afterProducts.total}`);

  console.log('\n' + '='.repeat(70));
  console.log('SAMPLES (first 12 changes)');
  console.log('='.repeat(70));
  for (const r of productChanges.slice(0, 12)) {
    const cur = r.product.seo || {};
    const eff = effectiveTitle(r.title, r.product.title);
    console.log(`\n  ${r.product.handle}  [${r.product.status}]`);
    console.log(`    title before: ${JSON.stringify(String(cur.title || ''))} (${String(cur.title || '').length})`);
    console.log(`    title after : ${r.title == null ? 'null  (inherit product title)' : JSON.stringify(r.title) + ' (' + r.title.length + ')'}`);
    console.log(`    page <title>: ${JSON.stringify(eff.text)}  -> ${eff.rendered} chars with theme suffix`);
    if (String(cur.description || '') !== r.description) {
      console.log(`    desc  before: ${JSON.stringify(String(cur.description || '').slice(0, 110))}…`);
      console.log(`    desc  after : ${JSON.stringify(r.description.slice(0, 110))}… (${r.description.length})`);
    }
  }

  if (!FIX) {
    console.log('\nDry run only. Re-run with FIX=1 to write these changes.');
    return;
  }

  // ── apply ─────────────────────────────────────────────────────────────────
  console.log('\n' + '='.repeat(70));
  console.log('APPLYING');
  console.log('='.repeat(70));

  let okP = 0, failP = 0, consecutiveFails = 0;
  const pTodo = LIMIT ? productChanges.slice(0, LIMIT) : productChanges;
  for (let i = 0; i < pTodo.length; i++) {
    const r = pTodo[i];
    try {
      const data = await withRetry(() => gql(PRODUCTS_UPDATE, {
        product: {
          id: r.product.id,
          seo: { title: r.sendTitle, description: r.description }
        }
      }));
      const errs = (data.productUpdate && data.productUpdate.userErrors) || [];
      if (errs.length) throw new Error(JSON.stringify(errs).slice(0, 250));
      okP++;
      consecutiveFails = 0;
    } catch (err) {
      failP++;
      consecutiveFails++;
      console.log(`  FAILED ${r.product.handle}: ${String(err.message || err).slice(0, 200)}`);
      // A malformed mutation fails on every record, so stop rather than burn 1,000 calls.
      if (consecutiveFails >= 3) {
        console.log('  three consecutive failures — aborting the product pass');
        break;
      }
    }
    if ((i + 1) % 50 === 0) console.log(`  products ${i + 1}/${pTodo.length} (ok ${okP}, failed ${failP})`);
  }

  let okC = 0, failC = 0;
  const cTodo = LIMIT ? collectionChanges.slice(0, LIMIT) : collectionChanges;
  for (const r of cTodo) {
    try {
      const data = await withRetry(() => gql(COLLECTIONS_UPDATE, {
        collection: { id: r.collection.id, seo: { title: r.title, description: r.description } }
      }));
      const errs = (data.collectionUpdate && data.collectionUpdate.userErrors) || [];
      if (errs.length) throw new Error(JSON.stringify(errs).slice(0, 250));
      okC++;
    } catch (err) {
      failC++;
      console.log(`  FAILED ${r.collection.handle}: ${String(err.message || err).slice(0, 200)}`);
    }
  }

  console.log(`\nProducts    : ${okP} updated, ${failP} failed`);
  console.log(`Collections : ${okC} updated, ${failC} failed`);

  // ── verify by reading back ────────────────────────────────────────────────
  console.log('\n' + '='.repeat(70));
  console.log('VERIFY (re-read from Shopify)');
  console.log('='.repeat(70));
  const after = await pageAll(gql, PRODUCTS_QUERY, (d) => d.products, { q });
  const stillJunk = after.filter((p) => /brandloversofficial/i.test(String((p.seo && p.seo.title) || '')));

  // An absent override is not a missing title: Shopify renders the product title.
  // Judge the page by what the browser will actually show, not by the stored field.
  const effective = after.map((p) => {
    const override = p.seo && p.seo.title;
    const t = String(override == null ? (p.title || '') : override);
    return { p, override, text: t, rendered: t.length + (t.includes(SHOP_NAME) ? 0 : THEME_SUFFIX) };
  });
  const inherits = effective.filter((e) => e.override == null).length;
  const overridden = effective.length - inherits;
  const noTitleAtAll = effective.filter((e) => !e.text.trim());
  const over60 = effective.filter((e) => e.rendered > TITLE_MAX);

  // Duplicates only matter where an override was written; inherited titles are unique
  // by construction, since the differentiator exists precisely to separate them.
  const overrideKeys = effective.filter((e) => e.override != null).map((e) => e.text.toLowerCase());
  const dupes = overrideKeys.length - new Set(overrideKeys).size;

  console.log(`  products re-read                : ${after.length}`);
  console.log(`  titles inheriting product title : ${inherits}`);
  console.log(`  explicit title overrides        : ${overridden}`);
  console.log(`  pages with no title at all      : ${noTitleAtAll.length}`);
  console.log(`  titles still naming the store   : ${stillJunk.length}`);
  console.log(`  rendered titles over ${TITLE_MAX} chars    : ${over60.length}`);
  console.log(`  duplicate overrides             : ${dupes}`);
  console.log(noTitleAtAll.length === 0 && stillJunk.length === 0 && dupes === 0
    ? '\nRESULT: clean. Every page renders a title.'
    : '\nRESULT: review the counts above.');
})().catch((err) => {
  console.error('FATAL: ' + ((err && err.stack) || err));
  process.exit(1);
});

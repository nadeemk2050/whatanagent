#!/usr/bin/env node
// Brand Lovers PK — Product-Specific SEO & Search Tagging
// Adds clean, accurate, product-specific structured tags to EVERY active product
// (preserving existing useful tags, URL handles, titles, prices, and images):
//   - brand:<slug>      (unified brand)
//   - type:<slug>       (standardized product type)
//   - dept:<slug>       (makeup | skincare | haircare | body-care | fragrance | tools | wellness)
//   - skin:<slug>       (only when true from title/description/type)
//   - ingredient:<slug> (only when genuinely present in title/description)
//   - finish:<slug>     (only when genuinely present in makeup/lip title/description)
//   - need:<slug>       (verified concern tags, preserved & kept in sync)
//   - origin:<slug>     (k-beauty / luxury / drugstore where unmistakable)
//
// Modes:
//   --dry-public   Run offline against public /products.json (no creds required)
//   --apply        Write changes live to Shopify Admin API

const API_VERSION = process.env.SHOPIFY_API_VERSION || '2026-10';
const STORE = (process.env.BRANDLOVERS_STORE_URL || 'brandloversofficial.myshopify.com')
  .replace(/^https?:\/\//, '')
  .replace(/\/+$/, '');
const PUBLIC_BASE = 'https://brandloversofficialpk.com';
const CLIENT_ID = String(process.env.BRANDLOVERS_CLIENT_ID || '').trim();
const CLIENT_SECRET = String(process.env.BRANDLOVERS_CLIENT_SECRET || '').trim();
const DRY_PUBLIC = process.argv.includes('--dry-public');
const APPLY = process.argv.includes('--apply');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const slugify = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

const stripHtml = (s) => String(s || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

function getDepartment(productType = '') {
  const t = String(productType).toLowerCase();
  if (/hair|shampoo|conditioner/.test(t)) return 'haircare';
  if (/fragrance/.test(t)) return 'fragrance';
  if (/brush|tool/.test(t)) return 'tools';
  if (/supplement|wellness/.test(t)) return 'wellness';
  if (/body/.test(t)) return 'body-care';
  if (/cleanser|toner|essence|serum|treatment|moisturizer|sunscreen|mask|exfoliant|eye care|skincare/.test(t)) {
    return 'skincare';
  }
  return 'makeup';
}

const KBEAUTY_BRANDS = new Set([
  'anua', 'beauty of joseon', 'celimax', 'dr. althea', 'etude', 'fino',
  'laneige', 'medicube', 'numbuzin', 'arencia', 'cosrx'
]);

const INGREDIENT_RULES = [
  ['ingredient:niacinamide', /\bniacinamide\b/i],
  ['ingredient:hyaluronic-acid', /\bhyaluronic\s*acid|\bhyaluron\b/i],
  ['ingredient:salicylic-acid', /\bsalicylic\s*acid|\bbha\b/i],
  ['ingredient:glycolic-acid', /\bglycolic\s*acid|\baha\b/i],
  ['ingredient:azelaic-acid', /\bazelaic\s*acid|\bazelaic\b/i],
  ['ingredient:tranexamic-acid', /\btranexamic|\btxa\b/i],
  ['ingredient:retinol', /\bretinol\b/i],
  ['ingredient:retinal', /\bretinal\b|\bretinaldehyde\b/i],
  ['ingredient:tretinoin', /\btretinoin|\bacretin\b/i],
  ['ingredient:vitamin-c', /\bvitamin\s*c\b|\bascorbic\b/i],
  ['ingredient:ceramides', /\bceramide/i],
  ['ingredient:benzoyl-peroxide', /\bbenzoyl\s*peroxide|\bpanoxyl\b/i],
  ['ingredient:peptides', /\bpeptide/i],
  ['ingredient:squalane', /\bsqualane\b/i],
  ['ingredient:centella', /\bcentella|\bcica\b/i],
  ['ingredient:rosemary', /\brosemary\b/i],
  ['ingredient:keratin', /\bkeratin\b/i],
  ['ingredient:collagen', /\bcollagen\b/i],
  ['ingredient:spf', /\bspf\s*\d+/i],
  ['ingredient:shea-butter', /\bshea\s*butter\b/i],
  ['ingredient:rice-water', /\brice\s*(?:water|extract|ferment|toner)\b/i],
  ['ingredient:zinc', /\bzinc\b/i],
];

const SKIN_TYPE_RULES = [
  ['skin:oily', /\boily\s*skin\b|\boil[- ]free\b|\bmattif|\bshine[- ]control\b|\bsebum\b/i],
  ['skin:dry', /\bdry\s*skin\b|\bnormal\s*to\s*dry\b|\bvery\s*dry\b|\bdeeply\s*hydrat/i],
  ['skin:combination', /\bcombination\s*skin\b|\ball\s*skin\s*types\b/i],
  ['skin:sensitive', /\bsensitive\s*skin\b|\bfragrance[- ]free\b|\bhypoallergenic\b|\bcalm(?:s|ing)\b|\bsooth(?:es|ing)\b/i],
  ['skin:acne-prone', /\bacne[- ]prone\b|\bblemish[- ]prone\b|\bnon[- ]comedogenic\b|\bbreakout/i],
];

const FINISH_RULES = [
  ['finish:matte', /\bmatte\b/i],
  ['finish:dewy', /\bdewy\b|\bglass\s*skin\b/i],
  ['finish:luminous', /\bluminous\b|\bradiant\b|\bglow(?:ing|y)?\b/i],
  ['finish:satin', /\bsatin\b|\bsoft[- ]matte\b/i],
  ['finish:glossy', /\bglossy\b|\bvinyl\b|\bhigh[- ]shine\b|\bplumping\s*gloss\b/i],
  ['finish:sheer', /\bsheer\b|\bnatural\s*finish\b|\bbuildable\b/i],
  ['finish:full-coverage', /\bfull\s*coverage\b|\b24h(?:r|our)?\b/i],
  ['finish:waterproof', /\bwaterproof\b|\bsmudge[- ]proof\b|\btransfer[- ]proof\b|\bno[- ]budge\b/i],
];

function buildStructuredTags(product) {
  const title = String(product.title || '').trim();
  const vendor = String(product.vendor || '').trim();
  const productType = String(product.productType || product.product_type || '').trim();
  const body = stripHtml(product.descriptionHtml || product.body_html || '').slice(0, 1000);
  const text = `${title} ${body}`;
  const dept = getDepartment(productType);

  const tags = new Set();

  if (vendor) tags.add(`brand:${slugify(vendor)}`);
  if (productType) tags.add(`type:${slugify(productType)}`);
  tags.add(`dept:${dept}`);

  if (KBEAUTY_BRANDS.has(vendor.toLowerCase())) tags.add('origin:k-beauty');

  for (const [tag, re] of INGREDIENT_RULES) {
    if (re.test(text)) tags.add(tag);
  }

  for (const [tag, re] of SKIN_TYPE_RULES) {
    if (re.test(text)) tags.add(tag);
  }

  if (dept === 'makeup') {
    for (const [tag, re] of FINISH_RULES) {
      if (re.test(text)) tags.add(tag);
    }
  }

  // Cap newly added structured tags per product cleanly (existing tags preserved separately)
  return [...tags];
}

// Also generate clean plain-text search tags (max 2-3 high-value keywords if missing)
function buildSearchPhraseTags(product) {
  const vendor = String(product.vendor || '').trim();
  const productType = String(product.productType || product.product_type || '').trim();
  const out = [];
  if (vendor && productType) {
    out.push(`${vendor} ${productType}`.toLowerCase());
  }
  if (KBEAUTY_BRANDS.has(vendor.toLowerCase())) {
    out.push('korean skincare pakistan');
  }
  return out;
}

function mergeTags(existingRaw, newTags) {
  const existing = Array.isArray(existingRaw)
    ? existingRaw.map((t) => String(t).trim()).filter(Boolean)
    : String(existingRaw || '').split(',').map((t) => t.trim()).filter(Boolean);

  const seenLower = new Set(existing.map((t) => t.toLowerCase()));
  const merged = [...existing];
  let added = 0;

  for (const t of newTags) {
    const k = String(t).trim();
    if (!k) continue;
    const kl = k.toLowerCase();
    if (!seenLower.has(kl)) {
      seenLower.add(kl);
      merged.push(k);
      added++;
    }
  }
  return { merged, added };
}

async function runDryPublic() {
  const products = [];
  for (let page = 1; page <= 10; page++) {
    const res = await fetch(`${PUBLIC_BASE}/products.json?limit=250&page=${page}`);
    if (!res.ok) break;
    const data = await res.json();
    if (!data.products?.length) break;
    products.push(...data.products);
    if (data.products.length < 250) break;
  }

  let totalAdded = 0;
  let productsUpdated = 0;
  const tagPrefixCounts = {};
  const samples = [];

  for (const p of products) {
    const addedList = [...buildStructuredTags(p), ...buildSearchPhraseTags(p)];
    const { merged, added } = mergeTags(p.tags, addedList);
    if (added > 0) {
      productsUpdated++;
      totalAdded += added;
    }
    for (const t of addedList) {
      const pref = t.includes(':') ? t.split(':')[0] + ':*' : 'phrase';
      tagPrefixCounts[pref] = (tagPrefixCounts[pref] || 0) + 1;
    }
    if (samples.length < 5) {
      samples.push({
        title: p.title,
        vendor: p.vendor,
        type: p.product_type,
        addedTags: addedList
      });
    }
  }

  console.log(JSON.stringify({
    mode: 'DRY_PUBLIC',
    totalProducts: products.length,
    productsToUpdate: productsUpdated,
    totalNewTags: totalAdded,
    avgNewTagsPerProduct: Number((totalAdded / Math.max(1, products.length)).toFixed(1)),
    tagPrefixCounts,
    samples
  }, null, 2));
}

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
  if (!json.access_token) throw new Error('no access_token');
  return json.access_token;
}

async function gql(token, query, variables = {}, attempt = 0) {
  const res = await fetch(`https://${STORE}/admin/api/${API_VERSION}/graphql.json`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': token },
    body: JSON.stringify({ query, variables })
  });
  if (res.status === 429 && attempt < 5) {
    await sleep(1200 * (attempt + 1));
    return gql(token, query, variables, attempt + 1);
  }
  const json = await res.json();
  if (json.errors?.length) {
    const throttled = json.errors.some((e) => e.extensions?.code === 'THROTTLED');
    if (throttled && attempt < 5) {
      await sleep(1200 * (attempt + 1));
      return gql(token, query, variables, attempt + 1);
    }
    throw new Error(JSON.stringify(json.errors).slice(0, 300));
  }
  return json.data;
}

async function runAdmin() {
  if (!CLIENT_ID || !CLIENT_SECRET) {
    console.error('BRANDLOVERS_CLIENT_ID and BRANDLOVERS_CLIENT_SECRET must be set.');
    process.exit(1);
  }
  const token = await getToken();

  let cursor = null;
  const products = [];
  do {
    const data = await gql(token, `
      query ($cursor: String) {
        products(first: 100, after: $cursor, query: "status:active") {
          pageInfo { hasNextPage endCursor }
          nodes { id handle title vendor productType tags descriptionHtml }
        }
      }
    `, { cursor });
    const conn = data.products;
    products.push(...conn.nodes);
    cursor = conn.pageInfo.hasNextPage ? conn.pageInfo.endCursor : null;
  } while (cursor);

  console.log(`Loaded ${products.length} active products. Mode: ${APPLY ? 'APPLY' : 'DRY_RUN'}`);

  let updated = 0;
  let skipped = 0;
  let failed = 0;
  let totalTagsAdded = 0;

  for (const p of products) {
    const newTags = [...buildStructuredTags(p), ...buildSearchPhraseTags(p)];
    const { merged, added } = mergeTags(p.tags, newTags);
    if (added === 0) {
      skipped++;
      continue;
    }
    if (!APPLY) {
      updated++;
      totalTagsAdded += added;
      continue;
    }
    try {
      const data = await gql(token, `
        mutation ($input: ProductInput!) {
          productUpdate(input: $input) {
            product { id }
            userErrors { field message }
          }
        }
      `, { input: { id: p.id, tags: merged } });
      const errs = data.productUpdate?.userErrors || [];
      if (errs.length) throw new Error(JSON.stringify(errs));
      updated++;
      totalTagsAdded += added;
      await sleep(160);
    } catch (e) {
      failed++;
      console.error(`FAIL ${p.handle}: ${e.message}`);
    }
  }

  console.log(`SEO Tagging -> updated: ${updated}, skipped: ${skipped}, failed: ${failed}, totalTagsAdded: ${totalTagsAdded}`);
}

if (DRY_PUBLIC) {
  runDryPublic().catch((e) => { console.error(e); process.exit(1); });
} else {
  runAdmin().catch((e) => { console.error(e); process.exit(1); });
}

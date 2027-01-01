#!/usr/bin/env node
// Brand Lovers PK — Safe Full-Catalog SEO & GMC Cleanup (629+ products)
//
// 1. Standardizes split vendor names (NARS, Huda Beauty, CeraVe, e.l.f., Benefit,
//    Maybelline New York, OLAPLEX, Hourglass, MAC, Natasha Denona, Milk Makeup, K18,
//    and replaces "brand lovers official" on The Saharan Blush with "Juvia's Place").
// 2. Fixes clear searchable typos & repeated words in product titles while PRESERVING
//    all URL handles so Google indexing is never broken.
// 3. Moves risky GMC listings to DRAFT (reversible, nothing deleted):
//    - Products where ALL variants are priced <= 0 PKR
//    - Products with 0 images
//    - Duplicate Too Faced Honey foundation handle ending in "-1"
//
// Dry-run by default. Pass --apply to write live to Shopify.

const API_VERSION = process.env.SHOPIFY_API_VERSION || '2026-10';
const STORE = (process.env.BRANDLOVERS_STORE_URL || 'brandloversofficial.myshopify.com')
  .replace(/^https?:\/\//, '')
  .replace(/\/+$/, '');
const CLIENT_ID = String(process.env.BRANDLOVERS_CLIENT_ID || '').trim();
const CLIENT_SECRET = String(process.env.BRANDLOVERS_CLIENT_SECRET || '').trim();
const APPLY = process.argv.includes('--apply');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const VENDOR_MAP = new Map([
  ['nars', 'NARS'],
  ['huda beauty', 'Huda Beauty'],
  ['cerave', 'CeraVe'],
  ['elf', 'e.l.f.'],
  ['e.l.f', 'e.l.f.'],
  ['e.l.f.', 'e.l.f.'],
  ['benefit', 'Benefit'],
  ['maybelline new', 'Maybelline New York'],
  ['maybelline new york', 'Maybelline New York'],
  ['olaplex', 'OLAPLEX'],
  ['hourglass vanish', 'Hourglass'],
  ['mac', 'MAC'],
  ['natasha denona', 'Natasha Denona'],
  ['milk makeup', 'Milk Makeup'],
  ['k18 biomimetic', 'K18']
]);

const EXACT_HANDLE_VENDOR = {
  'the-saharan-blush-vol-1-27-g': "Juvia's Place"
};

const DRAFT_DUPLICATE_HANDLES = new Set([
  'too-faced-born-this-way-undetectable-medium-to-full-coverage-foundation-honey-30-ml-1'
]);

function fixTitle(raw) {
  let t = String(raw || '').trim();
  const orig = t;

  t = t.replace(/\bCera\s+ve\b/gi, 'CeraVe');
  t = t.replace(/\bOLAPLEX\s+N\*(\d+(?:\.\d+)?)\b/gi, 'OLAPLEX No. $1');
  t = t.replace(/\bAirspun\s+lose\s+face\s+powder\b/gi, 'Airspun Loose Face Powder');
  t = t.replace(/\bAnastasia\s+Reverly\s+Hills\b/gi, 'Anastasia Beverly Hills');
  t = t.replace(/\bMaybe\s+line\s+New\s+York\b/gi, 'Maybelline New York');
  t = t.replace(/\s+Net\s+wet\b/gi, '');
  t = t.replace(/\bpowder\s+blush\s+Blush\b/gi, 'Powder Blush');
  t = t.replace(/\bLa\s+Roche-posay\b/gi, 'La Roche-Posay');
  t = t.replace(/\bAnthios\b/gi, 'Anthelios');
  t = t.replace(/\binvisible\s+invisible\s+finish\b/gi, 'Invisible Finish');
  t = t.replace(
    /Morphe\s+cheek\s+Thrills\s+Multi\s*-?\s*Finish\s+Face\s+Trio\s+Trio\s+De\s+Blushs\s+Multi-Finis\s+Pour\s+Le\s+Visage/gi,
    'Morphe Cheek Thrills Multi-Finish Face Trio'
  );
  t = t.replace(/\bCool\s+pink\s+Rose\s+Friod\b/gi, 'Cool Pink');
  t = t.replace(/\s{2,}/g, ' ').trim();

  return t !== orig ? t : null;
}

if (!CLIENT_ID || !CLIENT_SECRET) {
  console.error('BRANDLOVERS_CLIENT_ID and BRANDLOVERS_CLIENT_SECRET must be set.');
  process.exit(1);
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

async function gql(token, query, variables, attempt = 0) {
  const res = await fetch(`https://${STORE}/admin/api/${API_VERSION}/graphql.json`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': token },
    body: JSON.stringify({ query, variables })
  });
  if (res.status === 429 && attempt < 6) {
    await sleep(Math.min(30000, Number(res.headers.get('retry-after') || 2) * 1000 * Math.pow(1.5, attempt)));
    return gql(token, query, variables, attempt + 1);
  }
  const text = await res.text();
  if (!res.ok) throw new Error(`GraphQL HTTP ${res.status}: ${text.slice(0, 300)}`);
  const json = JSON.parse(text);
  if (json.errors) {
    const msg = JSON.stringify(json.errors);
    if (/THROTTLED|Throttled/i.test(msg) && attempt < 6) {
      await sleep(Math.min(30000, 1500 * Math.pow(2, attempt)));
      return gql(token, query, variables, attempt + 1);
    }
    throw new Error('GraphQL errors: ' + msg.slice(0, 400));
  }
  return json.data;
}

const token = await getToken();
console.log(`=== Brand Lovers Full-Catalog Cleanup (${APPLY ? 'APPLY' : 'DRY RUN'}) ===`);

// Paginate all ACTIVE products
const products = [];
let cursor = null;
while (true) {
  const data = await gql(
    token,
    `query($cursor: String) {
      products(first: 100, after: $cursor, query: "status:active") {
        pageInfo { hasNextPage endCursor }
        edges {
          node {
            id
            handle
            title
            vendor
            status
            variants(first: 20) { edges { node { price } } }
            media(first: 1) { edges { node { id } } }
          }
        }
      }
    }`,
    { cursor }
  );
  const conn = data?.products;
  for (const e of conn?.edges || []) products.push(e.node);
  if (!conn?.pageInfo?.hasNextPage) break;
  cursor = conn.pageInfo.endCursor;
}

console.log(`Fetched ${products.length} active products from Shopify Admin.`);

const plan = [];
let vendorCount = 0;
let titleCount = 0;
let draftZeroPrice = 0;
let draftNoImage = 0;
let draftDup = 0;

for (const p of products) {
  const changes = {};
  const reasons = [];

  // 1. Vendor normalization
  const rawVendor = String(p.vendor || '').trim();
  const mappedVendor = EXACT_HANDLE_VENDOR[p.handle] || VENDOR_MAP.get(rawVendor.toLowerCase()) || null;
  if (mappedVendor && mappedVendor !== rawVendor) {
    changes.vendor = mappedVendor;
    reasons.push(`vendor: "${rawVendor}" -> "${mappedVendor}"`);
    vendorCount++;
  }

  // 2. Title typo / repeated-word fixes
  const newTitle = fixTitle(p.title);
  if (newTitle) {
    changes.title = newTitle;
    reasons.push(`title: "${p.title}" -> "${newTitle}"`);
    titleCount++;
  }

  // 3. Reversible DRAFT status for GMC-blocking listings
  const prices = (p.variants?.edges || []).map((e) => Number(e.node.price || 0));
  const allZero = prices.length > 0 && prices.every((v) => v <= 0);
  const noImage = (p.media?.edges || []).length === 0;
  const isDup = DRAFT_DUPLICATE_HANDLES.has(p.handle);

  if (allZero) {
    changes.status = 'DRAFT';
    reasons.push('status: ACTIVE -> DRAFT (all variants Rs. 0)');
    draftZeroPrice++;
  } else if (noImage) {
    changes.status = 'DRAFT';
    reasons.push('status: ACTIVE -> DRAFT (0 images)');
    draftNoImage++;
  } else if (isDup) {
    changes.status = 'DRAFT';
    reasons.push('status: ACTIVE -> DRAFT (duplicate -1 listing)');
    draftDup++;
  }

  if (Object.keys(changes).length > 0) {
    plan.push({ id: p.id, handle: p.handle, changes, reasons });
  }
}

console.log(`Planned updates: ${plan.length} products`);
console.log(`  - Vendor standardized: ${vendorCount}`);
console.log(`  - Title typos/repeats fixed: ${titleCount}`);
console.log(`  - Moved to DRAFT (Rs. 0): ${draftZeroPrice}`);
console.log(`  - Moved to DRAFT (no image): ${draftNoImage}`);
console.log(`  - Moved to DRAFT (duplicate): ${draftDup}`);

if (!APPLY) {
  for (const x of plan.slice(0, 40)) console.log(`  [PLAN] ${x.handle}: ${x.reasons.join(' | ')}`);
  console.log('Dry run complete. Pass --apply to write live.');
  process.exit(0);
}

let ok = 0;
let fail = 0;
for (const x of plan) {
  try {
    const res = await gql(
      token,
      `mutation UpdateProd($input: ProductInput!) {
        productUpdate(input: $input) {
          product { id handle }
          userErrors { field message }
        }
      }`,
      { input: { id: x.id, ...x.changes } }
    );
    const uErrs = res?.productUpdate?.userErrors || [];
    if (uErrs.length) {
      console.error(`  [ERR] ${x.handle}:`, JSON.stringify(uErrs));
      fail++;
    } else {
      console.log(`  [OK] ${x.handle}: ${x.reasons.join(' | ')}`);
      ok++;
    }
    await sleep(350);
  } catch (e) {
    console.error(`  [FAIL] ${x.handle}:`, e.message);
    fail++;
  }
}

console.log(`\n=== Cleanup Summary ===`);
console.log(`Updated: ${ok} | Failed: ${fail}`);
if (fail) process.exit(1);

#!/usr/bin/env node
// Brand Lovers PK — Safe Shopify URL Redirect Creator (idempotent, no duplicates, no chains)
//
// Creates ONLY the 16 exact, 100%-verified Class A redirects (<=20).
// Checks existing Shopify redirects first so it never duplicates.
// Does NOT touch any product title, handle, price, theme, or credential.

const API_VERSION = process.env.SHOPIFY_API_VERSION || '2026-10';
const STORE = (process.env.BRANDLOVERS_STORE_URL || 'brandloversofficial.myshopify.com')
  .replace(/^https?:\/\//, '')
  .replace(/\/+$/, '');
const CLIENT_ID = String(process.env.BRANDLOVERS_CLIENT_ID || '').trim();
const CLIENT_SECRET = String(process.env.BRANDLOVERS_CLIENT_SECRET || '').trim();
const APPLY = process.argv.includes('--apply');

const REDIRECTS = [
  {
    from: '/collections/skin/products/advanced-clinicals-anti-aging-rescue-cream-bulgarian-rose-16-oz-454-gm',
    to: '/products/advanced-clinicals-bulgarian-rose-anti-aging-rescue-cream-454-g',
    reason: 'Known Google Shopping 404 (handle word order changed + old /collections/skin path)'
  },
  {
    from: '/products/advanced-clinicals-anti-aging-rescue-cream-bulgarian-rose-16-oz-454-gm',
    to: '/products/advanced-clinicals-bulgarian-rose-anti-aging-rescue-cream-454-g',
    reason: 'Bare product path of known Google Shopping 404 (also returning HTTP 404)'
  },
  {
    from: '/collections/all/products/cerave-moisturising-lotion-562-ml',
    to: '/products/cera-ve-moisturizing-lotion-562-ml',
    reason: 'Google Page-1 #4 indexed URL returning HTTP 404 (UK vs US spelling handle)'
  },
  {
    from: '/products/anua-10-niacinamide-10-txa-4-anua-niacinamide-10-txa-4-serum',
    to: '/products/anua-10-niacinamide-10-txa-4-anua-niacinamide-10-txa-4-serum-30-ml',
    reason: 'Exact same product (live handle adds -30-ml)'
  },
  {
    from: '/products/olaplex-n-6-blond-smoother-leave-in-styling-treatment',
    to: '/products/olaplex-n-6-blond-smoother-leave-in-styling-treatment-100ml',
    reason: 'Exact same product (live handle adds -100ml)'
  },
  {
    from: '/products/one-size-setting-spray',
    to: '/products/one-size-setting-spray-143-ml',
    reason: 'Exact same product (live handle adds -143-ml)'
  },
  {
    from: '/products/panoxyl-acne-foaming-wash-for-face-body',
    to: '/products/panoxyl-acne-foaming-wash-for-face-body-156-g',
    reason: 'Exact same product (live handle adds -156-g)'
  },
  {
    from: '/products/ofra-blush-mai-tai-liquid-to-baked-and-smoothing-blush',
    to: '/products/ofra-blush-mai-tai-liquid-to-baked-and-smoothing-blush-10-g',
    reason: 'Exact same product (live handle adds -10-g)'
  },
  {
    from: '/products/ofra-blush-rose-ultra-pigmented-pressed-blush',
    to: '/products/ofra-blush-rose-ultra-pigmented-pressed-blush-10-g',
    reason: 'Exact same product (live handle adds -10-g)'
  },
  {
    from: '/products/ofra-pro-palette-refillable-pro-palette-with-mirror',
    to: '/products/ofra-pro-palette-refillable-pro-palette-with-mirror-34-ml',
    reason: 'Exact same product (live handle adds -34-ml)'
  },
  {
    from: '/products/nivea-crema-mani-3-in-1-anti-eta-q10',
    to: '/products/nivea-crema-mani-3-in-1-anti-eta-q10-100-ml-hand-cream',
    reason: 'Exact same product (live handle adds -100-ml-hand-cream)'
  },
  {
    from: '/products/natasha-denona-bronze-cheek-palette-15g',
    to: '/products/natasha-denona-bronze-cheek-face-glow-palette-15-g',
    reason: 'Exact same 15g palette'
  },
  {
    from: '/products/natasha-denona-love-face-eyeshadow-cheek-essential-palette',
    to: '/products/natasha-denona-love-face-palette-eye-cheek-essential-14-5-g',
    reason: 'Exact same palette (live handle adds -14-5-g)'
  },
  {
    from: '/products/laneige-besties-set-les-essentials',
    to: '/products/laneige-besties-set-les-essentials-30g-10ml-20ml-10ml-3g',
    reason: 'Exact same set (live handle adds sizes)'
  },
  {
    from: '/products/e-l-f-halo-glow-blush-beauty-wand-berry-radiant-copy',
    to: '/products/elf-halo-glow-beauty-wand-blush-cushion-tip-applicator-berry-radiant-10-ml',
    reason: 'Exact same shade Berry Radiant'
  },
  {
    from: '/products/elf-glow-reviver-lip-oil-infused-with-apricot-oil-shade-money-mauve-7-6-ml-damage-box-1',
    to: '/products/lf-glow-reviver-lip-oil-infused-with-apricot-oil-shade-money-mauve-7-6-ml',
    reason: 'Exact same shade Money Mauve 7.6 ml'
  }
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

console.log(`=== Brand Lovers URL Redirects (${APPLY ? 'APPLY' : 'DRY RUN'}) ===`);
console.log(`Redirects configured: ${REDIRECTS.length} (exact Class A matches)`);
for (const r of REDIRECTS) console.log(`  ${r.from} -> ${r.to}`);

if (!APPLY) {
  console.log('Dry run complete. Pass --apply with BRANDLOVERS_* secrets to create in Shopify.');
  process.exit(0);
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
  if (!res.ok) throw new Error(`token exchange failed ${res.status}`);
  const json = JSON.parse(text);
  if (!json.access_token) throw new Error('no access_token');
  return json.access_token;
}

async function gql(token, query, variables) {
  const res = await fetch(`https://${STORE}/admin/api/${API_VERSION}/graphql.json`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': token },
    body: JSON.stringify({ query, variables })
  });
  const json = await res.json();
  if (!res.ok || json.errors) {
    throw new Error(`GraphQL error HTTP ${res.status}: ${JSON.stringify(json.errors || json).slice(0, 300)}`);
  }
  return json.data;
}

const token = await getToken();

// Load existing redirects so we never duplicate
const existing = new Map();
let cursor = null;
while (true) {
  const data = await gql(
    token,
    `query($cursor: String) {
      urlRedirects(first: 100, after: $cursor) {
        pageInfo { hasNextPage endCursor }
        edges { node { id path target } }
      }
    }`,
    { cursor }
  );
  const conn = data?.urlRedirects;
  for (const e of conn?.edges || []) existing.set(e.node.path, e.node);
  if (!conn?.pageInfo?.hasNextPage) break;
  cursor = conn.pageInfo.endCursor;
}
console.log(`Existing Shopify redirects loaded: ${existing.size}`);

let created = 0;
let updated = 0;
let skipped = 0;
let failed = 0;

for (const r of REDIRECTS) {
  const ex = existing.get(r.from);
  if (ex) {
    if (ex.target === r.to) {
      console.log(`  [EXISTS OK] ${r.from} -> ${ex.target}`);
      skipped++;
      continue;
    }
    if (ex.target === '/collections/all') {
      try {
        const upRes = await gql(
          token,
          `mutation UpdateRedirect($id: ID!, $urlRedirect: UrlRedirectInput!) {
            urlRedirectUpdate(id: $id, urlRedirect: $urlRedirect) {
              urlRedirect { id path target }
              userErrors { field message }
            }
          }`,
          { id: ex.id, urlRedirect: { path: r.from, target: r.to } }
        );
        const uErrs = upRes?.urlRedirectUpdate?.userErrors || [];
        if (uErrs.length) {
          console.error(`  [UPDATE ERR] ${r.from}:`, JSON.stringify(uErrs));
          failed++;
        } else {
          console.log(`  [UPDATED] ${r.from}: /collections/all -> ${r.to}`);
          updated++;
        }
        await sleep(300);
      } catch (e) {
        console.error(`  [UPDATE FAIL] ${r.from}:`, e.message);
        failed++;
      }
      continue;
    }
    console.log(`  [EXISTS SKIP] ${r.from} -> ${ex.target} (DIFFERENT TARGET, left untouched)`);
    skipped++;
    continue;
  }
  try {
    const res = await gql(
      token,
      `mutation CreateRedirect($urlRedirect: UrlRedirectInput!) {
        urlRedirectCreate(urlRedirect: $urlRedirect) {
          urlRedirect { id path target }
          userErrors { field message }
        }
      }`,
      { urlRedirect: { path: r.from, target: r.to } }
    );
    const uErrs = res?.urlRedirectCreate?.userErrors || [];
    if (uErrs.length) {
      console.error(`  [ERR] ${r.from}:`, JSON.stringify(uErrs));
      failed++;
    } else {
      console.log(`  [CREATED] ${r.from} -> ${r.to}`);
      created++;
    }
    await sleep(300);
  } catch (e) {
    console.error(`  [FAIL] ${r.from}:`, e.message);
    failed++;
  }
}

console.log(`\n=== Redirect Summary ===`);
console.log(`Created: ${created} | Updated: ${updated} | Already OK/Skipped: ${skipped} | Failed: ${failed}`);
if (failed) process.exit(1);

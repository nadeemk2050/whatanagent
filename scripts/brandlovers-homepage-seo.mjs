#!/usr/bin/env node
// Brand Lovers PK — Homepage product SEO + vendor + FAQ + brand hub updater.
//
// Dry-run by default (prints exactly what would change, writes nothing).
// Pass --apply to write to Shopify via Admin GraphQL API (uses client credentials
// from BRANDLOVERS_CLIENT_ID / BRANDLOVERS_CLIENT_SECRET).
//
// Usage:
//   node scripts/brandlovers-homepage-seo.mjs --index 1
//   node scripts/brandlovers-homepage-seo.mjs --handle morphe-best-of-blends-8-pieces-face-eyes-brush-set
//   node scripts/brandlovers-homepage-seo.mjs --all --brand-hub
//   node scripts/brandlovers-homepage-seo.mjs --all --brand-hub --apply

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MANIFEST_PATH = path.join(__dirname, 'brandlovers-homepage-seo.json');

const API_VERSION = process.env.SHOPIFY_API_VERSION || '2026-10';
const STORE = (process.env.BRANDLOVERS_STORE_URL || 'brandloversofficial.myshopify.com')
  .replace(/^https?:\/\//, '')
  .replace(/\/+$/, '');
const CLIENT_ID = String(process.env.BRANDLOVERS_CLIENT_ID || '').trim();
const CLIENT_SECRET = String(process.env.BRANDLOVERS_CLIENT_SECRET || '').trim();

const args = process.argv.slice(2);
const flagValue = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
};
const APPLY = args.includes('--apply');
const ALL = args.includes('--all');
const INCLUDE_HUB = args.includes('--brand-hub');
const TARGET_HANDLE = flagValue('--handle');
const TARGET_INDEX = flagValue('--index') ? Number(flagValue('--index')) : null;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
const items = ALL
  ? manifest.products
  : TARGET_HANDLE
    ? manifest.products.filter((p) => p.handle === TARGET_HANDLE)
    : TARGET_INDEX
      ? manifest.products.filter((p) => p.index === TARGET_INDEX)
      : [manifest.products[0]];

if (!items.length) {
  console.error('No matching products found in manifest:', { ALL, TARGET_HANDLE, TARGET_INDEX });
  process.exit(1);
}

const hubKeys = INCLUDE_HUB
  ? [...new Set(items.map((p) => p.brandKey).filter(Boolean))]
  : [];

console.log(`=== Brand Lovers Homepage SEO Updater (${APPLY ? 'APPLY' : 'DRY RUN'}) ===`);
console.log(`Products selected: ${items.length} | Brand hubs selected: ${hubKeys.length}`);

let lengthWarnings = 0;
for (const item of items) {
  const tLen = (item.seoTitle || '').length;
  const dLen = (item.seoDescription || '').length;
  if (tLen > 60 || dLen > 155 || dLen < 70) {
    lengthWarnings++;
    console.warn(`  [WARN] #${item.index} ${item.handle}: seoTitle=${tLen}, seoDescription=${dLen}`);
  }
  console.log(`#${item.index} [${item.vendor}] ${item.handle}`);
  console.log(`   title: ${item.title}`);
  console.log(`   seo:   "${item.seoTitle}" (${tLen}) | desc (${dLen})`);
}

if (hubKeys.length) {
  console.log('\nBrand Hubs:');
  for (const key of hubKeys) {
    const hub = manifest.brandHubs?.[key];
    if (!hub) {
      console.warn(`  [WARN] missing brandHubs.${key}`);
      continue;
    }
    console.log(`  /collections/${hub.handle} — "${hub.seoTitle}" (${hub.seoTitle.length})`);
  }
}

if (lengthWarnings) {
  console.warn(`\nLength warnings: ${lengthWarnings}`);
}

if (!APPLY) {
  console.log('\nDry run complete. Re-run with --apply (and BRANDLOVERS_CLIENT_ID / BRANDLOVERS_CLIENT_SECRET set) to push live.');
  process.exit(0);
}

if (!CLIENT_ID || !CLIENT_SECRET) {
  console.error('BRANDLOVERS_CLIENT_ID and BRANDLOVERS_CLIENT_SECRET must be set when using --apply.');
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
  if (!json.access_token) throw new Error('token response had no access_token');
  return json.access_token;
}

async function gql(token, query, variables, attempt = 0) {
  const res = await fetch(`https://${STORE}/admin/api/${API_VERSION}/graphql.json`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Shopify-Access-Token': token
    },
    body: JSON.stringify({ query, variables })
  });
  if (res.status === 429 && attempt < 6) {
    const wait = Math.min(30000, Number(res.headers.get('retry-after') || 2) * 1000 * Math.pow(1.5, attempt));
    console.log(`  429 rate limited, waiting ${Math.round(wait)}ms`);
    await sleep(wait);
    return gql(token, query, variables, attempt + 1);
  }
  const text = await res.text();
  if (!res.ok) throw new Error(`GraphQL HTTP ${res.status}: ${text.slice(0, 300)}`);
  const json = JSON.parse(text);
  if (json.errors) {
    const msg = JSON.stringify(json.errors);
    if (/THROTTLED|Throttled/i.test(msg) && attempt < 6) {
      const wait = Math.min(30000, 1500 * Math.pow(2, attempt));
      console.log(`  throttled, waiting ${wait}ms`);
      await sleep(wait);
      return gql(token, query, variables, attempt + 1);
    }
    throw new Error('GraphQL errors: ' + msg.slice(0, 400));
  }
  return json.data;
}

const token = await getToken();
console.log(`\nAcquired Shopify Admin token for ${STORE}.`);

let updatedProducts = 0;
let missingProducts = 0;
let failedProducts = 0;

for (const item of items) {
  try {
    const prodData = await gql(
      token,
      `query($handle: String!) {
        productByHandle(handle: $handle) {
          id
          title
          vendor
          featuredMedia { id }
        }
      }`,
      { handle: item.handle }
    );

    const existing = prodData?.productByHandle;
    if (!existing) {
      console.warn(`  [SKIP] #${item.index} handle not found on Shopify: ${item.handle}`);
      missingProducts++;
      continue;
    }

    const updateRes = await gql(
      token,
      `mutation UpdateProduct($input: ProductInput!) {
        productUpdate(input: $input) {
          product { id handle title vendor seo { title description } }
          userErrors { field message }
        }
      }`,
      {
        input: {
          id: existing.id,
          title: item.title,
          vendor: item.vendor,
          productType: item.productType,
          descriptionHtml: item.descriptionHtml,
          seo: {
            title: item.seoTitle,
            description: item.seoDescription
          },
          metafields: item.faqs?.length
            ? [
                {
                  namespace: 'custom',
                  key: 'faq_json',
                  type: 'json',
                  value: JSON.stringify(item.faqs)
                }
              ]
            : []
        }
      }
    );

    const userErrors = updateRes?.productUpdate?.userErrors || [];
    if (userErrors.length) {
      console.error(`  [ERR] #${item.index} ${item.handle}:`, JSON.stringify(userErrors));
      failedProducts++;
      continue;
    }

    console.log(`  [OK] #${item.index} ${item.handle} (vendor: "${existing.vendor}" -> "${item.vendor}")`);
    updatedProducts++;

    if (item.imageAlt && existing.featuredMedia?.id) {
      const mediaRes = await gql(
        token,
        `mutation UpdateMedia($productId: ID!, $media: [UpdateMediaInput!]!) {
          productUpdateMedia(productId: $productId, media: $media) {
            media { ... on MediaImage { id alt } }
            mediaUserErrors { field message }
          }
        }`,
        {
          productId: existing.id,
          media: [{ id: existing.featuredMedia.id, alt: item.imageAlt }]
        }
      );
      const mediaErrors = mediaRes?.productUpdateMedia?.mediaUserErrors || [];
      if (mediaErrors.length) {
        console.warn(`    [MEDIA WARN] #${item.index}:`, JSON.stringify(mediaErrors));
      }
    }

    await sleep(550);
  } catch (err) {
    console.error(`  [FAIL] #${item.index} ${item.handle}:`, err.message);
    failedProducts++;
  }
}

let updatedHubs = 0;
let missingHubs = 0;
let failedHubs = 0;

for (const key of hubKeys) {
  const hub = manifest.brandHubs?.[key];
  if (!hub) continue;
  try {
    const colData = await gql(
      token,
      `query($handle: String!) {
        collectionByHandle(handle: $handle) { id handle title }
      }`,
      { handle: hub.handle }
    );
    const existingCol = colData?.collectionByHandle;
    if (!existingCol) {
      console.warn(`  [HUB MISSING] /collections/${hub.handle} does not exist yet`);
      missingHubs++;
      continue;
    }

    const colUpdate = await gql(
      token,
      `mutation UpdateCol($input: CollectionInput!) {
        collectionUpdate(input: $input) {
          collection { id handle title seo { title description } }
          userErrors { field message }
        }
      }`,
      {
        input: {
          id: existingCol.id,
          title: hub.title,
          descriptionHtml: hub.descriptionHtml,
          seo: {
            title: hub.seoTitle,
            description: hub.seoDescription
          }
        }
      }
    );
    const colErrors = colUpdate?.collectionUpdate?.userErrors || [];
    if (colErrors.length) {
      console.error(`  [HUB ERR] /collections/${hub.handle}:`, JSON.stringify(colErrors));
      failedHubs++;
      continue;
    }
    console.log(`  [HUB OK] /collections/${hub.handle}`);
    updatedHubs++;
    await sleep(550);
  } catch (err) {
    console.error(`  [HUB FAIL] /collections/${hub.handle}:`, err.message);
    failedHubs++;
  }
}

console.log(`\n=== Summary ===`);
console.log(`Products: ${updatedProducts} updated, ${missingProducts} missing, ${failedProducts} failed`);
console.log(`Brand Hubs: ${updatedHubs} updated, ${missingHubs} missing, ${failedHubs} failed`);
if (failedProducts || failedHubs) process.exit(1);

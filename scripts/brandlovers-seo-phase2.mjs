#!/usr/bin/env node
// Brand Lovers PK — Phase 2 SEO & GMC Fix Runner
//   1. Fixes conflicting /pages/shipping-policy and /pages/return-exchange-policy pages
//   2. Creates missing brand hub collections (k18, acretin, celimax) from scripts/brandlovers-homepage-seo.json
//   3. Publishes 4 high-intent Pakistan SEO blog articles to /blogs/news
//
// Dry-run by default. Pass --apply to write live to Shopify.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PHASE2_PATH = path.join(__dirname, 'brandlovers-seo-phase2.json');
const HUBS_PATH = path.join(__dirname, 'brandlovers-homepage-seo.json');

const API_VERSION = process.env.SHOPIFY_API_VERSION || '2026-10';
const STORE = (process.env.BRANDLOVERS_STORE_URL || 'brandloversofficial.myshopify.com')
  .replace(/^https?:\/\//, '')
  .replace(/\/+$/, '');
const CLIENT_ID = String(process.env.BRANDLOVERS_CLIENT_ID || '').trim();
const CLIENT_SECRET = String(process.env.BRANDLOVERS_CLIENT_SECRET || '').trim();
const APPLY = process.argv.includes('--apply');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const phase2 = JSON.parse(fs.readFileSync(PHASE2_PATH, 'utf8'));
const hubsManifest = JSON.parse(fs.readFileSync(HUBS_PATH, 'utf8'));

const MISSING_HUBS = [
  { key: 'k18', vendor: 'K18' },
  { key: 'acretin', vendor: 'Acretin' },
  { key: 'celimax', vendor: 'Celimax' }
];

console.log(`=== Brand Lovers SEO Phase 2 (${APPLY ? 'APPLY' : 'DRY RUN'}) ===`);
console.log(`Policies to align: ${phase2.policies.length}`);
for (const p of phase2.policies) console.log(`  /pages/${p.handle} — "${p.title}" (${p.bodyHtml.length} bytes)`);
console.log(`Brand hubs to ensure: ${MISSING_HUBS.length}`);
for (const h of MISSING_HUBS) console.log(`  /collections/${h.key} (vendor == "${h.vendor}")`);
console.log(`Blog articles to publish (/blogs/news): ${phase2.articles.length}`);
for (const a of phase2.articles) console.log(`  /blogs/news/${a.handle} — "${a.title}"`);

if (!APPLY) {
  console.log('\nDry run complete. Pass --apply with BRANDLOVERS_* secrets to push live.');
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
  if (!res.ok) throw new Error(`token exchange failed ${res.status}: ${text.slice(0, 200)}`);
  const json = JSON.parse(text);
  if (!json.access_token) throw new Error('no access_token');
  console.log('Granted scopes:', json.scope || '(unknown)');
  return json.access_token;
}

async function gql(token, query, variables, attempt = 0) {
  const res = await fetch(`https://${STORE}/admin/api/${API_VERSION}/graphql.json`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': token },
    body: JSON.stringify({ query, variables })
  });
  if (res.status === 429 && attempt < 6) {
    const wait = Math.min(30000, Number(res.headers.get('retry-after') || 2) * 1000 * Math.pow(1.5, attempt));
    await sleep(wait);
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
let errors = 0;

// Find Online Store publication ID so newly created collections are visible on the storefront
let onlineStorePubId = null;
try {
  const pubData = await gql(token, `{ publications(first: 20) { edges { node { id name } } } }`);
  const osPub = pubData?.publications?.edges?.find((e) => /online store/i.test(e.node.name));
  onlineStorePubId = osPub?.node?.id || null;
  console.log('Online Store publication:', onlineStorePubId || 'NOT FOUND');
} catch (e) {
  console.warn('Could not query publications:', e.message);
}

// ── 1. Align conflicting /pages/shipping-policy and /pages/return-exchange-policy ──
console.log('\n--- 1. Aligning conflicting policy pages ---');
for (const p of phase2.policies) {
  try {
    const lookup = await gql(
      token,
      `query($q: String!) { pages(first: 5, query: $q) { edges { node { id handle title } } } }`,
      { q: `handle:${p.handle}` }
    );
    const existing = lookup?.pages?.edges?.map((e) => e.node).find((n) => n.handle === p.handle);
    if (!existing) {
      console.warn(`  [PAGE MISSING] /pages/${p.handle}`);
      continue;
    }
    const res = await gql(
      token,
      `mutation PageUpdate($id: ID!, $page: PageUpdateInput!) {
        pageUpdate(id: $id, page: $page) {
          page { id handle title }
          userErrors { field message }
        }
      }`,
      { id: existing.id, page: { title: p.title, body: p.bodyHtml, isPublished: true } }
    );
    const uErrs = res?.pageUpdate?.userErrors || [];
    if (uErrs.length) {
      console.error(`  [PAGE ERR] /pages/${p.handle}:`, JSON.stringify(uErrs));
      errors++;
    } else {
      console.log(`  [PAGE OK] /pages/${p.handle}`);
    }
    await sleep(450);
  } catch (e) {
    console.error(`  [PAGE FAIL] /pages/${p.handle}:`, e.message);
    errors++;
  }
}

// ── 2. Create missing brand hub collections (k18, acretin, celimax) ──
console.log('\n--- 2. Ensuring missing brand hub collections ---');
for (const { key, vendor } of MISSING_HUBS) {
  const hub = hubsManifest.brandHubs?.[key];
  if (!hub) continue;
  try {
    const lookup = await gql(
      token,
      `query($handle: String!) { collectionByHandle(handle: $handle) { id handle title } }`,
      { handle: hub.handle }
    );
    let colId = lookup?.collectionByHandle?.id || null;
    if (colId) {
      const res = await gql(
        token,
        `mutation UpdateCol($input: CollectionInput!) {
          collectionUpdate(input: $input) {
            collection { id handle }
            userErrors { field message }
          }
        }`,
        {
          input: {
            id: colId,
            title: hub.title,
            descriptionHtml: hub.descriptionHtml,
            seo: { title: hub.seoTitle, description: hub.seoDescription }
          }
        }
      );
      const uErrs = res?.collectionUpdate?.userErrors || [];
      if (uErrs.length) {
        console.error(`  [HUB ERR] /collections/${hub.handle}:`, JSON.stringify(uErrs));
        errors++;
      } else {
        console.log(`  [HUB UPDATED] /collections/${hub.handle}`);
      }
    } else {
      const res = await gql(
        token,
        `mutation CreateCol($input: CollectionInput!) {
          collectionCreate(input: $input) {
            collection { id handle title }
            userErrors { field message }
          }
        }`,
        {
          input: {
            handle: hub.handle,
            title: hub.title,
            descriptionHtml: hub.descriptionHtml,
            seo: { title: hub.seoTitle, description: hub.seoDescription },
            ruleSet: {
              appliedDisjunctively: false,
              rules: [{ column: 'VENDOR', relation: 'EQUALS', condition: vendor }]
            }
          }
        }
      );
      const uErrs = res?.collectionCreate?.userErrors || [];
      if (uErrs.length) {
        console.error(`  [HUB CREATE ERR] /collections/${hub.handle}:`, JSON.stringify(uErrs));
        errors++;
      } else {
        colId = res?.collectionCreate?.collection?.id || null;
        console.log(`  [HUB CREATED] /collections/${hub.handle} (${colId})`);
      }
    }

    if (colId && onlineStorePubId) {
      try {
        const pubRes = await gql(
          token,
          `mutation Pub($id: ID!, $input: [PublicationInput!]!) {
            publishablePublish(id: $id, input: $input) {
              userErrors { field message }
            }
          }`,
          { id: colId, input: [{ publicationId: onlineStorePubId }] }
        );
        const pErrs = pubRes?.publishablePublish?.userErrors || [];
        if (pErrs.length) console.warn(`    [PUB WARN] /collections/${hub.handle}:`, JSON.stringify(pErrs));
        else console.log(`    [HUB PUBLISHED] /collections/${hub.handle}`);
      } catch (e) {
        console.warn(`    [PUB SKIP] /collections/${hub.handle}:`, e.message);
      }
    }
    await sleep(450);
  } catch (e) {
    console.error(`  [HUB FAIL] /collections/${hub.handle}:`, e.message);
    errors++;
  }
}

// ── 3. Publish 4 SEO blog articles to /blogs/news ──
console.log('\n--- 3. Publishing SEO blog articles to /blogs/news ---');
let blogId = null;
try {
  const bData = await gql(token, `{ blogs(first: 20) { edges { node { id handle title } } } }`);
  const newsBlog = bData?.blogs?.edges?.map((e) => e.node).find((b) => b.handle === 'news') || bData?.blogs?.edges?.[0]?.node;
  if (newsBlog) {
    blogId = newsBlog.id;
    console.log(`  Using blog: "${newsBlog.title}" (/blogs/${newsBlog.handle}, ${blogId})`);
  } else {
    const created = await gql(
      token,
      `mutation CreateBlog($blog: BlogCreateInput!) {
        blogCreate(blog: $blog) {
          blog { id handle title }
          userErrors { field message }
        }
      }`,
      { blog: { title: 'News', handle: 'news' } }
    );
    blogId = created?.blogCreate?.blog?.id || null;
    console.log(`  Created blog /blogs/news (${blogId})`);
  }
} catch (e) {
  console.error('  [BLOG FAIL]:', e.message);
  errors++;
}

if (blogId) {
  let existingArticles = [];
  try {
    const artList = await gql(
      token,
      `query($id: ID!) { blog(id: $id) { articles(first: 50) { edges { node { id handle title } } } } }`,
      { id: blogId }
    );
    existingArticles = artList?.blog?.articles?.edges?.map((e) => e.node) || [];
  } catch (e) {
    console.warn('  Could not list existing articles:', e.message);
  }

  for (const a of phase2.articles) {
    try {
      const existing = existingArticles.find((x) => x.handle === a.handle);
      if (existing) {
        const res = await gql(
          token,
          `mutation UpdateArticle($id: ID!, $article: ArticleUpdateInput!) {
            articleUpdate(id: $id, article: $article) {
              article { id handle title }
              userErrors { field message }
            }
          }`,
          {
            id: existing.id,
            article: {
              title: a.title,
              body: a.bodyHtml,
              summary: a.summaryHtml,
              tags: a.tags,
              isPublished: true
            }
          }
        );
        const uErrs = res?.articleUpdate?.userErrors || [];
        if (uErrs.length) {
          console.error(`  [ART ERR] ${a.handle}:`, JSON.stringify(uErrs));
          errors++;
        } else {
          console.log(`  [ART UPDATED] /blogs/news/${a.handle}`);
        }
      } else {
        const res = await gql(
          token,
          `mutation CreateArticle($article: ArticleCreateInput!) {
            articleCreate(article: $article) {
              article { id handle title }
              userErrors { field message }
            }
          }`,
          {
            article: {
              blogId,
              handle: a.handle,
              title: a.title,
              author: { name: a.authorName || 'Brand Lovers PK' },
              body: a.bodyHtml,
              summary: a.summaryHtml,
              tags: a.tags,
              isPublished: true
            }
          }
        );
        const uErrs = res?.articleCreate?.userErrors || [];
        if (uErrs.length) {
          console.error(`  [ART CREATE ERR] ${a.handle}:`, JSON.stringify(uErrs));
          errors++;
        } else {
          console.log(`  [ART PUBLISHED] /blogs/news/${a.handle}`);
        }
      }
      await sleep(500);
    } catch (e) {
      console.error(`  [ART FAIL] ${a.handle}:`, e.message);
      errors++;
    }
  }
}

console.log(`\n=== Phase 2 Complete | Errors: ${errors} ===`);
if (errors) process.exit(1);

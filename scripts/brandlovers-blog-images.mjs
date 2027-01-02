#!/usr/bin/env node
// Brand Lovers PK — Upload 3D hero images + SEO alt text to all 4 /blogs/news articles.
// Uses Shopify Admin REST API (attachment base64 upload) so Shopify CDN hosts and
// optimizes them as WebP with responsive sizes.
//
// Dry-run by default. Pass --apply with BRANDLOVERS_* secrets to push live.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const IMG_DIR = path.join(__dirname, 'blog-images');

const API_VERSION = process.env.SHOPIFY_API_VERSION || '2026-10';
const STORE = (process.env.BRANDLOVERS_STORE_URL || 'brandloversofficial.myshopify.com')
  .replace(/^https?:\/\//, '')
  .replace(/\/+$/, '');
const CLIENT_ID = String(process.env.BRANDLOVERS_CLIENT_ID || '').trim();
const CLIENT_SECRET = String(process.env.BRANDLOVERS_CLIENT_SECRET || '').trim();
const APPLY = process.argv.includes('--apply');

const BLOG_IMAGES = [
  {
    handle: 'morphe-best-of-blends-8-piece-brush-set-review-price-pakistan',
    file: 'morphe-best-of-blends-8-piece-brush-set-pakistan.jpg',
    alt: 'Morphe Best of Blends 8-Piece Face & Eye Brush Set (M104-M401) original in Pakistan — Brand Lovers PK'
  },
  {
    handle: 'how-to-check-original-cerave-anua-k18-pakistan',
    file: 'original-cerave-anua-k18-pakistan-guide.jpg',
    alt: 'How to check original CeraVe Moisturizing Lotion, Anua serum and K18 hair mask in Pakistan — Brand Lovers PK'
  },
  {
    handle: 'anua-niacinamide-10-txa-4-vs-azelaic-acid-10-pakistan',
    file: 'anua-niacinamide-txa-vs-azelaic-acid-pakistan.jpg',
    alt: 'Anua Niacinamide 10% + TXA 4% Serum vs Anua Azelaic Acid 10% + Hyaluron Serum in Pakistan — Brand Lovers PK'
  },
  {
    handle: 'k-beauty-skincare-routine-karachi-lahore-islamabad-weather',
    file: 'k-beauty-routine-karachi-lahore-islamabad.jpg',
    alt: 'K-Beauty routine with Anua Heartleaf Cleansing Oil, Celimax Noni Ampoule and CeraVe Lotion in Pakistan'
  }
];

console.log(`=== Brand Lovers Blog 3D Images (${APPLY ? 'APPLY' : 'DRY RUN'}) ===`);
for (const b of BLOG_IMAGES) {
  const fullPath = path.join(IMG_DIR, b.file);
  const exists = fs.existsSync(fullPath);
  const sizeKb = exists ? Math.round(fs.statSync(fullPath).size / 1024) : 0;
  console.log(`  ${b.handle} -> ${b.file} (${sizeKb} KB, alt=${b.alt.length} chars)`);
  if (!exists) throw new Error(`Missing image file: ${fullPath}`);
}

if (!APPLY) {
  console.log('Dry run complete. Pass --apply with BRANDLOVERS_* secrets to upload live.');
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

const token = await getToken();
const headers = { 'X-Shopify-Access-Token': token, 'Content-Type': 'application/json' };

// Find the /blogs/news blog ID
const blogsRes = await fetch(`https://${STORE}/admin/api/${API_VERSION}/blogs.json`, { headers });
const blogsJson = await blogsRes.json();
if (!blogsRes.ok) throw new Error(`blogs.json HTTP ${blogsRes.status}: ${JSON.stringify(blogsJson).slice(0, 200)}`);
const newsBlog = (blogsJson.blogs || []).find((b) => b.handle === 'news') || (blogsJson.blogs || [])[0];
if (!newsBlog) throw new Error('No blog found on Shopify');
console.log(`Target blog: "${newsBlog.title}" (id=${newsBlog.id}, handle=${newsBlog.handle})`);

// List articles
const artsRes = await fetch(`https://${STORE}/admin/api/${API_VERSION}/blogs/${newsBlog.id}/articles.json?limit=50`, { headers });
const artsJson = await artsRes.json();
if (!artsRes.ok) throw new Error(`articles.json HTTP ${artsRes.status}`);
const articles = artsJson.articles || [];
console.log(`Found ${articles.length} articles in blog.`);

let ok = 0;
let fail = 0;

for (const item of BLOG_IMAGES) {
  const art = articles.find((a) => a.handle === item.handle);
  if (!art) {
    console.warn(`  [SKIP] Article not found: ${item.handle}`);
    fail++;
    continue;
  }
  const attachment = fs.readFileSync(path.join(IMG_DIR, item.file)).toString('base64');
  const putRes = await fetch(
    `https://${STORE}/admin/api/${API_VERSION}/blogs/${newsBlog.id}/articles/${art.id}.json`,
    {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        article: {
          id: art.id,
          image: {
            attachment,
            alt: item.alt,
            filename: item.file
          }
        }
      })
    }
  );
  const putJson = await putRes.json();
  if (!putRes.ok) {
    console.error(`  [ERR] ${item.handle} HTTP ${putRes.status}:`, JSON.stringify(putJson).slice(0, 300));
    fail++;
  } else {
    console.log(`  [OK] ${item.handle} -> ${putJson.article?.image?.src || 'uploaded'} | alt="${putJson.article?.image?.alt || ''}"`);
    ok++;
  }
}

console.log(`\n=== Blog Images Summary ===`);
console.log(`Uploaded: ${ok} | Failed: ${fail}`);
if (fail) process.exit(1);

#!/usr/bin/env node
// Brand Lovers PK — Google-Safe Daily Drip Blog Publisher
// Publishes up to MAX_PER_RUN (default 4) un-published SEO blogs per run from
// scripts/brandlovers-batch1-blogs.json to Shopify /blogs/news.
//
// Features:
//   - Reads live /blogs/news.atom to skip already-published handles (idempotent, zero duplicates)
//   - Sets SEO title_tag & description_tag metafields + article hero image & alt text
//   - Safe default: respects --draft flag if passed, or publishes live within the daily drip cap
//   - Env: BRANDLOVERS_CLIENT_ID, BRANDLOVERS_CLIENT_SECRET, BRANDLOVERS_STORE_URL

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BATCH_FILE = path.join(__dirname, 'brandlovers-batch1-blogs.json');
const API_VERSION = process.env.SHOPIFY_API_VERSION || '2026-10';
const STORE = (process.env.BRANDLOVERS_STORE_URL || 'brandloversofficial.myshopify.com')
  .replace(/^https?:\/\//, '')
  .replace(/\/+$/, '');
const PUBLIC_BASE = 'https://brandloversofficialpk.com';
const CLIENT_ID = String(process.env.BRANDLOVERS_CLIENT_ID || '').trim();
const CLIENT_SECRET = String(process.env.BRANDLOVERS_CLIENT_SECRET || '').trim();
const MAX_PER_RUN = Math.max(1, Math.min(10, Number(process.env.DRIP_COUNT || 4)));
const AS_DRAFT = process.argv.includes('--draft') || String(process.env.AS_DRAFT || '').toLowerCase() === 'true';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

async function fetchExistingHandlesAdmin(headers, blogId) {
  const handles = new Set();
  const res = await fetch(`https://${STORE}/admin/api/${API_VERSION}/blogs/${blogId}/articles.json?limit=250&fields=id,handle`, { headers });
  if (res.ok) {
    const j = await res.json();
    for (const a of j.articles || []) handles.add(String(a.handle || '').toLowerCase());
  }
  return handles;
}

async function main() {
  if (!CLIENT_ID || !CLIENT_SECRET) {
    console.error('BRANDLOVERS_CLIENT_ID and BRANDLOVERS_CLIENT_SECRET must be set.');
    process.exit(1);
  }
  const batch = JSON.parse(fs.readFileSync(BATCH_FILE, 'utf8'));
  const drafts = batch.drafts || [];

  const token = await getToken();
  const headers = { 'X-Shopify-Access-Token': token, 'Content-Type': 'application/json' };

  const blogsRes = await fetch(`https://${STORE}/admin/api/${API_VERSION}/blogs.json`, { headers });
  if (!blogsRes.ok) throw new Error(`blogs.json HTTP ${blogsRes.status}`);
  const blogsJson = await blogsRes.json();
  const blog = (blogsJson.blogs || []).find((b) => b.handle === 'news') || (blogsJson.blogs || [])[0];
  if (!blog) throw new Error('No Shopify blog found');

  const existing = await fetchExistingHandlesAdmin(headers, blog.id);
  const todo = drafts.filter((d) => !existing.has(String(d.handle || '').toLowerCase())).slice(0, MAX_PER_RUN);

  console.log(`Blog: ${blog.handle} (id=${blog.id}) | Existing: ${existing.size} | Pending in Batch 1: ${drafts.length - drafts.filter((d) => existing.has(String(d.handle || '').toLowerCase())).length} | Publishing now: ${todo.length} (asDraft=${AS_DRAFT})`);

  let okCount = 0;
  let failCount = 0;

  for (const d of todo) {
    try {
      const payload = {
        article: {
          title: d.title,
          handle: d.handle,
          author: 'Brand Lovers PK',
          tags: Array.isArray(d.tags) ? d.tags.join(', ') : String(d.tags || ''),
          summary_html: d.summaryHtml || '',
          body_html: d.bodyHtml,
          published: !AS_DRAFT,
          metafields: [
            { namespace: 'global', key: 'title_tag', value: d.seoTitle || d.title.slice(0, 60), type: 'single_line_text_field' },
            { namespace: 'global', key: 'description_tag', value: d.seoDescription || '', type: 'single_line_text_field' }
          ]
        }
      };
      if (d.imageUrl && /^https?:\/\//i.test(d.imageUrl)) {
        payload.article.image = { src: d.imageUrl, alt: d.imageAlt || d.title };
      }

      const res = await fetch(`https://${STORE}/admin/api/${API_VERSION}/blogs/${blog.id}/articles.json`, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload)
      });
      const txt = await res.text();
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${txt.slice(0, 220)}`);
      const created = JSON.parse(txt).article;
      console.log(`OK [${d.priority}] ${d.handle} -> ${PUBLIC_BASE}/blogs/${blog.handle}/${created.handle} (published=${!AS_DRAFT})`);
      okCount++;
      await sleep(350);
    } catch (e) {
      failCount++;
      console.error(`FAIL ${d.handle}: ${e.message}`);
    }
  }

  console.log(`Drip run done -> ok: ${okCount}, failed: ${failCount}`);
  if (failCount > 0 && okCount === 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });

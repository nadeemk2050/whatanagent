#!/usr/bin/env node
// Brand Lovers PK — Push theme-kit/brandlovers-seo-schema.liquid directly to the
// LIVE (MAIN) Shopify theme's snippets/brandlovers-seo-schema.liquid.
//
// Uses BRANDLOVERS_CLIENT_ID / BRANDLOVERS_CLIENT_SECRET (needs read/write_themes).
// Dry-run by default; pass --apply to write live.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOCAL_SCHEMA_PATH = path.join(__dirname, '..', 'theme-kit', 'brandlovers-seo-schema.liquid');

const API_VERSION = process.env.SHOPIFY_API_VERSION || '2026-10';
const STORE = (process.env.BRANDLOVERS_STORE_URL || 'brandloversofficial.myshopify.com')
  .replace(/^https?:\/\//, '')
  .replace(/\/+$/, '');
const CLIENT_ID = String(process.env.BRANDLOVERS_CLIENT_ID || '').trim();
const CLIENT_SECRET = String(process.env.BRANDLOVERS_CLIENT_SECRET || '').trim();
const APPLY = process.argv.includes('--apply');

const schemaContent = fs.readFileSync(LOCAL_SCHEMA_PATH, 'utf8');
console.log(`Local schema file: ${LOCAL_SCHEMA_PATH} (${schemaContent.length} bytes)`);

if (!APPLY) {
  console.log('Dry run complete. Pass --apply with BRANDLOVERS_* secrets to push live.');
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
  return json.access_token;
}

const token = await getToken();

// Find the live (main) theme
const themesRes = await fetch(`https://${STORE}/admin/api/${API_VERSION}/themes.json`, {
  headers: { 'X-Shopify-Access-Token': token }
});
const themesJson = await themesRes.json();
if (!themesRes.ok) throw new Error(`themes.json HTTP ${themesRes.status}: ${JSON.stringify(themesJson).slice(0, 300)}`);

const liveTheme = (themesJson.themes || []).find((t) => t.role === 'main');
if (!liveTheme) throw new Error('Could not find live (role=main) theme');
console.log(`Live theme: "${liveTheme.name}" (id=${liveTheme.id})`);

// Fetch previous snippet size for sanity logging
const getRes = await fetch(
  `https://${STORE}/admin/api/${API_VERSION}/themes/${liveTheme.id}/assets.json?asset[key]=snippets/brandlovers-seo-schema.liquid`,
  { headers: { 'X-Shopify-Access-Token': token } }
);
const getJson = await getRes.json();
const prevLen = getJson?.asset?.value ? getJson.asset.value.length : 0;
console.log(`Previous snippets/brandlovers-seo-schema.liquid size: ${prevLen} bytes`);

// Upload updated snippet directly to live theme
const putRes = await fetch(`https://${STORE}/admin/api/${API_VERSION}/themes/${liveTheme.id}/assets.json`, {
  method: 'PUT',
  headers: {
    'X-Shopify-Access-Token': token,
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    asset: {
      key: 'snippets/brandlovers-seo-schema.liquid',
      value: schemaContent
    }
  })
});
const putJson = await putRes.json();
if (!putRes.ok) {
  throw new Error(`PUT asset failed HTTP ${putRes.status}: ${JSON.stringify(putJson).slice(0, 400)}`);
}
console.log(`Successfully updated snippets/brandlovers-seo-schema.liquid on live theme "${liveTheme.name}" (${schemaContent.length} bytes).`);

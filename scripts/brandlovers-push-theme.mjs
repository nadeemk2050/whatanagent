// Brand Lovers PK — push theme-kit updates to the live main theme.
//   node scripts/brandlovers-push-theme.mjs --section
//   node scripts/brandlovers-push-theme.mjs --h1
//   node scripts/brandlovers-push-theme.mjs --header-search
// Runs in GitHub Actions where BRANDLOVERS_CLIENT_ID + BRANDLOVERS_CLIENT_SECRET exist.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const API_VERSION = process.env.SHOPIFY_API_VERSION || '2026-10';
const STORE = (process.env.BRANDLOVERS_STORE_URL || 'brandloversofficial.myshopify.com').replace(/^https?:\/\//, '').replace(/\/+$/, '');
const CLIENT_ID = String(process.env.BRANDLOVERS_CLIENT_ID || '').trim();
const CLIENT_SECRET = String(process.env.BRANDLOVERS_CLIENT_SECRET || '').trim();
const MODE = process.argv.includes('--h1') ? 'h1' : process.argv.includes('--header-search') ? 'header-search' : 'section';
if (!CLIENT_ID || !CLIENT_SECRET) { console.error('BRANDLOVERS_CLIENT_ID and BRANDLOVERS_CLIENT_SECRET must be set.'); process.exit(1); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getToken() {
  const res = await fetch(`https://${STORE}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: CLIENT_ID, client_secret: CLIENT_SECRET })
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`token exchange failed ${res.status}: ${text.slice(0, 200)}`);
  const json = JSON.parse(text);
  if (!json.access_token) throw new Error('token response had no access_token');
  return json.access_token;
}
const token = await getToken();

async function rest(pathName, method = 'GET', body) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const res = await fetch(`https://${STORE}/admin/api/${API_VERSION}/${pathName}`, {
      method,
      headers: { 'X-Shopify-Access-Token': token, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined
    });
    if (res.status === 429) {
      const wait = Number(res.headers.get('retry-after') || 2) * 1000;
      await sleep(wait);
      continue;
    }
    const text = await res.text();
    if (!res.ok) throw new Error(`${method} ${pathName} -> ${res.status}: ${text.slice(0, 250)}`);
    return text ? JSON.parse(text) : {};
  }
  throw new Error(`${method} ${pathName} -> rate limited`);
}

const themes = await rest('themes.json');
const main = (themes.themes || []).find((t) => t.role === 'main');
if (!main) throw new Error('No main theme found for ' + STORE);
console.log(`Main theme: ${main.name} (${main.id})`);

if (MODE === 'section') {
  const value = fs.readFileSync(path.join(ROOT, 'theme-kit', 'brandlovers-fast-theme.liquid'), 'utf8');
  const res = await rest(`themes/${main.id}/assets.json`, 'PUT', {
    asset: { key: 'sections/brandlovers-fast-theme.liquid', value }
  });
  console.log('Updated sections/brandlovers-fast-theme.liquid', res.asset ? `(updatedAt ${res.asset.updated_at})` : '');
} else if (MODE === 'header-search') {
  const repoHeader = fs.readFileSync(path.join(ROOT, 'theme-kit', 'brandlovers-fast-header.liquid'), 'utf8');
  const blockMatch = repoHeader.match(/<!-- BL_MOBILE_SEARCH_ADAPTIVE_START -->[\s\S]*?<!-- BL_MOBILE_SEARCH_ADAPTIVE_END -->/);
  if (!blockMatch) throw new Error('Mobile search block not found in theme-kit/brandlovers-fast-header.liquid');
  const block = blockMatch[0];
  const key = 'snippets/brandlovers-fast-header.liquid';
  const asset = await rest(`themes/${main.id}/assets.json?asset[key]=${encodeURIComponent(key)}`);
  const live = (asset.asset && asset.asset.value) || '';
  if (!live) throw new Error('Live header snippet not found: ' + key);
  const cleaned = live
    .replace(/\s*<!-- BL_MOBILE_SEARCH_ADAPTIVE_START -->[\s\S]*?<!-- BL_MOBILE_SEARCH_ADAPTIVE_END -->\s*/g, '\n')
    .trimEnd();
  const next = cleaned + '\n\n' + block + '\n';
  const res = await rest(`themes/${main.id}/assets.json`, 'PUT', { asset: { key, value: next } });
  console.log('Updated mobile adaptive search block in', key, res.asset ? `(updatedAt ${res.asset.updated_at})` : '');
} else {
  const list = await rest(`themes/${main.id}/assets.json`);
  const keys = (list.assets || []).map((a) => a.key);
  const candidates = keys.filter((k) => /^(layout\/theme\.liquid|sections\/[^/]*header[^/]*\.liquid|snippets\/[^/]*header[^/]*\.liquid|snippets\/[^/]*logo[^/]*\.liquid|sections\/[^/]*logo[^/]*\.liquid)$/i.test(k));
  console.log('Candidate header/layout assets:', candidates.join(', ') || 'none');
  const KEYWORD_H1 = 'Cosmetics, Skincare & Makeup Online in Pakistan';
  let changed = false;
  for (const key of candidates) {
    const asset = await rest(`themes/${main.id}/assets.json?asset[key]=${encodeURIComponent(key)}`);
    const value = asset.asset && asset.asset.value;
    if (!value || !/sr-only/i.test(value) || !/<h1\b/i.test(value)) continue;
    const next = value.replace(/(<h1\b[^>]*\bclass=["'][^"']*\bsr-only\b[^"']*["'][^>]*>)([\s\S]*?)(<\/h1>)/i, `$1${KEYWORD_H1}$3`);
    if (next === value) continue;
    await rest(`themes/${main.id}/assets.json`, 'PUT', { asset: { key, value: next } });
    console.log('Updated sr-only H1 in', key);
    changed = true;
    break;
  }
  if (!changed) console.log('No sr-only <h1> found in candidate assets; nothing changed.');
}

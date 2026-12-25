// Brand Lovers PK — Upgrade small Shopify main images (400-499 px -> 700x700)
// and report sub-400 px images for replacement with official product photos.
//
// Dry-run by default (reads products, prints counts, writes nothing):
//   node scripts/brandlovers-fix-images.mjs
//
// Apply upgrades (keeps original image as position 2 so nothing is lost):
//   APPLY=1 node scripts/brandlovers-fix-images.mjs
//
// Optional cap while testing:
//   APPLY=1 MAX_WRITES=5 node scripts/brandlovers-fix-images.mjs
//
// Requires: BRANDLOVERS_CLIENT_ID, BRANDLOVERS_CLIENT_SECRET, BRANDLOVERS_STORE_URL
// Uses: sharp (already in package.json)

const API_VERSION = process.env.SHOPIFY_API_VERSION || '2026-10';
const STORE = (process.env.BRANDLOVERS_STORE_URL || 'brandloversofficial.myshopify.com')
  .replace(/^https?:\/\//, '')
  .replace(/\/+$/, '');
const CLIENT_ID = String(process.env.BRANDLOVERS_CLIENT_ID || '').trim();
const CLIENT_SECRET = String(process.env.BRANDLOVERS_CLIENT_SECRET || '').trim();
const APPLY = ['1', 'true', 'yes'].includes(String(process.env.APPLY || '').toLowerCase());
const MAX_WRITES = Number(process.env.MAX_WRITES || 0);
const TARGET_SIZE = 700;
const MAX_BYTES = 400 * 1024; // stay strictly under 400 KB

if (!CLIENT_ID || !CLIENT_SECRET) {
  console.error('BRANDLOVERS_CLIENT_ID and BRANDLOVERS_CLIENT_SECRET must be set.');
  process.exit(1);
}

let sharp;
try {
  ({ default: sharp } = await import('sharp'));
} catch {
  console.error('sharp is required. Run: npm install sharp');
  process.exit(1);
}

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

async function fetchAllActiveProducts() {
  const out = [];
  let sinceId = 0;
  while (true) {
    const data = await rest(`products.json?limit=250&status=active&since_id=${sinceId}&fields=id,title,handle,vendor,images`);
    const batch = data.products || [];
    if (!batch.length) break;
    out.push(...batch);
    sinceId = batch[batch.length - 1].id;
    if (batch.length < 250) break;
    await sleep(300);
  }
  return out;
}

async function upscaleTo700(imageUrl) {
  const res = await fetch(imageUrl);
  if (!res.ok) throw new Error(`download failed ${res.status}: ${imageUrl}`);
  const buf = Buffer.from(await res.arrayBuffer());

  // Pad cleanly onto a white 700x700 canvas so packaging is never cropped,
  // apply gentle sharpening, and compress JPEG strictly under 400 KB.
  let quality = 86;
  let out;
  while (quality >= 60) {
    out = await sharp(buf)
      .resize(TARGET_SIZE, TARGET_SIZE, {
        fit: 'contain',
        background: { r: 255, g: 255, b: 255, alpha: 1 },
        kernel: 'lanczos3'
      })
      .sharpen({ sigma: 0.8 })
      .jpeg({ quality, mozjpeg: true })
      .toBuffer();
    if (out.length <= MAX_BYTES) break;
    quality -= 8;
  }
  return out;
}

console.log(`Mode: ${APPLY ? 'APPLY (writing to Shopify)' : 'DRY RUN (read-only)'}`);
const products = await fetchAllActiveProducts();
console.log(`Active products scanned: ${products.length}`);

const toUpscale = [];
const needsOfficialPhoto = [];
const missingImages = [];

for (const p of products) {
  const imgs = p.images || [];
  if (!imgs.length) {
    missingImages.push(p);
    continue;
  }
  const main = imgs[0];
  const w = Number(main.width || 0);
  const h = Number(main.height || 0);
  if (w >= 500 && h >= 500) continue;

  const minSide = Math.min(w, h);
  if (minSide >= 400) {
    toUpscale.push({ product: p, main, w, h });
  } else {
    needsOfficialPhoto.push({ product: p, main, w, h });
  }
}

console.log(`Already >= 500x500     : ${products.length - toUpscale.length - needsOfficialPhoto.length - missingImages.length}`);
console.log(`400-499 px (upscale)   : ${toUpscale.length}`);
console.log(`< 400 px (replace)     : ${needsOfficialPhoto.length}`);
console.log(`Missing image          : ${missingImages.length}`);

if (needsOfficialPhoto.length) {
  console.log('\n--- < 400 px (needs official product photo, first 20) ---');
  for (const item of needsOfficialPhoto.slice(0, 20)) {
    console.log(`  [${item.w}x${item.h}] ${item.product.vendor || ''} | ${item.product.title}`);
  }
}

let written = 0;
let failed = 0;

for (const item of toUpscale) {
  if (MAX_WRITES > 0 && written >= MAX_WRITES) {
    console.log(`Reached MAX_WRITES=${MAX_WRITES}, stopping.`);
    break;
  }
  const { product, main, w, h } = item;
  if (!APPLY) {
    console.log(`  [DRY RUN] would upscale [${w}x${h}] -> 700x700: ${product.title}`);
    continue;
  }
  try {
    const outBuf = await upscaleTo700(main.src);
    const filename = `${product.handle}-700.jpg`;
    await rest(`products/${product.id}/images.json`, 'POST', {
      image: {
        attachment: outBuf.toString('base64'),
        filename,
        position: 1,
        alt: main.alt || `${product.title} — Brand Lovers PK`
      }
    });
    written++;
    console.log(`  [OK ${written}] [${w}x${h}] -> 700x700 (${Math.round(outBuf.length / 1024)} KB): ${product.title}`);
    await sleep(600);
  } catch (err) {
    failed++;
    console.error(`  [ERR] ${product.title}: ${err.message}`);
  }
}

console.log(`\nSummary: upscaled=${written}, failed=${failed}, apply=${APPLY}`);

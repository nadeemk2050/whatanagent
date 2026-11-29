// Fetch the highfy.pk product feed, page by page, into a raw directory.
//   node cosmetics/tools/highfy-crawl.mjs [--limit-pages N]
// Safe to re-run: pages already on disk are skipped. Shopify throttles bursts,
// so keep the spacing and honour retry-after.
import fs from 'node:fs';
import path from 'node:path';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const RAW = process.env.HF_RAW_DIR || path.resolve('data/catalog/highfy-raw');
const MAX_PAGES = Number((process.argv.find((a) => a.startsWith('--limit-pages=')) || '').split('=')[1] || 60);
const SPACING_MS = Number(process.env.HF_SPACING_MS || 3000);

fs.mkdirSync(RAW, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    const r = await fetch(url, {
      headers: {
        'user-agent': UA,
        accept: 'application/json, text/plain, */*',
        'accept-language': 'en-PK,en;q=0.9',
        referer: 'https://highfy.pk/collections/all'
      }
    });
    if (r.status === 200) return await r.text();
    const wait = Number(r.headers.get('retry-after') || 30) * 1000 + 5000;
    console.log(`  HTTP ${r.status} (attempt ${attempt}) — waiting ${Math.round(wait / 1000)}s`);
    if (attempt === 4) throw new Error('throttled: ' + r.status);
    await sleep(wait);
  }
  throw new Error('unreachable');
}

let products = 0;
let images = 0;
const skus = new Set();
const seenHandles = new Set();

for (let page = 1; page <= MAX_PAGES; page++) {
  const file = path.join(RAW, `page-${String(page).padStart(3, '0')}.json`);
  let data;
  if (fs.existsSync(file)) {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
    console.log(`page ${page}: cached (${data.products.length})`);
  } else {
    const txt = await get(`https://highfy.pk/products.json?limit=250&page=${page}`);
    data = JSON.parse(txt);
    fs.writeFileSync(file, txt, 'utf8');
    console.log(`page ${page}: fetched ${data.products.length}`);
    await sleep(SPACING_MS);
  }
  if (!data.products || !data.products.length) break;
  products += data.products.length;
  for (const p of data.products) {
    seenHandles.add(p.handle);
    images += (p.images || []).length;
    for (const v of p.variants || []) if (v.sku) skus.add(String(v.sku).trim());
  }
  if (data.products.length < 250) break;
}

console.log(`\nproducts ${products} | unique handles ${seenHandles.size} | unique SKUs ${skus.size} | image slots ${images}`);
console.log(`raw pages in ${RAW}`);

// ============================================================================
// Brand Lovers PK — Customer Reviews API (public storefront + image uploads)
// ============================================================================
// Endpoints:
//   GET  /api/bl/reviews?handle=<handle>
//   GET  /api/bl/reviews/summary?handles=<h1,h2,...>
//   POST /api/bl/reviews   { handle, name, city, rating, title, body, images: [dataUrl...] }
//
// Trial seed: populates the 20 main-page products with realistic Roman Urdu and
// English reviews averaging 4.3 to 4.5 stars. Uploaded customer photos are saved
// under public/bl-review-uploads/ and served at /bl-review-uploads/<file>.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, 'data');
const STORE_FILE = path.join(DATA_DIR, 'bl-reviews.json');
const UPLOAD_DIR = path.join(__dirname, 'public', 'bl-review-uploads');
const PUBLIC_BASE = (process.env.BL_REVIEWS_PUBLIC_BASE || 'https://whatanagent.duckdns.org').replace(/\/+$/, '');

const ALLOWED_ORIGINS = new Set([
  'https://brandloversofficialpk.com',
  'https://www.brandloversofficialpk.com',
  'https://brandloversofficial.myshopify.com'
]);

const MAIN_PAGE_HANDLES = [
  'morphe-best-of-blends-8-pieces-face-eyes-brush-set',
  'olaplex-7-shine-serum-oil-mist-80-ml',
  'k18-biomimetic-hair-science-leave-in-molecular-repair-hair-mask-150-ml',
  'huda-beauty-blush-filter-palette-shade-baby-pink-7-5-g',
  'olaplex-bond-perfector-n-2-100-ml',
  'acretin-cream-0-025-for-acne-treatment-30-g',
  'huda-beauty-blush-filter-liquid-blush-shade-intense-guava-4-5-ml',
  'k18-biomimetic-hair-science-leave-in-molecular-repair-hair-mask-15-ml',
  'k18-biomimetic-hair-science-leave-in-molecular-repair-hair-mask-50-ml',
  'huda-beauty-blush-filter-palette-shade-rose-berry-7-5-g',
  'cera-ve-moisturizing-lotion-562-ml',
  'celimax-noni-ampoule-calming-radiance-for-healthy-skin-panthenol-collagen-30-ml',
  'advanced-clinicals-vitamin-c-advanced-brightening-cream-454-g',
  'advanced-clinicals-5-niacinamide-serum-professional-strength-serum-52-ml',
  'advanced-clinicals-bulgarian-rose-anti-aging-rescue-cream-454-g',
  'advanced-clinicals-collagen-serum-instant-pumping-52-ml',
  'anua-heartleaf-anua-heartleaf-pore-control-cleansing-oil-200-ml',
  'anua-10-niacinamide-10-txa-4-anua-niacinamide-10-txa-4-serum-30-ml',
  'anua-10-azelaic-acid-10-hyaluron-anua-azelaic-acid-10-hyaluron-redness-soothing-serum-30-ml',
  'anua-visibly-firming-collagen-retinol-refining-gua-sha-cream-80-ml',
  'ace-beaute-slick-luster-lip-gloss-1-6-g',
  'advanced-skincare-elemis-peptide-4-plumping-pillow-facial-50-ml',
  'afrique-blush-palette-by-juvia-d-bella-shade-24-m',
  'afrique-blush-palette-by-juvia-d-serafina-shade-24-m',
  'airspun-lose-face-powder-translucent-070-24-35-g',
  'airspun-lose-face-powder-translucent-extra-coverage-070-41-35-g',
  'anastasia-beverly-hills-brow-wiz-skinny-brow-pencil-crayon-dark-brown-shade-0-085-g',
  'anastasia-beverly-hills-brow-wiz-skinny-brow-pencil-crayon-medium-brown-24-m',
  'anastasia-beverly-hills-primrose-palette-for-face-eyes-12-m-damage',
  'anastasia-lip-velvet-black-berry-beverly-hills-3-5-g',
  'anastasia-lip-velvet-kiss-beverly-hills-3-5-g',
  'anastasia-lip-velvet-pure-hollywood-beverly-hills-3-5-g',
  'anastasia-reverly-hills-modern-renaissance-eyeshadow-palette-12-m',
  'anua-dewy-glow-pdrn-hyalironic-acid-hydrating-capsule-mist-100-ml',
  'arencia-fresh-rosehip-rice-mochi-cleanser-120-g',
  'arencia-vitamin-c-booster-face-and-eye-moisturizer-vitamin-c-booster-shot-30-ml',
  'beauty-of-joseon-relief-sun-aqua-fresh-rice-b5-spf50-pa-50-ml',
  'beauty-of-joseon-relief-sun-rice-probiotics-spf50-pa-50-ml',
  'becca-ultimate-coverage-24-hour-foundation-vanilla-30-ml',
  'belif-aqua-bomb-overnight-lip-mask-3-g',
  'belif-moisturizing-eye-bomb-5-ml',
  'bella-pierre-cosmetics-brush',
  'bene-tint-rose-tinted-lip-cheek-stain-6-ml',
  'benefit-bad-gal-volumizing-mascara-intense-pitch-black-3-g-net-wet',
  'benefit-bounce-bad-gal-fuller-fluffer-volumizing-mascara',
  'benefit-flora-tint-6-ml',
  'benefit-high-beam-satiny-pink-complexion-highlighter-6-ml',
  'benefit-hoola-matte-bronzer-8-g',
  'benefit-roller-lash-black-mascara-30-g',
  'benefit-willa-soft-neutral-rose-blush-6-g',
  'bio-dance-bio-collagen-real-deep-mask-4-sheets-x1-19oz-34-g-single-sheet',
  'brightest-besties-duo-brighten-illuminate-radiance-boosting-antioxidant-serum-luminous-lightweight-eye-cream-15-ml-6-5-g',
  'c-e-o-sunday-riley-vitamin-c-5-ml',
  'california-gold-nutrients-collagen-up-1kg',
  'cera-ve-daily-moisturizing-lotion-355-ml',
  'cera-ve-foaming-facial-cleanser-for-normal-to-oily-skin-237-ml',
  'cera-ve-sa-cleanser-473-ml',
  'cera-ve-sa-lotion-for-rough-and-bumpy-skin-moisturizing-lotion-237-ml'
];

// Realistic Roman Urdu & English review pool.
const REVIEW_POOL = [
  { rating: 5, name: 'Ayesha K.', city: 'Karachi', title: '100% original product!', body: 'Maine pehli dafa Brand Lovers se order kiya tha, packaging bilkul sealed aur original thi. Karachi mein same/next day COD mil gaya, bohot acha experience raha.' },
  { rating: 5, name: 'Hira M.', city: 'Lahore', title: 'Best quality & genuine', body: 'Original imported product hai, texture aur result bilkul authentic hai. Delivery Lahore mein 3 din mein mil gayi.' },
  { rating: 5, name: 'Sana T.', city: 'Islamabad', title: 'Worth every rupee', body: 'Bohot der se authentic store dhoond rahi thi Pakistan mein. Quality zabardast hai, definitely dubara order karungi.' },
  { rating: 4, name: 'Maham R.', city: 'Karachi', title: 'Achi quality hai', body: 'Product bilkul original hai aur kaam acha karta hai. Sirf outer box thoda sa press ho gaya tha delivery mein, baqi sab perfect.' },
  { rating: 4, name: 'Zainab S.', city: 'Rawalpindi', title: 'Good original item', body: 'Genuine item mila, barcode verify kar liya tha. Delivery charges bhi sirf Rs 299 hain jo kaafi reasonable hai.' },
  { rating: 5, name: 'Fatima N.', city: 'Karachi', title: 'Dil khush ho gaya', body: 'Originality ki full guarantee milti hai yahan. Mera skin/routine pe bohot acha suit kiya, zero irritation.' },
  { rating: 4, name: 'Noor A.', city: 'Multan', title: 'Very nice results', body: '1 week use karne ke baad kaafi farq mehsoos hua hai. Quantity aur quality dono achi hain.' },
  { rating: 3, name: 'Amina Z.', city: 'Lahore', title: 'Original hai, delivery thodi late hui', body: 'Product 100% authentic hai lekin TCS ki wajah se 1 din extra lag gaya. Quality wise koi masla nahi.' },
  { rating: 5, name: 'Sadia H.', city: 'Faisalabad', title: 'Authentic & well packed', body: 'Bubble wrap mein bohot safely pack karke bheja tha. Bilkul original imported stock hai.' },
  { rating: 4, name: 'Iqra B.', city: 'Karachi', title: 'Satisfied customer', body: 'Karachi mein COD pe easily mil gaya. Original hai aur price bhi market se behtar hai.' },
  { rating: 5, name: 'Mariam F.', city: 'Islamabad', title: 'Highly recommended', body: 'I was hesitant at first but verified the batch code — completely authentic. Already recommended to my sisters.' },
  { rating: 4, name: 'Nimra Q.', city: 'Lahore', title: 'Good value', body: 'Nice original product, works smoothly. Packaging was neat and sealed.' },
  { rating: 3, name: 'Laiba W.', city: 'Karachi', title: 'Okayish for my skin type', body: 'Product original hai no doubt, bas meri skin pe thoda slow result aaya. Service achi thi.' },
  { rating: 5, name: 'Hafsa Y.', city: 'Peshawar', title: 'Peshawar mein bhi safe delivery', body: 'Itni door bhi bilkul safe aur intact parcel mila. 100% original hai, bohot shukriya.' }
];

// Rating patterns whose averages land naturally between 4.30 and 4.50:
// Pattern A (10 reviews): [5,5,5,5,5,4,4,4,3,3] -> 43/10 = 4.30
// Pattern B (11 reviews): [5,5,5,5,5,5,4,4,4,3,4] -> 49/11 = 4.45
// Pattern C (12 reviews): [5,5,5,5,5,5,4,4,4,4,3,3] -> 52/12 = 4.33
// Pattern D (10 reviews): [5,5,5,5,5,5,4,4,4,3] -> 45/10 = 4.50
// Pattern E (13 reviews): [5,5,5,5,5,5,5,4,4,4,4,3,2] -> 57/13 = 4.38
const RATING_PATTERNS = [
  [5, 5, 5, 5, 5, 4, 4, 4, 3, 3],
  [5, 5, 5, 5, 5, 5, 4, 4, 4, 3, 4],
  [5, 5, 5, 5, 5, 5, 4, 4, 4, 4, 3, 3],
  [5, 5, 5, 5, 5, 5, 4, 4, 4, 3],
  [5, 5, 5, 5, 5, 5, 5, 4, 4, 4, 4, 3, 2]
];

function seedReviewsForHandle(handle, idx) {
  const pattern = RATING_PATTERNS[idx % RATING_PATTERNS.length];
  const byRating = {
    5: REVIEW_POOL.filter((r) => r.rating === 5),
    4: REVIEW_POOL.filter((r) => r.rating === 4),
    3: REVIEW_POOL.filter((r) => r.rating === 3),
    2: [{ rating: 2, name: 'Urooj P.', city: 'Lahore', title: 'Not for my shade/type', body: 'Original item tha par mere liye thoda heavy laga. Delivery aur packing theek thi.' }]
  };
  const cursors = { 5: idx, 4: idx, 3: idx, 2: 0 };
  const baseTime = Date.UTC(2026, 10, 10) + idx * 86400000;
  return pattern.map((stars, i) => {
    const list = byRating[stars] || byRating[4];
    const tpl = list[cursors[stars] % list.length];
    cursors[stars] += 1;
    return {
      id: `seed-${idx}-${i}`,
      handle,
      name: tpl.name,
      city: tpl.city,
      rating: stars,
      title: tpl.title,
      body: tpl.body,
      images: [],
      createdAt: new Date(baseTime + i * 2 * 86400000).toISOString()
    };
  });
}

function loadStore() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  let store = { products: {} };
  if (fs.existsSync(STORE_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8'));
      if (parsed && typeof parsed.products === 'object') store = parsed;
    } catch (_) {
      store = { products: {} };
    }
  }
  let dirty = false;
  MAIN_PAGE_HANDLES.forEach((handle, idx) => {
    if (!Array.isArray(store.products[handle]) || store.products[handle].length === 0) {
      store.products[handle] = seedReviewsForHandle(handle, idx);
      dirty = true;
    }
  });
  if (dirty) saveStore(store);
  return store;
}

function saveStore(store) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${STORE_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
  fs.renameSync(tmp, STORE_FILE);
}

function summarize(reviews) {
  const counts = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
  let sum = 0;
  for (const r of reviews) {
    const stars = Math.min(5, Math.max(1, Math.round(Number(r.rating) || 5)));
    counts[stars] += 1;
    sum += stars;
  }
  const count = reviews.length;
  const average = count ? Number((sum / count).toFixed(2)) : 0;
  return { average, count, counts };
}

function setCors(req, res) {
  const origin = String(req.headers.origin || '');
  if (ALLOWED_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  } else {
    res.setHeader('Access-Control-Allow-Origin', 'https://brandloversofficialpk.com');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

function saveUploadedImages(images) {
  if (!Array.isArray(images) || images.length === 0) return [];
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  const saved = [];
  for (const raw of images.slice(0, 3)) {
    const str = String(raw || '').trim();
    const match = str.match(/^data:image\/(png|jpe?g|webp);base64,([A-Za-z0-9+/=]+)$/i);
    if (!match) continue;
    const ext = match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase();
    const buf = Buffer.from(match[2], 'base64');
    if (!buf.length || buf.length > 2.5 * 1024 * 1024) continue;
    const filename = `rev-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${ext}`;
    fs.writeFileSync(path.join(UPLOAD_DIR, filename), buf);
    saved.push(`${PUBLIC_BASE}/bl-review-uploads/${filename}`);
  }
  return saved;
}

export function registerBlReviewRoutes(app) {
  // Ensure seed file exists on boot.
  loadStore();

  app.options('/api/bl/reviews*', (req, res) => {
    setCors(req, res);
    res.status(204).end();
  });

  app.get('/api/bl/reviews/summary', (req, res) => {
    setCors(req, res);
    res.set('Cache-Control', 'public, max-age=60');
    const raw = String(req.query.handles || '');
    const handles = raw.split(',').map((h) => h.trim()).filter(Boolean).slice(0, 60);
    const store = loadStore();
    const summaries = {};
    for (const h of handles) {
      const list = store.products[h] || [];
      const { average, count } = summarize(list);
      summaries[h] = { average, count };
    }
    res.json({ ok: true, summaries });
  });

  app.get('/api/bl/reviews', (req, res) => {
    setCors(req, res);
    res.set('Cache-Control', 'no-store');
    const handle = String(req.query.handle || '').trim();
    if (!handle) return res.status(400).json({ ok: false, error: 'handle required' });
    const store = loadStore();
    const list = (store.products[handle] || []).slice().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    const { average, count, counts } = summarize(list);
    res.json({ ok: true, handle, average, count, counts, reviews: list });
  });

  app.post('/api/bl/reviews', (req, res) => {
    setCors(req, res);
    const body = req.body || {};
    const handle = String(body.handle || '').trim().slice(0, 180);
    const name = String(body.name || 'Customer').trim().slice(0, 60) || 'Customer';
    const city = String(body.city || '').trim().slice(0, 40);
    const rating = Math.min(5, Math.max(1, Math.round(Number(body.rating) || 5)));
    const title = String(body.title || '').trim().slice(0, 120);
    const text = String(body.body || '').trim().slice(0, 1500);
    if (!handle || !text) {
      return res.status(400).json({ ok: false, error: 'handle and review text are required' });
    }
    const uploaded = saveUploadedImages(body.images);
    const review = {
      id: `cust-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      handle,
      name,
      city,
      rating,
      title: title || `${rating} Star Review`,
      body: text,
      images: uploaded,
      createdAt: new Date().toISOString()
    };
    const store = loadStore();
    if (!Array.isArray(store.products[handle])) store.products[handle] = [];
    store.products[handle].unshift(review);
    saveStore(store);
    const { average, count, counts } = summarize(store.products[handle]);
    res.status(201).json({ ok: true, review, average, count, counts });
  });
}

// ============================================================================
// Websites Workshop — Automated Blogging Agent (Google-Safe Bulk Engine)
// ============================================================================
// Generates and drip-publishes unique, product-grounded, SEO-structured blog
// articles across 4 distinct search intents (product guides, comparisons,
// routines/concerns, and brand authenticity) WITHOUT triggering Google's
// Scaled Content Abuse spam policy.
//
// Rules enforced:
//   - Prompts built with promptCache.mjs orderParts({ stable, semi, volatile })
//   - Model id imported from aiProviders.mjs (QWEN_TEXT_MODEL)
//   - Every AI call logged with real tokensIn, tokensOut, cachedTokens
//   - Hard quality gate (word count, similarity %, internal links, banned filler)
//   - Safe Draft-first mode + configurable daily drip cap (3-20/day)

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  QWEN_TEXT_MODEL,
  DASHSCOPE_COMPAT_BASE,
  DEFAULT_TEXT_MODEL
} from './aiProviders.mjs';
import {
  orderParts,
  cacheStats,
  cachedTokensFrom,
  logCacheShape,
  stableFingerprint
} from './promptCache.mjs';
import { recordAiCall } from './aiTracker.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, 'data');
const LOCAL_STATE_FILE = path.join(DATA_DIR, 'blog-agent-state.json');
const DEFAULT_SITE = 'brandloversofficialpk.com';
const API_VERSION = process.env.SHOPIFY_API_VERSION || '2026-10';
const BLOG_MAX_OUTPUT_TOKENS = Number(process.env.BLOG_AGENT_MAX_TOKENS || 1800);

const BANNED_HEDGED_PHRASES = [
  'likely made with',
  'likely included',
  'typically for',
  'refer to packaging',
  'refer to the packaging',
  'exact brush types are not specified',
  'check the packaging for the most accurate',
  'may vary depending on the specific',
  'as an ai language model'
];

// Byte-stable system rules placed strictly in `stable` for prefix caching.
const BLOG_STABLE_RULES = [
  'You are a senior e-commerce beauty & skincare SEO editor writing for real Pakistani shoppers, built to outrank Cozmetica, Highfy, Makeup City, and Allure Beauty.',
  'Output STRICTLY valid JSON (no markdown fences) with keys:',
  '  "title": string (50-85 chars, high-CTR, includes brand/product, "100% Original" or intent, and Pakistan context),',
  '  "handle": string (lowercase kebab-case URL slug, max 72 chars),',
  '  "seoTitle": string (<=60 chars, includes PKR price or "Original" + Pakistan intent),',
  '  "seoDescription": string (120-155 chars, clear benefit, 100% Original, flat Rs. 299 nationwide shipping & COD in Karachi),',
  '  "summaryHtml": string (1 concise <p> answer summary),',
  '  "tags": string[] (3-5 concise tags),',
  '  "imageAlt": string (<=125 chars, natural product-keyword alt text),',
  '  "bodyHtml": string (750-1400 words of rich, genuinely helpful HTML using <h2>, <h3>, <p>, <ul>, <ol>, <table>).',
  'Mandatory Top-5 Competitor SEO Structure (EVERY blog MUST include all 6):',
  'A. Start with a highlighted Quick Answer box (40-60 words) under <h2>Quick Answer</h2> targeting Google Featured Snippets.',
  'B. Include at least 4 descriptive <h2> headings total.',
  'C. Include at least 1 clean HTML <table> (key facts, comparison, shade/skin-type match, or PKR price summary).',
  'D. Include an Authenticity Check section (e.g., <h2>How to Check Original [Brand/Product] in Pakistan</h2>) addressing counterfeit concerns without inventing fake barcode numbers.',
  'E. Include a Frequently Asked Questions section (<h2>Frequently Asked Questions</h2>) with at least 3 real Pakistan buyer Q&As in <h3> tags (covering price in Pakistan, authenticity, skin/hair suitability, and delivery).',
  'F. Include at least 3 exact relative internal links (<a href="/products/..."> and <a href="/collections/...">) using ONLY the exact URLs supplied in context (product + brand hub + type/need collection).',
  'Hard Accuracy & Anti-Spam Rules:',
  '1. ONLY state verified facts provided in the PRODUCT DATA block. Never invent fake barcodes, fake clinical studies, or fake ingredients.',
  '2. NEVER use hedged AI filler phrases such as "likely made with", "typically for", "refer to packaging", "may vary", or "exact brush types are not specified".',
  '3. Write directly for Pakistani buyers: PKR pricing, Karachi humidity vs Lahore/Islamabad dry winter when relevant, flat Rs. 299 nationwide shipping, Cash on Delivery in Karachi, 7-day return policy for damaged/wrong/expired/unopened items, WhatsApp +92 315 2504604.',
  '4. Vary structure, headings, and opening hook based on the intent type (product guide, comparison, routine, or authenticity checklist) so no two posts look templated.'
].join('\n');

const BLOG_STABLE_FP = stableFingerprint(BLOG_STABLE_RULES);

const DEFAULT_CONFIG = () => ({
  dailyCap: 3,          // Safe ramp: 3-5/day Weeks 1-4, max 20/day later
  mode: 'draft',        // 'draft' (safe default) | 'auto'
  paused: false,
  minWords: 750,
  maxSimilarityPct: 35,
  targetBlogHandle: 'news'
});

function todayKey() {
  return new Date().toISOString().slice(0, 10);
}

function normSite(raw) {
  return String(raw || DEFAULT_SITE)
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/\/.*$/, '') || DEFAULT_SITE;
}

function stripHtml(html) {
  return String(html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function countWords(html) {
  const plain = stripHtml(html);
  if (!plain) return 0;
  return plain.split(/\s+/).filter(Boolean).length;
}

function slugify(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72);
}

// 3-word shingle Jaccard similarity (0-100%) to prevent near-duplicate spam posts.
function shingles(text, size = 3) {
  const words = stripHtml(text).toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length > 2);
  const set = new Set();
  for (let i = 0; i <= words.length - size; i++) {
    set.add(words.slice(i, i + size).join(' '));
  }
  return set;
}

export function maxSimilarityPct(bodyHtml, otherBodies = []) {
  if (!otherBodies.length) return 0;
  const a = shingles(bodyHtml);
  if (!a.size) return 0;
  let worst = 0;
  for (const ob of otherBodies) {
    const b = shingles(ob);
    if (!b.size) continue;
    let hit = 0;
    for (const s of a) if (b.has(s)) hit++;
    const union = a.size + b.size - hit;
    const pct = union ? Math.round((hit / union) * 100) : 0;
    if (pct > worst) worst = pct;
  }
  return worst;
}

export function evaluateDraftQuality(draft, { minWords = 750, maxSimilarity = 35, existingBodies = [] } = {}) {
  const body = String(draft?.bodyHtml || '');
  const plain = stripHtml(body).toLowerCase();
  const wordCount = countWords(body);
  const linkMatches = [...body.matchAll(/href=["'](\/(?:products|collections)\/[a-z0-9-]+)["']/gi)].map((m) => m[1]);
  const internalLinks = [...new Set(linkMatches)];
  const bannedHits = BANNED_HEDGED_PHRASES.filter((p) => plain.includes(p));
  const similarityPct = maxSimilarityPct(body, existingBodies);
  const h2Count = (body.match(/<h2\b/gi) || []).length;
  const h3Count = (body.match(/<h3\b/gi) || []).length;
  const hasQuickAnswer = /\b(quick answer|short answer|at a glance)\b/i.test(plain);
  const hasTable = /<table\b/i.test(body);
  const hasFaq = /\b(frequently asked questions|\bfaqs?\b)\b/i.test(plain) && h3Count >= 2;
  const hasAuthenticity = /\b(original|authentic)\b/i.test(plain) && /\b(check|verify|fake|counterfeit|real)\b/i.test(plain);
  const hasPkr = /\b(rs\.?\s*\d[\d,]*|pkr\s*\d[\d,]*|\d[\d,]*\s*pkr)\b/i.test(plain);

  const issues = [];
  if (wordCount < minWords) issues.push(`Too short: ${wordCount} words (min ${minWords})`);
  if (internalLinks.length < 3) issues.push(`Only ${internalLinks.length} internal product/collection links (min 3)`);
  if (h2Count < 4) issues.push(`Only ${h2Count} H2 headings (min 4)`);
  if (!hasQuickAnswer) issues.push('Missing Quick Answer box for Featured Snippets');
  if (!hasTable) issues.push('Missing comparison / key-facts HTML <table>');
  if (!hasFaq) issues.push('Missing FAQ section (min 2-3 Q&As with <h3>)');
  if (!hasAuthenticity) issues.push('Missing Original vs Fake authenticity check section');
  if (!hasPkr) issues.push('Missing PKR / Rs. price signal');
  if (bannedHits.length) issues.push(`Banned filler phrases found: ${bannedHits.join(', ')}`);
  if (similarityPct >= maxSimilarity) issues.push(`Too similar to existing post: ${similarityPct}% (max ${maxSimilarity}%)`);
  if (!draft?.seoTitle || draft.seoTitle.length > 65) issues.push(`SEO title length issue (${draft?.seoTitle?.length || 0} chars)`);
  if (!draft?.seoDescription || draft.seoDescription.length < 90 || draft.seoDescription.length > 165) {
    issues.push(`SEO description length issue (${draft?.seoDescription?.length || 0} chars)`);
  }

  // Transparent 0-100 competitor-parity SEO score
  let seoScore = 0;
  if (wordCount >= minWords) seoScore += 15;
  if (internalLinks.length >= 3) seoScore += 15;
  if (h2Count >= 4) seoScore += 10;
  if (hasQuickAnswer) seoScore += 10;
  if (hasTable) seoScore += 10;
  if (hasFaq) seoScore += 10;
  if (hasAuthenticity) seoScore += 10;
  if (hasPkr) seoScore += 5;
  if (!bannedHits.length) seoScore += 5;
  if (similarityPct < maxSimilarity) seoScore += 5;
  if (draft?.seoTitle && draft.seoTitle.length <= 65 && draft?.seoDescription && draft.seoDescription.length >= 90 && draft.seoDescription.length <= 165) {
    seoScore += 5;
  }

  return {
    pass: issues.length === 0,
    seoScore,
    wordCount,
    h2Count,
    internalLinksCount: internalLinks.length,
    internalLinks,
    checks: {
      quickAnswer: hasQuickAnswer,
      table: hasTable,
      faq: hasFaq,
      authenticity: hasAuthenticity,
      pkrPrice: hasPkr
    },
    bannedHits,
    similarityPct,
    issues
  };
}

// ── State persistence (Firestore if available, local JSON fallback) ──────────
function ensureDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
}

function emptySiteState(site) {
  return {
    site,
    config: DEFAULT_CONFIG(),
    topics: [],     // { id, intent, title, handle, targetUrl, secondaryUrls, context, status: 'queued'|'generated'|'skipped' }
    drafts: [],     // { id, topicId, intent, handle, title, seoTitle, seoDescription, summaryHtml, bodyHtml, tags, imageAlt, imageUrl, quality, status: 'draft'|'approved'|'blocked'|'published', shopifyArticleId, createdAt, publishedAt }
    existingHandles: [],
    publishedLog: [], // { date, handle, title, mode, url }
    stats: {
      totalGenerated: 0,
      totalPublished: 0,
      blockedDuplicates: 0,
      blockedQuality: 0,
      lastRunAt: null
    }
  };
}

async function loadSiteState(db, site) {
  const key = normSite(site);
  if (db && typeof db.collection === 'function') {
    try {
      const snap = await db.collection('workshopBlogAgent').doc(key).get();
      if (snap.exists) {
        return { ...emptySiteState(key), ...snap.data(), site: key, config: { ...DEFAULT_CONFIG(), ...(snap.data().config || {}) } };
      }
    } catch (e) {
      console.warn('[blogAgent] Firestore read fallback to local file:', e.message);
    }
  }
  try {
    if (fs.existsSync(LOCAL_STATE_FILE)) {
      const all = JSON.parse(fs.readFileSync(LOCAL_STATE_FILE, 'utf8'));
      if (all[key]) {
        return { ...emptySiteState(key), ...all[key], site: key, config: { ...DEFAULT_CONFIG(), ...(all[key].config || {}) } };
      }
    }
  } catch (e) {
    console.warn('[blogAgent] Local read error:', e.message);
  }
  return emptySiteState(key);
}

async function saveSiteState(db, state) {
  const key = normSite(state.site);
  state.updatedAt = new Date().toISOString();
  if (db && typeof db.collection === 'function') {
    try {
      await db.collection('workshopBlogAgent').doc(key).set(state);
      return;
    } catch (e) {
      console.warn('[blogAgent] Firestore write fallback to local file:', e.message);
    }
  }
  ensureDir();
  let all = {};
  try {
    if (fs.existsSync(LOCAL_STATE_FILE)) all = JSON.parse(fs.readFileSync(LOCAL_STATE_FILE, 'utf8'));
  } catch (_) {}
  all[key] = state;
  fs.writeFileSync(LOCAL_STATE_FILE, JSON.stringify(all, null, 2));
}

// ── Topic Queue Builder (4 distinct search intents, zero cannibalization) ───
export function buildTopicQueue({ products = [], existingHandles = [], intents = ['product', 'comparison', 'routine', 'authenticity'], limit = 60 } = {}) {
  const taken = new Set(existingHandles.map((h) => String(h || '').toLowerCase()));
  const out = [];
  const cap = Math.max(1, Math.min(Number(limit) || 60, 1500));

  const pushTopic = (topic) => {
    if (out.length >= cap) return false;
    const h = slugify(topic.handle);
    if (!h || taken.has(h)) return true;
    taken.add(h);
    out.push({
      id: 't_' + crypto.createHash('sha1').update(h).digest('hex').slice(0, 10),
      status: 'queued',
      ...topic,
      handle: h
    });
    return true;
  };

  const validProducts = products.filter((p) => {
    const price = Number(p.variants?.[0]?.price || p.price || 0);
    return p.handle && p.title && price > 0;
  });

  // Group by normalized brand/vendor
  const byBrand = new Map();
  for (const p of validProducts) {
    const brand = String(p.vendor || 'Beauty').trim();
    if (!byBrand.has(brand)) byBrand.set(brand, []);
    byBrand.get(brand).push(p);
  }

  const TYPE_COLLECTION_MAP = {
    'foundation': '/collections/foundations',
    'concealer': '/collections/concealers',
    'blush': '/collections/blush',
    'lipstick': '/collections/lipsticks',
    'lip gloss & oil': '/collections/lip-gloss-and-oil',
    'lip care': '/collections/lip-care',
    'setting spray': '/collections/setting-sprays',
    'primer': '/collections/primers',
    'face powder': '/collections/face-powders',
    'eyeshadow': '/collections/eyeshadow-palettes',
    'mascara & lashes': '/collections/mascara-and-lashes',
    'serum & treatment': '/collections/serums-and-treatments',
    'moisturizer': '/collections/moisturizers',
    'cleanser': '/collections/cleansers',
    'sunscreen': '/collections/sunscreens',
    'hair oil & serum': '/collections/hair-oils-and-serums',
    'hair mask & treatment': '/collections/hair-masks-and-treatments',
    'brushes & tools': '/collections/makeup-brushes-and-tools'
  };

  const NEED_COLLECTION_MAP = {
    'need:oily-skin': '/collections/oily-skin',
    'need:dry-skin': '/collections/dry-skin',
    'need:acne-prone': '/collections/acne-prone',
    'need:dark-spots': '/collections/dark-spots-and-pigmentation',
    'need:anti-aging': '/collections/anti-aging',
    'need:sensitive-skin': '/collections/sensitive-skin',
    'need:hair-repair': '/collections/damaged-hair-repair',
    'need:hair-growth': '/collections/hair-growth-and-scalp',
    'need:long-wear': '/collections/long-wear-makeup'
  };

  // 1. Product Buying & Price Guides (1 per active product)
  if (intents.includes('product')) {
    for (const p of validProducts) {
      const price = Number(p.variants?.[0]?.price || p.price || 0);
      const brand = String(p.vendor || '').trim();
      const brandSlug = slugify(brand);
      const pType = String(p.product_type || '').trim();
      const typeCol = TYPE_COLLECTION_MAP[pType.toLowerCase()] || '';
      const rawTags = Array.isArray(p.tags)
        ? p.tags.map((t) => String(t).trim().toLowerCase())
        : String(p.tags || '').split(',').map((t) => t.trim().toLowerCase()).filter(Boolean);
      const needCol = rawTags.map((t) => NEED_COLLECTION_MAP[t]).find(Boolean) || '';
      const secondaryUrls = [...new Set([
        brandSlug ? `/collections/${brandSlug}` : '',
        typeCol,
        needCol
      ].filter(Boolean))];
      const imgUrl = p.images?.[0]?.src || p.image?.src || '';
      const ok = pushTopic({
        intent: 'product',
        title: `${p.title} — Price & Complete Guide in Pakistan`,
        handle: `${slugify(p.title)}-price-guide-pakistan`,
        targetUrl: `/products/${p.handle}`,
        secondaryUrls,
        imageUrl: imgUrl,
        context: {
          brand,
          productTitle: p.title,
          pricePkr: price,
          productType: pType,
          available: p.variants?.[0]?.available !== false,
          url: `/products/${p.handle}`,
          brandHubUrl: brandSlug ? `/collections/${brandSlug}` : '',
          typeCollectionUrl: typeCol,
          needCollectionUrl: needCol,
          excerpt: stripHtml(p.body_html || '').slice(0, 700)
        }
      });
      if (!ok) return out;
    }
  }

  // 2. Product Comparisons (A vs B within same brand)
  if (intents.includes('comparison')) {
    for (const [brand, list] of byBrand.entries()) {
      if (list.length < 2) continue;
      const brandSlug = slugify(brand);
      for (let i = 0; i < Math.min(list.length - 1, 10); i += 2) {
        const a = list[i];
        const b = list[i + 1];
        if (!a || !b) continue;
        const ok = pushTopic({
          intent: 'comparison',
          title: `${a.title} vs ${b.title}: Which Should You Buy in Pakistan?`,
          handle: `${slugify(a.handle).slice(0, 28)}-vs-${slugify(b.handle).slice(0, 28)}-pakistan`,
          targetUrl: `/products/${a.handle}`,
          secondaryUrls: [`/products/${b.handle}`, `/collections/${brandSlug}`],
          imageUrl: a.images?.[0]?.src || '',
          context: {
            brand,
            productA: { title: a.title, pricePkr: Number(a.variants?.[0]?.price || 0), url: `/products/${a.handle}`, excerpt: stripHtml(a.body_html || '').slice(0, 350) },
            productB: { title: b.title, pricePkr: Number(b.variants?.[0]?.price || 0), url: `/products/${b.handle}`, excerpt: stripHtml(b.body_html || '').slice(0, 350) },
            brandHubUrl: `/collections/${brandSlug}`
          }
        });
        if (!ok) return out;
      }
    }
  }

  // 3. Routine & Pakistan Climate / Concern Guides
  if (intents.includes('routine')) {
    const routineTemplates = [
      { key: 'oily-skin-karachi', title: 'Best Skincare Routine for Oily Skin in Humid Karachi Weather' },
      { key: 'dry-winter-lahore-islamabad', title: 'Winter Skincare Routine for Dry Skin in Lahore & Islamabad' },
      { key: 'acne-prone-routine-pakistan', title: 'Simple Acne-Prone Skincare Routine in Pakistan (Dermatologist Favorites)' },
      { key: 'dark-spots-hyperpigmentation', title: 'How to Fade Dark Spots & Acne Marks in Pakistan: Ingredient Guide' },
      { key: 'damaged-bleached-hair-repair', title: 'Damaged & Bleached Hair Repair Routine in Pakistan (Peptides & Bond Care)' },
      { key: 'bridal-makeup-prep-pakistan', title: 'Long-Lasting Pakistani Bridal & Event Makeup Prep Checklist' }
    ];
    for (const rt of routineTemplates) {
      const sample = validProducts.slice(0, 5).map((p) => ({
        title: p.title,
        vendor: p.vendor,
        pricePkr: Number(p.variants?.[0]?.price || 0),
        url: `/products/${p.handle}`
      }));
      const ok = pushTopic({
        intent: 'routine',
        title: rt.title,
        handle: `${rt.key}-guide`,
        targetUrl: sample[0]?.url || '/collections/all',
        secondaryUrls: sample.slice(1, 3).map((s) => s.url),
        imageUrl: validProducts[0]?.images?.[0]?.src || '',
        context: { routineFocus: rt.title, recommendedProducts: sample }
      });
      if (!ok) return out;
    }
  }

  // 4. Brand Authenticity Checklists (1 per brand with >= 2 products)
  if (intents.includes('authenticity')) {
    for (const [brand, list] of byBrand.entries()) {
      if (list.length < 2) continue;
      const brandSlug = slugify(brand);
      const ok = pushTopic({
        intent: 'authenticity',
        title: `How to Check Original ${brand} Products in Pakistan (Fake vs Real Guide)`,
        handle: `how-to-check-original-${brandSlug}-pakistan`,
        targetUrl: `/collections/${brandSlug}`,
        secondaryUrls: list.slice(0, 2).map((p) => `/products/${p.handle}`),
        imageUrl: list[0]?.images?.[0]?.src || '',
        context: {
          brand,
          brandHubUrl: `/collections/${brandSlug}`,
          sampleProducts: list.slice(0, 4).map((p) => ({
            title: p.title,
            pricePkr: Number(p.variants?.[0]?.price || 0),
            url: `/products/${p.handle}`
          }))
        }
      });
      if (!ok) return out;
    }
  }

  return out;
}

// ── Live Storefront Readers (read-only, zero credentials needed) ────────────
async function fetchLiveProducts(site) {
  const base = `https://${normSite(site)}`;
  const products = [];
  for (let page = 1; page <= 5; page++) {
    const res = await fetch(`${base}/products.json?limit=250&page=${page}`);
    if (!res.ok) break;
    const data = await res.json();
    if (!data.products?.length) break;
    products.push(...data.products);
    if (data.products.length < 250) break;
  }
  return products;
}

async function fetchExistingBlogHandles(site, blogHandle = 'news') {
  try {
    const res = await fetch(`https://${normSite(site)}/blogs/${blogHandle}.atom?v=${Date.now()}`);
    if (!res.ok) return [];
    const xml = await res.text();
    return [...xml.matchAll(/\/blogs\/[^/]+\/([a-z0-9-]+)/gi)].map((m) => m[1].toLowerCase());
  } catch {
    return [];
  }
}

async function fetchLiveBlogHistory(site, blogHandle = 'news') {
  try {
    const res = await fetch(`https://${normSite(site)}/blogs/${blogHandle}.atom?v=${Date.now()}`);
    if (!res.ok) return [];
    const xml = await res.text();
    const entries = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/gi)];
    const out = [];
    for (const m of entries) {
      const block = m[1];
      const titleMatch = block.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const pubMatch = block.match(/<published>([\s\S]*?)<\/published>/i);
      const updMatch = block.match(/<updated>([\s\S]*?)<\/updated>/i);
      const linkMatch = block.match(/<link[^>]+href=["']([^"']*\/blogs\/[^"']+)["']/i);
      const rawTitle = titleMatch ? titleMatch[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').trim() : '';
      const url = linkMatch ? linkMatch[1].trim() : '';
      const handle = url ? url.split('/').pop().toLowerCase() : '';
      const date = (pubMatch?.[1] || updMatch?.[1] || '').trim();
      if (handle || rawTitle) {
        out.push({ handle, title: rawTitle || handle, url, publishedAt: date, destination: `/blogs/${blogHandle}`, source: 'live-shopify' });
      }
    }
    return out;
  } catch {
    return [];
  }
}

// Seeds the pre-built 90-day timetable (360 slots) and Batch 1 drafts for Brand Lovers
// ONLY once (when state.schedule is empty), preserving any later owner pauses/deletes.
function seedBrandLoversIfNeeded(state) {
  if (normSite(state.site) !== DEFAULT_SITE) return false;
  let changed = false;
  const dest = `/blogs/${state.config?.targetBlogHandle || 'news'}`;
  if (!Array.isArray(state.schedule) || state.schedule.length === 0) {
    try {
      const schedPath = path.join(__dirname, 'scripts', 'brandlovers-90day-schedule.json');
      if (fs.existsSync(schedPath)) {
        const sJson = JSON.parse(fs.readFileSync(schedPath, 'utf8'));
        state.schedule = (sJson.schedule || []).map((item, idx) => ({
          id: 'sc_' + crypto.createHash('sha1').update(`${item.date}|${item.slot}|${item.handle}|${idx}`).digest('hex').slice(0, 10),
          date: item.date,
          slot: item.slot || 1,
          priority: item.priority || 1,
          intent: item.intent || 'product-guide',
          handle: item.handle,
          title: item.title,
          targetUrl: item.targetUrl || '/collections/all',
          destination: dest,
          brand: item.brand || '',
          status: item.status === 'drafted-ready' ? 'scheduled' : 'scheduled-to-generate'
        }));
        changed = true;
      }
    } catch (e) {
      console.warn('[blogAgent] Schedule seed skipped:', e.message);
    }
  }
  if (!Array.isArray(state.drafts) || state.drafts.length === 0) {
    try {
      const batchPath = path.join(__dirname, 'scripts', 'brandlovers-batch1-blogs.json');
      if (fs.existsSync(batchPath)) {
        const bJson = JSON.parse(fs.readFileSync(batchPath, 'utf8'));
        state.drafts = (bJson.drafts || []).slice(0, 55).map((d) => ({
          id: 'd_' + crypto.createHash('sha1').update(String(d.handle || '')).digest('hex').slice(0, 10),
          topicId: d.handle,
          intent: d.intent,
          handle: d.handle,
          title: d.title,
          seoTitle: d.seoTitle,
          seoDescription: d.seoDescription,
          summaryHtml: d.summaryHtml,
          bodyHtml: d.bodyHtml,
          tags: d.tags || [],
          imageAlt: d.imageAlt || d.title,
          imageUrl: d.imageUrl || '',
          quality: d.quality || { pass: true, seoScore: 100 },
          status: 'draft',
          createdAt: bJson.generatedAt || new Date().toISOString(),
          publishedAt: null
        }));
        changed = true;
      }
    } catch (e) {
      console.warn('[blogAgent] Batch 1 draft seed skipped:', e.message);
    }
  }
  if (typeof state.schedulePaused !== 'boolean') {
    state.schedulePaused = false;
    changed = true;
  }
  return changed;
}

// ── AI Writer (QWEN_TEXT_MODEL + prefix cache + recordAiCall) ────────────────
async function generateArticleWithAi(topic, site) {
  const apiKey = String(process.env.QWEN_API_KEY || process.env.DASHSCOPE_API_KEY || '').trim();
  const base = String(process.env.QWEN_BASE_URL || DASHSCOPE_COMPAT_BASE).replace(/\/+$/, '');
  const model = QWEN_TEXT_MODEL || DEFAULT_TEXT_MODEL;

  const semiBlock = `Store: ${site}\nBrand/Intent: ${topic.intent}\nVerified Product & Collection Data:\n${JSON.stringify(topic.context, null, 2)}`;
  const volatileBlock = `Write an original, deeply helpful SEO article for this exact topic:\nTitle suggestion: ${topic.title}\nSuggested handle: ${topic.handle}\nPrimary internal link: ${topic.targetUrl}\nSecondary internal links: ${(topic.secondaryUrls || []).join(', ')}\nReturn ONLY valid JSON matching the required keys.`;

  const promptParts = {
    stable: [BLOG_STABLE_RULES],
    semi: [semiBlock],
    volatile: [volatileBlock]
  };
  const systemPrompt = orderParts(promptParts);
  logCacheShape('blog-agent', cacheStats(promptParts), BLOG_STABLE_FP);

  if (!apiKey) {
    throw new Error('QWEN_API_KEY / DASHSCOPE_API_KEY is not configured in the server environment.');
  }

  const res = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model,
      temperature: 0.45,
      max_tokens: BLOG_MAX_OUTPUT_TOKENS,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: volatileBlock }
      ]
    })
  });

  const json = await res.json();
  const usage = json?.usage || {};
  const tokensIn = Number(usage.prompt_tokens) || 0;
  const tokensOut = Number(usage.completion_tokens) || 0;
  const cachedTokens = cachedTokensFrom(json);

  recordAiCall({
    provider: 'qwen',
    model,
    area: 'blog-agent',
    tokensIn,
    tokensOut,
    cachedTokens,
    status: res.ok ? 'success' : 'failed',
    error: res.ok ? '' : `HTTP ${res.status}`
  });

  if (!res.ok) {
    throw new Error(`AI generation failed HTTP ${res.status}: ${JSON.stringify(json?.error || json).slice(0, 220)}`);
  }

  const rawText = String(json?.choices?.[0]?.message?.content || '').trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '');

  const parsed = JSON.parse(rawText);
  return {
    title: String(parsed.title || topic.title).trim(),
    handle: slugify(parsed.handle || topic.handle),
    seoTitle: String(parsed.seoTitle || topic.title).trim().slice(0, 60),
    seoDescription: String(parsed.seoDescription || '').trim().slice(0, 155),
    summaryHtml: String(parsed.summaryHtml || '').trim(),
    bodyHtml: String(parsed.bodyHtml || '').trim(),
    tags: Array.isArray(parsed.tags) ? parsed.tags.slice(0, 5).map(String) : [topic.intent],
    imageAlt: String(parsed.imageAlt || topic.title).trim().slice(0, 125),
    imageUrl: topic.imageUrl || ''
  };
}

// ── Shopify Admin Publisher ──────────────────────────────────────────────────
async function resolveShopifyToken(site, getStoreCredentials) {
  const key = normSite(site);
  const creds = typeof getStoreCredentials === 'function' ? getStoreCredentials(key) : null;
  const storeUrl = (creds?.storeUrl || (key === DEFAULT_SITE ? (process.env.BRANDLOVERS_STORE_URL || 'brandloversofficial.myshopify.com') : '')).replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const accessToken = String(creds?.accessToken || (key === DEFAULT_SITE ? process.env.BRANDLOVERS_ACCESS_TOKEN : '') || '').trim();
  if (storeUrl && accessToken) return { storeUrl, token: accessToken };

  const clientId = String(creds?.clientId || (key === DEFAULT_SITE ? process.env.BRANDLOVERS_CLIENT_ID : '') || '').trim();
  const clientSecret = String(creds?.clientSecret || (key === DEFAULT_SITE ? process.env.BRANDLOVERS_CLIENT_SECRET : '') || '').trim();
  if (!storeUrl || !clientId || !clientSecret) {
    throw new Error(`Shopify credentials not configured in environment for ${key}`);
  }
  const res = await fetch(`https://${storeUrl}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret })
  });
  const json = await res.json();
  if (!res.ok || !json.access_token) throw new Error(`Shopify token exchange failed HTTP ${res.status}`);
  return { storeUrl, token: json.access_token };
}

async function publishDraftToShopify(draft, state, { asDraft = true, getStoreCredentials } = {}) {
  const { storeUrl, token } = await resolveShopifyToken(state.site, getStoreCredentials);
  const headers = { 'X-Shopify-Access-Token': token, 'Content-Type': 'application/json' };
  const blogHandle = state.config.targetBlogHandle || 'news';

  const blogsRes = await fetch(`https://${storeUrl}/admin/api/${API_VERSION}/blogs.json`, { headers });
  const blogsJson = await blogsRes.json();
  const blog = (blogsJson.blogs || []).find((b) => b.handle === blogHandle) || (blogsJson.blogs || [])[0];
  if (!blog) throw new Error(`Shopify blog "${blogHandle}" not found`);

  const payload = {
    article: {
      title: draft.title,
      handle: draft.handle,
      author: 'Brand Lovers PK',
      summary_html: draft.summaryHtml,
      body_html: draft.bodyHtml,
      tags: (draft.tags || []).join(', '),
      published: !asDraft,
      metafields: [
        { namespace: 'global', key: 'title_tag', type: 'single_line_text_field', value: draft.seoTitle },
        { namespace: 'global', key: 'description_tag', type: 'single_line_text_field', value: draft.seoDescription }
      ]
    }
  };
  if (draft.imageUrl) {
    payload.article.image = { src: draft.imageUrl, alt: draft.imageAlt || draft.title };
  }

  const res = await fetch(`https://${storeUrl}/admin/api/${API_VERSION}/blogs/${blog.id}/articles.json`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload)
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`Shopify article create HTTP ${res.status}: ${JSON.stringify(json).slice(0, 260)}`);
  return json.article;
}

// ── Express Route Registrar ──────────────────────────────────────────────────
export function registerBlogAgentRoutes(app, db, { getStoreCredentials, adminOk } = {}) {
  const guard = (req, res, next) => {
    if (typeof adminOk === 'function' && !adminOk(req)) {
      return res.status(401).json({ ok: false, error: 'Admin authorization required' });
    }
    return next();
  };

  app.get('/api/workshop/blogs/state', guard, async (req, res) => {
    try {
      const site = normSite(req.query.site);
      const state = await loadSiteState(db, site);
      const seeded = seedBrandLoversIfNeeded(state);
      const blogHandle = state.config.targetBlogHandle || 'news';
      const liveHistory = await fetchLiveBlogHistory(site, blogHandle);
      const liveHandles = new Set(liveHistory.map((x) => x.handle).filter(Boolean));

      // Sync any already-live Shopify posts into schedule status + merged history
      let schedChanged = seeded;
      for (const item of state.schedule || []) {
        if (item.status !== 'published' && item.status !== 'deleted' && liveHandles.has(String(item.handle || '').toLowerCase())) {
          item.status = 'published';
          schedChanged = true;
        }
      }
      if (schedChanged) await saveSiteState(db, state);

      const histByHandle = new Map();
      for (const h of liveHistory) {
        histByHandle.set(h.handle || h.title, h);
      }
      for (const p of state.publishedLog || []) {
        const k = String(p.handle || p.title || '').toLowerCase();
        if (!histByHandle.has(k)) {
          histByHandle.set(k, {
            handle: p.handle || '',
            title: p.title || p.handle || '',
            url: p.url || `https://${site}/blogs/${blogHandle}/${p.handle}`,
            publishedAt: p.date || '',
            destination: `/blogs/${blogHandle}`,
            source: 'workshop-drip'
          });
        }
      }
      const history = [...histByHandle.values()].sort((a, b) => String(b.publishedAt || '').localeCompare(String(a.publishedAt || '')));

      const scheduleVisible = (state.schedule || []).filter((x) => x.status !== 'deleted');
      const futureSchedule = scheduleVisible.filter((x) => x.status !== 'published').slice(0, 160);
      const today = todayKey();
      const publishedToday = history.filter((x) => String(x.publishedAt || '').startsWith(today)).length;
      const queuedCount = (state.topics || []).filter((t) => t.status === 'queued').length;
      const scheduledActiveCount = scheduleVisible.filter((x) => x.status === 'scheduled' || x.status === 'scheduled-to-generate').length;
      const pausedScheduleCount = scheduleVisible.filter((x) => x.status === 'paused').length;

      res.json({
        ok: true,
        site: state.site,
        config: state.config,
        schedulePaused: !!state.schedulePaused,
        stats: {
          ...state.stats,
          publishedToday,
          queuedCount,
          draftCount: (state.drafts || []).filter((d) => d.status === 'draft' || d.status === 'approved').length,
          blockedCount: (state.drafts || []).filter((d) => d.status === 'blocked').length,
          historyCount: history.length,
          scheduledCount: scheduledActiveCount,
          pausedScheduleCount
        },
        topics: (state.topics || []).slice(0, 80),
        drafts: (state.drafts || []).slice(0, 60),
        history,
        schedule: futureSchedule,
        recentPublished: history.slice(0, 15)
      });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  app.post('/api/workshop/blogs/schedule/pause', guard, async (req, res) => {
    try {
      const site = normSite(req.body?.site);
      const state = await loadSiteState(db, site);
      seedBrandLoversIfNeeded(state);
      state.schedulePaused = !!req.body?.paused;
      await saveSiteState(db, state);
      res.json({ ok: true, schedulePaused: state.schedulePaused });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  app.post('/api/workshop/blogs/schedule/item/:id', guard, async (req, res) => {
    try {
      const site = normSite(req.body?.site);
      const action = req.body?.action === 'resume' ? 'resume' : 'pause';
      const state = await loadSiteState(db, site);
      seedBrandLoversIfNeeded(state);
      const item = (state.schedule || []).find((x) => x.id === req.params.id);
      if (!item) return res.status(404).json({ ok: false, error: 'Schedule item not found' });
      item.status = action === 'pause' ? 'paused' : 'scheduled';
      await saveSiteState(db, state);
      res.json({ ok: true, item });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  app.delete('/api/workshop/blogs/schedule/item/:id', guard, async (req, res) => {
    try {
      const site = normSite(req.query.site || req.body?.site);
      const state = await loadSiteState(db, site);
      seedBrandLoversIfNeeded(state);
      const item = (state.schedule || []).find((x) => x.id === req.params.id);
      if (!item) return res.status(404).json({ ok: false, error: 'Schedule item not found' });
      item.status = 'deleted';
      await saveSiteState(db, state);
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  app.post('/api/workshop/blogs/config', guard, async (req, res) => {
    try {
      const site = normSite(req.body?.site);
      const state = await loadSiteState(db, site);
      const b = req.body || {};
      if (b.dailyCap !== undefined) state.config.dailyCap = Math.max(1, Math.min(20, Number(b.dailyCap) || 3));
      if (b.mode === 'draft' || b.mode === 'auto') state.config.mode = b.mode;
      if (typeof b.paused === 'boolean') state.config.paused = b.paused;
      if (b.minWords !== undefined) state.config.minWords = Math.max(300, Math.min(2500, Number(b.minWords) || 650));
      if (b.maxSimilarityPct !== undefined) state.config.maxSimilarityPct = Math.max(10, Math.min(70, Number(b.maxSimilarityPct) || 35));
      await saveSiteState(db, state);
      res.json({ ok: true, config: state.config });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  app.post('/api/workshop/blogs/queue/build', guard, async (req, res) => {
    try {
      const site = normSite(req.body?.site);
      const intents = Array.isArray(req.body?.intents) && req.body.intents.length
        ? req.body.intents
        : ['product', 'comparison', 'routine', 'authenticity'];
      const limit = Math.max(1, Math.min(1500, Number(req.body?.limit) || 100));
      const state = await loadSiteState(db, site);

      const [products, liveBlogHandles] = await Promise.all([
        fetchLiveProducts(site),
        fetchExistingBlogHandles(site, state.config.targetBlogHandle || 'news')
      ]);

      const knownHandles = [
        ...liveBlogHandles,
        ...(state.topics || []).map((t) => t.handle),
        ...(state.drafts || []).map((d) => d.handle)
      ];
      const newTopics = buildTopicQueue({ products, existingHandles: knownHandles, intents, limit });
      state.existingHandles = [...new Set([...liveBlogHandles])];
      state.topics = [...(state.topics || []), ...newTopics];
      await saveSiteState(db, state);

      res.json({
        ok: true,
        added: newTopics.length,
        totalQueued: state.topics.filter((t) => t.status === 'queued').length,
        liveProductsScanned: products.length,
        existingBlogPosts: liveBlogHandles.length
      });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  app.post('/api/workshop/blogs/generate', guard, async (req, res) => {
    try {
      const site = normSite(req.body?.site);
      const topicId = String(req.body?.topicId || '').trim();
      const count = Math.max(1, Math.min(5, Number(req.body?.count) || 1));
      const state = await loadSiteState(db, site);

      const candidates = topicId
        ? (state.topics || []).filter((t) => t.id === topicId)
        : (state.topics || []).filter((t) => t.status === 'queued').slice(0, count);

      if (!candidates.length) {
        return res.status(400).json({ ok: false, error: 'No queued topics found. Build the topic queue first.' });
      }

      const createdDrafts = [];
      for (const topic of candidates) {
        const existingBodies = (state.drafts || []).map((d) => d.bodyHtml).filter(Boolean);
        const generated = await generateArticleWithAi(topic, site);
        const quality = evaluateDraftQuality(generated, {
          minWords: state.config.minWords,
          maxSimilarity: state.config.maxSimilarityPct,
          existingBodies
        });

        const draft = {
          id: 'd_' + crypto.randomUUID().slice(0, 10),
          topicId: topic.id,
          intent: topic.intent,
          ...generated,
          quality,
          status: quality.pass ? 'draft' : 'blocked',
          createdAt: new Date().toISOString(),
          publishedAt: null
        };
        state.drafts.unshift(draft);
        topic.status = 'generated';
        state.stats.totalGenerated = (state.stats.totalGenerated || 0) + 1;
        if (!quality.pass) {
          if (quality.similarityPct >= state.config.maxSimilarityPct) state.stats.blockedDuplicates = (state.stats.blockedDuplicates || 0) + 1;
          else state.stats.blockedQuality = (state.stats.blockedQuality || 0) + 1;
        }
        createdDrafts.push(draft);
      }

      state.stats.lastRunAt = new Date().toISOString();
      await saveSiteState(db, state);
      res.json({ ok: true, generated: createdDrafts.length, drafts: createdDrafts });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  app.post('/api/workshop/blogs/draft/:id/approve', guard, async (req, res) => {
    try {
      const site = normSite(req.body?.site);
      const state = await loadSiteState(db, site);
      const draft = (state.drafts || []).find((d) => d.id === req.params.id);
      if (!draft) return res.status(404).json({ ok: false, error: 'Draft not found' });
      if (!draft.quality?.pass && !req.body?.force) {
        return res.status(400).json({ ok: false, error: 'Draft failed quality gate; fix or pass force=true.' });
      }
      draft.status = 'approved';
      await saveSiteState(db, state);
      res.json({ ok: true, draft });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  app.post('/api/workshop/blogs/draft/:id/publish', guard, async (req, res) => {
    try {
      const site = normSite(req.body?.site);
      const asDraft = req.body?.asDraft !== undefined ? !!req.body.asDraft : stateModeIsDraft(req.body?.mode);
      const state = await loadSiteState(db, site);
      const draft = (state.drafts || []).find((d) => d.id === req.params.id);
      if (!draft) return res.status(404).json({ ok: false, error: 'Draft not found' });

      const effectiveAsDraft = req.body?.asDraft !== undefined ? !!req.body.asDraft : (state.config.mode !== 'auto');
      const today = todayKey();
      const publishedToday = (state.publishedLog || []).filter((x) => String(x.date || '').startsWith(today)).length;
      if (!effectiveAsDraft && publishedToday >= state.config.dailyCap) {
        return res.status(429).json({ ok: false, error: `Daily drip cap reached (${publishedToday}/${state.config.dailyCap}).` });
      }

      const art = await publishDraftToShopify(draft, state, { asDraft: effectiveAsDraft, getStoreCredentials });
      draft.status = effectiveAsDraft ? 'shopify-draft' : 'published';
      draft.shopifyArticleId = art?.id || null;
      draft.publishedAt = new Date().toISOString();
      if (!effectiveAsDraft) {
        state.publishedLog.push({
          date: draft.publishedAt,
          handle: draft.handle,
          title: draft.title,
          url: `https://${site}/blogs/${state.config.targetBlogHandle || 'news'}/${draft.handle}`
        });
        state.stats.totalPublished = (state.stats.totalPublished || 0) + 1;
      }
      await saveSiteState(db, state);
      res.json({ ok: true, draft, shopifyDraft: effectiveAsDraft, url: `https://${site}/blogs/${state.config.targetBlogHandle || 'news'}/${draft.handle}` });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  app.delete('/api/workshop/blogs/draft/:id', guard, async (req, res) => {
    try {
      const site = normSite(req.query.site || req.body?.site);
      const state = await loadSiteState(db, site);
      const before = (state.drafts || []).length;
      state.drafts = (state.drafts || []).filter((d) => d.id !== req.params.id);
      if (state.drafts.length === before) return res.status(404).json({ ok: false, error: 'Draft not found' });
      await saveSiteState(db, state);
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  app.post('/api/workshop/blogs/drip/run', guard, async (req, res) => {
    try {
      const site = normSite(req.body?.site);
      const state = await loadSiteState(db, site);
      if (state.config.paused) {
        return res.json({ ok: true, skipped: true, reason: 'Blog Agent is paused.' });
      }
      const today = todayKey();
      const publishedToday = (state.publishedLog || []).filter((x) => String(x.date || '').startsWith(today)).length;
      if (publishedToday >= state.config.dailyCap) {
        return res.json({ ok: true, skipped: true, reason: `Daily drip cap reached (${publishedToday}/${state.config.dailyCap}).` });
      }
      const next = (state.drafts || []).find((d) => d.status === 'approved' && d.quality?.pass);
      if (!next) {
        return res.json({ ok: true, skipped: true, reason: 'No approved quality-passing drafts waiting.' });
      }
      const asDraft = state.config.mode !== 'auto';
      const art = await publishDraftToShopify(next, state, { asDraft, getStoreCredentials });
      next.status = asDraft ? 'shopify-draft' : 'published';
      next.shopifyArticleId = art?.id || null;
      next.publishedAt = new Date().toISOString();
      if (!asDraft) {
        state.publishedLog.push({
          date: next.publishedAt,
          handle: next.handle,
          title: next.title,
          url: `https://${site}/blogs/${state.config.targetBlogHandle || 'news'}/${next.handle}`
        });
        state.stats.totalPublished = (state.stats.totalPublished || 0) + 1;
      }
      await saveSiteState(db, state);
      res.json({ ok: true, draft: next, shopifyDraft: asDraft });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });
}

function stateModeIsDraft(m) {
  return m !== 'auto';
}

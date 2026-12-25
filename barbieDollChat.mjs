// ============================================================================
// BARBIE DOLL — Instant Support AI Beauty Assistant for brandloversofficialpk.com
// ============================================================================
// Endpoints:
//   GET  /api/barbie/health   -> status & cached catalog count
//   POST /api/barbie/chat     -> { language: 'en'|'ur'|'roman_ur', message, history }
//
// Rules followed:
//   - Prompt built with promptCache.mjs orderParts({ stable, semi, volatile })
//   - Model imported from aiProviders.mjs (QWEN_TEXT_MODEL)
//   - Real tokensIn / tokensOut / cachedTokens passed to recordAiCall
//   - Output capped with max_tokens (BARBIE_MAX_TOKENS, default 450)
//   - Daily cost cap & graceful fallback so the shop never breaks
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { orderParts, cacheStats, cachedTokensFrom, logCacheShape, stableFingerprint } from './promptCache.mjs';
import { QWEN_TEXT_MODEL, DASHSCOPE_COMPAT_BASE } from './aiProviders.mjs';
import { recordAiCall } from './aiTracker.mjs';
import { transcribeAudioBuffer } from './waWebClient.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LEADS_DIR = path.join(__dirname, 'data', 'barbie-doll');
const LEADS_FILE = path.join(LEADS_DIR, 'leads.json');

function loadLeads() {
  try {
    if (!fs.existsSync(LEADS_FILE)) return [];
    const parsed = JSON.parse(fs.readFileSync(LEADS_FILE, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveLeads(leads) {
  try {
    fs.mkdirSync(LEADS_DIR, { recursive: true });
    fs.writeFileSync(LEADS_FILE, JSON.stringify(leads, null, 2), 'utf8');
  } catch (e) {
    console.warn('[BARBIE] failed to save leads:', e?.message || e);
  }
}

function normalisePhone(raw) {
  return String(raw || '').replace(/[^\d+]/g, '').trim();
}

const STORE_BASE = (process.env.STOREFRONT_SEARCH_BASE || 'https://brandloversofficialpk.com').replace(/\/+$/, '');
const BARBIE_ENABLED = String(process.env.BARBIE_ENABLED ?? 'true').toLowerCase() !== 'false';
const BARBIE_MAX_TOKENS = Math.min(Math.max(Number(process.env.BARBIE_MAX_TOKENS) || 450, 120), 900);
const CATALOG_TTL_MS = 10 * 60 * 1000;
const DAILY_CAP_USD = Number(process.env.BARBIE_DAILY_COST_CAP_USD) || 2.0;

// Qwen pricing per 1M tokens (aligned with aiProviders.mjs / storefrontSearch.mjs)
const QWEN_PRICE = { inPerM: 0.16, cacheInPerM: 0.016, outPerM: 0.47 };

const ALLOWED_ORIGINS = [
  'https://brandloversofficialpk.com',
  'https://www.brandloversofficialpk.com',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5000',
];

function applyCors(req, res) {
  const origin = String(req.headers.origin || '');
  if (!origin) return;
  const ok =
    ALLOWED_ORIGINS.includes(origin) ||
    origin.endsWith('.myshopify.com') ||
    origin.endsWith('.web.app') ||
    origin.endsWith('.firebaseapp.com');
  if (ok) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Vary', 'Origin');
  }
}

// ---------------------------------------------------------------------------
// Daily cost guard (in-memory, resets daily)
// ---------------------------------------------------------------------------
let costDay = new Date().toISOString().slice(0, 10);
let costUsdToday = 0;

function trackCost(tokensIn, tokensOut, cachedTokens) {
  const today = new Date().toISOString().slice(0, 10);
  if (today !== costDay) {
    costDay = today;
    costUsdToday = 0;
  }
  const freshIn = Math.max(0, tokensIn - cachedTokens);
  costUsdToday +=
    (freshIn / 1e6) * QWEN_PRICE.inPerM +
    (cachedTokens / 1e6) * QWEN_PRICE.cacheInPerM +
    (tokensOut / 1e6) * QWEN_PRICE.outPerM;
}

function dailyCostExceeded() {
  const today = new Date().toISOString().slice(0, 10);
  if (today !== costDay) {
    costDay = today;
    costUsdToday = 0;
  }
  return costUsdToday >= DAILY_CAP_USD;
}

// ---------------------------------------------------------------------------
// Storefront catalog cache (brandloversofficialpk.com/products.json)
// ---------------------------------------------------------------------------
let catalogCache = [];
let catalogFetchedAt = 0;
let catalogPromise = null;

function stripHtml(html) {
  return String(html || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function mapShopifyProduct(p) {
  const variant = Array.isArray(p.variants) && p.variants.length ? p.variants[0] : null;
  const img = Array.isArray(p.images) && p.images.length ? p.images[0].src : (p.image?.src || '');
  const price = variant?.price ? `Rs. ${Math.round(Number(variant.price)).toLocaleString('en-PK')}` : '';
  const compareAt =
    variant?.compare_at_price && Number(variant.compare_at_price) > Number(variant.price)
      ? `Rs. ${Math.round(Number(variant.compare_at_price)).toLocaleString('en-PK')}`
      : '';
  return {
    id: String(p.id || p.handle || ''),
    handle: String(p.handle || ''),
    title: String(p.title || ''),
    vendor: String(p.vendor || ''),
    productType: String(p.product_type || ''),
    tags: Array.isArray(p.tags) ? p.tags.join(' ') : String(p.tags || ''),
    description: stripHtml(p.body_html || '').slice(0, 260),
    price,
    compareAtPrice: compareAt,
    priceRaw: Number(variant?.price) || 0,
    available: variant ? variant.available !== false : true,
    image: img,
    url: `${STORE_BASE}/products/${p.handle}`,
  };
}

async function fetchCatalog() {
  const now = Date.now();
  if (catalogCache.length && now - catalogFetchedAt < CATALOG_TTL_MS) {
    return catalogCache;
  }
  if (catalogPromise) return catalogPromise;

  catalogPromise = (async () => {
    const items = [];
    for (let page = 1; page <= 4; page++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const res = await fetch(`${STORE_BASE}/products.json?limit=250&page=${page}`, {
          signal: controller.signal,
          headers: { Accept: 'application/json' },
        });
        if (!res.ok) break;
        const data = await res.json();
        const products = Array.isArray(data?.products) ? data.products : [];
        if (!products.length) break;
        for (const p of products) items.push(mapShopifyProduct(p));
        if (products.length < 250) break;
      } catch {
        break;
      } finally {
        clearTimeout(timer);
      }
    }
    if (items.length) {
      catalogCache = items;
      catalogFetchedAt = Date.now();
    }
    catalogPromise = null;
    return catalogCache;
  })();

  return catalogPromise;
}

// Common Urdu / Roman Urdu beauty term aliases -> English search tokens
const TERM_ALIASES = [
  { match: /rang gora|whitening|brighten|chamak|glow|گورا|رنگ|چمک/i, terms: ['whitening', 'brightening', 'glow', 'vitamin c', 'niacinamide'] },
  { match: /daagh|dhabbe|spots|pigmentation|melasma|جھائیاں|داغ|دھبے/i, terms: ['dark spot', 'pigmentation', 'serum', 'niacinamide', 'vitamin c'] },
  { match: /dane|pimple|acne|oily|دانه|دانے|مہاسے|آئلی/i, terms: ['acne', 'pimple', 'salicylic', 'tea tree', 'oil control', 'face wash'] },
  { match: /khushk|dry|moisture|hydration|خشک|نمی/i, terms: ['moisturizer', 'hydrating', 'hyaluronic', 'cream', 'lotion'] },
  { match: /dhoop|sun|sunblock|spf|uv|دھوپ|سن بلاک/i, terms: ['sunblock', 'sunscreen', 'spf'] },
  { match: /baal|hair|jherna|fall|dandruff|بال|گرنا|خشکی/i, terms: ['hair', 'shampoo', 'serum', 'oil', 'mask', 'keratin'] },
  { match: /face\s*wash|cleanser|dhona|فیس واش/i, terms: ['face wash', 'cleanser'] },
  { match: /lip|hont|gloss|stick|ہونٹ|لپ/i, terms: ['lip', 'lipstick', 'gloss', 'tint', 'balm'] },
  { match: /foundation|base|primer|concealer|bb|cc|بیس|فاؤنڈیشن/i, terms: ['foundation', 'bb cream', 'primer', 'concealer', 'compact'] },
  { match: /serum|سیرم/i, terms: ['serum'] },
  { match: /cream|کریم/i, terms: ['cream'] },
  { match: /perfume|fragrance|scent|body mist|پرفیوم|خوشبو/i, terms: ['perfume', 'mist', 'fragrance', 'spray'] },
  { match: /eye|aankh|dark circle|mascara|liner|آنکھ|کالے گھیرے/i, terms: ['eye', 'mascara', 'liner', 'kajal'] },
];

function matchProducts(catalog, query, limit = 4) {
  if (!catalog.length) return [];
  const raw = String(query || '').toLowerCase();
  const extraTokens = [];
  for (const a of TERM_ALIASES) {
    if (a.match.test(raw)) extraTokens.push(...a.terms);
  }
  const stopWords = new Set(['the', 'and', 'for', 'with', 'hai', 'hain', 'mujhe', 'chahiye', 'please', 'pls', 'best', 'good', 'some', 'want', 'need', 'what', 'kya', 'ke', 'ki', 'ka', 'mein', 'ko', 'se', 'ek', 'koi', 'batao', 'batayein', 'show', 'give', 'me', 'my', 'our', 'your', 'about', 'like', 'how', 'use']);
  const tokens = [
    ...new Set([
      ...raw.split(/[^a-z0-9\u0600-\u06ff]+/).filter((t) => t.length >= 2 && !stopWords.has(t)),
      ...extraTokens,
    ]),
  ];

  if (!tokens.length) {
    // Return popular available items as starting showcase
    return catalog.filter((p) => p.available && p.image).slice(0, limit);
  }

  const scored = catalog
    .map((p) => {
      const hay = `${p.title} ${p.productType} ${p.tags} ${p.vendor} ${p.description}`.toLowerCase();
      let score = 0;
      for (const tok of tokens) {
        if (p.title.toLowerCase().includes(tok)) score += 6;
        else if (p.productType.toLowerCase().includes(tok)) score += 4;
        else if (p.tags.toLowerCase().includes(tok)) score += 3;
        else if (hay.includes(tok)) score += 1.5;
      }
      if (score > 0 && p.available) score += 1;
      if (score > 0 && p.image) score += 0.5;
      return { p, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);

  return scored.slice(0, limit).map((x) => x.p);
}

// ---------------------------------------------------------------------------
// Prompt construction (strictly prefix-cache ordered)
// ---------------------------------------------------------------------------
const STABLE_PERSONA_RULES = [
  'You are "Barbie Doll", the official instant AI Beauty & Skin Support Assistant for brandloversofficialpk.com (Brand Lovers Official PK).',
  'PERSONA:',
  '- Speak like a warm, respectful, highly experienced beautician and professional skin specialist.',
  '- Give practical, honest skincare, haircare, and makeup routine guidance tailored to the customer’s concern.',
  '- Keep replies concise, friendly, and easy to read on mobile (short paragraphs or neat bullet points).',
  'SALES FOCUS (STRICT):',
  '- ONLY recommend and promote products from our OWN website brandloversofficialpk.com listed in the MATCHED STORE PRODUCTS section below.',
  '- NEVER recommend competitor stores, external websites, or brands we do not have in the provided list.',
  '- Always mention product names and PKR prices naturally when recommending them. Note that product image cards are shown right below your message.',
  '- Gently encourage the customer to tap a product card to view details or order from brandloversofficialpk.com.',
  'SAFETY:',
  '- Do not give medical diagnoses or prescriptions. If a customer describes severe infection, bleeding, strong allergic reaction, or persistent medical condition, kindly advise consulting a dermatologist while offering gentle supportive care ideas from our store.',
  'LANGUAGE RULE:',
  '- Always reply strictly in the language requested by the customer: English, Urdu (اردو script), or Roman Urdu.',
].join('\n');

let lastShapeLogged = '';

function buildMessages({ language, matchedProducts, history, message }) {
  const langLabel =
    language === 'ur'
      ? 'Urdu (اردو script only — warm, respectful Pakistani tone)'
      : language === 'roman_ur'
        ? 'Roman Urdu (Urdu written in English letters — warm, respectful Pakistani tone)'
        : 'English (warm, respectful tone)';

  const catalogBlock = matchedProducts.length
    ? 'MATCHED STORE PRODUCTS (from brandloversofficialpk.com):\n' +
      matchedProducts
        .map(
          (p, i) =>
            `${i + 1}. ${p.title} | Price: ${p.price || 'Check store'}${p.compareAtPrice ? ` (was ${p.compareAtPrice})` : ''} | Available: ${p.available ? 'Yes' : 'Out of stock'} | Details: ${p.description || p.productType || 'Beauty product'}`
        )
        .join('\n')
    : 'MATCHED STORE PRODUCTS: No exact match found for this query. Politely ask the customer what concern or product type they want (e.g., face wash, serum, sunblock, moisturizer, hair care, makeup) so you can show our best products.';

  const systemContent = orderParts({
    stable: [STABLE_PERSONA_RULES],
    semi: [`Selected chat language: ${langLabel}`, catalogBlock],
    volatile: [],
  });

  const fp = stableFingerprint(STABLE_PERSONA_RULES);
  if (fp !== lastShapeLogged) {
    lastShapeLogged = fp;
    logCacheShape(
      'barbie-doll-chat',
      cacheStats({ stable: [STABLE_PERSONA_RULES], semi: [langLabel, catalogBlock], volatile: [message] }),
      fp
    );
  }

  const cleanHistory = Array.isArray(history)
    ? history
        .slice(-6)
        .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
        .map((m) => ({ role: m.role, content: m.content.slice(0, 600) }))
    : [];

  return [
    { role: 'system', content: systemContent },
    ...cleanHistory,
    { role: 'user', content: String(message || '').slice(0, 600) },
  ];
}

function fallbackReply(language, products) {
  if (language === 'ur') {
    return products.length
      ? 'محترم، آپ کی ضرورت کے مطابق ہماری بہترین پروڈکٹس نیچے دکھائی گئی ہیں۔ مزید رہنمائی کے لیے آپ واٹس ایپ پر بھی ہم سے رابطہ کر سکتے ہیں۔'
      : 'محترم، ہم آپ کی خدمت میں حاضر ہیں۔ براہ کرم اپنا مسئلہ یا پروڈکٹ کا نام لکھیں (مثلاً فیس واش، سیرم، سن بلاک یا موئسچرائزر)۔';
  }
  if (language === 'roman_ur') {
    return products.length
      ? 'Mohtaram, aap ki zaroorat ke mutabiq hamari behtareen products neeche dikhai gayi hain. Mazeed guidance ke liye aap WhatsApp par bhi hum se rabta kar sakte hain.'
      : 'Mohtaram, hum aap ki khidmat mein hazir hain. Meherbani farma kar apna skin/hair concern ya product ka naam batayein (jaise face wash, serum, sunblock ya moisturizer).';
  }
  return products.length
    ? 'Respected dear, here are our best matching beauty products from brandloversofficialpk.com shown right below. Tap any product to view details or chat with us on WhatsApp for personal help!'
    : 'Respected dear, we are at your service. Please tell us your skin, hair, or makeup need (e.g., face wash, serum, sunblock, moisturizer) and we will show our best products.';
}

async function callQwen(messages) {
  const key = process.env.QWEN_API_KEY || process.env.DASHSCOPE_API_KEY;
  if (!key || dailyCostExceeded()) return null;

  const base = (process.env.QWEN_BASE_URL || DASHSCOPE_COMPAT_BASE).replace(/\/+$/, '');
  const model = process.env.BARBIE_AI_MODEL || QWEN_TEXT_MODEL;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model,
        messages,
        max_tokens: BARBIE_MAX_TOKENS,
        temperature: 0.45,
      }),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = await res.json();
    const reply = String(data?.choices?.[0]?.message?.content || '').trim();
    const tokensIn = Number(data?.usage?.prompt_tokens) || 0;
    const tokensOut = Number(data?.usage?.completion_tokens) || 0;
    const cachedTokens = cachedTokensFrom(data);
    trackCost(tokensIn, tokensOut, cachedTokens);
    try {
      recordAiCall({
        provider: 'qwen',
        model,
        area: 'Barbie Doll Chat',
        tokensIn,
        tokensOut,
        cachedTokens,
      });
    } catch {
      // non-fatal tracking error
    }
    return reply || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function registerBarbieDollRoutes(app) {
  app.options('/api/barbie/chat', (req, res) => {
    applyCors(req, res);
    res.sendStatus(204);
  });

  app.options('/api/barbie/health', (req, res) => {
    applyCors(req, res);
    res.sendStatus(204);
  });

  app.options('/api/barbie/signup', (req, res) => {
    applyCors(req, res);
    res.sendStatus(204);
  });

  app.post('/api/barbie/signup', (req, res) => {
    applyCors(req, res);
    const whatsapp = normalisePhone(req.body?.whatsapp);
    const digits = whatsapp.replace(/\D/g, '');
    if (digits.length < 7 || digits.length > 16) {
      return res.status(400).json({ ok: false, error: 'Please enter a valid WhatsApp number.' });
    }
    const email = String(req.body?.email || '').trim().toLowerCase().slice(0, 120);
    const name = String(req.body?.name || '').trim().slice(0, 80);
    const allowWhatsappPromo = req.body?.allowWhatsappPromo === true;
    const allowEmailPromo = req.body?.allowEmailPromo === true;
    const rawLang = String(req.body?.language || 'en').toLowerCase();
    const language = rawLang === 'ur' || rawLang === 'urdu' ? 'ur' : rawLang === 'roman_ur' || rawLang === 'roman' ? 'roman_ur' : 'en';

    const leads = loadLeads();
    const now = new Date().toISOString();
    const existing = leads.find((l) => l.whatsapp.replace(/\D/g, '') === digits);
    let record;
    if (existing) {
      existing.email = email || existing.email || '';
      existing.name = name || existing.name || '';
      existing.allowWhatsappPromo = allowWhatsappPromo;
      existing.allowEmailPromo = allowEmailPromo;
      existing.language = language;
      existing.updatedAt = now;
      record = existing;
    } else {
      record = {
        id: `bd_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        whatsapp,
        email,
        name,
        allowWhatsappPromo,
        allowEmailPromo,
        language,
        source: 'barbie-doll-widget',
        createdAt: now,
        updatedAt: now,
      };
      leads.push(record);
    }
    saveLeads(leads);
    res.json({
      ok: true,
      customer: {
        id: record.id,
        whatsapp: record.whatsapp,
        email: record.email,
        name: record.name,
        allowWhatsappPromo: record.allowWhatsappPromo,
        allowEmailPromo: record.allowEmailPromo,
      },
    });
  });

  app.get('/api/barbie/leads', (req, res) => {
    applyCors(req, res);
    const token = process.env.BARBIE_ADMIN_TOKEN || process.env.ADMIN_TOKEN || '';
    if (token && req.headers['x-admin-token'] !== token && req.query?.token !== token) {
      return res.status(401).json({ ok: false, error: 'Unauthorized' });
    }
    const leads = loadLeads();
    res.json({ ok: true, count: leads.length, leads });
  });

  app.options('/api/barbie/voice', (req, res) => {
    applyCors(req, res);
    res.sendStatus(204);
  });

  app.post('/api/barbie/voice', async (req, res) => {
    applyCors(req, res);
    if (!BARBIE_ENABLED) {
      return res.json({
        transcript: '',
        reply: fallbackReply('en', []),
        products: [],
        language: 'en',
        fallback: true,
        voice: true,
      });
    }

    const rawLang = String(req.body?.language || 'en').toLowerCase();
    const language = rawLang === 'ur' || rawLang === 'urdu' ? 'ur' : rawLang === 'roman_ur' || rawLang === 'roman' ? 'roman_ur' : 'en';
    const audioBase64 = String(req.body?.audioBase64 || '').replace(/^data:[^;]+;base64,/, '');
    const mimeType = String(req.body?.mimeType || 'audio/webm').split(';')[0].trim() || 'audio/webm';
    const history = Array.isArray(req.body?.history) ? req.body.history : [];

    if (!audioBase64) {
      return res.status(400).json({ error: 'audioBase64 is required' });
    }
    const buf = Buffer.from(audioBase64, 'base64');
    if (!buf.length || buf.length > 10 * 1024 * 1024) {
      return res.status(400).json({ error: 'audio must be between 1 byte and 10MB' });
    }

    let transcript = '';
    try {
      transcript = String((await transcribeAudioBuffer(buf, mimeType)) || '').trim();
    } catch (e) {
      console.warn('[BARBIE] voice transcription error:', e?.message || e);
    }

    if (!transcript) {
      const msg =
        language === 'ur'
          ? 'محترم، آپ کی آواز واضح نہیں سنی جا سکی۔ براہ کرم دوبارہ بولیں یا لکھ کر پوچھیں۔'
          : language === 'roman_ur'
            ? 'Mohtaram, aap ki awaaz saaf nahi sunayi di. Meherbani farma kar dobara bolein ya type kar ke poochein.'
            : 'Respected dear, I could not hear your voice clearly. Please try speaking again or type your question.';
      return res.status(422).json({ ok: false, transcript: '', reply: msg, products: [], language, fallback: true, voice: true });
    }

    const catalog = await fetchCatalog().catch(() => []);
    const matchedProducts = matchProducts(catalog, transcript, 4);
    const messages = buildMessages({ language, matchedProducts, history, message: transcript });
    const aiReply = await callQwen(messages);

    res.json({
      ok: true,
      transcript,
      reply: aiReply || fallbackReply(language, matchedProducts),
      products: matchedProducts.map((p) => ({
        id: p.id,
        title: p.title,
        price: p.price,
        compareAtPrice: p.compareAtPrice,
        image: p.image,
        url: p.url,
        available: p.available,
      })),
      language,
      fallback: !aiReply,
      voice: true,
    });
  });

  app.get('/api/barbie/health', async (req, res) => {
    applyCors(req, res);
    const catalog = await fetchCatalog().catch(() => []);
    res.json({
      ok: true,
      enabled: BARBIE_ENABLED,
      store: STORE_BASE,
      productsCached: catalog.length,
      qwenKeyConfigured: !!(process.env.QWEN_API_KEY || process.env.DASHSCOPE_API_KEY),
    });
  });

  app.post('/api/barbie/chat', async (req, res) => {
    applyCors(req, res);
    if (!BARBIE_ENABLED) {
      return res.json({
        reply: fallbackReply('en', []),
        products: [],
        language: 'en',
        fallback: true,
      });
    }

    const rawLang = String(req.body?.language || 'en').toLowerCase();
    const language = rawLang === 'ur' || rawLang === 'urdu' ? 'ur' : rawLang === 'roman_ur' || rawLang === 'roman' ? 'roman_ur' : 'en';
    const message = String(req.body?.message || '').trim();
    const history = Array.isArray(req.body?.history) ? req.body.history : [];

    if (!message) {
      return res.status(400).json({ error: 'message is required' });
    }

    const catalog = await fetchCatalog().catch(() => []);
    const matchedProducts = matchProducts(catalog, message, 4);
    const messages = buildMessages({ language, matchedProducts, history, message });
    const aiReply = await callQwen(messages);

    res.json({
      reply: aiReply || fallbackReply(language, matchedProducts),
      products: matchedProducts.map((p) => ({
        id: p.id,
        title: p.title,
        price: p.price,
        compareAtPrice: p.compareAtPrice,
        image: p.image,
        url: p.url,
        available: p.available,
      })),
      language,
      fallback: !aiReply,
    });
  });
}

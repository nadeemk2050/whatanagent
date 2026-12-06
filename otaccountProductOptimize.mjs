// ============================================================================
// 🪄 OTACCOUNT — product field optimisation
// ============================================================================
// When a catalogue item is added, the operator only types a name. Before it is
// saved, every shopper-facing field is filled in: a clean title, a description,
// search tags, a SKU, a product type, a handle and SEO text. The optimised fields
// are written to the OTACCOUNT document and sent to the live website, so nobody
// has to fill the same product twice.
//
// Model routing follows the repo rules: this is text work, so it uses QWEN_TEXT_MODEL
// only. Gemini is deliberately not in this chain (media only). Every call goes through
// promptCache ordering (stable system first, the product name last) and is recorded
// with recordAiCall() including the real token counts and cache hits.
//
// The optimiser never throws: with no key, a timeout or a malformed reply it returns
// a deterministic, still-useful set of fields so "add product" can never be blocked
// by the AI being unavailable.
// ============================================================================

import { DASHSCOPE_COMPAT_BASE, QWEN_TEXT_MODEL } from './aiProviders.mjs';
import { normaliseProductName } from './otaccount-ui/src/utils/productName.js';
import {
  orderParts, cacheStats, cachedTokensFrom, stableFingerprint, logCacheShape,
} from './promptCache.mjs';
import { recordAiCall } from './aiTracker.mjs';

const MAX_TOKENS = 700;          // output costs 3-5x input; a listing needs far less
const AI_TIMEOUT_MS = 45000;

const SYSTEM_PROMPT = [
  'You write product listings for a professional online store.',
  'Given a product name, return ONE JSON object and nothing else - no markdown, no code fences, no commentary.',
  'Keys and rules:',
  '"name": a clean, shopper-friendly product title in Title Case (capitalise every word except and/of/for/with/the/in/on/to/a/an/at/by/from), max 70 characters. Keep brand names and model numbers exactly as written, fix spelling and spacing, and never invent a brand.',
  '"description": 2 to 4 short factual sentences (40-90 words) saying what the product is and who it is for. No prices, no stock numbers, no invented certifications or warranties.',
  '"tags": an array of 5 to 10 short lowercase search tags.',
  '"sku": an uppercase alphanumeric SKU derived from the name (A-Z, 0-9 and dashes only, max 20 characters). If a supplied SKU is given, keep it unchanged.',
  '"productType": a short category of 2 to 4 words, for example "Kitchen Appliances".',
  '"vendor": the brand or vendor readable from the title, or "" when it is unknown.',
  '"seoTitle": max 60 characters and containing the product name.',
  '"seoDescription": max 155 characters, a compelling meta description.',
].join('\n');

let shapeLogged = false;

function logPromptShapeOnce() {
  if (shapeLogged) return;
  shapeLogged = true;
  const stats = cacheStats({ stable: [SYSTEM_PROMPT], volatile: [] });
  logCacheShape('otaccount-product-optimize', stats, stableFingerprint(SYSTEM_PROMPT));
}

const asString = (value) => (typeof value === 'string' ? value.trim() : '');
const clamp = (value, max) => asString(value).slice(0, max);

/** Collapse whitespace, capitalise an all-lowercase name, keeping brand casing. */
export function cleanTitle(value) {
  const text = asString(value).replace(/\s+/g, ' ');
  if (!text) return '';
  const normalised = normaliseProductName(text);
  return normalised === text ? text[0].toUpperCase() + text.slice(1) : normalised;
}

export function slugifyProduct(value) {
  const slug = asString(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return slug || 'product';
}

function skuFromName(name) {
  const words = asString(name).toUpperCase().match(/[A-Z0-9]+/g) || [];
  const base = words.join('-').slice(0, 20).replace(/-+$/g, '');
  return base || 'SKU-' + Date.now().toString(36).toUpperCase().slice(-6);
}

function escapeHtml(value) {
  return asString(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Tags from the words of a name, used when the model is unavailable. */
function tagsFromName(name) {
  const words = asString(name).toLowerCase().match(/[a-z0-9]{3,}/g) || [];
  return [...new Set(words)].slice(0, 8);
}

/**
 * Deterministic fields. Always returns a complete record, so the caller can save
 * and publish a product even when the AI call fails.
 */
export function localProductFields({ name = '', sku = '', barcode = '' } = {}) {
  const title = cleanTitle(name) || asString(name) || 'New Product';
  const description = `${title} is available now at our store. A quality product chosen for everyday use.`;
  return {
    name: title,
    description,
    descriptionHtml: `<p>${escapeHtml(description)}</p>`,
    tags: tagsFromName(title),
    sku: asString(sku) || skuFromName(title),
    barcode: asString(barcode),
    productType: '',
    vendor: '',
    seoTitle: `${title} | Buy Online`.slice(0, 60),
    seoDescription: `Shop ${title} online. Quality products with fast delivery.`.slice(0, 155),
    handle: slugifyProduct(title),
  };
}

function parseJsonObject(text) {
  const raw = asString(text);
  if (!raw) return null;
  const cleaned = raw.replace(/^```(?:json)?/i, '').replace(/```$/i, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** One Qwen call. Returns an object or null; never throws. */
async function requestQwenJson(system, user) {
  const key = process.env.QWEN_API_KEY || process.env.DASHSCOPE_API_KEY || '';
  if (!key) return null;
  const base = String(process.env.QWEN_BASE_URL || DASHSCOPE_COMPAT_BASE).replace(/\/+$/, '');
  const started = Date.now();
  try {
    const response = await fetch(base + '/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify({
        model: QWEN_TEXT_MODEL,
        temperature: 0.3,
        max_tokens: MAX_TOKENS,
        enable_thinking: false,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      }),
      signal: AbortSignal.timeout(AI_TIMEOUT_MS),
    });
    const json = await response.json().catch(() => ({}));
    const text = json?.choices?.[0]?.message?.content || '';
    recordAiCall({
      provider: 'qwen',
      model: QWEN_TEXT_MODEL,
      area: 'OTACCOUNT: product optimize',
      prompt: user,
      response: text,
      tokensIn: json?.usage?.prompt_tokens || 0,
      tokensOut: json?.usage?.completion_tokens || 0,
      cachedTokens: cachedTokensFrom(json),
      status: response.ok ? 'success' : 'failed',
      error: response.ok ? '' : (json?.error?.message || ('HTTP ' + response.status)),
      durationMs: Date.now() - started,
    });
    if (!response.ok) return null;
    return parseJsonObject(text);
  } catch (error) {
    recordAiCall({
      provider: 'qwen',
      model: QWEN_TEXT_MODEL,
      area: 'OTACCOUNT: product optimize',
      prompt: user,
      response: '',
      status: 'failed',
      error: error?.message || 'request failed',
      durationMs: Date.now() - started,
    });
    return null;
  }
}

/** Keep only well-formed model fields; anything missing keeps the fallback value. */
function mergeModelFields(fallback, model) {
  if (!model) return fallback;
  const out = { ...fallback };
  const title = clamp(model.name, 70);
  if (title) out.name = title;
  const description = clamp(model.description, 600);
  if (description) out.description = description;
  const tags = Array.isArray(model.tags)
    ? model.tags.map((tag) => asString(tag).toLowerCase()).filter(Boolean).slice(0, 10)
    : [];
  if (tags.length) out.tags = tags;
  const sku = clamp(model.sku, 20).replace(/[^A-Z0-9-]/gi, '').toUpperCase();
  if (sku && !fallback._suppliedSku) out.sku = sku;
  const productType = clamp(model.productType, 60);
  if (productType) out.productType = productType;
  const vendor = clamp(model.vendor, 60);
  if (vendor) out.vendor = vendor;
  const seoTitle = clamp(model.seoTitle, 60);
  if (seoTitle) out.seoTitle = seoTitle;
  const seoDescription = clamp(model.seoDescription, 155);
  if (seoDescription) out.seoDescription = seoDescription;
  return out;
}

/**
 * Build the optimised record for a product.
 * `{ name, sku, barcode }` in, complete fields out. Never throws.
 */
export async function optimizeProductFields({ name = '', sku = '', barcode = '' } = {}) {
  const givenName = asString(name) || 'New Product';
  const suppliedSku = asString(sku);
  const fallback = { ...localProductFields({ name: givenName, sku: suppliedSku, barcode }), _suppliedSku: !!suppliedSku };

  let model = null;
  try {
    logPromptShapeOnce();
    const system = orderParts({ stable: [SYSTEM_PROMPT] });
    const user = orderParts({
      volatile: [
        'Product name: ' + JSON.stringify(givenName),
        suppliedSku ? 'Supplied SKU: ' + JSON.stringify(suppliedSku) : '',
        barcode ? 'Supplied barcode: ' + JSON.stringify(asString(barcode)) : '',
      ],
    });
    model = await requestQwenJson(system, user);
  } catch {
    model = null;
  }

  const merged = mergeModelFields(fallback, model);
  delete merged._suppliedSku;

  // Derived fields are always computed here, so they stay consistent and safe.
  merged.name = cleanTitle(merged.name) || givenName;
  merged.handle = slugifyProduct(merged.handle || merged.name);
  merged.description = asString(merged.description) || fallback.description;
  merged.descriptionHtml = `<p>${escapeHtml(merged.description)}</p>`;
  merged.tags = Array.isArray(merged.tags) && merged.tags.length ? merged.tags.slice(0, 10) : tagsFromName(merged.name);
  merged.sku = suppliedSku || asString(merged.sku) || skuFromName(merged.name);
  merged.barcode = asString(barcode);
  merged.seoTitle = (asString(merged.seoTitle) || `${merged.name} | Buy Online`).slice(0, 60);
  merged.seoDescription = (asString(merged.seoDescription) || fallback.seoDescription).slice(0, 155);
  merged.optimizedBy = model ? 'qwen' : 'local';
  return merged;
}

// ============================================================================
// Obscura Source Search — Direct PK Cosmetics Stores + Optional Google API
// ============================================================================
// Searches trusted cosmetics stores directly (zero AI credits, no CAPTCHAs):
//   - allurebeauty.pk       (Shopify suggest.json)
//   - highfy.pk             (Shopify suggest.json)
//   - makeupcityshop.com    (Shopify suggest.json)
//   - colorshow.pk          (Shopify suggest.json)
//   - cozmetica.pk          (Shopify suggest.json)
//   - vegas.pk              (HTML search / fallback)
//
// Also supports official Google search APIs when configured in env:
//   - SERPER_API_KEY (https://google.serper.dev/images)
//   - GOOGLE_CSE_KEY + GOOGLE_CSE_CX (Google Custom Search JSON API)
//
// Note: never scrapes or bypasses Google anti-bot/CAPTCHA pages.
// ============================================================================
import * as cheerio from 'cheerio';
import { extractSizeTokens, normalizeShade } from './imagePipeline.mjs';

export const DEFAULT_SEARCH_SITES = [
  { name: 'Allure Beauty', url: 'https://www.allurebeauty.pk', type: 'shopify_suggest', enabled: true },
  { name: 'Highfy', url: 'https://highfy.pk', type: 'shopify_suggest', enabled: true },
  { name: 'Makeup City Pakistan', url: 'https://www.makeupcityshop.com', type: 'shopify_suggest', enabled: true },
  { name: 'Colorshow', url: 'https://www.colorshow.pk', type: 'shopify_suggest', enabled: true },
  { name: 'Cozmetica', url: 'https://cozmetica.pk', type: 'shopify_suggest', enabled: true },
  { name: 'Vegas.pk', url: 'https://www.vegas.pk', type: 'html_search', enabled: true },
];

const OWN_STORE_HOSTS = new Set(['brandloversofficialpk.com', 'www.brandloversofficialpk.com']);

const STOP = new Set([
  'for', 'and', 'with', 'the', 'of', 'to', 'in', 'a', 'an', 'by', 'from',
  'normal', 'dry', 'oily', 'combination', 'sensitive', 'skin', 'all', 'types',
  'new', 'pack', 'piece', 'damage', 'leaked', 'original', 'france', 'usa', 'uk',
  'shade', 'ml', 'g', 'gm', 'oz', 'fl', 'gram', 'grams', 'ltr', 'kg',
]);

function normText(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/\bcera\s+ve\b/g, 'cerave')
    .replace(/\bmaybe\s+line\b/g, 'maybelline')
    .replace(/\be\s*\.\s*l\s*\.\s*f\.?\b/g, 'elf')
    .replace(/\bmoisturis(ing|er|e)\b/g, 'moisturiz$1')
    .replace(/\bcolour\b/g, 'color')
    .replace(/\blotion\b/g, 'lotion')
    .replace(/[^a-z0-9.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function coreTokens(s) {
  return normText(s)
    .split(' ')
    .filter((t) => t.length >= 2 && !STOP.has(t) && !/^\d+(?:\.\d+)?(?:ml|g|gm|oz|kg|l)?$/.test(t));
}

export function isOwnStoreUrl(url) {
  if (!url) return false;
  try {
    return OWN_STORE_HOSTS.has(new URL(url).hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function buildSearchQueries({ brand = '', name = '', size = '', shade = '' }) {
  const cleanedName = normText(name)
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\b(leaked|damage|piece|for normal to dry skin|normal to dry skin)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const sizes = extractSizeTokens(size || name);
  const b = normText(brand).split(' ')[0] || '';
  const tokens = coreTokens(cleanedName).filter((t) => t !== b);

  const q1 = [b, ...tokens.slice(0, 6), sizes[0] || ''].filter(Boolean).join(' ').trim();
  const q2 = [b, ...tokens.slice(0, 4)].filter(Boolean).join(' ').trim();
  const out = [];
  if (q1) out.push(q1);
  if (q2 && q2 !== q1) out.push(q2);
  if (shade) {
    const q3 = [b, ...tokens.slice(0, 3), normText(shade)].filter(Boolean).join(' ').trim();
    if (q3 && !out.includes(q3)) out.push(q3);
  }
  return out;
}

export function buildGoogleSearchLink({ brand = '', name = '', size = '', shade = '' }) {
  const q = [brand, name, size, shade].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  return `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(q)}`;
}

/**
 * Score how closely a store search result matches the requested product.
 * Strongly guards against wrong brand, wrong size (e.g. 236ml vs 355ml),
 * and wrong shade (e.g. Fair vs Deep).
 */
export function scoreCandidateMatch(want, candidateTitle, candidateVendor = '') {
  const wantBrandNorm = normText(want.brand || '').split(' ')[0] || '';
  const candText = normText(`${candidateVendor} ${candidateTitle}`);
  const candTokens = new Set(coreTokens(candText));
  const wantTokens = coreTokens(want.name).filter((t) => t !== wantBrandNorm);

  let score = 0;

  // Brand check
  if (wantBrandNorm && wantBrandNorm.length >= 2) {
    if (candText.includes(wantBrandNorm)) score += 25;
    else return { score: -100, reason: 'brand_mismatch' };
  }

  // Core product token overlap
  let hits = 0;
  for (const t of wantTokens) {
    if (candTokens.has(t)) hits++;
    else if (t.length >= 5 && [...candTokens].some((ct) => ct.startsWith(t.slice(0, 5)))) hits += 0.7;
  }
  const ratio = wantTokens.length ? hits / wantTokens.length : 0;
  score += Math.round(ratio * 45);
  if (wantTokens.length >= 2 && hits < 1.5) {
    return { score: score - 60, reason: 'low_name_overlap' };
  }

  // Key variant/formula guard — prevent close-cousin mismatches like
  // "Daily" vs "Intensive" or "Foaming Oil" vs "Hydrating Facial".
  const VARIANT_KEYS = ['intensive', 'daily', 'foaming', 'oil', 'cream-to-foam', 'smoothing', 'acne', 'baby', 'healing', 'renewal', 'micellar', 'retinol', 'tinted', 'matte', 'dewy', 'waterproof'];
  const rawWant = normText(want.name);
  for (const vk of VARIANT_KEYS) {
    const wantHas = rawWant.includes(vk);
    const candHas = candText.includes(vk);
    if (wantHas && !candHas) return { score: score - 55, reason: `missing_variant:${vk}` };
    if (!wantHas && candHas && ['foaming', 'oil', 'intensive', 'baby', 'tinted', 'acne', 'retinol'].includes(vk)) {
      return { score: score - 55, reason: `extra_variant:${vk}` };
    }
  }

  // Size guard (critical for cosmetics!)
  const wantSizes = extractSizeTokens(want.size || want.name);
  const candSizes = extractSizeTokens(candidateTitle);
  if (wantSizes.length) {
    if (candSizes.length) {
      const hasMatch = wantSizes.some((s) => candSizes.includes(s));
      if (hasMatch) score += 35;
      else return { score: score - 80, reason: `size_mismatch:${candSizes.join('/')}_vs_${wantSizes.join('/')}` };
    } else {
      // No size in candidate title — slight penalty, still usable if nothing exact matches
      score -= 10;
    }
  }

  // Shade guard (critical for makeup!)
  const wantShade = normalizeShade(want.shade, want.name);
  if (wantShade) {
    const shadeWords = wantShade.split(' ').filter((w) => w.length >= 3);
    if (shadeWords.length && shadeWords.every((w) => candText.includes(w))) {
      score += 25;
    } else {
      const knownShades = ['fair', 'deep', 'medium', 'light', 'dark', 'tan', 'rich', 'ivory', 'beige', 'sand', 'coral', 'nude', 'pink', 'red', 'mauve'];
      const candHasOtherShade = knownShades.some((sh) => candText.includes(sh) && !shadeWords.includes(sh));
      if (candHasOtherShade) return { score: score - 60, reason: 'shade_mismatch' };
      score -= 12;
    }
  }

  return { score, reason: 'ok' };
}

function upgradeShopifyImageUrl(url) {
  if (!url) return '';
  let u = String(url).trim();
  if (u.startsWith('//')) u = 'https:' + u;
  // Strip Shopify size suffixes like _300x300, _medium, _grande, _compact before extension
  u = u.replace(/_(?:pico|icon|thumb|small|compact|medium|large|grande|\d+x\d*)(?=\.(?:jpe?g|png|webp))/i, '');
  // Remove width query param so CDN returns original full size
  try {
    const parsed = new URL(u);
    if (parsed.hostname.includes('shopify.com') || parsed.pathname.includes('/cdn/shop/')) {
      parsed.searchParams.delete('width');
      parsed.searchParams.delete('height');
      return parsed.href;
    }
  } catch { /* ignore */ }
  return u;
}

async function searchShopifySuggest(site, query, timeoutMs = 10000) {
  const base = site.url.replace(/\/+$/, '');
  const apiUrl = `${base}/search/suggest.json?q=${encodeURIComponent(query)}&resources[type]=product&resources[limit]=6`;
  const res = await fetch(apiUrl, {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; WhatAnAgent-Obscura/1.0)', 'Accept': 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) return [];
  const data = await res.json().catch(() => null);
  const products = data && data.resources && data.resources.results && data.resources.results.products;
  if (!Array.isArray(products)) return [];
  return products.map((p) => {
    const pageUrl = p.url ? (p.url.startsWith('http') ? p.url : `${base}${p.url}`).split('?')[0] : base;
    const imgRaw = (p.featured_image && p.featured_image.url) || p.image || '';
    return {
      siteName: site.name,
      siteUrl: base,
      title: String(p.title || '').trim(),
      vendor: String(p.vendor || '').trim(),
      pageUrl,
      imageUrl: upgradeShopifyImageUrl(imgRaw),
      source: 'shopify_suggest',
    };
  }).filter((r) => r.title && r.imageUrl);
}

async function searchVegasOrHtml(site, query, timeoutMs = 12000) {
  const base = site.url.replace(/\/+$/, '');
  const searchUrls = [
    `${base}/search?q=${encodeURIComponent(query)}`,
    `${base}/catalogsearch/result/?q=${encodeURIComponent(query)}`,
  ];
  for (const sUrl of searchUrls) {
    try {
      const res = await fetch(sUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          'Accept': 'text/html,application/xhtml+xml,*/*;q=0.8',
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) continue;
      const html = await res.text();
      const $ = cheerio.load(html);
      const out = [];
      $('a[href] img').each((_, el) => {
        if (out.length >= 6) return;
        const $img = $(el);
        const $a = $img.closest('a');
        const alt = String($img.attr('alt') || $a.attr('title') || $a.text() || '').trim();
        const rawSrc = $img.attr('data-src') || $img.attr('src') || '';
        const href = $a.attr('href') || '';
        if (!alt || !rawSrc || /logo|icon|banner|placeholder/i.test(rawSrc)) return;
        let imageUrl = '';
        let pageUrl = '';
        try {
          imageUrl = rawSrc.startsWith('//') ? `https:${rawSrc}` : new URL(rawSrc, base).href;
          pageUrl = href ? new URL(href, base).href : sUrl;
        } catch { return; }
        out.push({ siteName: site.name, siteUrl: base, title: alt, vendor: '', pageUrl, imageUrl, source: 'html_search' });
      });
      if (out.length) return out;
    } catch { /* try next URL */ }
  }
  return [];
}

/**
 * Optional official Google Search APIs (never scrapes/bypasses Google CAPTCHA).
 * Uses SERPER_API_KEY (images) or GOOGLE_CSE_KEY + GOOGLE_CSE_CX when set in env.
 */
async function searchGoogleApi(query, timeoutMs = 12000) {
  const serperKey = String(process.env.SERPER_API_KEY || '').trim();
  if (serperKey) {
    try {
      const res = await fetch('https://google.serper.dev/images', {
        method: 'POST',
        headers: { 'X-API-KEY': serperKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ q: query, num: 6 }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) return [];
      const data = await res.json().catch(() => null);
      return ((data && data.images) || []).map((img) => ({
        siteName: 'Google Images (Serper)',
        siteUrl: img.link || '',
        title: String(img.title || '').trim(),
        vendor: '',
        pageUrl: String(img.link || '').trim(),
        imageUrl: String(img.imageUrl || '').trim(),
        source: 'google_serper',
      })).filter((r) => r.imageUrl && !isOwnStoreUrl(r.pageUrl));
    } catch { return []; }
  }

  const cseKey = String(process.env.GOOGLE_CSE_KEY || '').trim();
  const cseCx = String(process.env.GOOGLE_CSE_CX || '').trim();
  if (cseKey && cseCx) {
    try {
      const apiUrl = `https://www.googleapis.com/customsearch/v1?key=${encodeURIComponent(cseKey)}&cx=${encodeURIComponent(cseCx)}&searchType=image&num=6&q=${encodeURIComponent(query)}`;
      const res = await fetch(apiUrl, { signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) return [];
      const data = await res.json().catch(() => null);
      return ((data && data.items) || []).map((it) => ({
        siteName: 'Google Custom Search',
        siteUrl: (it.image && it.image.contextLink) || '',
        title: String(it.title || '').trim(),
        vendor: '',
        pageUrl: String((it.image && it.image.contextLink) || '').trim(),
        imageUrl: String(it.link || '').trim(),
        source: 'google_cse',
      })).filter((r) => r.imageUrl && !isOwnStoreUrl(r.pageUrl));
    } catch { return []; }
  }

  return [];
}

/**
 * Search all enabled PK cosmetics websites (+ official Google API if configured),
 * score every hit strictly for brand + name + size + shade, and return best matches.
 */
export async function searchTrustedSources(item, sites = DEFAULT_SEARCH_SITES, timeoutMs = 12000) {
  const queries = buildSearchQueries(item);
  const enabledSites = (sites && sites.length ? sites : DEFAULT_SEARCH_SITES).filter((s) => s && s.enabled !== false && s.url);
  const allMatches = [];
  const seenUrls = new Set();

  for (const query of queries) {
    const batches = await Promise.all(
      enabledSites.map(async (site) => {
        try {
          if (site.type === 'shopify_suggest') {
            return await searchShopifySuggest(site, query, timeoutMs);
          }
          return await searchVegasOrHtml(site, query, timeoutMs);
        } catch {
          return [];
        }
      })
    );
    const googleHits = await searchGoogleApi(query, timeoutMs);
    const flat = [...batches.flat(), ...googleHits];

    for (const hit of flat) {
      if (!hit.imageUrl || seenUrls.has(hit.imageUrl)) continue;
      if (isOwnStoreUrl(hit.pageUrl) || isOwnStoreUrl(hit.imageUrl)) continue;
      seenUrls.add(hit.imageUrl);
      const scored = scoreCandidateMatch(item, hit.title, hit.vendor);
      if (scored.score >= 55) {
        allMatches.push({ ...hit, matchScore: scored.score, matchReason: scored.reason, queryUsed: query });
      }
    }

    // Stop early if we already found a strong exact match
    if (allMatches.some((m) => m.matchScore >= 90)) break;
  }

  allMatches.sort((a, b) => b.matchScore - a.matchScore);
  return {
    queries,
    googleSearchLink: buildGoogleSearchLink(item),
    matches: allMatches.slice(0, 8),
  };
}

// ============================================================================
// Obscura Image Pipeline — Extraction, Validation, Hashing, WebP & Drive
// ============================================================================
// Pure fixed-rule processing (zero AI credits). Uses sharp + cheerio + crypto.
// Reuses gdriveService/drive.mjs for Google Drive uploads when configured.
// ============================================================================
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as cheerio from 'cheerio';
import sharp from 'sharp';

const MIN_BYTES = 12 * 1024;          // 12 KB minimum real product image
const MAX_BYTES = 15 * 1024 * 1024;   // 15 MB download safety cap
const HARD_MIN_DIM = 200;             // reject tiny icons/avatars outright
const PREFERRED_MIN_DIM = 800;        // warn when longest side < 800px
const THUMB_MAX_W = 400;
const WEB_MAX_W = 1200;

const BAD_URL_RE = /(?:^|[\/_.-])(logo|favicon|sprite|placeholder|no[-_]?image|default[-_]?img|avatar|icon|banner|badge|payment|visa|mastercard|social|loading|spinner|pixel|blank)(?:[\/_.-]|$|\?)/i;
const ALLOWED_MIME = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/avif']);

export function slugify(input, maxLen = 48) {
  return String(input || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, maxLen) || 'item';
}

/**
 * Extract normalized size (e.g. "355ml", "539g", "1.5g/0.8g") and shade cues
 * from a product title or explicit fields so dedupe never collapses different
 * sizes or shades of the same product.
 */
export function extractSizeTokens(text) {
  const s = String(text || '').toLowerCase();
  const out = new Set();
  const re = /\b(\d+(?:\.\d+)?)\s*(ml|l|ltr|g|gm|gram|grams|kg|oz|fl\.?\s*oz)\b/gi;
  let m;
  while ((m = re.exec(s)) !== null) {
    let unit = m[2].replace(/\s+/g, '').replace(/\./g, '');
    if (unit === 'gm' || unit === 'gram' || unit === 'grams') unit = 'g';
    if (unit === 'ltr') unit = 'l';
    if (unit === 'floz') unit = 'oz';
    out.add(`${Number(m[1])}${unit}`);
  }
  return [...out].sort();
}

export function normalizeShade(shade, title) {
  if (shade && String(shade).trim()) {
    return slugify(shade, 40).replace(/_/g, ' ');
  }
  const t = String(title || '');
  const m = t.match(/\bshade\s+([^,(]+?)(?:\s+\d+(?:\.\d+)?\s*(?:ml|g|gm|oz)\b|$)/i);
  if (m && m[1]) return slugify(m[1], 40).replace(/_/g, ' ');
  return '';
}

export function normalizeProductKey({ brand = '', name = '', size = '', shade = '' }) {
  const sizeNorm = size
    ? extractSizeTokens(size).join('-') || slugify(size, 24)
    : extractSizeTokens(name).join('-');
  const shadeNorm = normalizeShade(shade, name);
  const parts = [
    slugify(brand, 24),
    slugify(name, 48),
    slugify(sizeNorm, 24),
    slugify(shadeNorm, 28),
  ].filter(Boolean);
  return parts.join('|');
}

export function buildAssetFilename({ brand = '', product = '', size = '', shade = '', hash8 = '00000000', ext = 'webp' }) {
  const parts = [
    slugify(brand, 20),
    slugify(product, 36),
    slugify(size || extractSizeTokens(product).join('_'), 16),
    slugify(shade || normalizeShade('', product), 20),
    String(hash8).slice(0, 8),
  ].filter((p) => p && p !== 'item');
  const base = parts.join('_') || `product_${String(hash8).slice(0, 8)}`;
  const cleanExt = String(ext || 'webp').toLowerCase().replace(/[^a-z0-9]/g, '') || 'webp';
  return `${base}.${cleanExt}`;
}

export function sha256Hex(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

/**
 * 64-bit difference hash (dHash) computed from a 9x8 grayscale thumbnail.
 * Fast, dependency-free (uses sharp), catches resized/recompressed duplicates.
 */
export async function computeDHash(buffer) {
  const raw = await sharp(buffer)
    .rotate()
    .grayscale()
    .resize(9, 8, { fit: 'fill' })
    .raw()
    .toBuffer();
  let bits = '';
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const left = raw[y * 9 + x];
      const right = raw[y * 9 + x + 1];
      bits += left > right ? '1' : '0';
    }
  }
  let hex = '';
  for (let i = 0; i < 64; i += 4) {
    hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
  }
  return hex;
}

export function hammingDistance(hexA, hexB) {
  if (!hexA || !hexB || hexA.length !== hexB.length) return 999;
  let dist = 0;
  for (let i = 0; i < hexA.length; i++) {
    let x = parseInt(hexA[i], 16) ^ parseInt(hexB[i], 16);
    while (x) {
      dist += x & 1;
      x >>= 1;
    }
  }
  return dist;
}

function absUrl(candidate, baseUrl) {
  if (!candidate) return '';
  const raw = String(candidate).trim();
  if (!raw || raw.startsWith('data:') || raw.startsWith('blob:')) return '';
  try {
    const resolved = raw.startsWith('//') ? `https:${raw}` : new URL(raw, baseUrl).href;
    if (!/^https?:\/\//i.test(resolved)) return '';
    return resolved;
  } catch {
    return '';
  }
}

function parseSrcsetLargest(srcset, baseUrl) {
  if (!srcset) return null;
  let best = null;
  for (const part of String(srcset).split(',')) {
    const tokens = part.trim().split(/\s+/);
    if (!tokens[0]) continue;
    const url = absUrl(tokens[0], baseUrl);
    if (!url || BAD_URL_RE.test(url)) continue;
    let score = 0;
    const desc = tokens[1] || '';
    if (/^(\d+)w$/i.test(desc)) score = Number(RegExp.$1);
    else if (/^(\d+(?:\.\d+)?)x$/i.test(desc)) score = Math.round(Number(RegExp.$1) * 800);
    if (!best || score > best.score) best = { url, score };
  }
  return best;
}

/**
 * Extract product image URLs in priority order:
 *   1. JSON-LD Product.image
 *   2. og:image / twitter:image
 *   3. Largest gallery srcset / data-src / img
 */
export function extractImageCandidatesFromHtml(html, pageUrl) {
  const $ = cheerio.load(html || '');
  const seen = new Set();
  const candidates = [];

  const push = (rawUrl, source, score = 0) => {
    const url = absUrl(rawUrl, pageUrl);
    if (!url || seen.has(url)) return;
    if (BAD_URL_RE.test(url)) return;
    if (/\.(svg|ico|gif)(\?|$)/i.test(url)) return;
    seen.add(url);
    candidates.push({ url, source, score });
  };

  // 1. JSON-LD Product.image
  const visitJsonLd = (node) => {
    if (!node) return;
    if (Array.isArray(node)) {
      node.forEach(visitJsonLd);
      return;
    }
    if (typeof node !== 'object') return;
    const types = Array.isArray(node['@type']) ? node['@type'] : [node['@type']];
    const isProduct = types.some((t) => typeof t === 'string' && /product/i.test(t));
    if (isProduct && node.image) {
      const imgs = Array.isArray(node.image) ? node.image : [node.image];
      for (const img of imgs) {
        if (typeof img === 'string') push(img, 'json_ld', 1000);
        else if (img && typeof img === 'object') push(img.url || img.contentUrl, 'json_ld', 1000);
      }
    }
    if (node['@graph']) visitJsonLd(node['@graph']);
  };
  $('script[type="application/ld+json"]').each((_, el) => {
    const txt = $(el).html();
    if (!txt) return;
    try { visitJsonLd(JSON.parse(txt)); } catch { /* ignore malformed JSON-LD */ }
  });

  // 2. og:image & twitter:image
  $('meta[property="og:image"], meta[property="og:image:secure_url"], meta[name="twitter:image"]').each((_, el) => {
    const content = $(el).attr('content');
    if (content) push(content, 'og_image', 800);
  });

  // 3. Largest gallery srcset / data-src / img
  const galleryItems = [];
  $('img').each((_, el) => {
    const $el = $(el);
    const srcset = $el.attr('srcset') || $el.attr('data-srcset');
    const best = parseSrcsetLargest(srcset, pageUrl);
    if (best) galleryItems.push({ url: best.url, source: 'srcset', score: best.score });
    const src = $el.attr('data-zoom-image') || $el.attr('data-large_image') || $el.attr('data-src') || $el.attr('src');
    if (src) {
      const w = Number($el.attr('width')) || 0;
      const h = Number($el.attr('height')) || 0;
      galleryItems.push({ url: src, source: 'img', score: Math.max(w, h) });
    }
  });
  galleryItems.sort((a, b) => b.score - a.score);
  for (const item of galleryItems.slice(0, 12)) {
    push(item.url, item.source, item.score);
  }

  return candidates.slice(0, 15);
}

export async function downloadImageBuffer(url, timeoutMs = 20000) {
  if (!url || BAD_URL_RE.test(url)) {
    throw new Error('Blocked image URL (logo/placeholder/invalid)');
  }
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; WhatAnAgent-Obscura/1.0; +internal-catalog)',
      'Accept': 'image/avif,image/webp,image/png,image/jpeg,*/*;q=0.8',
    },
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`Image HTTP ${res.status}`);
  const contentType = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (contentType && !contentType.startsWith('image/')) {
    throw new Error(`Not an image content-type: ${contentType}`);
  }
  if (contentType === 'image/svg+xml' || contentType === 'image/gif' || contentType === 'image/x-icon') {
    throw new Error(`Unsupported image type: ${contentType}`);
  }
  const cl = Number(res.headers.get('content-length') || 0);
  if (cl > MAX_BYTES) throw new Error(`Image too large (${cl} bytes)`);
  const arr = await res.arrayBuffer();
  const buffer = Buffer.from(arr);
  if (buffer.length > MAX_BYTES) throw new Error(`Image exceeded ${MAX_BYTES} bytes`);
  return { buffer, contentType, finalUrl: res.url || url };
}

export async function validateAndBuildVariants(buffer, sourceUrl = '', minWidthPx = PREFERRED_MIN_DIM) {
  if (!Buffer.isBuffer(buffer) || buffer.length < MIN_BYTES) {
    throw new Error(`Image file too small (${buffer ? buffer.length : 0} bytes < ${MIN_BYTES})`);
  }
  if (sourceUrl && BAD_URL_RE.test(sourceUrl)) {
    throw new Error('Image URL matches logo/banner/placeholder pattern');
  }
  const meta = await sharp(buffer).metadata();
  const format = String(meta.format || '').toLowerCase();
  if (!['jpeg', 'jpg', 'png', 'webp', 'avif'].includes(format)) {
    throw new Error(`Rejected image format: ${format || 'unknown'}`);
  }
  const width = Number(meta.width) || 0;
  const height = Number(meta.height) || 0;
  const longest = Math.max(width, height);
  if (longest < HARD_MIN_DIM) {
    throw new Error(`Image too small (${width}x${height}px)`);
  }

  const sha256 = sha256Hex(buffer);
  const dhash = await computeDHash(buffer);

  const webBuffer = await sharp(buffer)
    .rotate()
    .resize({ width: WEB_MAX_W, height: WEB_MAX_W, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 84 })
    .toBuffer();

  const thumbBuffer = await sharp(buffer)
    .rotate()
    .resize({ width: THUMB_MAX_W, height: THUMB_MAX_W, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 80 })
    .toBuffer();

  const ext = format === 'jpeg' ? 'jpg' : format;
  const warnings = [];
  if (longest < minWidthPx) {
    warnings.push(`low_res (${width}x${height}px < ${minWidthPx}px preferred)`);
  }

  return {
    width,
    height,
    format,
    ext,
    bytes: buffer.length,
    sha256,
    hash8: sha256.slice(0, 8),
    dhash,
    warnings,
    originalBuffer: buffer,
    webBuffer,
    thumbBuffer,
  };
}

/**
 * Save thumbnail (400px) and web (1200px) locally under data/obscura/media/<slug>/,
 * and upload web master (+ optional original) to Google Drive when an account exists.
 */
export async function saveVariants({
  mediaRoot,
  sourceSlug = 'obscura-fetched',
  brand = '',
  product = '',
  size = '',
  shade = '',
  variants,
  saveOriginalToDrive = true,
}) {
  const folderSlug = slugify(`${brand}_${product}_${size}_${shade}`, 64);
  const localDir = path.join(mediaRoot, folderSlug);
  fs.mkdirSync(localDir, { recursive: true });

  const originalName = buildAssetFilename({ brand, product, size, shade, hash8: variants.hash8, ext: variants.ext });
  const webName = buildAssetFilename({ brand, product, size, shade, hash8: variants.hash8, ext: 'webp' });
  const thumbName = 'thumb.webp';

  const originalPath = path.join(localDir, originalName);
  const webPath = path.join(localDir, 'web.webp');
  const thumbPath = path.join(localDir, thumbName);

  fs.writeFileSync(originalPath, variants.originalBuffer);
  fs.writeFileSync(webPath, variants.webBuffer);
  fs.writeFileSync(thumbPath, variants.thumbBuffer);

  const driveResult = {
    status: 'skipped',
    folder: `whatanagent-catalog/${sourceSlug}`,
    webFileId: '',
    originalFileId: '',
    thumbFileId: '',
    error: '',
  };

  try {
    const dbMod = await import('../gdriveService/db.mjs');
    const driveMod = await import('../gdriveService/drive.mjs');
    const accounts = typeof dbMod.listAccounts === 'function' ? dbMod.listAccounts() : [];
    const wantedId = Number(process.env.CATALOG_GDRIVE_ACCOUNT_ID) || 0;
    const account = wantedId
      ? accounts.find((a) => Number(a.id) === wantedId)
      : accounts.find((a) => a && a.refresh_token);

    if (!account) {
      driveResult.status = 'no_account';
    } else {
      const rootName = String(process.env.CATALOG_GDRIVE_FOLDER || 'whatanagent-catalog').trim() || 'whatanagent-catalog';
      const rootParent = String(account.root_folder_id || '').trim();
      const catalogFolderId = await driveMod.ensureFolder(account, rootName, rootParent);
      const sourceFolderId = await driveMod.ensureFolder(account, sourceSlug, catalogFolderId);

      const webUploaded = await driveMod.uploadLocalFile(account, webPath, webName, 'image/webp', sourceFolderId);
      driveResult.webFileId = webUploaded.id || '';

      if (saveOriginalToDrive) {
        const origFolderId = await driveMod.ensureFolder(account, 'originals', sourceFolderId);
        const origMime = variants.ext === 'jpg' ? 'image/jpeg' : `image/${variants.ext}`;
        const origUploaded = await driveMod.uploadLocalFile(account, originalPath, originalName, origMime, origFolderId);
        driveResult.originalFileId = origUploaded.id || '';
      }

      driveResult.status = 'uploaded';
    }
  } catch (e) {
    driveResult.status = 'error';
    driveResult.error = String((e && e.message) || e).slice(0, 200);
  }

  return {
    folderSlug,
    localThumbUrl: `/api/obscura/media/${folderSlug}/${thumbName}`,
    localWebUrl: `/api/obscura/media/${folderSlug}/web.webp`,
    localOriginalUrl: `/api/obscura/media/${folderSlug}/${originalName}`,
    originalName,
    webName,
    thumbName,
    drive: driveResult,
  };
}

export { ALLOWED_MIME, MIN_BYTES, MAX_BYTES, PREFERRED_MIN_DIM };

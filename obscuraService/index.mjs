// ============================================================================
// Obscura Service — Shared Headless/HTTP Fetch Engine & Cosmetics Image Queue
// ============================================================================
// Phase 1: Cosmetics image fetch into ALL COSMETICS DATABASE + approval queue.
// Designed as a shared engine so Competitor Top 50 Watch (Phase 2) and Vessel
// Tracking (Phase 3) plug into the exact same queue, RAM guard & control page.
//
// Fetch waterfall (zero AI credits for fixed-rule fetching):
//   0. Dedupe against existing cosmetics catalog & previously fetched items
//      (barcode, normalized brand+product+size+shade, SHA-256, perceptual dHash)
//   1. Tier 0 — Open Beauty Facts barcode API (if barcode known) + direct HTTP
//      HTML extraction (JSON-LD Product.image -> og:image -> largest srcset)
//   2. Tier 1 — Obscura CDP endpoint (when OBSCURA_CDP_URL is configured) for
//      JS-rendered pages, with strict timeout & RAM cap
//   3. Tier 2 — Mark as needs_manual with reason (no retry loop)
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { lookupBarcodeImage, findCatalogueMatches } from '../cosmeticsCatalog.mjs';
import {
  extractSizeTokens,
  normalizeShade,
  normalizeProductKey,
  hammingDistance,
  extractImageCandidatesFromHtml,
  downloadImageBuffer,
  validateAndBuildVariants,
  saveVariants,
  slugify,
} from './imagePipeline.mjs';
import {
  DEFAULT_SEARCH_SITES,
  isOwnStoreUrl,
  buildGoogleSearchLink,
  searchTrustedSources,
} from './sourceSearch.mjs';
import {
  searchVessels,
  lookupVessel,
  listWatches,
  addOrStartWatch,
  stopWatch,
  deleteWatch,
  refreshWatch,
} from './vesselTracker.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = process.env.OBSCURA_DATA_DIR || path.join(ROOT_DIR, 'data', 'obscura');
const MEDIA_DIR = path.join(DATA_DIR, 'media');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');
const QUEUE_FILE = path.join(DATA_DIR, 'queue.json');
const HISTORY_FILE = path.join(DATA_DIR, 'history.json');
const MISSING_CSV = path.join(ROOT_DIR, 'docs', 'brandlovers-missing-images.csv');

const DEFAULT_CONFIG = {
  maxConcurrent: 2,
  ramCapMb: 1024,
  timeoutMs: 30000,
  perDomainDelayMs: 1500,
  minWidthPx: 800,
  saveOriginalToDrive: true,
  obscuraCdpUrl: String(process.env.OBSCURA_CDP_URL || '').trim(),
  searchSites: DEFAULT_SEARCH_SITES,
};

const HISTORY_LIMIT = 150;
const DHASH_DUP_THRESHOLD = 6; // <= 6 bits difference out of 64 = near-duplicate

function ensureDirs() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(MEDIA_DIR, { recursive: true });
}

function readJson(file, fallback) {
  try {
    if (!fs.existsSync(file)) return fallback;
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, data) {
  ensureDirs();
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

function loadConfig() {
  const saved = readJson(CONFIG_FILE, {});
  return {
    ...DEFAULT_CONFIG,
    ...saved,
    maxConcurrent: Math.max(1, Math.min(Number(saved.maxConcurrent ?? DEFAULT_CONFIG.maxConcurrent) || 2, 3)),
    ramCapMb: Math.max(256, Math.min(Number(saved.ramCapMb ?? DEFAULT_CONFIG.ramCapMb) || 1024, 4096)),
    timeoutMs: Math.max(5000, Math.min(Number(saved.timeoutMs ?? DEFAULT_CONFIG.timeoutMs) || 30000, 60000)),
    perDomainDelayMs: Math.max(0, Math.min(Number(saved.perDomainDelayMs ?? DEFAULT_CONFIG.perDomainDelayMs) || 1500, 15000)),
    minWidthPx: Math.max(400, Math.min(Number(saved.minWidthPx ?? DEFAULT_CONFIG.minWidthPx) || 800, 2000)),
    saveOriginalToDrive: saved.saveOriginalToDrive !== undefined ? Boolean(saved.saveOriginalToDrive) : true,
    obscuraCdpUrl: saved.obscuraCdpUrl !== undefined ? String(saved.obscuraCdpUrl || '').trim() : DEFAULT_CONFIG.obscuraCdpUrl,
    searchSites: Array.isArray(saved.searchSites) && saved.searchSites.length ? saved.searchSites : DEFAULT_SEARCH_SITES,
  };
}

function loadQueue() {
  const rows = readJson(QUEUE_FILE, []);
  return Array.isArray(rows) ? rows : [];
}

function saveQueue(rows) {
  writeJson(QUEUE_FILE, rows);
}

function loadHistory() {
  const rows = readJson(HISTORY_FILE, []);
  return Array.isArray(rows) ? rows : [];
}

function pushHistory(entry) {
  const rows = loadHistory();
  rows.unshift({ ts: new Date().toISOString(), ...entry });
  writeJson(HISTORY_FILE, rows.slice(0, HISTORY_LIMIT));
}

// Runtime worker state (in-memory)
const runtime = {
  running: false,
  stopRequested: false,
  activeCount: 0,
  startedAt: null,
  lastRunAt: null,
  lastError: '',
  peakRssMb: 0,
  domainLastHit: new Map(),
};

function currentRssMb() {
  const mb = Math.round(process.memoryUsage().rss / (1024 * 1024));
  if (mb > runtime.peakRssMb) runtime.peakRssMb = mb;
  return mb;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function respectDomainDelay(url, delayMs) {
  if (!delayMs || !url) return;
  let host = '';
  try { host = new URL(url).hostname.toLowerCase(); } catch { return; }
  const last = runtime.domainLastHit.get(host) || 0;
  const wait = delayMs - (Date.now() - last);
  if (wait > 0) await sleep(wait);
  runtime.domainLastHit.set(host, Date.now());
}

/**
 * Simple CSV parser that handles quoted commas/escapes without extra packages.
 */
function parseCsvLines(text) {
  const lines = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return [];
  const parseRow = (line) => {
    const out = [];
    let cur = '';
    let inQ = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQ && line[i + 1] === '"') { cur += '"'; i++; }
        else inQ = !inQ;
      } else if (ch === ',' && !inQ) {
        out.push(cur);
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur);
    return out;
  };
  const headers = parseRow(lines[0]).map((h) => h.trim());
  return lines.slice(1).map((line) => {
    const vals = parseRow(line);
    const obj = {};
    headers.forEach((h, i) => { obj[h] = vals[i] !== undefined ? vals[i].trim() : ''; });
    return obj;
  });
}

function isSameSizeAndShade(candidateTitle, item) {
  const wantSizes = extractSizeTokens(item.size || item.name);
  const candSizes = extractSizeTokens(candidateTitle);
  if (wantSizes.length && candSizes.length) {
    if (wantSizes.join('|') !== candSizes.join('|')) return false;
  }
  const wantShade = normalizeShade(item.shade, item.name);
  const candShade = normalizeShade('', candidateTitle);
  if (wantShade && candShade && wantShade !== candShade) return false;
  return true;
}

/**
 * Dedupe check against:
 *  1) Existing Obscura queue items (by barcode or normalized brand+product+size+shade)
 *  2) Existing Cosmetics Catalog (barcode exact, or fuzzy title WITH strict size+shade guard)
 */
function checkCatalogAndQueueDuplicate(item, queue) {
  const normKey = normalizeProductKey(item);
  const wantBarcode = String(item.barcode || '').replace(/[^0-9]/g, '');

  // Check existing fetched/approved queue entries
  for (const q of queue) {
    if (q.id === item.id) continue;
    if (!['approved', 'pending_approval', 'duplicate_skipped'].includes(q.status)) continue;
    if (wantBarcode && q.barcode && String(q.barcode).replace(/[^0-9]/g, '') === wantBarcode) {
      return { matched: true, reason: `queue_barcode:${wantBarcode}`, matchId: q.id, matchTitle: q.name };
    }
    if (q.normKey && q.normKey === normKey) {
      return { matched: true, reason: 'queue_product_size_shade', matchId: q.id, matchTitle: q.name };
    }
  }

  // Check existing cosmetics.json catalog (strict size/shade check)
  try {
    const matches = findCatalogueMatches({
      barcode: wantBarcode,
      title: item.name,
      brand: item.brand,
    }, 5, { all: true });
    for (const m of matches || []) {
      const hasImage = (m.images && m.images.length > 0) || Boolean(m.image) || Boolean(m.thumb);
      if (!hasImage) continue;
      const barcodeHit = wantBarcode && (m.barcodes || []).includes(wantBarcode);
      if (barcodeHit || isSameSizeAndShade(m.title, item)) {
        return {
          matched: true,
          reason: barcodeHit ? `catalog_barcode:${wantBarcode}` : 'catalog_title_size_shade',
          matchHandle: m.handle || '',
          matchTitle: m.title || '',
          matchThumb: m.thumb || '',
        };
      }
    }
  } catch { /* catalog unavailable */ }

  return { matched: false };
}

function checkImageHashDuplicate(sha256, dhash, queue, excludeId) {
  for (const q of queue) {
    if (q.id === excludeId || !q.asset) continue;
    if (!['approved', 'pending_approval'].includes(q.status)) continue;
    if (q.asset.sha256 && q.asset.sha256 === sha256) {
      return { matched: true, reason: 'exact_sha256', matchId: q.id, matchTitle: q.name };
    }
    if (q.asset.dhash && dhash) {
      const dist = hammingDistance(q.asset.dhash, dhash);
      if (dist <= DHASH_DUP_THRESHOLD) {
        return { matched: true, reason: `near_dup_dhash:${dist}`, matchId: q.id, matchTitle: q.name };
      }
    }
  }
  return { matched: false };
}

async function fetchHtmlDirect(url, timeoutMs) {
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9',
    },
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs),
  });
  const html = await res.text();
  if (/cf-browser-verification|captcha|verify you are human|access denied|attention required/i.test(html.slice(0, 6000))) {
    throw new Error('Blocked by CAPTCHA/anti-bot check (needs manual/Chrome)');
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return { html, finalUrl: res.url || url };
}

/**
 * Optional Tier 1: Fetch rendered DOM from an Obscura CDP endpoint when configured.
 * Connects via Node's built-in WebSocket (Node 22+), navigates, reads outerHTML,
 * and closes the target cleanly so RAM returns to baseline.
 */
async function fetchHtmlViaObscuraCdp(url, cdpHttpBase, timeoutMs) {
  const base = String(cdpHttpBase || '').replace(/\/+$/, '');
  if (!base) return null;
  if (typeof WebSocket === 'undefined') {
    throw new Error('Node WebSocket unavailable for Obscura CDP');
  }

  const created = await fetch(`${base}/json/new?${encodeURIComponent(url)}`, {
    method: 'PUT',
    signal: AbortSignal.timeout(10000),
  }).then((r) => (r.ok ? r.json() : null)).catch(() => null);

  if (!created || !created.webSocketDebuggerUrl) {
    throw new Error('Obscura CDP endpoint unreachable or refused new target');
  }

  const wsUrl = created.webSocketDebuggerUrl;
  const targetId = created.id;
  try {
    const html = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        try { ws.close(); } catch { /* ignore */ }
        reject(new Error(`Obscura CDP timeout after ${timeoutMs}ms`));
      }, timeoutMs);
      const ws = new WebSocket(wsUrl);
      let seq = 1;
      const send = (method, params = {}) => {
        const id = seq++;
        ws.send(JSON.stringify({ id, method, params }));
        return id;
      };
      let evalId = 0;
      ws.addEventListener('open', () => {
        send('Page.enable');
        send('Page.navigate', { url });
        setTimeout(() => {
          evalId = send('Runtime.evaluate', {
            expression: 'document.documentElement ? document.documentElement.outerHTML : ""',
            returnByValue: true,
          });
        }, 3500);
      });
      ws.addEventListener('message', (ev) => {
        try {
          const msg = JSON.parse(String(ev.data));
          if (msg.id === evalId) {
            clearTimeout(timer);
            const val = msg.result && msg.result.result && msg.result.result.value;
            ws.close();
            resolve(String(val || ''));
          }
        } catch { /* ignore non-json */ }
      });
      ws.addEventListener('error', (err) => {
        clearTimeout(timer);
        reject(new Error('Obscura CDP socket error: ' + String(err.message || err)));
      });
    });
    if (/cf-browser-verification|captcha|verify you are human|access denied/i.test(html.slice(0, 6000))) {
      throw new Error('Obscura hit CAPTCHA/anti-bot check (needs manual/Chrome)');
    }
    return { html, finalUrl: url };
  } finally {
    if (targetId) {
      fetch(`${base}/json/close/${targetId}`, { method: 'GET', signal: AbortSignal.timeout(5000) }).catch(() => {});
    }
  }
}

async function processCosmeticsImageItem(item, cfg) {
  const started = Date.now();
  const queue = loadQueue();

  // Step 0: Catalog & queue dedupe BEFORE fetching
  const dup = checkCatalogAndQueueDuplicate(item, queue);
  if (dup.matched) {
    return {
      status: 'duplicate_skipped',
      tierUsed: 'dedupe_index',
      durationMs: Date.now() - started,
      error: '',
      duplicateOf: dup,
      asset: null,
    };
  }

  const candidates = [];
  const errors = [];
  let tierUsed = 'none';

  // If user pasted a direct replacement image URL, try it first
  if (item.directImageUrl) {
    candidates.push({ url: item.directImageUrl, source: 'manual_url', score: 2000 });
  }

  // Tier 0a: Open Beauty Facts barcode lookup (already exists in cosmeticsCatalog.mjs)
  if (item.barcode) {
    try {
      const obf = await lookupBarcodeImage(item.barcode);
      if (obf && obf.images && obf.images.length) {
        obf.images.forEach((u) => candidates.push({ url: u, source: 'openbeautyfacts', score: 950 }));
        tierUsed = 'tier0_obf';
      }
    } catch (e) {
      errors.push('obf:' + String(e.message || e));
    }
  }

  // Tier 0b: Direct HTTP + cheerio (skip own store URL because missing products fall back to generic og:image!)
  if (item.sourceUrl && !isOwnStoreUrl(item.sourceUrl)) {
    await respectDomainDelay(item.sourceUrl, cfg.perDomainDelayMs);
    let page = null;
    try {
      page = await fetchHtmlDirect(item.sourceUrl, cfg.timeoutMs);
      const found = extractImageCandidatesFromHtml(page.html, page.finalUrl);
      if (found.length) {
        candidates.push(...found);
        if (tierUsed === 'none') tierUsed = 'tier0_http';
      } else {
        errors.push('tier0_http:no_candidates');
      }
    } catch (e) {
      errors.push('tier0_http:' + String(e.message || e));
    }

    // Tier 1: Obscura CDP fallback when HTTP found no images and CDP URL is configured
    if (!candidates.length && cfg.obscuraCdpUrl) {
      try {
        const rendered = await fetchHtmlViaObscuraCdp(item.sourceUrl, cfg.obscuraCdpUrl, cfg.timeoutMs);
        if (rendered && rendered.html) {
          const found = extractImageCandidatesFromHtml(rendered.html, rendered.finalUrl);
          if (found.length) {
            candidates.push(...found);
            tierUsed = 'tier1_obscura';
          } else {
            errors.push('tier1_obscura:no_candidates');
          }
        }
      } catch (e) {
        errors.push('tier1_obscura:' + String(e.message || e));
      }
    }
  }

  // Tier 0c: Search trusted PK cosmetics sites directly (+ official Google API if configured)
  const googleSearchLink = buildGoogleSearchLink(item);
  if (!candidates.length) {
    try {
      const searchRes = await searchTrustedSources(item, cfg.searchSites, Math.min(cfg.timeoutMs, 15000));
      if (searchRes.matches.length) {
        for (const m of searchRes.matches) {
          candidates.push({
            url: m.imageUrl,
            source: `${m.siteName} (score ${m.matchScore})`,
            pageUrl: m.pageUrl,
            score: m.matchScore,
            matchedTitle: m.title,
          });
        }
        tierUsed = searchRes.matches[0].source === 'google_serper' || searchRes.matches[0].source === 'google_cse'
          ? 'google_api'
          : 'site_search';
      } else {
        errors.push('site_search:no_exact_match');
      }
    } catch (e) {
      errors.push('site_search:' + String(e.message || e));
    }
  }

  if (!candidates.length) {
    const hasCdp = Boolean(cfg.obscuraCdpUrl);
    return {
      status: 'needs_manual',
      tierUsed: hasCdp ? 'tier1_failed' : 'search_no_match',
      durationMs: Date.now() - started,
      error: errors.join(' | ') || 'No matching product image found across PK cosmetics sites',
      googleSearchLink,
      asset: null,
    };
  }

  // Try candidates in priority order until one passes validation
  let lastImgErr = '';
  for (const cand of candidates.slice(0, 6)) {
    const attemptUrls = [cand.url];
    // If a Shopify/HTML search hit thumbnail fails validation, resolve the full-size image from its product page.
    if (cand.pageUrl && !isOwnStoreUrl(cand.pageUrl)) {
      try {
        if (/\/products\//i.test(cand.pageUrl)) {
          const pj = await fetch(`${cand.pageUrl.split('?')[0]}.json`, {
            headers: { 'User-Agent': 'Mozilla/5.0 (compatible; WhatAnAgent-Obscura/1.0)', 'Accept': 'application/json' },
            signal: AbortSignal.timeout(8000),
          }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
          const imgs = pj && pj.product && Array.isArray(pj.product.images) ? pj.product.images : [];
          for (const im of imgs.slice(0, 2)) {
            if (im && im.src && !attemptUrls.includes(im.src)) attemptUrls.push(im.src);
          }
        }
      } catch { /* ignore */ }
    }

    let resolved = null;
    for (const tryUrl of attemptUrls) {
      try {
        const dl = await downloadImageBuffer(tryUrl, Math.min(cfg.timeoutMs, 20000));
        const variants = await validateAndBuildVariants(dl.buffer, dl.finalUrl, cfg.minWidthPx);
        resolved = { dl, variants };
        break;
      } catch (e) {
        lastImgErr = `${cand.source}: ${String((e && e.message) || e)}`;
      }
    }

    // Fallback: if still failing and we have a product page URL, extract JSON-LD / og:image from that page
    if (!resolved && cand.pageUrl && !isOwnStoreUrl(cand.pageUrl)) {
      try {
        const page = await fetchHtmlDirect(cand.pageUrl, Math.min(cfg.timeoutMs, 12000));
        const pageCands = extractImageCandidatesFromHtml(page.html, page.finalUrl);
        for (const pc of pageCands.slice(0, 3)) {
          try {
            const dl = await downloadImageBuffer(pc.url, Math.min(cfg.timeoutMs, 15000));
            const variants = await validateAndBuildVariants(dl.buffer, dl.finalUrl, cfg.minWidthPx);
            resolved = { dl, variants };
            break;
          } catch (e) {
            lastImgErr = `${cand.source}/${pc.source}: ${String((e && e.message) || e)}`;
          }
        }
      } catch (e) {
        lastImgErr = `${cand.source}/page: ${String((e && e.message) || e)}`;
      }
    }

    if (!resolved) continue;
    const { dl, variants } = resolved;

    try {
      // Check image hash duplicates against previously fetched items
      const hashDup = checkImageHashDuplicate(variants.sha256, variants.dhash, loadQueue(), item.id);
      if (hashDup.matched) {
        return {
          status: 'duplicate_skipped',
          tierUsed,
          durationMs: Date.now() - started,
          error: '',
          duplicateOf: hashDup,
          asset: null,
        };
      }

      let sourceSlug = 'obscura-fetched';
      const bestPageUrl = cand.pageUrl || item.sourceUrl;
      if (bestPageUrl && !isOwnStoreUrl(bestPageUrl)) {
        try { sourceSlug = slugify(new URL(bestPageUrl).hostname.replace(/^www\./, ''), 40); } catch { /* ignore */ }
      }

      const saved = await saveVariants({
        mediaRoot: MEDIA_DIR,
        sourceSlug,
        brand: item.brand,
        product: item.name,
        size: item.size,
        shade: item.shade,
        variants,
        saveOriginalToDrive: cfg.saveOriginalToDrive,
      });

      return {
        status: 'pending_approval',
        tierUsed: cand.source === 'manual_url' ? 'manual_url' : tierUsed,
        durationMs: Date.now() - started,
        error: '',
        googleSearchLink,
        asset: {
          imageUrl: dl.finalUrl,
          sourcePageUrl: bestPageUrl || '',
          matchedTitle: cand.matchedTitle || '',
          extractedFrom: cand.source,
          fetchedAt: new Date().toISOString(),
          width: variants.width,
          height: variants.height,
          format: variants.format,
          bytes: variants.bytes,
          sha256: variants.sha256,
          hash8: variants.hash8,
          dhash: variants.dhash,
          warnings: variants.warnings,
          ...saved,
        },
        // IMAGE-POLICY.md fields — internal reference only until approved
        source_kind: item.source_kind || 'placeholder',
        license_status: item.license_status || 'replace_before_launch',
      };
    } catch (e) {
      lastImgErr = `${cand.source}: ${String((e && e.message) || e)}`;
    }
  }

  return {
    status: 'needs_manual',
    tierUsed,
    durationMs: Date.now() - started,
    error: `All image candidates failed (${lastImgErr})`,
    asset: null,
  };
}

async function runQueueLoop(moduleFilter = '') {
  if (runtime.running) return { started: false, reason: 'already_running' };
  const cfg = loadConfig();
  runtime.running = true;
  runtime.stopRequested = false;
  runtime.startedAt = new Date().toISOString();
  runtime.lastError = '';

  let processed = 0;
  let pendingApproval = 0;
  let skipped = 0;
  let failed = 0;
  const runStarted = Date.now();

  try {
    while (!runtime.stopRequested) {
      const rss = currentRssMb();
      if (rss >= cfg.ramCapMb) {
        runtime.lastError = `Paused by RAM guard (${rss} MB >= ${cfg.ramCapMb} MB cap)`;
        break;
      }

      const queue = loadQueue();
      const todo = queue
        .filter((q) => q.status === 'needed' && (!moduleFilter || q.module === moduleFilter))
        .slice(0, cfg.maxConcurrent);

      if (!todo.length) break;

      // Mark selected items in_progress
      for (const item of todo) {
        item.status = 'fetching';
        item.updatedAt = new Date().toISOString();
      }
      saveQueue(queue);

      runtime.activeCount = todo.length;
      const results = await Promise.all(
        todo.map(async (item) => {
          try {
            const res = await processCosmeticsImageItem(item, cfg);
            return { id: item.id, res };
          } catch (e) {
            return {
              id: item.id,
              res: {
                status: 'needs_manual',
                tierUsed: 'error',
                durationMs: 0,
                error: String((e && e.message) || e),
                asset: null,
              },
            };
          }
        })
      );
      runtime.activeCount = 0;

      // Persist results atomically
      const latest = loadQueue();
      for (const { id, res } of results) {
        const idx = latest.findIndex((x) => x.id === id);
        if (idx === -1) continue;
        latest[idx] = {
          ...latest[idx],
          ...res,
          updatedAt: new Date().toISOString(),
        };
        processed++;
        if (res.status === 'pending_approval') pendingApproval++;
        else if (res.status === 'duplicate_skipped') skipped++;
        else if (res.status === 'needs_manual') failed++;
      }
      saveQueue(latest);
      currentRssMb();
    }
  } finally {
    runtime.running = false;
    runtime.activeCount = 0;
    runtime.lastRunAt = new Date().toISOString();
    pushHistory({
      module: moduleFilter || 'all',
      processed,
      pendingApproval,
      skipped,
      failed,
      durationMs: Date.now() - runStarted,
      rssMb: currentRssMb(),
      peakRssMb: runtime.peakRssMb,
      stoppedEarly: runtime.stopRequested || Boolean(runtime.lastError),
      note: runtime.lastError || '',
    });
  }

  return { started: true, processed, pendingApproval, skipped, failed };
}

function summarizeQueue(queue) {
  const counts = {
    total: queue.length,
    needed: 0,
    fetching: 0,
    pending_approval: 0,
    approved: 0,
    rejected: 0,
    duplicate_skipped: 0,
    needs_manual: 0,
  };
  for (const q of queue) {
    if (counts[q.status] !== undefined) counts[q.status]++;
  }
  return counts;
}

function addQueueItems(rawItems) {
  const queue = loadQueue();
  const added = [];
  const skippedExisting = [];

  for (const raw of rawItems) {
    const name = String(raw.name || raw.title || '').trim();
    if (!name) continue;
    const item = {
      id: 'obs_' + crypto.randomBytes(5).toString('hex'),
      module: String(raw.module || 'cosmetics_image').trim(),
      brand: String(raw.brand || raw.vendor || '').trim(),
      name,
      size: String(raw.size || extractSizeTokens(name).join(' ')).trim(),
      shade: String(raw.shade || normalizeShade('', name)).trim(),
      barcode: String(raw.barcode || raw.sku || '').trim(),
      sourceUrl: String(raw.sourceUrl || raw.url || '').trim(),
      directImageUrl: String(raw.directImageUrl || '').trim(),
      source_kind: 'placeholder',
      license_status: 'replace_before_launch',
      status: 'needed',
      tierUsed: '',
      durationMs: 0,
      error: '',
      asset: null,
      duplicateOf: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    item.normKey = normalizeProductKey(item);

    const already = queue.find((q) => q.normKey === item.normKey && q.module === item.module);
    if (already) {
      skippedExisting.push({ name: item.name, existingId: already.id, status: already.status });
      continue;
    }
    queue.unshift(item);
    added.push(item);
  }
  saveQueue(queue);
  return { added, skippedExisting };
}

function seedFromMissingCsv(limit = 10) {
  if (!fs.existsSync(MISSING_CSV)) {
    throw new Error('Missing CSV not found: docs/brandlovers-missing-images.csv');
  }
  const rows = parseCsvLines(fs.readFileSync(MISSING_CSV, 'utf8'));
  const cleanInStock = rows.filter((r) => {
    const avail = String(r.Available || '').toLowerCase() === 'true';
    const title = String(r.Title || '');
    return avail && title && !/damage|leaked|untitled/i.test(title);
  });
  const picked = cleanInStock.slice(0, Math.max(1, Math.min(Number(limit) || 10, 50)));
  return addQueueItems(picked.map((r) => ({
    module: 'cosmetics_image',
    brand: r.Vendor || '',
    name: r.Title || '',
    sourceUrl: r.Url || '',
  })));
}

export function registerObscuraRoutes(app) {
  ensureDirs();

  app.get('/api/obscura/status', (req, res) => {
    const cfg = loadConfig();
    const queue = loadQueue();
    res.json({
      ok: true,
      engine: {
        running: runtime.running,
        activeCount: runtime.activeCount,
        startedAt: runtime.startedAt,
        lastRunAt: runtime.lastRunAt,
        lastError: runtime.lastError,
        rssMb: currentRssMb(),
        peakRssMb: runtime.peakRssMb,
        cdpConfigured: Boolean(cfg.obscuraCdpUrl),
      },
      config: cfg,
      counts: summarizeQueue(queue),
    });
  });

  app.post('/api/obscura/config', (req, res) => {
    const cur = loadConfig();
    const body = req.body || {};
    const next = {
      ...cur,
      ...(body.maxConcurrent !== undefined ? { maxConcurrent: Number(body.maxConcurrent) } : {}),
      ...(body.ramCapMb !== undefined ? { ramCapMb: Number(body.ramCapMb) } : {}),
      ...(body.timeoutMs !== undefined ? { timeoutMs: Number(body.timeoutMs) } : {}),
      ...(body.perDomainDelayMs !== undefined ? { perDomainDelayMs: Number(body.perDomainDelayMs) } : {}),
      ...(body.minWidthPx !== undefined ? { minWidthPx: Number(body.minWidthPx) } : {}),
      ...(body.saveOriginalToDrive !== undefined ? { saveOriginalToDrive: Boolean(body.saveOriginalToDrive) } : {}),
      ...(body.obscuraCdpUrl !== undefined ? { obscuraCdpUrl: String(body.obscuraCdpUrl || '').trim() } : {}),
      ...(Array.isArray(body.searchSites) ? { searchSites: body.searchSites } : {}),
    };
    writeJson(CONFIG_FILE, next);
    res.json({ ok: true, config: loadConfig() });
  });

  app.get('/api/obscura/queue', (req, res) => {
    const moduleFilter = String(req.query.module || '').trim();
    const statusFilter = String(req.query.status || '').trim();
    let rows = loadQueue();
    if (moduleFilter) rows = rows.filter((r) => r.module === moduleFilter);
    if (statusFilter) rows = rows.filter((r) => r.status === statusFilter);
    res.json({ ok: true, counts: summarizeQueue(loadQueue()), items: rows });
  });

  app.post('/api/obscura/queue', (req, res) => {
    const body = req.body || {};
    const rawItems = Array.isArray(body.items) ? body.items : [body];
    const result = addQueueItems(rawItems);
    res.json({ ok: true, ...result, counts: summarizeQueue(loadQueue()) });
  });

  app.post('/api/obscura/cosmetics/seed-missing', (req, res) => {
    try {
      const limit = Number((req.body && req.body.limit) || 10);
      const result = seedFromMissingCsv(limit);
      res.json({ ok: true, ...result, counts: summarizeQueue(loadQueue()) });
    } catch (e) {
      res.status(400).json({ ok: false, error: String((e && e.message) || e) });
    }
  });

  app.post('/api/obscura/run', async (req, res) => {
    if (runtime.running) {
      return res.json({ ok: true, started: false, reason: 'already_running' });
    }
    const moduleFilter = String((req.body && req.body.module) || '').trim();
    // Run asynchronously so the UI stays responsive and can poll /status
    runQueueLoop(moduleFilter).catch((e) => {
      runtime.lastError = String((e && e.message) || e);
      runtime.running = false;
    });
    res.json({ ok: true, started: true });
  });

  app.post('/api/obscura/stop', (req, res) => {
    runtime.stopRequested = true;
    res.json({ ok: true, stopRequested: true });
  });

  app.post('/api/obscura/queue/:id/decision', (req, res) => {
    const id = String(req.params.id || '');
    const body = req.body || {};
    const action = String(body.action || '').toLowerCase();
    const queue = loadQueue();
    const idx = queue.findIndex((q) => q.id === id);
    if (idx === -1) return res.status(404).json({ ok: false, error: 'Item not found' });

    const item = queue[idx];
    if (action === 'approve') {
      const kind = ['own_photo', 'brand_kit', 'supplier', 'placeholder'].includes(body.source_kind)
        ? body.source_kind
        : item.source_kind || 'placeholder';
      item.status = 'approved';
      item.source_kind = kind;
      item.license_status = kind === 'placeholder' ? 'replace_before_launch' : 'cleared';
      item.approvedAt = new Date().toISOString();
    } else if (action === 'reject') {
      item.status = 'rejected';
    } else if (action === 'manual') {
      item.status = 'needs_manual';
      item.error = String(body.reason || 'Marked for manual/Chrome fetch');
    } else if (action === 'reset') {
      item.status = 'needed';
      item.error = '';
    } else if (action === 'replace_url') {
      const url = String(body.imageUrl || '').trim();
      if (!/^https?:\/\//i.test(url)) {
        return res.status(400).json({ ok: false, error: 'Valid http/https imageUrl required' });
      }
      item.directImageUrl = url;
      item.status = 'needed';
      item.error = '';
    } else {
      return res.status(400).json({ ok: false, error: 'Unknown action' });
    }
    item.updatedAt = new Date().toISOString();
    queue[idx] = item;
    saveQueue(queue);
    res.json({ ok: true, item, counts: summarizeQueue(queue) });
  });

  app.delete('/api/obscura/queue/:id', (req, res) => {
    const id = String(req.params.id || '');
    const queue = loadQueue();
    const next = queue.filter((q) => q.id !== id);
    if (next.length === queue.length) return res.status(404).json({ ok: false, error: 'Item not found' });
    saveQueue(next);
    res.json({ ok: true, counts: summarizeQueue(next) });
  });

  app.get('/api/obscura/history', (req, res) => {
    res.json({ ok: true, items: loadHistory() });
  });

  app.get('/api/obscura/media/:slug/:file', (req, res) => {
    const slug = path.basename(String(req.params.slug || ''));
    const file = path.basename(String(req.params.file || ''));
    const abs = path.join(MEDIA_DIR, slug, file);
    if (!abs.startsWith(MEDIA_DIR) || !fs.existsSync(abs)) {
      return res.status(404).send('Not found');
    }
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.sendFile(abs);
  });

  // ── Obscura Phase 3: Opt-in Vessel Browse & Tracking ─────────────────────
  app.get('/api/obscura/vessel/search', async (req, res) => {
    const r = await searchVessels(req.query.q || '');
    res.status(r.ok ? 200 : 400).json(r);
  });

  app.get('/api/obscura/vessel/lookup', async (req, res) => {
    const r = await lookupVessel({
      query: req.query.q || '',
      imo: req.query.imo || '',
      mmsi: req.query.mmsi || '',
      detailPath: req.query.detailPath || '',
    });
    res.status(r.ok ? 200 : 404).json(r);
  });

  app.get('/api/obscura/vessel/watches', (req, res) => {
    res.json({ ok: true, watches: listWatches() });
  });

  app.post('/api/obscura/vessel/watch', async (req, res) => {
    const r = await addOrStartWatch(req.body || {});
    res.status(r.ok ? 200 : 400).json(r);
  });

  app.post('/api/obscura/vessel/watch/:id/refresh', async (req, res) => {
    const r = await refreshWatch(String(req.params.id || ''));
    res.status(r.ok ? 200 : 404).json(r);
  });

  app.post('/api/obscura/vessel/watch/:id/stop', (req, res) => {
    const r = stopWatch(String(req.params.id || ''));
    res.status(r.ok ? 200 : 404).json(r);
  });

  app.delete('/api/obscura/vessel/watch/:id', (req, res) => {
    const r = deleteWatch(String(req.params.id || ''));
    res.status(r.ok ? 200 : 404).json(r);
  });
}

export { processCosmeticsImageItem, runQueueLoop, seedFromMissingCsv, loadQueue, loadConfig };

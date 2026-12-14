// ============================================================================
// 🎨 BANNER STUDIO — deterministic offer-banner compositor
// ============================================================================
// The daily banner job (4 verticals: cosmetics · grocery · property · cars) is
// TEMPLATE-COMPOSITED, not AI-generated:
//
//   • The editor draws on an HTML5 <canvas> in the browser (real fonts, WYSIWYG).
//   • The server only: saves/loads small JSON presets, saves the finished image
//     to disk as WebP (via `sharp`, already used across this app), and — only
//     when the owner taps a button — asks Qwen for short offer copy.
//
// So the recurring AI spend is ~$0 for the render itself; the only paid call is
// an OPTIONAL "Suggest copy" (a few hundred tokens on QWEN_TEXT_MODEL).
//
// No headless browser, no FFmpeg, no resident canvas. A single banner export is
// a short libvips re-encode (tens of MB, freed immediately), never 150-400 MB of
// Chromium. That keeps RAM negligible on the shared Tencent VPS.
//
// Storage (matches the data/crm/ JSON-file pattern):
//   data/banner/templates.json     { templates: [ { id, name, vertical, size,
//                                     themeName, fields:{brand,headline,
//                                     subheadline,badge,cta,language} } ] }
//   data/banner/output/<file>.webp finished banners
//
// Route map (all behind the fail-closed admin guard, same contract as Workshop):
//   GET    /api/banner/templates
//   POST   /api/banner/templates            (upsert a preset)
//   DELETE /api/banner/templates/:id
//   POST   /api/banner/suggest-copy         (optional AI — Qwen text only)
//   POST   /api/banner/save                 (base64 PNG -> WebP on disk)
//   GET    /api/banner/output               (list saved banners)
//   GET    /api/banner/output/:file         (serve one; ?token= for <img> loads)
// ============================================================================
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeAdminGuard } from './adminGuard.mjs';
import { QWEN_TEXT_MODEL, DASHSCOPE_COMPAT_BASE, resolveDeepSeek } from './aiProviders.mjs';
import { recordAiCall } from './aiTracker.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, 'data', 'banner');
const OUT_DIR = path.join(DATA_DIR, 'output');
const TEMPLATES_FILE = path.join(DATA_DIR, 'templates.json');
const BG_DIR = path.join(DATA_DIR, 'backgrounds');
const BG_THUMB_DIR = path.join(BG_DIR, 'thumbs');
const BG_INDEX_FILE = path.join(DATA_DIR, 'backgrounds.json');
const MAX_BACKGROUNDS = 200;

const VERTICALS = ['cosmetics', 'grocery', 'property', 'cars'];
const SIZES = ['square', 'story', 'hero'];
const LANGS = ['en', 'ar', 'ur'];
const LAYOUTS = ['panel', 'full'];   // translucent card over the photo vs full-bleed photo
const MAX_TEMPLATES = 200;
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;

const sstr = (v, n = 2000) => String(v == null ? '' : v).slice(0, n);
const bad = (res, msg, code = 400) => res.status(code).json({ ok: false, error: msg });
const oneOf = (v, list, fallback) => (list.indexOf(String(v)) >= 0 ? String(v) : fallback);

try { fs.mkdirSync(OUT_DIR, { recursive: true }); } catch (_) { /* created lazily */ }
try { fs.mkdirSync(BG_THUMB_DIR, { recursive: true }); } catch (_) { /* created lazily */ }

// ---------------------------------------------------------------------------
// Templates (small JSON presets — no image bytes, so the file stays tiny)
// ---------------------------------------------------------------------------
async function readTemplates() {
  try {
    const raw = await fsp.readFile(TEMPLATES_FILE, 'utf8');
    const j = JSON.parse(raw);
    return Array.isArray(j.templates) ? j.templates : [];
  } catch (_) {
    return [];
  }
}

async function writeTemplates(list) {
  await fsp.mkdir(DATA_DIR, { recursive: true });
  const tmp = TEMPLATES_FILE + '.tmp';
  await fsp.writeFile(tmp, JSON.stringify({ templates: list }, null, 2), 'utf8');
  await fsp.rename(tmp, TEMPLATES_FILE);
}

// ---------------------------------------------------------------------------
// Background image library (asset files + a small JSON index)
// ---------------------------------------------------------------------------
async function readBackgrounds() {
  try {
    const raw = await fsp.readFile(BG_INDEX_FILE, 'utf8');
    const j = JSON.parse(raw);
    return Array.isArray(j.backgrounds) ? j.backgrounds : [];
  } catch (_) { return []; }
}
async function writeBackgrounds(list) {
  await fsp.mkdir(DATA_DIR, { recursive: true });
  const tmp = BG_INDEX_FILE + '.tmp';
  await fsp.writeFile(tmp, JSON.stringify({ backgrounds: list }, null, 2), 'utf8');
  await fsp.rename(tmp, BG_INDEX_FILE);
}
function serveBgFrom(res, dir, rawFile) {
  const file = path.basename(sstr(rawFile, 160));
  if (!/\.(webp|png|jpe?g)$/i.test(file)) return bad(res, 'Bad file name.');
  const fp = path.join(dir, file);
  if (!fp.startsWith(dir)) return bad(res, 'Bad path.');
  if (!fs.existsSync(fp)) return res.status(404).json({ ok: false, error: 'Not found.' });
  res.setHeader('Access-Control-Allow-Origin', '*');   // lets the canvas stay untainted cross-origin
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.sendFile(fp);
}

function cleanFields(f = {}) {
  return {
    brand: sstr(f.brand, 60),
    headline: sstr(f.headline, 160),
    subheadline: sstr(f.subheadline, 220),
    badge: sstr(f.badge, 40),
    cta: sstr(f.cta, 60),
    target: sstr(f.target, 300),   // banner goal / target the AI writes toward
    language: oneOf(f.language, LANGS, 'en')
  };
}

function sanitizeTemplate(t = {}) {
  const id = sstr(t.id, 80) || ('tpl-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6));
  const vertical = oneOf(t.vertical, VERTICALS, 'cosmetics');
  const size = oneOf(t.size, SIZES, 'square');
  const layout = oneOf(t.layout, LAYOUTS, 'panel');
  const themeName = sstr(t.themeName, 40);
  const fields = cleanFields(t.fields || t);
  const name = sstr(t.name, 80) || fields.brand || fields.headline || 'Untitled banner';
  return withStamp({ id, name, vertical, size, layout, themeName, fields }, t);
}

function withStamp(clean, original = {}) {
  const now = Date.now();
  return Object.assign({}, clean, {
    createdAt: Number(original.createdAt) || now,
    updatedAt: now
  });
}

// ---------------------------------------------------------------------------
// sharp is loaded lazily: it is a dependency, but a banner must never crash the
// API if the native binary is missing on some machine.
// ---------------------------------------------------------------------------
let sharpLib;
let sharpTried = false;
async function loadSharp() {
  if (sharpTried) return sharpLib;
  sharpTried = true;
  try { const m = await import('sharp'); sharpLib = m.default || m; }
  catch (e) { sharpLib = null; console.warn('[BANNER] sharp unavailable — saving PNG instead of WebP:', sstr(e && e.message, 120)); }
  return sharpLib;
}

// ---------------------------------------------------------------------------
// OpenAI-compatible text call (Qwen / DeepSeek). Text-only — Gemini is media.
// ---------------------------------------------------------------------------
async function callOpenAICompatible(url, key, model, extra, system, user, providerLabel) {
  const started = Date.now();
  const prompt = system + '\n\n' + user;
  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify(Object.assign({
        model,
        temperature: 0.6,
        max_tokens: 500,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user }
        ]
      }, extra || {})),
      signal: AbortSignal.timeout(45000)
    });
    const json = r.ok ? await r.json().catch(() => ({})) : {};
    const text = String((json.choices && json.choices[0] && json.choices[0].message && json.choices[0].message.content) || '').trim();
    const usage = json.usage || {};
    const cached = Number((usage.prompt_tokens_details && usage.prompt_tokens_details.cached_tokens) || 0);
    recordAiCall({
      provider: providerLabel,
      model,
      area: 'Banner Studio',
      tokensIn: Number(usage.prompt_tokens) || 0,
      tokensOut: Number(usage.completion_tokens) || 0,
      cachedTokens: cached,
      prompt,
      response: text,
      durationMs: Date.now() - started,
      status: r.ok ? 'success' : 'failed',
      error: r.ok ? '' : ('HTTP ' + r.status)
    });
    if (!r.ok) return { ok: false, error: 'HTTP ' + r.status, model };
    if (!text) return { ok: false, error: 'empty reply', model };
    return { ok: true, text, model };
  } catch (e) {
    recordAiCall({
      provider: providerLabel, model, area: 'Banner Studio',
      prompt, response: '', durationMs: Date.now() - started,
      status: 'failed', error: sstr(e && e.message, 200)
    });
    return { ok: false, error: sstr(e && e.message, 200), model };
  }
}

async function callCopyAI(system, user) {
  // 1) Qwen (cheapest capable text engine) — same key the rest of the app uses.
  const qwenKey = String(process.env.QWEN_API_KEY || process.env.DASHSCOPE_API_KEY || '');
  const qwenBase = String(process.env.QWEN_BASE_URL || DASHSCOPE_COMPAT_BASE).replace(/\/+$/, '');
  const qwenModel = String(process.env.BANNER_COPY_MODEL || QWEN_TEXT_MODEL);
  if (qwenKey) {
    const r = await callOpenAICompatible(qwenBase + '/chat/completions', qwenKey, qwenModel,
      { enable_thinking: false }, system, user, 'qwen');
    if (r.ok) return r;
  }
  // 2) DeepSeek as a fallback, only if a key exists.
  const ds = resolveDeepSeek({});
  if (ds.key) {
    const r = await callOpenAICompatible(ds.base.replace(/\/+$/, '') + '/chat/completions', ds.key, ds.model,
      ds.provider === 'alibaba' ? { enable_thinking: false } : {}, system, user, ds.provider === 'alibaba' ? 'qwen' : 'deepseek');
    if (r.ok) return r;
  }
  return { ok: false, error: 'ai-not-configured', model: '' };
}

function parseJsonLoose(text) {
  let t = String(text || '').trim();
  // strip ```json fences if the model added them
  t = t.replace(/^```[a-z]*\s*/i, '').replace(/```\s*$/i, '').trim();
  const first = t.indexOf('{');
  const last = t.lastIndexOf('}');
  if (first >= 0 && last > first) t = t.slice(first, last + 1);
  return JSON.parse(t);
}

// ============================================================================
// Routes
// ============================================================================
export function registerBannerRoutes(app /*, db */) {
  const guard = makeAdminGuard({ adminToken: process.env.ADMIN_TOKEN, label: 'banner-studio' });
  const api = '/api/banner';
  app.use(api, guard);

  // ---- presets -----------------------------------------------------------
  app.get(api + '/templates', async (req, res) => {
    try { res.json({ ok: true, templates: await readTemplates() }); }
    catch (e) { res.status(500).json({ ok: false, error: e.message }); }
  });

  app.post(api + '/templates', async (req, res) => {
    try {
      const body = req.body || {};
      const incoming = body.template || body;
      if (!incoming || typeof incoming !== 'object') return bad(res, 'Missing template.');
      const clean = sanitizeTemplate(incoming);
      const list = await readTemplates();
      const idx = list.findIndex(t => t.id === clean.id);
      if (idx >= 0) list[idx] = clean;
      else {
        if (list.length >= MAX_TEMPLATES) list.shift();   // never grow without bound
        list.push(clean);
      }
      await writeTemplates(list);
      res.json({ ok: true, template: clean, templates: list });
    } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
  });

  app.delete(api + '/templates/:id', async (req, res) => {
    try {
      const id = sstr(req.params.id, 80);
      const list = (await readTemplates()).filter(t => t.id !== id);
      await writeTemplates(list);
      res.json({ ok: true, templates: list });
    } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
  });

  // ---- optional AI copy (Qwen text only) ---------------------------------
  app.post(api + '/suggest-copy', async (req, res) => {
    try {
      const b = req.body || {};
      const vertical = oneOf(b.vertical, VERTICALS, 'cosmetics');
      const offer = sstr(b.offer, 200);
      const price = sstr(b.price, 40);
      const target = sstr(b.target, 300);
      const brand = sstr(b.brand, 60);
      const curHeadline = sstr(b.headline, 160);
      const curSub = sstr(b.subheadline, 220);
      const curBadge = sstr(b.badge, 40);
      const curCta = sstr(b.cta, 60);
      const products = Array.isArray(b.products) ? b.products.slice(0, 12).map(p => sstr(p, 60)) : [];
      const language = oneOf(b.language, LANGS, 'en');
      const langName = language === 'ar' ? 'Arabic' : (language === 'ur' ? 'Urdu' : 'English');

      const system =
        'You are a senior retail advertising copywriter and banner designer. ' +
        'You receive a banner GOAL plus the merchant\'s existing data (brand, product names, offer, price, current copy). ' +
        'Write a complete, persuasive banner copy that fulfils the goal, REUSING the merchant data where it helps and staying consistent with it. ' +
        'Never invent a brand or a price the merchant did not provide. ' +
        'Return ONLY a compact JSON object with these keys: ' +
        'headline (max 6 words, punchy), subheadline (max 14 words), badge (max 3 words like "30% OFF" or "AED 49"), cta (max 3 words like "Shop Now"). ' +
        'Write in the requested language. No markdown, no code fences, JSON only.';
      const user =
        'Vertical: ' + vertical + '\n' +
        'Banner goal / target: ' + (target || '(not given)') + '\n' +
        'Brand: ' + (brand || '(not given)') + '\n' +
        'Product names: ' + (products.length ? products.join(', ') : '(none)') + '\n' +
        'Current offer: ' + (offer || '(not given)') + '\n' +
        'Price / discount: ' + (price || '(not given)') + '\n' +
        'Existing headline: ' + (curHeadline || '(none)') + '\n' +
        'Existing subheadline: ' + (curSub || '(none)') + '\n' +
        'Existing badge: ' + (curBadge || '(none)') + '\n' +
        'Existing CTA: ' + (curCta || '(none)') + '\n' +
        'Language: ' + langName + '\n' +
        'Return JSON only.';

      const ai = await callCopyAI(system, user);
      if (!ai.ok) {
        if (ai.error === 'ai-not-configured') {
          return res.status(503).json({ ok: false, error: 'AI is not configured on this server (set QWEN_API_KEY).' });
        }
        return res.status(502).json({ ok: false, error: 'AI call failed: ' + ai.error });
      }

      let copy = null;
      try { copy = parseJsonLoose(ai.text); } catch (_) { copy = null; }
      if (!copy || typeof copy !== 'object') {
        copy = { headline: sstr(ai.text, 120), subheadline: '', badge: price || '', cta: 'Shop Now' };
      }
      res.json({
        ok: true,
        copy: {
          headline: sstr(copy.headline, 160),
          subheadline: sstr(copy.subheadline, 220),
          badge: sstr(copy.badge, 40),
          cta: sstr(copy.cta, 60)
        },
        model: ai.model
      });
    } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
  });

  // ---- save a finished banner (base64 PNG -> WebP on disk) ----------------
  app.post(api + '/save', async (req, res) => {
    try {
      const b = req.body || {};
      let png = String(b.pngBase64 || '');
      if (png.startsWith('data:')) png = png.slice(png.indexOf(',') + 1);
      if (!png) return bad(res, 'Missing image data.');
      let buf;
      try { buf = Buffer.from(png, 'base64'); } catch (_) { return bad(res, 'Image data is not valid base64.'); }
      if (!buf || buf.length < 100) return bad(res, 'Image data is empty.');
      if (buf.length > MAX_IMAGE_BYTES) return bad(res, 'Image too large (max 25 MB).');

      await fsp.mkdir(OUT_DIR, { recursive: true });
      const baseName = sstr(b.name, 60).replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'banner';
      const stem = baseName + '-' + Date.now().toString(36);
      const sharp = await loadSharp();

      let outFile;
      if (sharp) {
        outFile = stem + '.webp';
        await sharp(buf).webp({ quality: 82, effort: 4 }).toFile(path.join(OUT_DIR, outFile));
      } else {
        outFile = stem + '.png';
        await fsp.writeFile(path.join(OUT_DIR, outFile), buf);
      }
      res.json({ ok: true, file: outFile, url: api + '/output/' + encodeURIComponent(outFile) });
    } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
  });

  // ---- saved banners (newest first) --------------------------------------
  app.get(api + '/output', async (req, res) => {
    try {
      const files = (await fsp.readdir(OUT_DIR)).filter(f => /\.(webp|png)$/i.test(f));
      files.sort().reverse();
      res.json({ ok: true, items: files.slice(0, 100).map(f => ({ file: f, url: api + '/output/' + encodeURIComponent(f) })) });
    } catch (_) { res.json({ ok: true, items: [] }); }
  });

  app.get(api + '/output/:file', async (req, res) => {
    try {
      const file = path.basename(sstr(req.params.file, 120));
      if (!/\.(webp|png)$/i.test(file)) return bad(res, 'Bad file name.');
      const fp = path.join(OUT_DIR, file);
      if (!fp.startsWith(OUT_DIR)) return bad(res, 'Bad path.');
      if (!fs.existsSync(fp)) return res.status(404).json({ ok: false, error: 'Not found.' });
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.sendFile(fp);
    } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
  });

  // ---- background image library -----------------------------------------
  app.get(api + '/backgrounds', async (req, res) => {
    try { res.json({ ok: true, backgrounds: await readBackgrounds() }); }
    catch (e) { res.status(500).json({ ok: false, error: e.message }); }
  });

  app.post(api + '/backgrounds', async (req, res) => {
    try {
      const b = req.body || {};
      let data = String(b.imageBase64 || '');
      if (data.startsWith('data:')) data = data.slice(data.indexOf(',') + 1);
      if (!data) return bad(res, 'Missing image data.');
      let buf;
      try { buf = Buffer.from(data, 'base64'); } catch (_) { return bad(res, 'Image data is not valid base64.'); }
      if (!buf || buf.length < 100) return bad(res, 'Image data is empty.');
      if (buf.length > MAX_IMAGE_BYTES) return bad(res, 'Image too large (max 25 MB).');

      await fsp.mkdir(BG_THUMB_DIR, { recursive: true });
      const name = sstr(b.name, 60).replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'background';
      const stem = 'bg-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
      const sharp = await loadSharp();
      let file, thumb;
      if (sharp) {
        file = stem + '.webp';
        await sharp(buf).webp({ quality: 82, effort: 4 }).toFile(path.join(BG_DIR, file));
        thumb = stem + '.webp';
        await sharp(buf).resize({ width: 360, withoutEnlargement: true }).webp({ quality: 72 }).toFile(path.join(BG_THUMB_DIR, thumb));
      } else {
        file = stem + '.png';
        await fsp.writeFile(path.join(BG_DIR, file), buf);
        thumb = file;
        await fsp.writeFile(path.join(BG_THUMB_DIR, thumb), buf);
      }
      const meta = { id: stem, name, file, thumb, createdAt: Date.now() };
      const list = await readBackgrounds();
      list.unshift(meta);
      if (list.length > MAX_BACKGROUNDS) list.length = MAX_BACKGROUNDS;
      await writeBackgrounds(list);
      res.json({ ok: true, background: meta, backgrounds: list });
    } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
  });

  app.delete(api + '/backgrounds/:id', async (req, res) => {
    try {
      const id = sstr(req.params.id, 80);
      const list = await readBackgrounds();
      const found = list.find(x => x.id === id);
      if (found) {
        try { await fsp.unlink(path.join(BG_DIR, found.file)); } catch (_) {}
        try { await fsp.unlink(path.join(BG_THUMB_DIR, found.thumb)); } catch (_) {}
      }
      const next = list.filter(x => x.id !== id);
      await writeBackgrounds(next);
      res.json({ ok: true, backgrounds: next });
    } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
  });

  app.get(api + '/backgrounds/file/:file', (req, res) => serveBgFrom(res, BG_DIR, req.params.file));
  app.get(api + '/backgrounds/thumb/:file', (req, res) => serveBgFrom(res, BG_THUMB_DIR, req.params.file));

  console.log('[BANNER] 🎨 Banner Studio API registered (fail-closed admin guard)');
}
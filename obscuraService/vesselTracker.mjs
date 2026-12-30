// ============================================================================
// Obscura Vessel Tracker (Phase 3) — Opt-in Public AIS Browse & Watch Engine
// ============================================================================
// Primary source: Obscura HTTP fetch of public AIS pages (VesselFinder),
// rate-limited & RAM-light (no browser needed for static vessel pages).
// Stores watches + history timeline in data/obscura/vessel-watches.json.
// Strict rule: tracking is OPT-IN ONLY — never triggered by a plain "check bl".
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = process.env.OBSCURA_DATA_DIR || path.join(ROOT_DIR, 'data', 'obscura');
const WATCH_FILE = path.join(DATA_DIR, 'vessel-watches.json');

const VF_BASE = 'https://www.vesselfinder.com';
const VF_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const HOUR = 3600000;
const DAY = 24 * HOUR;
const ALERT_COOLDOWN_MS = 6 * HOUR;

const vfCache = new Map();
let vfLastHitAt = 0;
let watchTimer = null;
let watchBusy = false;
let alertCallback = null;

function ensureDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function readWatches() {
  try {
    if (!fs.existsSync(WATCH_FILE)) return [];
    const data = JSON.parse(fs.readFileSync(WATCH_FILE, 'utf8'));
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

function writeWatches(rows) {
  ensureDir();
  const tmp = WATCH_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(rows, null, 2));
  fs.renameSync(tmp, WATCH_FILE);
}

const stripTags = (h) => String(h || '')
  .replace(/<script[\s\S]*?<\/script>/gi, ' ')
  .replace(/<style[\s\S]*?<\/style>/gi, ' ')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/gi, ' ')
  .replace(/&amp;/gi, '&')
  .replace(/&#39;/g, "'")
  .replace(/&quot;/gi, '"')
  .replace(/\s+/g, ' ')
  .trim();

async function vfFetchHtml(urlOrPath) {
  const fullUrl = /^https?:\/\//i.test(urlOrPath) ? urlOrPath : (VF_BASE + urlOrPath);
  const hit = vfCache.get(fullUrl);
  if (hit && Date.now() - hit.at < 15 * 60000) return hit.html;
  const wait = Math.max(0, 1400 - (Date.now() - vfLastHitAt));
  if (wait) await new Promise((r) => setTimeout(r, wait));
  vfLastHitAt = Date.now();
  const res = await fetch(fullUrl, {
    headers: {
      'User-Agent': VF_UA,
      'Accept': 'text/html,application/xhtml+xml',
      'Accept-Language': 'en-US,en;q=0.9',
      'Referer': VF_BASE + '/',
    },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`VesselFinder HTTP ${res.status}`);
  const html = await res.text();
  if (vfCache.size > 200) vfCache.delete(vfCache.keys().next().value);
  vfCache.set(fullUrl, { at: Date.now(), html });
  return html;
}

const LINE_RULES = [
  ['MSC', 'MSC'], ['MAERSK', 'Maersk'], ['SEALAND', 'Sealand (Maersk)'],
  ['CMA CGM', 'CMA CGM'], ['APL', 'APL (CMA CGM)'], ['COSCO', 'COSCO'],
  ['OOCL', 'OOCL'], ['EVERGREEN', 'Evergreen'], ['EVER ', 'Evergreen'],
  ['HAPAG', 'Hapag-Lloyd'], ['ONE ', 'ONE'], ['YANG MING', 'Yang Ming'],
  ['YM ', 'Yang Ming'], ['HMM', 'HMM'], ['ZIM', 'ZIM'], ['WAN HAI', 'Wan Hai'],
  ['PIL', 'PIL'], ['KMTC', 'KMTC'], ['SITC', 'SITC'], ['RCL', 'RCL'],
  ['UNIFEEDER', 'Unifeeder'], ['SAFEEN', 'Safeen'], ['ESL', 'ESL'], ['BAHRI', 'Bahri'],
];

function detectCarrier(name) {
  const up = String(name || '').toUpperCase().trim();
  for (const [pre, label] of LINE_RULES) {
    if (up.startsWith(pre)) return label;
  }
  return '';
}

export function validateVesselIdentifier(raw) {
  const s = String(raw || '').trim();
  const digits = s.replace(/\D/g, '');
  if (/^\d{7}$/.test(digits) && digits === s.replace(/\s+/g, '')) {
    return { kind: 'imo', value: digits, valid: true };
  }
  if (/^\d{9}$/.test(digits) && digits === s.replace(/\s+/g, '')) {
    return { kind: 'mmsi', value: digits, valid: true };
  }
  if (s.length >= 2) {
    return { kind: 'name', value: s, valid: true };
  }
  return { kind: 'invalid', value: s, valid: false, error: 'Enter vessel name, 7-digit IMO, or 9-digit MMSI' };
}

function parseEtaMs(raw) {
  const s = String(raw || '').trim();
  const m = /([A-Z][a-z]{2})\s+(\d{1,2}),?\s+(\d{2}):(\d{2})/.exec(s);
  if (!m) return 0;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const mo = months.indexOf(m[1]);
  if (mo < 0) return 0;
  const now = new Date();
  let t = Date.UTC(now.getUTCFullYear(), mo, Number(m[2]), Number(m[3]), Number(m[4]));
  if (t < Date.now() - 60 * DAY) t = Date.UTC(now.getUTCFullYear() + 1, mo, Number(m[2]), Number(m[3]), Number(m[4]));
  return t;
}

export function formatAge(tsMs) {
  if (!tsMs) return 'unknown';
  const diff = Math.max(0, Date.now() - Number(tsMs));
  const mins = Math.round(diff / 60000);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(diff / HOUR);
  if (hrs < 48) return `${hrs}h ago`;
  return `${Math.round(diff / DAY)}d ago`;
}

export function formatCountdown(etaMs) {
  if (!etaMs) return '';
  const diff = Number(etaMs) - Date.now();
  if (diff <= 0) return 'Arrived / past ETA';
  const hrs = Math.round(diff / HOUR);
  if (hrs < 48) return `${hrs}h left`;
  const days = (diff / DAY).toFixed(1);
  return `${days}d left`;
}

function deriveStatus(navText, speedVal, aisAgeMs) {
  if (aisAgeMs && aisAgeMs > DAY) return 'AIS SILENT';
  const n = String(navText || '').toLowerCase();
  if (/moored|in port|berth|docked/.test(n)) return 'IN PORT';
  if (/anchor/.test(n)) return 'AT ANCHOR';
  if (/under ?way|engine|sailing/.test(n) || (Number(speedVal) > 0.5)) return 'UNDERWAY';
  return 'UNKNOWN';
}

function parseSearchResults(html) {
  const candidates = [];
  const rowRe = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let m;
  while ((m = rowRe.exec(html)) && candidates.length < 12) {
    const row = m[1];
    const linkM = /href="(\/vessels\/details\/(\d{7}))"[^>]*>([\s\S]*?)<\/a>/i.exec(row);
    if (!linkM) continue;
    const detailPath = linkM[1];
    const imo = linkM[2];
    const inner = linkM[3];
    const nameM = /class="slna"[^>]*>([\s\S]*?)<\/div>/i.exec(inner);
    const typeM = /class="slty"[^>]*>([\s\S]*?)<\/div>/i.exec(inner);
    const flagM = /title="([^"]+)"/i.exec(inner);
    const name = stripTags(nameM ? nameM[1] : inner);
    if (!name) continue;
    candidates.push({
      name,
      imo,
      mmsi: '',
      type: stripTags(typeM ? typeM[1] : 'Vessel'),
      flag: stripTags(flagM ? flagM[1] : ''),
      carrier: detectCarrier(name),
      detailPath,
      url: VF_BASE + detailPath,
      source: 'obscura:vesselfinder',
    });
  }
  return candidates;
}

function parseDetailPage(html, detailUrl, fallback = {}) {
  const text = stripTags(html);
  const titleM = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html);
  const name = stripTags(titleM ? titleM[1] : '') || fallback.name || 'Unknown Vessel';
  const imoM = /\bIMO\s*(?:number)?\s*[:#]?\s*(\d{7})\b/i.exec(text) || /\/details\/(\d{7})/i.exec(detailUrl || '');
  const mmsiM = /\bMMSI\s*[:#]?\s*(\d{9})\b/i.exec(text);
  const destM = /Destination\s+([A-Z0-9][A-Za-z0-9 ,./()-]{1,40}?)(?:\s+ETA|\s+Reported|\s+Last|\s+Course|\s+Speed|$)/i.exec(text);
  const etaM = /ETA\s*[:\-]?\s*([A-Z][a-z]{2}\s+\d{1,2},?\s+\d{2}:\d{2}(?:\s*UTC)?)/i.exec(text);
  const speedM = /Course\s*\/\s*Speed\s*[:\-]?\s*([\d.]+)\s*°?\s*\/\s*([\d.]+)\s*kn/i.exec(text);
  const posM = /Position\s*[:\-]?\s*([\d.]+\s*[NS]\s*\/?\s*[\d.]+\s*[EW])/i.exec(text);
  const navM = /Navigation\s+Status\s*([A-Za-z ]{3,30})/i.exec(text);
  const flagM = /Flag\s+([A-Za-z ]{2,30})/i.exec(text);
  const agoM = /(\d+)\s*(min|minute|minutes|hour|hours|hr|hrs|day|days)\s+ago/i.exec(text);

  let aisUpdatedAt = 0;
  if (agoM) {
    const n = Number(agoM[1]);
    const u = agoM[2].toLowerCase();
    const mult = u.startsWith('min') ? 60000 : (u.startsWith('h') ? HOUR : DAY);
    aisUpdatedAt = Date.now() - n * mult;
  }

  const imo = imoM ? imoM[1] : (fallback.imo || '');
  const mmsi = mmsiM ? mmsiM[1] : (fallback.mmsi || '');
  const speed = speedM ? `${speedM[2]} kn` : '';
  const course = speedM ? `${speedM[1]}°` : '';
  const etaText = etaM ? etaM[1] : '';
  const etaMs = etaText ? parseEtaMs(etaText) : 0;
  const navStatus = navM ? stripTags(navM[1]) : '';
  const destination = destM ? stripTags(destM[1]) : '';
  const position = posM ? stripTags(posM[1]) : '';
  const aisAgeMs = aisUpdatedAt ? (Date.now() - aisUpdatedAt) : 0;
  const status = deriveStatus(navStatus, speedM ? speedM[2] : 0, aisAgeMs);

  const mapUrl = imo
    ? `https://www.vesselfinder.com/vessels/details/${imo}`
    : (detailUrl || `https://www.vesselfinder.com/vessels?name=${encodeURIComponent(name)}`);

  return {
    name,
    imo,
    mmsi,
    flag: flagM ? stripTags(flagM[1]) : (fallback.flag || ''),
    type: fallback.type || 'Vessel',
    carrier: detectCarrier(name),
    status,
    navStatus,
    position,
    speed,
    course,
    destination,
    etaText,
    etaMs,
    etaNote: 'declared ETA, not guaranteed',
    etaCountdown: formatCountdown(etaMs),
    aisUpdatedAt,
    aisAgeText: aisUpdatedAt ? formatAge(aisUpdatedAt) : 'unknown',
    source: 'obscura:vesselfinder',
    mapUrl,
    checkedAt: Date.now(),
  };
}

export async function searchVessels(query) {
  const v = validateVesselIdentifier(query);
  if (!v.valid) return { ok: false, error: v.error, candidates: [] };
  try {
    if (v.kind === 'imo') {
      const detailPath = `/vessels/details/${v.value}`;
      const html = await vfFetchHtml(detailPath);
      const data = parseDetailPage(html, VF_BASE + detailPath, { imo: v.value });
      return { ok: true, query: v.value, kind: 'imo', candidates: [data] };
    }
    const html = await vfFetchHtml(`/vessels?name=${encodeURIComponent(v.value)}`);
    const candidates = parseSearchResults(html);
    return { ok: true, query: v.value, kind: v.kind, candidates };
  } catch (e) {
    return { ok: false, error: e.message || 'Obscura vessel search failed', candidates: [] };
  }
}

export async function lookupVessel({ query = '', imo = '', mmsi = '', detailPath = '' } = {}) {
  try {
    const cleanImo = String(imo || '').replace(/\D/g, '');
    if (/^\d{7}$/.test(cleanImo)) {
      const pathToUse = `/vessels/details/${cleanImo}`;
      const html = await vfFetchHtml(pathToUse);
      return { ok: true, vessel: parseDetailPage(html, VF_BASE + pathToUse, { imo: cleanImo, mmsi }) };
    }
    if (detailPath) {
      const html = await vfFetchHtml(detailPath);
      return { ok: true, vessel: parseDetailPage(html, VF_BASE + detailPath, { mmsi }) };
    }
    const s = await searchVessels(query || mmsi || imo);
    if (!s.ok) return { ok: false, error: s.error };
    if (!s.candidates.length) return { ok: false, error: `No vessel found for "${query || mmsi || imo}"` };
    if (s.candidates.length > 1 && s.kind === 'name') {
      return { ok: true, ambiguous: true, candidates: s.candidates };
    }
    const pick = s.candidates[0];
    if (pick.detailPath) {
      const html = await vfFetchHtml(pick.detailPath);
      return { ok: true, vessel: parseDetailPage(html, pick.url, pick) };
    }
    return { ok: true, vessel: pick };
  } catch (e) {
    return { ok: false, error: e.message || 'Vessel lookup failed' };
  }
}

export function listWatches() {
  return readWatches().sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0));
}

export function findWatchByQuery(q) {
  const s = String(q || '').trim().toLowerCase();
  if (!s) return null;
  const rows = readWatches();
  return rows.find((w) =>
    (w.blNo && String(w.blNo).toLowerCase() === s) ||
    (w.imo && String(w.imo) === s) ||
    (w.mmsi && String(w.mmsi) === s) ||
    (w.name && String(w.name).toLowerCase().includes(s)) ||
    (w.id && String(w.id) === s)
  ) || null;
}

export async function addOrStartWatch(input = {}) {
  const query = String(input.query || input.name || input.imo || input.mmsi || '').trim();
  const imo = String(input.imo || '').replace(/\D/g, '');
  const mmsi = String(input.mmsi || '').replace(/\D/g, '');
  if (!query && !imo && !mmsi) {
    return { ok: false, error: 'Enter vessel name, 7-digit IMO, or 9-digit MMSI' };
  }
  if (imo && !/^\d{7}$/.test(imo)) return { ok: false, error: 'IMO must be exactly 7 digits' };
  if (mmsi && !/^\d{9}$/.test(mmsi)) return { ok: false, error: 'MMSI must be exactly 9 digits' };

  const res = await lookupVessel({ query, imo, mmsi, detailPath: input.detailPath || '' });
  if (!res.ok) return res;
  if (res.ambiguous) return res;

  const v = res.vessel;
  const now = Date.now();
  const rows = readWatches();
  const blNo = String(input.blNo || '').trim();
  const existingIdx = rows.findIndex((w) =>
    (v.imo && w.imo === v.imo && (!blNo || w.blNo === blNo)) ||
    (blNo && w.blNo && w.blNo.toLowerCase() === blNo.toLowerCase())
  );

  const intervalHours = [1, 6, 12].includes(Number(input.intervalHours)) ? Number(input.intervalHours) : 6;
  const base = existingIdx >= 0 ? rows[existingIdx] : {
    id: 'vw_' + now.toString(36) + '_' + Math.random().toString(36).slice(2, 6),
    createdAt: now,
    history: [],
    lastAlerts: {},
  };

  const watch = {
    ...base,
    name: v.name || input.name || query,
    imo: v.imo || imo,
    mmsi: v.mmsi || mmsi,
    flag: v.flag || '',
    type: v.type || 'Vessel',
    carrier: v.carrier || '',
    blNo: blNo || base.blNo || '',
    container: String(input.container || base.container || '').trim(),
    destinationPort: String(input.destinationPort || base.destinationPort || v.destination || '').trim(),
    source: input.source === 'BL' ? 'BL' : 'MANUAL',
    alertEnabled: input.alertEnabled !== false,
    shareInGroup: Boolean(input.shareInGroup),
    intervalHours,
    active: true,
    latest: v,
    lastCheckedAt: now,
    updatedAt: now,
    history: [
      { at: now, status: v.status, position: v.position, speed: v.speed, destination: v.destination, etaText: v.etaText },
      ...(Array.isArray(base.history) ? base.history : []),
    ].slice(0, 30),
  };

  if (existingIdx >= 0) rows[existingIdx] = watch;
  else rows.unshift(watch);
  writeWatches(rows);
  return { ok: true, watch };
}

export function stopWatch(idOrQuery) {
  const rows = readWatches();
  const q = String(idOrQuery || '').trim().toLowerCase();
  const idx = rows.findIndex((w) =>
    w.id === idOrQuery ||
    (w.blNo && w.blNo.toLowerCase() === q) ||
    (w.imo && w.imo === q) ||
    (w.mmsi && w.mmsi === q) ||
    (w.name && w.name.toLowerCase().includes(q))
  );
  if (idx < 0) return { ok: false, error: 'Watch not found' };
  rows[idx].active = false;
  rows[idx].updatedAt = Date.now();
  writeWatches(rows);
  return { ok: true, watch: rows[idx] };
}

export function deleteWatch(id) {
  const rows = readWatches();
  const next = rows.filter((w) => w.id !== id);
  if (next.length === rows.length) return { ok: false, error: 'Watch not found' };
  writeWatches(next);
  return { ok: true, deleted: id };
}

function maybeTriggerAlert(watch, prev, next) {
  if (!watch.alertEnabled || typeof alertCallback !== 'function') return;
  const now = Date.now();
  watch.lastAlerts = watch.lastAlerts || {};
  const canSend = (kind) => (now - Number(watch.lastAlerts[kind] || 0)) > ALERT_COOLDOWN_MS;
  const emit = (kind, msg) => {
    watch.lastAlerts[kind] = now;
    try { alertCallback(watch, kind, msg); } catch {}
  };

  if (prev && prev.etaMs && next.etaMs && Math.abs(next.etaMs - prev.etaMs) > 12 * HOUR && canSend('eta_shift')) {
    emit('eta_shift', `⚠️ *ETA Changed (>12h)* — ${watch.name}${watch.blNo ? ` (BL ${watch.blNo})` : ''}\nOld: ${prev.etaText}\nNew: ${next.etaText} (declared ETA, not guaranteed)`);
  }
  if (next.status === 'IN PORT' && (!prev || prev.status !== 'IN PORT') && canSend('arrival')) {
    emit('arrival', `✅ *Vessel In Port* — ${watch.name}${watch.blNo ? ` (BL ${watch.blNo})` : ''}\nDest: ${next.destination || watch.destinationPort || '—'}`);
    watch.arrivedAt = watch.arrivedAt || now;
  }
  if (next.status === 'AIS SILENT' && (!prev || prev.status !== 'AIS SILENT') && canSend('ais_silent')) {
    emit('ais_silent', `⚠️ *AIS Silent (>24h)* — ${watch.name}${watch.blNo ? ` (BL ${watch.blNo})` : ''}\nLast signal: ${next.aisAgeText}`);
  }
  if (prev && prev.destination && next.destination && prev.destination.toLowerCase() !== next.destination.toLowerCase() && canSend('dest_change')) {
    emit('dest_change', `⚠️ *Destination Changed* — ${watch.name}${watch.blNo ? ` (BL ${watch.blNo})` : ''}\n${prev.destination} → ${next.destination}`);
  }
}

export async function refreshWatch(id) {
  const rows = readWatches();
  const idx = rows.findIndex((w) => w.id === id);
  if (idx < 0) return { ok: false, error: 'Watch not found' };
  const w = rows[idx];
  const prev = w.latest || null;
  const res = await lookupVessel({ query: w.name, imo: w.imo, mmsi: w.mmsi });
  if (!res.ok || !res.vessel) return { ok: false, error: res.error || 'Refresh failed' };
  const v = res.vessel;
  const now = Date.now();
  w.latest = v;
  w.lastCheckedAt = now;
  w.updatedAt = now;
  w.history = [
    { at: now, status: v.status, position: v.position, speed: v.speed, destination: v.destination, etaText: v.etaText },
    ...(Array.isArray(w.history) ? w.history : []),
  ].slice(0, 30);
  maybeTriggerAlert(w, prev, v);
  // Stop automatically 24h after arrival
  if (w.arrivedAt && now - w.arrivedAt > DAY) w.active = false;
  rows[idx] = w;
  writeWatches(rows);
  return { ok: true, watch: w };
}

export function formatVesselCard(v, watch = null) {
  const chip = v.status === 'UNDERWAY' ? '🟢 UNDERWAY'
    : v.status === 'IN PORT' ? '🏁 IN PORT'
    : v.status === 'AT ANCHOR' ? '🟡 AT ANCHOR'
    : v.status === 'AIS SILENT' ? '🔴 AIS SILENT'
    : '⚪ UNKNOWN';
  const lines = [
    `🚢 *${v.name}*${v.carrier ? ` (${v.carrier})` : ''}`,
    `Status: ${chip}` + (watch && watch.source ? ` · Source: ${watch.source}` : ''),
    watch && watch.blNo ? `BL: ${watch.blNo}` + (watch.container ? ` · ${watch.container}` : '') : '',
    (v.imo || v.mmsi) ? `IMO: ${v.imo || '—'} · MMSI: ${v.mmsi || '—'}` : '',
    v.position ? `Position: ${v.position}` : '',
    (v.speed || v.course) ? `Speed/Course: ${v.speed || '—'} / ${v.course || '—'}` : '',
    v.destination ? `Destination: ${v.destination}` : '',
    v.etaText ? `ETA: ${v.etaText} (${v.etaCountdown || ''}) — _declared ETA, not guaranteed_` : '',
    `AIS age: ${v.aisAgeText || 'unknown'} · via Obscura`,
    v.mapUrl ? `Map: ${v.mapUrl}` : '',
  ].filter(Boolean);
  return lines.join('\n');
}

export function startVesselWatchScheduler(onAlert) {
  if (typeof onAlert === 'function') alertCallback = onAlert;
  if (watchTimer) return;
  watchTimer = setInterval(async () => {
    if (watchBusy) return;
    watchBusy = true;
    try {
      const now = Date.now();
      const rows = readWatches();
      for (const w of rows) {
        if (!w.active) continue;
        const etaMs = w.latest && w.latest.etaMs ? Number(w.latest.etaMs) : 0;
        const effHours = (etaMs && etaMs - now < 48 * HOUR && etaMs > now) ? 1 : (Number(w.intervalHours) || 6);
        if (now - Number(w.lastCheckedAt || 0) >= effHours * HOUR) {
          await refreshWatch(w.id).catch(() => {});
        }
      }
    } finally {
      watchBusy = false;
    }
  }, 15 * 60000);
}

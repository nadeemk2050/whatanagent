// ============================================================================
// 🏷 FIXED APP NAMES — the workshop's names, readable without Firestore
// ============================================================================
// The Workshop stores each website's two app names (agentName, otName) in
// Firestore. Serving a manifest or a PWA shell happens on every install, so the
// name must be available synchronously and must not cost a network round trip.
//
// This module keeps a small JSON mirror on the VPS:
//
//   data/app-names.json
//   { "brandloversofficialpk.com": { "agentName": "BRANDSAI AGENT",
//                                    "otName": "BRANDSACC", "updatedAt": "…" } }
//
// The Workshop writes it whenever "Save names" is pressed, and every manifest,
// icon and shell reads it. The file is re-read when its mtime changes, so a name
// saved from another process (or edited by hand) is picked up without a restart.
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normaliseSite } from './pwaProfile.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FILE = process.env.APP_NAMES_FILE || path.join(__dirname, 'data', 'app-names.json');

let cache = null;          // parsed file contents
let cachedMtime = -1;      // mtime the cache was built from

function readFile() {
  let mtime = -1;
  try {
    mtime = fs.statSync(FILE).mtimeMs;
  } catch (e) {
    return { data: {}, mtime: -1 };
  }
  if (cache && mtime === cachedMtime) return { data: cache, mtime };
  try {
    const parsed = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    cache = parsed && typeof parsed === 'object' ? parsed : {};
  } catch (e) {
    // A half-written or hand-broken file must never break a manifest request.
    console.warn('[APP NAMES] ignoring unreadable ' + FILE + ': ' + e.message);
    cache = {};
  }
  cachedMtime = mtime;
  return { data: cache, mtime };
}

/** Both fixed names for one website. Never throws; missing values are ''. */
export function namesFor(site) {
  const key = normaliseSite(site);
  if (!key) return { agentName: '', otName: '' };
  const { data } = readFile();
  const hit = data[key] || {};
  return {
    agentName: String(hit.agentName || '').trim(),
    otName: String(hit.otName || '').trim(),
  };
}

/**
 * Merge and persist the names for one site. Only the provided fields change, so
 * saving the agent name never silently clears the OTACCOUNT name.
 */
export function saveNames(site, patch = {}) {
  const key = normaliseSite(site);
  if (!key) throw new Error('a website key is required');
  const { data } = readFile();
  const prev = data[key] || {};
  const next = {
    ...prev,
    ...(patch.agentName === undefined ? {} : { agentName: String(patch.agentName || '').trim().slice(0, 60) }),
    ...(patch.otName === undefined ? {} : { otName: String(patch.otName || '').trim().slice(0, 60) }),
    updatedAt: new Date().toISOString(),
  };
  const all = { ...data, [key]: next };
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(all, null, 2), 'utf8');
  fs.renameSync(tmp, FILE);      // atomic: a reader never sees a partial file
  cache = all;
  try { cachedMtime = fs.statSync(FILE).mtimeMs; } catch (e) { cachedMtime = -1; }
  return next;
}

/** Every stored name, for diagnostics and the workshop sync. */
export function allNames() {
  const { data } = readFile();
  return { ...data };
}

/**
 * Replace several sites' names in one write. Used at boot to seed the mirror from
 * the Workshop, so a freshly deployed VPS serves the right names immediately
 * instead of waiting for someone to press "Save names".
 */
export function saveMany(map = {}) {
  const { data } = readFile();
  const next = { ...data };
  let changed = 0;
  const now = new Date().toISOString();
  for (const [rawKey, value] of Object.entries(map)) {
    const key = normaliseSite(rawKey);
    if (!key || !value) continue;
    const prev = next[key] || {};
    const agentName = String(value.agentName || prev.agentName || "").trim().slice(0, 60);
    const otName = String(value.otName || prev.otName || "").trim().slice(0, 60);
    if (!agentName && !otName) continue;
    if (prev.agentName === agentName && prev.otName === otName) continue;
    next[key] = { ...prev, agentName, otName, updatedAt: now };
    changed++;
  }
  if (!changed) return 0;
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8');
  fs.renameSync(tmp, FILE);
  cache = next;
  try { cachedMtime = fs.statSync(FILE).mtimeMs; } catch (e) { cachedMtime = -1; }
  return changed;
}

export const NAMES_FILE = FILE;

#!/usr/bin/env node
// ============================================================================
// Split the merged cosmetics catalogue into per-website source files, restore
// highfy.pk after the 2 Dec brandspoint sync replaced the merged file, and seed
// the permanent sync history.
//
//   node scripts/catalog-split-sources.mjs            # dry run, prints the plan
//   node scripts/catalog-split-sources.mjs --apply    # writes the files
//
// Safe to re-run: products are de-duplicated by handle.
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = process.env.CATALOG_DATA_DIR || path.resolve('data/catalog');
const DATA_FILE = path.join(DATA_DIR, 'cosmetics.json');
const SOURCES_DIR = path.join(DATA_DIR, 'sources');
const HISTORY_FILE = path.join(DATA_DIR, 'history.json');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const APPLY = process.argv.includes('--apply');

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return fallback; }
}
function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value), 'utf8');
  fs.renameSync(tmp, file);
}
function stats(products) {
  return {
    products: products.length,
    variants: products.reduce((n, p) => n + (Number(p.variantCount) || 0), 0),
    images: products.reduce((n, p) => n + (Number(p.imageCount) || 0), 0),
  };
}

// ---- pick the merged backup (the largest cosmetics.json.bak-* file) --------
const mergedArg = (process.argv.find((a) => a.startsWith('--merged=')) || '').split('=')[1];
let mergedFile = mergedArg;
if (!mergedFile) {
  const candidates = fs.readdirSync(DATA_DIR)
    .filter((f) => /^cosmetics\.json\.bak-/.test(f))
    .map((f) => ({ f, size: fs.statSync(path.join(DATA_DIR, f)).size }))
    .sort((a, b) => b.size - a.size);
  mergedFile = candidates.length ? path.join(DATA_DIR, candidates[0].f) : null;
}
if (!mergedFile || !fs.existsSync(mergedFile)) {
  console.error('No merged backup found. Pass --merged=path/to/cosmetics.json.bak-...');
  process.exit(1);
}

const merged = readJson(mergedFile, null);
const current = readJson(DATA_FILE, null);
if (!merged || !Array.isArray(merged.products)) { console.error('Not a catalogue:', mergedFile); process.exit(1); }
if (!current || !Array.isArray(current.products)) { console.error('No active catalogue at', DATA_FILE); process.exit(1); }

const highfyBackup = merged.products.filter((p) => p.source === 'highfy.pk');
const brandCurrent = current.products
  .filter((p) => !p.source || p.source === 'brandspoint.ae')
  .map((p) => ({ ...p, source: 'brandspoint.ae', sourceUrl: p.sourceUrl || p.productUrl }));

// De-duplicate by handle; the newest brandspoint rows win.
const byHandle = new Map();
for (const p of [...brandCurrent, ...highfyBackup]) {
  if (p && p.handle && !byHandle.has(p.handle)) byHandle.set(p.handle, p);
}
const all = [...byHandle.values()].sort((a, b) => String(a.title || '').localeCompare(String(b.title || '')));

const brand = all.filter((p) => p.source === 'brandspoint.ae');
const highfy = all.filter((p) => p.source === 'highfy.pk');
const brandStats = stats(brand);
const highfyStats = stats(highfy);
const allStats = stats(all);

const brandFetchedAt = (current.meta && current.meta.fetchedAt) || '2026-12-02T10:48:58.541Z';
const highfyFetchedAt = (merged.meta && merged.meta.sources && merged.meta.sources['highfy.pk'] && merged.meta.sources['highfy.pk'].at) || '2026-11-29T13:00:14.045Z';
const brandFirstAt = '2026-11-29T11:58:57.569Z';
const brandCollections = Array.isArray(current.collections) ? current.collections.length : 66;

const sources = {
  'brandspoint.ae': {
    key: 'brandspoint.ae',
    ...brandStats,
    currency: 'AED',
    collectionCount: brandCollections,
    firstFetchedAt: brandFirstAt,
    lastFetchedAt: brandFetchedAt,
  },
  'highfy.pk': {
    key: 'highfy.pk',
    ...highfyStats,
    currency: 'PKR',
    collectionCount: 0,
    firstFetchedAt: highfyFetchedAt,
    lastFetchedAt: highfyFetchedAt,
    imported: highfyStats.products,
    note: 'Competitor catalogue, reference only — replace photography before publishing.',
  },
};

const meta = {
  locale: 'en',
  fetchedAt: brandFetchedAt,
  productCount: allStats.products,
  variantCount: allStats.variants,
  imageCount: allStats.images,
  collectionCount: brandCollections,
  apiVersion: (current.meta && current.meta.apiVersion) || '2024-04',
  sources,
  lastSync: { source: 'brandspoint.ae', at: brandFetchedAt, products: brandStats.products },
};

const now = new Date().toISOString();
const history = {
  entries: [
    {
      id: 'restore-' + Date.now().toString(36),
      at: now,
      action: 'restore',
      source: 'highfy.pk',
      triggeredBy: 'repair',
      startedAt: now,
      finishedAt: now,
      status: 'success',
      products: highfyStats.products,
      variants: highfyStats.variants,
      images: highfyStats.images,
      totalProducts: allStats.products,
      note: `Restored from ${path.basename(mergedFile)} after the brandspoint sync replaced the merged catalogue.`,
    },
    {
      id: 'sync-2026-12-02',
      at: brandFetchedAt,
      action: 'sync',
      source: 'brandspoint.ae',
      triggeredBy: 'dashboard',
      startedAt: brandFetchedAt,
      finishedAt: brandFetchedAt,
      status: 'success',
      products: brandStats.products,
      variants: brandStats.variants,
      images: brandStats.images,
      collections: brandCollections,
      totalProducts: brandStats.products,
      note: 'Before multi-source storage: this run replaced the merged file (highfy.pk was restored from backup).',
    },
    {
      id: 'import-2026-11-29',
      at: highfyFetchedAt,
      action: 'import',
      source: 'highfy.pk',
      triggeredBy: 'script',
      startedAt: highfyFetchedAt,
      finishedAt: highfyFetchedAt,
      status: 'success',
      products: highfyStats.products,
      variants: highfyStats.variants,
      images: highfyStats.images,
      totalProducts: allStats.products,
      note: 'Imported from the highfy.pk raw feed (highfy-import-report.json).',
    },
    {
      id: 'sync-2026-11-29',
      at: brandFirstAt,
      action: 'sync',
      source: 'brandspoint.ae',
      triggeredBy: 'dashboard',
      startedAt: brandFirstAt,
      finishedAt: brandFirstAt,
      status: 'success',
      products: 695,
      variants: 736,
      images: 3084,
      collections: brandCollections,
      totalProducts: 695,
      note: 'Initial Shopify sync into the catalogue.',
    },
  ],
};

console.log('merged backup :', mergedFile);
console.log('active file   :', DATA_FILE);
console.log('brandspoint   :', brandStats);
console.log('highfy.pk     :', highfyStats);
console.log('merged total  :', allStats);
console.log('history       :', history.entries.length, 'entries');

if (!APPLY) {
  console.log('\nDry run. Re-run with --apply to write sources/, cosmetics.json and history.json.');
  process.exit(0);
}

// Backup the current merged file before replacing it.
fs.mkdirSync(BACKUP_DIR, { recursive: true });
const stamp = now.replace(/[:.]/g, '-');
fs.copyFileSync(DATA_FILE, path.join(BACKUP_DIR, `cosmetics-pre-restore-${stamp}.json`));

writeJson(path.join(SOURCES_DIR, 'brandspoint.ae.json'), {
  meta: { source: 'brandspoint.ae', ...brandStats, currency: 'AED', fetchedAt: brandFetchedAt, collectionCount: brandCollections },
  products: brand,
});
writeJson(path.join(SOURCES_DIR, 'highfy.pk.json'), {
  meta: { source: 'highfy.pk', ...highfyStats, currency: 'PKR', fetchedAt: highfyFetchedAt, note: sources['highfy.pk'].note },
  products: highfy,
});
writeJson(DATA_FILE, { meta, products: all, collections: current.collections || [] });
writeJson(HISTORY_FILE, history);

console.log('\nWritten. Restart the app so the catalogue cache reloads.');

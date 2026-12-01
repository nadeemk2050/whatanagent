// Find the theme the workflow should push into, and any duplicate copies to remove.
//
// `shopify theme push --unpublished --theme <name>` creates a NEW theme every run, so
// repeated pushes piled up copies. This resolves a single stable target instead:
// if a theme with the name already exists (unpublished), reuse its id so the next push
// updates it in place.
//
//   node scripts/theme-target.mjs <store> <theme-name>
//
// Prints JSON: { "id": "<id or empty>", "duplicates": ["<id>", ...] }
// Never deletes anything itself; the caller decides.

import { execSync } from 'node:child_process';

const store = process.argv[2];
const name = process.argv[3];
if (!store || !name) {
  console.error('usage: node scripts/theme-target.mjs <store> <theme-name>');
  process.exit(1);
}

function listThemes() {
  try {
    const out = execSync(`shopify theme list --store ${store} --json`, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 20 * 1024 * 1024
    });
    const start = out.indexOf('[');
    if (start === -1) return [];
    return JSON.parse(out.slice(start));
  } catch (err) {
    console.error(`theme list failed: ${String(err.message || err).slice(0, 200)}`);
    return [];
  }
}

const themes = listThemes();
if (!themes.length) {
  console.log(JSON.stringify({ id: '', duplicates: [], note: 'theme list unavailable' }));
  process.exit(0);
}

// Field names have varied across CLI versions; accept the common spellings.
const themeName = (t) => t.name ?? t.title ?? '';
const themeId = (t) => String(t.id ?? '');
const themeRole = (t) => String(t.role ?? t.role_name ?? '').toLowerCase();
const themeUpdated = (t) => String(t.updated_at ?? t.updatedAt ?? '');

const matches = themes
  .filter((t) => themeName(t) === name && themeRole(t) !== 'main' && themeRole(t) !== 'live')
  .sort((a, b) => themeUpdated(b).localeCompare(themeUpdated(a)));

const [newest, ...older] = matches;
console.log(JSON.stringify({
  id: newest ? themeId(newest) : '',
  duplicates: older.map(themeId).filter(Boolean),
  found: matches.length
}));

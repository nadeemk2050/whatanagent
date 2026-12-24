// Brand Lovers PK — update logo, favicon, OG image & mobile icon across the live theme.
//
// 1. Copies the new enhanced logo assets from theme-kit/assets/ into theme/assets/:
//    - assets/brand-lovers-logo.png  (trimmed transparent header logo, 800x470)
//    - assets/logo.png               (1200x630 white-bg OG/social/schema logo)
//    - assets/favicon.png            (256x256 square BL monogram favicon)
//    - assets/icon-for-mobile.png    (512x512 square BL monogram Apple/mobile icon)
//
// 2. Patches snippets/brandlovers-fast-header.liquid so the header always renders
//    {{ 'brand-lovers-logo.png' | asset_url }} (no stale shop.brand.logo/files URL).
//
// 3. Patches snippets/brandlovers-seo-schema.liquid so Organization.logo points to
//    https:{{ 'logo.png' | asset_url }}.
//
// 4. Scans all theme .liquid files for any remaining references to Brand_Lovers_logo
//    and replaces them with {{ 'brand-lovers-logo.png' | asset_url }}.
//
// Usage (inside GitHub Actions after `shopify theme pull`):
//   node scripts/brandlovers-update-logo.mjs theme
//
// Prints CHANGED_FILES=<comma separated> for `shopify theme push --only`.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const SRC_ASSETS = path.join(ROOT, 'theme-kit', 'assets');
const themeDir = process.argv[2] || 'theme';
const changed = new Set();

const ASSET_FILES = [
  'brand-lovers-logo.png',
  'logo.png',
  'favicon.png',
  'icon-for-mobile.png'
];

// 1. Copy asset files into pulled theme/assets/
const destAssets = path.join(themeDir, 'assets');
fs.mkdirSync(destAssets, { recursive: true });
for (const file of ASSET_FILES) {
  const src = path.join(SRC_ASSETS, file);
  if (!fs.existsSync(src)) {
    throw new Error(`Missing source logo asset: ${src}`);
  }
  const dest = path.join(destAssets, file);
  fs.copyFileSync(src, dest);
  changed.add(`assets/${file}`);
  console.log(`Copied assets/${file}`);
}

// 2. Patch snippets/brandlovers-fast-header.liquid
const headerPath = path.join(themeDir, 'snippets', 'brandlovers-fast-header.liquid');
if (fs.existsSync(headerPath)) {
  const orig = fs.readFileSync(headerPath, 'utf8');
  const brandBlockRe = /<a class="bl-fast-brand" href="\/" aria-label="Brand Lovers home">[\s\S]*?<\/a>/;
  const replacement = `<a class="bl-fast-brand" href="/" aria-label="Brand Lovers home">\n        <img src="{{ 'brand-lovers-logo.png' | asset_url }}" alt="{{ shop.name | escape }}" width="100" height="58" loading="eager">\n      </a>`;
  let next = orig;
  if (brandBlockRe.test(next)) {
    next = next.replace(brandBlockRe, replacement);
  }
  if (next !== orig) {
    fs.writeFileSync(headerPath, next, 'utf8');
    changed.add('snippets/brandlovers-fast-header.liquid');
    console.log('Updated snippets/brandlovers-fast-header.liquid');
  } else {
    console.log('No change needed in snippets/brandlovers-fast-header.liquid');
  }
} else {
  console.log('WARNING: snippets/brandlovers-fast-header.liquid not found in theme');
}

// 3. Patch snippets/brandlovers-seo-schema.liquid
const schemaPath = path.join(themeDir, 'snippets', 'brandlovers-seo-schema.liquid');
if (fs.existsSync(schemaPath)) {
  const orig = fs.readFileSync(schemaPath, 'utf8');
  let next = orig.replace(
    /"logo"\s*:\s*"https?:\/\/brandloversofficialpk\.com\/cdn\/shop\/files\/Brand_Lovers_logo\.png[^"]*"/g,
    '"logo": "https:{{ \'logo.png\' | asset_url }}"'
  );
  if (next !== orig) {
    fs.writeFileSync(schemaPath, next, 'utf8');
    changed.add('snippets/brandlovers-seo-schema.liquid');
    console.log('Updated snippets/brandlovers-seo-schema.liquid');
  } else {
    console.log('No change needed in snippets/brandlovers-seo-schema.liquid');
  }
}

// 4. Scan all .liquid files for any other hardcoded Brand_Lovers_logo URLs
function walk(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

const oldLogoUrlRe = /(?:https?:)?\/\/brandloversofficialpk\.com\/cdn\/shop\/files\/Brand_Lovers_logo\.png(?:\?v=\d+)?/gi;
for (const file of walk(themeDir)) {
  if (!/\.(liquid|json)$/i.test(file)) continue;
  const rel = path.relative(themeDir, file).replace(/\\/g, '/');
  if (rel === 'snippets/brandlovers-seo-schema.liquid' || rel === 'snippets/brandlovers-fast-header.liquid') continue;
  const text = fs.readFileSync(file, 'utf8');
  if (!oldLogoUrlRe.test(text)) continue;
  oldLogoUrlRe.lastIndex = 0;
  if (/\.liquid$/i.test(file)) {
    const next = text.replace(oldLogoUrlRe, "{{ 'brand-lovers-logo.png' | asset_url }}");
    if (next !== text) {
      fs.writeFileSync(file, next, 'utf8');
      changed.add(rel);
      console.log(`Replaced old logo URL in ${rel}`);
    }
  } else {
    console.log(`NOTE: old logo URL found in JSON file ${rel} (left untouched for safety)`);
  }
}

// Also log any reference to old Brand_Lovers_logo string remaining
for (const file of walk(themeDir)) {
  if (!/\.(liquid|json|css|js)$/i.test(file)) continue;
  const text = fs.readFileSync(file, 'utf8');
  if (/Brand_Lovers_logo/i.test(text)) {
    console.log(`REMAINING_REF: ${path.relative(themeDir, file).replace(/\\/g, '/')}`);
  }
}

console.log('CHANGED_FILES=' + [...changed].join(','));

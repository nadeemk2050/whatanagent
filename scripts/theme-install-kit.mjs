// Brand Lovers PK — install the theme snippets into a pulled theme copy.
//
// Runs inside the theme-push workflow, after `shopify theme pull`. Copies the snippets
// from theme-kit/ into the theme's snippets/ directory and renders them just before
// </body> in layout/theme.liquid.
//
// Idempotent: running it twice does not add the render lines twice.
//
//   node scripts/theme-install-kit.mjs <theme-dir>

import fs from 'node:fs';
import path from 'node:path';

const themeDir = process.argv[2];
if (!themeDir) {
  console.error('usage: node scripts/theme-install-kit.mjs <theme-dir>');
  process.exit(1);
}

const SNIPPETS = ['brandlovers-mobile', 'brandlovers-seo-schema'];
const KIT_DIR = path.join(process.cwd(), 'theme-kit');
const snippetsDir = path.join(themeDir, 'snippets');
const layoutFile = path.join(themeDir, 'layout', 'theme.liquid');

if (!fs.existsSync(layoutFile)) {
  console.error(`layout/theme.liquid not found under ${themeDir}`);
  process.exit(1);
}
fs.mkdirSync(snippetsDir, { recursive: true });

// 1. copy snippets
for (const name of SNIPPETS) {
  const src = path.join(KIT_DIR, `${name}.liquid`);
  if (!fs.existsSync(src)) {
    console.error(`missing ${src}`);
    process.exit(1);
  }
  const dest = path.join(snippetsDir, `${name}.liquid`);
  fs.copyFileSync(src, dest);
  console.log(`copied ${name}.liquid (${fs.statSync(dest).size} bytes)`);
}

// 2. inject render tags
let layout = fs.readFileSync(layoutFile, 'utf8');
const original = layout;

const bodyClose = layout.lastIndexOf('</body>');
if (bodyClose === -1) {
  console.error('no </body> in layout/theme.liquid — cannot place the snippets');
  process.exit(1);
}

const added = [];
for (const name of SNIPPETS) {
  const already = new RegExp(`\\{%-?\\s*(?:render|include)\\s+['"]${name}['"]`, 'i').test(layout);
  if (already) {
    console.log(`render for ${name} already present — leaving it alone`);
    continue;
  }
  added.push(name);
}

if (added.length) {
  // Keep the existing indentation of the closing body tag for a tidy diff.
  const lineStart = layout.lastIndexOf('\n', bodyClose) + 1;
  const indent = layout.slice(lineStart, bodyClose).match(/^\s*/)[0];
  const block = added.map((n) => `${indent}{% render '${n}' %}\n`).join('');
  layout = layout.slice(0, lineStart) + block + layout.slice(lineStart);
  fs.writeFileSync(layoutFile, layout, 'utf8');
  console.log(`inserted render line(s): ${added.join(', ')}`);
  console.log(`layout/theme.liquid grew ${original.length} -> ${layout.length} chars`);
} else {
  console.log('nothing to insert');
}

// 3. warn about links the kit assumes exist
const kit = fs.readFileSync(path.join(KIT_DIR, 'brandlovers-mobile.liquid'), 'utf8');
const pages = [...kit.matchAll(/\/pages\/([a-z0-9\-_]+)/gi)].map((m) => m[1]);
for (const page of new Set(pages)) {
  const found = fs.existsSync(path.join(themeDir, 'templates', `page.${page}.liquid`))
    || fs.existsSync(path.join(themeDir, 'templates', `page.${page}.json`));
  console.log(`kit links to /pages/${page} — theme template ${found ? 'exists' : 'NOT FOUND (page must exist in admin)'}`);
}

console.log('done');

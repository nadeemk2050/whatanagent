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

// <head> for structured data (where search engines prefer it), <body> for the UI kit.
const PLACEMENT = {
  'brandlovers-mobile': '</body>',
  'brandlovers-seo-schema': '</head>'
};
const SNIPPETS = Object.keys(PLACEMENT);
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

// Insert one render line at a time so both anchor tags stay valid.
const done = [];
for (const name of SNIPPETS) {
  const already = new RegExp(`\\{%-?\\s*(?:render|include)\\s+['"]${name}['"]`, 'i').test(layout);
  if (already) {
    console.log(`render for ${name} already present — leaving it alone`);
    continue;
  }
  let anchor = PLACEMENT[name];
  let at = layout.lastIndexOf(anchor);
  if (at === -1 && anchor === '</head>') {
    console.log(`no ${anchor} in this theme — falling back to </body> for ${name}`);
    anchor = '</body>';
    at = layout.lastIndexOf(anchor);
  }
  if (at === -1) {
    console.error(`no ${anchor} in layout/theme.liquid — cannot place ${name}`);
    process.exit(1);
  }
  const lineStart = layout.lastIndexOf('\n', at) + 1;
  const indent = layout.slice(lineStart, at).match(/^\s*/)[0];
  layout = layout.slice(0, lineStart) + `${indent}{% render '${name}' %}\n` + layout.slice(lineStart);
  done.push(name);
}

if (done.length) {
  fs.writeFileSync(layoutFile, layout, 'utf8');
  console.log(`inserted render line(s): ${done.join(', ')}`);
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

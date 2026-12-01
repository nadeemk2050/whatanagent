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

// Reject the mistake that made the first push fail: a brace inside a Liquid output
// tag, e.g. {{ url | append: "/s?q={term}" }}. Liquid's parser breaks on it and the
// error only surfaces when the theme is already being pushed.
let braceError = false;
for (const name of SNIPPETS) {
  const body = fs.readFileSync(path.join(KIT_DIR, `${name}.liquid`), 'utf8');
  const matches = [...body.matchAll(/\{\{([\s\S]*?)\}\}/g)];
  for (const m of matches) {
    if (m[1].includes('{')) {
      const line = body.slice(0, m.index).split('\n').length;
      console.error(`LIQUID ERROR ${name}.liquid:${line} — brace inside an output tag: {{${m[1].trim().slice(0, 70)}}}`);
      braceError = true;
    }
  }
}
if (braceError) {
  console.error('fix the snippet before pushing; nothing was written to the theme');
  process.exit(1);
}
console.log('snippet check: no braces inside Liquid output tags');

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

// 3. Make the title suffix use the correct brand name.
// The theme does `{{ page_title }}{% unless page_title contains shop.name %} &ndash; {{ shop.name }}{% endunless %}`.
// Because shop.name is "brand lovers official" rather than "Brand Lovers PK", the guard
// never matched and every page carried both strings. Pointing the suffix at a fixed
// brand string fixes all pages without needing the shop settings changed.
const BRAND = 'Brand Lovers PK';
if (!/assign\s+bl_brand\s*=/.test(layout)) {
  const tIdx = layout.search(/<title[^>]*>/i);
  if (tIdx !== -1) {
    const lineStart = layout.lastIndexOf('\n', tIdx) + 1;
    const indent = layout.slice(lineStart, tIdx).match(/^\s*/)[0];
    layout = layout.slice(0, lineStart)
      + `${indent}{%- assign bl_brand = '${BRAND}' -%}\n`
      + layout.slice(lineStart);
    console.log(`declared bl_brand = "${BRAND}"`);
  } else {
    console.log('no <title> found — leaving the suffix alone');
  }
} else {
  console.log('bl_brand already declared — leaving it alone');
}

const beforeTitle = layout;
layout = layout.replace(
  /\{%-?\s*unless\s+page_title\s+contains\s+shop\.name\s*-?%\}([\s\S]{0,160}?)\{%-?\s*endunless\s*-?%\}/,
  (m) => m.replace(/shop\.name/g, 'bl_brand')
);
if (layout !== beforeTitle) {
  console.log('title suffix now uses bl_brand instead of shop.name');
} else if (!/unless\s+page_title\s+contains\s+bl_brand/.test(layout)) {
  console.log('no shop.name guard in the title block — nothing to change');
}

if (layout !== original) {
  fs.writeFileSync(layoutFile, layout, 'utf8');
  console.log(`layout/theme.liquid grew ${original.length} -> ${layout.length} chars`);
} else {
  console.log('layout/theme.liquid unchanged');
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

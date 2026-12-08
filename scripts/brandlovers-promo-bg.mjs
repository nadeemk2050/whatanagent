// Brand Lovers PK — remove the 1920x200 placeholder from the promo topbar.
//
// The live landing page renders:
//   <div class="d-none d-md-block promo_topbar ..." style="background-image : url(//via.placeholder.com/1920x200)">
//     Cash on Delivery is available in Karachi only.  [Shop Now]
//   </div>
//
// The grey placeholder image is the only background the bar has; its text is white,
// so simply deleting the image would hide the announcement. This script removes the
// placeholder background and gives the bar a matching solid grey instead.
//
// Runs inside the theme workflow after `shopify theme pull`:
//   node scripts/brandlovers-promo-bg.mjs theme
//
// Prints CHANGED_FILES=<comma separated> for the workflow. Exits non-zero when the
// placeholder is not found, so a theme is never pushed by accident.

import fs from 'node:fs';
import path from 'node:path';

const themeDir = process.argv[2] || 'theme';
const PLACEHOLDER = /(via\.placeholder\.com|placehold\.co|dummyimage\.com|placekitten\.com|lorempixel\.com)/i;
const BAR_COLOUR = '#cccccc'; // the placeholder service's own background — keeps the look

const snippetPath = path.join(themeDir, 'snippets', 'promo-topbar.liquid');
const settingsPath = path.join(themeDir, 'config', 'settings_data.json');
const changed = [];

function ensureBarColour(source) {
  if (/background-color\s*:/i.test(source)) return { source, added: false };
  const style = `<style>\n  .promo_topbar { background-color: ${BAR_COLOUR}; }\n</style>\n`;
  return { source: style + source, added: true };
}

function patchSnippet() {
  if (!fs.existsSync(snippetPath)) {
    console.log(`missing ${snippetPath}`);
    return false;
  }
  const before = fs.readFileSync(snippetPath, 'utf8');
  let removed = 0;
  let after = before.replace(/\s+style\s*=\s*"([^"]*)"/gi, (attr, css) => {
    if (/\bbackground-image\b/i.test(css) && PLACEHOLDER.test(css)) {
      removed += 1;
      return '';
    }
    return attr;
  });
  if (!removed) return false;

  const colour = ensureBarColour(after);
  after = colour.source;
  fs.writeFileSync(snippetPath, after);
  console.log(`promo-topbar.liquid: removed ${removed} placeholder background style(s)`);
  if (colour.added) console.log(`promo-topbar.liquid: added .promo_topbar { background-color: ${BAR_COLOUR}; }`);
  const divLine = after.split(/\r?\n/).find((line) => /<div\b[^>]*promo_topbar/i.test(line));
  if (divLine) console.log(`  now: ${divLine.trim().slice(0, 240)}`);
  return true;
}

function clearPlaceholderSettings() {
  if (!fs.existsSync(settingsPath)) return false;
  const before = fs.readFileSync(settingsPath, 'utf8');
  if (!PLACEHOLDER.test(before)) return false;

  let data;
  try {
    data = JSON.parse(before);
  } catch (error) {
    console.log(`settings_data.json could not be parsed: ${error.message}`);
    return false;
  }

  let cleared = 0;
  const walk = (node, trail) => {
    if (!node || typeof node !== 'object') return;
    for (const [key, value] of Object.entries(node)) {
      const where = trail ? `${trail}.${key}` : key;
      if (typeof value === 'string' && PLACEHOLDER.test(value)) {
        node[key] = '';
        cleared += 1;
        console.log(`settings_data.json: cleared ${where}`);
      } else if (value && typeof value === 'object' && typeof value.src === 'string' && PLACEHOLDER.test(value.src)) {
        node[key] = null;
        cleared += 1;
        console.log(`settings_data.json: cleared ${where} (image object)`);
      } else if (value && typeof value === 'object') {
        walk(value, where);
      }
    }
  };
  walk(data, '');

  if (!cleared) return false;
  fs.writeFileSync(settingsPath, JSON.stringify(data, null, 2) + '\n');
  return true;
}

if (patchSnippet()) changed.push('snippets/promo-topbar.liquid');

// The placeholder may live in a theme setting instead of the snippet. clear it and
// still give the bar a colour, otherwise its white text becomes invisible.
if (clearPlaceholderSettings()) {
  changed.push('config/settings_data.json');
  if (fs.existsSync(snippetPath)) {
    const colour = ensureBarColour(fs.readFileSync(snippetPath, 'utf8'));
    if (colour.added) {
      fs.writeFileSync(snippetPath, colour.source);
      if (!changed.includes('snippets/promo-topbar.liquid')) changed.push('snippets/promo-topbar.liquid');
      console.log(`promo-topbar.liquid: added .promo_topbar { background-color: ${BAR_COLOUR}; }`);
    }
  }
}

if (!changed.length) {
  console.error('No placeholder background found in snippets/promo-topbar.liquid or config/settings_data.json.');
  if (fs.existsSync(snippetPath)) {
    console.error('Relevant lines in snippets/promo-topbar.liquid:');
    fs.readFileSync(snippetPath, 'utf8').split(/\r?\n/).forEach((line, index) => {
      if (/promo_topbar|background|placeholder|style=/i.test(line)) {
        console.error(`  ${index + 1}: ${line.trim().slice(0, 240)}`);
      }
    });
  }
  process.exit(1);
}

console.log('CHANGED_FILES=' + changed.join(','));

// Brand Lovers PK — remove hidden legacy header/menu/popup blocks from layout/theme.liquid.
//
// `snippets/brandlovers-fast-header.liquid` already replaces the old header, promo bar,
// search overlay, minicart, mobile menu, and hides popup-cookie, popup-product-random,
// and menu-toolbar with `display: none !important;`. Removing those dead includes from
// `layout/theme.liquid` cuts HTML weight, duplicate images, and unused DOM/scripts
// without changing any visible UI or product/cart behavior.
//
// Usage:
//   node scripts/brandlovers-trim-layout.mjs <theme-dir>

import fs from 'node:fs';
import path from 'node:path';

const themeDir = process.argv[2] || 'theme';
const layoutPath = path.join(themeDir, 'layout', 'theme.liquid');

if (!fs.existsSync(layoutPath)) {
  console.error(`missing ${layoutPath}`);
  process.exit(1);
}

const before = fs.readFileSync(layoutPath, 'utf8');
let after = before;

// 1. Remove duplicate {% include 'social-meta-tags' %} (keep the first one in helpers).
let seenSocialMeta = false;
after = after.replace(/^[ \t]*\{%-?\s*include\s+['"]social-meta-tags['"]\s*-?%\}[ \t]*\r?\n/gm, (m) => {
  if (!seenSocialMeta) {
    seenSocialMeta = true;
    return m;
  }
  return '';
});

// 2. Remove hidden promo-topbar + legacy {% section 'header' %}.
after = after.replace(
  /^[ \t]*\{%-?\s*if\s+settings\.enable_promo_topbar\s*-?%\}\s*\r?\n[ \t]*\{%-?\s*include\s+['"]promo-topbar['"]\s*-?%\}\s*\r?\n[ \t]*\{%-?\s*endif\s*-?%\}\s*\r?\n/gm,
  ''
);
after = after.replace(/^[ \t]*\{%-?\s*section\s+['"]header['"]\s*-?%\}[ \t]*\r?\n/gm, '');

// 3. Remove hidden legacy overlays replaced by brandlovers-fast-header.liquid.
for (const snippet of ['search', 'minicart', 'menu_mobile', 'popup-login', 'popup-product-random']) {
  const re = new RegExp(`^[ \\t]*\\{%-?\\s*include\\s+['"]${snippet}['"]\\s*-?%\\}[ \\t]*\\r?\\n`, 'gm');
  after = after.replace(re, '');
}

// 4. Remove hidden popup-cookie and menu-toolbar blocks.
after = after.replace(
  /^[ \t]*\{%-?\s*if\s+settings\.ena_popup_cookie\s*-?%\}\s*\r?\n[ \t]*\{%-?\s*include\s+['"]popup-cookie['"]\s*-?%\}\s*\r?\n[ \t]*\{%-?\s*endif\s*-?%\}\s*\r?\n/gm,
  ''
);
after = after.replace(
  /^[ \t]*\{%-?\s*if\s+settings\.show_menu_toolbar\s*-?%\}\s*\r?\n[ \t]*\{%-?\s*include\s+['"]menu-toolbar['"]\s*-?%\}\s*\r?\n[ \t]*\{%-?\s*endif\s*-?%\}\s*\r?\n/gm,
  ''
);

// 5. Remove dead non-product scroll handler that only repositions .popup_random_prod / .popup-cookie / .menu_toolbar.
after = after.replace(
  /^[ \t]*\{%-?\s*unless\s+template\s+contains\s+['"]product['"]\s*-?%\}\s*\r?\n\s*<script>[\s\S]*?popup_random_prod[\s\S]*?<\/script>\s*\r?\n[ \t]*\{%-?\s*endunless\s*-?%\}\s*\r?\n/gm,
  ''
);

// 6. Make non-critical CSS non-render-blocking (matching jquery.fancybox.min.css pattern).
after = after.replace(
  /^[ \t]*\{\{\s*'animate\.min\.css'\s*\|\s*asset_url\s*\|\s*stylesheet_tag\s*\}\}[ \t]*$/gm,
  `  <link rel="stylesheet" href="{{ 'animate.min.css' | asset_url }}" media="print" onload="this.media='all'">`
);
after = after.replace(
  /^[ \t]*<link\s+rel="stylesheet"\s+href="https:\/\/maxcdn\.bootstrapcdn\.com\/font-awesome\/4\.7\.0\/css\/font-awesome\.min\.css">[ \t]*$/gm,
  `  <link rel="stylesheet" href="https://maxcdn.bootstrapcdn.com/font-awesome/4.7.0/css/font-awesome.min.css" media="print" onload="this.media='all'">\n  <noscript><link rel="stylesheet" href="https://maxcdn.bootstrapcdn.com/font-awesome/4.7.0/css/font-awesome.min.css"></noscript>`
);

// 7. Defer non-blocking scripts so HTML parsing and first paint are not blocked.
after = after.replace(
  /<script\s+src="https:\/\/kit\.fontawesome\.com\/fd1fcd60ac\.js"\s+crossorigin="anonymous"><\/script>/g,
  `<script src="https://kit.fontawesome.com/fd1fcd60ac.js" crossorigin="anonymous" defer></script>`
);
after = after.replace(
  /^[ \t]*\{\{\s*'lazysizes\.min\.js'\s*\|\s*asset_url\s*\|\s*script_tag\s*\}\}[ \t]*$/gm,
  `  <script src="{{ 'lazysizes.min.js' | asset_url }}" async></script>`
);

const deferAssets = [
  'bootstrap.bundle.min.js',
  'slick.min.js',
  'instafeed.min.js',
  'jquery.fancybox.min.js',
  'engo-plugins.js',
  'quickview.js',
  'collection.js',
  'engo-scripts.js'
];
for (const asset of deferAssets) {
  const esc = asset.replace(/\./g, '\\.');
  const re = new RegExp(`^[ \\t]*\\{\\{\\s*'${esc}'\\s*\\|\\s*asset_url\\s*\\|\\s*script_tag\\s*\\}\\}[ \\t]*$`, 'gm');
  after = after.replace(re, `  <script src="{{ '${asset}' | asset_url }}" defer></script>`);
}

// 8. Only load masonry.pkgd.min.js on blog pages (the only template that uses data-masonry).
after = after.replace(
  /^[ \t]*\{\{\s*'masonry\.pkgd\.min\.js'\s*\|\s*asset_url\s*\|\s*script_tag\s*\}\}[ \t]*$/gm,
  `  {% if template contains 'blog' %}\n  <script src="{{ 'masonry.pkgd.min.js' | asset_url }}" defer></script>\n  {% endif %}`
);

// 9. Prevent indexing of search, cart, customer account, and tag-filtered pages
//    that Shopify's robots.txt disallows (resolves "Indexed, though blocked by robots").
if (!/name="robots"\s+content="noindex/i.test(after)) {
  after = after.replace(
    /(<link\s+rel="canonical"\s+href="\{\{\s*canonical_url\s*\}\}">[ \t]*\r?\n)/,
    `$1  {% if template.name == 'search' or template.name == 'cart' or template.directory == 'customers' or current_tags %}\n  <meta name="robots" content="noindex, follow">\n  {% endif %}\n`
  );
}

if (after === before) {
  console.log('layout/theme.liquid already trimmed (no changes).');
  console.log('CHANGED_FILES=');
  process.exit(0);
}

fs.writeFileSync(layoutPath, after, 'utf8');
console.log(`layout/theme.liquid trimmed (${before.length} -> ${after.length} chars)`);
console.log('CHANGED_FILES=layout/theme.liquid');

// Brand Lovers PK — simplify footer bottom bar & add blue Facebook floating button.
//
// 1. In sections/footer.liquid:
//    - Removes .top-footer (both Brand Lovers logos, "Help & Information", "Useful Links",
//      "Categories" + Eyes/Lips/Face/Nails/Hair/Makeup/Beauty Tools, and footer social icons).
//    - Removes the second Brand Lovers logo from .copyright.
//    - Moves into the bottom bar (.copyright):
//        * 100% Original Imported Beauty Products, Delivered Across Pakistan
//        * Return & Exchange Policy
//        * Shipping Policy
//        * About Us
//        * Terms & Conditions
//        * Privacy Policy
//      alongside the copyright notice.
//    - Preserves {% schema %}...{% endschema %} if present.
//
// 2. In snippets/brandlovers-fast-header.liquid:
//    - Adds a blue Facebook floating button right under the WhatsApp floating button
//      inside .bl-social-float.
//
// Runs inside the theme workflow after `shopify theme pull`:
//   node scripts/brandlovers-footer-social.mjs theme
//
// Prints CHANGED_FILES=<comma separated> for the workflow.

import fs from 'node:fs';
import path from 'node:path';

const themeDir = process.argv[2] || 'theme';
const changed = [];

const COMPACT_FOOTER = `<footer class="footer_v1 bl-footer-compact">
  <div class="copyright bl-copyright-bar">
    <div class="container container-v1">
      <div class="bl-footer-bottom-inner">
        <div class="bl-footer-brand-copy">
          <p class="bl-footer-tagline">100% Original Imported Beauty Products, Delivered Across Pakistan</p>
          <p class="text-copyright mb-0">© Copyright {{ 'now' | date: '%Y' }} Brand Lovers. All Rights Reserved</p>
        </div>
        <nav class="bl-footer-links" aria-label="Footer links">
          <a href="/pages/return-exchange-policy" title="Return &amp; Exchange Policy">Return &amp; Exchange Policy</a>
          <a href="/pages/shipping-policy" title="Shipping Policy">Shipping Policy</a>
          <a href="/pages/about-us" title="About Us">About Us</a>
          <a href="/pages/terms-conditions" title="Terms &amp; Conditions">Terms &amp; Conditions</a>
          <a href="/pages/privacy-policy" title="Privacy Policy">Privacy Policy</a>
        </nav>
      </div>
    </div>
  </div>
</footer>
<style>
  .bl-footer-compact {
    background: #ffffff;
    border-top: 1px solid #f1e6ec;
  }
  .bl-footer-compact .bl-copyright-bar {
    background: #ffffff;
    padding: 18px 0 22px;
  }
  .bl-footer-bottom-inner {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px 24px;
  }
  .bl-footer-brand-copy {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .bl-footer-tagline {
    margin: 0;
    color: #374151;
    font-size: 13px;
    font-weight: 500;
    line-height: 1.45;
  }
  .bl-footer-compact .text-copyright {
    color: #6b7280;
    font-size: 12.5px;
    line-height: 1.4;
  }
  .bl-footer-links {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 18px;
  }
  .bl-footer-links a {
    color: #1f2937;
    font-size: 13px;
    font-weight: 600;
    text-decoration: none;
    transition: color .15s ease;
    padding: 2px 0;
  }
  .bl-footer-links a:hover {
    color: #db2777;
    text-decoration: underline;
  }
  @media (max-width: 767px) {
    .bl-footer-compact .bl-copyright-bar {
      padding: 16px 0 22px;
    }
    .bl-footer-bottom-inner {
      flex-direction: column;
      align-items: flex-start;
      padding-right: 56px;
      gap: 12px;
    }
    .bl-footer-links {
      gap: 8px 14px;
    }
    .bl-footer-links a {
      font-size: 12.5px;
    }
  }
</style>`;

function patchFooter() {
  const footerPath = path.join(themeDir, 'sections', 'footer.liquid');
  if (!fs.existsSync(footerPath)) {
    console.error(`missing ${footerPath}`);
    return false;
  }
  const before = fs.readFileSync(footerPath, 'utf8');
  const schemaMatch = before.match(/\{%-?\s*schema\s*-?%\}[\s\S]*\{%-?\s*endschema\s*-?%\}/i);
  const schemaBlock = schemaMatch ? `\n\n${schemaMatch[0]}\n` : '\n';
  const after = COMPACT_FOOTER + schemaBlock;

  if (after === before) {
    console.log('sections/footer.liquid already up to date');
    return false;
  }
  fs.writeFileSync(footerPath, after, 'utf8');
  console.log(`sections/footer.liquid updated (${before.length} -> ${after.length} chars)`);
  return true;
}

function patchHeaderSocialFloat() {
  const headerPath = path.join(themeDir, 'snippets', 'brandlovers-fast-header.liquid');
  if (!fs.existsSync(headerPath)) {
    console.error(`missing ${headerPath}`);
    return false;
  }
  let content = fs.readFileSync(headerPath, 'utf8');
  const before = content;

  if (!/bl_social_facebook_enabled/.test(content)) {
    content = content.replace(
      /(\{%-?\s*assign\s+bl_social_instagram_url\s*=[^\n]*\n)/,
      `$1{% assign bl_social_facebook_enabled = true %}\n{% assign bl_social_facebook_url = 'https://www.facebook.com/brandloverscosmeticshop' %}\n`
    );
  }

  if (!/\.bl-social-facebook\b/.test(content)) {
    content = content.replace(
      /(\.bl-social-whatsapp\s+svg\s*\{[^\n]*\}\s*\n)/,
      `$1  .bl-social-facebook { background: linear-gradient(135deg, #1877F2 0%, #0C5DC7 100%); color: #fff; text-decoration: none; }\n  .bl-social-facebook svg { width: 25px; height: 25px; fill: #fff; }\n`
    );
    content = content.replace(
      /(\.bl-social-float\s+svg\s*\{\s*width:\s*24px;\s*height:\s*24px;\s*\}\s*\n)/,
      `$1    .bl-social-facebook svg { width: 22px; height: 22px; }\n`
    );
  }

  if (!/settings\.social_facebook_link/.test(content)) {
    content = content.replace(
      /(\{%-?\s*if\s+bl_social_instagram_url\s*==\s*blank[\s\S]*?\{%-?\s*endif\s*-?%\}\s*\n)/,
      `$1{% if bl_social_facebook_url == blank and settings.social_facebook_link != blank %}\n  {% assign bl_social_facebook_url = settings.social_facebook_link %}\n{% endif %}\n`
    );
  }

  if (!/class="bl-social-facebook"/.test(content)) {
    const fbAnchor = [
      '  {% if bl_social_facebook_enabled and bl_social_facebook_url != blank %}',
      '  <a class="bl-social-facebook" href="{{ bl_social_facebook_url | escape }}" target="_blank" rel="noopener" aria-label="Follow on Facebook" title="Follow on Facebook">',
      '    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 13.5h2.5l1-4H14v-2c0-1.03 0-2 2-2h1.5V2.14c-.326-.043-1.557-.14-2.857-.14C11.928 2 10 3.657 10 6.7v2.8H7v4h3V22h4v-8.5z"/></svg>',
      '  </a>',
      '  {% endif %}'
    ].join('\n');

    content = content.replace(
      /(<a class="bl-social-whatsapp"[\s\S]*?<\/a>\s*\n\s*\{%-?\s*endif\s*-?%\}\s*\n)/,
      `$1${fbAnchor}\n`
    );
  }

  if (content === before) {
    console.log('snippets/brandlovers-fast-header.liquid already up to date');
    return false;
  }

  if (!/class="bl-social-facebook"/.test(content)) {
    console.error('Failed to inject .bl-social-facebook into snippets/brandlovers-fast-header.liquid');
    process.exit(1);
  }

  fs.writeFileSync(headerPath, content, 'utf8');
  console.log('snippets/brandlovers-fast-header.liquid updated with blue Facebook floating button');
  return true;
}

if (patchFooter()) changed.push('sections/footer.liquid');
if (patchHeaderSocialFloat()) changed.push('snippets/brandlovers-fast-header.liquid');

console.log('CHANGED_FILES=' + changed.join(','));

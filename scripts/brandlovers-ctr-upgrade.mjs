#!/usr/bin/env node
// Brand Lovers PK — High-CTR SEO Title & Meta Description Upgrade (14 Page-1 Products)
//
// SAFE: Updates ONLY seo.title and seo.description.
// Does NOT touch handle, URL, product title/H1, price, inventory, vendor, images, or status.
// Zero impact on existing URLs or Google indexing.

const API_VERSION = process.env.SHOPIFY_API_VERSION || '2026-10';
const STORE = (process.env.BRANDLOVERS_STORE_URL || 'brandloversofficial.myshopify.com')
  .replace(/^https?:\/\//, '')
  .replace(/\/+$/, '');
const CLIENT_ID = String(process.env.BRANDLOVERS_CLIENT_ID || '').trim();
const CLIENT_SECRET = String(process.env.BRANDLOVERS_CLIENT_SECRET || '').trim();
const APPLY = process.argv.includes('--apply');

const ITEMS = [
  {
    handle: 'maybelline-new-york-super-stay-vinyl-ink-45-capricious-4-2-ml',
    seoTitle: 'Maybelline Vinyl Ink 45 Capricious — Rs. 2,500 | Pakistan',
    seoDescription: 'Buy 100% original Maybelline SuperStay Vinyl Ink 45 Capricious (4.2ml) in Pakistan for Rs. 2,500. In Stock. Flat Rs. 299 delivery & COD in Karachi.'
  },
  {
    handle: 'rhode-espresso-peptide-lip-tint-10-ml',
    seoTitle: 'Rhode Peptide Lip Tint Espresso — Rs. 8,000 | Pakistan',
    seoDescription: 'Buy 100% original Rhode Peptide Lip Tint Espresso (10ml) in Pakistan for Rs. 8,000. In Stock, batch verifiable. Rs. 299 delivery & COD in Karachi.'
  },
  {
    handle: 'rhode-ribbon-peptide-lip-tint-10-ml',
    seoTitle: 'Rhode Peptide Lip Tint Ribbon — Rs. 8,000 | Pakistan',
    seoDescription: 'Buy 100% original Rhode Peptide Lip Tint Ribbon (10ml) in Pakistan for Rs. 8,000. In Stock, batch verifiable. Rs. 299 delivery & COD in Karachi.'
  },
  {
    handle: 'dior-addict-lip-maximiser-shade-004-coral-6-ml',
    seoTitle: 'Dior Addict Lip Maximizer 004 — Rs. 10,500 | Pakistan',
    seoDescription: 'Buy 100% original Dior Addict Lip Maximizer 004 Coral (6ml) in Pakistan for Rs. 10,500. In Stock. Flat Rs. 299 delivery nationwide & COD in Karachi.'
  },
  {
    handle: 'mac-studio-fix-soft-matte-foundation-stick-shade-nc30-9-g',
    seoTitle: 'MAC Studio Fix Stick NC30 — Rs. 5,500 | Pakistan',
    seoDescription: 'Buy 100% original MAC Studio Fix Soft Matte Foundation Stick NC30 (9g) in Pakistan for Rs. 5,500. In Stock. Rs. 299 delivery & COD in Karachi.'
  },
  {
    handle: 'becca-ultimate-coverage-24-hour-foundation-vanilla-30-ml',
    seoTitle: 'Becca 24H Foundation Vanilla — Rs. 5,000 | Pakistan',
    seoDescription: 'Buy 100% original Becca Ultimate Coverage 24H Foundation Vanilla (30ml) in Pakistan for Rs. 5,000. In Stock. Rs. 299 delivery & COD in Karachi.'
  },
  {
    handle: 'milani-make-it-last-original-natural-finish-setting-spray-upto-24-hr-wear-60-ml',
    seoTitle: 'Milani Make It Last Spray 60ml — Rs. 4,500 | Pakistan',
    seoDescription: 'Buy 100% original Milani Make It Last Original Setting Spray 60ml (24HR wear) in Pakistan for Rs. 4,500. In Stock. Rs. 299 delivery & COD in Karachi.'
  },
  {
    handle: 'milani-make-it-last-matte-charcoal-setting-spray-carbon-fini-mat-16-hr-wear-oil-control-maytify-set-60-ml',
    seoTitle: 'Milani Matte Charcoal Spray 60ml — Rs. 4,500 | Pakistan',
    seoDescription: 'Buy 100% original Milani Make It Last Matte Charcoal Setting Spray 60ml in Pakistan for Rs. 4,500. Oil control. Rs. 299 delivery & COD in Karachi.'
  },
  {
    handle: 'elf-halo-glow-liquid-filter-glow-booster-for-radiant-skin-0-fair-31-5-ml',
    seoTitle: 'e.l.f. Halo Glow Filter 0 Fair — Rs. 6,000 | Pakistan',
    seoDescription: 'Buy 100% original e.l.f. Halo Glow Liquid Filter shade 0 Fair (31.5ml) in Pakistan for Rs. 6,000. In Stock. Rs. 299 delivery & COD in Karachi.'
  },
  {
    handle: 'elf-halo-glow-liquid-filter-glow-booster-for-radiant-skin-00-fair-31-5-ml',
    seoTitle: 'e.l.f. Halo Glow Filter 00 Fair — Rs. 6,000 | Pakistan',
    seoDescription: 'Buy 100% original e.l.f. Halo Glow Liquid Filter shade 00 Fair (31.5ml) in Pakistan for Rs. 6,000. In Stock. Rs. 299 delivery & COD in Karachi.'
  },
  {
    handle: 'elf-halo-glow-liquid-filter-glow-booster-for-radiant-skin-0-5-fair-31-5-ml',
    seoTitle: 'e.l.f. Halo Glow Filter 0.5 Fair — Rs. 6,000 | Pakistan',
    seoDescription: 'Buy 100% original e.l.f. Halo Glow Liquid Filter shade 0.5 Fair (31.5ml) in Pakistan for Rs. 6,000. In Stock. Rs. 299 delivery & COD in Karachi.'
  },
  {
    handle: 'elf-halo-glow-liquid-filter-glow-booster-for-radiant-skin-1-fair-31-5-ml',
    seoTitle: 'e.l.f. Halo Glow Filter 1 Fair — Rs. 6,000 | Pakistan',
    seoDescription: 'Buy 100% original e.l.f. Halo Glow Liquid Filter shade 1 Fair (31.5ml) in Pakistan for Rs. 6,000. In Stock. Rs. 299 delivery & COD in Karachi.'
  },
  {
    handle: 'elf-halo-glow-liquid-filter-glow-booster-for-radiant-skin-3-light-medium-31-5-ml',
    seoTitle: 'e.l.f. Halo Glow Filter 3 Light/Med — Rs. 6,000 | Pakistan',
    seoDescription: 'Buy 100% original e.l.f. Halo Glow Liquid Filter shade 3 Light/Medium (31.5ml) in Pakistan for Rs. 6,000. In Stock. Rs. 299 delivery & COD.'
  },
  {
    handle: 'elf-halo-glow-liquid-filter-glow-booster-for-radiant-skin-3-5-medium-moyen-31-5-ml',
    seoTitle: 'e.l.f. Halo Glow Filter 3.5 Medium — Rs. 6,000 | Pakistan',
    seoDescription: 'Buy 100% original e.l.f. Halo Glow Liquid Filter shade 3.5 Medium (31.5ml) in Pakistan for Rs. 6,000. In Stock. Rs. 299 delivery & COD in Karachi.'
  }
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

console.log(`=== Brand Lovers CTR Upgrade — SEO Meta Only (${APPLY ? 'APPLY' : 'DRY RUN'}) ===`);
let warnings = 0;
for (const item of ITEMS) {
  const tl = item.seoTitle.length;
  const dl = item.seoDescription.length;
  if (tl > 60 || dl > 155) warnings++;
  console.log(`  [${tl}/${dl}] ${item.handle}`);
  console.log(`     title: ${item.seoTitle}`);
  console.log(`     desc:  ${item.seoDescription}`);
}
console.log(`Items: ${ITEMS.length} | Length warnings (>60/>155): ${warnings}`);

if (!APPLY) {
  console.log('Dry run complete. Pass --apply with BRANDLOVERS_* secrets to push live.');
  process.exit(0);
}

if (!CLIENT_ID || !CLIENT_SECRET) {
  console.error('BRANDLOVERS_CLIENT_ID and BRANDLOVERS_CLIENT_SECRET must be set.');
  process.exit(1);
}

async function getToken() {
  const res = await fetch(`https://${STORE}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET
    })
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`token exchange failed ${res.status}`);
  const json = JSON.parse(text);
  if (!json.access_token) throw new Error('no access_token');
  return json.access_token;
}

async function gql(token, query, variables) {
  const res = await fetch(`https://${STORE}/admin/api/${API_VERSION}/graphql.json`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': token },
    body: JSON.stringify({ query, variables })
  });
  const json = await res.json();
  if (!res.ok || json.errors) {
    throw new Error(`GraphQL error HTTP ${res.status}: ${JSON.stringify(json.errors || json).slice(0, 300)}`);
  }
  return json.data;
}

const token = await getToken();
let updated = 0;
let missing = 0;
let failed = 0;

for (const item of ITEMS) {
  try {
    const q = await gql(
      token,
      `query($handle: String!) { productByHandle(handle: $handle) { id handle } }`,
      { handle: item.handle }
    );
    const existing = q?.productByHandle;
    if (!existing) {
      console.warn(`  [SKIP] not found: ${item.handle}`);
      missing++;
      continue;
    }

    const res = await gql(
      token,
      `mutation UpdateSeoOnly($input: ProductInput!) {
        productUpdate(input: $input) {
          product { id handle seo { title description } }
          userErrors { field message }
        }
      }`,
      {
        input: {
          id: existing.id,
          seo: {
            title: item.seoTitle,
            description: item.seoDescription
          }
        }
      }
    );
    const uErrs = res?.productUpdate?.userErrors || [];
    if (uErrs.length) {
      console.error(`  [ERR] ${item.handle}:`, JSON.stringify(uErrs));
      failed++;
    } else {
      console.log(`  [OK] ${item.handle}`);
      updated++;
    }
    await sleep(350);
  } catch (e) {
    console.error(`  [FAIL] ${item.handle}:`, e.message);
    failed++;
  }
}

console.log(`\n=== CTR Upgrade Summary ===`);
console.log(`Updated: ${updated} | Missing: ${missing} | Failed: ${failed}`);
if (failed) process.exit(1);

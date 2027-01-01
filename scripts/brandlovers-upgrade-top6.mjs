// Brand Lovers PK — Upgrade SEO title & meta description on Top Page-1
// zero-click products using their real live Shopify PKR price.
//
//   node scripts/brandlovers-upgrade-top6.mjs        (dry run)
//   APPLY=1 node scripts/brandlovers-upgrade-top6.mjs (live write)

const API = process.env.SHOPIFY_API_VERSION || '2026-10';
const STORE = (process.env.BRANDLOVERS_STORE_URL || 'brandloversofficial.myshopify.com').replace(/^https?:\/\//, '').replace(/\/+$/, '');
const ID = String(process.env.BRANDLOVERS_CLIENT_ID || '').trim();
const SECRET = String(process.env.BRANDLOVERS_CLIENT_SECRET || '').trim();
const APPLY = ['1', 'true', 'yes'].includes(String(process.env.APPLY || '').toLowerCase());
if (!ID || !SECRET) { console.error('BRANDLOVERS_CLIENT_ID and BRANDLOVERS_CLIENT_SECRET must be set.'); process.exit(1); }

const HANDLES = [
  'maybelline-new-york-super-stay-vinyl-ink-45-capricious-4-2-ml',
  'rhode-espresso-peptide-lip-tint-10-ml',
  'dior-addict-lip-maximizer',
  'charlottes-magic-cream-30ml-moisturiser',
  'elf-halo-glow-liquid-filter',
  'acretin-cream-0-025-for-acne-treatment-30-g',
  'morphe-best-of-blends-8-pieces-face-eyes-brush-set'
];

const tokRes = await fetch(`https://${STORE}/admin/oauth/access_token`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ grant_type: 'client_credentials', client_id: ID, client_secret: SECRET })
});
const token = (await tokRes.json()).access_token;
if (!token) { console.error('token failed'); process.exit(1); }

async function gql(query, variables) {
  const res = await fetch(`https://${STORE}/admin/api/${API}/graphql.json`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': token },
    body: JSON.stringify({ query, variables })
  });
  return res.json();
}

const Q = `query($h: String!) {
  productByHandle(handle: $h) {
    id title handle
    variants(first: 1) { edges { node { price } } }
    seo { title description }
  }
}`;

const M = `mutation($input: ProductInput!) {
  productUpdate(input: $input) {
    product { id seo { title description } }
    userErrors { field message }
  }
}`;

const fmtRs = (p) => {
  const n = Math.round(Number(p || 0));
  return n > 0 ? `Rs ${n.toLocaleString('en-US')}` : '';
};

const shortName = (t) => t.replace(/\s*\|\s*Brand Lovers.*$/i, '').replace(/\s+/g, ' ').trim();

let updated = 0;
for (const h of HANDLES) {
  const d = await gql(Q, { h });
  const p = d?.data?.productByHandle;
  if (!p) { console.log(`[SKIP] not found: ${h}`); continue; }

  const rs = fmtRs(p.variants?.edges?.[0]?.node?.price);
  const name = shortName(p.title);

  // Build crisp <= 60 char SEO title & <= 155 char CTR-focused meta description
  let seoTitle = `${name} Price in Pakistan`;
  if (seoTitle.length > 60) seoTitle = `${name.slice(0, 44).trim()} | Brand Lovers PK`;
  if (seoTitle.length > 60) seoTitle = seoTitle.slice(0, 60).trim();

  const pricePart = rs ? `Only ${rs} — ` : '';
  let seoDesc = `${pricePart}100% Original ${name}. COD in Karachi (2 days); bank, JazzCash or EasyPaisa nationwide (2-3 days). Rs 299 shipping.`;
  if (seoDesc.length > 155) {
    seoDesc = `${pricePart}100% Original ${name}. Karachi COD (2d) & Pakistan delivery (2-3d). Rs 299 shipping.`.slice(0, 155);
  }

  if (!APPLY) {
    console.log(`[DRY] ${h}\n  title (${seoTitle.length}): ${seoTitle}\n  desc  (${seoDesc.length}): ${seoDesc}`);
    continue;
  }

  const u = await gql(M, { input: { id: p.id, seo: { title: seoTitle, description: seoDesc } } });
  const errs = u?.data?.productUpdate?.userErrors || [];
  if (errs.length) console.log(`[ERR] ${h}:`, JSON.stringify(errs));
  else { updated++; console.log(`[OK] ${h} -> ${seoTitle}`); }
}
console.log(`Top6 SEO upgrade: updated=${updated}, apply=${APPLY}`);

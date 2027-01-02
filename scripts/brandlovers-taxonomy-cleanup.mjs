#!/usr/bin/env node
// Brand Lovers PK — Full Taxonomy & Filterability Cleanup
// Standardizes:
//   1. Brand (vendor) — merges obvious typos/sub-line splits (keeps real brand names)
//   2. Product Type (product_type) — fills all blanks & collapses 200+ fragments into ~28 clean types
//   3. Need/Concern Tags — adds structured `need:*` tags (preserving all existing tags)
//   4. Smart Collections — creates missing Type & Need collections (published, zero URL deletes)
//
// Preserves ALL product URL handles, titles, prices, and images.
// Modes:
//   --dry-public   Run classification offline against live public /products.json (no creds needed)
//   --apply        Write changes live to Shopify Admin API (requires BRANDLOVERS_* env vars)

const API_VERSION = process.env.SHOPIFY_API_VERSION || '2026-10';
const STORE = (process.env.BRANDLOVERS_STORE_URL || 'brandloversofficial.myshopify.com')
  .replace(/^https?:\/\//, '')
  .replace(/\/+$/, '');
const PUBLIC_BASE = 'https://brandloversofficialpk.com';
const CLIENT_ID = String(process.env.BRANDLOVERS_CLIENT_ID || '').trim();
const CLIENT_SECRET = String(process.env.BRANDLOVERS_CLIENT_SECRET || '').trim();
const DRY_PUBLIC = process.argv.includes('--dry-public');
const APPLY = process.argv.includes('--apply');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── 1. Brand (vendor) unification rules ──────────────────────────────────────
const VENDOR_EXACT = new Map([
  ['e.l.f', 'e.l.f.'],
  ['e.l.f.', 'e.l.f.'],
  ['e.l.f. cosmetics', 'e.l.f.'],
  ['elf', 'e.l.f.'],
  ['lf', 'e.l.f.'],
  ['nyx', 'NYX Professional Makeup'],
  ['nyx professional makeup', 'NYX Professional Makeup'],
  ['mac', 'MAC'],
  ['dior', 'Dior'],
  ['dior addict', 'Dior'],
  ['dior backstage', 'Dior'],
  ['dior forever', 'Dior'],
  ['dior rouge', 'Dior'],
  ['anastasia', 'Anastasia Beverly Hills'],
  ['anastasia beverly', 'Anastasia Beverly Hills'],
  ['anastasia reverly', 'Anastasia Beverly Hills'],
  ['sheglam', 'Sheglam'],
  ['sheglam color', 'Sheglam'],
  ['sheglam go', 'Sheglam'],
  ['sheglam insta', 'Sheglam'],
  ['sheglam pout', 'Sheglam'],
  ['la roche', 'La Roche-Posay'],
  ['la roche-posay', 'La Roche-Posay'],
  ['mielle', 'Mielle'],
  ['mielle rosemary', 'Mielle'],
  ['wishful', 'Wishful'],
  ['wishful yo', 'Wishful'],
  ['wishful eggplant', 'Wishful'],
  ['wishful get', 'Wishful'],
  ['wishful pillow', 'Wishful'],
  ['gisou glossy', 'Gisou'],
  ['gisou honey', 'Gisou'],
  ['rhode', 'Rhode'],
  ['rhode ribbon', 'Rhode'],
  ['oo faced', 'Too Faced'],
  ['natasha demona', 'Natasha Denona'],
  ['one', 'ONE/SIZE'],
  ['one size', 'ONE/SIZE'],
  ['mario badecu', 'Mario Badescu'],
  ['ciate london', 'Ciaté London'],
  ['bene', 'Benefit'],
  ['patrick', 'Patrick Ta'],
  ['smash', 'Smashbox'],
  ['smashbox the', 'Smashbox'],
  ['vaseline healthy', 'Vaseline'],
  ['vaseline dermatologist', 'Vaseline'],
  ['vaseline essential', 'Vaseline'],
  ['belif aqua', 'belif'],
  ['belif moisturizing', 'belif'],
  ['arencia fresh', 'Arencia'],
  ['arencia vitamin', 'Arencia'],
  ['medicube age', 'Medicube'],
  ['medicube collagen', 'Medicube'],
  ['wow color', 'Color Wow'],
  ['color wow', 'Color Wow'],
  ['milani make', 'Milani'],
  ['sleek brow', 'Sleek'],
  ['sleek', 'Sleek'],
  ['hourglass ambient', 'Hourglass'],
  ['prisms libre', 'Givenchy'],
  ['pillow talk', 'Charlotte Tilbury'],
  ['pillow', 'Charlotte Tilbury'],
  ['makeup', 'Makeup'],
  ['dr althea', 'Dr. Althea'],
  ['goldfaden md', 'Goldfaden MD'],
  ['embryolisse lait', 'Embryolisse'],
  ['essence simply', 'Essence'],
  ['essence covergirl', 'Essence'],
  ['etude water', 'Etude'],
  ['farsali rose', 'Farsali'],
  ['fino premium', 'Fino'],
  ['garnier ulta', 'Garnier'],
  ['gerard cosmetic', 'Gerard Cosmetics'],
  ['gucci flora', 'Gucci'],
  ['hipdot sun', 'HipDot'],
  ['laneige besties', 'Laneige'],
  ['marvis whitening', 'Marvis'],
  ['nivea crema', 'Nivea'],
  ['numbuzin rose', 'Numbuzin'],
  ['panoxyl acne', 'PanOxyl'],
  ['roc clinically', 'RoC'],
  ['sol', 'Sol de Janeiro'],
  ['youtheory collagen', 'Youtheory'],
  ['shilajit youtheory', 'Youtheory'],
  ['now high', 'NOW'],
  ['now zinc', 'NOW'],
  ['california gold', 'California Gold Nutrition'],
  ['nature made', 'Nature Made'],
  ['retinal shot', 'Celimax'],
  ['cintalondon living', 'Ciaté London'],
]);

function normalizeVendor(rawVendor, title = '') {
  const v = String(rawVendor || '').trim();
  const key = v.toLowerCase().replace(/\s+/g, ' ');
  if (VENDOR_EXACT.has(key)) {
    const mapped = VENDOR_EXACT.get(key);
    if (mapped !== 'Makeup') return mapped;
  }
  const t = String(title || '').toLowerCase();
  if (key === 'makeup' && t.includes('mario')) return 'Makeup by Mario';
  if (key === 'makeup' && t.includes('revolution')) return 'Makeup Revolution';
  if (key === 'moroccan') return 'Moroccanoil';
  if (key === 'brightest besties') return 'Laneige';
  return v || 'Beauty';
}

// ── 2. Standardized Product Type (~28 clean categories) ──────────────────────
function classifyProductType(title = '', oldType = '') {
  const s = `${title} ${oldType}`.toLowerCase();

  // Hair first so "hair oil" isn't classified as face/lip oil
  if (/\b(shampoo|conditioner|co-wash)\b/.test(s)) return 'Shampoo & Conditioner';
  if (/\b(hair oil|hair serum|rosemary.*oil|scalp oil|bonding oil|moroccanoil|elixir ultime)\b/.test(s)) return 'Hair Oil & Serum';
  if (/\b(hair mask|hair repair|k18|olaplex|bond\s*(?:builder|protector|perfector|repair|smooth|intense)|leave-in|heat protect|blowout|dream coat|scalp|hair mist|hair styling|hairspray|hair cream|hair treatment|curl cream)\b/.test(s)) return 'Hair Mask & Treatment';

  // Fragrance
  if (/\b(perfume|eau de parfum|edp|edt|cologne|body mist|fragrance mist|scent|jo malone|tease|flora|baccarat)\b/.test(s)) return 'Fragrance';

  // Brushes & Tools
  if (/\b(brush set|face brush|eye brush|makeup brush|beauty sponge|blender|eyelash curler|tweezer|tool|applicator|gua sha|roller|puff)\b/.test(s)) return 'Brushes & Tools';

  // Supplements / Oral
  if (/\b(collagen|shilajit|zinc|magnesium|vitamin\s+[a-z0-9]|supplement|capsule|gummy|gummies|tablet|omega|biotins?|toothpaste|marvis)\b/.test(s)) return 'Supplements & Wellness';

  // Eyes & Brows
  if (/\b(eyeshadow|eye palette|shadow palette|eye quad|eye trio|eyeshadow stick)\b/.test(s)) return 'Eyeshadow';
  if (/\b(mascara|lash serum|lash primer|false lash|magnetic lash|eyelash)\b/.test(s)) return 'Mascara & Lashes';
  if (/\b(eyeliner|kajal|kohl|gel liner|liquid liner|eye pencil)\b/.test(s)) return 'Eyeliner';
  if (/\b(brow|eyebrow|pomade)\b/.test(s)) return 'Brow';

  // Lips
  if (/\b(lip oil|lip gloss|plumping gloss|lip maximizer|lip glaze|glossy|lip plumper)\b/.test(s)) return 'Lip Gloss & Oil';
  if (/\b(lip balm|lip mask|lip butter|lip sleeping|lip treatment|lip salve|peptide lip)\b/.test(s)) return 'Lip Care';
  if (/\b(lip liner|lip pencil|lip contour|lip definer)\b/.test(s)) return 'Lip Liner';
  if (/\b(lipstick|vinyl ink|matte ink|lip color|lip colour|lip tint|lip stain|liquid lip|lip creme|lip cream|lip velvet|lip mousse|lip kit|lip trio|lip duo|lip set)\b/.test(s)) return 'Lipstick';

  // Face Makeup
  if (/\b(foundation|skin tint|bb cream|cc cream|tinted moisturizer|halo glow liquid filter|flawless filter)\b/.test(s)) return 'Foundation';
  if (/\b(concealer|color corrector|corrector|under eye brightener)\b/.test(s)) return 'Concealer';
  if (/\b(setting spray|fixing spray|finishing spray|makeup mist|all nighter|stay spray|make it last)\b/.test(s)) return 'Setting Spray';
  if (/\b(primer|power grip|poreless putty|putty primer|blurring balm|base prep)\b/.test(s)) return 'Primer';
  if (/\b(setting powder|loose powder|pressed powder|translucent powder|baking powder|finishing powder|airspun|powder foundation|face powder|compact powder|easy bake)\b/.test(s)) return 'Face Powder';
  if (/\b(blush|cheek|rosy glow)\b/.test(s)) return 'Blush';
  if (/\b(bronzer|contour|sculpt)\b/.test(s)) return 'Bronzer & Contour';
  if (/\b(highlighter|illuminator|glow wand|strobe|luminizer|face palette)\b/.test(s)) return 'Highlighter';

  // Skincare
  if (/\b(sunscreen|spf\s*\d+|sunblock|uv\s*protect|anthelios|sun fluid|sun cream|sun stick)\b/.test(s)) return 'Sunscreen';
  if (/\b(cleanser|face wash|cleansing balm|cleansing oil|micellar|makeup remover|foaming wash|acne wash|panoxyl)\b/.test(s)) return 'Cleanser';
  if (/\b(toner|essence|facial mist|rose water|toning solution|exfoliating toner|glow tonic)\b/.test(s)) return 'Toner & Essence';
  if (/\b(eye cream|eye serum|eye gel|eye mask|eye patch|eye treatment)\b/.test(s)) return 'Eye Care';
  if (/\b(clay mask|sheet mask|sleeping mask|peel|microfoliant|exfoliant|scrub|mud mask|face mask|rescue mask)\b/.test(s)) return 'Face Mask & Exfoliant';
  if (/\b(serum|ampoule|niacinamide|azelaic|retinol|retinal|tretinoin|acretin|vitamin c|salicylic|glycolic|bha|aha|hyaluronic acid|peptide serum|oil serum|treatment)\b/.test(s)) return 'Serum & Treatment';
  if (/\b(moisturiz|cream|lotion|gel cream|balm|magic cream|dewy skin|rescue cream|barrier|embryolisse|vaseline)\b/.test(s)) return 'Moisturizer';

  // Body Care
  if (/\b(body wash|shower gel|body lotion|body butter|body cream|body oil|body scrub|hand cream|deodorant|bath)\b/.test(s)) return 'Body Care';

  // Fallback
  if (/\b(set|kit|duo|trio|collection|mini)\b/.test(s)) return 'Beauty Set & Gift';
  if (/\b(skin|glow|hydrat|acne|pore|dark spot|anti-aging)\b/.test(s)) return 'Skincare';
  return 'Makeup';
}

// ── 3. Structured Need / Concern Tags ────────────────────────────────────────
const NEED_RULES = [
  { tag: 'need:oily-skin', re: /\b(oily|oil-free|oil control|matte|poreless|shine control|sebum|mattify|niacinamide|salicylic|bha|clay|charcoal|foaming)\b/i },
  { tag: 'need:dry-skin', re: /\b(dry skin|normal to dry|hydrat|moisture|hyaluronic|ceramide|rich cream|dewy|nourish|shea|squalane|barrier|balm|rescue cream)\b/i },
  { tag: 'need:acne-prone', re: /\b(acne|blemish|pimple|breakout|salicylic|benzoyl|panoxyl|azelaic|acretin|tretinoin|clarifying|spot treatment|non-comedogenic)\b/i },
  { tag: 'need:dark-spots', re: /\b(dark spot|hyperpigment|pigment|uneven|brighten|vitamin c|txa|tranexamic|niacinamide|azelaic|glow tonic|glycolic|discoloration|acne mark|dull)\b/i },
  { tag: 'need:anti-aging', re: /\b(anti-aging|anti aging|wrinkle|fine line|retinol|retinal|collagen|peptide|firming|plumping|lifting|age|youth|elasticity|bulgarian rose)\b/i },
  { tag: 'need:sensitive-skin', re: /\b(sensitive|fragrance-free|gentle|soothing|calming|cica|centella|redness|eczema|barrier|dermatologist)\b/i },
  { tag: 'need:pores', re: /\b(pore|poreless|blur|blackhead|exfoliat|microfoliant|bha|salicylic|niacinamide|smooth)\b/i },
  { tag: 'need:hair-repair', re: /\b(hair repair|damaged|bleached|bond|olaplex|k18|keratin|protein|split end|frizz|dry hair|fino|deep condition|joico)\b/i },
  { tag: 'need:hair-growth', re: /\b(rosemary|hair growth|scalp|thinning|biotin|castor|difeel|mielle|hair oil|hair fall)\b/i },
  { tag: 'need:sun-protection', re: /\b(spf\s*\d+|sunscreen|sunblock|uv|pa\+{2,4}|anthelios|sun protect)\b/i },
  { tag: 'need:long-wear', re: /\b(longwear|long-wear|long lasting|24h|16h|waterproof|transfer-proof|smudge-proof|no-budge|stay|setting spray|all nighter|vinyl ink|matte ink|power grip)\b/i },
  { tag: 'need:glow', re: /\b(glow|radiant|luminous|dewy|glass skin|illuminat|highlighter|halo glow|flawless filter|shimmer|brighten)\b/i },
];

function computeNeedTags(title = '', body = '', productType = '') {
  const s = `${title} ${String(body || '').replace(/<[^>]+>/g, ' ').slice(0, 600)} ${productType}`;
  const out = new Set();
  for (const rule of NEED_RULES) {
    if (rule.re.test(s)) out.add(rule.tag);
  }
  if (out.size === 0) {
    if (/Hair/.test(productType)) out.add('need:hair-repair');
    else if (/Lip|Foundation|Concealer|Blush|Bronzer|Highlighter|Powder|Primer|Setting|Eyeshadow|Eyeliner|Mascara|Brow/.test(productType)) out.add('need:long-wear');
    else if (/Sunscreen/.test(productType)) out.add('need:sun-protection');
    else out.add('need:glow');
  }
  return [...out];
}

// ── 4. Missing Smart Collections (Type & Need) ───────────────────────────────
const SMART_COLLECTIONS = [
  // Type-wise
  { handle: 'foundations', title: 'Foundations', col: 'TYPE', val: 'Foundation', desc: 'Shop 100% original foundations, skin tints, and luminous bases in Pakistan with Cash on Delivery.' },
  { handle: 'concealers', title: 'Concealers', col: 'TYPE', val: 'Concealer', desc: 'Original full-coverage and hydrating concealers from NARS, Huda Beauty, e.l.f., and more in Pakistan.' },
  { handle: 'blush', title: 'Blush', col: 'TYPE', val: 'Blush', desc: 'Liquid, cream, and powder blushes from Rare Beauty, Patrick Ta, NARS, and e.l.f. in Pakistan.' },
  { handle: 'lipsticks', title: 'Lipsticks & Lip Tints', col: 'TYPE', val: 'Lipstick', desc: 'Long-wear matte, satin, and vinyl lipsticks and lip tints delivered across Pakistan.' },
  { handle: 'lip-gloss-and-oil', title: 'Lip Gloss & Lip Oils', col: 'TYPE', val: 'Lip Gloss & Oil', desc: 'Original Dior, Gisou, Fenty, and e.l.f. lip glosses and nourishing lip oils in Pakistan.' },
  { handle: 'lip-care', title: 'Lip Balms & Lip Care', col: 'TYPE', val: 'Lip Care', desc: 'Peptide lip treatments, balms, and overnight lip masks in Pakistan.' },
  { handle: 'setting-sprays', title: 'Setting Sprays', col: 'TYPE', val: 'Setting Spray', desc: 'Lock your makeup all day in Pakistani weather with original setting sprays.' },
  { handle: 'primers', title: 'Makeup Primers', col: 'TYPE', val: 'Primer', desc: 'Gripping, blurring, and poreless makeup primers for smooth long-wear base in Pakistan.' },
  { handle: 'face-powders', title: 'Setting & Face Powders', col: 'TYPE', val: 'Face Powder', desc: 'Loose, pressed, and translucent baking powders from Huda Beauty, Laura Mercier, Airspun, and more.' },
  { handle: 'eyeshadow-palettes', title: 'Eyeshadow Palettes', col: 'TYPE', val: 'Eyeshadow', desc: 'Authentic eyeshadow palettes and singles from Natasha Denona, Huda Beauty, and more.' },
  { handle: 'mascara-and-lashes', title: 'Mascara & Lashes', col: 'TYPE', val: 'Mascara & Lashes', desc: 'Original lengthening, volumizing mascaras and lash care in Pakistan.' },
  { handle: 'serums-and-treatments', title: 'Serums & Treatments', col: 'TYPE', val: 'Serum & Treatment', desc: 'Targeted original serums: Niacinamide, Vitamin C, Azelaic Acid, Retinol, and Tretinoin in Pakistan.' },
  { handle: 'moisturizers', title: 'Moisturizers & Creams', col: 'TYPE', val: 'Moisturizer', desc: 'Hydrating creams, lotions, and barrier moisturizers from CeraVe, Tatcha, Charlotte Tilbury, and more.' },
  { handle: 'cleansers', title: 'Cleansers & Face Wash', col: 'TYPE', val: 'Cleanser', desc: 'Gentle, acne-fighting, and oil cleansers for every Pakistani skin type.' },
  { handle: 'sunscreens', title: 'Sunscreens & SPF', col: 'TYPE', val: 'Sunscreen', desc: 'Original broad-spectrum SPF sunscreens with zero white cast for Pakistan sun.' },
  { handle: 'hair-oils-and-serums', title: 'Hair Oils & Serums', col: 'TYPE', val: 'Hair Oil & Serum', desc: 'Nourishing rosemary, bond-repair, and shine hair oils in Pakistan.' },
  { handle: 'hair-masks-and-treatments', title: 'Hair Masks & Repair', col: 'TYPE', val: 'Hair Mask & Treatment', desc: 'Original K18, OLAPLEX, Color Wow, and Fino hair repair treatments in Pakistan.' },
  { handle: 'makeup-brushes-and-tools', title: 'Brushes & Makeup Tools', col: 'TYPE', val: 'Brushes & Tools', desc: 'Original Morphe, e.l.f., and pro makeup brush sets and sponges in Pakistan.' },
  // Need / Concern-wise
  { handle: 'oily-skin', title: 'Best for Oily Skin', col: 'TAG', val: 'need:oily-skin', desc: 'Oil-free, mattifying, and pore-refining skincare and makeup built for humid Pakistani weather.' },
  { handle: 'dry-skin', title: 'Best for Dry Skin', col: 'TAG', val: 'need:dry-skin', desc: 'Deeply hydrating ceramide creams, dewy bases, and nourishing treatments for dry skin.' },
  { handle: 'acne-prone', title: 'Acne-Prone & Blemish Care', col: 'TAG', val: 'need:acne-prone', desc: 'Original salicylic, benzoyl peroxide, azelaic acid, and non-comedogenic acne care in Pakistan.' },
  { handle: 'dark-spots-and-pigmentation', title: 'Dark Spots & Brightening', col: 'TAG', val: 'need:dark-spots', desc: 'Fade acne marks, dullness, and uneven tone with original TXA, Vitamin C, and Niacinamide.' },
  { handle: 'anti-aging', title: 'Anti-Aging & Firming', col: 'TAG', val: 'need:anti-aging', desc: 'Retinol, retinal, peptide, and collagen treatments for smooth, firm, youthful skin.' },
  { handle: 'sensitive-skin', title: 'Sensitive & Barrier Repair', col: 'TAG', val: 'need:sensitive-skin', desc: 'Gentle, dermatologist-loved formulas that soothe redness and repair your skin barrier.' },
  { handle: 'damaged-hair-repair', title: 'Damaged Hair Repair', col: 'TAG', val: 'need:hair-repair', desc: 'Peptide and bond-building treatments for bleached, heat-damaged, and frizzy hair.' },
  { handle: 'hair-growth-and-scalp', title: 'Hair Growth & Scalp Care', col: 'TAG', val: 'need:hair-growth', desc: 'Rosemary oils, scalp treatments, and growth boosters in Pakistan.' },
  { handle: 'long-wear-makeup', title: 'Long-Wear & Waterproof Makeup', col: 'TAG', val: 'need:long-wear', desc: 'Heat-resistant, smudge-proof foundations, lip tints, and setting sprays for Pakistani events.' },
];

// ── Dry-run against public storefront JSON ───────────────────────────────────
async function runDryPublic() {
  const products = [];
  for (let page = 1; page <= 10; page++) {
    const res = await fetch(`${PUBLIC_BASE}/products.json?limit=250&page=${page}`);
    if (!res.ok) break;
    const data = await res.json();
    if (!data.products?.length) break;
    products.push(...data.products);
    if (data.products.length < 250) break;
  }

  const brandSet = new Set();
  const typeCounts = {};
  const needCounts = {};
  let vendorChanges = 0;
  let typeChanges = 0;
  let tagAdditions = 0;

  for (const p of products) {
    const newVendor = normalizeVendor(p.vendor, p.title);
    if (newVendor !== (p.vendor || '').trim()) vendorChanges++;
    brandSet.add(newVendor);

    const newType = classifyProductType(p.title, p.product_type);
    if (newType !== (p.product_type || '').trim()) typeChanges++;
    typeCounts[newType] = (typeCounts[newType] || 0) + 1;

    const existingTags = Array.isArray(p.tags)
      ? p.tags.map((t) => String(t).trim())
      : String(p.tags || '').split(',').map((t) => t.trim()).filter(Boolean);
    const needTags = computeNeedTags(p.title, p.body_html, newType);
    for (const nt of needTags) {
      needCounts[nt] = (needCounts[nt] || 0) + 1;
      if (!existingTags.includes(nt)) tagAdditions++;
    }
  }

  console.log(JSON.stringify({
    mode: 'DRY_PUBLIC',
    totalProducts: products.length,
    uniqueBrandsAfter: brandSet.size,
    vendorChanges,
    typeChanges,
    uniqueTypesAfter: Object.keys(typeCounts).length,
    tagAdditions,
    typeCounts: Object.fromEntries(Object.entries(typeCounts).sort((a, b) => b[1] - a[1])),
    needCounts: Object.fromEntries(Object.entries(needCounts).sort((a, b) => b[1] - a[1])),
    smartCollectionsPlanned: SMART_COLLECTIONS.length
  }, null, 2));
}

// ── Shopify Admin API helpers ────────────────────────────────────────────────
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
  if (!res.ok) throw new Error(`token exchange failed ${res.status}: ${text.slice(0, 200)}`);
  const json = JSON.parse(text);
  if (!json.access_token) throw new Error('no access_token');
  return json.access_token;
}

async function gql(token, query, variables = {}, attempt = 0) {
  const res = await fetch(`https://${STORE}/admin/api/${API_VERSION}/graphql.json`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': token },
    body: JSON.stringify({ query, variables })
  });
  if (res.status === 429 && attempt < 5) {
    await sleep(1200 * (attempt + 1));
    return gql(token, query, variables, attempt + 1);
  }
  const json = await res.json();
  if (json.errors?.length) {
    const throttled = json.errors.some((e) => e.extensions?.code === 'THROTTLED');
    if (throttled && attempt < 5) {
      await sleep(1200 * (attempt + 1));
      return gql(token, query, variables, attempt + 1);
    }
    throw new Error(JSON.stringify(json.errors).slice(0, 300));
  }
  return json.data;
}

async function runAdmin() {
  if (!CLIENT_ID || !CLIENT_SECRET) {
    console.error('BRANDLOVERS_CLIENT_ID and BRANDLOVERS_CLIENT_SECRET must be set.');
    process.exit(1);
  }
  const token = await getToken();
  const restHeaders = { 'X-Shopify-Access-Token': token, 'Content-Type': 'application/json' };

  // 1. Fetch all active products
  let cursor = null;
  const products = [];
  do {
    const data = await gql(token, `
      query ($cursor: String) {
        products(first: 100, after: $cursor, query: "status:active") {
          pageInfo { hasNextPage endCursor }
          nodes { id handle title vendor productType tags descriptionHtml }
        }
      }
    `, { cursor });
    const conn = data.products;
    products.push(...conn.nodes);
    cursor = conn.pageInfo.hasNextPage ? conn.pageInfo.endCursor : null;
  } while (cursor);

  console.log(`Loaded ${products.length} active products. Mode: ${APPLY ? 'APPLY' : 'DRY_RUN'}`);

  let updated = 0;
  let skipped = 0;
  let failed = 0;

  for (const p of products) {
    const newVendor = normalizeVendor(p.vendor, p.title);
    const newType = classifyProductType(p.title, p.productType);
    const existingTags = Array.isArray(p.tags) ? p.tags.map((t) => String(t).trim()).filter(Boolean) : [];
    const needTags = computeNeedTags(p.title, p.descriptionHtml, newType);
    const mergedTags = [...new Set([...existingTags, ...needTags])];

    const vChanged = newVendor !== (p.vendor || '').trim();
    const tChanged = newType !== (p.productType || '').trim();
    const tagsChanged = mergedTags.length !== existingTags.length;

    if (!vChanged && !tChanged && !tagsChanged) {
      skipped++;
      continue;
    }

    if (!APPLY) {
      updated++;
      continue;
    }

    try {
      const input = { id: p.id };
      if (vChanged) input.vendor = newVendor;
      if (tChanged) input.productType = newType;
      if (tagsChanged) input.tags = mergedTags;

      const data = await gql(token, `
        mutation ($input: ProductInput!) {
          productUpdate(input: $input) {
            product { id }
            userErrors { field message }
          }
        }
      `, { input });
      const errs = data.productUpdate?.userErrors || [];
      if (errs.length) throw new Error(JSON.stringify(errs));
      updated++;
      await sleep(180);
    } catch (e) {
      failed++;
      console.error(`FAIL ${p.handle}: ${e.message}`);
    }
  }

  console.log(`Products -> updated: ${updated}, skipped: ${skipped}, failed: ${failed}`);

  // 2. Fetch existing smart/custom collections by handle
  const existingHandles = new Set();
  for (let page = 1; page <= 5; page++) {
    const r1 = await fetch(`https://${STORE}/admin/api/${API_VERSION}/smart_collections.json?limit=250&fields=id,handle`, { headers: restHeaders });
    if (r1.ok) {
      const j = await r1.json();
      for (const c of j.smart_collections || []) existingHandles.add(c.handle);
      if ((j.smart_collections || []).length < 250) break;
    } else break;
  }
  for (let page = 1; page <= 5; page++) {
    const r2 = await fetch(`https://${STORE}/admin/api/${API_VERSION}/custom_collections.json?limit=250&fields=id,handle`, { headers: restHeaders });
    if (r2.ok) {
      const j = await r2.json();
      for (const c of j.custom_collections || []) existingHandles.add(c.handle);
      if ((j.custom_collections || []).length < 250) break;
    } else break;
  }

  let collsCreated = 0;
  let collsSkipped = 0;
  let collsFailed = 0;

  for (const spec of SMART_COLLECTIONS) {
    if (existingHandles.has(spec.handle)) {
      collsSkipped++;
      continue;
    }
    if (!APPLY) {
      collsCreated++;
      continue;
    }
    try {
      const payload = {
        smart_collection: {
          title: spec.title,
          handle: spec.handle,
          body_html: `<p>${spec.desc}</p>`,
          published: true,
          disjunctive: false,
          rules: [
            {
              column: spec.col === 'TYPE' ? 'type' : 'tag',
              relation: 'equals',
              condition: spec.val
            }
          ]
        }
      };
      const res = await fetch(`https://${STORE}/admin/api/${API_VERSION}/smart_collections.json`, {
        method: 'POST',
        headers: restHeaders,
        body: JSON.stringify(payload)
      });
      if (!res.ok) {
        const txt = await res.text();
        throw new Error(`HTTP ${res.status}: ${txt.slice(0, 200)}`);
      }
      collsCreated++;
      await sleep(220);
    } catch (e) {
      collsFailed++;
      console.error(`COLL FAIL ${spec.handle}: ${e.message}`);
    }
  }

  console.log(`Smart Collections -> created: ${collsCreated}, skipped(existed): ${collsSkipped}, failed: ${collsFailed}`);
}

if (DRY_PUBLIC) {
  runDryPublic().catch((e) => { console.error(e); process.exit(1); });
} else {
  runAdmin().catch((e) => { console.error(e); process.exit(1); });
}

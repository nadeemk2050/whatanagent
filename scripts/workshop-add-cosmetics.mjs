// Register the cosmetics store's test preview in the Websites Workshop.
//
//   node scripts/workshop-add-cosmetics.mjs
//
// Writes the same Firestore documents the Workshop UI reads:
//   appData/seoAgent.sites[KEY]        (health checks + SEO agent awareness)
//   appData/websitesWorkshop.sites     (register row: host, pages, engineers)
//   appData/websitesWorkshop.process   (facts + 40-step pipeline statuses)
//   appData/websitesWorkshop.todos     (next actions)
//   appData/websitesWorkshop.keywords  (target queries)
//
// Safe to re-run: every write is a merge, existing todos are kept.
import { initializeApp } from 'firebase/app';
import { getFirestore, doc, getDoc, setDoc } from 'firebase/firestore';

const firebaseConfig = {
  apiKey: 'AIzaSyDGhwmtpHazLrDWDXjK3WoGPh610mrJeaI',
  authDomain: 'whatanagent-a1e59.firebaseapp.com',
  projectId: 'whatanagent-a1e59',
  storageBucket: 'whatanagent-a1e59.firebasestorage.app',
  messagingSenderId: '410197132578',
  appId: '1:410197132578:web:97cfc3ae33f39ed3df917b'
};

const db = getFirestore(initializeApp(firebaseConfig));
const KEY = 'cosmetics-preview';
const URL = 'https://whatanagent.duckdns.org/cosmetics-preview/';
const NOW = Date.now();
const force = process.argv.includes('--force');

const seoSnap = await getDoc(doc(db, 'appData', 'seoAgent'));
const wsSnap = await getDoc(doc(db, 'appData', 'websitesWorkshop'));
const seo = seoSnap.exists() ? seoSnap.data() : {};
const ws = wsSnap.exists() ? wsSnap.data() : {};

// Reuse whichever engineer already runs the other sites, so the register is coherent.
const knownEngineers = new Set();
for (const s of Object.values(ws.sites || {})) (s.engineers || []).forEach((e) => knownEngineers.add(e));
const engineer = knownEngineers.values().next().value || 'shirazi-azgl';

const NOTES = [
  'TEST PREVIEW ONLY - static single-file page generated from cosmetics/db/items.batch-01.csv by cosmetics/tools/make-preview.mjs. It is noindex,nofollow and must never be pointed at a domain or added to Search Console.',
  'Purpose: let the owner check mobile layout, category filters, quick view, cart drawer and the WhatsApp order handoff before the real app is built.',
  'Data: 12 of ~700 SKUs normalised (SKU scheme BRAND-PRODUCT-SHADE-SIZE). 3 have no price yet (Sheglam Puffs, NARS Ginger concealer, NYX Dewy spray) and 3 competitor lookups returned the wrong product, so those cards use an initials tile instead of a misleading photo.',
  'Images: 9 brand images hot-linked from a retailer CDN with provenance recorded (source_url + source_kind=placeholder + license_status=replace_before_launch). Publish gate in cosmetics/db/schema.sql blocks launch until they are replaced by brand asset packs or own photos.',
  'Prices in the preview are MARKET REFERENCES from public competitor data (highfy.pk, colorshow.pk, kbeautyvanity.com), not our selling prices.',
  'Research: competitor benchmark + match-quality table in cosmetics/docs/BATCH-01-RESEARCH.md. Notable gaps: NYX setting sprays 2,449 vs 4,125 (68%), NARS NRLW 13,299 vs 16,875 (27%), e.l.f. lip oil 3,779 vs 4,875 (29%). Nobody publishes shade-level pages for e.l.f. concealers or NARS Ginger.',
  'Planned stack: Next.js (App Router, standalone) + PostgreSQL on the existing Tencent VPS (Mumbai/Singapore), Cloudflare HTML cache with Cache-Tag purge, sharp image pipeline. Commerce scope excludes payment gateway, courier API and tax engine by design - orders are saved first, then handed to WhatsApp for COD / bank transfer.',
  'Deployment: separate systemd unit (cosmetics.service, port 3100) behind nginx. It is NOT part of index.js - the WhatsApp/agent app stays untouched.'
].join('\n');

// ------------------------------------------------------------------- health
async function healthCheck(url) {
  const started = Date.now();
  try {
    const res = await fetch(url, { redirect: 'follow' });
    return { ok: res.ok, status: res.status, ms: Date.now() - started, checkedAt: Date.now(), error: '', https: res.url.startsWith('https://') };
  } catch (e) {
    return { ok: false, status: 0, ms: Date.now() - started, checkedAt: Date.now(), error: e.message };
  }
}
const health = await healthCheck(URL);

// ------------------------------------------------------------------ register
const seoSite = {
  ...((seo.sites || {})[KEY] || {}),
  url: URL,
  cmsPlatform: 'Static preview - custom Next.js + PostgreSQL planned',
  cmsAdminUrl: '',
  cmsNote: 'No CMS yet. The preview is one generated HTML file; the app will render from Postgres and be managed through its own admin.',
  sitemapUrl: '',
  hostPanelProvider: 'Tencent Cloud VPS (nginx) - Cloudflare planned',
  hostPanelUrl: 'https://console.tencentcloud.com',
  gscPropertyUrl: '',
  notes: NOTES,
  updatedAt: NOW
};

const wsSite = {
  ...((ws.sites || {})[KEY] || {}),
  name: 'Cosmetics Store - test preview',
  url: URL,
  engineers: [engineer],
  approvedBy: 'Nadeem Khan (owner) - 2026-11-29',
  approvals: {
    'cms.username': false,
    'cms.appPassword': false,
    'cms.adminUrl': false,
    'server.panel': false,
    'server.ftp': false,
    'dns.registrar': false,
    'cloud.cfToken': false,
    'growth.gsc': false,
    'growth.analytics': false,
    'growth.meta': false,
    'approval.owner': true
  },
  notes: NOTES,
  host: {
    provider: 'Tencent Cloud',
    server: 'Existing VPS (shared with the WhatsApp agent app)',
    cdn: 'None yet - nginx serves the static preview; Cloudflare in front for the app',
    panelUrl: 'https://console.tencentcloud.com',
    panelNote: 'Preview path /cosmetics-preview/ under the existing whatanagent.duckdns.org vhost. Production will be its own systemd unit (cosmetics.service :3100) behind nginx.'
  },
  pages: { count: 1, source: 'static preview (noindex)' },
  health,
  addedAt: ((ws.sites || {})[KEY] || {}).addedAt || NOW,
  updatedAt: NOW
};

// ------------------------------------------------------------------- process
const S = (status, note) => ({ status, note, at: NOW });
const steps = {
  'gsc-property': S('todo', 'Needs a real domain first. The preview host is a staging path and must stay out of Search Console.'),
  'index-follow': S('na', 'Preview is deliberately noindex,nofollow. Removed when the production domain goes live.'),
  'robots-txt': S('todo', 'Static preview has no robots.txt; the Next.js app will serve one with the sitemap and explicit Allow rules for GPTBot, ClaudeBot, PerplexityBot and Bingbot.'),
  'sitemap-google': S('todo', 'Sitemap index generated from the catalogue after launch (shard at 10k URLs, truthful lastmod).'),
  'bing-property': S('todo', 'After the domain exists. Bing also feeds Copilot and ChatGPT search.'),
  'sitemap-bing': S('todo', 'Same sitemap index.'),
  indexnow: S('todo', 'Key file at the site root; ping on every publish.'),
  canonicals: S('todo', 'Next.js will emit a self-referencing canonical per route; shade/size variants canonicalise to the product page.'),
  'www-redirect': S('todo', 'One hostname only, 301 with path preserved.'),
  schema: S('todo', 'Planned: Product + Offer + availability + AggregateRating, BreadcrumbList, ItemList, Organization, FAQPage. Note the three competitors ship none of this on collection pages.'),
  'internal-links': S('todo', 'Catalogue hub -> category -> product, plus brand pages and related products.'),
  'llms-txt': S('todo', 'Generated from the catalogue for AI crawlers.'),
  ga4: S('todo', 'GA4 + Meta + TikTok pixels; server-side events from /api/orders so COD orders are measurable.'),
  'ga4-gsc': S('todo', 'Link after both exist.'),
  gbp: S('todo', 'Retail store: open after the pickup/dispatch address is confirmed.'),
  'facebook-page': S('todo', 'Meta pixel + catalogue used for ads; page to be created with the brand.'),
  linkedin: S('na', 'Not a B2B brand.'),
  directories: S('todo', 'Local beauty/retail citations with identical NAP once the address is public.'),
  reviews: S('todo', 'HIGH PRIORITY. All three competitors have near-zero reviews (Highfy flagship product: "No reviews", KBeautyVanity: no review app at all). Review capture keyed by order id + photo, moderation queue.'),
  'case-studies': S('na', 'Consumer store, not a project business.'),
  'core-web-vitals': S('doing', 'Preview HTML is 19.7 KB with no framework JS. CWV to be measured on the Next.js build (target LCP < 2.0s on 4G).'),
  'image-optimisation': S('doing', 'Pipeline chosen: sharp -> WebP/AVIF at 450/900/1600 on the VPS. 9 placeholder images recorded with provenance.'),
  'caching-cdn': S('doing', 'Static file behind nginx today. Planned: Cloudflare HTML cache with Cache-Tag purge in batches (Free plan: 100 ops/request, 5 req/min).'),
  'plugin-audit': S('done', 'No CMS, no plugins, no framework in the preview - one HTML file.'),
  'mobile-ux': S('done', 'Mobile-first: 2-column grid at 360px, 44px+ tap targets, cart drawer, quick-view sheet.'),
  'https-mixed': S('done', 'HTTPS only. Placeholder images are hot-linked from a brand CDN and are replaced before launch (see cosmetics/docs/IMAGE-POLICY.md).'),
  'homepage-copy': S('doing', 'Preview copy is a placeholder ("Your Cosmetics Store"); real brand name, H1 and meta land with the app.'),
  'material-meta': S('todo', 'One unique title + H1 per product and per category, shade-level pages for high-demand shades (nobody covers these).'),
  'faq-schema': S('todo', 'Per-product FAQ (how to use, expiry, authenticity) and per-category buying FAQ.'),
  'alt-text': S('todo', 'Alt text template per product: brand + shade + size + "in Pakistan".'),
  'nap-consistency': S('todo', 'Phone/WhatsApp/address to be fixed before launch.'),
  'contact-page': S('todo', 'Contact page with WhatsApp deep link, phone, hours, pickup address.'),
  'legal-pages': S('todo', 'Refund/return, privacy, terms, authenticity statement (DRAP-compliant wording for imported cosmetics).')
};

const processEntry = {
  ...((ws.process || {})[KEY] || {}),
  name: 'Cosmetics Store - test preview',
  url: URL,
  facts: {
    stack: 'Preview: one static HTML file (19.7 KB). Production: Next.js App Router (standalone) + PostgreSQL on the existing Tencent VPS, separate systemd unit on :3100, nginx reverse proxy.',
    host: 'Tencent Cloud VPS (shared with the WhatsApp agent app, isolated process) - Cloudflare planned in front for HTML cache + WAF.',
    catalogue: '12 of ~700 SKUs imported. Schema supports products, variants (shade/size), images with provenance, orders with price snapshots, reviews, redirects.',
    pipeline: 'cosmetics/tools/import-items.mjs: CSV -> validation report -> idempotent SQL. cosmetics/tools/make-preview.mjs: CSV -> static preview.',
    orders: 'Explicitly out of scope: payment gateway, courier API, COD reconciliation, tax engine, BNPL. Order is saved in Postgres first, then WhatsApp opens with the order id, total and item count.',
    images: 'Brand images only; placeholders carry source_url + license_status=replace_before_launch. Publish gate query blocks launch while any active product still has a placeholder.',
    research: 'Competitor benchmarks from highfy.pk (9,238 SKUs / 3,124 collections), colorshow.pk (4,267 / 531) and kbeautyvanity.com (428 / 135). Full teardown in cosmetics/docs/BATCH-01-RESEARCH.md.',
    notes: 'Preview only - noindex, no sitemap, no analytics. Domain not bought yet; Brandlovers (2022, 42k impressions) is the alternative if the owner prefers an aged domain.'
  },
  steps
};

// --------------------------------------------------------------------- todos
const existingTodos = Array.isArray((ws.todos || {})[KEY]) ? ws.todos[KEY] : [];
const have = new Set(existingTodos.map((t) => t.text));
const wants = [
  ['Buy the real domain (or take over Brandlovers)', 'Either a fresh domain (~$5-10 first year) or the 2022 Brandlovers domain with 42.3k impressions. The preview host must never be indexed, so the decision does not block the build.'],
  ['Send the remaining 41 pages of the stock list', 'CSV or XLSX export preferred. Needed columns: product name, shade, size, qty, cost price.'],
  ['Confirm the cost price rule', 'Three SKUs currently have no usable market price (Sheglam Puffs, NARS Ginger concealer, NYX Dewy spray). No price = no publish.'],
  ['Provide the WhatsApp order number', 'Digits only, international form (92...). Enables the Send-order button in the preview and the production handoff.'],
  ['Request brand image packs from distributors', 'Template is in cosmetics/docs/IMAGE-POLICY.md. One email per brand replaces every placeholder legally.'],
  ['Scaffold the Next.js app + Postgres on the VPS', 'Route handlers for orders and internal sync, catalogue and product pages, admin order list, packing sheet.'],
  ['Implement order capture + WhatsApp handoff', 'Postgres row first (idempotency key, price snapshot), then wa.me link with order id + total + item count.'],
  ['Publish catalogue with sitemap + schema', 'Sitemap index, Product/Offer/Breadcrumb/Organization JSON-LD, IndexNow on publish.'],
  ['Open GSC + Bing + GA4 after the domain', 'Domain property, sitemap submission, GA4 with server-side order events and Meta/TikTok pixels.']
];
const todos = wants
  .filter(([text]) => force || !have.has(text))
  .map(([text, suggestion]) => ({
    id: 'td-' + Math.random().toString(36).slice(2, 12),
    text, suggestion, by: 'workshop-cli', byName: 'Workshop Engineer',
    status: 'todo', createdAt: NOW, updatedAt: NOW
  }));

// ------------------------------------------------------------------ keywords
const keywords = [
  'korean skincare pakistan', 'original cosmetics pakistan', 'makeup online pakistan',
  'la roche posay pakistan', 'cicaplast baume b5 price in pakistan',
  'nars radiant creamy concealer pakistan', 'nars ginger concealer price',
  'elf hydrating camo concealer fair warm', 'elf camo concealer shades pakistan',
  'nyx setting spray price in pakistan', 'nyx dewy finish vs matte',
  'benefit benetint price in pakistan', 'elf glow reviver lip oil guava',
  'sheglam color bloom liquid blush love cake', 'arencia vitamin c booster pakistan',
  'authentic makeup store karachi', 'cosmetics cod pakistan'
];

// -------------------------------------------------------------------- write
await setDoc(doc(db, 'appData', 'seoAgent'), { sites: { [KEY]: seoSite }, updatedAt: NOW }, { merge: true });

const patch = {
  sites: { [KEY]: wsSite },
  process: { [KEY]: processEntry },
  keywords: { [KEY]: keywords },
  updatedAt: NOW
};
if (todos.length) patch.todos = { [KEY]: [...todos, ...existingTodos] };
await setDoc(doc(db, 'appData', 'websitesWorkshop'), patch, { merge: true });

// ------------------------------------------------------------------- verify
const back = await getDoc(doc(db, 'appData', 'websitesWorkshop'));
const after = back.data() || {};
const entry = (after.process || {})[KEY] || {};
const done = Object.values(entry.steps || {}).filter((s) => s.status === 'done').length;
const total = Object.keys(entry.steps || {}).length;

console.log('Registered ' + KEY + ' in the Websites Workshop');
console.log('  name        : ' + ((after.sites || {})[KEY] || {}).name);
console.log('  url         : ' + ((after.sites || {})[KEY] || {}).url);
console.log('  health      : ' + (health.ok ? 'ok ' + health.status + ' (' + health.ms + ' ms)' : 'DOWN ' + health.status));
console.log('  engineer    : ' + (((after.sites || {})[KEY] || {}).engineers || []).join(', '));
console.log('  process     : ' + total + ' steps (' + done + ' done)');
console.log('  todos       : ' + (((after.todos || {})[KEY]) || []).length);
console.log('  keywords    : ' + (((after.keywords || {})[KEY]) || []).length);
process.exit(0);

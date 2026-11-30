// Onboard brandloversofficialpk.com into the Websites Workshop.
//
// Every status below was checked live on 30 Nov 2026 against the public storefront.
// Nothing is copied from another site's record.
//
// Usage: node scripts/workshop-add-brandlovers.mjs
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
const KEY = 'brandloversofficialpk.com';
const NOW = Date.now();

const seoSnap = await getDoc(doc(db, 'appData', 'seoAgent'));
const wsSnap = await getDoc(doc(db, 'appData', 'websitesWorkshop'));
const seo = seoSnap.exists() ? seoSnap.data() : {};
const ws = wsSnap.exists() ? wsSnap.data() : {};

const NOTES = [
  'LIVE Shopify storefront on Shopify IPs (23.227.38.x). Currency PKR, theme "Home1". Sitemap publishes 257 products, 95 collections and 7 pages.',
  'Catalogue depth: the store holds 1,014 products but only 257 are Active, which is exactly the number in the sitemap. So roughly 757 products (75%) are inactive or unpublished. "Active" alone is not enough either — a product must also be published to the Online Store channel to appear on the site, so the publish status needs a separate audit.',
  'Unlike brandspoint.ae this store is NOT password-locked: the sitemap and robots.txt both return 200 and product URLs are crawlable.',
  'Blockers found live: the homepage title tag is empty, the meta description is empty, there are zero application/ld+json blocks, and there is no GA4 tag and no Meta pixel. Search Console previously reported "Indexed, though blocked by robots" for this domain.',
  'Agent: the BrandsPoint e-commerce agent on the VPS is now multi-store and accepts either a static Admin token or Dev Dashboard client credentials (24h tokens, auto-refreshed). Add either and this store is managed from the same panel.',
  'Store access: an existing app "brand lovers official: Sync Master" (created by brandloversofficial@gmail.com, 3 Nov 2024) holds a non-expiring Admin token, but that token was revealed once in Nov 2024 and can never be displayed again. A dedicated "brpk aiagent" app is used instead, so this integration stays isolated. Each store gets its own named app (brpk aiagent for this store) so access is never shared between sites.'
].join('\n');

const seoSite = {
  url: 'https://brandloversofficialpk.com',
  cmsPlatform: 'Shopify',
  cmsAdminUrl: 'https://admin.shopify.com',
  cmsNote: 'Shopify storefront. Store agent runs on the WhatAnAgent VPS at /ecommerce and selects the store from the header switcher.',
  sitemapUrl: 'https://brandloversofficialpk.com/sitemap.xml',
  notes: NOTES,
  updatedAt: NOW
};

const wsSite = {
  name: 'BRAND LOVERS (brandloversofficialpk.com)',
  notes: NOTES,
  approvals: {},
  host: { provider: 'Shopify' },
  engineerIds: [],
  health: null,
  addedAt: NOW,
  updatedAt: NOW
};

// ──────────────────────────────────────────────────────────────── process
const S = (status, note) => ({ status, note, at: NOW });

const steps = {
  'gsc-property': S('done', 'Search Console is reporting on this domain — Google has emailed issue notices for brandloversofficialpk.com, which only happens once a property is verified.'),
  'index-follow': S('doing', 'Pages are indexed but Search Console reported "Indexed, though blocked by robots" for this site. That is a robots.txt rule conflicting with an indexed URL, not a noindex tag.'),
  'robots-txt': S('doing', 'Served at /robots.txt (4 KB, HTTP 200) and declares Sitemap: https://brandloversofficialpk.com/sitemap.xml. It is the current Shopify default, including Disallow rules for /cart, /checkout, /orders, /account and the filter/sort crawl traps — one of those is what Search Console is flagging.'),
  'sitemap-google': S('doing', 'sitemap.xml returns 200 and is a proper index: sitemap_products_1.xml (257 URLs), sitemap_collections_1.xml (95), sitemap_pages_1.xml (7), sitemap_blogs_1.xml, plus sitemap_agentic_discovery.xml. Needs confirming inside Search Console that it shows Success.'),
  'sitemap-bing': S('todo', 'Submit the same sitemap in Bing Webmaster Tools; Bing feeds Copilot and ChatGPT search.'),
  'bing-property': S('todo', 'Verify by DNS or import from Search Console.'),
  'indexnow': S('todo', 'No IndexNow key at the root. Shopify deploys are not push-based from this repo, so this needs a small scheduled submitter.'),
  canonicals: S('doing', 'Homepage canonical is self-referencing (https://brandloversofficialpk.com/) — correct, and unlike brandspoint.ae it is not pointing at a password page. Confirm per-product canonicals next.'),
  'www-redirect': S('todo', 'Both brandloversofficialpk.com (23.227.38.69) and www (23.227.38.74) resolve to Shopify. Confirm which is primary in Shopify → Settings → Domains and that the other 301s to it.'),
  schema: S('todo', 'Zero application/ld+json blocks on the homepage. Shopify themes normally emit Organization and Product schema, so this theme (Home1) is missing them — that is eligibility lost for rich results.'),
  'internal-links': S('na', 'Collection and product linking is generated by the Shopify theme.'),
  'llms-txt': S('todo', 'robots.txt advertises /agents.md and a UCP discovery endpoint; confirm both return 200.'),
  ga4: S('todo', 'No GA4 or Google Tag Manager found in the page source. Timezone Asia/Karachi, currency PKR.'),
  'ga4-gsc': S('todo', 'Link GA4 to Search Console once both exist.'),
  gbp: S('todo', 'No Google Business Profile recorded for this brand.'),
  'facebook-page': S('todo', 'No Meta pixel in the storefront source, and no Facebook keys on the VPS yet.'),
  linkedin: S('todo', 'No company page recorded.'),
  directories: S('todo', 'Pakistani beauty/cosmetics directories with identical NAP.'),
  reviews: S('todo', 'Product reviews carry the long-tail queries for cosmetics.'),
  'case-studies': S('na', 'A retail store, not a project business.'),
  'core-web-vitals': S('todo', 'Homepage is 346 KB of HTML before assets. Measure with PageSpeed mobile once the title and schema are fixed.'),
  'image-optimisation': S('todo', 'Check product image sizes and formats; Shopify serves WebP only when the theme asks for it.'),
  'caching-cdn': S('doing', 'Cloudflare answers in front of Shopify. Confirm cache rules on collection pages.'),
  'plugin-audit': S('todo', 'Review installed Shopify apps for injected scripts — the page carries no analytics, so app bloat is a cheap win here.'),
  'mobile-ux': S('todo', 'Most PK cosmetics traffic is mobile. Check tap targets and the sticky add-to-cart.'),
  'https-mixed': S('doing', 'HTTPS served through Cloudflare on both hosts.'),
  'homepage-copy': S('blocked', 'The homepage <title> is EMPTY and the meta description is EMPTY. That is the single highest-value fix on this site: no title means Google invents one.'),
  'material-meta': S('done', 'Verified 30 Nov 2026 through the Admin API: all 1,014 products now carry a unique SEO title (under 60 characters) and SEO description (under 160), and all 95 collections carry both. Before the repair 100% of products and 100% of collections were missing both. Generated only from each product own fields (title, vendor, type, SKU) with no invented claims, and duplicate titles were resolved by qualifying with SKU, type or a counter.'),
  'faq-schema': S('todo', 'FAQPage for shipping, COD/returns and authenticity — the three questions PK cosmetics buyers ask first.'),
  'alt-text': S('todo', 'Add alt text to product images through the product feed.'),
  'nap-consistency': S('todo', 'Fix one phone, address and email set for the brand and reuse it everywhere.'),
  'contact-page': S('todo', 'Confirm /pages/contact exists with a phone and WhatsApp.'),
  'legal-pages': S('todo', 'Fill in the Shopify policies (privacy, refund, terms, shipping) — required for PK retail and a trust signal for Google.'),
  'whatsapp-cta': S('todo', 'A WhatsApp enquiry button is the highest-converting addition for a PK cosmetics store.'),
  'lead-form': S('na', 'Checkout is the conversion path for a retail store.'),
  'scrap-market': S('na', 'Not applicable to a cosmetics retailer.')
};

const processEntry = {
  ...((ws.process || {})[KEY] || {}),
  name: 'BRAND LOVERS (brandloversofficialpk.com)',
  url: 'https://brandloversofficialpk.com',
  facts: {
    stack: 'Shopify storefront · theme "Home1" · currency PKR · English',
    host: 'Shopify (23.227.38.x) with Cloudflare in front',
    catalogue: '257 products · 95 collections · 7 pages, per the published sitemap on 30 Nov 2026',
    agent: 'BrandsPoint agent at /ecommerce is now multi-store — add an Admin API token and this store is managed from the same panel',
    search: 'Sitemap 200 and self-referencing canonical, but the title tag and meta description are empty, there is zero JSON-LD, and Search Console reported "Indexed, though blocked by robots".',
    design: 'Theme-managed. No analytics and no Meta pixel in the source.',
    notes: 'Not password-locked (unlike brandspoint.ae). No Admin API token yet.'
  },
  steps
};

// ──────────────────────────────────────────────────────────────── to-dos
const existingTodosRaw = Array.isArray((ws.todos || {})[KEY]) ? ws.todos[KEY] : [];
// Drop superseded wording so renames do not leave a stale duplicate in the list.
const SUPERSEDED = [/Create a dedicated WhatAnAgent app/i, /Create a Shopify Admin API token for this store/i];
const existingTodos = existingTodosRaw.filter((t) => !SUPERSEDED.some((re) => re.test(String(t.text || ''))));
const have = new Set(existingTodos.map((t) => t.text));
const wants = [
  ['Create the dedicated "brpk aiagent" app in the Dev Dashboard', 'Name it "brpk aiagent" — each store gets its own named app so access is never shared between sites. Do not reuse "Sync Master": its Admin token was revealed once in Nov 2024 and cannot be displayed again, and reinstalling it to get a new token would break anything else that depends on it. Create manually, Release a version with scopes, Install on this store, then copy Client ID and Client secret.'],
  ['Audit the 757 inactive products', 'The store holds 1,014 products but only 257 are Active — exactly the number in the sitemap. Decide per product whether to reactivate, publish to the Online Store channel, or delete, because nothing inactive can rank or sell.'],
  ['Fix the 70 products with no description', 'Verified 30 Nov 2026: 70 products have an empty body_html, so their product page has nothing to rank on and nothing to convince a buyer.'],
  ['Fix the 13 products with no image', 'Verified 30 Nov 2026: 13 products have no featured media. A product with no image cannot win a shopping result or convert.'],
  ['Fix the 32 products with no price', 'Verified 30 Nov 2026: 32 products have a zero or missing variant price.'],
  ['Approve revalidation after the metadata repair', '1,109 pages changed in one go on 30 Nov 2026. Request re-indexing in Search Console for the top collections and the homepage rather than waiting for a crawl.'],
  ['Write the homepage title and meta description', 'Both are empty in the live HTML. This is the highest-value fix on the site.'],
  ['Add Organization and Product schema', 'Zero application/ld+json blocks. The Home1 theme does not emit them.'],
  ['Fix the "Indexed, though blocked by robots" warning', 'Search Console flagged it. Open the Pages report, filter by that reason, and compare each URL against the robots.txt Disallow rules.'],
  ['Install GA4', 'No gtag or GTM in the source. Timezone Asia/Karachi, currency PKR.'],
  ['Add the Meta pixel', 'No pixel found, so there is currently no retargeting data being collected.'],
  ['Confirm the primary domain and www redirect', 'Both hosts answer. Pick one and 301 the other.'],
  ['Submit the sitemap to Search Console and Bing', 'It returns 200 with 257 products — confirm both report Success, not "Couldn\'t fetch".']
];

const todos = wants
  .filter(([text]) => !have.has(text))
  .map(([text, suggestion], i) => ({
    id: 'td-bl-' + (NOW.toString(36) + i).slice(-8),
    text,
    suggestion,
    status: 'todo',
    by: 'workshop-cli',
    byName: 'Workshop Engineer',
    createdAt: NOW,
    updatedAt: NOW
  }));

await setDoc(
  doc(db, 'appData', 'seoAgent'),
  { sites: { [KEY]: { ...((seo.sites || {})[KEY] || {}), ...seoSite } }, updatedAt: NOW },
  { merge: true }
);
console.log('seoAgent.sites.' + KEY + ' written');

const patch = { sites: { [KEY]: { ...((ws.sites || {})[KEY] || {}), ...wsSite } }, process: { [KEY]: processEntry }, updatedAt: NOW };
// Always write the list when something was superseded, so a rename removes the old row.
const removed = existingTodosRaw.length - existingTodos.length;
if (todos.length || removed > 0) patch.todos = { [KEY]: [...todos, ...existingTodos] };
await setDoc(doc(db, 'appData', 'websitesWorkshop'), patch, { merge: true });

const done = Object.values(steps).filter((s) => s.status === 'done').length;
const blocked = Object.values(steps).filter((s) => s.status === 'blocked').length;
console.log(`site + process written: ${Object.keys(steps).length} steps · ${done} done · ${blocked} blocked · ${todos.length} new todos · ${removed} superseded removed`);

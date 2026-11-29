// Onboard brandspoint.ae (BrandsPoint e-commerce) into the Websites Workshop.
//
// Writes the same two Firestore documents the Workshop UI reads, matching the shape
// produced by POST /site in workshopApi.mjs:
//   appData/seoAgent        -> sites[key]  (url, platform, notes)
//   appData/websitesWorkshop -> sites[key]  (name, notes, engineers, approvals)
//
// Safe to re-run: both writes are merged and the existing name/approvals are preserved.
//
// Usage: node scripts/workshop-add-brandspoint.mjs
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
const KEY = 'brandspoint.ae';
const NOW = Date.now();

const NOTES = [
  'LIVE Shopify store (brandspointae.myshopify.com, AED, English). Cosmetics and beauty catalogue mirrored into the Databases for Websites page: 695 products, 736 variants, 3,084 images, 66 collections.',
  'Host: the storefront is Shopify. The store agent (formerly shopifybrandsai on Render) now runs on the Tencent VPS inside WhatAnAgent at /ecommerce, admin-guarded with the same ADMIN_TOKEN as this dashboard.',
  'Agent scope: products, customers, abandoned checkouts, orders, AI SEO (Gemini + DeepSeek), Google Ads, Merchant Center, Search Console indexing, PageSpeed, Facebook and Instagram posting.',
  'Video Studio was removed on purpose (2026-11-29): two ffmpeg routes plus the canvas dependency, so the agent no longer spends RAM or disk on rendering video.',
  'Security: API keys live only in the server .env. The browser bundle no longer embeds the Shopify token, Gemini key, DeepSeek key or Facebook token, and /api/credentials returns capability flags only.',
  'Render is still live as a fallback. Remove it once the VPS agent has run clean for two weeks.'
].join('\n');

const seoSite = {
  url: 'https://brandspoint.ae',
  cmsPlatform: 'Shopify',
  cmsAdminUrl: 'https://admin.shopify.com/store/brandspointae',
  cmsNote: 'Storefront and theme are Shopify-managed. The e-commerce agent runs on the WhatAnAgent VPS at /ecommerce.',
  sitemapUrl: 'https://brandspoint.ae/sitemap.xml',
  notes: NOTES,
  updatedAt: NOW
};

const wsSite = {
  name: 'BRANDSPOINT.AE ECOMMERCE AGENT',
  notes: NOTES,
  approvals: {},
  host: { provider: 'Shopify + Tencent VPS' },
  engineerIds: [],
  health: null,
  addedAt: NOW,
  updatedAt: NOW
};

const seoSnap = await getDoc(doc(db, 'appData', 'seoAgent'));
const wsSnap = await getDoc(doc(db, 'appData', 'websitesWorkshop'));
const seo = seoSnap.exists() ? seoSnap.data() : {};
const ws = wsSnap.exists() ? wsSnap.data() : {};

const prevSeo = (seo.sites || {})[KEY] || {};
const prevWs = (ws.sites || {})[KEY] || {};

await setDoc(
  doc(db, 'appData', 'seoAgent'),
  { sites: { [KEY]: { ...prevSeo, ...seoSite } }, updatedAt: NOW },
  { merge: true }
);
console.log('seoAgent.sites.' + KEY + ' written');

await setDoc(
  doc(db, 'appData', 'websitesWorkshop'),
  {
    sites: {
      [KEY]: {
        ...prevWs,
        ...wsSite,
        // keep whatever was already assigned / approved
        name: prevWs.name || wsSite.name,
        approvals: { ...(prevWs.approvals || {}), ...wsSite.approvals },
        engineers: prevWs.engineers || [],
        addedAt: prevWs.addedAt || NOW
      }
    },
    updatedAt: NOW
  },
  { merge: true }
);
console.log('websitesWorkshop.sites.' + KEY + ' written as "' + (prevWs.name || wsSite.name) + '"');

// ──────────────────────────────────────────────────────────────── process
// Every status below was checked live on 29 Nov 2026. Nothing is assumed.
const S = (status, note) => ({ status, note, at: NOW });

const steps = {
  'gsc-property': S('blocked', 'Cannot be verified while the storefront is password-locked. Do this straight after the password is removed.'),
  'index-follow': S('blocked', 'Not a noindex tag — the whole storefront is in password mode. Every URL (home and /products/…) returns the same 133 KB password page with a password input, so Google can only ever see that one page.'),
  'robots-txt': S('doing', 'Served at /robots.txt with sensible Disallow rules (/admin, /cart, /checkout, /orders, /account) and an agent-instructions line pointing at /agents.md. It declares no Sitemap: directive because there is no sitemap to declare.'),
  'sitemap-google': S('blocked', '/sitemap.xml returns 404, as do /sitemap.xml?page=1 and /sitemap_products_1.xml. Shopify normally generates a sitemap index automatically, so this plus the password lock points at storefront access restrictions rather than a theme problem.'),
  'sitemap-bing': S('blocked', 'Nothing to submit until /sitemap.xml returns 200.'),
  'bing-property': S('todo', 'Verify by DNS or import from Search Console once the store is public.'),
  'indexnow': S('todo', 'No IndexNow key at the root. Shopify deploys are not push-based from this repo, so this needs a small scheduled submitter rather than a deploy hook.'),
  canonicals: S('blocked', 'The homepage canonical is https://brandspoint.ae/password — the canonical of the lock screen, not the store. Every product URL inherits it, so all 695 products would compete as duplicates of one page.'),
  'www-redirect': S('todo', 'www and http did not answer during the check; confirm the primary domain in Shopify → Settings → Domains and that www 301s to the apex.'),
  schema: S('todo', 'Zero application/ld+json blocks on the storefront. Shopify themes ship Organization/Product/BreadcrumbList by default, so their absence confirms the password page is all that is being served.'),
  'internal-links': S('na', 'Collection and product linking is generated by the Shopify theme.'),
  'llms-txt': S('todo', 'robots.txt advertises /agents.md and a UCP discovery endpoint; confirm both return 200 once the store is public.'),
  ga4: S('todo', 'Timezone Asia/Dubai, currency AED. Add the GA4 tag through Shopify → Customer events or an app.'),
  'ga4-gsc': S('todo', 'Link GA4 to Search Console once both exist.'),
  gbp: S('todo', 'No Google Business Profile recorded for BrandsPoint.'),
  'facebook-page': S('todo', 'Facebook/Instagram keys are not on the VPS yet, so auto-posting cannot run. FACEBOOK_PAGE_ID, FACEBOOK_PAGE_ACCESS_TOKEN and INSTAGRAM_BUSINESS_ACCOUNT_ID must be added to the server .env.'),
  linkedin: S('todo', 'No LinkedIn company page recorded.'),
  directories: S('todo', 'UAE beauty/cosmetics retail directories, identical NAP everywhere.'),
  reviews: S('todo', 'Collect product reviews; they carry the long-tail queries.'),
  'case-studies': S('na', 'A retail store, not a project business.'),
  'core-web-vitals': S('blocked', 'PageSpeed is meaningless against a password page. Re-measure after launch.'),
  'image-optimisation': S('doing', 'The catalogue mirror already stores 3,777 WebP files (197.5 MB) with generated thumbs, ready to serve from the VPS instead of Shopify CDN originals.'),
  'caching-cdn': S('doing', 'Cloudflare answers in front of Shopify. Confirm the cache rules once product pages are public.'),
  'plugin-audit': S('na', 'Shopify manages the runtime; review installed apps for injected scripts instead.'),
  'mobile-ux': S('blocked', 'Cannot be assessed on the lock screen.'),
  'https-mixed': S('doing', 'HTTPS served through Cloudflare. Re-check for mixed content on product templates after launch.'),
  'homepage-copy': S('blocked', 'Title is "Brands Point AE" and the meta description is empty. Both need writing once the real homepage is reachable.'),
  'material-meta': S('todo', 'Unique title and description per product and collection. 695 products.'),
  'faq-schema': S('todo', 'FAQPage for shipping, returns and authenticity — the three questions cosmetics buyers ask first.'),
  'alt-text': S('todo', '3,084 product images; add alt text through the product feed.'),
  'nap-consistency': S('todo', 'Fix one phone, address and email set for the store and reuse it everywhere.'),
  'contact-page': S('blocked', 'Not reachable while password-locked.'),
  'legal-pages': S('todo', 'Shopify policies (privacy, refund, terms, shipping) need filling in — required for UAE retail and used by Google as a trust signal.'),
  'whatsapp-cta': S('todo', 'The agent can post, but no WhatsApp enquiry button exists on the storefront.'),
  'lead-form': S('na', 'Checkout is the conversion path for a retail store.'),
  'scrap-market': S('na', 'Not applicable to a cosmetics retailer.')
};

const processEntry = {
  ...((ws.process || {})[KEY] || {}),
  name: 'BRANDSPOINT.AE ECOMMERCE AGENT',
  url: 'https://brandspoint.ae',
  facts: {
    stack: 'Shopify storefront (brandspointae.myshopify.com) · AED · English',
    host: 'Shopify + Cloudflare in front · store agent now on the Tencent VPS at /ecommerce',
    catalogue: '695 products · 736 variants · 3,084 images · 66 collections, synced from the Shopify Admin API on 29 Nov 2026',
    agent: 'shopifybrandsai, 85 API routes, admin-token guarded, video generation removed',
    search: 'No sitemap (404) and no structured data. Storefront currently password-locked, which is why nothing is indexed.',
    design: 'Theme-managed. Product imagery already mirrored to the VPS as WebP.',
    notes: 'Video Studio removed on purpose (ffmpeg + canvas). API keys live only in the server .env. Render remains as a fallback for two weeks.'
  },
  steps
};

// ──────────────────────────────────────────────────────────────── to-dos
const existingTodos = Array.isArray((ws.todos || {})[KEY]) ? ws.todos[KEY] : [];
const have = new Set(existingTodos.map(t => t.text));
const wants = [
  ['Remove the Shopify storefront password', 'The single blocker for everything else. Shopify admin → Online Store → Preferences → uncheck "Restrict access with a password". Every URL currently serves the same 133 KB lock page, so nothing can rank.'],
  ['Get the sitemap serving again', '/sitemap.xml returns 404, along with /sitemap.xml?page=1 and /sitemap_products_1.xml. Re-check immediately after the password is removed; if it still 404s, raise it with Shopify support.'],
  ['Add GEMINI_API_KEY to the server .env', 'The agent reports Gemini as unconfigured on the VPS. Add it as a GitHub secret so deploy writes it, exactly like the Shopify keys.'],
  ['Add the Facebook and Instagram keys', 'FACEBOOK_PAGE_ID, FACEBOOK_PAGE_ACCESS_TOKEN, FACEBOOK_APP_SECRET and INSTAGRAM_BUSINESS_ACCOUNT_ID are missing, so social posting cannot run.'],
  ['Write the homepage title and meta description', 'Currently "Brands Point AE" with an empty description. Needs the brand plus the category and the market.'],
  ['Add Product and Organization schema', 'Zero JSON-LD blocks on the storefront. Shopify normally emits these; confirm the theme has not stripped them.'],
  ['Create the GA4 property', 'Timezone Asia/Dubai, currency AED.'],
  ['Verify in Google Search Console and Bing', 'Both blocked until the store is public; do them the same day the password comes off.'],
  ['Rotate the old leaked keys', 'The Shopify admin token, Gemini key, DeepSeek key and Facebook page token were all embedded in the browser bundle of the Render deployment. Rotate all four and update the secrets.']
];

const todos = wants
  .filter(([text]) => !have.has(text))
  .map(([text, suggestion], i) => ({
    id: 'td-bp-' + (NOW.toString(36) + i).slice(-8),
    text,
    suggestion,
    status: 'todo',
    by: 'workshop-cli',
    byName: 'Workshop Engineer',
    createdAt: NOW,
    updatedAt: NOW
  }));

const patch = { process: { [KEY]: processEntry }, updatedAt: NOW };
if (todos.length) patch.todos = { [KEY]: [...todos, ...existingTodos] };
await setDoc(doc(db, 'appData', 'websitesWorkshop'), patch, { merge: true });

const done = Object.values(steps).filter(s => s.status === 'done').length;
const blocked = Object.values(steps).filter(s => s.status === 'blocked').length;
console.log(`process written: ${Object.keys(steps).length} steps · ${done} done · ${blocked} blocked · ${todos.length} new todos`);

// Update the Websites Workshop entry for arabianpolyplast.com after the
// crawler audit and the Product -> Service schema change.
//   node scripts/workshop-update-pp.mjs
import { initializeApp } from 'firebase/app';
import { getFirestore, doc, getDoc, setDoc } from 'firebase/firestore';

const db = getFirestore(initializeApp({
  apiKey: 'AIzaSyDGhwmtpHazLrDWDXjK3WoGPh610mrJeaI',
  authDomain: 'whatanagent-a1e59.firebaseapp.com',
  projectId: 'whatanagent-a1e59',
  storageBucket: 'whatanagent-a1e59.firebasestorage.app',
  messagingSenderId: '410197132578',
  appId: '1:410197132578:web:97cfc3ae33f39ed3df917b'
}));

const KEY = 'arabianpolyplast.com';
const NOW = Date.now();

const ws = ((await getDoc(doc(db, 'appData', 'websitesWorkshop'))).data()) || {};
const entry = (ws.sites || {})[KEY] || {};
const proc = (ws.process || {})[KEY] || {};

const AUDIT = [
  'Crawler audit 29 Nov 2026 (UA Googlebot): homepage 200, product page 200, robots.txt 200, sitemap.xml 200, www 301 -> apex, no noindex, no X-Robots-Tag, no CF challenge (no cf-mitigated header, no "Just a moment" body). Bingbot and GPTBot also 200.',
  'The apex robots.txt is served directly at 200; http:// and www. both 301 to https://arabianpolyplast.com/robots.txt, which is the canonical form Google follows.',
  '/favicon.ico used to 404; it now rewrites (200) to /assets/favicon.svg via _redirects.',
  'Schema change 29 Nov 2026: material pages and price-less market listings declare Service, not Product. Google rejects a Product whose Offer has no price, and every lot here is quoted after inspection, so Product could never validate. Priced listings keep Product with a real Offer.'
].join('\n');

const steps = { ...(proc.steps || {}) };
const set = (id, status, note) => { steps[id] = { status, note, at: NOW }; };

set('schema', 'done', 'Organization + LocalBusiness and WebSite on the home page; Service + BreadcrumbList + FAQPage on material pages (both languages). Product was replaced by Service because a Product without Offer.price is always invalid in Google rich results. Re-run the Product snippets validation in Search Console to clear the old item list.');
set('robots-txt', 'done', 'Apex https://arabianpolyplast.com/robots.txt answers 200 with Sitemap declared and Allow rules for GPTBot, OAI-SearchBot, ClaudeBot, PerplexityBot, Google-Extended and Bingbot. http:// and www. 301 to the apex form.');
set('index-follow', 'done', 'Verified 29 Nov 2026 with a Googlebot user agent: no noindex meta, no X-Robots-Tag, no Cloudflare challenge on home, product, robots.txt or sitemap.');
set('canonicals', 'done', 'Self-referencing canonical on every page; www and http variants 301 to the apex.');
set('ga4', 'todo', 'No GA4 id yet, so there is no traffic data. Create the property (Asia/Muscat, OMR), send the G- id, then the tag is emitted on all 47 pages from SITE.ga4Id.');
set('reviews', 'doing', 'Three Google reviews at 4.7. Ask every satisfied buyer after each shipment; a verified profile with no new reviews stalls the local signals.');
set('directories', 'todo', 'Tier-1 citations for Oman/GCC scrap traders with identical NAP: Oman chamber, CR/licence directories, scrap and recycling directories.');
set('case-studies', 'todo', 'Waiting on real shipment facts (material, tonnage, port, destination) from the owner. Never invented.');
set('image-optimisation', 'todo', 'Pipeline is ready (photos/ -> node build/photos.mjs -> WebP 450/900/1600). All 15 material pages still have no photo.');
set('internal-links', 'done', 'Home links the material grid; /products/ links all 15 material pages; footer links the top six; guides link into the material pages.');

const existingTodos = Array.isArray((ws.todos || {})[KEY]) ? ws.todos[KEY] : [];
const have = new Set(existingTodos.map((t) => t.text));
const wants = [
  ['Re-run the Product snippets validation in Search Console', 'Schema no longer declares Product on price-less pages, so the old invalid items should disappear. Enhancements -> Product snippets -> Validate fix, then URL Inspection the UPVC page.'],
  ['Create the GA4 property and link it to Search Console', 'Asia/Muscat, OMR. Send the G- id so the tag goes live on all 47 pages, then link GA4 to GSC for query-level landing page data.'],
  ['Request indexing for the homepage and five key pages', 'Home, /products/, /sell-scrap, /contact, /products/pet-bottle-scrap. Brand-name results usually follow 1-2 weeks after a clean crawl on a new domain.'],
  ['Get 3-5 real inbound links this week', 'The single biggest accelerator for a five-day-old domain: Oman chamber/CR listings, scrap directories, a buyer or supplier who will link, and the Google Business Profile website field.'],
  ['Upload photos to the Google Business Profile and the site', 'GBP posts and photos lift the local pack; the site still has no material photography, which is also the missing Product.image.'],
  ['Clean the duplicate google-site-verification TXT record', 'Two TXT records exist at the apex; keep the quoted one, remove the malformed duplicate so verification cannot break later.']
];
const todos = wants
  .filter(([text]) => !have.has(text))
  .map(([text, suggestion]) => ({
    id: 'td-' + Math.random().toString(36).slice(2, 12),
    text, suggestion, by: 'workshop-cli', byName: 'Workshop Engineer',
    status: 'todo', createdAt: NOW, updatedAt: NOW
  }));

await setDoc(doc(db, 'appData', 'websitesWorkshop'), {
  sites: { [KEY]: { ...entry, notes: ((entry.notes || '') + '\n\n' + AUDIT).trim(), updatedAt: NOW } },
  process: { [KEY]: { ...proc, steps, facts: { ...(proc.facts || {}), notes: AUDIT } } },
  ...(todos.length ? { todos: { [KEY]: [...todos, ...existingTodos] } } : {}),
  updatedAt: NOW
}, { merge: true });

const after = ((await getDoc(doc(db, 'appData', 'websitesWorkshop'))).data()) || {};
const st = ((after.process || {})[KEY] || {}).steps || {};
const done = Object.values(st).filter((x) => x.status === 'done').length;
console.log('updated ' + KEY);
console.log('  steps done : ' + done + '/' + Object.keys(st).length);
console.log('  todos      : ' + (((after.todos || {})[KEY]) || []).length);
process.exit(0);

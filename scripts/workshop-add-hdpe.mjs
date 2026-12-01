// Onboard hdpe.arabianpolyplast.com into the Websites Workshop as a SEPARATE site.
//
// Why separate rather than nested inside www.arabianpolyplast.com:
//   - different stack (WordPress/PHP on Hostinger vs the static site on Cloudflare Pages)
//   - its own credentials, its own sitemap, its own crawl budget
//   - the Workshop tracks process and status per site, and one record cannot hold two
//     platforms honestly
//
// Every status below was checked live on 1 Dec 2026. Nothing is assumed.
//
// Usage: node scripts/workshop-add-hdpe.mjs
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
const KEY = 'hdpe.arabianpolyplast.com';
const PARENT_KEY = 'arabianpolyplast.com';
const NOW = Date.now();

const seoSnap = await getDoc(doc(db, 'appData', 'seoAgent'));
const wsSnap = await getDoc(doc(db, 'appData', 'websitesWorkshop'));
const seo = seoSnap.exists() ? seoSnap.data() : {};
const ws = wsSnap.exists() ? wsSnap.data() : {};

if ((ws.sites || {})[KEY] || (ws.process || {})[KEY] || (seo.sites || {})[KEY]) {
  console.error('HDPE is already registered. Refusing to overwrite the existing Workshop records.');
  process.exit(1);
}

const parentKnown = Boolean((ws.sites || {})[PARENT_KEY] || (seo.sites || {})[PARENT_KEY]);

const NOTES = [
  'SEPARATE Workshop entry, not nested inside arabianpolyplast.com. Different stack (WordPress on Hostinger vs static on Cloudflare Pages), different credentials, its own sitemap and its own crawl budget. Billing may be bundled later; the Workshop records should stay separate.',
  'DNS verified 1 Dec 2026: hdpe.arabianpolyplast.com returns NXDOMAIN — no A record exists. The apex and www are live behind Cloudflare (104.21.70.234 / 172.67.168.191), so the zone is correct and only the subdomain record is missing.',
  'Blocker: nothing can reach the WordPress install until the Cloudflare A record exists. Add: Type A, Name hdpe, IPv4 from Hostinger hPanel, proxy DNS-only (grey) until Hostinger issues SSL, then switch to Proxied (orange). Cloudflare SSL mode must be Full (Strict), never Flexible.',
  'Hostinger "Coming Soon" mode must be turned off, or the site serves a holding page with HTTP 200 that looks like success to every check.',
  parentKnown
    ? 'Search Console: if the arabianpolyplast.com Domain property is verified by DNS, it already covers this subdomain — no separate verification is needed.'
    : 'Search Console: verify the arabianpolyplast.com Domain property by DNS, which then covers this subdomain automatically.',
  'CONTENT DECISION: the main site already has a page per scrap product targeting local Omani trading intent. The 15 pages here deliberately target technical/specification intent instead (how the grade is defined, what IV/K-value/MRS mean, contamination limits, what to check before buying). Publishing the same copy on both would create two pages competing for one query.',
  '15 pages built and verified: 739–885 unique words each, every SEO title ≤60 characters, every meta description ≤155, all unique, with Product + FAQPage + BreadcrumbList schema and complete internal linking. Nothing is published yet because the host is unreachable.'
].join('\n');

const seoSite = {
  url: 'https://hdpe.arabianpolyplast.com',
  cmsPlatform: 'WordPress',
  cmsAdminUrl: 'https://hdpe.arabianpolyplast.com/wp-admin',
  cmsNote: 'Hostinger WordPress. Publishing is handled by scripts/wp-publish-hdpe.mjs over the REST API with an application password, so no admin login is stored here.',
  sitemapUrl: 'https://hdpe.arabianpolyplast.com/wp-sitemap.xml',
  parentSite: 'https://www.arabianpolyplast.com',
  notes: NOTES,
  updatedAt: NOW
};

const wsSite = {
  name: 'ARABIAN POLYPLAST — HDPE (hdpe.arabianpolyplast.com)',
  notes: NOTES,
  approvals: {},
  host: { provider: 'Hostinger' },
  engineerIds: [],
  health: null,
  landing: 'scrap-grades',
  addedAt: NOW,
  updatedAt: NOW
};

const S = (status, note) => ({ status, note, at: NOW });

const steps = {
  'gsc-property': S('todo', parentKnown
    ? 'Confirm the arabianpolyplast.com Domain property exists in Search Console; a DNS-verified Domain property already covers this subdomain, so no separate verification is needed.'
    : 'Verify the arabianpolyplast.com Domain property by DNS. That single property covers hdpe.arabianpolyplast.com as well.'),
  'index-follow': S('blocked', 'Nothing can be indexed: the subdomain does not resolve (NXDOMAIN verified 1 Dec 2026), so there is no page for a crawler to reach.'),
  'robots-txt': S('blocked', 'Cannot be fetched until the host answers. WordPress serves a virtual robots.txt by default, which is correct, but Hostinger must not block it while in Coming Soon mode.'),
  'sitemap-google': S('todo', 'WordPress core serves /wp-sitemap.xml; an SEO plugin may use /sitemap_index.xml. Check which exists after the site is live, then submit that one.'),
  'sitemap-bing': S('todo', 'Submit the same sitemap in Bing Webmaster Tools; Bing feeds Copilot and ChatGPT search.'),
  'bing-property': S('todo', 'Import from Search Console once the Domain property is confirmed.'),
  indexnow: S('todo', 'WordPress has no IndexNow by default. Publishing 15 pages at once is exactly the case where an IndexNow ping helps; add it or submit URLs manually.'),
  canonicals: S('todo', 'The 15 generated pages each carry a self-referencing canonical. WordPress may add its own, so check for a duplicate canonical tag after publishing.'),
  'www-redirect': S('todo', 'Confirm hdpe.arabianpolyplast.com alone is canonical and that no hdpe variant with www exists. The parent already redirects apex and www consistently.'),
  schema: S('todo', 'The 15 pages carry Product, FAQPage and BreadcrumbList JSON-LD, and the Organization block is available for the theme. Verify the plugin does not add a second conflicting graph.'),
  'internal-links': S('done', 'Built into the pages: every one of the 15 links to 2-4 related grades inside its own material family, plus the main site and the market site. All targets verified to exist.'),
  'llms-txt': S('todo', 'Optional for a B2B scrap site. Consider a short /llms.txt describing the grades, since buyers increasingly ask assistants to find suppliers.'),
  ga4: S('todo', 'No analytics on a fresh WordPress install. Add GA4 and keep it out of the way of the pages.'),
  'ga4-gsc': S('todo', 'Link GA4 to Search Console once both exist.'),
  gbp: S('todo', 'The parent company has a Google Business Profile; confirm the subdomain does not attempt to create a second one, which would split the entity.'),
  'facebook-page': S('todo', 'Use the parent brand page. Do not create a separate social presence for a subdomain.'),
  linkedin: S('todo', 'Use the parent company page for B2B credibility.'),
  directories: S('todo', 'Reuse the parent NAP exactly. A second address or phone for the subdomain would weaken the parent entity.'),
  reviews: S('todo', 'B2B scrap sales turn on references rather than star ratings, but supplier listings with reviews help.'),
  'case-studies': S('todo', 'One page per material with volumes handled and destination markets would be the strongest B2B trust signal on this subdomain.'),
  'core-web-vitals': S('todo', 'The 15 pages are plain HTML/CSS with no webfont, no framework and no tracking, so they should be fast. Measure on mobile after the theme is finalised.'),
  'image-optimisation': S('todo', 'No images on the 15 pages yet. If photos are added, serve WebP and set width/height to avoid layout shift.'),
  'caching-cdn': S('todo', 'WordPress on Hostinger behind Cloudflare needs a cache rule that does not serve stale HTML after a page edit. Test after publishing.'),
  'plugin-audit': S('todo', 'Fresh Hostinger WordPress installs ship with several plugins. Audit and remove what is not used, because each one adds weight and attack surface.'),
  'mobile-ux': S('todo', 'The specification tables scroll horizontally on small screens by design. Check that the FAQ accordion and the WhatsApp button are reachable one-handed.'),
  'https-mixed': S('blocked', 'No HTTPS yet: the hostname does not resolve, so no certificate can have been issued. Cloudflare SSL must be Full (Strict) once the origin answers.'),
  'homepage-copy': S('todo', 'Decide the front page: a /scrap-grades/ index listing all 15 grades is a stronger landing page for B2B search than a generic WordPress homepage.'),
  'material-meta': S('done', 'All 15 pages written and verified 1 Dec 2026: 739-885 unique words each, unique SEO titles all 60 characters or fewer, unique meta descriptions all 155 or fewer, with per-page specifications, applications, three buying checks and four FAQs.'),
  'faq-schema': S('done', 'Each page emits FAQPage schema matching its own four visible questions, so the markup and the page content cannot drift apart.'),
  'alt-text': S('todo', 'Not applicable until images are added. If product photos are added to the 15 pages, alt text should name the material and form.'),
  'nap-consistency': S('todo', 'Reuse the parent company details exactly: Arabian Polyplast Trading LLC, CR 1577463, Barka, Oman, +968 7694 2126, arabianpolyplast@gmail.com.'),
  'contact-page': S('todo', 'The pages carry a WhatsApp, phone and email call to action. Add a dedicated /contact/ page with the same NAP for the subdomain.'),
  'legal-pages': S('todo', 'WordPress ships sample pages. Replace the privacy policy and add terms; a B2B buyer checks these before raising a purchase order.'),
  'whatsapp-cta': S('done', 'Every page has a WhatsApp button to +968 9517 4888, a click-to-call to +968 7694 2126 and a mailto link.'),
  'lead-form': S('todo', 'A short enquiry form (grade, volume, destination port) would capture buyers who will not open WhatsApp. Keep it to four fields.'),
  'scrap-market': S('done', 'The parent market site at market.arabianpolyplast.com is linked from every page, so live lots are one click away.')
};

const processEntry = {
  ...((ws.process || {})[KEY] || {}),
  name: 'ARABIAN POLYPLAST — HDPE (hdpe.arabianpolyplast.com)',
  url: 'https://hdpe.arabianpolyplast.com',
  parent: 'https://www.arabianpolyplast.com',
  facts: {
    stack: 'WordPress on Hostinger · Cloudflare DNS · English',
    host: 'Hostinger (IPv4 to be confirmed in hPanel) with Cloudflare DNS in front',
    catalogue: '15 scrap grade pages written and verified; 0 published because the host is unreachable',
    agent: 'Published via scripts/wp-publish-hdpe.mjs over the WordPress REST API using an application password — no stored admin login',
    search: 'NXDOMAIN on 1 Dec 2026. No A record for the hdpe subdomain in Cloudflare, so nothing is reachable.',
    design: 'Plain HTML/CSS reference pages, no framework, no webfont, no tracking. Specification tables, FAQ accordions, WhatsApp CTA.',
    notes: 'Separate entry from the parent site by design: different stack and different credentials. 15 pages deliberately target technical intent so they do not compete with the parent site\'s local-trading pages.'
  },
  steps
};

// ──────────────────────────────────────────────────────────────── to-dos
const existingTodosRaw = Array.isArray((ws.todos || {})[KEY]) ? ws.todos[KEY] : [];
const have = new Set(existingTodosRaw.map((t) => t.text));
const wants = [
  ['Add the Cloudflare A record for hdpe', 'Type A, Name hdpe, IPv4 from Hostinger hPanel. Set the proxy to DNS only (grey) first so Hostinger AutoSSL can validate, then switch back to Proxied (orange). This is the single blocker for everything else.'],
  ['Set Cloudflare SSL/TLS mode to Full (Strict)', 'Never Flexible: Flexible causes redirect loops with a WordPress origin that forces HTTPS, and it leaves the origin leg unencrypted.'],
  ['Turn off Hostinger "Coming Soon" mode', 'It serves a holding page with HTTP 200, which every automated check reads as success while visitors and crawlers see nothing.'],
  ['Publish the 15 scrap grade pages', 'Run scripts/wp-publish-hdpe.mjs as a dry run first, then with --apply. Idempotent: pages are matched by slug so a re-run updates rather than duplicates.'],
  ['Set the front page to the scrap grades index', 'A /scrap-grades/ list of all 15 materials is a stronger B2B landing page than a generic WordPress homepage, and it passes internal link equity to every product page.'],
  ['Choose and configure one SEO plugin', 'Rank Math or Yoast. The publisher writes the plugin\'s own meta keys for page title and description; with no plugin those fields stay empty and Google invents them.'],
  ['Submit the sitemap to Search Console and Bing', 'Confirm which sitemap WordPress actually serves (/wp-sitemap.xml for core, /sitemap_index.xml for Yoast or Rank Math) and submit that exact URL.'],
  ['Add a thin noindex or canonical guard on duplicate pages', 'WordPress creates author, date and category archives that can duplicate the 15 pages. Confirm they are noindexed or canonicalised.'],
  ['Add a four-field enquiry form', 'Grade, volume, destination port, contact. It captures the buyers who will not open WhatsApp, which is most of the export side.'],
  ['Replace the WordPress sample legal pages', 'A B2B buyer raising a purchase order checks privacy and terms first. Sample content undermines the whole site.'],
  ['Decide whether the subdomain stays separate long-term', 'It is separate today because the stack differs. If HDPE is ever migrated into the parent WordPress as a subfolder, merge the two Workshop entries then — not before.']
];

const todos = wants
  .filter(([text]) => !have.has(text))
  .map(([text, suggestion], i) => ({
    id: 'td-hd-' + (NOW.toString(36) + i).slice(-8),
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

const patch = {
  sites: { [KEY]: { ...((ws.sites || {})[KEY] || {}), ...wsSite } },
  process: { [KEY]: processEntry },
  updatedAt: NOW
};
if (todos.length) patch.todos = { [KEY]: [...todos, ...existingTodosRaw] };

await setDoc(doc(db, 'appData', 'websitesWorkshop'), patch, { merge: true });

const done = Object.values(steps).filter((s) => s.status === 'done').length;
const blocked = Object.values(steps).filter((s) => s.status === 'blocked').length;
console.log(`site + process written as a SEPARATE entry: ${Object.keys(steps).length} steps · ${done} done · ${blocked} blocked · ${todos.length} new todos`);
console.log(`parent site entry present: ${parentKnown ? 'yes' : 'no — consider registering ' + PARENT_KEY + ' too'}`);

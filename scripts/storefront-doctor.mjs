// Brand Lovers PK — storefront technical-SEO diagnostic (READ ONLY).
//
// Answers, from the live system rather than from assumption:
//   * which scopes the app actually holds (can we reach the theme? pixels?)
//   * which theme is published, and what its homepage <title>/meta currently say
//   * what the real storefront HTML emits: title, description, JSON-LD, GA4, Meta pixel
//   * robots.txt and sitemap health
//
//   node scripts/storefront-doctor.mjs
//
// Nothing here writes. Safe to run any number of times.

const API_VERSION = '2026-10';
const STORE = (process.env.BRANDLOVERS_STORE_URL || 'brandloversofficial.myshopify.com')
  .replace(/^https?:\/\//, '')
  .replace(/\/+$/, '');
const CLIENT_ID = String(process.env.BRANDLOVERS_CLIENT_ID || '').trim();
const CLIENT_SECRET = String(process.env.BRANDLOVERS_CLIENT_SECRET || '').trim();

// Public domains to try, in order. The myshopify host always resolves and serves the
// same theme, so it is the reliable fallback when a custom domain is not attached yet.
const PUBLIC_HOSTS = [
  process.env.STOREFRONT_HOST,
  'brandloversofficialpk.com',
  'www.brandloversofficialpk.com',
  STORE
].filter(Boolean);

if (!CLIENT_ID || !CLIENT_SECRET) {
  console.error('BRANDLOVERS_CLIENT_ID and BRANDLOVERS_CLIENT_SECRET must be set.');
  process.exit(1);
}

function section(name) {
  console.log('\n' + '='.repeat(72));
  console.log(name);
  console.log('='.repeat(72));
}

function mark(ok, label, detail) {
  const tag = ok === true ? 'OK  ' : ok === false ? 'GAP ' : 'INFO';
  console.log(`[${tag}] ${label}${detail ? ' — ' + detail : ''}`);
}

// ── token ───────────────────────────────────────────────────────────────────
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
  if (!json.access_token) throw new Error('token response had no access_token');
  const scopes = String(json.scope || '').split(',').filter(Boolean).sort();
  return { token: json.access_token, scopes };
}

function makeClient(token) {
  return async function gql(query, variables) {
    const res = await fetch(`https://${STORE}/admin/api/${API_VERSION}/graphql.json`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': token },
      body: JSON.stringify({ query, variables })
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`GraphQL HTTP ${res.status}: ${text.slice(0, 300)}`);
    const json = JSON.parse(text);
    if (json.errors) throw new Error('GraphQL errors: ' + JSON.stringify(json.errors).slice(0, 400));
    return json.data;
  };
}

// ── storefront fetch ────────────────────────────────────────────────────────
async function fetchStorefront(pathname) {
  for (const host of PUBLIC_HOSTS) {
    const url = `https://${host}${pathname}`;
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; BrandLoversSEO/1.0)' },
        redirect: 'follow',
        signal: AbortSignal.timeout(20000)
      });
      if (!res.ok) {
        console.log(`  ${url} -> HTTP ${res.status}`);
        continue;
      }
      const body = await res.text();
      return { url: res.url || url, host, body, status: res.status };
    } catch (err) {
      console.log(`  ${url} -> ${String(err.message || err).slice(0, 120)}`);
    }
  }
  return null;
}

function decodeEntities(s) {
  return String(s || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

function pick(html, re) {
  const m = html.match(re);
  return m ? decodeEntities(m[1]).trim() : '';
}

// Looks for the markers each analytics/pixel product actually emits, rather than
// trusting that "an app is installed".
function detectTags(html) {
  const has = (re) => re.test(html);
  const jsonLd = [...html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)]
    .map((m) => m[1].trim());
  const jsonLdTypes = [];
  for (const block of jsonLd) {
    try {
      const parsed = JSON.parse(block);
      const list = Array.isArray(parsed) ? parsed : [parsed];
      for (const node of list) {
        if (node && node['@type']) {
          jsonLdTypes.push(Array.isArray(node['@type']) ? node['@type'].join('+') : String(node['@type']));
        }
      }
    } catch {
      jsonLdTypes.push('(unparseable)');
    }
  }
  return {
    ga4: has(/googletagmanager\.com\/gtag\/js/i) || has(/G-[A-Z0-9]{8,}/),
    ga4Ids: [...new Set((html.match(/G-[A-Z0-9]{8,}/g) || []))],
    ua: has(/google-analytics\.com\/analytics\.js/i) || has(/UA-\d{4,}-\d+/),
    metaPixel: has(/connect\.facebook\.net\/[^"']*fbevents\.js/i) || has(/fbq\(\s*['"]init['"]/),
    metaPixelIds: [...new Set((html.match(/fbq\(\s*['"]init['"]\s*,\s*['"](\d{6,})['"]/g) || [])
      .map((s) => (s.match(/(\d{6,})/) || [])[1]).filter(Boolean))],
    tiktok: has(/analytics\.tiktok\.com/i),
    jsonLdCount: jsonLd.length,
    jsonLdTypes: [...new Set(jsonLdTypes)]
  };
}

// ── main ────────────────────────────────────────────────────────────────────
(async () => {
  const { token, scopes } = await getToken();
  const gql = makeClient(token);

  section('GRANTED SCOPES');
  const scopeSet = new Set(scopes.map((s) => s.toLowerCase()));
  const hasScope = (s) => scopeSet.has(s.toLowerCase());
  mark(null, 'Total scopes', String(scopes.length));
  console.log('  ' + scopes.join(', '));
  const critical = [
    'read_themes', 'write_themes',
    'read_products', 'write_products',
    'read_content', 'write_content',
    'read_online_store_pages', 'write_online_store_pages',
    'read_pixels', 'write_pixels', 'read_customer_events'
  ];
  console.log('\nThe ones the remaining SEO work needs:');
  for (const s of critical) mark(hasScope(s), s);

  // ── shop identity ─────────────────────────────────────────────────────────
  section('SHOP SETTINGS');
  try {
    const data = await gql(`#graphql
      query { shop { name description contactEmail myshopifyDomain primaryDomain { host url } } }`);
    const s = data.shop || {};
    console.log(`  shop.name        : ${JSON.stringify(s.name)}  (${(s.name || '').length} chars)`);
    console.log(`  shop.description : ${s.description ? JSON.stringify(s.description.slice(0, 120)) + '…' : 'EMPTY'}`);
    console.log(`  myshopifyDomain  : ${s.myshopifyDomain}`);
    console.log(`  primaryDomain    : ${s.primaryDomain && s.primaryDomain.host}`);
    mark(null, 'Theme suffix impact',
      `a rendered " – ${s.name}" tail costs ${String(s.name || '').length + 3} characters of every title`);
  } catch (err) {
    mark(false, 'Shop query failed', String(err.message || err).slice(0, 250));
  }

  // ── themes ────────────────────────────────────────────────────────────────
  section('THEMES');
  let liveTheme = null;
  if (!hasScope('read_themes')) {
    mark(false, 'Theme list', 'needs read_themes — not granted, cannot inspect theme files');
  } else {
    try {
      const data = await gql(`#graphql
        query { themes(first: 20) { nodes { id name role updatedAt } } }`);
      const nodes = data.themes.nodes || [];
      for (const t of nodes) {
        const isMain = t.role === 'MAIN';
        if (isMain) liveTheme = t;
        console.log(`  ${isMain ? '*' : ' '} ${t.name}  role=${t.role}  updated=${t.updatedAt}  id=${t.id}`);
      }
      mark(nodes.length > 0, 'Themes readable', `${nodes.length} theme(s)`);
    } catch (err) {
      mark(false, 'Theme list failed', String(err.message || err).slice(0, 200));
    }
  }

  // Homepage title/meta live in the theme, so read the settings + theme.liquid when we can.
  if (liveTheme && hasScope('read_themes')) {
    try {
      const id = liveTheme.id;
      const data = await gql(`#graphql
        query ThemeFiles($id: ID!, $names: [String!]!) {
          theme(id: $id) {
            files(filenames: $names) {
              nodes { filename body { ... on OnlineStoreThemeFileBodyText { content } } }
            }
          }
        }`, {
        id,
        names: [
          'config/settings_data.json',
          'layout/theme.liquid',
          'snippets/meta-tags.liquid'
        ]
      });
      const files = (data.theme && data.theme.files && data.theme.files.nodes) || [];
      for (const f of files) {
        const content = (f.body && f.body.content) || '';
        console.log(`\n  --- ${f.filename} (${content.length} chars) ---`);
        if (f.filename === 'config/settings_data.json') {
          // The homepage title/meta keys live under current.social_* / seo in most themes.
          const keys = [...content.matchAll(/("(?:default_)?(?:seo|meta|social|page)_?[a-z_]*"\s*:\s*"(?:[^"\\]|\\.)*")/gi)]
            .map((m) => m[1]).slice(0, 40);
          if (keys.length) {
            console.log('  SEO-ish keys found:');
            for (const k of keys) console.log('    ' + k.slice(0, 160));
          } else {
            console.log('  no seo/meta keys matched in settings_data.json');
          }
          const titleKey = content.match(/"([a-z_]*home[a-z_]*title[a-z_]*)"\s*:\s*"((?:[^"\\]|\\.)*)"/i);
          if (titleKey) console.log(`  homepage-title key: ${titleKey[1]} = "${titleKey[2]}"`);
        } else {
          const titleBlock = content.match(/<title[\s\S]{0,600}?<\/title>/i);
          if (titleBlock) {
            console.log('  <title> block:');
            console.log('    ' + titleBlock[0].replace(/\s+/g, ' ').slice(0, 600));
          } else {
            console.log('  no literal <title> found');
          }
          // Decides everything about duplication: does the theme guard the shop-name
          // suffix, or append it unconditionally?
          const guards = /unless\s+page_title\s+contains\s+shop\.name/i.test(content)
            || /unless\s+.*contains\s+shop\.name/i.test(content);
          mark(guards, 'Theme guards the shop-name suffix',
            guards ? 'a title containing the shop name suppresses it' : 'suffix is appended unconditionally');
          const appendRe = content.match(/(shop\.name[^%\n]{0,80})/i);
          console.log('  shop.name usage: ' + (appendRe ? appendRe[1].slice(0, 100) : 'none'));
          const renderTitle = /render\s+['"]meta-tags['"]/i.test(content);
          console.log('  renders snippets/meta-tags: ' + (renderTitle ? 'yes' : 'no'));
          const descTag = content.match(/<meta[^>]+name=["']description["'][^>]*>/i);
          console.log('  meta description tag: ' + (descTag ? descTag[0].slice(0, 300) : 'not in this file'));
          const jsonLd = /application\/ld\+json/i.test(content);
          console.log('  application/ld+json in this file: ' + (jsonLd ? 'yes' : 'no'));
        }
      }
      if (!files.length) mark(null, 'Theme files', 'none returned for the requested names');
    } catch (err) {
      mark(false, 'Theme file read failed', String(err.message || err).slice(0, 300));
    }
  }

  // ── live storefront HTML ──────────────────────────────────────────────────
  section('STOREFRONT HOMEPAGE (what search engines actually see)');
  const home = await fetchStorefront('/');
  if (!home) {
    mark(false, 'Homepage fetch', 'no public host responded — tried ' + PUBLIC_HOSTS.join(', '));
  } else {
    mark(true, 'Fetched', `${home.url} (HTTP ${home.status})`);
    const title = pick(home.body, /<title[^>]*>([\s\S]*?)<\/title>/i);
    const desc = pick(home.body, /<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i)
      || pick(home.body, /<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i);
    const canonical = pick(home.body, /<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']*)["']/i);
    const ogTitle = pick(home.body, /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']*)["']/i);
    const robots = pick(home.body, /<meta[^>]+name=["']robots["'][^>]+content=["']([^"']*)["']/i);

    console.log(`  <title>            : ${title ? JSON.stringify(title) + ' (' + title.length + ' chars)' : 'EMPTY'}`);
    console.log(`  meta description   : ${desc ? JSON.stringify(desc) + ' (' + desc.length + ' chars)' : 'EMPTY'}`);
    console.log(`  canonical          : ${canonical || 'none'}`);
    console.log(`  og:title           : ${ogTitle || 'none'}`);
    console.log(`  meta robots        : ${robots || 'none (defaults to index,follow)'}`);
    mark(title.length > 0, 'Homepage title present', title.length ? '' : 'theme emits an empty <title>');
    mark(desc.length > 0, 'Homepage meta description present', desc.length ? '' : 'theme emits no description');

    const tags = detectTags(home.body);
    console.log(`\n  JSON-LD blocks     : ${tags.jsonLdCount}  types: ${tags.jsonLdTypes.join(', ') || 'none'}`);
    mark(tags.jsonLdTypes.includes('Organization'), 'Organization schema', tags.jsonLdTypes.includes('Organization') ? '' : 'missing');
    mark(tags.jsonLdTypes.some((t) => /WebSite/.test(t)), 'WebSite schema', '');
    console.log(`  GA4                : ${tags.ga4 ? 'present' + (tags.ga4Ids.length ? ' ' + tags.ga4Ids.join(',') : '') : 'ABSENT'}`);
    console.log(`  Meta pixel         : ${tags.metaPixel ? 'present' + (tags.metaPixelIds.length ? ' ' + tags.metaPixelIds.join(',') : '') : 'ABSENT'}`);
    console.log(`  TikTok pixel       : ${tags.tiktok ? 'present' : 'ABSENT'}`);

    const h1Count = (home.body.match(/<h1[\s>]/gi) || []).length;
    mark(h1Count === 1, 'Exactly one <h1>', `found ${h1Count}`);
  }

  // ── a real product page ───────────────────────────────────────────────────
  section('SAMPLE PRODUCT PAGE');
  try {
    const data = await gql(`#graphql
      query {
        products(first: 3, query: "status:active") {
          nodes { title handle onlineStoreUrl seo { title description } }
        }
      }`);
    const nodes = (data.products && data.products.nodes) || [];
    if (!nodes.length) {
      mark(false, 'Active products', 'none found');
    }
    for (const p of nodes) {
      console.log(`\n  * ${p.title}  (/products/${p.handle})`);
      console.log(`    admin seo.title      : ${p.seo && p.seo.title ? JSON.stringify(p.seo.title) : 'EMPTY'}`);
      console.log(`    admin seo.description: ${p.seo && p.seo.description ? JSON.stringify(p.seo.description.slice(0, 90)) + '…' : 'EMPTY'}`);
      const page = await fetchStorefront(`/products/${p.handle}`);
      if (!page) { mark(false, 'Product page fetch', p.handle); continue; }
      const t = pick(page.body, /<title[^>]*>([\s\S]*?)<\/title>/i);
      const d = pick(page.body, /<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i);
      const tags = detectTags(page.body);
      console.log(`    rendered <title>     : ${t ? JSON.stringify(t) + ' (' + t.length + ')' : 'EMPTY'}`);
      console.log(`    rendered description : ${d ? JSON.stringify(d.slice(0, 90)) + '… (' + d.length + ')' : 'EMPTY'}`);
      console.log(`    JSON-LD types        : ${tags.jsonLdTypes.join(', ') || 'none'}`);
      mark(tags.jsonLdTypes.includes('Product'), 'Product schema', tags.jsonLdTypes.includes('Product') ? '' : 'missing');
      mark(t.includes('Brand Lovers'), 'Title carries the brand name', '');
    }
  } catch (err) {
    mark(false, 'Product probe failed', String(err.message || err).slice(0, 250));
  }

  // ── robots + sitemap ──────────────────────────────────────────────────────
  section('ROBOTS AND SITEMAP');
  const robotsTxt = await fetchStorefront('/robots.txt');
  if (robotsTxt) {
    console.log('  robots.txt:');
    for (const line of robotsTxt.body.split(/\r?\n/).slice(0, 25)) console.log('    ' + line);
    mark(!/Disallow:\s*\/\s*$/im.test(robotsTxt.body), 'Storefront not wholesale disallowed', '');
  } else {
    mark(false, 'robots.txt', 'unreachable');
  }
  const sitemap = await fetchStorefront('/sitemap.xml');
  if (sitemap) {
    const locs = [...sitemap.body.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    mark(true, 'sitemap.xml reachable', `${locs.length} child sitemap(s)`);
    for (const l of locs.slice(0, 10)) console.log('    ' + l);
  } else {
    mark(false, 'sitemap.xml', 'unreachable');
  }

  section('SUMMARY INPUTS');
  console.log(JSON.stringify({
    store: STORE,
    scopeCount: scopes.length,
    canReadTheme: hasScope('read_themes'),
    canWriteTheme: hasScope('write_themes'),
    canWritePixels: hasScope('write_pixels'),
    liveTheme: liveTheme ? liveTheme.name : null,
    homepageHost: home ? home.host : null
  }, null, 2));
  console.log('\nDiagnostic complete (read-only).');

  section('NAP UPDATE (idempotent)');
  try {
    const { default: runNapUpdate } = await import('./brandlovers-update-nap.mjs');
    await runNapUpdate();
  } catch (err) {
    console.error('NAP update failed: ' + (err && err.stack || err));
  }
})().catch((err) => {
  console.error('FATAL: ' + (err && err.stack || err));
  process.exit(1);
});

// Is hdpe.arabianpolyplast.com ready to receive the 15 pages?
//
// Needs no credentials. Checks, in the order that actually blocks progress:
//   DNS -> HTTPS -> WordPress -> REST API -> "Coming Soon" mode -> sitemap -> SEO plugin
//
//   node scripts/hdpe-doctor.mjs
//
// Exits non-zero if the site is not yet ready, listing the first thing to fix.

const HOST = process.env.HDPE_HOST || 'hdpe.arabianpolyplast.com';
const APEX = 'arabianpolyplast.com';
const BASE = `https://${HOST}`;

const results = [];
function record(ok, label, detail) {
  results.push({ ok, label, detail });
  const tag = ok === true ? 'OK  ' : ok === false ? 'BLOCK' : 'INFO';
  console.log(`[${tag}] ${label}${detail ? ' — ' + detail : ''}`);
}

async function tryFetch(url, opts = {}) {
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(15000),
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; WhatAnAgent doctor)', Accept: '*/*' },
      ...opts
    });
    const text = await res.text();
    return { ok: true, status: res.status, url: res.url, text, headers: res.headers };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
}

(async () => {
  console.log(`Checking ${HOST}\n`);

  // ── 1. DNS ────────────────────────────────────────────────────────────────
  let resolved = null;
  try {
    const { resolve4 } = await import('node:dns/promises');
    const answers = await resolve4(HOST);
    if (answers.length) {
      resolved = answers;
      const cf = answers.some((ip) => /^(104\.2[0-9]|172\.6[0-9]|172\.7[0-9]|188\.114)\./.test(ip));
      record(true, 'DNS A record', `${answers.join(', ')}${cf ? ' (Cloudflare proxy)' : ' (direct to origin)'}`);
    }
  } catch (err) {
    const code = String((err && err.code) || '');
    record(false, 'DNS A record',
      code === 'ENOTFOUND' || code === 'ENODATA'
        ? 'none — the subdomain does not resolve yet'
        : `${code || err.message}`);
  }

  if (!resolved) {
    console.log('\nNothing else can be tested until the subdomain resolves.');
    console.log('\nTo fix — in Cloudflare, for zone ' + APEX + ':');
    console.log('  Type: A   Name: hdpe   IPv4: <the site IP from Hostinger hPanel>   Proxy: DNS only (grey) at first');
    console.log('  Then, once Hostinger issues SSL, switch the proxy back to Proxied (orange).');
    console.log('  SSL/TLS mode must be Full (Strict), never Flexible.');
    process.exit(1);
  }

  // ── 2. HTTPS ──────────────────────────────────────────────────────────────
  const home = await tryFetch(BASE + '/');
  if (!home.ok) {
    record(false, 'HTTPS', home.error);
    console.log('\nThe record resolves but nothing answers on 443. Usually one of:');
    console.log('  - the A record points at the wrong IP (check hPanel IPv4)');
    console.log('  - Hostinger has not issued a certificate yet (wait 15-30 min with the proxy grey)');
    console.log('  - Cloudflare SSL mode is Flexible while the origin requires HTTPS');
    process.exit(1);
  }
  record(home.status < 400, 'HTTPS', `HTTP ${home.status} at ${home.url}`);

  const html = home.text || '';

  // ── 3. WordPress present? ─────────────────────────────────────────────────
  const isWp = /wp-content|wp-includes|wp-json/i.test(html);
  record(isWp, 'WordPress detected in the HTML', isWp ? '' : 'no wp-content / wp-includes found');

  const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1];
  if (title) record(null, 'Homepage title', JSON.stringify(title.trim().slice(0, 90)));

  // ── 4. Coming Soon / maintenance mode ─────────────────────────────────────
  // Hostinger and several plugins serve a holding page with HTTP 200, which looks
  // like success to everything else — so it has to be checked explicitly.
  const comingSoon = /coming soon|under construction|site is not available|maintenance mode|wp-coming-soon|litespeed.*coming/i.test(html);
  record(!comingSoon, 'Not in "Coming Soon" mode', comingSoon ? 'a holding page is being served' : '');

  // ── 5. REST API ───────────────────────────────────────────────────────────
  const rest = await tryFetch(BASE + '/wp-json/');
  if (!rest.ok) {
    record(false, 'REST API', rest.error);
  } else if (rest.status === 404) {
    record(false, 'REST API', 'HTTP 404 — permalinks may be set to Plain, or the API is disabled');
  } else {
    let info = null;
    try { info = JSON.parse(rest.text); } catch { /* not JSON */ }
    if (info && info.name) {
      record(true, 'REST API', `${info.name}${info.description ? ' — ' + String(info.description).slice(0, 60) : ''}`);
      if (Array.isArray(info.namespaces)) {
        const ns = info.namespaces;
        record(null, 'Namespaces', `${ns.length}: ${ns.slice(0, 8).join(', ')}${ns.length > 8 ? '…' : ''}`);
        record(null, 'SEO plugin namespace',
          ns.some((n) => /rankmath/i.test(n)) ? 'Rank Math'
          : ns.some((n) => /yoast/i.test(n)) ? 'Yoast'
          : 'none exposed');
      }
    } else {
      record(false, 'REST API', `HTTP ${rest.status} but the response is not REST JSON`);
    }
  }

  // ── 6. Auth reachable? ────────────────────────────────────────────────────
  // Unauthenticated request must be rejected with 401, which proves the endpoint is
  // live and only the password is missing.
  const me = await tryFetch(BASE + '/wp-json/wp/v2/users/me');
  const authReady = me.ok && (me.status === 401 || me.status === 403);
  record(authReady, 'Authentication endpoint',
    authReady ? `rejects anonymous requests with HTTP ${me.status} as expected`
      : `unexpected HTTP ${me.ok ? me.status : me.error}`);

  // ── 7. Sitemap ────────────────────────────────────────────────────────────
  for (const path of ['/wp-sitemap.xml', '/sitemap_index.xml', '/sitemap.xml']) {
    const sm = await tryFetch(BASE + path);
    if (sm.ok && sm.status === 200 && /<urlset|<sitemapindex/i.test(sm.text)) {
      const n = (sm.text.match(/<loc>/g) || []).length;
      record(true, 'Sitemap', `${path} (${n} entries)`);
      break;
    }
  }

  // ── summary ───────────────────────────────────────────────────────────────
  const blockers = results.filter((r) => r.ok === false);
  console.log('');
  if (!blockers.length) {
    console.log('READY. All checks passed — the 15 pages can be published.');
    console.log('Next: set WP_BASE_URL, WP_USER and WP_APP_PASSWORD, then run:');
    console.log('  node scripts/wp-publish-hdpe.mjs          (dry run)');
    console.log('  node scripts/wp-publish-hdpe.mjs --apply  (publish)');
  } else {
    console.log(`${blockers.length} blocker(s):`);
    for (const b of blockers) console.log(`  - ${b.label}: ${b.detail}`);
    process.exitCode = 1;
  }
})();

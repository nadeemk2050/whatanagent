// ============================================================================
// 🏗️ WEBSITES WORKSHOP — API routes
// ============================================================================
// Registered from index.js via registerWorkshopRoutes(app, db). Every route is
// behind the same fail-closed admin guard as the Academy / Offices
// (no ADMIN_TOKEN on the server -> 503, wrong token -> 401).
//
// The workshop is where websites are taken over and run by staff:
//   • a Workshop Manager (one AI staff member, hired from the Academy store)
//   • engineers (AI staff members) who are assigned to individual websites
//   • the websites themselves, stored ONCE in appData/seoAgent.sites so the
//     SEO agent and the workshop never disagree about a site or its password.
//     Workshop-only metadata (engineers, approvals, host facts, health) lives
//     in appData/websitesWorkshop.
//
// Route map
//   GET  /api/workshop/state                  manager, engineers, sites, stats
//   POST /api/workshop/scan                   inspect a URL (DNS + HTTP + CMS)
//   POST /api/workshop/site                   add / update a website
//   POST /api/workshop/site/assign            assign engineers to a website
//   POST /api/workshop/site/remove            remove a website from the workshop
//   POST /api/workshop/health                 re-check health (one or all)
//   POST /api/workshop/hire                   hire the manager or an engineer
//   POST /api/workshop/manager                appoint an existing staff member
//   POST /api/workshop/staff/remove           take a staff member off the workshop
// ============================================================================
import net from 'node:net';
import dns from 'node:dns/promises';
import axios from 'axios';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { doc, getDoc, setDoc, updateDoc, deleteField, FieldPath } from 'firebase/firestore';
import { makeAdminGuard } from './adminGuard.mjs';
import crypto from 'node:crypto';
import { attachAgentsDb, listAgents, getAgent, createAgent } from './agentsStore.mjs';
import { runSerpAudit } from './serpAudit.mjs';
import { saveNames as saveAppNames, saveMany as saveManyAppNames } from './appNames.mjs';
import { orderParts, cacheStats, cachedTokensFrom, logCacheShape, stableFingerprint } from './promptCache.mjs';
import { QWEN_TEXT_MODEL, GEMINI_TEXT_CHAIN, DASHSCOPE_COMPAT_BASE, resolveDeepSeek, deepseekFetchExtras } from './aiProviders.mjs';
import { recordAiCall } from './aiTracker.mjs';
import { parseDubizzleHtml } from './motorsPropertyApi.mjs';

const WORKSHOP = 'websitesWorkshop';
const SEO = 'seoAgent';
const UA = 'Mozilla/5.0 (compatible; WhatAnAgent-Workshop/1.0)';
const MAX_ENGINEERS_PER_SITE = 6;

const sstr = (v, n = 400) => String(v == null ? '' : v).slice(0, n);
const trimSlash = (s) => String(s || '').replace(/\/+$/, '');
const bad = (res, msg) => res.status(400).json({ ok: false, error: msg });

// ---------------------------------------------------------------------------
// URL safety: the scan endpoint fetches arbitrary addresses, so never let it
// reach loopback / RFC1918 / link-local targets (SSRF).
// ---------------------------------------------------------------------------
export function isPrivateIp(ip) {
  if (!ip) return true;
  if (net.isIPv4(ip)) {
    const p = ip.split('.').map(Number);
    if (p[0] === 0 || p[0] === 10 || p[0] === 127) return true;
    if (p[0] === 169 && p[1] === 254) return true;
    if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true;
    if (p[0] === 192 && p[1] === 168) return true;
    if (p[0] === 100 && p[1] >= 64 && p[1] <= 127) return true;
    if (p[0] >= 224) return true;
    return false;
  }
  const low = String(ip).toLowerCase();
  if (low === '::1' || low === '::') return true;
  if (low.startsWith('::ffff:')) return isPrivateIp(low.slice(7));
  if (low.startsWith('fc') || low.startsWith('fd')) return true;
  if (low.startsWith('fe80')) return true;
  return false;
}

function normalizeUrl(raw) {
  let s = String(raw || '').trim();
  if (!s) throw new Error('Enter the website address first.');
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  let u;
  try { u = new URL(s); } catch (e) { throw new Error('That does not look like a website address.'); }
  if (!/^https?:$/.test(u.protocol)) throw new Error('Only http:// and https:// addresses are supported.');
  if (!u.hostname.includes('.') || u.hostname === 'localhost') throw new Error('The domain in that address looks incomplete.');
  // Only strip the slash at the root. Stripping it from /about/ turns one request into a
  // redirect loop on sites whose canonical form keeps the slash.
  const out = u.toString();
  return u.pathname === '/' ? trimSlash(out) : out;
}

async function assertPublicUrl(raw) {
  const url = normalizeUrl(raw);
  const host = new URL(url).hostname.toLowerCase();
  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw new Error('That address is inside a private network — the workshop only inspects public websites.');
    return url;
  }
  let addrs = [];
  try { addrs = await dns.lookup(host, { all: true, verbatim: true }); }
  catch (e) { throw new Error('The domain "' + host + '" did not resolve. Check the spelling, or the DNS may not be live yet.'); }
  if (!addrs.length) throw new Error('The domain "' + host + '" did not resolve.');
  if (addrs.some(a => isPrivateIp(a.address))) throw new Error('That domain points at a private network address — refusing to inspect it.');
  return url;
}

const withTimeout = (p, ms, fallback) => Promise.race([
  p.catch(() => fallback),
  new Promise(resolve => setTimeout(() => resolve(fallback), ms))
]);

// Manual redirect following so every hop is re-validated.
async function safeGet(rawUrl, { maxHops = 4, timeout = 12000 } = {}) {
  let current = rawUrl;
  const chain = [];
  for (let hop = 0; hop <= maxHops; hop++) {
    const url = await assertPublicUrl(current);
    chain.push(url);
    const started = Date.now();
    let res;
    try {
      res = await axios.get(url, {
        timeout,
        maxRedirects: 0,
        responseType: 'text',
        decompress: true,
        maxContentLength: 2000000,
        validateStatus: () => true,
        headers: {
          'user-agent': UA,
          accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'accept-language': 'en'
        }
      });
    } catch (e) {
      const code = e && e.code ? String(e.code) : '';
      let msg = e.message || 'Request failed';
      if (code === 'ENOTFOUND') msg = 'The host name could not be found.';
      else if (code === 'ECONNREFUSED') msg = 'The server refused the connection (port closed).';
      else if (code === 'ETIMEDOUT' || /timeout/i.test(msg)) msg = 'The site did not answer in time.';
      else if (/certificate|SSL|CERT/i.test(msg)) msg = 'The HTTPS certificate is not valid for this address.';
      else if (/maxContentLength|maxContent/i.test(msg)) msg = 'The page is too large to inspect.';
      else if (code === 'ERR_FR_TOO_MANY_REDIRECTS') msg = 'The site redirects in a loop.';
      return { ok: false, error: msg, status: 0, headers: {}, body: '', ms: Date.now() - started, finalUrl: url, chain };
    }
    const status = Number(res.status) || 0;
    const loc = res.headers && res.headers.location;
    if (status >= 300 && status < 400 && loc) {
      current = new URL(loc, url).toString();
      continue;
    }
    return {
      ok: status >= 200 && status < 400,
      status,
      headers: res.headers || {},
      body: String(res.data == null ? '' : res.data).slice(0, 700000),
      ms: Date.now() - started,
      finalUrl: url,
      chain
    };
  }
  return { ok: false, error: 'Too many redirects.', status: 0, headers: {}, body: '', ms: 0, finalUrl: current, chain };
}

// ---------------------------------------------------------------------------
// Detection: provider from nameservers, stack from headers + markup
// ---------------------------------------------------------------------------
const NS_PROVIDERS = [
  [/hostinger|dns-parking\.com/i, 'Hostinger'],
  [/ns\.cloudflare\.com|cloudflare/i, 'Cloudflare'],
  [/googledomains|ns-cloud|google\.com/i, 'Google Cloud DNS'],
  [/registrar-servers\.com|namecheap/i, 'Namecheap'],
  [/domaincontrol|godaddy/i, 'GoDaddy'],
  [/digitalocean/i, 'DigitalOcean'],
  [/alidns|hichina|aliyun/i, 'Alibaba Cloud DNS'],
  [/dnspod|tencent|\.qq\.com/i, 'Tencent Cloud DNSPod'],
  [/azure-dns/i, 'Azure DNS'],
  [/awsdns/i, 'AWS Route 53'],
  [/bluehost/i, 'Bluehost'],
  [/siteground/i, 'SiteGround'],
  [/name\.com/i, 'Name.com'],
  [/dnsimple/i, 'DNSimple'],
  [/vultr/i, 'Vultr'],
  [/linode/i, 'Akamai / Linode'],
  [/hostgator/i, 'HostGator'],
  [/porkbun/i, 'Porkbun'],
  [/wordpress\.com/i, 'WordPress.com'],
  [/squarespace/i, 'Squarespace'],
  [/wixdns|wix\.com/i, 'Wix'],
  [/shopify/i, 'Shopify'],
  [/vercel/i, 'Vercel'],
  [/netlify/i, 'Netlify'],
  [/one\.com/i, 'One.com'],
  [/hostnet/i, 'Hostnet'],
  [/hover/i, 'Hover'],
  [/dnsowl|namecheap/i, 'Namecheap'],
  [/nsone|ns1\.com/i, 'NS1']
];

function providerFromNs(list) {
  const joined = (list || []).join(' ').toLowerCase();
  if (!joined) return '';
  for (const [re, name] of NS_PROVIDERS) if (re.test(joined)) return name;
  return '';
}

function registrableDomain(host) {
  const h = String(host || '').toLowerCase().replace(/^www\./, '');
  const parts = h.split('.');
  if (parts.length <= 2) return h;
  const two = parts.slice(-2).join('.');
  // second-level suffixes like co.uk / com.au / com.pk
  if (/^(co|com|org|net|gov|edu|ac)\.[a-z]{2}$/.test(two)) return parts.slice(-3).join('.');
  return two;
}

function detectStack(res) {
  const h = res.headers || {};
  const html = res.body || '';
  const low = html.toLowerCase();
  const stack = { platform: '', version: '', server: '', cdn: '', builder: '', ecommerce: '', signals: [] };
  const add = (s) => { if (s && !stack.signals.includes(s)) stack.signals.push(s); };

  const server = String(h.server || '').toLowerCase();
  if (server) stack.server = String(h.server).slice(0, 60);
  if (h['x-powered-by']) add('X-Powered-By: ' + String(h['x-powered-by']).slice(0, 60));

  if (h['cf-ray']) { stack.cdn = 'Cloudflare'; add('Cloudflare edge (cf-ray)'); }
  else if (/^hcdn$/i.test(server) || /hostinger/i.test(server)) { stack.cdn = 'Hostinger CDN'; add('Hostinger CDN (hcdn)'); }
  else if (h['x-vercel-id'] || h['x-vercel-cache']) { stack.cdn = 'Vercel'; add('Vercel edge'); }
  else if (h['x-nf-request-id']) { stack.cdn = 'Netlify'; add('Netlify edge'); }
  else if (h['x-github-request-id']) { stack.cdn = 'GitHub Pages'; add('GitHub Pages'); }
  else if (h['x-litespeed-cache'] || /litespeed/i.test(server)) { stack.cdn = ''; add('LiteSpeed web server'); }
  else if (h['x-sucuri-id']) { stack.cdn = 'Sucuri'; add('Sucuri firewall'); }
  else if (h['x-kinsta-cache']) { add('Kinsta hosting'); }

  const gen = html.match(/<meta[^>]+name=["']generator["'][^>]+content=["']([^"']+)["']/i);
  if (gen) add('Generator meta: ' + sstr(gen[1], 60));

  if (/wp-content|wp-includes|wp-json/i.test(low)) {
    stack.platform = 'WordPress';
    const v = (gen && /WordPress\s*([\d.]+)/i.exec(gen[1])) || /ver=([\d.]+)/.exec(html);
    if (v) stack.version = v[1];
  }
  if (/cdn\.shopify\.com|shopify\.theme/i.test(low) || h['x-shopid'] || h['x-shopify-stage']) { stack.platform = 'Shopify'; stack.ecommerce = 'Shopify'; add('Shopify storefront'); }
  if (/static\.wixstatic\.com|wix-image|_wixcssloader/i.test(low) || h['x-wix-request-id']) { stack.platform = 'Wix'; add('Wix site'); }
  if (/squarespace-cdn|static1\.squarespace\.com|squarespace\.com\/universal/i.test(low)) { stack.platform = 'Squarespace'; add('Squarespace site'); }
  if (/webflow\.(io|com)\/|data-wf-page/i.test(low)) { stack.platform = 'Webflow'; add('Webflow site'); }
  if (/\/_next\/static\/|__NEXT_DATA__/i.test(low)) { stack.builder = 'Next.js'; add('Next.js front end'); }
  if (/__gatsby|page-data\.json/i.test(low)) { stack.builder = 'Gatsby'; add('Gatsby front end'); }
  if (/joomla/i.test(low) && !stack.platform) { stack.platform = 'Joomla'; add('Joomla markup'); }
  if (/drupal-settings-json|sites\/(all|default)\/files/i.test(low) && !stack.platform) { stack.platform = 'Drupal'; add('Drupal markup'); }
  if (stack.platform === 'WordPress') {
    if (/elementor/i.test(low)) { stack.builder = stack.builder || 'Elementor'; add('Elementor page builder'); }
    if (/woocommerce/i.test(low)) { stack.ecommerce = 'WooCommerce'; add('WooCommerce shop'); }
    if (/wpml|sitepress/i.test(low)) add('WPML multilingual');
  }
  if (/blogger\.com\/static|blogspot/i.test(low) && !stack.platform) { stack.platform = 'Blogger'; add('Blogger template'); }
  if (!stack.platform) {
    const generic = html.match(/<meta[^>]+name=["']generator["'][^>]+content=["']([^"']+)["']/i);
    if (generic) { stack.platform = 'Other (see generator)'; stack.builder = sstr(generic[1], 60); }
  }
  return stack;
}

async function probeText(url, timeout = 9000) {
  const started = Date.now();
  try {
    const r = await safeGet(url, { maxHops: 2, timeout });
    // keep safeGet's reason: without it a failed page is reported as "HTTP 0" with no explanation
    return { ok: r.ok, status: r.status, body: r.body, ms: Date.now() - started, error: r.ok ? '' : (r.error || '') };
  } catch (e) { return { ok: false, status: 0, body: '', ms: Date.now() - started, error: e.message }; }
}

function countSitemapUrls(xml) {
  const locs = String(xml || '').match(/<loc>/gi);
  return locs ? locs.length : 0;
}

function buildChecklist({ stack, dnsInfo, http, pages }) {
  const items = [];
  const push = (o) => items.push(Object.assign({ have: false }, o));
  const wp = stack.platform === 'WordPress';

  if (wp) {
    push({ id: 'cms.username', group: 'cms', kind: 'text', required: true, label: 'WordPress username', why: 'The workshop signs in with its own account so every edit is traceable to the workshop, not to your personal login.' });
    push({ id: 'cms.appPassword', group: 'cms', kind: 'secret', required: true, label: 'WordPress Application Password', why: 'wp-admin → Users → your profile → Application Passwords → create one named "ATS Workshop". It can be revoked any time without changing your real password.' });
    push({ id: 'cms.adminUrl', group: 'cms', kind: 'text', required: false, label: 'Admin (wp-admin) address', why: wp ? 'Prefilled from the address you gave — correct it if your login lives somewhere else.' : 'Where the login page lives.' });
  } else if (/shopify/i.test(stack.platform)) {
    push({ id: 'cms.shopifyToken', group: 'cms', kind: 'secret', required: true, label: 'Shopify Admin API access token', why: 'Shopify Admin → Apps → Develop apps → create a custom app and copy the Admin API token.' });
  } else if (/wix/i.test(stack.platform)) {
    push({ id: 'cms.wixKey', group: 'cms', kind: 'secret', required: true, label: 'Wix API key + site ID', why: 'Wix dashboard → Settings → API keys.' });
  } else {
    push({ id: 'cms.username', group: 'cms', kind: 'text', required: true, label: 'Admin username', why: 'The workshop needs a named login of its own on this platform.' });
    push({ id: 'cms.appPassword', group: 'cms', kind: 'secret', required: true, label: 'Admin password / API key', why: 'Used only by the workshop manager and the engineer assigned to this site.' });
  }

  push({ id: 'server.panel', group: 'server', kind: 'bool', required: false, label: 'Hosting panel access', why: 'Needed for backups, PHP version, database and cron jobs. ' + (dnsInfo.provider ? 'This domain appears to be at ' + dnsInfo.provider + '.' : '') });
  push({ id: 'server.ftp', group: 'server', kind: 'bool', required: false, label: 'FTP / SFTP account', why: 'Only needed for theme or plugin file edits and full backups.' });
  if (stack.cdn === 'Cloudflare') {
    push({ id: 'cloud.cfToken', group: 'cloud', kind: 'secret', required: false, label: 'Cloudflare API token', why: 'This site is behind Cloudflare — a token lets us purge cache after changes and read zone settings without touching your DNS by hand.' });
  }
  push({ id: 'dns.registrar', group: 'dns', kind: 'bool', required: false, label: 'Domain registrar access', why: 'For DNS records, new subdomains and renewals. Nameservers: ' + ((dnsInfo.nameservers || []).slice(0, 2).join(', ') || 'not detected') + '.' });
  push({ id: 'growth.gsc', group: 'growth', kind: 'bool', required: false, label: 'Google Search Console', why: 'Shows real queries, indexing problems and sitemap status.' });
  push({ id: 'growth.analytics', group: 'growth', kind: 'bool', required: false, label: 'Google Analytics 4', why: 'Traffic and conversion numbers for the monthly report.' });
  push({ id: 'growth.meta', group: 'growth', kind: 'bool', required: false, label: 'Meta / Facebook page', why: 'Only if we will post updates or run ads for this site.' });
  push({ id: 'approval.owner', group: 'approval', kind: 'text', required: true, label: 'Who authorised full management', why: 'Written approval from the owner (name + date). If it is you, write your own name — it is recorded against every change.' });

  return items;
}

async function inspectSite(rawUrl) {
  const url = normalizeUrl(rawUrl);
  const host = new URL(url).hostname.toLowerCase();
  const out = {
    ok: true, url, host, key: host, checkedAt: Date.now(),
    http: null, dns: { addresses: [], nameservers: [], provider: '', cname: [] },
    stack: { platform: '', version: '', server: '', cdn: '', builder: '', ecommerce: '', signals: [] },
    rest: null, sitemap: null, robots: null, pages: null,
    facts: [], warnings: [], checklist: []
  };

  // ---- DNS ---------------------------------------------------------------
  const addrs = await withTimeout(dns.lookup(host, { all: true, verbatim: true }), 5000, []);
  out.dns.addresses = (Array.isArray(addrs) ? addrs : []).map(a => a.address).slice(0, 6);
  if (!out.dns.addresses.length) out.warnings.push('That domain did not resolve — the site may not be live yet.');
  const base = registrableDomain(host);
  let ns = await withTimeout(dns.resolveNs(base), 5000, []);
  if (!ns || !ns.length) ns = await withTimeout(dns.resolveNs(host), 4000, []);
  out.dns.nameservers = (ns || []).slice(0, 6);
  out.dns.provider = providerFromNs(out.dns.nameservers);
  const cname = await withTimeout(dns.resolveCname(host), 4000, []);
  out.dns.cname = (cname || []).slice(0, 4);

  // ---- HTTP --------------------------------------------------------------
  const res = await safeGet(url);
  out.http = {
    status: res.status, ms: res.ms, ok: res.ok,
    finalUrl: res.finalUrl, https: String(res.finalUrl).startsWith('https://'),
    redirects: Math.max(0, (res.chain || []).length - 1),
    error: res.error || ''
  };
  if (!res.ok) {
    out.ok = false;
    out.warnings.push(res.error || ('The site answered with HTTP ' + (res.status || 'no response') + '.'));
    out.checklist = buildChecklist({ stack: out.stack, dnsInfo: out.dns, http: out.http, pages: null });
    return out;
  }

  const titleMatch = (res.body || '').match(/<title[^>]*>([\s\S]{0,200}?)<\/title>/i);
  out.title = titleMatch ? sstr(titleMatch[1].replace(/\s+/g, ' ').trim(), 160) : '';
  out.stack = detectStack(res);
  out.http.contentLength = String(res.headers['content-length'] || '').slice(0, 20);

  const origin = new URL(res.finalUrl).origin;

  // ---- WordPress REST + sitemap + robots --------------------------------
  if (out.stack.platform === 'WordPress' || /wp-json/i.test(res.body || '')) {
    const r = await probeText(origin + '/wp-json/');
    let namespaces = [];
    if (r.ok) { try { namespaces = (JSON.parse(r.body).namespaces || []).slice(0, 12); } catch (e) {} }
    out.rest = { ok: r.ok, status: r.status, namespaces };
    if (!r.ok) out.warnings.push('The WordPress REST API (/wp-json/) is blocked — the SEO agent and the workshop need it open to edit pages.');
  }

  const sitemapCandidates = ['/sitemap.xml', '/sitemap_index.xml', '/wp-sitemap.xml', '/sitemap-index.xml'];
  for (const path of sitemapCandidates) {
    const r = await probeText(origin + path);
    const n = countSitemapUrls(r.body);
    if (r.ok && n > 0) { out.sitemap = { url: origin + path, urls: n }; break; }
  }
  if (!out.sitemap && out.rest && out.rest.ok) {
    try {
      const r = await axios.get(origin + '/wp-json/wp/v2/pages?per_page=1', {
        timeout: 8000, validateStatus: () => true, maxRedirects: 0,
        headers: { 'user-agent': UA }
      });
      const total = Number(r.headers && (r.headers['x-wp-total'] || r.headers['X-WP-Total']));
      if (total) out.pages = { count: total, source: 'WordPress REST' };
    } catch (e) {}
  }
  if (out.sitemap) out.pages = { count: out.sitemap.urls, source: 'sitemap' };

  const robots = await probeText(origin + '/robots.txt');
  if (robots.ok) {
    const lines = String(robots.body).split('\n').map(l => l.trim()).filter(Boolean).slice(0, 20);
    out.robots = { ok: true, sitemaps: lines.filter(l => /^sitemap:/i.test(l)).map(l => l.replace(/^sitemap:\s*/i, '')) };
  }

  // ---- Human-readable facts + warnings ----------------------------------
  if (out.http.ok) out.facts.push('Answers over ' + (out.http.https ? 'HTTPS' : 'plain HTTP') + ' with HTTP ' + out.http.status + ' in ' + out.http.ms + ' ms.');
  if (out.http.redirects) out.facts.push(out.http.redirects + ' redirect(s), final address ' + out.http.finalUrl);
  if (!out.http.https) out.warnings.push('The site is served without HTTPS — browsers will warn visitors and Google demotes it.');
  if (out.stack.platform) out.facts.push('Platform: ' + out.stack.platform + (out.stack.version ? ' ' + out.stack.version : '') + (out.stack.builder ? ' · builder: ' + out.stack.builder : '') + (out.stack.ecommerce ? ' · shop: ' + out.stack.ecommerce : ''));
  if (out.stack.server) out.facts.push('Web server: ' + (/^hcdn$/i.test(out.stack.server) ? 'Hostinger CDN edge (hcdn)' : out.stack.server));
  if (out.stack.cdn) out.facts.push('CDN / proxy: ' + out.stack.cdn);
  if (out.dns.provider) out.facts.push('DNS provider: ' + out.dns.provider + ((out.dns.nameservers || []).length ? ' (' + out.dns.nameservers.slice(0, 2).join(', ') + ')' : ''));
  if (out.sitemap) out.facts.push('Sitemap: ' + out.sitemap.urls + ' URLs listed (' + out.sitemap.url + ')');
  else out.warnings.push('No sitemap found — the workshop will build one after it is given access.');
  if (out.rest) out.facts.push('WordPress REST API: ' + (out.rest.ok ? 'open' : 'blocked'));
  if (out.stack.version) out.warnings.push('The WordPress version is publicly visible — the workshop will hide it on first pass.');

  out.checklist = buildChecklist({ stack: out.stack, dnsInfo: out.dns, http: out.http, pages: out.pages });
  return out;
}

async function healthCheck(rawUrl) {
  const started = Date.now();
  try {
    const url = normalizeUrl(rawUrl);
    const res = await safeGet(url, { maxHops: 3, timeout: 10000 });
    return {
      ok: !!res.ok, status: res.status, ms: Date.now() - started, checkedAt: Date.now(),
      error: res.error || '', https: String(res.finalUrl || '').startsWith('https://')
    };
  } catch (e) {
    return { ok: false, status: 0, ms: Date.now() - started, checkedAt: Date.now(), error: e.message };
  }
}

// ---------------------------------------------------------------------------
// Storage helpers
// ---------------------------------------------------------------------------
async function readMeta(db) {
  const snap = await getDoc(doc(db, 'appData', WORKSHOP));
  return snap.exists() ? (snap.data() || {}) : {};
}
async function writeMeta(db, patch) {
  await setDoc(doc(db, 'appData', WORKSHOP), { ...patch, updatedAt: Date.now() }, { merge: true });
}
async function readSeoSites(db) {
  const snap = await getDoc(doc(db, 'appData', SEO));
  return snap.exists() ? ((snap.data() || {}).sites || {}) : {};
}

// ---------------------------------------------------------------------------
// SEO process pipeline
// "Finished" for a website is not a feeling — it is this list. Every step below
// is something we actually did for alqaryangroup.com, in the order it matters.
// ---------------------------------------------------------------------------
const PROCESS_STEPS = [
  { id: 'gsc-property',    group: 'Indexing',  label: 'Search Console property verified',  owner: 'workshop', why: 'Domain property beats URL-prefix: it covers www, non-www and every subdomain in one place.' },
  { id: 'index-follow',    group: 'Indexing',  label: 'Noindex removed site-wide',         owner: 'workshop', why: 'The single most common silent killer. Settings → Reading → "Discourage search engines" must be OFF.' },
  { id: 'robots-txt',      group: 'Indexing',  label: 'robots.txt clean + sitemap declared', owner: 'workshop', why: 'No stray Disallow: /, and the sitemap index linked so crawlers find it first.' },
  { id: 'sitemap-google',  group: 'Indexing',  label: 'Sitemap submitted to Google',       owner: 'workshop', why: 'Must show Success, not "Couldn\'t fetch". A 403 to Googlebot here means nothing gets indexed.' },
  { id: 'bing-property',   group: 'Indexing',  label: 'Bing Webmaster Tools verified',     owner: 'workshop', why: 'Feeds Bing, DuckDuckGo and Copilot. Bing\'s importer only reads URL-prefix properties, so verify manually.' },
  { id: 'sitemap-bing',    group: 'Indexing',  label: 'Sitemap submitted to Bing',         owner: 'workshop', why: 'Bing shows total URLs discovered — a quick sanity check that the sitemap is well formed.' },
  { id: 'indexnow',        group: 'Indexing',  label: 'IndexNow key live + accepted',      owner: 'workshop', why: 'Key file at the site ROOT (custom path is fine). Hostinger\'s CDN blocks verification from /wp-content/uploads/.' },
  { id: 'canonicals',      group: 'Structure', label: 'Canonical tag on every page',       owner: 'workshop', why: 'Without it, www/non-www and trailing-slash variants compete with each other.' },
  { id: 'www-redirect',    group: 'Structure', label: 'www → non-www 301',                 owner: 'workshop', why: 'One hostname only. 301 preserves the path and consolidates link equity.' },
  { id: 'schema',          group: 'Structure', label: 'Structured data (Organization, Product, Breadcrumb, FAQ)', owner: 'workshop', why: 'Organization gives the entity an address and phone. Product/Breadcrumb/FAQ is what answer engines quote.' },
  { id: 'internal-links',  group: 'Structure', label: 'Internal linking hub ↔ families ↔ children', owner: 'workshop', why: 'New pages reachable from one hub only stay invisible. Give them real internal links.' },
  { id: 'llms-txt',        group: 'Structure', label: 'llms.txt served',                   owner: 'workshop', why: 'A curated index for AI crawlers. Neither OpenAI nor Google consume it yet — cheap, not a ranking factor.' },
  { id: 'ga4',             group: 'Analytics', label: 'GA4 live with correct timezone/currency', owner: 'workshop', why: 'Timezone is set at creation and drives report day boundaries. Currency only matters for e-commerce.' },
  { id: 'ga4-gsc',         group: 'Analytics', label: 'GA4 linked to Search Console',      owner: 'workshop', why: 'Puts real queries next to landing pages — the most useful B2B report there is.' },
  { id: 'gbp',             group: 'Off-site',  label: 'Google Business Profile verified',  owner: 'owner',    why: 'Feeds the local pack and the knowledge graph. Cannot be delegated: needs the owner\'s phone for verification.' },
  { id: 'facebook-page',   group: 'Off-site',  label: 'Facebook Page & Meta Graph API bot live', owner: 'workshop', why: 'Official Al Qaryan Industries LLC Page connected with auto-publishing bot.' },
  { id: 'linkedin',        group: 'Off-site',  label: 'LinkedIn company page',             owner: 'owner',    why: 'A second corroborating source, and a sameAs target for the Organization schema.' },
  { id: 'directories',     group: 'Off-site',  label: 'Tier-1 directory citations',        owner: 'owner',    why: 'Same NAP everywhere. Inconsistent name/address/phone suppresses entity confidence.' },
  { id: 'reviews',         group: 'Off-site',  label: 'Google reviews collected',          owner: 'owner',    why: 'A verified profile with no reviews ranks poorly regardless of everything else.' },
  { id: 'case-studies',    group: 'Content',   label: 'Case study pages published',        owner: 'owner',    why: 'Wins the long-tail queries product pages cannot. Needs real project facts — never invented.' },

  // ---- Performance & technical health (added for the Al Saham Al Ahmar rebuild) ----
  { id: 'core-web-vitals', group: 'Performance', label: 'Core Web Vitals measured (LCP < 2.5s)',   owner: 'workshop', why: 'Measure with PageSpeed on mobile first. LCP is almost always the hero image or a render-blocking font.' },
  { id: 'image-optimisation', group: 'Performance', label: 'Images compressed → WebP/AVIF',        owner: 'workshop', why: 'Photographs are the heaviest asset on a scrap-trading site. Serve the right size, never a 4000px photo in a 600px box.' },
  { id: 'caching-cdn',     group: 'Performance', label: 'Page cache + CDN headers verified',       owner: 'workshop', why: 'A cached HTML response should land in well under 300ms. Confirm the cache HIT header, not just "it feels fast".' },
  { id: 'plugin-audit',    group: 'Performance', label: 'Unused plugins/scripts removed',          owner: 'workshop', why: 'Every plugin ships CSS and JS to every page. Deleting three unused plugins usually cuts more weight than any theme tweak.' },
  { id: 'mobile-ux',       group: 'Performance', label: 'Mobile layout + tap targets checked',     owner: 'workshop', why: 'Most WhatsApp-sourced buyers arrive on a phone. Buttons under 44px and text under 16px lose the enquiry.' },
  { id: 'https-mixed',     group: 'Performance', label: 'HTTPS everywhere, no mixed content',      owner: 'workshop', why: 'Mixed content silently breaks the padlock and some embedded forms. Check the console on every template.' },

  // ---- On-page content quality ----
  { id: 'homepage-copy',   group: 'Content', label: 'Homepage H1 + title + meta description',       owner: 'workshop', why: 'One H1 that names the company and the trade, a title under 60 characters and a description that reads like a sentence.' },
  { id: 'material-meta',   group: 'Content', label: 'Unique title/H1 on every material page',        owner: 'workshop', why: 'Duplicate titles across material pages make Google pick one and ignore the rest.' },
  { id: 'faq-schema',      group: 'Content', label: 'FAQ block + FAQPage schema on key pages',       owner: 'workshop', why: 'Buyer questions (minimum quantity, pickup area, payment terms) are the cheapest rich result you can win.' },
  { id: 'alt-text',        group: 'Content', label: 'Alt text on every material photo',               owner: 'workshop', why: 'Describes the grade to a blind user and to image search. "IMG_2381" helps nobody.' },

  // ---- Trust & local presence ----
  { id: 'nap-consistency', group: 'Off-site', label: 'Same NAP on every page and profile',           owner: 'workshop', why: 'Name, address and phone must match the Google Business Profile character for character.' },
  { id: 'contact-page',    group: 'Structure', label: 'Contact page: map, phone, WhatsApp',          owner: 'workshop', why: 'One page that proves the business is real and reachable. Link it from the main menu and the footer.' },
  { id: 'legal-pages',     group: 'Structure', label: 'Privacy, terms and cookie notice',            owner: 'owner',    why: 'Required in the UAE for analytics cookies, and Google uses the pages as a trust signal for lead-gen sites.' },

  // ---- Conversion ----
  { id: 'whatsapp-cta',    group: 'Conversion', label: 'WhatsApp CTA on every page',                 owner: 'workshop', why: 'A scrap enquiry starts with a photo on WhatsApp. Put the button where the thumb already is.' },
  { id: 'lead-form',       group: 'Conversion', label: 'Quote form with spam protection',              owner: 'workshop', why: 'Some buyers will not use WhatsApp. A short form (material, quantity, country) catches them without a phone number exposed.' },
  { id: 'scrap-market',    group: 'Conversion', label: 'Recycle Scrap Market published',              owner: 'workshop', why: 'B2B scrap marketplace with open posting, search, WhatsApp enquiry and photo pipeline.' },
  { id: 'merchant-center', group: 'Conversion', label: 'Configure Merchant Center access',             owner: 'owner',    why: 'Add the indexing service account as Admin and enable the Content API for Shopping.' }
];

const PROCESS_SEED = {
  'alqaryangroup.com': {
    name: 'Al Qaryan Industries LLC',
    url: 'https://alqaryangroup.com',
    facts: {
      gsc: 'sc-domain:alqaryangroup.com · DNS TXT verified',
      ga4: 'G-MMBWQXX946 · Asia/Karachi · PKR · property p561840648',
      stack: 'WordPress 7.1.4 · Astra · Rank Math · LiteSpeed',
      host: 'Hostinger (Business Web Hosting)',
      sitemap: '37 URLs · Success on Google and Bing',
      notes: '13 material pages 1,951–2,692 words. GBP in progress.'
    },
    steps: {
      'gsc-property':   { status: 'done', note: 'Domain property, verified by DNS TXT on 2 Nov 2026', at: 1762000000000 },
      'index-follow':   { status: 'done', note: 'Was noindex site-wide — removed. Now index, follow, max-image-preview:large', at: 1762000000000 },
      'robots-txt':     { status: 'done', note: 'Disallow only /wp-admin/ · sitemap_index.xml declared', at: 1762000000000 },
      'sitemap-google': { status: 'done', note: 'Status Success · type Sitemap index · 37 URLs', at: 1762000000000 },
      'bing-property':  { status: 'done', note: 'Verified · sitemap import failed (Domain property), verified manually', at: 1762200000000 },
      'sitemap-bing':   { status: 'done', note: 'Success · 37 URLs discovered · last crawl 2 Nov 2026', at: 1762200000000 },
      'indexnow':       { status: 'done', note: 'Key at site root · api.indexnow 202, Bing 200, Yandex 202', at: 1762200000000 },
      'canonicals':     { status: 'done', note: 'Verified on homepage and all material pages', at: 1762000000000 },
      'www-redirect':   { status: 'done', note: '301 → https://alqaryangroup.com, path preserved', at: 1762100000000 },
      'schema':         { status: 'done', note: 'Organization + LocalBusiness on home · Product + BreadcrumbList + FAQPage on 14 pages, 0 invalid', at: 1762100000000 },
      'internal-links': { status: 'done', note: 'Family pages cross-linked into material pages (4–7 contextual links each)', at: 1762200000000 },
      'llms-txt':       { status: 'done', note: 'Served at /llms.txt · ~9 KB · auto-generated, lists all pages', at: 1762100000000 },
      'ga4':            { status: 'done', note: 'G-MMBWQXX946 via GA Google Analytics plugin · Pakistan Time · PKR', at: 1762000000000 },
      'ga4-gsc':        { status: 'done', note: 'Linked 2 Nov 2026 · stream 16251515891', at: 1762100000000 },
      'gbp':            { status: 'doing', note: 'In progress — business description stage', at: 1762100000000 },
      'facebook-page':  { status: 'done', note: 'Page ID 1383856674820826 · Meta Graph API token verified · auto-publishes listings', at: 1794851000000 },
      'scrap-market':   { status: 'done', note: 'Plugin v0.3.6 active · /scrap-market/ and /list-your-scrap/ live · 4 listings · auto-posts to Facebook', at: 1794852000000 },
      'linkedin':       { status: 'todo', note: 'Copy written in citation-pack.md §8', at: 0 },
      'directories':    { status: 'todo', note: 'Citation pack ready · PPMA, FPCCI, Karachi Chamber', at: 0 },
      'reviews':        { status: 'todo', note: 'Blocked until GBP is verified — then ask 5 buyers', at: 0 },
      'case-studies':   { status: 'todo', note: 'Waiting on real project facts from owner', at: 0 }
    }
  },
  'www.alshaabalwaseem.com': {
    name: 'Al Saham Al Ahmar Metal Scrap Trading',
    url: 'https://alshaabalwaseem.com',
    facts: {
      stack: 'WordPress · Astra · Rank Math',
      host: 'Hostinger (hcdn edge cache)',
      sitemap: '23 published pages',
      notes: 'Homepage rebuilt 9 Nov 2026: company name as H1, inline CSS only, Organization + LocalBusiness + Service schema, WhatsApp CTA.'
    },
    steps: {
      'homepage-copy':  { status: 'done', note: 'New H1 “AL SAHAM AL AHMAR METAL SCRAP TRADING” + Rank Math title/description set', at: 1762700000000 },
      'schema':         { status: 'done', note: 'Organization + LocalBusiness + Service + WebSite JSON-LD on the home page', at: 1762700000000 },
      'whatsapp-cta':   { status: 'done', note: 'WhatsApp + call buttons in hero, mid-page band and footer', at: 1762700000000 },
      'canonicals':     { status: 'todo', note: 'Verify Rank Math canonical on home + material pages', at: 0 },
      'www-redirect':   { status: 'todo', note: 'Confirm www → non-www (or the reverse) is a single 301', at: 0 },
      'robots-txt':     { status: 'todo', note: 'Check robots.txt declares the sitemap and does not block material pages', at: 0 },
      'sitemap-google': { status: 'todo', note: 'Rank Math sitemap → Search Console, status must be Success', at: 0 },
      'index-follow':   { status: 'todo', note: 'Confirm Reading → “Discourage search engines” is OFF', at: 0 },
      'internal-links': { status: 'todo', note: 'Home now links to 10 material pages — add the reverse links', at: 0 },
      'material-meta':  { status: 'todo', note: 'Nine material pages still share generic titles', at: 0 },
      'core-web-vitals': { status: 'todo', note: 'Baseline measured, mobile LCP still to be captured', at: 0 },
      'plugin-audit':   { status: 'todo', note: 'Audit plugins and remove anything not used on the front end', at: 0 }
    }
  },
  'aitoolsgent.com': {
    name: 'AIToolsGen',
    url: 'https://aitoolsgent.com',
    siteType: 'tools',
    facts: {
      stack: 'WordPress 6.9.12 · Astra · Rank Math SEO · Site Kit · LiteSpeed Cache',
      host: 'Hostinger (hcdn edge cache, PHP 8.3.38)',
      sitemap: '17 URLs (14 pages, 2 posts, 1 category) · /sitemap_index.xml',
      ga4: 'Google Site Kit tag GT-5MC65B9W detected on homepage',
      notes: 'Tools website (no e-commerce, no marketplace): Free PDF and Image Tools — Compress, Convert, Merge and Edit online.'
    },
    steps: {
      'index-follow':       { status: 'done', note: 'Verified live: index, follow, max-snippet:-1, max-video-preview:-1, max-image-preview:large', at: 1798030200000 },
      'robots-txt':         { status: 'done', note: 'Clean: Disallow /wp-admin/, Allow admin-ajax.php, Sitemap: https://aitoolsgent.com/sitemap_index.xml', at: 1798030200000 },
      'canonicals':         { status: 'done', note: 'Canonical tag verified on homepage: https://aitoolsgent.com/', at: 1798030200000 },
      'www-redirect':       { status: 'done', note: 'Verified 301: https://www.aitoolsgent.com/ → https://aitoolsgent.com/', at: 1798030200000 },
      'llms-txt':           { status: 'done', note: 'Served at /llms.txt (6,252 bytes)', at: 1798030200000 },
      'homepage-copy':      { status: 'done', note: 'H1 "Free PDF Editor and Image Tools" · Title "Free PDF Editor & Image Tools | Compress & Convert"', at: 1798030200000 },
      'schema':             { status: 'doing', note: 'Rank Math JSON-LD live (Organization, WebSite, SearchAction, WebPage, Article). Add SoftwareApplication/FAQPage schema for tool pages.', at: 1798030200000 },
      'ga4':                { status: 'doing', note: 'Site Kit tag GT-5MC65B9W active — confirm GA4 Measurement ID (G-...) & Property ID in Workspace.', at: 1798030200000 },
      'gsc-property':       { status: 'todo', note: 'Verify domain property sc-domain:aitoolsgent.com in Search Console and save access in Workspace.', at: 0 },
      'sitemap-google':     { status: 'todo', note: 'Submit https://aitoolsgent.com/sitemap_index.xml to Google Search Console and verify Success.', at: 0 },
      'bing-property':      { status: 'todo', note: 'Verify aitoolsgent.com in Bing Webmaster Tools.', at: 0 },
      'sitemap-bing':       { status: 'todo', note: 'Submit sitemap_index.xml to Bing Webmaster Tools.', at: 0 },
      'indexnow':           { status: 'todo', note: 'Publish IndexNow key at site root and verify 200/202.', at: 0 },
      'internal-links':     { status: 'todo', note: 'Cross-link PDF & image tool pages from homepage hub and related tool footers.', at: 0 },
      'ga4-gsc':            { status: 'todo', note: 'Link GA4 property to Google Search Console.', at: 0 },
      'core-web-vitals':    { status: 'todo', note: 'Run PageSpeed mobile audit and capture LCP/CLS baseline.', at: 0 },
      'image-optimisation': { status: 'todo', note: 'Audit tool page icons/screenshots and serve WebP/AVIF.', at: 0 },
      'caching-cdn':        { status: 'todo', note: 'Confirm LiteSpeed + Hostinger hcdn cache HIT on tool pages.', at: 0 },
      'plugin-audit':       { status: 'todo', note: 'Review Snippets, Mega Menu, and Hostinger plugins — remove unused.', at: 0 },
      'mobile-ux':          { status: 'todo', note: 'Check upload/convert tool UI and tap targets on mobile.', at: 0 },
      'https-mixed':        { status: 'todo', note: 'Verify zero mixed content warnings across all 14 tool pages.', at: 0 },
      'material-meta':      { status: 'todo', note: 'Ensure unique SEO title, H1 and meta description on every tool page.', at: 0 },
      'faq-schema':         { status: 'todo', note: 'Add FAQ block + FAQPage schema on top PDF & image tool pages.', at: 0 },
      'alt-text':           { status: 'todo', note: 'Add descriptive alt text to all images and thumbnails.', at: 0 },
      'contact-page':       { status: 'todo', note: 'Verify Contact / About / Support page is linked from nav and footer.', at: 0 },
      'legal-pages':        { status: 'todo', note: 'Verify Privacy Policy, Terms of Use & file-handling disclaimer.', at: 0 },
      'lead-form':          { status: 'todo', note: 'Add feedback / tool request form with spam protection.', at: 0 },
      'merchant-center':    { status: 'na', note: 'Not applicable — tools website (no e-commerce or marketplace).', at: 1798030200000 },
      'scrap-market':       { status: 'na', note: 'Not applicable — tools website (no marketplace).', at: 1798030200000 },
      'whatsapp-cta':       { status: 'na', note: 'Optional — self-serve online tools site.', at: 1798030200000 }
    }
  }
};

function mergeProcess(stored) {
  const out = {};
  const keys = new Set([...Object.keys(PROCESS_SEED), ...Object.keys(stored || {})]);
  for (const key of keys) {
    const seed = PROCESS_SEED[key] || {};
    const mine = (stored || {})[key] || {};
    const steps = {};
    let done = 0;
    for (const step of PROCESS_STEPS) {
      const base = (seed.steps || {})[step.id] || { status: 'todo', note: '', at: 0 };
      const override = (mine.steps || {})[step.id] || null;
      const rec = override ? { ...base, ...override } : base;
      if (rec.status === 'done') done++;
      steps[step.id] = rec;
    }
    out[key] = {
      key,
      name: mine.name || seed.name || key,
      url: mine.url || seed.url || ('https://' + key),
      siteType: mine.siteType || seed.siteType || '',
      facts: { ...(seed.facts || {}), ...(mine.facts || {}) },
      steps,
      summary: { done, total: PROCESS_STEPS.length }
    };
  }
  return out;
}

function staffCard(a) {
  return {
    id: a.id, name: sstr(a.name, 60), emoji: sstr(a.emoji, 8) || '🧑‍💼',
    role: sstr(a.role, 80), status: a.status, model: a.model,
    confidence: a.confidence, updatedAt: a.updatedAt || 0
  };
}

/**
 * Seed the VPS name mirror from the names already stored in the Workshop.
 * Firestore stays the source of truth; this only makes a fresh deploy serve the
 * right app names immediately. Safe to call on every boot: unchanged names write
 * nothing. Never throws.
 */
export async function hydrateAppNames(db) {
  try {
    const meta = await readMeta(db);
    const sites = meta.sites || {};
    const map = {};
    for (const [key, site] of Object.entries(sites)) {
      if (!site || typeof site !== 'object') continue;
      if (!site.agentName && !site.otName) continue;
      map[key] = { agentName: site.agentName, otName: site.otName };
    }
    const changed = saveManyAppNames(map);
    if (changed) console.log(`[WORKSHOP] app-name mirror hydrated for ${changed} site(s)`);
    return changed;
  } catch (e) {
    console.warn('[WORKSHOP] app-name hydrate skipped:', e.message);
    return 0;
  }
}

// Talk to a site's WordPress REST API. Tries the stored application password
// (Basic auth) first; if WordPress rejects it, falls back to wp-login.php +
// REST nonce so a site registered with the normal admin password still works.
async function wpCall(site, key, method, apiPath, body) {
  const base = trimSlash(site.url || ('https://' + key));
  const user = String(site.cmsUsername || '').trim();
  const pass = String(site.cmsPassword || '');
  if (!user || !pass) throw new Error('This website has no WordPress username or password stored.');
  const rel = '/wp-json/' + String(apiPath || '').replace(/^\/+/, '');

  const basic = await axios({
    method,
    url: base + rel,
    data: body,
    auth: { username: user, password: pass },
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    timeout: 90000,
    validateStatus: () => true,
  }).catch(() => null);
  if (basic && basic.status !== 401 && basic.status !== 403) {
    return { status: basic.status, data: basic.data };
  }

  const jar = new Map();
  const store = (res) => {
    const list = typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')] : []);
    for (const line of list) {
      const first = String(line).split(';')[0];
      const eq = first.indexOf('=');
      if (eq > 0) jar.set(first.slice(0, eq), first.slice(eq + 1));
    }
  };
  const cookieHeader = () => [...jar.entries()].map(([k, v]) => k + '=' + v).join('; ');
  const req = async (path, opts = {}) => {
    const headers = new Headers(opts.headers || {});
    headers.set('user-agent', UA);
    if (jar.size) headers.set('cookie', cookieHeader());
    const res = await fetch(new URL(path, base), { ...opts, headers, redirect: 'manual' });
    store(res);
    return res;
  };

  await req('/wp-login.php');
  await req('/wp-login.php', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      log: user,
      pwd: pass,
      'wp-submit': 'Log In',
      redirect_to: base + '/wp-admin/',
      testcookie: '1',
    }),
  });
  if (![...jar.keys()].some(k => k.startsWith('wordpress_logged_in'))) {
    throw new Error('WordPress rejected the stored username and password. Use an Application Password in the site record.');
  }

  let nonce = '';
  const ajax = await req('/wp-admin/admin-ajax.php?action=rest-nonce');
  const ajaxText = (await ajax.text()).trim();
  if (/^[A-Za-z0-9]{8,12}$/.test(ajaxText)) nonce = ajaxText;
  if (!nonce) {
    const page = await req('/wp-admin/post-new.php?post_type=page');
    const html = await page.text();
    const m = html.match(/wpApiSettings\s*=\s*\{[^}]*"nonce"\s*:\s*"([^"]+)"/) || html.match(/"nonce"\s*:\s*"([A-Za-z0-9]{8,12})"/);
    if (!m) throw new Error('Signed in, but WordPress did not return a REST nonce.');
    nonce = m[1];
  }

  const res = await req(rel, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-WP-Nonce': nonce },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = text;
  try { data = text ? JSON.parse(text) : null; } catch (e) { /* keep text */ }
  return { status: res.status, data };
}

async function wpUpload(site, key, photo) {
  const base = trimSlash(site.url || ('https://' + key));
  const user = String(site.cmsUsername || '').trim();
  const pass = String(site.cmsPassword || '');
  if (!user || !pass) throw new Error('This website has no WordPress username or password stored.');
  const rel = '/wp-json/owg/v1/admin-media';
  const build = () => {
    const form = new FormData();
    form.append('photo', new Blob([photo.buf], { type: photo.type }), photo.name);
    if (photo.title) form.append('title', photo.title);
    return form;
  };

  const auth = 'Basic ' + Buffer.from(user + ':' + pass).toString('base64');
  const basic = await fetch(base + rel, {
    method: 'POST',
    headers: { Authorization: auth },
    body: build(),
  }).catch(() => null);
  if (basic && basic.status !== 401 && basic.status !== 403) {
    const text = await basic.text();
    let data = text;
    try { data = text ? JSON.parse(text) : null; } catch (e) { /* keep text */ }
    return { status: basic.status, data };
  }

  const jar = new Map();
  const store = (res) => {
    const list = typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')] : []);
    for (const line of list) {
      const first = String(line).split(';')[0];
      const eq = first.indexOf('=');
      if (eq > 0) jar.set(first.slice(0, eq), first.slice(eq + 1));
    }
  };
  const cookieHeader = () => [...jar.entries()].map(([k, v]) => k + '=' + v).join('; ');
  const req = async (path, opts = {}) => {
    const headers = new Headers(opts.headers || {});
    headers.set('user-agent', UA);
    if (jar.size) headers.set('cookie', cookieHeader());
    const res = await fetch(new URL(path, base), { ...opts, headers, redirect: 'manual' });
    store(res);
    return res;
  };

  await req('/wp-login.php');
  await req('/wp-login.php', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      log: user,
      pwd: pass,
      'wp-submit': 'Log In',
      redirect_to: base + '/wp-admin/',
      testcookie: '1',
    }),
  });
  if (![...jar.keys()].some(k => k.startsWith('wordpress_logged_in'))) {
    throw new Error('WordPress rejected the stored username and password. Use an Application Password in the site record.');
  }

  let nonce = '';
  const ajax = await req('/wp-admin/admin-ajax.php?action=rest-nonce');
  const ajaxText = (await ajax.text()).trim();
  if (/^[A-Za-z0-9]{8,12}$/.test(ajaxText)) nonce = ajaxText;
  if (!nonce) {
    const page = await req('/wp-admin/post-new.php?post_type=page');
    const html = await page.text();
    const m = html.match(/wpApiSettings\s*=\s*\{[^}]*"nonce"\s*:\s*"([^"]+)"/) || html.match(/"nonce"\s*:\s*"([A-Za-z0-9]{8,12})"/);
    if (!m) throw new Error('Signed in, but WordPress did not return a REST nonce.');
    nonce = m[1];
  }

  const res = await req(rel, { method: 'POST', headers: { 'X-WP-Nonce': nonce }, body: build() });
  const text = await res.text();
  let data = text;
  try { data = text ? JSON.parse(text) : null; } catch (e) { /* keep text */ }
  return { status: res.status, data };
}

export function registerWorkshopRoutes(app, db, opts = {}) {
  const getStoreCredentials = typeof opts.getStoreCredentials === 'function' ? opts.getStoreCredentials : null;
  attachAgentsDb(db);
  const guard = makeAdminGuard({ adminToken: process.env.ADMIN_TOKEN, label: 'workshop' });
  const api = '/api/workshop';
  app.use(api, guard);

  // ---- Google Ads Script Bridge (zero-API-approval live sync & remote control) ----
  const bridgeApi = '/api/google-ads-bridge';
  const safeEq = (a, b) => {
    const ba = Buffer.from(String(a || ''));
    const bb = Buffer.from(String(b || ''));
    return ba.length > 0 && ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
  };
  const ensureBridgeToken = async (key) => {
    const meta = await readMeta(db);
    const adsBridge = { ...(meta.adsBridge || {}) };
    if (!adsBridge[key] || !adsBridge[key].token) {
      adsBridge[key] = {
        ...(adsBridge[key] || {}),
        token: crypto.randomBytes(24).toString('base64url'),
        createdAt: Date.now()
      };
      await writeMeta(db, { adsBridge });
    }
    return { token: adsBridge[key].token, state: adsBridge[key] };
  };
  const buildAdsBridgeScript = (origin, key, token) => [
    '// WHATANAGENT Workshop — Google Ads Script Bridge',
    '// Paste this into Google Ads -> Tools -> Bulk actions -> Scripts -> + New script',
    '// Run once to test (Authorize -> Preview/Run), then set Frequency: Hourly.',
    'var WORKSHOP_URL = ' + JSON.stringify(origin) + ';',
    'var SITE_KEY = ' + JSON.stringify(key) + ';',
    'var BRIDGE_TOKEN = ' + JSON.stringify(token) + ';',
    '',
    'function main() {',
    '  var acct = AdsApp.currentAccount();',
    '  var campaigns = [];',
    '  var spend = 0, impressions = 0, clicks = 0, conversions = 0, conversionsValue = 0;',
    '  var it = AdsApp.campaigns()',
    '    .withCondition("campaign.status != REMOVED")',
    '    .forDateRange("LAST_30_DAYS")',
    '    .get();',
    '  while (it.hasNext()) {',
    '    var c = it.next();',
    '    var st = c.getStatsFor("LAST_30_DAYS");',
    '    var cSpend = st.getCost() || 0;',
    '    var cImp = st.getImpressions() || 0;',
    '    var cClk = st.getClicks() || 0;',
    '    var cConv = st.getConversions() || 0;',
    '    var cVal = st.getConversionValue ? (st.getConversionValue() || 0) : 0;',
    '    spend += cSpend; impressions += cImp; clicks += cClk; conversions += cConv; conversionsValue += cVal;',
    '    var budgetAmt = 0;',
    '    try { budgetAmt = c.getBudget().getAmount() || 0; } catch (e) {}',
    '    campaigns.push({',
    '      id: String(c.getId()),',
    '      name: c.getName(),',
    '      status: c.isEnabled() ? "ENABLED" : (c.isPaused() ? "PAUSED" : "REMOVED"),',
    '      channel: c.getAdvertisingChannelType ? String(c.getAdvertisingChannelType()) : "SEARCH",',
    '      budgetResource: "script:" + String(c.getId()),',
    '      budget: budgetAmt,',
    '      spend: cSpend,',
    '      impressions: cImp,',
    '      clicks: cClk,',
    '      conversions: cConv,',
    '      conversionsValue: cVal',
    '    });',
    '  }',
    '  var payload = {',
    '    key: SITE_KEY,',
    '    token: BRIDGE_TOKEN,',
    '    syncedAt: Date.now(),',
    '    account: {',
    '      id: String(acct.getCustomerId()).replace(/\D/g, ""),',
    '      name: acct.getName() || SITE_KEY,',
    '      currency: acct.getCurrencyCode() || "PKR",',
    '      timeZone: acct.getTimeZone() || ""',
    '    },',
    '    summary: {',
    '      spend: spend,',
    '      impressions: impressions,',
    '      clicks: clicks,',
    '      ctr: impressions > 0 ? (clicks / impressions) * 100 : 0,',
    '      conversions: conversions,',
    '      conversionsValue: conversionsValue',
    '    },',
    '    campaigns: campaigns',
    '  };',
    '  var res = UrlFetchApp.fetch(WORKSHOP_URL + "/api/google-ads-bridge/sync", {',
    '    method: "post",',
    '    contentType: "application/json",',
    '    payload: JSON.stringify(payload),',
    '    muteHttpExceptions: true',
    '  });',
    '  var data = {};',
    '  try { data = JSON.parse(res.getContentText() || "{}"); } catch (e) {}',
    '  Logger.log("Sync status " + res.getResponseCode() + ": " + campaigns.length + " campaigns synced.");',
    '  var cmds = data.commands || [];',
    '  if (!cmds.length) return;',
    '  var results = [];',
    '  for (var i = 0; i < cmds.length; i++) {',
    '    var cmd = cmds[i];',
    '    try {',
    '      var cid = Number(String(cmd.campaignId || "").replace(/\D/g, ""));',
    '      var cit = AdsApp.campaigns().withIds([cid]).get();',
    '      if (!cit.hasNext()) throw new Error("Campaign " + cid + " not found");',
    '      var camp = cit.next();',
    '      if (cmd.action === "SET_STATUS") {',
    '        if (cmd.status === "ENABLED") camp.enable();',
    '        else if (cmd.status === "PAUSED") camp.pause();',
    '        else if (cmd.status === "REMOVED") camp.remove();',
    '        else throw new Error("Unsupported status: " + cmd.status);',
    '        results.push({ id: cmd.id, ok: true, message: "Status set to " + cmd.status });',
    '      } else if (cmd.action === "SET_BUDGET") {',
    '        camp.getBudget().setAmount(Number(cmd.dailyBudget));',
    '        results.push({ id: cmd.id, ok: true, message: "Budget set to " + cmd.dailyBudget });',
    '      } else {',
    '        results.push({ id: cmd.id, ok: false, message: "Unknown action: " + cmd.action });',
    '      }',
    '    } catch (err) {',
    '      results.push({ id: cmd.id, ok: false, message: String(err && err.message || err) });',
    '    }',
    '  }',
    '  UrlFetchApp.fetch(WORKSHOP_URL + "/api/google-ads-bridge/ack", {',
    '    method: "post",',
    '    contentType: "application/json",',
    '    payload: JSON.stringify({ key: SITE_KEY, token: BRIDGE_TOKEN, results: results }),',
    '    muteHttpExceptions: true',
    '  });',
    '  Logger.log("Executed " + results.length + " queued command(s).");',
    '}'
  ].join('\n');

  app.post(bridgeApi + '/sync', async (req, res) => {
    try {
      const b = req.body || {};
      const key = sstr(b.key, 200).toLowerCase();
      const token = sstr(b.token, 200).trim();
      if (!key || !token) return res.status(401).json({ ok: false, error: 'Missing key or token' });
      const meta = await readMeta(db);
      const adsBridge = { ...(meta.adsBridge || {}) };
      const rec = adsBridge[key];
      if (!rec || !safeEq(rec.token, token)) return res.status(403).json({ ok: false, error: 'Invalid bridge token' });
      const campaigns = (Array.isArray(b.campaigns) ? b.campaigns : []).slice(0, 100).map(c => ({
        id: sstr(c && c.id, 40),
        name: sstr(c && c.name, 160),
        status: sstr(c && c.status, 30),
        channel: sstr(c && c.channel, 40),
        budgetResource: sstr(c && c.budgetResource || ('script:' + sstr(c && c.id, 40)), 200),
        budget: Number(c && c.budget) || 0,
        spend: Number(c && c.spend) || 0,
        impressions: Number(c && c.impressions) || 0,
        clicks: Number(c && c.clicks) || 0,
        conversions: Number(c && c.conversions) || 0,
        conversionsValue: Number(c && c.conversionsValue) || 0
      }));
      const queue = Array.isArray(rec.queue) ? rec.queue : [];
      const pending = queue.filter(q => q && q.state === 'pending').slice(0, 20);
      adsBridge[key] = {
        ...rec,
        lastSyncAt: Date.now(),
        account: b.account && typeof b.account === 'object' ? {
          id: sstr(b.account.id, 40),
          name: sstr(b.account.name, 160),
          currency: sstr(b.account.currency || 'PKR', 10),
          timeZone: sstr(b.account.timeZone, 60)
        } : rec.account || null,
        summary: b.summary && typeof b.summary === 'object' ? {
          spend: Number(b.summary.spend) || 0,
          impressions: Number(b.summary.impressions) || 0,
          clicks: Number(b.summary.clicks) || 0,
          ctr: Number(b.summary.ctr) || 0,
          conversions: Number(b.summary.conversions) || 0,
          conversionsValue: Number(b.summary.conversionsValue) || 0
        } : rec.summary || null,
        campaigns
      };
      await writeMeta(db, { adsBridge });
      res.json({ ok: true, received: campaigns.length, commands: pending });
    } catch (e) { bad(res, e.message); }
  });

  app.post(bridgeApi + '/ack', async (req, res) => {
    try {
      const b = req.body || {};
      const key = sstr(b.key, 200).toLowerCase();
      const token = sstr(b.token, 200).trim();
      if (!key || !token) return res.status(401).json({ ok: false, error: 'Missing key or token' });
      const meta = await readMeta(db);
      const adsBridge = { ...(meta.adsBridge || {}) };
      const rec = adsBridge[key];
      if (!rec || !safeEq(rec.token, token)) return res.status(403).json({ ok: false, error: 'Invalid bridge token' });
      const map = new Map((Array.isArray(b.results) ? b.results : []).map(r => [String(r.id), r]));
      const queue = (Array.isArray(rec.queue) ? rec.queue : []).map(q => {
        const hit = map.get(String(q.id));
        if (!hit) return q;
        return { ...q, state: hit.ok ? 'done' : 'error', result: sstr(hit.message, 200), completedAt: Date.now() };
      }).slice(-30);
      adsBridge[key] = { ...rec, queue, lastAckAt: Date.now() };
      await writeMeta(db, { adsBridge });
      res.json({ ok: true, updated: map.size });
    } catch (e) { bad(res, e.message); }
  });

  // simple per-IP throttle so a scan loop cannot hammer a target
  const hits = new Map();
  const throttled = (ip) => {
    const now = Date.now();
    const rec = hits.get(ip) || { at: now, n: 0 };
    if (now - rec.at > 60000) { rec.at = now; rec.n = 0; }
    rec.n++;
    hits.set(ip, rec);
    if (hits.size > 3000) hits.clear();
    return rec.n > 25;
  };

  // ------------------------------------------------------- website handbook
  // The long-form "everything about this website" document that ships with the repo
  // (alqaryan-site/site-docs/<site>.md). It exists so an incoming agent — in this
  // workspace or in another IDE such as Antigravity — can read the structure, the
  // rules and the history instead of discovering them again from scratch.
  app.get(api + '/doc', async (req, res) => {
    try {
      const raw = sstr((req.query || {}).key, 200).toLowerCase() || 'alqaryangroup.com';
      const key = raw.replace(/[^a-z0-9.-]/g, '');
      if (!key) return bad(res, 'Which website handbook?');

      const here = path.dirname(fileURLToPath(import.meta.url));
      const file = path.join(here, 'alqaryan-site', 'site-docs', key + '.md');

      if (!fs.existsSync(file)) {
        return res.json({ ok: true, key, exists: false, markdown: '', files: listDocFiles(here) });
      }

      const stat = fs.statSync(file);
      res.json({
        ok: true, key, exists: true,
        updatedAt: stat.mtimeMs,
        bytes: stat.size,
        markdown: fs.readFileSync(file, 'utf8'),
        files: listDocFiles(here)
      });
    } catch (e) {
      console.error('[WORKSHOP] doc failed:', e.message);
      bad(res, e.message);
    }
  });

  function listDocFiles(here) {
    try {
      return fs.readdirSync(path.join(here, 'alqaryan-site', 'site-docs'))
        .filter(f => f.endsWith('.md'))
        .map(f => f.replace(/\.md$/, ''));
    } catch (e) {
      return [];
    }
  }

  const BACKLINK_TODOS_V1 = [
    {
      id: 'td-bl-reviews-sites',
      text: 'Make review of our website in reviews.com type websites to get the backlink of our name in searches',
      suggestion: 'Claim and complete official business profiles on trusted review platforms (Trustpilot, Sitejabber, Reviews.io, Google Business Profile, Clutch/G2 for B2B, ProvenExpert) with exact brand name, full NAP, and canonical website URL so brand-name searches show rich reviews and clean brand backlinks.'
    },
    {
      id: 'td-bl-directories',
      text: 'List business with exact NAP & website link on high-authority directories (Bing Places, Apple Business Connect, Yellow Pages, Crunchbase, Foursquare, local trade portals)',
      suggestion: 'Consistent Name, Address, Phone, and domain across top directories strengthens Google trust, local map rankings, and branded search results.'
    },
    {
      id: 'td-bl-social-profiles',
      text: 'Optimize all official social & video profiles (LinkedIn, YouTube, Facebook, Instagram, Pinterest) with exact brand name & website link',
      suggestion: 'Official social profiles frequently rank on page 1 for brand-name searches and pass strong entity & brand-authority signals to Google.'
    },
    {
      id: 'td-bl-editorial-pr',
      text: 'Publish press releases, founder interviews, and guest/partner articles linking to our brand name & key pages',
      suggestion: 'Pitch local business/trade/beauty publications, supplier blogs, and chamber of commerce newsletters for authentic editorial mentions with branded anchor text.'
    },
    {
      id: 'td-bl-partner-links',
      text: 'Request official brand-link listings on supplier, manufacturer, and partner websites',
      suggestion: 'Ask partner, manufacturer, or distributor websites to list your business under Authorized Retailers or Partners with a direct link to your domain.'
    },
    {
      id: 'td-bl-qa-communities',
      text: 'Answer real buyer questions on Quora, Reddit, and industry forums with helpful advice and natural brand/site citations',
      suggestion: 'Google surfaces Reddit and Quora threads heavily in search results. Share genuinely useful answers (never spam) so your brand name appears in high-intent searches.'
    },
    {
      id: 'td-bl-resource-guides',
      text: 'Create 1-2 link-worthy resource guides (buying guide, authenticity checklist, or spec calculator) to earn natural backlinks',
      suggestion: 'Helpful, original resources attract organic backlinks from bloggers, customers, and trade sites without risking penalties from low-quality link farms.'
    }
  ];

  async function ensureBacklinkTodosSeeded(db, meta, keys) {
    if (meta.backlinkTodosSeededV1) return meta;
    const todos = { ...(meta.todos || {}) };
    const now = Date.now();
    for (const k of keys) {
      const list = Array.isArray(todos[k]) ? todos[k].slice() : [];
      const existingIds = new Set(list.map(t => t && t.id));
      const existingTexts = new Set(list.map(t => String((t && t.text) || '').trim().toLowerCase()));
      for (let i = BACKLINK_TODOS_V1.length - 1; i >= 0; i--) {
        const tpl = BACKLINK_TODOS_V1[i];
        if (existingIds.has(tpl.id) || existingTexts.has(tpl.text.toLowerCase())) continue;
        list.unshift({
          id: tpl.id,
          text: tpl.text,
          suggestion: tpl.suggestion,
          by: 'workshop-cli',
          byName: 'Workshop Engineer',
          status: 'todo',
          createdAt: now,
          updatedAt: now
        });
      }
      todos[k] = list.slice(0, 200);
    }
    await writeMeta(db, { todos, backlinkTodosSeededV1: now });
    return { ...meta, todos, backlinkTodosSeededV1: now };
  }

  // ---------------------------------------------------------------- state
  app.get(api + '/state', async (req, res) => {    try {
      let meta = await readMeta(db);
      const seoSites = await readSeoSites(db);
      const agents = await listAgents({ fresh: false });
      const byId = new Map(agents.map(a => [a.id, a]));

      const engineerIds = Array.isArray(meta.engineerIds) ? meta.engineerIds : [];
      const sites = { ...(meta.sites || {}) };
      const keys = Object.keys(seoSites);
      meta = await ensureBacklinkTodosSeeded(db, meta, keys);
      for (const k of Object.keys(sites)) if (!seoSites[k]) delete sites[k]; // site removed in the SEO tab

      const list = keys.sort().map((key) => {
        const s = seoSites[key] || {};
        const m = sites[key] || {};
        const eng = (Array.isArray(m.engineers) ? m.engineers : []).map(id => byId.get(id)).filter(Boolean).map(staffCard);
        const siteEnv = {};
        for (const l of String(s.envVars || '').split(/\r?\n/)) {
          const t = l.trim();
          if (!t || t.startsWith('#') || !t.includes('=')) continue;
          const idx = t.indexOf('=');
          const ek = t.slice(0, idx).trim();
          if (ek) siteEnv[ek] = t.slice(idx + 1).trim();
        }
        const envKeys = Object.keys(siteEnv);
        return {
          key,
          url: sstr(s.url || ('https://' + key), 300),
          name: sstr(m.name || key, 120),
          siteType: sstr(m.siteType || s.siteType || (key === 'aitoolsgent.com' ? 'tools' : ''), 30),
          cmsPlatform: sstr(s.cmsPlatform || 'wordpress', 30),
          cmsAdminUrl: sstr(s.cmsAdminUrl, 300),
          cmsUsername: sstr(s.cmsUsername, 120),
          hasPassword: !!s.cmsPassword,
          hasFtp: !!s.ftpHost,
          ftpHost: sstr(s.ftpHost, 200),
          ftpPort: sstr(s.ftpPort, 16),
          ftpUser: sstr(s.ftpUser, 120),
          hasFtpPassword: !!s.ftpPassword,
          hostingPanelUrl: sstr(s.hostingPanelUrl, 300),
          hostingPanelUser: sstr(s.hostingPanelUser, 120),
          hasHostingPass: !!s.hostingPanelPass,
          registrarName: sstr(s.registrarName, 120),
          registrarUrl: sstr(s.registrarUrl, 300),
          registrarUser: sstr(s.registrarUser, 120),
          hasRegistrarPass: !!s.registrarPass,
          cfZoneId: sstr(s.cfZoneId, 120),
          hasCfToken: !!s.cfApiToken,
          gscPropertyUrl: sstr(s.gscPropertyUrl, 300),
          hasGscAccess: !!s.gscAccess,
          ga4MeasurementId: sstr(s.ga4MeasurementId, 60),
          ga4PropertyId: sstr(s.ga4PropertyId, 60),
          merchantCenterId: sstr(s.merchantCenterId || siteEnv.GOOGLE_MERCHANT_ID || (key === 'brandloversofficialpk.com' ? (process.env.BRANDLOVERS_MERCHANT_ID || '5926099817') : ''), 60),
          googleAdsCustomerId: sstr(s.googleAdsCustomerId || siteEnv.GOOGLE_ADS_CUSTOMER_ID || (key === 'brandloversofficialpk.com' ? (process.env.BRANDLOVERS_ADS_CUSTOMER_ID || '3055957776') : ''), 40),
          googleAdsLoginCustomerId: sstr(s.googleAdsLoginCustomerId || siteEnv.GOOGLE_ADS_LOGIN_CUSTOMER_ID || '', 40),
          hasGoogleAdsDevToken: !!(s.googleAdsDevToken || siteEnv.GOOGLE_ADS_DEV_TOKEN || process.env.GOOGLE_ADS_DEV_TOKEN),
          fbPageId: sstr(s.fbPageId, 120),
          hasMetaToken: !!s.fbPageToken,
          gbp: {
            mode: ['buffer', 'make', 'direct'].includes(s.gbpMode) ? s.gbpMode : 'buffer',
            bufferChannelId: sstr(s.gbpBufferChannelId || siteEnv.BUFFER_CHANNEL_ID, 120),
            hasBufferToken: !!(s.gbpBufferToken || siteEnv.BUFFER_API_KEY || process.env.BUFFER_API_KEY),
            bufferTokenSource: (s.gbpBufferToken || siteEnv.BUFFER_API_KEY) ? 'site' : (process.env.BUFFER_API_KEY ? 'env' : ''),
            hasMakeWebhook: !!(s.gbpMakeWebhookUrl || siteEnv.MAKE_GBP_WEBHOOK_URL || process.env.MAKE_GBP_WEBHOOK_URL),
            makeWebhookSource: (s.gbpMakeWebhookUrl || siteEnv.MAKE_GBP_WEBHOOK_URL) ? 'site' : (process.env.MAKE_GBP_WEBHOOK_URL ? 'env' : ''),
            makeLocationId: sstr(s.gbpMakeLocationId, 120),
            directAccountId: sstr(s.gbpDirectAccountId || siteEnv.GBP_ACCOUNT_ID, 120),
            directLocationId: sstr(s.gbpDirectLocationId || siteEnv.GBP_LOCATION_ID, 120),
            directClientId: sstr(s.gbpDirectClientId || siteEnv.GBP_CLIENT_ID, 200) || (process.env.GBP_CLIENT_ID ? '(server .env)' : ''),
            hasDirectSecret: !!(s.gbpDirectClientSecret || siteEnv.GBP_CLIENT_SECRET || process.env.GBP_CLIENT_SECRET),
            hasDirectRefreshToken: !!(s.gbpDirectRefreshToken || siteEnv.GBP_REFRESH_TOKEN || process.env.GBP_REFRESH_TOKEN),
            posts: Array.isArray(s.gbpPosts) ? s.gbpPosts.slice(0, 10) : []
          },
          hasEnvVars: envKeys.length > 0,
          envKeys,
          sitemapUrl: sstr(s.sitemapUrl, 300),
          notes: sstr(m.notes, 600),
          approvedBy: sstr(m.approvedBy, 120),
          approvals: {
            ...(m.approvals || {}),
            'cms.username': !!(s.cmsUsername || (m.approvals && m.approvals['cms.username'])),
            'cms.appPassword': !!(s.cmsPassword || (m.approvals && m.approvals['cms.appPassword'])),
            'cms.adminUrl': !!(s.cmsAdminUrl || (m.approvals && m.approvals['cms.adminUrl'])),
            'server.panel': !!((s.hostingPanelUrl || s.hostingPanelUser) || (m.approvals && m.approvals['server.panel'])),
            'server.ftp': !!((s.ftpHost && s.ftpUser) || (m.approvals && m.approvals['server.ftp'])),
            'dns.registrar': !!((s.registrarName || s.registrarUrl) || (m.approvals && m.approvals['dns.registrar'])),
            'cloud.cfToken': !!(s.cfApiToken || (m.approvals && m.approvals['cloud.cfToken'])),
            'growth.gsc': !!((s.gscPropertyUrl || s.gscAccess) || (m.approvals && m.approvals['growth.gsc'])),
            'growth.analytics': !!(s.ga4MeasurementId || (m.approvals && m.approvals['growth.analytics'])),
            'growth.merchant': !!(s.merchantCenterId || (m.approvals && m.approvals['growth.merchant'])),
            'growth.ads': !!(s.googleAdsCustomerId || (m.approvals && m.approvals['growth.ads'])),
            'growth.meta': !!((s.fbPageId || s.fbPageToken) || (m.approvals && m.approvals['growth.meta']))
          },
          host: m.host || {},
          scan: m.scan || null,
          health: m.health || null,
          pages: m.pages || (m.scan && m.scan.pages) || null,
          engineers: eng,
          agentName: sstr(m.agentName, 60),
          otName: sstr(m.otName, 60),
          addedAt: Number(m.addedAt) || Number(s.updatedAt) || 0,
          updatedAt: Number(m.updatedAt) || Number(s.updatedAt) || 0
        };
      });

      const manager = meta.managerId ? byId.get(meta.managerId) : null;
      const helperMap = meta.helpers || {};
      const engineers = engineerIds.map(id => byId.get(id)).filter(Boolean).map(a => {
        const mine = list.filter(s => (s.engineers || []).some(e => e.id === a.id));
        const helpers = (Array.isArray(helperMap[a.id]) ? helperMap[a.id] : []).map(h => byId.get(h)).filter(Boolean).map(staffCard);
        return {
          ...staffCard(a),
          sites: mine.map(s => ({ key: s.key, name: s.name, healthy: !!(s.health && s.health.ok) })),
          helpers
        };
      });

      const healthy = list.filter(s => s.health && s.health.ok).length;
      const unassigned = list.filter(s => !(s.engineers || []).length).length;

      res.json({
        ok: true,
        manager: manager ? staffCard(manager) : null,
        managerId: meta.managerId || '',
        engineers,
        engineerIds,
        sites: list,
        staff: agents.map(staffCard),
        process: mergeProcess(meta.process),
        processSteps: PROCESS_STEPS,
        todos: meta.todos || {},
        stats: { sites: list.length, engineers: engineers.length, healthy, unassigned, manager: manager ? 1 : 0 }
      });
    } catch (e) {
      console.error('[WORKSHOP] state failed:', e.message);
      res.status(500).json({ ok: false, error: 'Could not load the workshop: ' + e.message });
    }
  });

  // ----------------------------------------------------------------- scan
  // ---------------------------------------------------------- process
  app.post(api + '/process', async (req, res) => {
    try {
      const b = req.body || {};
      const key = sstr(b.key, 200).toLowerCase();
      const step = sstr(b.step, 60);
      const status = sstr(b.status, 20);
      if (!key) return bad(res, 'Which website?');
      if (!PROCESS_STEPS.some(s => s.id === step)) return bad(res, 'Unknown process step.');
      if (['done', 'doing', 'todo', 'blocked', 'na'].indexOf(status) === -1) return bad(res, 'Unknown status.');

      const meta = await readMeta(db);
      const process = { ...(meta.process || {}) };
      const site = { ...(process[key] || {}) };
      const steps = { ...(site.steps || {}) };
      steps[step] = {
        status,
        note: b.note !== undefined ? sstr(b.note, 400) : ((steps[step] || {}).note || ''),
        at: Date.now()
      };
      site.steps = steps;
      if (b.name) site.name = sstr(b.name, 120);
      process[key] = site;

      await writeMeta(db, { process });
      res.json({ ok: true, key, step, status, process: mergeProcess(process) });
    } catch (e) {
      console.error('[WORKSHOP] process update failed:', e.message);
      bad(res, e.message);
    }
  });

  // --------------------------------------------------------------- to-do tasks
  // Something the owner wants done that is not part of the fixed pipeline. It keeps the
  // description and the suggestion — written by an AI engineer or typed by the owner — together.
  const TODO_STATUSES = ['todo', 'doing', 'done', 'blocked'];

  app.post(api + '/todo/add', async (req, res) => {
    try {
      const b = req.body || {};
      const key = sstr(b.key, 200).toLowerCase();
      const text = sstr(b.text, 600).trim();
      if (!key) return bad(res, 'Which website?');
      if (!text) return bad(res, 'Describe the task first.');
      const meta = await readMeta(db);
      const todos = { ...(meta.todos || {}) };
      const list = Array.isArray(todos[key]) ? todos[key].slice() : [];
      const item = {
        id: 'td-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        text,
        suggestion: sstr(b.suggestion, 4000).trim(),
        by: sstr(b.by, 80),
        byName: sstr(b.byName, 60),
        status: TODO_STATUSES.includes(b.status) ? b.status : 'todo',
        createdAt: Date.now(),
        updatedAt: Date.now()
      };
      list.unshift(item);
      todos[key] = list.slice(0, 200);
      await writeMeta(db, { todos });
      res.json({ ok: true, item, todos: todos[key] });
    } catch (e) { bad(res, e.message); }
  });

  app.post(api + '/todo/status', async (req, res) => {
    try {
      const b = req.body || {};
      const key = sstr(b.key, 200).toLowerCase();
      const id = sstr(b.id, 60);
      const status = sstr(b.status, 20);
      if (!key || !id) return bad(res, 'Which task?');
      if (!TODO_STATUSES.includes(status)) return bad(res, 'Unknown status.');
      const meta = await readMeta(db);
      const todos = { ...(meta.todos || {}) };
      const list = Array.isArray(todos[key]) ? todos[key].slice() : [];
      const i = list.findIndex(t => t.id === id);
      if (i < 0) return bad(res, 'That task no longer exists.');
      list[i] = { ...list[i], status, updatedAt: Date.now() };
      todos[key] = list;
      await writeMeta(db, { todos });
      res.json({ ok: true, todos: list });
    } catch (e) { bad(res, e.message); }
  });

  app.post(api + '/todo/remove', async (req, res) => {
    try {
      const b = req.body || {};
      const key = sstr(b.key, 200).toLowerCase();
      const id = sstr(b.id, 60);
      if (!key || !id) return bad(res, 'Which task?');
      const meta = await readMeta(db);
      const todos = { ...(meta.todos || {}) };
      const list = Array.isArray(todos[key]) ? todos[key].filter(t => t.id !== id) : [];
      todos[key] = list;
      await writeMeta(db, { todos });
      res.json({ ok: true, todos: list });
    } catch (e) { bad(res, e.message); }
  });

  // ---------------------------------------------------------- google index
  // Two independent sources: what the live site says about itself (no permission needed),
  // and what Google actually reports (needs the service account on the property).
  const STOPWORDS = new Set(('a,an,and,are,as,at,be,by,for,from,has,have,in,is,it,its,of,on,or,that,the,to,was,were,will,with,you,your,we,our,this,these,those,not,but,all,any,can,how,what,when,who,why,more,most,other,into,over,under,about,above,after,before,between,during,than,then,them,they,their,there,here,also,just,only,very,our,pakistan,karachi').split(','));

  function wordsOf(text) {
    return String(text || '').toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').split(/\s+/)
      .filter(w => w.length > 2 && !STOPWORDS.has(w));
  }

  async function svcToken(sa, scope) {
    const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    const unsigned = b64({ alg: 'RS256', typ: 'JWT' }) + '.' +
      b64({ iss: sa.client_email, scope, aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 });
    const sig = crypto.createSign('RSA-SHA256').update(unsigned).sign(sa.private_key, 'base64url');
    const r = await axios.post('https://oauth2.googleapis.com/token',
      new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: unsigned + '.' + sig }).toString(),
      { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 20000 });
    return r.data.access_token;
  }

  const gscError = (e) => String((e && e.response && e.response.data && e.response.data.error && e.response.data.error.message) || (e && e.message) || 'unknown error').slice(0, 300);

  function parseSiteEnvMap(raw) {
    const out = {};
    for (const l of String(raw || '').split(/\r?\n/)) {
      const t = l.trim();
      if (!t || t.startsWith('#') || !t.includes('=')) continue;
      const idx = t.indexOf('=');
      const k = t.slice(0, idx).trim();
      if (k) out[k] = t.slice(idx + 1).trim();
    }
    return out;
  }

  function resolveGoogleSa(site, seoSites) {
    const tryParse = (raw) => {
      if (!raw) return null;
      try {
        const obj = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (obj && obj.client_email && obj.private_key) return obj;
      } catch (e) {}
      return null;
    };
    const direct = tryParse(site && site.gscAccess);
    if (direct) return direct;
    const siteEnv = parseSiteEnvMap(site && site.envVars);
    const fromEnv = tryParse(siteEnv.GOOGLE_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_INDEXING_SA_JSON);
    if (fromEnv) return fromEnv;
    if (seoSites && typeof seoSites === 'object') {
      let fallback = null;
      for (const other of Object.values(seoSites)) {
        const parsed = tryParse(other && other.gscAccess);
        if (!parsed) continue;
        if (/whatanagent-indexing/i.test(parsed.client_email)) return parsed;
        if (!fallback) fallback = parsed;
      }
      if (fallback) return fallback;
    }
    return null;
  }

  function resolveMerchantId(key, site) {
    const siteEnv = parseSiteEnvMap(site && site.envVars);
    const raw = (site && site.merchantCenterId)
      || siteEnv.GOOGLE_MERCHANT_ID
      || (key === 'brandloversofficialpk.com' ? (process.env.BRANDLOVERS_MERCHANT_ID || '5926099817') : '')
      || process.env.GOOGLE_MERCHANT_ID
      || '';
    return sstr(raw, 60).replace(/\D/g, '');
  }

  async function googleIndex(key, site, seoSites) {
    const out = {
      ok: true, property: site.gscPropertyUrl || ('sc-domain:' + key), connected: false,
      sitemaps: [], totals: null, queries: [], pages: [], inspected: [], notes: [], range: null,
      error: '', serviceAccount: ''
    };
    const sa = resolveGoogleSa(site, seoSites);
    if (!sa || !sa.client_email) {
      out.error = 'No Google service account is stored for this website, so Google data cannot be read yet.';
      return out;
    }
    out.serviceAccount = sa.client_email;

    let token;
    try { token = await svcToken(sa, 'https://www.googleapis.com/auth/webmasters'); }
    catch (e) { out.error = 'Could not sign in to Google: ' + gscError(e); return out; }

    const H = { Authorization: 'Bearer ' + token };
    const prop = encodeURIComponent(out.property);

    try {
      const r = await axios.get(`https://searchconsole.googleapis.com/webmasters/v3/sites/${prop}/sitemaps`, { headers: H, timeout: 15000 });
      out.connected = true;
      out.sitemaps = (r.data.sitemap || []).slice(0, 20).map(s => ({
        path: s.path, type: s.type, lastSubmitted: s.lastSubmitted || '', lastDownloaded: s.lastDownloaded || '',
        errors: Number(s.errors || 0), warnings: Number(s.warnings || 0), isPending: !!s.isPending,
        urls: Number(((s.contents || [])[0] || {}).submitted || 0)
      }));
    } catch (e) {
      out.error = gscError(e);
      if (/sufficient permission/i.test(out.error)) {
        out.error += ' — add ' + sa.client_email + ' as a user of this Search Console property (Settings > Users and permissions) and it will fill in by itself.';
      }
      return out;
    }

    const iso = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
    const cur = { start: iso(-30), end: iso(-2) };
    const prev = { start: iso(-58), end: iso(-30) };
    out.range = cur;
    out.prevRange = prev;

    const analytics = (dims, rowLimit, range) => axios.post(
      `https://searchconsole.googleapis.com/webmasters/v3/sites/${prop}/searchAnalytics/query`,
      { startDate: range.start, endDate: range.end, dimensions: dims, rowLimit },
      { headers: { ...H, 'Content-Type': 'application/json' }, timeout: 25000 });
    const rowOf = (x, keyName) => ({
      key: keyName ? x.keys[keyName] : '',
      clicks: Number(x.clicks || 0), impressions: Number(x.impressions || 0),
      ctr: Number(x.ctr || 0), position: Number(x.position || 0)
    });

    try {
      const r = await analytics(['query'], 100, cur);
      out.queries = (r.data.rows || []).map(x => Object.assign({ query: x.keys[0] }, rowOf(x)));
    } catch (e) { out.notes.push('Queries: ' + gscError(e)); }
    try {
      const r = await analytics(['page'], 25, cur);
      out.pages = (r.data.rows || []).map(x => Object.assign({ page: x.keys[0] }, rowOf(x)));
    } catch (e) { out.notes.push('Pages: ' + gscError(e)); }
    try {
      const r = await analytics(null, 1, cur);
      const row = (r.data.rows || [])[0];
      out.totals = row ? { clicks: row.clicks, impressions: row.impressions, ctr: row.ctr, position: row.position } : { clicks: 0, impressions: 0, ctr: 0, position: 0 };
    } catch (e) { out.notes.push('Totals: ' + gscError(e)); }

    // ---- ranking maths: two windows, plus which page ranks for which query ----
    let prevQueries = [];
    let prevTotals = null;
    let pairs = [];
    try {
      const r = await analytics(['query'], 100, prev);
      prevQueries = (r.data.rows || []).map(x => Object.assign({ query: x.keys[0] }, rowOf(x)));
    } catch (e) { out.notes.push('Previous window: ' + gscError(e)); }
    try {
      const r = await analytics(null, 1, prev);
      const row = (r.data.rows || [])[0];
      prevTotals = row ? { clicks: row.clicks, impressions: row.impressions, ctr: row.ctr, position: row.position } : null;
    } catch (e) { /* optional */ }
    try {
      const r = await analytics(['query', 'page'], 100, cur);
      pairs = (r.data.rows || []).map(x => Object.assign({ query: x.keys[0], page: x.keys[1] }, rowOf(x)));
    } catch (e) { out.notes.push('Query/page pairs: ' + gscError(e)); }

    // Typical click-through rate by ranking position. Used only to judge whether a ranking
    // is being wasted, never to claim a position Google did not report.
    const CTR_BY_POS = { 1: 0.28, 2: 0.15, 3: 0.11, 4: 0.08, 5: 0.06, 6: 0.045, 7: 0.035, 8: 0.03, 9: 0.025, 10: 0.022 };
    const expectedCtr = (pos) => (pos <= 10 ? (CTR_BY_POS[Math.max(1, Math.round(pos))] || 0.022) : 0.015);

    const prevByQuery = new Map(prevQueries.map(q => [q.query, q]));
    out.queries = out.queries.map(q => {
      const p = prevByQuery.get(q.query);
      return Object.assign(q, {
        expectedCtr: expectedCtr(q.position),
        positionChange: p ? Number((p.position - q.position).toFixed(1)) : null,
        impressionsChange: p ? q.impressions - p.impressions : null,
        isNew: !p
      });
    });

    const top3Potential = (r) => Math.max(0, Math.round(r.impressions * CTR_BY_POS[3] - r.clicks));
    out.rankMath = {
      striking: pairs
        .filter(p => p.position > 3.5 && p.position <= 20 && p.impressions >= 3)
        .sort((a, b) => b.impressions - a.impressions)
        .slice(0, 12)
        .map(p => Object.assign(p, { gap: Number((p.position - 3).toFixed(1)), potential: top3Potential(p) })),
      wastingRanking: out.queries
        .filter(q => q.impressions >= 10 && q.position <= 10 && q.ctr < q.expectedCtr * 0.6)
        .sort((a, b) => b.impressions - a.impressions)
        .slice(0, 12)
        .map(q => Object.assign(q, { lostClicks: Math.max(0, Math.round(q.impressions * (q.expectedCtr - q.ctr))) })),
      zeroClick: out.queries
        .filter(q => q.clicks === 0 && q.impressions >= 5)
        .sort((a, b) => b.impressions - a.impressions)
        .slice(0, 12),
      movers: out.queries
        .filter(q => !q.isNew && (Math.abs(q.positionChange || 0) >= 2 || Math.abs(q.impressionsChange || 0) >= 10))
        .sort((a, b) => Math.abs(b.impressionsChange || 0) - Math.abs(a.impressionsChange || 0))
        .slice(0, 12),
      newQueries: out.queries.filter(q => q.isNew).sort((a, b) => b.impressions - a.impressions).slice(0, 10),
      best: out.queries.filter(q => q.position <= 3.5).sort((a, b) => a.position - b.position).slice(0, 10),
      prevTotals,
      deltas: (out.totals && prevTotals) ? {
        clicks: out.totals.clicks - prevTotals.clicks,
        impressions: out.totals.impressions - prevTotals.impressions,
        position: Number((prevTotals.position - out.totals.position).toFixed(1))
      } : null,
      counts: {
        queries: out.queries.length,
        top3: out.queries.filter(q => q.position <= 3.5).length,
        page1: out.queries.filter(q => q.position <= 10.5).length,
        page2: out.queries.filter(q => q.position > 10.5 && q.position <= 20.5).length,
        beyond: out.queries.filter(q => q.position > 20.5).length
      }
    };

    try {
      const r = await axios.post('https://searchconsole.googleapis.com/v1/urlInspection/index:inspect',
        { inspectionUrl: site.url || ('https://' + key), siteUrl: out.property, languageCode: 'en' },
        { headers: { ...H, 'Content-Type': 'application/json' }, timeout: 20000 });
      const s = (r.data.inspectionResult || {}).indexStatusResult || {};
      out.inspected.push({
        url: site.url || ('https://' + key), verdict: s.verdict || '', coverage: s.coverageState || '',
        indexingState: s.indexingState || '', robots: s.robotsTxtState || '', lastCrawl: s.lastCrawlTime || ''
      });
    } catch (e) { out.notes.push('URL inspection: ' + gscError(e)); }

    return out;
  }

  const decodeEnt = (s) => String(s || '')
    .replace(/&#(\d+);/g, (m, d) => String.fromCharCode(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

  // ---------------------------------------------------------------- page score
  // A transparent, fixed checklist that adds up to exactly 100. It is OUR score, not a Google
  // metric: every point comes from something measurable in the HTML, and every lost point names
  // the check that lost it. Nothing here is weighted by opinion or learned guesswork.
  const SCORE_CHECKS = [
    { id: 'http-ok', points: 10, level: 'high', label: 'Page answers HTTP 200', fix: 'Fix the server or the redirect chain so the page loads directly.' },
    { id: 'indexable', points: 10, level: 'high', label: 'Indexable (no noindex)', fix: 'Remove noindex from the robots meta / WordPress Reading settings.' },
    { id: 'title', points: 6, level: 'high', label: 'Title tag present', fix: 'Add a title tag — it is the single biggest on-page signal.' },
    { id: 'title-len', points: 5, level: 'low', label: 'Title between 30 and 62 characters', fix: 'Shorten or lengthen the title so Google shows it whole.' },
    { id: 'desc', points: 6, level: 'medium', label: 'Meta description present', fix: 'Write a meta description; Google uses it as the snippet.' },
    { id: 'desc-len', points: 4, level: 'low', label: 'Meta description between 110 and 165 characters', fix: 'Trim or expand the description so it is not cut off.' },
    { id: 'h1', points: 7, level: 'high', label: 'H1 present', fix: 'Add one H1 that states what the page is about.' },
    { id: 'h1-one', points: 3, level: 'low', label: 'Exactly one H1', fix: 'Use a single H1 and make the rest H2/H3.' },
    { id: 'canonical', points: 6, level: 'medium', label: 'Canonical points at this page', fix: 'Add a self-referencing canonical link.' },
    { id: 'words-300', points: 8, level: 'medium', label: 'At least 300 words', fix: 'Add real, useful copy — thin pages rarely rank.' },
    { id: 'words-800', points: 4, level: 'low', label: 'At least 800 words', fix: 'Expand with detail: specifications, grades, process, FAQs.' },
    { id: 'img-alt', points: 4, level: 'low', label: 'Every image has alt text', fix: 'Describe each image in the alt attribute.' },
    { id: 'internal', points: 6, level: 'medium', label: 'At least 3 internal links', fix: 'Link to related pages so crawlers understand the structure.' },
    { id: 'jsonld', points: 8, level: 'medium', label: 'Structured data (JSON-LD) present', fix: 'Add Product / Organization / FAQ schema.' },
    { id: 'viewport', points: 6, level: 'high', label: 'Mobile viewport declared', fix: 'Add the viewport meta tag; the page is not mobile-friendly without it.' },
    { id: 'lang', points: 3, level: 'low', label: 'HTML lang attribute set', fix: 'Add lang="en" (or the correct language) to the html tag.' },
    { id: 'url-clean', points: 2, level: 'low', label: 'Clean URL (short, no query string)', fix: 'Use a short, readable slug without tracking parameters.' },
    { id: 'og', points: 2, level: 'low', label: 'Open Graph title and description', fix: 'Add og:title and og:description for link previews.' }
  ];

  function scorePage(p) {
    const urlPath = (() => { try { return new URL(p.url).pathname + new URL(p.url).search; } catch (e) { return p.url; } })();
    const pass = {
      'http-ok': p.ok && p.status === 200,
      'indexable': !p.noindex,
      'title': !!p.title,
      'title-len': !!p.title && p.title.length >= 30 && p.title.length <= 62,
      'desc': !!p.desc,
      'desc-len': !!p.desc && p.desc.length >= 110 && p.desc.length <= 165,
      'h1': !!p.h1,
      'h1-one': p.h1Count === 1,
      'canonical': !!p.canonical && (p.canonical === p.url || p.canonical.replace(/\/$/, '') === p.url.replace(/\/$/, '')),
      'words-300': p.words >= 300,
      'words-800': p.words >= 800,
      'img-alt': p.images === 0 || p.noAlt === 0,
      'internal': p.internal >= 3,
      'jsonld': p.jsonLd > 0,
      'viewport': !!p.viewport,
      'lang': !!p.lang,
      'url-clean': urlPath.length <= 75 && urlPath.indexOf('?') === -1,
      'og': !!p.og
    };
    const checks = SCORE_CHECKS.map(c => ({
      id: c.id, label: c.label, points: c.points, level: c.level,
      ok: !!pass[c.id], lost: pass[c.id] ? 0 : c.points,
      detail: checkDetail(c.id, p),
      fix: pass[c.id] ? '' : c.fix
    }));
    const score = checks.reduce((s, c) => s + (c.ok ? c.points : 0), 0);
    return {
      score,
      grade: score >= 90 ? 'A' : score >= 75 ? 'B' : score >= 60 ? 'C' : score >= 40 ? 'D' : 'F',
      failed: checks.filter(c => !c.ok),
      lostPoints: 100 - score
    };
  }

  function checkDetail(id, p) {
    switch (id) {
      case 'http-ok': return 'HTTP ' + (p.status || 'no response') + (p.err ? ' — ' + p.err : '');
      case 'title': return p.title ? p.title.length + ' characters' : 'no title tag';
      case 'title-len': return p.title ? p.title.length + ' characters' : 'no title';
      case 'desc': return p.desc ? p.desc.length + ' characters' : 'no description';
      case 'desc-len': return p.desc ? p.desc.length + ' characters' : 'no description';
      case 'h1': return p.h1 ? p.h1.slice(0, 70) : 'no H1';
      case 'h1-one': return p.h1Count + ' H1 tag(s)';
      case 'canonical': return p.canonical ? p.canonical : 'no canonical';
      case 'words-300': case 'words-800': return p.words + ' words';
      case 'img-alt': return p.noAlt + ' of ' + p.images + ' image(s) missing alt';
      case 'internal': return p.internal + ' internal, ' + p.external + ' external links';
      case 'jsonld': return p.jsonLd + ' JSON-LD block(s)';
      case 'viewport': return p.viewport ? 'declared' : 'missing';
      case 'lang': return p.lang || 'not set';
      case 'url-clean': return p.url.replace(/^https?:\/\/[^/]+/, '') || '/';
      case 'og': return p.og ? 'present' : 'missing';
      default: return '';
    }
  }

  async function crawlSite(site, key) {
    const url = normalizeUrl(site.url || key);
    const origin = new URL(url).origin;
    const smUrl = trimSlash(site.sitemapUrl || (origin + '/sitemap_index.xml'));
    const found = new Set();
    const seen = new Set();

    const harvest = async (u, depth) => {
      if (!u || seen.has(u) || depth > 2) return;
      seen.add(u);
      const r = await probeText(u);
      if (!r.ok) return;
      const body = String(r.body || '');
      const locs = [...body.matchAll(/<loc>([^<]+)<\/loc>/gi)].map(m => m[1].trim());
      if (/<sitemapindex[\s>]/i.test(body)) { for (const l of locs.slice(0, 10)) await harvest(l, depth + 1); }
      else for (const l of locs) found.add(l);
    };
    await harvest(smUrl, 0);

    const MAXP = 25;
    const targets = [...found].slice(0, MAXP);
    const pages = [];
    let cursor = 0;
    const worker = async () => {
      while (cursor < targets.length) {
        const u = targets[cursor++];
        const r = await probeText(u, 15000);
        const h = String(r.body || '');
        const title = decodeEnt(((h.match(/<title[^>]*>([\s\S]{0,200}?)<\/title>/i) || [])[1] || '').replace(/\s+/g, ' ').trim());
        const desc = decodeEnt(((h.match(/<meta[^>]+name=["']description["'][^>]*content=["']([^"']*)["']/i) || [])[1] || '').trim());
        const h1 = decodeEnt(((h.match(/<h1[^>]*>([\s\S]{0,160}?)<\/h1>/i) || [])[1] || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim());
        const robotsMeta = ((h.match(/<meta[^>]+name=["']robots["'][^>]*content=["']([^"']*)["']/i) || [])[1] || '').toLowerCase();
        const canonical = ((h.match(/<link[^>]+rel=["']canonical["'][^>]*href=["']([^"']+)["']/i) || [])[1] || '');
        const imgs = [...h.matchAll(/<img\b[^>]*>/gi)].map(m => m[0]);
        const noAlt = imgs.filter(t => !/\salt\s*=\s*["'][^"']*\S/i.test(t)).length;
        const text = h.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ');
        const h1Count = (h.match(/<h1\b/gi) || []).length;
        const jsonLd = (h.match(/<script[^>]+application\/ld\+json/gi) || []).length;
        const og = /property=["']og:title["']/i.test(h) && /property=["']og:description["']/i.test(h);
        const viewport = /name=["']viewport["']/i.test(h);
        const langM = h.match(/<html[^>]*\blang=["']([^"']+)["']/i);
        const hrefs = [...h.matchAll(/href=["']([^"'#]+)["']/gi)].map(m => m[1].trim());
        const internal = hrefs.filter(x => x.startsWith('/') || x.startsWith(origin)).length;
        const external = hrefs.filter(x => /^https?:\/\//i.test(x) && !x.startsWith(origin)).length;
        const page = {
          url: u, status: r.status, ok: r.ok, err: r.error || '', title, desc, h1, noindex: /noindex/.test(robotsMeta),
          canonical, images: imgs.length, noAlt, words: text.split(/\s+/).filter(Boolean).length,
          h1Count, jsonLd, og, viewport, lang: langM ? langM[1] : '', internal, external
        };
        page.score = scorePage(page);
        pages.push(page);
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    pages.sort((a, b) => a.url.localeCompare(b.url));

    const problems = [];
    const titles = new Map();
    for (const p of pages) {
      if (!p.ok) problems.push({ level: 'high', url: p.url, text: 'Answers HTTP ' + p.status + (p.err ? ' — ' + p.err : '') });
      if (p.noindex) problems.push({ level: 'high', url: p.url, text: 'Sends noindex — Google will drop this page' });
      if (!p.title) problems.push({ level: 'high', url: p.url, text: 'No title tag' });
      else {
        titles.set(p.title, (titles.get(p.title) || 0) + 1);
        if (p.title.length > 62) problems.push({ level: 'low', url: p.url, text: 'Title is ' + p.title.length + ' characters (Google truncates near 60)' });
      }
      if (!p.desc) problems.push({ level: 'medium', url: p.url, text: 'No meta description' });
      if (!p.h1) problems.push({ level: 'low', url: p.url, text: 'No H1 on the page' });
      if (!p.canonical) problems.push({ level: 'medium', url: p.url, text: 'No canonical tag' });
      if (p.words < 300) problems.push({ level: 'medium', url: p.url, text: 'Only ' + p.words + ' words — thin content' });
      if (p.images && p.noAlt) problems.push({ level: 'low', url: p.url, text: p.noAlt + ' of ' + p.images + ' image(s) without alt text' });
    }
    titles.forEach((n, t) => { if (n > 1) problems.push({ level: 'medium', url: '', text: 'Duplicate title on ' + n + ' pages: ' + t.slice(0, 70) }); });

    const termCount = new Map();
    for (const p of pages) for (const w of wordsOf(p.title + ' ' + p.h1 + ' ' + p.desc)) termCount.set(w, (termCount.get(w) || 0) + 1);
    const terms = [...termCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30).map(([term, n]) => ({ term, pages: n }));

    const scored = pages.filter(p => p.ok).map(p => p.score.score);
    const avgScore = scored.length ? Math.round(scored.reduce((a, b) => a + b, 0) / scored.length) : 0;

    return {
      ok: true, url, origin, sitemap: { url: smUrl, urls: found.size },
      scannedAt: Date.now(), limit: MAXP, scanned: pages.length,
      totals: {
        urls: found.size,
        ok: pages.filter(p => p.ok).length,
        noindex: pages.filter(p => p.noindex).length,
        missingDesc: pages.filter(p => !p.desc).length,
        missingH1: pages.filter(p => !p.h1).length,
        thin: pages.filter(p => p.words < 300).length,
        images: pages.reduce((s, p) => s + p.images, 0),
        imagesNoAlt: pages.reduce((s, p) => s + p.noAlt, 0),
        words: pages.reduce((s, p) => s + p.words, 0),
        avgScore,
        perfect: scored.filter(s => s === 100).length,
        weakest: scored.length ? Math.min(...scored) : 0
      },
      checks: SCORE_CHECKS.map(c => ({ id: c.id, label: c.label, points: c.points, level: c.level })),
      pages, problems: problems.slice(0, 120), terms
    };
  }

  app.post(api + '/google/crawl', async (req, res) => {
    try {
      const key = sstr((req.body || {}).key, 200).toLowerCase();
      const seoSites = await readSeoSites(db);
      if (!seoSites[key]) return bad(res, 'That website is not in the register yet.');
      res.json(await crawlSite(seoSites[key], key));
    } catch (e) { bad(res, e.message); }
  });

  // Google Lighthouse CI / PageSpeed Insights API (Official Google 100/100 scoring)
  async function runLighthouse(targetUrl, strategy = 'mobile', apiKey = '') {
    try {
      const keyParam = apiKey || process.env.GOOGLE_PAGESPEED_API_KEY ? `&key=${apiKey || process.env.GOOGLE_PAGESPEED_API_KEY}` : '';
      const u = 'https://www.googleapis.com/pagespeedonline/v5/runPagespeed?url=' +
        encodeURIComponent(targetUrl) +
        '&category=performance&category=seo&category=accessibility&category=best-practices&strategy=' + strategy + keyParam;
      const r = await fetch(u, { headers: { 'Accept': 'application/json' }, signal: AbortSignal.timeout(35000) });
      const data = await r.json();
      if (!r.ok || data.error) {
        return {
          ok: false,
          rateLimited: data.error?.code === 429,
          error: data.error?.message || ('Google PageSpeed API HTTP ' + r.status),
          hint: 'To run unlimited Google Lighthouse scans, provide a free Google PageSpeed API Key in settings.'
        };
      }
      const lr = data.lighthouseResult || {};
      const cats = lr.categories || {};
      const audits = lr.audits || {};

      return {
        ok: true,
        url: targetUrl,
        strategy,
        fetchTime: lr.fetchTime,
        scores: {
          performance: cats.performance ? Math.round(cats.performance.score * 100) : null,
          seo: cats.seo ? Math.round(cats.seo.score * 100) : null,
          accessibility: cats.accessibility ? Math.round(cats.accessibility.score * 100) : null,
          bestPractices: cats['best-practices'] ? Math.round(cats['best-practices'].score * 100) : null
        },
        metrics: {
          fcp: audits['first-contentful-paint'] ? audits['first-contentful-paint'].displayValue : null,
          lcp: audits['largest-contentful-paint'] ? audits['largest-contentful-paint'].displayValue : null,
          cls: audits['cumulative-layout-shift'] ? audits['cumulative-layout-shift'].displayValue : null,
          tbt: audits['total-blocking-time'] ? audits['total-blocking-time'].displayValue : null,
          speedIndex: audits['speed-index'] ? audits['speed-index'].displayValue : null
        }
      };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  }

  app.post(api + '/google/lighthouse', async (req, res) => {
    try {
      const key = sstr((req.body || {}).key, 200).toLowerCase();
      const seoSites = await readSeoSites(db);
      const site = seoSites[key];
      const targetUrl = (req.body || {}).url || (site ? site.url : key);
      if (!targetUrl) return bad(res, 'Target URL required.');
      const strategy = (req.body || {}).strategy === 'desktop' ? 'desktop' : 'mobile';
      const out = await runLighthouse(targetUrl, strategy);
      res.json(out);
    } catch (e) { bad(res, e.message); }
  });

  // A target keyword can only be answered from what Google actually reported: if the site has
  // never been shown for it, that is "not ranking yet", not position 0 or a guess.
  function matchTargets(keywords, queries) {
    return (Array.isArray(keywords) ? keywords : []).map(kw => {
      const t = String(kw).toLowerCase().trim();
      if (!t) return null;
      const hits = (queries || []).filter(q => {
        const qq = String(q.query || '').toLowerCase();
        return qq === t || qq.includes(t) || t.includes(qq);
      });
      if (!hits.length) return { keyword: kw, found: false, position: 0, impressions: 0, clicks: 0, queries: 0, matchedOn: '' };
      const best = hits.reduce((a, b) => (b.position < a.position ? b : a));
      return {
        keyword: kw, found: true,
        position: Number(best.position.toFixed(1)),
        impressions: hits.reduce((s, h) => s + h.impressions, 0),
        clicks: hits.reduce((s, h) => s + h.clicks, 0),
        queries: hits.length,
        matchedOn: best.query
      };
    }).filter(Boolean);
  }

  /**
   * Read Google Merchant Center status, product approvals, and diagnostics
   * for a Workshop website via Content API for Shopping v2.1.
   */
  async function googleMerchant(key, site, seoSites) {
    const merchantId = resolveMerchantId(key, site);
    const out = {
      ok: true,
      merchantId,
      connected: false,
      needsMerchantId: !merchantId,
      serviceAccount: '',
      account: null,
      websiteClaimed: null,
      accountIssues: [],
      summary: { total: 0, approved: 0, disapproved: 0, pending: 0, expiring: 0 },
      destinations: [],
      topIssues: [],
      issueProducts: [],
      error: ''
    };

    const sa = resolveGoogleSa(site, seoSites);
    if (!sa || !sa.client_email) {
      out.error = 'No Google service account is stored for this website yet. Save the service account JSON in Credentials first.';
      return out;
    }
    out.serviceAccount = sa.client_email;

    if (!merchantId) {
      out.error = 'No Merchant Center ID saved for this website yet. Enter your numeric Merchant Center ID (e.g. 5432109876) and save.';
      return out;
    }

    let token;
    try { token = await svcToken(sa, 'https://www.googleapis.com/auth/content'); }
    catch (e) { out.error = 'Could not sign in to Google Merchant API: ' + gscError(e); return out; }

    const H = { Authorization: 'Bearer ' + token };
    const idEnc = encodeURIComponent(merchantId);
    const acctBase = `https://merchantapi.googleapis.com/accounts/v1/accounts/${idEnc}`;
    const prodBase = `https://merchantapi.googleapis.com/products/v1/accounts/${idEnc}`;

    try {
      let [acctRes, homeRes, issuesRes] = await Promise.allSettled([
        axios.get(acctBase, { headers: H, timeout: 15000 }),
        axios.get(`${acctBase}/homepage`, { headers: H, timeout: 15000 }),
        axios.get(`${acctBase}/issues`, { headers: H, timeout: 15000 })
      ]);

      // New Merchant API requires one-time GCP project registration per Merchant Center account.
      if (acctRes.status === 'rejected' && /not registered with the merchant account/i.test(gscError(acctRes.reason))) {
        try {
          await axios.post(`${acctBase}/developerRegistration:registerGcp`, { developerEmail: sa.client_email }, { headers: { ...H, 'Content-Type': 'application/json' }, timeout: 15000 });
          [acctRes, homeRes, issuesRes] = await Promise.allSettled([
            axios.get(acctBase, { headers: H, timeout: 15000 }),
            axios.get(`${acctBase}/homepage`, { headers: H, timeout: 15000 }),
            axios.get(`${acctBase}/issues`, { headers: H, timeout: 15000 })
          ]);
        } catch (regErr) {
          out.error = 'Could not register GCP project with Merchant Center: ' + gscError(regErr);
          return out;
        }
      }

      if (acctRes.status === 'rejected') {
        const msg = gscError(acctRes.reason);
        out.error = msg;
        if (/permission|access|unauthorized|forbidden|not been used|disabled/i.test(msg)) {
          out.error += ` — In Google Cloud Console enable "Merchant API" (merchantapi.googleapis.com), and in Merchant Center (Settings → People and access) add ${sa.client_email} as Admin.`;
        }
        return out;
      }

      out.connected = true;
      const a = acctRes.value.data || {};
      out.account = {
        id: merchantId,
        name: sstr(a.accountName || a.name, 160),
        websiteUrl: homeRes.status === 'fulfilled' ? sstr((homeRes.value.data || {}).uri, 300) : ''
      };
      if (homeRes.status === 'fulfilled' && homeRes.value.data) {
        out.websiteClaimed = !!homeRes.value.data.claimed;
      }
      if (issuesRes.status === 'fulfilled' && issuesRes.value.data) {
        const iss = issuesRes.value.data.accountIssues || [];
        out.accountIssues = iss.slice(0, 20).map(i => ({
          id: sstr(i.name, 80),
          title: sstr(i.title, 200),
          severity: sstr(i.severity, 30).toLowerCase(),
          country: '',
          detail: sstr(i.detail, 300),
          documentation: sstr(i.documentationUri, 300)
        }));
      }
    } catch (e) {
      out.error = gscError(e);
      return out;
    }

    // Fetch processed products + productStatus via Merchant API products/v1 (up to 750 items).
    try {
      let rows = [];
      let pageToken = '';
      for (let page = 0; page < 3; page++) {
        const url = `${prodBase}/products?pageSize=250` + (pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '');
        const pRes = await axios.get(url, { headers: H, timeout: 25000 });
        const batch = (pRes.data && pRes.data.products) || [];
        rows = rows.concat(batch);
        pageToken = (pRes.data && pRes.data.nextPageToken) || '';
        if (!pageToken || !batch.length) break;
      }

      const issueCounts = new Map();
      const destStats = new Map();
      const issueProducts = [];
      let approved = 0, disapproved = 0, pending = 0;

      for (const r of rows) {
        const ps = r.productStatus || {};
        const attrs = r.attributes || {};
        const dests = Array.isArray(ps.destinationStatuses) ? ps.destinationStatuses : [];
        const issues = Array.isArray(ps.itemLevelIssues) ? ps.itemLevelIssues : [];

        const hasDis = dests.some(d => (d.disapprovedCountries || []).length > 0) ||
          issues.some(i => String(i.severity || '').toUpperCase() === 'DISAPPROVED' || String(i.resolution || '').toUpperCase().includes('MERCHANT'));
        const hasApp = dests.some(d => (d.approvedCountries || []).length > 0);
        const hasPen = dests.some(d => (d.pendingCountries || []).length > 0);

        if (hasDis && !hasApp) disapproved++;
        else if (!hasApp && hasPen) pending++;
        else if (hasApp) approved++;
        else if (hasDis) disapproved++;
        else pending++;

        for (const d of dests) {
          const ctx = sstr(d.reportingContext || 'SHOPPING', 60);
          const cur = destStats.get(ctx) || { destination: ctx, country: '', statistics: { active: 0, pending: 0, disapproved: 0, expiring: 0 } };
          if ((d.approvedCountries || []).length) cur.statistics.active++;
          if ((d.pendingCountries || []).length) cur.statistics.pending++;
          if ((d.disapprovedCountries || []).length) cur.statistics.disapproved++;
          destStats.set(ctx, cur);
        }

        for (const iss of issues) {
          const code = sstr(iss.code || iss.description, 100);
          const desc = sstr(iss.description || iss.detail || code, 220);
          const serv = sstr(iss.severity || 'info', 30).toLowerCase();
          const prev = issueCounts.get(code) || { code, description: desc, servability: serv, count: 0 };
          prev.count++;
          issueCounts.set(code, prev);
        }

        if ((hasDis || issues.length) && issueProducts.length < 40) {
          issueProducts.push({
            id: sstr(r.offerId || r.name, 120),
            title: sstr(attrs.title || r.offerId || r.name, 160),
            link: sstr(attrs.link, 300),
            status: hasDis ? 'disapproved' : (hasPen && !hasApp ? 'pending' : 'warning'),
            issues: issues.slice(0, 5).map(i => ({
              code: sstr(i.code, 80),
              description: sstr(i.description || i.detail || i.code, 220),
              servability: sstr(i.severity, 30).toLowerCase(),
              attribute: sstr(i.attribute, 60)
            }))
          });
        }
      }

      out.destinations = Array.from(destStats.values());
      out.summary = {
        total: rows.length,
        approved,
        disapproved,
        pending,
        expiring: 0
      };
      out.topIssues = Array.from(issueCounts.values()).sort((a, b) => b.count - a.count).slice(0, 15);
      out.issueProducts = issueProducts;
    } catch (e) {
      out.notes = ['Product statuses: ' + gscError(e)];
    }

    return out;
  }

  app.post(api + '/google/merchant', async (req, res) => {
    try {
      const key = sstr((req.body || {}).key, 200).toLowerCase();
      const seoSites = await readSeoSites(db);
      if (!seoSites[key]) return bad(res, 'That website is not in the register yet.');
      const out = await googleMerchant(key, seoSites[key], seoSites);
      res.json(out);
    } catch (e) { bad(res, e.message); }
  });

  app.post(api + '/google/merchant/id', async (req, res) => {
    try {
      const b = req.body || {};
      const key = sstr(b.key, 200).toLowerCase();
      const merchantCenterId = sstr(b.merchantCenterId, 60).replace(/\D/g, '');
      if (!key) return bad(res, 'Website key is required');
      if (!merchantCenterId) return bad(res, 'Enter a valid numeric Merchant Center ID');

      await setDoc(doc(db, 'appData', SEO), {
        sites: { [key]: { merchantCenterId, updatedAt: Date.now() } },
        updatedAt: Date.now()
      }, { merge: true });

      const meta = await readMeta(db);
      const sites = { ...(meta.sites || {}) };
      const prevMeta = sites[key] || {};
      sites[key] = {
        ...prevMeta,
        approvals: { ...(prevMeta.approvals || {}), 'growth.merchant': true },
        updatedAt: Date.now()
      };
      await writeMeta(db, { sites });
      res.json({ ok: true, key, merchantCenterId });
    } catch (e) { bad(res, e.message); }
  });

  const googleAdsApiVersion = () => sstr(process.env.GOOGLE_ADS_API_VERSION || 'v26', 16).replace(/[^a-zA-Z0-9._-]/g, '') || 'v26';

  function resolveAdsCreds(key, site) {
    const siteEnv = parseSiteEnvMap(site && site.envVars);
    const pick = (siteVal, envVal, procVal, fallbackVal = '') => {
      if (siteVal) return { val: siteVal, source: 'workshop' };
      if (envVal) return { val: envVal, source: 'site .env' };
      if (procVal) return { val: procVal, source: 'server .env' };
      if (fallbackVal) return { val: fallbackVal, source: 'default' };
      return { val: '', source: '' };
    };
    const cidPick = pick(
      sstr(site && site.googleAdsCustomerId, 40).replace(/\D/g, ''),
      sstr(siteEnv.GOOGLE_ADS_CUSTOMER_ID, 40).replace(/\D/g, ''),
      sstr(process.env.GOOGLE_ADS_CUSTOMER_ID || (key === 'brandloversofficialpk.com' ? process.env.BRANDLOVERS_ADS_CUSTOMER_ID : ''), 40).replace(/\D/g, ''),
      key === 'brandloversofficialpk.com' ? '3055957776' : ''
    );
    const midPick = pick(
      sstr(site && site.googleAdsLoginCustomerId, 40).replace(/\D/g, ''),
      sstr(siteEnv.GOOGLE_ADS_LOGIN_CUSTOMER_ID, 40).replace(/\D/g, ''),
      sstr(process.env.GOOGLE_ADS_LOGIN_CUSTOMER_ID, 40).replace(/\D/g, '')
    );
    const tokPick = pick(
      sstr(site && site.googleAdsDevToken, 200).trim(),
      sstr(siteEnv.GOOGLE_ADS_DEV_TOKEN, 200).trim(),
      sstr(process.env.GOOGLE_ADS_DEV_TOKEN, 200).trim()
    );
    const oauthClientId = sstr(siteEnv.GOOGLE_ADS_CLIENT_ID || process.env.GOOGLE_ADS_CLIENT_ID, 300).trim();
    const oauthClientSecret = sstr(siteEnv.GOOGLE_ADS_CLIENT_SECRET || process.env.GOOGLE_ADS_CLIENT_SECRET, 300).trim();
    const oauthRefreshToken = sstr(siteEnv.GOOGLE_ADS_REFRESH_TOKEN || process.env.GOOGLE_ADS_REFRESH_TOKEN, 600).trim();
    const hasOAuth = !!(oauthClientId && oauthClientSecret && oauthRefreshToken);
    return {
      customerId: cidPick.val,
      loginCustomerId: midPick.val,
      devToken: tokPick.val,
      oauth: hasOAuth ? { clientId: oauthClientId, clientSecret: oauthClientSecret, refreshToken: oauthRefreshToken } : null,
      sources: {
        customerId: cidPick.source,
        loginCustomerId: midPick.source,
        devToken: tokPick.source,
        auth: hasOAuth ? 'oauth2' : ''
      }
    };
  }

  async function adsAccessToken(creds, sa) {
    if (creds.oauth) {
      const r = await axios.post('https://oauth2.googleapis.com/token',
        new URLSearchParams({
          client_id: creds.oauth.clientId,
          client_secret: creds.oauth.clientSecret,
          refresh_token: creds.oauth.refreshToken,
          grant_type: 'refresh_token'
        }).toString(),
        { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 20000 }
      );
      return { token: r.data.access_token, authMode: 'oauth2' };
    }
    const token = await svcToken(sa, 'https://www.googleapis.com/auth/adwords');
    return { token, authMode: 'service_account' };
  }

  async function buildAdsClient(key, site, seoSites) {
    const creds = resolveAdsCreds(key, site);
    const apiVersion = googleAdsApiVersion();
    const sa = resolveGoogleSa(site, seoSites);
    if (!creds.oauth && (!sa || !sa.client_email)) {
      throw new Error('No Google service account or OAuth2 refresh token is configured for this website yet.');
    }
    if (!creds.customerId) throw new Error('No Google Ads Customer ID saved yet.');
    const { token, authMode } = await adsAccessToken(creds, sa);
    const headers = {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json'
    };
    // Google retired mandatory developer tokens on 2026-09-09; send only if provided for legacy compatibility.
    if (creds.devToken) headers['developer-token'] = creds.devToken;
    if (creds.loginCustomerId) headers['login-customer-id'] = creds.loginCustomerId;
    const base = `https://googleads.googleapis.com/${apiVersion}/customers/${encodeURIComponent(creds.customerId)}`;
    const runGaql = async (query) => {
      const r = await axios.post(`${base}/googleAds:searchStream`, { query }, { headers, timeout: 20000 });
      const chunks = Array.isArray(r.data) ? r.data : [];
      const rows = [];
      for (const c of chunks) {
        if (Array.isArray(c.results)) rows.push(...c.results);
      }
      return rows;
    };
    return { creds, sa, authMode, apiVersion, headers, base, runGaql };
  }

  const adsApiErrMsg = (e) => {
    const errData = e && e.response && e.response.data;
    const direct = errData && errData.error && errData.error.message;
    const fromArr = Array.isArray(errData) && errData[0] && errData[0].error && errData[0].error.message;
    const details = errData && errData.error && Array.isArray(errData.error.details)
      ? errData.error.details.flatMap(d => Array.isArray(d.errors) ? d.errors.map(x => x.message).filter(Boolean) : []).join(' | ')
      : '';
    return String(details || direct || fromArr || gscError(e)).slice(0, 400);
  };

  /**
   * Read Google Ads account & campaign performance via Google Ads API.
   */
  async function googleAds(key, site, seoSites) {
    const creds = resolveAdsCreds(key, site);
    const { customerId, loginCustomerId, devToken } = creds;
    const apiVersion = googleAdsApiVersion();

    const out = {
      ok: true,
      apiVersion,
      customerId,
      loginCustomerId,
      hasDevToken: !!devToken,
      authMode: creds.oauth ? 'oauth2' : '',
      credentialSources: creds.sources,
      connected: false,
      serviceAccount: '',
      account: null,
      summary: { spend: 0, impressions: 0, clicks: 0, ctr: 0, conversions: 0, conversionsValue: 0 },
      campaigns: [],
      error: ''
    };

    const sa = resolveGoogleSa(site, seoSites);
    if (sa && sa.client_email) out.serviceAccount = sa.client_email;
    if (!creds.oauth && !out.serviceAccount) {
      out.error = 'No Google service account or OAuth2 refresh token is configured for this website yet.';
      return out;
    }

    if (!customerId) {
      out.error = 'No Google Ads Customer ID saved yet. Enter your 10-digit Customer ID (e.g. 123-456-7890).';
      return out;
    }

    // Attach Script Bridge metadata (zero-approval live sync fallback)
    try {
      const metaB = await readMeta(db);
      const bRec = (metaB.adsBridge || {})[key];
      if (bRec) {
        out.bridge = {
          configured: !!bRec.token,
          lastSyncAt: bRec.lastSyncAt || 0,
          pendingCount: Array.isArray(bRec.queue) ? bRec.queue.filter(q => q && q.state === 'pending').length : 0,
          recentQueue: Array.isArray(bRec.queue) ? bRec.queue.slice(-8).reverse() : []
        };
      }
    } catch (_) {}

    let client;
    try {
      client = await buildAdsClient(key, site, seoSites);
      out.authMode = client.authMode;
    } catch (e) {
      out.error = 'Could not sign in to Google Ads API: ' + adsApiErrMsg(e);
      return out;
    }

    try {
      const acctRows = await client.runGaql('SELECT customer.id, customer.descriptive_name, customer.currency_code, customer.time_zone FROM customer LIMIT 1');
      out.connected = true;
      const c = (acctRows[0] && acctRows[0].customer) || {};
      out.account = {
        id: sstr(c.id || customerId, 40),
        name: sstr(c.descriptiveName || '', 160),
        currency: sstr(c.currencyCode || 'PKR', 10),
        timeZone: sstr(c.timeZone || '', 60)
      };
    } catch (e) {
      const msg = adsApiErrMsg(e);
      out.error = msg;
      if (/permission|denied|unauthorized|not enabled|not been used|test account|explorer/i.test(msg)) {
        out.error += ` — In GCP project dominonad (625553715649), open Google Ads API Overview and upgrade access from Test to Explorer (for production accounts), or use the zero-approval Google Ads Script Bridge below.`;
      }
      try {
        const metaB = await readMeta(db);
        const bRec = (metaB.adsBridge || {})[key];
        if (bRec && bRec.lastSyncAt) {
          out.connected = true;
          out.authMode = 'script_bridge';
          out.account = bRec.account || { id: customerId, name: site.name || key, currency: 'PKR', timeZone: '' };
          out.summary = bRec.summary || out.summary;
          out.campaigns = Array.isArray(bRec.campaigns) ? bRec.campaigns : [];
          out.apiWarning = out.error;
          out.error = '';
        }
      } catch (_) {}
      return out;
    }

    try {
      const campRows = await client.runGaql(
        'SELECT campaign.id, campaign.resource_name, campaign.name, campaign.status, campaign.advertising_channel_type, ' +
        'campaign_budget.resource_name, campaign_budget.amount_micros, metrics.impressions, metrics.clicks, metrics.cost_micros, ' +
        'metrics.conversions, metrics.conversions_value ' +
        "FROM campaign WHERE campaign.status != 'REMOVED' ORDER BY metrics.cost_micros DESC LIMIT 40"
      );
      let spend = 0, impressions = 0, clicks = 0, conversions = 0, conversionsValue = 0;
      out.campaigns = campRows.map(r => {
        const cmp = r.campaign || {};
        const bdg = r.campaignBudget || {};
        const m = r.metrics || {};
        const cSpend = Number(m.costMicros || 0) / 1e6;
        const cImp = Number(m.impressions || 0);
        const cClk = Number(m.clicks || 0);
        const cConv = Number(m.conversions || 0);
        const cVal = Number(m.conversionsValue || 0);
        spend += cSpend;
        impressions += cImp;
        clicks += cClk;
        conversions += cConv;
        conversionsValue += cVal;
        return {
          id: sstr(cmp.id, 40),
          resourceName: sstr(cmp.resourceName, 200),
          name: sstr(cmp.name, 160),
          status: sstr(cmp.status, 30),
          channel: sstr(cmp.advertisingChannelType, 40),
          budgetResource: sstr(bdg.resourceName, 200),
          budget: Number(bdg.amountMicros || 0) / 1e6,
          spend: cSpend,
          impressions: cImp,
          clicks: cClk,
          conversions: cConv,
          conversionsValue: cVal
        };
      });
      out.summary = {
        spend,
        impressions,
        clicks,
        ctr: impressions > 0 ? (clicks / impressions) * 100 : 0,
        conversions,
        conversionsValue
      };
    } catch (e) {
      out.notes = ['Campaigns: ' + adsApiErrMsg(e)];
    }

    return out;
  }

  app.post(api + '/google/ads', async (req, res) => {
    try {
      const key = sstr((req.body || {}).key, 200).toLowerCase();
      const seoSites = await readSeoSites(db);
      if (!seoSites[key]) return bad(res, 'That website is not in the register yet.');
      const out = await googleAds(key, seoSites[key], seoSites);
      res.json(out);
    } catch (e) { bad(res, e.message); }
  });

  app.post(api + '/google/ads/bridge/script', async (req, res) => {
    try {
      const b = req.body || {};
      const key = sstr(b.key, 200).toLowerCase();
      if (!key) return bad(res, 'Website key is required');
      const originRaw = sstr(b.origin || '', 200).replace(/\/+$/, '');
      const proto = req.headers['x-forwarded-proto'] || req.protocol || 'https';
      const host = req.headers['x-forwarded-host'] || req.get('host') || 'whatanagent.duckdns.org';
      const origin = originRaw && /^https?:\/\//i.test(originRaw) ? originRaw : `${proto}://${host}`;
      const { token, state } = await ensureBridgeToken(key);
      const script = buildAdsBridgeScript(origin, key, token);
      res.json({ ok: true, key, origin, script, lastSyncAt: state.lastSyncAt || 0, pendingCount: (state.queue || []).filter(q => q && q.state === 'pending').length });
    } catch (e) { bad(res, e.message); }
  });

  app.post(api + '/google/ads/config', async (req, res) => {
    try {
      const b = req.body || {};
      const key = sstr(b.key, 200).toLowerCase();
      const googleAdsCustomerId = sstr(b.googleAdsCustomerId, 40).replace(/\D/g, '');
      const googleAdsLoginCustomerId = sstr(b.googleAdsLoginCustomerId, 40).replace(/\D/g, '');
      const googleAdsDevToken = sstr(b.googleAdsDevToken, 200).trim();
      if (!key) return bad(res, 'Website key is required');
      if (!googleAdsCustomerId) return bad(res, 'Enter a valid 10-digit Google Ads Customer ID');

      const patch = { googleAdsCustomerId, googleAdsLoginCustomerId, updatedAt: Date.now() };
      if (googleAdsDevToken) patch.googleAdsDevToken = googleAdsDevToken;

      await setDoc(doc(db, 'appData', SEO), {
        sites: { [key]: patch },
        updatedAt: Date.now()
      }, { merge: true });

      const meta = await readMeta(db);
      const sites = { ...(meta.sites || {}) };
      const prevMeta = sites[key] || {};
      sites[key] = {
        ...prevMeta,
        approvals: { ...(prevMeta.approvals || {}), 'growth.ads': true },
        updatedAt: Date.now()
      };
      await writeMeta(db, { sites });
      res.json({ ok: true, key, googleAdsCustomerId, googleAdsLoginCustomerId });
    } catch (e) { bad(res, e.message); }
  });

  // ---- Google Ads Campaign Projects / Builder ----
  const GADS_SYSTEM_RULES = [
    'You are a senior Google Ads performance marketer and campaign architect.',
    'Always return ONLY valid JSON matching the exact schema requested, with no markdown fences and no extra prose.',
    'Google Ads strict character limits: every headline MUST be <= 30 characters; every description MUST be <= 90 characters; every callout <= 25 characters; every sitelink text <= 25 characters; every sitelink desc1/desc2 <= 35 characters.',
    'Avoid exclamation marks in headlines, avoid ALL CAPS shouting, avoid unverifiable claims like #1 or guaranteed.',
    'Include high-intent commercial keywords separated into logical ad groups with match types (EXACT, PHRASE, or BROAD).',
    'Include strong negative keywords to prevent wasted spend on irrelevant searches (e.g. free, cheap, job, wholesale, pdf, diy, fake, replica when inappropriate).'
  ].join('\n');

  let gadsShapeLogged = false;

  const clampStr = (v, max) => sstr(String(v == null ? '' : v).replace(/\s+/g, ' ').trim(), max);
  const sanitizeAdsList = (arr, maxItems, maxLen) => (Array.isArray(arr) ? arr : [])
    .map(x => clampStr(x, maxLen))
    .filter(Boolean)
    .slice(0, maxItems);

  const normalizeAdsProject = (raw, fallbackKey = '') => {
    const p = raw && typeof raw === 'object' ? raw : {};
    const id = clampStr(p.id || ('gads_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex')), 80);
    const adGroups = (Array.isArray(p.adGroups) ? p.adGroups : []).slice(0, 10).map(g => ({
      name: clampStr(g && g.name, 80) || 'Main Ad Group',
      theme: clampStr(g && g.theme, 120),
      keywords: (Array.isArray(g && g.keywords) ? g.keywords : []).slice(0, 40).map(k => {
        if (typeof k === 'string') return { text: clampStr(k, 80), matchType: 'PHRASE' };
        const mt = String((k && k.matchType) || 'PHRASE').toUpperCase();
        return {
          text: clampStr(k && k.text, 80),
          matchType: ['EXACT', 'PHRASE', 'BROAD'].includes(mt) ? mt : 'PHRASE'
        };
      }).filter(k => k.text),
      headlines: sanitizeAdsList(g && g.headlines, 15, 30),
      descriptions: sanitizeAdsList(g && g.descriptions, 4, 90)
    }));
    const sitelinks = (Array.isArray(p.sitelinks) ? p.sitelinks : []).slice(0, 8).map(sl => ({
      text: clampStr(sl && sl.text, 25),
      desc1: clampStr(sl && sl.desc1, 35),
      desc2: clampStr(sl && sl.desc2, 35),
      url: clampStr(sl && sl.url, 300)
    })).filter(sl => sl.text);
    return {
      id,
      key: clampStr(p.key || fallbackKey, 200).toLowerCase(),
      name: clampStr(p.name || 'New Google Ads Campaign', 120),
      type: ['SEARCH', 'SHOPPING', 'PERFORMANCE_MAX', 'DEMAND_GEN'].includes(String(p.type || '').toUpperCase())
        ? String(p.type).toUpperCase()
        : 'SEARCH',
      objective: clampStr(p.objective || 'SALES', 40).toUpperCase(),
      dailyBudget: Math.max(0, Number(p.dailyBudget) || 0),
      currency: clampStr(p.currency || 'PKR', 10).toUpperCase(),
      bidStrategy: clampStr(p.bidStrategy || 'MAXIMIZE_CONVERSIONS', 60).toUpperCase(),
      locations: sanitizeAdsList(p.locations, 15, 60),
      languages: sanitizeAdsList(p.languages, 6, 30),
      landingUrl: clampStr(p.landingUrl, 300),
      brief: clampStr(p.brief, 1200),
      adGroups,
      negativeKeywords: sanitizeAdsList(p.negativeKeywords, 60, 80),
      sitelinks,
      callouts: sanitizeAdsList(p.callouts, 12, 25),
      checklist: sanitizeAdsList(p.checklist, 15, 200),
      status: ['draft', 'ready', 'pushed', 'live'].includes(String(p.status || '').toLowerCase())
        ? String(p.status).toLowerCase()
        : 'draft',
      googleCampaignId: clampStr(p.googleCampaignId, 60),
      googleCampaignResource: clampStr(p.googleCampaignResource, 200),
      updatedAt: Date.now(),
      createdAt: Number(p.createdAt) || Date.now()
    };
  };

  app.get(api + '/google/ads/projects', async (req, res) => {
    try {
      const key = sstr((req.query || {}).key, 200).toLowerCase();
      if (!key) return bad(res, 'Website key is required');
      const meta = await readMeta(db);
      const list = ((meta.adsProjects || {})[key] || []).slice().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      res.json({ ok: true, key, projects: list });
    } catch (e) { bad(res, e.message); }
  });

  app.post(api + '/google/ads/projects', async (req, res) => {
    try {
      const b = req.body || {};
      const key = sstr(b.key || (b.project && b.project.key), 200).toLowerCase();
      if (!key) return bad(res, 'Website key is required');
      const proj = normalizeAdsProject(b.project || b, key);
      const meta = await readMeta(db);
      const adsProjects = { ...(meta.adsProjects || {}) };
      const existing = Array.isArray(adsProjects[key]) ? adsProjects[key].slice() : [];
      const idx = existing.findIndex(x => x && x.id === proj.id);
      if (idx >= 0) {
        proj.createdAt = existing[idx].createdAt || proj.createdAt;
        existing[idx] = proj;
      } else {
        existing.unshift(proj);
      }
      adsProjects[key] = existing.slice(0, 40);
      await writeMeta(db, { adsProjects });
      res.json({ ok: true, key, project: proj, projects: adsProjects[key] });
    } catch (e) { bad(res, e.message); }
  });

  app.post(api + '/google/ads/projects/delete', async (req, res) => {
    try {
      const b = req.body || {};
      const key = sstr(b.key, 200).toLowerCase();
      const id = sstr(b.id, 80);
      if (!key || !id) return bad(res, 'key and id are required');
      const meta = await readMeta(db);
      const adsProjects = { ...(meta.adsProjects || {}) };
      const existing = Array.isArray(adsProjects[key]) ? adsProjects[key] : [];
      adsProjects[key] = existing.filter(x => x && x.id !== id);
      await writeMeta(db, { adsProjects });
      res.json({ ok: true, key, projects: adsProjects[key] });
    } catch (e) { bad(res, e.message); }
  });

  app.post(api + '/google/ads/generate', async (req, res) => {
    try {
      const b = req.body || {};
      const key = sstr(b.key, 200).toLowerCase();
      if (!key) return bad(res, 'Website key is required');
      const seoSites = await readSeoSites(db);
      const site = seoSites[key] || { key, name: key, url: 'https://' + key };

      const qwenKey = String(process.env.QWEN_API_KEY || process.env.DASHSCOPE_API_KEY || '').trim();
      const qwenBase = String(process.env.QWEN_BASE_URL || DASHSCOPE_COMPAT_BASE).replace(/\/+$/, '');
      let provider = 'qwen';
      let model = QWEN_TEXT_MODEL;
      let baseUrl = qwenBase;
      let apiKey = qwenKey;
      if (!apiKey) {
        const ds = resolveDeepSeek({});
        if (ds && ds.key) {
          provider = ds.provider || 'deepseek';
          model = ds.model;
          baseUrl = ds.base;
          apiKey = ds.key;
        }
      }
      if (!apiKey) {
        return res.status(503).json({ ok: false, error: 'No AI text key configured on the server (set QWEN_API_KEY or DEEPSEEK_API_KEY).' });
      }

      const siteContext = [
        `Website: ${site.name || key} (${site.url || 'https://' + key})`,
        `Domain key: ${key}`,
        `Platform: ${site.platform || 'e-commerce storefront'}`
      ].join('\n');

      const campaignRequest = [
        `Campaign Name: ${clampStr(b.name || (site.name || key) + ' Campaign', 120)}`,
        `Campaign Type: ${clampStr(b.type || 'SEARCH', 40)}`,
        `Objective: ${clampStr(b.objective || 'SALES', 40)}`,
        `Daily Budget: ${clampStr(b.currency || 'PKR', 10)} ${Number(b.dailyBudget) || 3000}`,
        `Bid Strategy: ${clampStr(b.bidStrategy || 'MAXIMIZE_CONVERSIONS', 60)}`,
        `Target Locations: ${(Array.isArray(b.locations) && b.locations.length ? b.locations.join(', ') : 'Pakistan')}`,
        `Languages: ${(Array.isArray(b.languages) && b.languages.length ? b.languages.join(', ') : 'English')}`,
        `Landing URL: ${clampStr(b.landingUrl || site.url || ('https://' + key), 300)}`,
        `Products / Offer / Brief: ${clampStr(b.brief || 'Promote best-selling authentic products with nationwide delivery and cash on delivery where applicable.', 1000)}`,
        '',
        'Return JSON with this exact shape:',
        '{',
        '  "name": "string",',
        '  "adGroups": [{ "name": "string", "theme": "string", "keywords": [{ "text": "string", "matchType": "EXACT|PHRASE|BROAD" }], "headlines": ["<=30 chars"], "descriptions": ["<=90 chars"] }],',
        '  "negativeKeywords": ["string"],',
        '  "sitelinks": [{ "text": "<=25 chars", "desc1": "<=35 chars", "desc2": "<=35 chars", "url": "https://..." }],',
        '  "callouts": ["<=25 chars"],',
        '  "checklist": ["concise launch step"]',
        '}',
        'Generate 2 to 3 focused ad groups, 8 to 12 keywords per ad group, 8 to 10 headlines per ad group, 3 to 4 descriptions per ad group, 15 negative keywords, 4 sitelinks, 6 callouts, and 5 launch checklist steps.'
      ].join('\n');

      const stable = [GADS_SYSTEM_RULES];
      const semi = [siteContext];
      const volatile = [campaignRequest];
      const systemPrompt = orderParts({ stable, semi: [], volatile: [] });
      const userPrompt = orderParts({ stable: [], semi, volatile });

      if (!gadsShapeLogged) {
        logCacheShape('workshop-google-ads', cacheStats({ stable, semi, volatile }), stableFingerprint(stable));
        gadsShapeLogged = true;
      }

      const body = {
        model,
        max_tokens: 1800,
        temperature: 0.4,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ],
        ...(provider !== 'qwen' ? deepseekFetchExtras(baseUrl) : {})
      };

      const aiRes = await axios.post(`${baseUrl}/chat/completions`, body, {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json'
        },
        timeout: 45000
      });

      const data = aiRes.data || {};
      const usage = data.usage || {};
      const rawText = String((((data.choices || [])[0] || {}).message || {}).content || '').trim();
      const cached = cachedTokensFrom(data);

      recordAiCall({
        provider,
        model,
        area: 'Workshop Google Ads Builder',
        tokensIn: Number(usage.prompt_tokens) || 0,
        tokensOut: Number(usage.completion_tokens) || 0,
        cachedTokens: cached,
        prompt: userPrompt,
        response: rawText,
        status: 'success'
      });

      const jsonMatch = rawText.match(/\{[\s\S]*\}/);
      if (!jsonMatch) return bad(res, 'AI returned an unexpected format. Please try generating again.');
      let parsed;
      try { parsed = JSON.parse(jsonMatch[0]); } catch (e) { return bad(res, 'Could not parse AI blueprint JSON. Please retry.'); }

      const project = normalizeAdsProject({
        id: b.id,
        key,
        name: parsed.name || b.name,
        type: b.type || 'SEARCH',
        objective: b.objective || 'SALES',
        dailyBudget: Number(b.dailyBudget) || 3000,
        currency: b.currency || 'PKR',
        bidStrategy: b.bidStrategy || 'MAXIMIZE_CONVERSIONS',
        locations: Array.isArray(b.locations) && b.locations.length ? b.locations : ['Pakistan'],
        languages: Array.isArray(b.languages) && b.languages.length ? b.languages : ['English'],
        landingUrl: b.landingUrl || site.url || ('https://' + key),
        brief: b.brief || '',
        adGroups: parsed.adGroups,
        negativeKeywords: parsed.negativeKeywords,
        sitelinks: parsed.sitelinks,
        callouts: parsed.callouts,
        checklist: parsed.checklist,
        status: 'ready'
      }, key);

      res.json({ ok: true, key, model, project });
    } catch (e) {
      bad(res, gscError(e));
    }
  });

  app.post(api + '/google/ads/export-csv', async (req, res) => {
    try {
      const p = normalizeAdsProject((req.body || {}).project || req.body || {});
      const csvEsc = (v) => {
        const s = String(v == null ? '' : v);
        return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      const cols = [
        'Campaign', 'Campaign Daily Budget', 'Campaign Type', 'Bid Strategy Type',
        'Campaign Status', 'Ad Group', 'Ad Group Status', 'Keyword', 'Criterion Type',
        'Final URL',
        'Headline 1', 'Headline 2', 'Headline 3', 'Headline 4', 'Headline 5',
        'Headline 6', 'Headline 7', 'Headline 8', 'Headline 9', 'Headline 10',
        'Description 1', 'Description 2', 'Description 3', 'Description 4'
      ];
      const lines = [cols.map(csvEsc).join(',')];
      const typeLabel = p.type === 'PERFORMANCE_MAX' ? 'Performance Max'
        : p.type === 'SHOPPING' ? 'Shopping'
        : p.type === 'DEMAND_GEN' ? 'Demand Gen' : 'Search';
      const bidLabel = p.bidStrategy === 'TARGET_ROAS' ? 'Target ROAS'
        : p.bidStrategy === 'TARGET_CPA' ? 'Target CPA'
        : p.bidStrategy === 'MAXIMIZE_CLICKS' ? 'Maximize clicks'
        : p.bidStrategy === 'MANUAL_CPC' ? 'Manual CPC' : 'Maximize conversions';

      lines.push([
        p.name, p.dailyBudget || '', typeLabel, bidLabel, 'Paused',
        '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''
      ].map(csvEsc).join(','));

      for (const g of p.adGroups) {
        const h = (i) => g.headlines[i] || '';
        const d = (i) => g.descriptions[i] || '';
        lines.push([
          p.name, '', '', '', '', g.name, 'Enabled', '', '', p.landingUrl,
          h(0), h(1), h(2), h(3), h(4), h(5), h(6), h(7), h(8), h(9),
          d(0), d(1), d(2), d(3)
        ].map(csvEsc).join(','));
        for (const kw of g.keywords) {
          const mt = kw.matchType === 'EXACT' ? 'Exact' : kw.matchType === 'BROAD' ? 'Broad' : 'Phrase';
          lines.push([
            p.name, '', '', '', '', g.name, '', kw.text, mt, '',
            '', '', '', '', '', '', '', '', '', '', '', '', '', ''
          ].map(csvEsc).join(','));
        }
      }
      for (const neg of p.negativeKeywords) {
        lines.push([
          p.name, '', '', '', '', '', '', neg, 'Campaign negative phrase', '',
          '', '', '', '', '', '', '', '', '', '', '', '', '', ''
        ].map(csvEsc).join(','));
      }

      res.json({
        ok: true,
        filename: `${p.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'google-ads-campaign'}.csv`,
        csv: lines.join('\r\n')
      });
    } catch (e) { bad(res, e.message); }
  });

  app.post(api + '/google/ads/push', async (req, res) => {
    try {
      const b = req.body || {};
      const key = sstr(b.key, 200).toLowerCase();
      if (!key) return bad(res, 'Website key is required');
      const seoSites = await readSeoSites(db);
      const site = seoSites[key];
      if (!site) return bad(res, 'That website is not in the register yet.');

      const proj = normalizeAdsProject(b.project || b, key);
      if (!proj.name) return bad(res, 'Campaign name is required.');
      if (!proj.dailyBudget || proj.dailyBudget <= 0) return bad(res, 'Enter a positive daily budget before pushing.');

      const client = await buildAdsClient(key, site, seoSites);
      const { headers, base } = client;

      // 1. Create CampaignBudget
      const budgetMicros = Math.round(proj.dailyBudget * 1e6);
      const budRes = await axios.post(`${base}/campaignBudgets:mutate`, {
        operations: [{
          create: {
            name: `${proj.name} Budget ${Date.now()}`,
            amountMicros: String(budgetMicros),
            deliveryMethod: 'STANDARD'
          }
        }]
      }, { headers, timeout: 20000 });
      const budgetResource = budRes.data && budRes.data.results && budRes.data.results[0] && budRes.data.results[0].resourceName;
      if (!budgetResource) return bad(res, 'Google Ads did not return a budget resource.');

      // 2. Create Campaign ALWAYS in PAUSED status so no money is spent before owner review
      const campRes = await axios.post(`${base}/campaigns:mutate`, {
        operations: [{
          create: {
            name: proj.name,
            advertisingChannelType: proj.type === 'SHOPPING' ? 'SHOPPING' : 'SEARCH',
            status: 'PAUSED',
            campaignBudget: budgetResource,
            containsEuPoliticalAdvertising: 'DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING',
            manualCpc: {},
            networkSettings: {
              targetGoogleSearch: true,
              targetSearchNetwork: true,
              targetContentNetwork: false,
              targetPartnerSearchNetwork: false
            }
          }
        }]
      }, { headers, timeout: 20000 });
      const campResource = campRes.data && campRes.data.results && campRes.data.results[0] && campRes.data.results[0].resourceName;
      const campId = String(campResource || '').split('/').pop() || '';
      if (!campResource) return bad(res, 'Google Ads did not return a campaign resource.');

      const counts = { adGroups: 0, keywords: 0, negatives: 0, ads: 0 };
      const warnings = [];

      // 3. Campaign-level negative keywords
      if (proj.negativeKeywords.length) {
        try {
          await axios.post(`${base}/campaignCriteria:mutate`, {
            operations: proj.negativeKeywords.map(text => ({
              create: {
                campaign: campResource,
                negative: true,
                keyword: { text, matchType: 'PHRASE' }
              }
            }))
          }, { headers, timeout: 20000 });
          counts.negatives = proj.negativeKeywords.length;
        } catch (e) {
          warnings.push('Negative keywords: ' + adsApiErrMsg(e));
        }
      }

      // 4. Push Ad Groups, Keywords, and Responsive Search Ads (for SEARCH campaigns)
      if (proj.type !== 'SHOPPING' && proj.adGroups.length) {
        for (const ag of proj.adGroups) {
          try {
            const agRes = await axios.post(`${base}/adGroups:mutate`, {
              operations: [{
                create: {
                  name: ag.name,
                  status: 'ENABLED',
                  campaign: campResource,
                  type: 'SEARCH_STANDARD'
                }
              }]
            }, { headers, timeout: 20000 });
            const agResource = agRes.data && agRes.data.results && agRes.data.results[0] && agRes.data.results[0].resourceName;
            if (!agResource) continue;
            counts.adGroups += 1;

            if (ag.keywords && ag.keywords.length) {
              try {
                await axios.post(`${base}/adGroupCriteria:mutate`, {
                  operations: ag.keywords.map(k => ({
                    create: {
                      adGroup: agResource,
                      status: 'ENABLED',
                      keyword: { text: k.text, matchType: k.matchType || 'PHRASE' }
                    }
                  }))
                }, { headers, timeout: 20000 });
                counts.keywords += ag.keywords.length;
              } catch (e) {
                warnings.push(`Keywords (${ag.name}): ` + adsApiErrMsg(e));
              }
            }

            if (proj.landingUrl && ag.headlines && ag.headlines.length >= 3 && ag.descriptions && ag.descriptions.length >= 2) {
              try {
                await axios.post(`${base}/adGroupAds:mutate`, {
                  operations: [{
                    create: {
                      adGroup: agResource,
                      status: 'ENABLED',
                      ad: {
                        finalUrls: [proj.landingUrl],
                        responsiveSearchAd: {
                          headlines: ag.headlines.slice(0, 15).map(text => ({ text })),
                          descriptions: ag.descriptions.slice(0, 4).map(text => ({ text }))
                        }
                      }
                    }
                  }]
                }, { headers, timeout: 20000 });
                counts.ads += 1;
              } catch (e) {
                warnings.push(`RSA (${ag.name}): ` + adsApiErrMsg(e));
              }
            }
          } catch (e) {
            warnings.push(`Ad group (${ag.name}): ` + adsApiErrMsg(e));
          }
        }
      }

      proj.status = 'pushed';
      proj.googleCampaignId = campId;
      proj.googleCampaignResource = campResource || '';
      proj.updatedAt = Date.now();

      const meta = await readMeta(db);
      const adsProjects = { ...(meta.adsProjects || {}) };
      const existing = Array.isArray(adsProjects[key]) ? adsProjects[key].slice() : [];
      const idx = existing.findIndex(x => x && x.id === proj.id);
      if (idx >= 0) existing[idx] = proj;
      else existing.unshift(proj);
      adsProjects[key] = existing.slice(0, 40);
      await writeMeta(db, { adsProjects });

      res.json({ ok: true, key, apiVersion: client.apiVersion, campaignId: campId, resourceName: campResource, pushedCounts: counts, warnings, project: proj, projects: adsProjects[key] });
    } catch (e) {
      bad(res, adsApiErrMsg(e));
    }
  });

  app.post(api + '/google/ads/campaign/status', async (req, res) => {
    try {
      const b = req.body || {};
      const key = sstr(b.key, 200).toLowerCase();
      const campaignId = sstr(b.campaignId, 40).replace(/\D/g, '');
      const status = String(b.status || '').toUpperCase();
      if (!key || !campaignId) return bad(res, 'key and campaignId are required');
      if (!['ENABLED', 'PAUSED', 'REMOVED'].includes(status)) return bad(res, 'status must be ENABLED, PAUSED, or REMOVED');
      const seoSites = await readSeoSites(db);
      if (!seoSites[key]) return bad(res, 'That website is not in the register yet.');
      try {
        const client = await buildAdsClient(key, seoSites[key], seoSites);
        const resourceName = `customers/${client.creds.customerId}/campaigns/${campaignId}`;
      if (status === 'REMOVED') {
        await axios.post(`${client.base}/campaigns:mutate`, {
          operations: [{ remove: resourceName }]
        }, { headers: client.headers, timeout: 20000 });
      } else {
        await axios.post(`${client.base}/campaigns:mutate`, {
          operations: [{
            update: { resourceName, status },
            updateMask: 'status'
          }]
        }, { headers: client.headers, timeout: 20000 });
      }
      res.json({ ok: true, key, campaignId, status, mode: 'api' });
      } catch (apiErr) {
        const meta = await readMeta(db);
        const adsBridge = { ...(meta.adsBridge || {}) };
        const rec = adsBridge[key];
        if (!rec || !rec.lastSyncAt) throw apiErr;
        const cmd = { id: 'cmd_' + Date.now() + '_' + crypto.randomBytes(2).toString('hex'), action: 'SET_STATUS', campaignId, status, state: 'pending', createdAt: Date.now() };
        adsBridge[key] = { ...rec, queue: [...(Array.isArray(rec.queue) ? rec.queue : []), cmd].slice(-30) };
        await writeMeta(db, { adsBridge });
        res.json({ ok: true, key, campaignId, status, mode: 'queued', command: cmd });
      }
    } catch (e) {
      bad(res, adsApiErrMsg(e));
    }
  });

  app.post(api + '/google/ads/campaign/budget', async (req, res) => {
    try {
      const b = req.body || {};
      const key = sstr(b.key, 200).toLowerCase();
      const budgetResource = sstr(b.budgetResource, 200).trim();
      const dailyBudget = Number(b.dailyBudget);
      if (!key || !budgetResource) return bad(res, 'key and budgetResource are required');
      if (!Number.isFinite(dailyBudget) || dailyBudget <= 0) return bad(res, 'Enter a positive daily budget.');
      const seoSites = await readSeoSites(db);
      if (!seoSites[key]) return bad(res, 'That website is not in the register yet.');
      if (budgetResource.startsWith('script:')) {
        const campaignId = budgetResource.slice('script:'.length).replace(/\D/g, '');
        const meta = await readMeta(db);
        const adsBridge = { ...(meta.adsBridge || {}) };
        const rec = adsBridge[key] || {};
        const cmd = { id: 'cmd_' + Date.now() + '_' + crypto.randomBytes(2).toString('hex'), action: 'SET_BUDGET', campaignId, dailyBudget, state: 'pending', createdAt: Date.now() };
        adsBridge[key] = { ...rec, queue: [...(Array.isArray(rec.queue) ? rec.queue : []), cmd].slice(-30) };
        await writeMeta(db, { adsBridge });
        return res.json({ ok: true, key, budgetResource, dailyBudget, mode: 'queued', command: cmd });
      }
      const client = await buildAdsClient(key, seoSites[key], seoSites);
      await axios.post(`${client.base}/campaignBudgets:mutate`, {
        operations: [{
          update: {
            resourceName: budgetResource,
            amountMicros: String(Math.round(dailyBudget * 1e6))
          },
          updateMask: 'amount_micros'
        }]
      }, { headers: client.headers, timeout: 20000 });
      res.json({ ok: true, key, budgetResource, dailyBudget });
    } catch (e) {
      bad(res, adsApiErrMsg(e));
    }
  });

  app.post(api + '/google/ads/campaign/details', async (req, res) => {
    try {
      const b = req.body || {};
      const key = sstr(b.key, 200).toLowerCase();
      const campaignId = sstr(b.campaignId, 40).replace(/\D/g, '');
      if (!key || !campaignId) return bad(res, 'key and campaignId are required');
      const seoSites = await readSeoSites(db);
      if (!seoSites[key]) return bad(res, 'That website is not in the register yet.');
      const client = await buildAdsClient(key, seoSites[key], seoSites);
      const [agRows, kwRows, adRows] = await Promise.all([
        client.runGaql(`SELECT ad_group.id, ad_group.name, ad_group.status, ad_group.type FROM ad_group WHERE campaign.id = ${campaignId} AND ad_group.status != 'REMOVED' LIMIT 50`),
        client.runGaql(`SELECT ad_group.name, ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type, ad_group_criterion.status FROM ad_group_criterion WHERE campaign.id = ${campaignId} AND ad_group_criterion.type = 'KEYWORD' AND ad_group_criterion.status != 'REMOVED' LIMIT 100`),
        client.runGaql(`SELECT ad_group.name, ad_group_ad.status, ad_group_ad.ad.final_urls, ad_group_ad.ad.responsive_search_ad.headlines, ad_group_ad.ad.responsive_search_ad.descriptions FROM ad_group_ad WHERE campaign.id = ${campaignId} AND ad_group_ad.status != 'REMOVED' LIMIT 50`)
      ]);
      res.json({
        ok: true,
        campaignId,
        adGroups: agRows.map(r => ({
          id: sstr(r.adGroup && r.adGroup.id, 40),
          name: sstr(r.adGroup && r.adGroup.name, 160),
          status: sstr(r.adGroup && r.adGroup.status, 30),
          type: sstr(r.adGroup && r.adGroup.type, 40)
        })),
        keywords: kwRows.map(r => ({
          adGroup: sstr(r.adGroup && r.adGroup.name, 120),
          text: sstr(r.adGroupCriterion && r.adGroupCriterion.keyword && r.adGroupCriterion.keyword.text, 120),
          matchType: sstr(r.adGroupCriterion && r.adGroupCriterion.keyword && r.adGroupCriterion.keyword.matchType, 20),
          status: sstr(r.adGroupCriterion && r.adGroupCriterion.status, 20)
        })),
        ads: adRows.map(r => {
          const ad = (r.adGroupAd && r.adGroupAd.ad) || {};
          const rsa = ad.responsiveSearchAd || {};
          return {
            adGroup: sstr(r.adGroup && r.adGroup.name, 120),
            status: sstr(r.adGroupAd && r.adGroupAd.status, 20),
            finalUrls: Array.isArray(ad.finalUrls) ? ad.finalUrls.slice(0, 3) : [],
            headlines: Array.isArray(rsa.headlines) ? rsa.headlines.map(h => h.text).filter(Boolean).slice(0, 15) : [],
            descriptions: Array.isArray(rsa.descriptions) ? rsa.descriptions.map(d => d.text).filter(Boolean).slice(0, 4) : []
          };
        })
      });
    } catch (e) {
      bad(res, adsApiErrMsg(e));
    }
  });

  app.post(api + '/google/index', async (req, res) => {
    try {
      const key = sstr((req.body || {}).key, 200).toLowerCase();
      const seoSites = await readSeoSites(db);
      if (!seoSites[key]) return bad(res, 'That website is not in the register yet.');
      const out = await googleIndex(key, seoSites[key], seoSites);
      const meta = await readMeta(db);
      const saved = (meta.keywords || {})[key] || [];
      out.keywordsSaved = saved;
      out.targets = matchTargets(saved, out.queries || []);
      res.json(out);
    } catch (e) { bad(res, e.message); }
  });

  app.post(api + '/google/keywords', async (req, res) => {
    try {
      const b = req.body || {};
      const key = sstr(b.key, 200).toLowerCase();
      if (!key) return bad(res, 'Which website?');
      const cleaned = (Array.isArray(b.keywords) ? b.keywords : [])
        .map(x => sstr(x, 120).trim()).filter(Boolean)
        .filter((x, i, arr) => arr.indexOf(x) === i).slice(0, 40);
      const patch = {};
      patch[key] = cleaned.length ? cleaned : deleteField();
      await writeMeta(db, { keywords: patch });
      res.json({ ok: true, keywords: cleaned });
    } catch (e) { bad(res, e.message); }
  });

  // ------------------------------------------------------ engineer live audit
  // The engineer assigned to a website checks the live site and updates its status sections.
  // Only steps that can be PROVEN from the live site are touched: when a check cannot be made
  // the step is left exactly as it was rather than guessed. Steps a person marked "na" are
  // never overwritten.
  async function auditSiteLive(site) {
    const url = normalizeUrl(site.url || site.key);
    const host = new URL(url).hostname.toLowerCase();
    const apex = host.replace(/^www\./, '');
    const origin = new URL(url).origin;
    const findings = [];
    const mark = (id, status, note) => findings.push({ id, status, note });

    const home = await probeText(url);
    const html = home.body || '';

    if (home.ok && html) {
      const meta = html.match(/<meta[^>]+name=["']robots["'][^>]*content=["']([^"']+)["']/i)
        || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]*name=["']robots["']/i);
      const robotsContent = meta ? meta[1].trim() : '';
      if (/noindex/i.test(robotsContent)) {
        mark('index-follow', 'blocked', 'Live check: the homepage still sends noindex, so Google will not index this site');
      } else {
        mark('index-follow', 'done', robotsContent
          ? 'Live check: meta robots = ' + robotsContent
          : 'Live check: no robots meta on the page, which defaults to index, follow');
      }

      const canon = (html.match(/<link[^>]+rel=["']canonical["'][^>]*href=["']([^"']+)["']/i) || [])[1] || '';
      mark('canonicals', canon ? 'done' : 'todo',
        canon ? 'Live check: canonical points to ' + canon : 'Live check: no canonical tag on the homepage');

      const ld = (html.match(/<script[^>]+application\/ld\+json/gi) || []).length;
      mark('schema', ld > 0 ? 'done' : 'todo', 'Live check: ' + ld + ' JSON-LD block(s) on the homepage');

      // Case-sensitive on purpose: a case-insensitive /G-.../i matches CSS custom properties
      // such as "--g-padding", which would report a measurement ID that is not there.
      const ga = (html.match(/gtag\/js\?id=(G-[A-Z0-9]{6,})/) || [])[1]
        || (html.match(/(?:^|[^A-Za-z0-9_-])(G-[A-Z0-9]{8,})(?![A-Za-z0-9_-])/) || [])[1] || '';
      mark('ga4', ga ? 'done' : 'todo',
        ga ? 'Live check: measurement ID ' + ga + ' is on the page' : 'Live check: no GA4 measurement ID on the homepage');

      const seen = new Set();
      const hrefs = html.match(/href=["']([^"'#]+)["']/gi) || [];
      for (const h of hrefs) {
        const v = h.replace(/^href=["']/i, '').replace(/["']$/, '');
        if (v.startsWith('/') || v.includes(apex)) seen.add(v.split('?')[0]);
      }
      mark('internal-links', seen.size >= 5 ? 'done' : 'todo',
        'Live check: ' + seen.size + ' distinct internal link(s) on the homepage');
    }

    const robots = await probeText(origin + '/robots.txt');
    if (robots.ok) {
      const body = String(robots.body || '');
      const blocksAll = /user-agent:\s*\*[\s\S]{0,300}?disallow:\s*\/\s*(?:\r?\n|$)/i.test(body);
      mark('robots-txt', blocksAll ? 'blocked' : 'done',
        blocksAll ? 'Live check: robots.txt blocks every crawler' : 'Live check: robots.txt answers 200 and does not block everything');
    }

    const llms = await probeText(origin + '/llms.txt');
    mark('llms-txt', llms.ok ? 'done' : 'todo',
      llms.ok ? 'Live check: /llms.txt answers 200 (' + String(llms.body || '').length + ' characters)' : 'Live check: /llms.txt is not published');

    // Only meaningful when the site itself lives on the apex domain.
    if (host === apex) {
      try {
        const r = await axios.get('https://www.' + apex, {
          timeout: 9000, maxRedirects: 0, validateStatus: () => true,
          headers: { 'user-agent': UA }
        });
        const loc = String((r.headers && r.headers.location) || '');
        const good = r.status >= 300 && r.status < 400 && loc.toLowerCase().includes(apex);
        mark('www-redirect', good ? 'done' : 'todo', good
          ? 'Live check: https://www.' + apex + ' answers ' + r.status + ' to ' + loc
          : 'Live check: https://www.' + apex + ' answers ' + r.status + ' instead of redirecting to the apex');
      } catch (e) { /* no answer: leave the step untouched */ }
    }

    return findings;
  }

  app.post(api + '/process/audit', async (req, res) => {
    try {
      const key = sstr((req.body || {}).key, 200).toLowerCase();
      if (!key) return bad(res, 'Which website?');
      const seoSites = await readSeoSites(db);
      const site = seoSites[key];
      if (!site) return bad(res, 'That website is not in the register yet.');

      const findings = await auditSiteLive(Object.assign({ key }, site));
      if (!findings.length) return bad(res, 'The live site did not answer, so nothing was changed.');

      const meta = await readMeta(db);
      const process = { ...(meta.process || {}) };
      const entry = { ...(process[key] || {}) };
      const steps = { ...(entry.steps || {}) };
      for (const f of findings) {
        if ((steps[f.id] || {}).status === 'na') continue;
        steps[f.id] = { status: f.status, note: f.note, at: Date.now() };
      }
      entry.steps = steps;
      entry.name = entry.name || key;
      entry.url = entry.url || site.url;
      entry.lastAudit = Date.now();
      process[key] = entry;
      await writeMeta(db, { process });

      const verified = findings.filter(f => f.status === 'done').length;
      console.log('[WORKSHOP] audit', key, '->', verified + '/' + findings.length, 'verified');
      res.json({
        ok: true, key, verified, skipped: Math.max(0, PROCESS_STEPS.length - findings.length),
        changes: findings.map(f => ({ id: f.id, status: f.status })), process: mergeProcess(process)
      });
    } catch (e) {
      console.error('[WORKSHOP] audit failed:', e.message);
      bad(res, e.message);
    }
  });

  // --------------------------------------------------------- promote site
  // Tracked-only sites (like alqaryangroup.com) become full register entries so
  // health checks and engineer assignment work on them too.
  // ---------------------------------------------------------- SERP & competitors
  // Google's own numbers, so the SERP tables can never be mistaken for a Google position.
  function googleMarkdown(g) {
    if (!g) return '';
    let md = '\n\n## Google (Search Console, last 28 days)\n\n';
    if (!g.connected && g.error) return md + 'Not connected: ' + g.error + '\n';
    const t = g.totals || { clicks: 0, impressions: 0, position: 0 };
    md += 'Clicks ' + (t.clicks || 0) + ' · impressions ' + (t.impressions || 0) +
      ' · average position ' + (t.position ? Number(t.position).toFixed(1) : '—') + '\n\n';
    if ((g.queries || []).length) {
      md += '| Query | Clicks | Impressions | Position |\n|---|---|---|---|\n';
      for (const q of g.queries.slice(0, 15)) {
        md += '| ' + String(q.query).replace(/\|/g, '\\|') + ' | ' + q.clicks + ' | ' + q.impressions + ' | ' + Number(q.position || 0).toFixed(1) + ' |\n';
      }
    } else {
      md += 'Google returned no query rows: the site still has almost no impressions, so there is nothing to list yet.\nThe tables above come from DuckDuckGo and are a proxy, not Google.\n';
    }
    if ((g.pages || []).length) {
      md += '\n| Page | Impressions | Position |\n|---|---|---|\n';
      for (const p of g.pages.slice(0, 10)) {
        md += '| ' + String(p.page).replace(/\|/g, '\\|') + ' | ' + p.impressions + ' | ' + (p.position ? Number(p.position).toFixed(1) : '—') + ' |\n';
      }
    }
    return md;
  }

  // Same engine as scripts/serp-audit.mjs: the top results for this site's target
  // keywords, an on-page + speed + schema + WHOIS audit of every page that ranks, and
  // the factors that separate the top 5 from this site. The Google block comes from
  // Search Console, so a DuckDuckGo order is never read as a Google position.
  app.post(api + '/serp', async (req, res) => {
    try {
      const b = req.body || {};
      const key = sstr(b.key, 200).toLowerCase().replace(/[^a-z0-9.-]/g, '');
      if (!key) return bad(res, 'Which website?');
      const meta = await readMeta(db);
      const seoSites = await readSeoSites(db);
      const siteRec = seoSites[key] || {};
      const siteUrl = sstr(siteRec.url, 300) || ('https://' + key);
      const saved = Array.isArray((meta.keywords || {})[key]) ? meta.keywords[key] : [];
      const asked = Array.isArray(b.keywords) ? b.keywords.map(k => sstr(k, 80).trim()).filter(Boolean) : [];
      const keywords = (asked.length ? asked : (saved.length ? saved : ['plastic scrap in oman', 'hdpe scrap in oman', 'scrap buyer in oman'])).slice(0, 5);
      const out = await runSerpAudit({ site: siteUrl, keywords, maxAudit: 8, budgetMs: 90000 });
      let google = null;
      try { google = await googleIndex(key, siteRec); } catch (e) { google = { ok: false, connected: false, error: e.message }; }
      res.json(Object.assign({ ok: true, keywordsUsed: keywords, google }, out, {
        markdown: out.markdown + googleMarkdown(google)
      }));
    } catch (e) {
      console.error('[WORKSHOP] serp audit failed:', e.message);
      bad(res, e.message);
    }
  });

  app.post(api + '/process/promote', async (req, res) => {
    try {
      const b = req.body || {};
      const key = sstr(b.key, 200).toLowerCase();
      if (!key) return bad(res, 'Which website?');
      const seed = PROCESS_SEED[key] || {};
      const url = seed.url || ('https://' + key);
      const seoSites = await readSeoSites(db);
      await setDoc(doc(db, 'appData', SEO), { sites: { [key]: { url, updatedAt: Date.now() } }, updatedAt: Date.now() }, { merge: true });

      const meta = await readMeta(db);
      const sites = { ...(meta.sites || {}) };
      sites[key] = {
        ...(sites[key] || {}),
        name: seed.name || key,
        notes: (seed.facts && seed.facts.notes) || '',
        addedAt: (sites[key] && sites[key].addedAt) || Date.now(),
        updatedAt: Date.now()
      };
      await writeMeta(db, { sites });
      res.json({ ok: true, key, alreadyThere: !!seoSites[key] });
    } catch (e) {
      console.error('[WORKSHOP] promote failed:', e.message);
      bad(res, e.message);
    }
  });

  app.post(api + '/scan', async (req, res) => {
    const ip = String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim();
    if (throttled(ip)) return res.status(429).json({ ok: false, error: 'Too many inspections — wait a minute.' });
    try {
      const report = await inspectSite((req.body || {}).url);
      res.json(report);
    } catch (e) {
      res.status(400).json({ ok: false, error: e.message });
    }
  });

  // ------------------------------------------------------------ add site
  app.post(api + '/site', async (req, res) => {
    try {
      const b = req.body || {};
      const url = normalizeUrl(b.url);
      const key = new URL(url).hostname.toLowerCase();
      const seoSites = await readSeoSites(db);
      const meta = await readMeta(db);
      const isFirst = Object.keys(seoSites).length === 0;

      const patch = { url, updatedAt: Date.now() };
      const map = {
        cmsPlatform: 'cmsPlatform', cmsAdminUrl: 'cmsAdminUrl', cmsUsername: 'cmsUsername',
        sitemapUrl: 'sitemapUrl', ftpHost: 'ftpHost', ftpPort: 'ftpPort', ftpUser: 'ftpUser',
        notes: 'notes'
      };
      for (const [from, to] of Object.entries(map)) {
        if (b[from] !== undefined && b[from] !== null) patch[to] = sstr(b[from], 500);
      }
      if (b.cmsPassword) patch.cmsPassword = sstr(b.cmsPassword, 500);
      if (b.ftpPassword) patch.ftpPassword = sstr(b.ftpPassword, 500);
      if (b.siteType !== undefined && b.siteType !== null) patch.siteType = sstr(b.siteType, 30).trim().toLowerCase();
      if (isFirst || b.isDefault) patch.isDefault = true;

      await setDoc(doc(db, 'appData', SEO), { sites: { [key]: patch }, updatedAt: Date.now() }, { merge: true });

      const sites = { ...(meta.sites || {}) };
      const prev = sites[key] || {};
      sites[key] = {
        ...prev,
        name: sstr(b.name || prev.name || key, 120),
        siteType: sstr(b.siteType !== undefined && b.siteType !== null ? b.siteType : (prev.siteType || ''), 30).trim().toLowerCase(),
        notes: sstr(b.notes != null ? b.notes : prev.notes, 600),
        approvedBy: sstr(b.approvedBy != null ? b.approvedBy : prev.approvedBy, 120),
        approvals: { ...(prev.approvals || {}), ...(b.approvals || {}) },
        host: b.host && typeof b.host === 'object' ? b.host : (prev.host || {}),
        scan: b.scan && typeof b.scan === 'object' ? b.scan : (prev.scan || null),
        pages: (b.scan && b.scan.pages) || prev.pages || null,
        engineers: Array.isArray(b.engineers) ? b.engineers.slice(0, MAX_ENGINEERS_PER_SITE) : (prev.engineers || []),
        health: prev.health || null,
        addedAt: prev.addedAt || Date.now(),
        updatedAt: Date.now()
      };
      await writeMeta(db, { sites });

      res.json({ ok: true, key, site: sites[key] });
    } catch (e) {
      console.error('[WORKSHOP] save site failed:', e.message);
      bad(res, e.message);
    }
  });

  // Save per-site credentials, API tokens, and .env variables from the Workspace UI.
  // Secrets are stored in appData/seoAgent.sites[key] and never echoed back in /state.
  app.post(api + '/site/credentials', async (req, res) => {
    try {
      const b = req.body || {};
      const key = sstr(b.key, 200).trim().toLowerCase();
      if (!key) return bad(res, 'Website key is required');

      const seoSites = await readSeoSites(db);
      const prevSeo = seoSites[key] || {};
      const patch = { updatedAt: Date.now() };
      if (!prevSeo.url) patch.url = sstr(b.url || ('https://' + key), 300);

      const plainFields = [
        'siteType',
        'cmsPlatform', 'cmsAdminUrl', 'cmsUsername', 'sitemapUrl',
        'ftpHost', 'ftpPort', 'ftpUser',
        'hostingPanelUrl', 'hostingPanelUser',
        'registrarName', 'registrarUrl', 'registrarUser',
        'cfZoneId', 'gscPropertyUrl', 'ga4MeasurementId', 'ga4PropertyId', 'merchantCenterId', 'googleAdsCustomerId', 'googleAdsLoginCustomerId', 'fbPageId'
      ];
      for (const field of plainFields) {
        if (b[field] !== undefined && b[field] !== null) {
          patch[field] = sstr(b[field], 500).trim();
        }
      }

      const secretFields = {
        cmsPassword: 500,
        ftpPassword: 500,
        hostingPanelPass: 500,
        registrarPass: 500,
        cfApiToken: 500,
        gscAccess: 8000,
        googleAdsDevToken: 200,
        fbPageToken: 500,
        envVars: 12000
      };
      const clearSet = new Set(Array.isArray(b.clearSecrets) ? b.clearSecrets : []);
      for (const [field, maxLen] of Object.entries(secretFields)) {
        if (clearSet.has(field)) {
          patch[field] = '';
        } else if (typeof b[field] === 'string' && b[field].trim()) {
          patch[field] = sstr(b[field], maxLen).trim();
        }
      }

      await setDoc(doc(db, 'appData', SEO), { sites: { [key]: patch }, updatedAt: Date.now() }, { merge: true });
      const merged = { ...prevSeo, ...patch };

      const meta = await readMeta(db);
      const sites = { ...(meta.sites || {}) };
      const prevMeta = sites[key] || {};
      const prevAp = prevMeta.approvals || {};
      const nextAp = {
        ...prevAp,
        ...(b.approvals && typeof b.approvals === 'object' ? b.approvals : {}),
        'cms.username': !!merged.cmsUsername,
        'cms.appPassword': !!merged.cmsPassword,
        'cms.adminUrl': !!merged.cmsAdminUrl,
        'server.panel': !!(merged.hostingPanelUrl || merged.hostingPanelUser),
        'server.ftp': !!(merged.ftpHost && merged.ftpUser),
        'dns.registrar': !!(merged.registrarName || merged.registrarUrl),
        'cloud.cfToken': !!merged.cfApiToken,
        'growth.gsc': !!(merged.gscPropertyUrl || merged.gscAccess),
        'growth.analytics': !!merged.ga4MeasurementId,
        'growth.merchant': !!merged.merchantCenterId,
        'growth.ads': !!merged.googleAdsCustomerId,
        'growth.meta': !!(merged.fbPageId || merged.fbPageToken)
      };

      sites[key] = {
        ...prevMeta,
        ...(b.siteType !== undefined && b.siteType !== null ? { siteType: sstr(b.siteType, 30).trim().toLowerCase() } : {}),
        approvedBy: b.approvedBy !== undefined ? sstr(b.approvedBy, 120).trim() : (prevMeta.approvedBy || ''),
        approvals: nextAp,
        updatedAt: Date.now()
      };
      await writeMeta(db, { sites });

      res.json({ ok: true, key, approvals: nextAp });
    } catch (e) {
      console.error('[WORKSHOP] save credentials failed:', e.message);
      bad(res, e.message);
    }
  });

  // Fixed product names for one website: what its AI agent and its OTACCOUNT
  // workspace are called. Stored with the site so every app of this website uses
  // the same name instead of a hardcoded brand.
  app.post(api + '/site/names', async (req, res) => {
    try {
      const b = req.body || {};
      const key = sstr(b.key, 200).trim().toLowerCase();
      if (!key) return bad(res, 'Website key is required');
      const meta = await readMeta(db);
      const sites = { ...(meta.sites || {}) };
      const prev = sites[key] || {};
      sites[key] = {
        ...prev,
        agentName: sstr(b.agentName, 60).trim(),
        otName: sstr(b.otName, 60).trim(),
        addedAt: prev.addedAt || Date.now(),
        updatedAt: Date.now()
      };
      await writeMeta(db, { sites });
      // Mirror the names onto the VPS so manifest and shell requests can read them
      // without a Firestore round trip. A failure here must not fail the save: the
      // Firestore copy is the source of truth and the file is only a fast mirror.
      let mirrored = false;
      try {
        saveAppNames(key, { agentName: sites[key].agentName, otName: sites[key].otName });
        mirrored = true;
      } catch (mirrorErr) {
        console.warn('[WORKSHOP] app-name mirror not written:', mirrorErr.message);
      }
      res.json({ ok: true, key, agentName: sites[key].agentName, otName: sites[key].otName, mirrored });
    } catch (e) {
      console.error('[WORKSHOP] save app names failed:', e.message);
      bad(res, e.message);
    }
  });

  // --------------------------------------------------------- assign staff
  app.post(api + '/site/assign', async (req, res) => {
    try {
      const { key, engineers } = req.body || {};
      if (!key) return bad(res, 'Which website?');
      const meta = await readMeta(db);
      const sites = { ...(meta.sites || {}) };
      if (!sites[key]) sites[key] = { addedAt: Date.now() };
      const ids = (Array.isArray(engineers) ? engineers : []).map(x => sstr(x, 80)).filter(Boolean).slice(0, MAX_ENGINEERS_PER_SITE);
      for (const id of ids) {
        const a = await getAgent(id);
        if (!a) return bad(res, 'Unknown staff member: ' + id);
      }
      sites[key].engineers = ids;
      sites[key].updatedAt = Date.now();
      await writeMeta(db, { sites });
      res.json({ ok: true, key, engineers: ids });
    } catch (e) { bad(res, e.message); }
  });

  // ---------------------------------------------------------- remove site
  app.post(api + '/site/remove', async (req, res) => {
    try {
      const key = sstr((req.body || {}).key, 120);
      if (!key) return bad(res, 'Which website?');
      // Site keys are hostnames, so the dotted string form ("sites.example.com")
      // would address a nested field. FieldPath keeps the key literal.
      await updateDoc(doc(db, 'appData', SEO), new FieldPath('sites', key), deleteField());
      const meta = await readMeta(db);
      const sites = { ...(meta.sites || {}) };
      delete sites[key];
      await writeMeta(db, { sites });
      res.json({ ok: true, key });
    } catch (e) { bad(res, e.message); }
  });

  // -------------------------------------------------------------- health
  app.post(api + '/health', async (req, res) => {
    try {
      const b = req.body || {};
      const meta = await readMeta(db);
      const seoSites = await readSeoSites(db);
      const sites = { ...(meta.sites || {}) };
      const wanted = Array.isArray(b.keys) && b.keys.length ? b.keys : Object.keys(seoSites);
      const results = {};
      for (const key of wanted.slice(0, 20)) {
        const s = seoSites[key];
        if (!s) continue;
        const health = await healthCheck(s.url || ('https://' + key));
        results[key] = health;
        sites[key] = { ...(sites[key] || {}), health, updatedAt: Date.now() };
      }
      await writeMeta(db, { sites });
      res.json({ ok: true, health: results });
    } catch (e) { bad(res, e.message); }
  });

  // ---------------------------------------------------------------- hire
  app.post(api + '/hire', async (req, res) => {
    try {
      const b = req.body || {};
      const kind = b.kind === 'manager' ? 'manager' : 'engineer';
      const name = sstr(b.name, 60).trim();
      if (!name) return bad(res, 'Give the new staff member a name.');
      const meta = await readMeta(db);
      if (kind === 'manager' && meta.managerId && !b.replace) {
        return bad(res, 'A Workshop Manager already exists. Fire or replace the current manager first.');
      }

      const isManager = kind === 'manager';
      const agent = await createAgent({
        name,
        emoji: sstr(b.emoji, 8) || (isManager ? '👷' : '🧑‍🔧'),
        role: isManager ? 'Websites Workshop Manager' : (sstr(b.role, 80) || 'Full-Stack Website Engineer'),
        category: 'business',
        gender: ['male', 'female', 'neutral'].includes(b.gender) ? b.gender : 'neutral',
        jobDescription: isManager
          ? 'Runs the Websites Workshop: plans the work for every website, reviews what the engineers produce, reports to the owner and escalates anything that needs approval.'
          : 'Full-stack website engineer: fixes pages, layout, speed, forms, plugins and SEO issues on the websites assigned in the Websites Workshop.',
        tone: isManager ? 'Calm, decisive, reports numbers first.' : 'Practical and precise; says what was changed and why.',
        traits: isManager ? ['organised', 'accountable', 'clear'] : ['methodical', 'careful', 'fast'],
        languages: ['English', 'Roman Urdu'],
        defaultLanguage: 'English',
        systemPrompt: (isManager
          ? 'You manage a workshop of website engineers. For each website you decide what to fix first, assign it to the right engineer, and report progress in short numbered lists with the website name, what changed, and what still needs the owner\'s approval. Never publish destructive changes without approval.'
          : 'You are a full-stack website engineer. When given a task on a website, state the exact pages and files involved, make the smallest change that solves it, then report: what changed, where, and how it was verified. Never delete content, credentials or users without explicit approval.'),
        model: sstr(b.model, 60) || 'qwen3.8-flash',
        allowedTools: [],
        readyThreshold: 70,
        createdBy: 'websites-workshop'
      });

      if (isManager) {
        await writeMeta(db, { managerId: agent.id });
        if (meta.managerId && meta.managerId !== agent.id) {
          const ids = (Array.isArray(meta.engineerIds) ? meta.engineerIds : []).filter(x => x !== meta.managerId);
          await writeMeta(db, { engineerIds: ids });
        }
      } else {
        const ids = Array.isArray(meta.engineerIds) ? meta.engineerIds.slice() : [];
        if (!ids.includes(agent.id)) ids.push(agent.id);
        await writeMeta(db, { engineerIds: ids });
      }

      res.json({ ok: true, kind, staff: staffCard(agent) });
    } catch (e) {
      console.error('[WORKSHOP] hire failed:', e.message);
      bad(res, e.message);
    }
  });

  // ------------------------------------------------------------- manager
  app.post(api + '/manager', async (req, res) => {
    try {
      const agentId = sstr((req.body || {}).agentId, 80);
      if (!agentId) return bad(res, 'Choose a staff member first.');
      const agent = await getAgent(agentId);
      if (!agent) return bad(res, 'That staff member does not exist.');
      await writeMeta(db, { managerId: agentId });
      res.json({ ok: true, manager: staffCard(agent) });
    } catch (e) { bad(res, e.message); }
  });

  // ------------------------------------------------------- appoint staff
  // Hiring used to mean "create a new academy agent". This appoints somebody who has already
  // been trained in the AI Staff Academy, so the same person can be reused across roles.
  app.post(api + '/staff/appoint', async (req, res) => {
    try {
      const b = req.body || {};
      const kind = b.kind === 'manager' ? 'manager' : 'engineer';
      const agentId = sstr(b.agentId, 80);
      if (!agentId) return bad(res, 'Choose a staff member from the academy.');
      const agent = await getAgent(agentId);
      if (!agent) return bad(res, 'That staff member is no longer in the AI Staff Academy.');
      const meta = await readMeta(db);

      if (kind === 'manager') {
        await writeMeta(db, { managerId: agentId });
      } else {
        const ids = Array.isArray(meta.engineerIds) ? meta.engineerIds.slice() : [];
        if (!ids.includes(agentId)) ids.push(agentId);
        await writeMeta(db, { engineerIds: ids });
      }
      res.json({ ok: true, kind, staff: staffCard(agent) });
    } catch (e) {
      console.error('[WORKSHOP] appoint failed:', e.message);
      bad(res, e.message);
    }
  });

  // ----------------------------------------------------- engineer helpers
  // An engineer can be given helpers from the academy when one website needs more hands.
  app.post(api + '/engineer/helpers', async (req, res) => {
    try {
      const b = req.body || {};
      const agentId = sstr(b.agentId, 80);
      if (!agentId) return bad(res, 'Which engineer?');
      const meta = await readMeta(db);
      const ids = Array.isArray(meta.engineerIds) ? meta.engineerIds : [];
      if (!ids.includes(agentId)) return bad(res, 'That staff member is not an engineer in this workshop.');

      const picked = (Array.isArray(b.helpers) ? b.helpers : [])
        .map(x => sstr(x, 80)).filter(Boolean)
        .filter(x => x !== agentId && x !== meta.managerId)
        .filter((x, i, arr) => arr.indexOf(x) === i)
        .slice(0, 12);

      const patch = {};
      patch[agentId] = picked.length ? picked : deleteField();
      await writeMeta(db, { helpers: patch });
      res.json({ ok: true, agentId, helpers: picked });
    } catch (e) {
      console.error('[WORKSHOP] helpers failed:', e.message);
      bad(res, e.message);
    }
  });

  // ------------------------------------------------------- remove staff
  app.post(api + '/staff/remove', async (req, res) => {
    try {
      const b = req.body || {};
      const id = sstr(b.agentId, 80);
      if (!id) return bad(res, 'Which staff member?');
      const meta = await readMeta(db);
      const sites = { ...(meta.sites || {}) };
      for (const k of Object.keys(sites)) {
        if (Array.isArray(sites[k].engineers)) sites[k].engineers = sites[k].engineers.filter(x => x !== id);
      }
      const engineerIds = (Array.isArray(meta.engineerIds) ? meta.engineerIds : []).filter(x => x !== id);
      const helpers = { ...(meta.helpers || {}) };
      const hp = {};
      for (const k of Object.keys(helpers)) hp[k] = (helpers[k] || []).filter(x => x !== id);
      if (helpers[id] !== undefined) hp[id] = deleteField();
      await writeMeta(db, { engineerIds, sites, helpers: hp, ...(meta.managerId === id ? { managerId: '' } : {}) });
      res.json({ ok: true });
    } catch (e) { bad(res, e.message); }
  });


  // ----------------------------------------------- managerial add posts
  // The manager uses the workshop account (WordPress application password) to
  // publish an ad for a friend or client. The theme exposes /owg/v1/post-form
  // for the field schema and /owg/v1/admin-listing to create the post.
  app.get(api + '/posts/form', async (req, res) => {
    try {
      const key = sstr((req.query || {}).key, 200).toLowerCase();
      const seoSites = await readSeoSites(db);
      const site = seoSites[key];
      if (!site) return bad(res, 'That website is not in the register yet.');
      const base = trimSlash(site.url || ('https://' + key));
      const r = await axios.get(base + '/wp-json/owg/v1/post-form', {
        timeout: 15000,
        validateStatus: () => true,
      });
      if (r.status !== 200) {
        return bad(res, 'This website does not offer the manager form yet (HTTP ' + r.status + '). Deploy the latest OhhWowGo theme first.');
      }
      res.json(r.data);
    } catch (e) {
      console.error('[WORKSHOP] post form failed:', e.message);
      bad(res, e.message);
    }
  });

  app.post(api + '/posts/media', async (req, res) => {
    try {
      const b = req.body || {};
      const key = sstr(b.key, 200).toLowerCase();
      const seoSites = await readSeoSites(db);
      const site = seoSites[key];
      if (!site) return bad(res, 'That website is not in the register yet.');

      const type = sstr(b.type, 50) || 'image/jpeg';
      if (!/^image\/(jpeg|png|webp)$/.test(type)) return bad(res, 'Use a JPG, PNG or WebP image.');
      const data = typeof b.data === 'string' ? b.data : '';
      if (!data) return bad(res, 'No photo data received.');
      if (data.length > 12 * 1024 * 1024) return bad(res, 'That photo is too large.');

      let buf;
      try { buf = Buffer.from(data, 'base64'); } catch (e) { return bad(res, 'Could not read the photo.'); }
      if (!buf || !buf.length) return bad(res, 'Could not read the photo.');
      if (buf.length > 8 * 1024 * 1024) return bad(res, 'Each photo must be under 8 MB.');

      const name = sstr(b.name, 120) || ('photo.' + (type === 'image/png' ? 'png' : type === 'image/webp' ? 'webp' : 'jpg'));
      const r = await wpUpload(site, key, { name, type, buf, title: sstr(b.title, 120) });
      if (r.status >= 200 && r.status < 300) return res.json(r.data);
      const msg = (r.data && (r.data.message || r.data.error)) || ('WordPress returned HTTP ' + r.status);
      bad(res, msg);
    } catch (e) {
      console.error('[WORKSHOP] media upload failed:', e.message);
      bad(res, e.message);
    }
  });

  app.post(api + '/posts/create', async (req, res) => {
    try {
      const b = req.body || {};
      const key = sstr(b.key, 200).toLowerCase();
      const seoSites = await readSeoSites(db);
      const site = seoSites[key];
      if (!site) return bad(res, 'That website is not in the register yet.');
      if (!site.cmsUsername || !site.cmsPassword) {
        return bad(res, 'Add the WordPress username and application password to this website first.');
      }
      const base = trimSlash(site.url || ('https://' + key));
      const payload = {
        market:      sstr(b.market, 20),
        category:    sstr(b.category, 40),
        type:        sstr(b.type, 20),
        city:        sstr(b.city, 60),
        title:       sstr(b.title, 120),
        description: sstr(b.description, 5000),
        price:       sstr(b.price, 30),
        price_unit:  sstr(b.price_unit, 10) || 'total',
        price_from:  !!b.price_from,
        negotiable:  !!b.negotiable,
        area:        sstr(b.area, 60),
        condition:   sstr(b.condition, 20),
        link:        sstr(b.link, 300),
        name:        sstr(b.name, 60),
        whatsapp:    sstr(b.whatsapp, 40),
        status:      b.status === 'draft' ? 'draft' : 'publish',
        featured:    !!b.featured,
        verified:    !!b.verified,
        expires_days: Math.max(1, Math.min(365, Number(b.expires_days) || 30)),
        source:      'workshop',
        photos:      Array.isArray(b.photos) ? b.photos.slice(0, 5).map(x => sstr(x, 500)).filter(Boolean) : [],
      };
      const r = await wpCall(site, key, 'post', '/owg/v1/admin-listing', payload);
      if (r.status >= 200 && r.status < 300) return res.json(r.data);
      const msg = (r.data && (r.data.message || r.data.error)) || ('WordPress returned HTTP ' + r.status);
      bad(res, msg);
    } catch (e) {
      console.error('[WORKSHOP] create post failed:', e.message);
      bad(res, e.message);
    }
  });

  function stripDubizzleRef(text) {
    return String(text || '')
      .replace(/^\s*(?:ref(?:erence)?|stock\s*ref|ad\s*ref|listing\s*ref)\s*(?:#|:|-|\.)?\s*[A-Za-z0-9/_-]+\s*$/gim, '')
      .replace(/(?:\s*[-–—|,;/]?\s*)\b(?:ref(?:erence)?|stock\s*ref)\s*(?:#|:|\.)\s*[A-Za-z0-9/_-]+/gi, '')
      .replace(/\s*\(\s*(?:ref(?:erence)?)\s*(?:#|:|\.)?\s*[A-Za-z0-9/_-]+\s*\)/gi, '')
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/[ \t]+([,;|])/g, '$1')
      .replace(/[ \t]*[-–—|,;]\s*$/gm, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function buildPostPayload(b, defaults = {}) {
    const blockedSet = new Set(
      (Array.isArray(b.blocked_photos) ? b.blocked_photos : [])
        .map(u => String(u || '').trim())
        .filter(Boolean)
    );
    const photosRaw = Array.isArray(b.photos)
      ? b.photos
      : typeof b.photos === 'string'
        ? b.photos.split(/[\s,|]+/)
        : [];
    const filteredPhotos = photosRaw.filter(u => {
      const s = String(u || '').trim();
      return s && !blockedSet.has(s);
    });
    const rawName = sstr(b.name || b.seller || b.owner || defaults.name, 60);
    const safeName = rawName.length >= 2 ? rawName : 'OhhWowGo Seller';
    const cleanTitle = sstr(stripDubizzleRef(b.title), 100);
    const rawDesc = sstr(stripDubizzleRef(b.description), 5000);
    const safeDesc = rawDesc.length >= 20 ? rawDesc : (rawDesc ? rawDesc + ' — Contact on WhatsApp for details.' : 'Available now. Contact on WhatsApp for full details and viewing.');
    return {
      market:       sstr(b.market || defaults.market, 20),
      category:     sstr(b.category || defaults.category, 40),
      type:         sstr(b.type || defaults.type, 20),
      city:         sstr(b.city || defaults.city, 60),
      title:        cleanTitle,
      description:  safeDesc,
      price:        sstr(b.price, 30),
      price_unit:   sstr(b.price_unit || defaults.price_unit, 10) || 'total',
      price_from:   !!(b.price_from === true || b.price_from === '1' || b.price_from === 'true' || b.price_from === 'yes'),
      negotiable:   !!(b.negotiable === true || b.negotiable === '1' || b.negotiable === 'true' || b.negotiable === 'yes'),
      area:         sstr(b.area, 60),
      condition:    sstr(b.condition || defaults.condition, 20),
      link:         sstr(b.link, 300),
      name:         safeName,
      whatsapp:     sstr(b.whatsapp, 40),
      status:       (b.status || defaults.status) === 'draft' ? 'draft' : 'publish',
      featured:     !!(b.featured === true || b.featured === '1' || b.featured === 'true' || b.featured === 'yes'),
      verified:     !!(b.verified === true || b.verified === '1' || b.verified === 'true' || b.verified === 'yes'),
      expires_days: Math.max(1, Math.min(365, Number(b.expires_days || defaults.expires_days) || 30)),
      source:       sstr(b.source || defaults.source, 30) || 'workshop',
      photos:       filteredPhotos.slice(0, 5).map(x => sstr(x, 500)).filter(Boolean),
    };
  }

  app.get(api + '/posts/list', async (req, res) => {
    try {
      const key = sstr((req.query || {}).key, 200).toLowerCase();
      const seoSites = await readSeoSites(db);
      const site = seoSites[key];
      if (!site) return bad(res, 'That website is not in the register yet.');
      if (!site.cmsUsername || !site.cmsPassword) {
        return bad(res, 'Add the WordPress username and application password to this website first.');
      }
      const r = await wpCall(site, key, 'get', '/owg/v1/admin-listings?per_page=500');
      if (r.status < 200 || r.status >= 300) {
        const msg = (r.data && (r.data.message || r.data.error)) || ('WordPress returned HTTP ' + r.status);
        return bad(res, msg);
      }

      const rawItems = Array.isArray(r.data && r.data.items) ? r.data.items : [];
      const hasMediaStats = rawItems.some(it => typeof it.images_count === 'number' || typeof it.storage_bytes === 'number');
      const hasSeller = rawItems.some(it => typeof it.seller === 'string');

      // Assign stable serial numbers (ow001, ow002, ...) oldest-first when the
      // live WordPress theme has not yet been updated to include them.
      const chronological = rawItems.slice().sort((a, b) => {
        const da = Date.parse(a.date || '') || 0;
        const dbTime = Date.parse(b.date || '') || 0;
        if (da !== dbTime) return da - dbTime;
        return (Number(a.id) || 0) - (Number(b.id) || 0);
      });
      const serialById = new Map();
      chronological.forEach((it, idx) => {
        const code = 'ow' + String(idx + 1).padStart(3, '0');
        serialById.set(String(it.id), code);
      });

      let published = 0;
      let drafts = 0;
      let totalImages = 0;
      let totalStorageBytes = 0;
      const items = rawItems.map(it => {
        const status = String(it.status || '').toLowerCase();
        if (status === 'publish') published++;
        else if (status === 'draft') drafts++;
        const imgCount = typeof it.images_count === 'number' ? it.images_count : null;
        const bytes = typeof it.storage_bytes === 'number' ? it.storage_bytes : null;
        if (imgCount !== null) totalImages += imgCount;
        if (bytes !== null) totalStorageBytes += bytes;
        return {
          ...it,
          serial: it.serial || serialById.get(String(it.id)) || '',
          seller: typeof it.seller === 'string' ? it.seller : (it.owner || ''),
          images_count: imgCount,
          storage_bytes: bytes,
        };
      });

      res.json({
        ok: true,
        total: Number(r.data && r.data.total) || items.length,
        items,
        summary: {
          total: items.length,
          published,
          drafts,
          total_images: totalImages,
          total_storage_bytes: totalStorageBytes,
          has_media_stats: hasMediaStats,
          has_seller: hasSeller,
        },
      });
    } catch (e) {
      console.error('[WORKSHOP] list posts failed:', e.message);
      bad(res, e.message);
    }
  });

  function inferUaeCity(locationText, htmlTitle = '') {
    const hay = `${locationText || ''} ${htmlTitle || ''}`.toLowerCase();
    const map = [
      ['abu-dhabi', /\babu\s*dhabi\b/],
      ['al-ain', /\bal\s*ain\b/],
      ['sharjah', /\bsharjah\b/],
      ['ajman', /\bajman\b/],
      ['ras-al-khaimah', /\bras\s*al\s*khaimah\b|\brak\b/],
      ['fujairah', /\bfujairah\b/],
      ['umm-al-quwain', /\bumm\s*al\s*quwain\b|\buaq\b/],
      ['dubai', /\bdubai\b/],
    ];
    for (const [slug, re] of map) {
      if (re.test(hay)) return slug;
    }
    return 'dubai';
  }

  function cleanDubizzleArea(locationText) {
    const raw = sstr(locationText, 140);
    if (!raw) return '';
    return raw
      .replace(/,\s*(Dubai|Sharjah|Abu Dhabi|Ajman|Al Ain|Ras Al Khaimah|Fujairah|Umm Al Quwain)\s*$/i, '')
      .trim()
      .slice(0, 60);
  }

  function dedupeDubizzlePhotos(images) {
    if (!Array.isArray(images)) return [];
    const byBase = new Map();
    for (const u of images) {
      const url = sstr(u, 500);
      if (!/^https?:\/\//i.test(url)) continue;
      const base = url.split('?')[0];
      const existing = byBase.get(base);
      // Prefer full/large policy (lpv or no dpv) when the same image appears twice
      if (!existing) {
        byBase.set(base, url);
      } else if (/impolicy=dpv/i.test(existing) && /impolicy=lpv/i.test(url)) {
        byBase.set(base, url);
      }
    }
    return Array.from(byBase.values()).slice(0, 25);
  }

  function buildDubizzleDescription(item, type) {
    if (item.description && String(item.description).trim().length >= 20) {
      return sstr(item.description, 5000);
    }
    const lines = [];
    const cleanedTitle = stripDubizzleRef(item.title);
    if (cleanedTitle) lines.push(cleanedTitle);
    const details = [];
    if (type === 'motors') {
      if (item.make || item.model) details.push(`Vehicle: ${[item.make, item.model, item.trim].filter(Boolean).join(' ')}`);
      if (item.year) details.push(`Year: ${item.year}`);
      if (item.kilometers) details.push(`Mileage: ${Number(item.kilometers).toLocaleString('en-US')} km`);
      if (item.specs) details.push(`Specs: ${item.specs}`);
      if (item.transmission) details.push(`Transmission: ${item.transmission}`);
      if (item.fuelType) details.push(`Fuel: ${item.fuelType}`);
      if (item.bodyType) details.push(`Body Type: ${item.bodyType}`);
      if (item.color) details.push(`Color: ${item.color}`);
      if (item.interiorColor) details.push(`Interior: ${item.interiorColor}`);
      if (item.cylinders) details.push(`Cylinders: ${item.cylinders}`);
      if (item.horsepower) details.push(`Horsepower: ${item.horsepower}`);
      if (item.doors) details.push(`Doors: ${item.doors}`);
      if (item.steering) details.push(`Steering: ${item.steering}`);
      if (item.warranty) details.push(`Warranty: ${item.warranty}`);
      if (item.exportOnly) details.push('Note: Export only');
    } else {
      if (item.propertyType) details.push(`Property Type: ${item.propertyType}`);
      if (item.purpose) details.push(`Purpose: ${item.purpose}`);
      if (item.bedrooms) details.push(`Bedrooms: ${item.bedrooms}`);
      if (item.bathrooms) details.push(`Bathrooms: ${item.bathrooms}`);
      if (item.area) details.push(`Area: ${item.area}`);
      if (item.furnished) details.push(`Furnished: ${item.furnished}`);
      if (item.completionStatus) details.push(`Status: ${item.completionStatus}`);
    }
    if (item.location) details.push(`Location: ${item.location}`);
    if (item.sellerName) details.push(`Seller: ${item.sellerName}`);
    if (details.length) lines.push('', ...details);
    return sstr(stripDubizzleRef(lines.join('\n')), 5000);
  }

  function detectDubizzleType(html, requestedType) {
    const rt = String(requestedType || 'auto').toLowerCase();
    if (rt === 'motors' || rt === 'property') return rt;
    const titleMatch = String(html || '').match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const titleText = titleMatch ? titleMatch[1] : '';
    const sample = `${titleText} ${String(html || '').slice(0, 12000)}`;
    if (/property-for-sale|property-for-rent|apartment|villa|townhouse|penthouse|bedrooms|bathrooms|sq\s*ft/i.test(sample) && !/used cars|toyota|nissan|mercedes|bmw|ford|motors/i.test(titleText)) {
      return 'property';
    }
    return 'motors';
  }

  app.post(api + '/posts/parse-dubizzle-html', async (req, res) => {
    try {
      const b = req.body || {};
      const html = typeof b.html === 'string' ? b.html : '';
      if (!html.trim()) return bad(res, 'No HTML content received.');
      const detectedType = detectDubizzleType(html, b.type);
      const defaultWhatsapp = sstr(b.default_whatsapp, 40);
      const defaultName = sstr(b.default_name, 60);
      const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const htmlTitle = titleMatch ? titleMatch[1] : '';

      const items = parseDubizzleHtml(html, detectedType);
      if (!items.length) {
        return bad(res, 'No listings found in that HTML file. Save the Dubizzle search/listing page as complete HTML and try again.');
      }

      const rows = items.slice(0, 300).map((it) => {
        const isRent = detectedType === 'property' && /rent/i.test(String(it.purpose || ''));
        const isNew = /\bbrand new\b|\b0\s*km\b|\bzero\s*km\b/i.test(String(it.title || ''));
        const allPhotos = dedupeDubizzlePhotos(it.images);
        return {
          title: sstr(stripDubizzleRef(it.title), 100),
          market: 'uae',
          category: detectedType === 'property' ? 'property' : 'motors',
          type: isRent ? 'rent' : 'sell',
          city: inferUaeCity(it.location, htmlTitle),
          area: cleanDubizzleArea(it.location),
          condition: isNew ? 'new' : 'used',
          price: it.priceAed ? String(it.priceAed) : '',
          price_unit: isRent ? 'year' : 'total',
          name: sstr(it.sellerName || defaultName, 60),
          whatsapp: sstr(it.whatsapp || it.phone || defaultWhatsapp, 40),
          link: '',
          description: buildDubizzleDescription(it, detectedType),
          all_photos: allPhotos,
          photos: allPhotos.slice(0, 5),
          blocked_photos: [],
          watermark_flags: {},
        };
      });

      const withPhotos = rows.filter((r) => r.photos.length > 0).length;
      const withPhone = rows.filter((r) => !!r.whatsapp).length;
      res.json({
        ok: true,
        type: detectedType,
        total_found: items.length,
        returned: rows.length,
        with_photos: withPhotos,
        with_phone: withPhone,
        rows,
      });
    } catch (e) {
      console.error('[WORKSHOP] parse dubizzle html failed:', e.message);
      bad(res, 'Failed to parse HTML: ' + e.message);
    }
  });

  const OWG_DESC_SYSTEM_RULES = [
    'You write clear, trustworthy, SEO-friendly classified ad descriptions for a UAE and Oman marketplace.',
    'Rules:',
    '- Preserve every real fact, spec, year, mileage, price, location, and condition from the input. Do not invent specs.',
    '- Do NOT mention AI, Dubizzle, Bayut, PropertyFinder, OpenSooq, OLX, or any other website or source platform.',
    '- Do NOT include phone numbers or WhatsApp links in the description text.',
    '- Start with a punchy 1-2 sentence overview, followed by concise bullet points for key specifications, and finish with a short viewing/contact call-to-action.',
    '- Keep it under 1,200 characters. Return ONLY the final description text (no quotes, no preamble, no markdown fences).',
  ].join('\n');

  const WATERMARK_SYSTEM_RULES = [
    'You are an image watermark detector for a classifieds marketplace.',
    'Inspect the photo carefully and decide if it contains a third-party website/marketplace/platform watermark or overlaid branding logo/URL/phone banner (for example: dubizzle, bayut, propertyfinder, opensooq, olx, cars24, kavak, yallamotor, shutterstock, getty, or a semi-transparent logo/text/phone stamp overlaid across the photo).',
    'Do NOT flag normal physical objects in the scene such as car badges, showroom wall signs behind the vehicle, license plates, or road signs.',
    'Respond ONLY with strict JSON in this exact shape:',
    '{"watermarked":true,"confidence":"high","brand":"short name or empty","reason":"short reason under 15 words"}',
  ].join('\n');

  let owgDescShapeLogged = false;
  let owgWatermarkShapeLogged = false;

  app.post(api + '/posts/optimize-description', async (req, res) => {
    try {
      const b = req.body || {};
      const title = sstr(b.title, 160);
      const description = sstr(b.description, 5000);
      if (!title && !description) return bad(res, 'Provide a title or description to optimize.');

      const qwenKey = String(process.env.QWEN_API_KEY || process.env.DASHSCOPE_API_KEY || '').trim();
      const qwenBase = String(process.env.QWEN_BASE_URL || DASHSCOPE_COMPAT_BASE).replace(/\/+$/, '');
      let provider = 'qwen';
      let model = QWEN_TEXT_MODEL;
      let baseUrl = qwenBase;
      let apiKey = qwenKey;
      if (!apiKey) {
        const ds = resolveDeepSeek({});
        if (ds && ds.key) {
          provider = ds.provider || 'deepseek';
          model = ds.model;
          baseUrl = ds.base;
          apiKey = ds.key;
        }
      }
      if (!apiKey) {
        return res.status(503).json({ ok: false, error: 'No AI text key configured on the server (set QWEN_API_KEY or DEEPSEEK_API_KEY).' });
      }

      const stable = [OWG_DESC_SYSTEM_RULES];
      const semi = [
        `Category: ${sstr(b.category, 40) || 'general'}`,
        `Market: ${sstr(b.market, 20) || 'uae'}`,
      ];
      const volatile = [
        [
          `Title: ${title}`,
          b.price ? `Price: ${sstr(b.price, 30)} ${sstr(b.market, 20) === 'oman' ? 'OMR' : 'AED'}` : '',
          b.city ? `City: ${sstr(b.city, 60)}` : '',
          b.area ? `Area: ${sstr(b.area, 60)}` : '',
          b.condition ? `Condition: ${sstr(b.condition, 20)}` : '',
          b.name ? `Seller: ${sstr(b.name, 60)}` : '',
          '',
          `Original description:\n${description || '(none)'}`,
        ].filter(Boolean).join('\n'),
      ];

      const systemPrompt = orderParts({ stable, semi: [], volatile: [] });
      const userPrompt = orderParts({ stable: [], semi, volatile });

      if (!owgDescShapeLogged) {
        logCacheShape('workshop-optimize-description', cacheStats({ stable, semi, volatile }), stableFingerprint(stable));
        owgDescShapeLogged = true;
      }

      const aiRes = await axios.post(`${baseUrl}/chat/completions`, {
        model,
        max_tokens: 450,
        temperature: 0.4,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        ...(provider !== 'qwen' ? deepseekFetchExtras(baseUrl) : {}),
      }, {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        timeout: 35000,
      });

      const data = aiRes.data || {};
      const usage = data.usage || {};
      const optimized = String((((data.choices || [])[0] || {}).message || {}).content || '').trim();
      const cached = cachedTokensFrom(data);

      recordAiCall({
        provider,
        model,
        area: 'Workshop Optimize Description',
        tokensIn: Number(usage.prompt_tokens) || 0,
        tokensOut: Number(usage.completion_tokens) || 0,
        cachedTokens: cached,
        prompt: userPrompt,
        response: optimized,
        status: 'success',
      });

      if (!optimized) return bad(res, 'AI returned an empty description. Please try again.');
      res.json({ ok: true, description: sstr(optimized, 5000), model });
    } catch (e) {
      console.error('[WORKSHOP] optimize description failed:', e.message);
      bad(res, 'Optimize failed: ' + (e.response?.data?.error?.message || e.message));
    }
  });

  async function resolveWorkshopGeminiKey() {
    const env = String(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim();
    if (env) return env;
    try {
      const snap = await getDoc(doc(db, 'appData', 'settings'));
      if (snap.exists()) {
        const d = snap.data() || {};
        return String(d.GEMINI_API_KEY || d.geminiApiKey || '').trim();
      }
    } catch (_) {}
    return '';
  }

  async function checkSingleImageWatermark(url, geminiKey) {
    const safeUrl = sstr(url, 600);
    if (!/^https?:\/\//i.test(safeUrl)) {
      return { url: safeUrl, watermarked: false, confidence: 'low', brand: '', reason: 'Invalid URL', error: 'Invalid URL' };
    }
    let imgBuf;
    let mime = 'image/jpeg';
    try {
      const imgRes = await axios.get(safeUrl, {
        responseType: 'arraybuffer',
        timeout: 12000,
        maxContentLength: 8 * 1024 * 1024,
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; WhatAnAgent/1.0)' },
      });
      imgBuf = Buffer.from(imgRes.data);
      const ct = String(imgRes.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      if (/^image\/(jpeg|jpg|png|webp)$/.test(ct)) mime = ct === 'image/jpg' ? 'image/jpeg' : ct;
    } catch (err) {
      return { url: safeUrl, watermarked: false, confidence: 'low', brand: '', reason: 'Could not download image', error: err.message };
    }

    const base64 = imgBuf.toString('base64');
    const stable = [WATERMARK_SYSTEM_RULES];
    const promptText = orderParts({ stable, semi: [], volatile: [] });
    if (!owgWatermarkShapeLogged) {
      logCacheShape('workshop-watermark-check', cacheStats({ stable, semi: [], volatile: [] }), stableFingerprint(stable));
      owgWatermarkShapeLogged = true;
    }

    let lastErr = '';
    for (const model of GEMINI_TEXT_CHAIN) {
      try {
        const resp = await axios.post(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(geminiKey)}`,
          {
            contents: [{
              parts: [
                { text: promptText },
                { inline_data: { mime_type: mime, data: base64 } },
              ],
            }],
            generationConfig: {
              temperature: 0,
              maxOutputTokens: 160,
            },
          },
          { timeout: 25000 }
        );
        const data = resp.data || {};
        const usage = data.usageMetadata || {};
        const rawText = String(((((data.candidates || [])[0] || {}).content || {}).parts || []).map(p => p.text || '').join('')).trim();
        recordAiCall({
          provider: 'gemini',
          model,
          area: 'Workshop Watermark Check',
          tokensIn: Number(usage.promptTokenCount) || 0,
          tokensOut: Number(usage.candidatesTokenCount) || 0,
          cachedTokens: Number(usage.cachedContentTokenCount) || 0,
          prompt: safeUrl,
          response: rawText,
          status: 'success',
        });

        const match = rawText.match(/\{[\s\S]*\}/);
        if (match) {
          const parsed = JSON.parse(match[0]);
          return {
            url: safeUrl,
            watermarked: !!parsed.watermarked,
            confidence: sstr(parsed.confidence, 12) || 'medium',
            brand: sstr(parsed.brand, 60),
            reason: sstr(parsed.reason, 120),
          };
        }
        return { url: safeUrl, watermarked: false, confidence: 'low', brand: '', reason: 'Unparsed response' };
      } catch (err) {
        lastErr = err.response?.data?.error?.message || err.message;
      }
    }
    return { url: safeUrl, watermarked: false, confidence: 'low', brand: '', reason: 'Vision check failed', error: lastErr };
  }

  app.post(api + '/posts/check-watermarks', async (req, res) => {
    try {
      const b = req.body || {};
      const urls = Array.isArray(b.urls)
        ? Array.from(new Set(b.urls.map(u => sstr(u, 600)).filter(u => /^https?:\/\//i.test(u)))).slice(0, 12)
        : [];
      if (!urls.length) return bad(res, 'No image URLs provided.');
      const geminiKey = await resolveWorkshopGeminiKey();
      if (!geminiKey) {
        return res.status(503).json({ ok: false, error: 'GEMINI_API_KEY is not configured on the server for watermark detection.' });
      }
      const results = [];
      for (let i = 0; i < urls.length; i += 4) {
        const chunk = urls.slice(i, i + 4);
        const chunkRes = await Promise.all(chunk.map(u => checkSingleImageWatermark(u, geminiKey)));
        results.push(...chunkRes);
      }
      const flagged = results.filter(r => r.watermarked).length;
      res.json({ ok: true, checked: results.length, flagged, results });
    } catch (e) {
      console.error('[WORKSHOP] watermark check failed:', e.message);
      bad(res, 'Watermark check failed: ' + e.message);
    }
  });

  app.post(api + '/posts/bulk', async (req, res) => {
    try {
      const b = req.body || {};
      const key = sstr(b.key, 200).toLowerCase();
      const seoSites = await readSeoSites(db);
      const site = seoSites[key];
      if (!site) return bad(res, 'That website is not in the register yet.');
      if (!site.cmsUsername || !site.cmsPassword) {
        return bad(res, 'Add the WordPress username and application password to this website first.');
      }
      const rows = Array.isArray(b.rows) ? b.rows : [];
      if (!rows.length) return bad(res, 'No rows provided for bulk import.');
      if (rows.length > 300) return bad(res, 'Import up to 300 postings per batch.');

      const defaults = {
        status: b.defaults && b.defaults.status === 'draft' ? 'draft' : 'publish',
        expires_days: Math.max(1, Math.min(365, Number(b.defaults && b.defaults.expires_days) || 30)),
        source: 'workshop-bulk',
      };

      const results = [];
      let succeeded = 0;
      let failed = 0;
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i] || {};
        const payload = buildPostPayload(row, defaults);
        if (!payload.title) {
          failed++;
          results.push({ index: i + 1, ok: false, title: '', error: 'Missing title' });
          continue;
        }
        try {
          const r = await wpCall(site, key, 'post', '/owg/v1/admin-listing', payload);
          if (r.status >= 200 && r.status < 300) {
            succeeded++;
            results.push({
              index: i + 1,
              ok: true,
              title: payload.title,
              id: r.data && r.data.id,
              status: (r.data && r.data.status) || payload.status,
              view_url: r.data && r.data.view_url,
              edit_url: r.data && r.data.edit_url,
            });
          } else {
            failed++;
            const msg = (r.data && (r.data.message || r.data.error)) || ('WordPress returned HTTP ' + r.status);
            results.push({ index: i + 1, ok: false, title: payload.title, error: msg });
          }
        } catch (err) {
          failed++;
          results.push({ index: i + 1, ok: false, title: payload.title, error: err.message });
        }
      }

      res.json({ ok: true, total: rows.length, succeeded, failed, results });
    } catch (e) {
      console.error('[WORKSHOP] bulk posts failed:', e.message);
      bad(res, e.message);
    }
  });

  app.post(api + '/posts/update', async (req, res) => {
    try {
      const b = req.body || {};
      const key = sstr(b.key, 200).toLowerCase();
      const id = Number(b.id) || 0;
      if (!id) return bad(res, 'Missing listing ID.');
      const seoSites = await readSeoSites(db);
      const site = seoSites[key];
      if (!site) return bad(res, 'That website is not in the register yet.');
      if (!site.cmsUsername || !site.cmsPassword) {
        return bad(res, 'Add the WordPress username and application password to this website first.');
      }

      const payload = {};
      if (b.title !== undefined) payload.title = sstr(b.title, 120);
      if (b.description !== undefined) payload.description = sstr(b.description, 5000);
      if (b.status !== undefined) payload.status = (b.status === 'draft' || b.status === 'pending' || b.status === 'private') ? b.status : 'publish';
      if (b.market !== undefined) payload.market = sstr(b.market, 20);
      if (b.category !== undefined) payload.category = sstr(b.category, 40);
      if (b.type !== undefined) payload.type = sstr(b.type, 20);
      if (b.city !== undefined) payload.city = sstr(b.city, 60);
      if (b.area !== undefined) payload.area = sstr(b.area, 60);
      if (b.condition !== undefined) payload.condition = sstr(b.condition, 20);
      if (b.price !== undefined) payload.price = sstr(b.price, 30);
      if (b.price_unit !== undefined) payload.price_unit = sstr(b.price_unit, 10) || 'total';
      if (b.link !== undefined) payload.link = sstr(b.link, 300);
      if (b.name !== undefined || b.seller !== undefined) payload.name = sstr(b.name !== undefined ? b.name : b.seller, 60);
      if (b.whatsapp !== undefined) payload.whatsapp = sstr(b.whatsapp, 40);
      if (b.featured !== undefined) payload.featured = !!b.featured;
      if (b.verified !== undefined) payload.verified = !!b.verified;
      if (b.price_from !== undefined) payload.price_from = !!b.price_from;
      if (b.negotiable !== undefined) payload.negotiable = !!b.negotiable;

      const r = await wpCall(site, key, 'post', '/owg/v1/admin-listing/' + id, payload);
      if (r.status >= 200 && r.status < 300) {
        return res.json(Object.assign({ ok: true, id, fallback: false }, r.data || {}));
      }
      // Graceful fallback to standard WP REST API if the live theme has not been redeployed yet.
      if (r.status === 404) {
        const wpBody = {};
        if (payload.title !== undefined) wpBody.title = payload.title;
        if (payload.description !== undefined) wpBody.content = payload.description;
        if (payload.status !== undefined) wpBody.status = payload.status;
        const f = await wpCall(site, key, 'post', '/wp/v2/listing/' + id, wpBody);
        if (f.status >= 200 && f.status < 300) {
          return res.json({
            ok: true,
            id,
            status: f.data && f.data.status,
            view_url: f.data && f.data.link,
            fallback: true,
            note: 'Updated title/description/status via WordPress REST. Deploy latest inc/rest.php for full custom-field editing.',
          });
        }
        const fmsg = (f.data && (f.data.message || f.data.error)) || ('WordPress returned HTTP ' + f.status);
        return bad(res, fmsg);
      }
      const msg = (r.data && (r.data.message || r.data.error)) || ('WordPress returned HTTP ' + r.status);
      bad(res, msg);
    } catch (e) {
      console.error('[WORKSHOP] update post failed:', e.message);
      bad(res, e.message);
    }
  });

  app.post(api + '/posts/action', async (req, res) => {
    try {
      const b = req.body || {};
      const key = sstr(b.key, 200).toLowerCase();
      const id = Number(b.id) || 0;
      const action = sstr(b.action, 30).toLowerCase();
      const reason = sstr(b.reason, 300);
      const allowed = ['delete', 'hide', 'suspend', 'publish', 'restore', 'unhide', 'feature', 'unfeature', 'verify', 'unverify'];
      if (!id) return bad(res, 'Missing listing ID.');
      if (!allowed.includes(action)) return bad(res, 'Unsupported action.');

      const needsPassword = action === 'delete' || action === 'hide' || action === 'suspend';
      if (needsPassword) {
        const expected = String(process.env.MP_ACTION_PASSWORD || 'abcd');
        const provided = String(b.password || '');
        if (provided !== expected) {
          return res.status(403).json({ ok: false, error: 'Incorrect password. Action cancelled.' });
        }
      }

      const seoSites = await readSeoSites(db);
      const site = seoSites[key];
      if (!site) return bad(res, 'That website is not in the register yet.');
      if (!site.cmsUsername || !site.cmsPassword) {
        return bad(res, 'Add the WordPress username and application password to this website first.');
      }

      const r = await wpCall(site, key, 'post', '/owg/v1/admin-listing/' + id + '/action', { action, reason });
      if (r.status >= 200 && r.status < 300) {
        return res.json(Object.assign({ ok: true, id, action, fallback: false }, r.data || {}));
      }
      // Graceful fallback to standard WP REST API if the live theme has not been redeployed yet.
      if (r.status === 404) {
        if (action === 'delete') {
          const f = await wpCall(site, key, 'delete', '/wp/v2/listing/' + id);
          if (f.status >= 200 && f.status < 300) return res.json({ ok: true, id, action: 'delete', status: 'trash', fallback: true });
          const fmsg = (f.data && (f.data.message || f.data.error)) || ('WordPress returned HTTP ' + f.status);
          return bad(res, fmsg);
        }
        if (action === 'hide' || action === 'suspend') {
          const f = await wpCall(site, key, 'post', '/wp/v2/listing/' + id, { status: 'draft' });
          if (f.status >= 200 && f.status < 300) {
            return res.json({ ok: true, id, action, status: 'draft', fallback: true, note: 'Listing moved to Draft (hidden from public). Deploy latest inc/rest.php to keep the dedicated ' + action + ' tag.' });
          }
          const fmsg = (f.data && (f.data.message || f.data.error)) || ('WordPress returned HTTP ' + f.status);
          return bad(res, fmsg);
        }
        if (action === 'publish' || action === 'restore' || action === 'unhide') {
          const f = await wpCall(site, key, 'post', '/wp/v2/listing/' + id, { status: 'publish' });
          if (f.status >= 200 && f.status < 300) return res.json({ ok: true, id, action: 'publish', status: 'publish', fallback: true });
          const fmsg = (f.data && (f.data.message || f.data.error)) || ('WordPress returned HTTP ' + f.status);
          return bad(res, fmsg);
        }
        return bad(res, 'Deploy the latest OhhWowGo theme (inc/rest.php) to use ' + action + '.');
      }
      const msg = (r.data && (r.data.message || r.data.error)) || ('WordPress returned HTTP ' + r.status);
      bad(res, msg);
    } catch (e) {
      console.error('[WORKSHOP] post action failed:', e.message);
      bad(res, e.message);
    }
  });

  // ---------------------------------------------------------------------------
  // 👥 Customers Data & Interaction (Shopify + manual customers per site)
  // ---------------------------------------------------------------------------
  const CUSTOMERS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'data', 'workshop-customers');
  const SHOPIFY_API_VER = process.env.SHOPIFY_API_VERSION || '2024-04';

  function customersFileFor(key) {
    const safe = String(key || '').toLowerCase().replace(/^www\./, '').replace(/[^a-z0-9.-]/g, '_');
    return path.join(CUSTOMERS_DIR, (safe || 'default') + '.json');
  }

  function readSiteCustomers(key) {
    const file = customersFileFor(key);
    try {
      if (fs.existsSync(file)) {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (parsed && Array.isArray(parsed.customers)) return parsed;
      }
    } catch (e) {
      console.warn('[WORKSHOP] readSiteCustomers failed:', e.message);
    }
    return { siteKey: key, shopDomain: '', currency: '', lastFetchedAt: 0, customers: [] };
  }

  function writeSiteCustomers(key, data) {
    fs.mkdirSync(CUSTOMERS_DIR, { recursive: true });
    const file = customersFileFor(key);
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, file);
  }

  function extractShopifyDomainFromSite(site, key) {
    const adminUrl = String((site && site.cmsAdminUrl) || '').trim();
    if (adminUrl) {
      const adminMatch = adminUrl.match(/admin\.shopify\.com\/store\/([a-z0-9-]+)/i);
      if (adminMatch) return adminMatch[1].toLowerCase() + '.myshopify.com';
      try {
        const host = new URL(/^https?:\/\//i.test(adminUrl) ? adminUrl : 'https://' + adminUrl).hostname.toLowerCase();
        if (host.endsWith('.myshopify.com')) return host;
      } catch (e) { /* ignore */ }
    }
    const urlStr = String((site && site.url) || '').trim();
    if (urlStr) {
      try {
        const host = new URL(/^https?:\/\//i.test(urlStr) ? urlStr : 'https://' + urlStr).hostname.toLowerCase();
        if (host.endsWith('.myshopify.com')) return host;
      } catch (e) { /* ignore */ }
    }
    return String(key || '').toLowerCase().replace(/^www\./, '');
  }

  async function resolveShopifyCreds(key, seoSite) {
    const cleanKey = String(key || '').toLowerCase().trim();
    const bareKey = cleanKey.replace(/^www\./, '');
    const candidates = [cleanKey, bareKey];
    if (seoSite && seoSite.url) {
      try {
        const h = new URL(seoSite.url).hostname.toLowerCase();
        if (!candidates.includes(h)) candidates.push(h);
        const hb = h.replace(/^www\./, '');
        if (!candidates.includes(hb)) candidates.push(hb);
      } catch (e) { /* ignore */ }
    }

    if (getStoreCredentials) {
      for (const c of candidates) {
        try {
          const cred = await getStoreCredentials(c);
          if (cred && cred.domain && cred.token) return cred;
        } catch (e) {
          console.warn('[WORKSHOP] getStoreCredentials failed for', c, e.message);
        }
      }
    }

    if (seoSite && seoSite.cmsPassword) {
      const plat = String(seoSite.cmsPlatform || '').toLowerCase();
      const pass = String(seoSite.cmsPassword || '').trim();
      if (plat === 'shopify' || /^shp(at|ca|ua)_/i.test(pass)) {
        return {
          key: bareKey,
          domain: extractShopifyDomainFromSite(seoSite, bareKey),
          token: pass,
          currency: ''
        };
      }
    }

    const envDomain = String(process.env.SHOPIFY_STORE_URL || '').replace(/^https?:\/\//i, '').replace(/\/+$/, '').toLowerCase();
    const envToken = String(process.env.SHOPIFY_ACCESS_TOKEN || '').trim();
    if (envDomain && envToken && (candidates.includes(envDomain) || candidates.includes(envDomain.replace(/^www\./, '')))) {
      return { key: bareKey, domain: envDomain, token: envToken, currency: '' };
    }

    return null;
  }

  function normalizeShopifyCustomer(c, defaultCurrency = '') {
    const addr = c.default_address || (Array.isArray(c.addresses) && c.addresses[0]) || {};
    const first = sstr(c.first_name, 100);
    const last = sstr(c.last_name, 100);
    const full = [first, last].filter(Boolean).join(' ').trim() || sstr(addr.name, 160) || sstr(c.email, 160) || 'Customer #' + c.id;
    const emailMkt = (c.email_marketing_consent && c.email_marketing_consent.state) || (c.accepts_marketing ? 'subscribed' : 'not_subscribed');
    const smsMkt = (c.sms_marketing_consent && c.sms_marketing_consent.state) || '';
    return {
      id: 'shopify_' + String(c.id),
      shopifyId: String(c.id),
      source: 'shopify',
      firstName: first,
      lastName: last,
      name: full,
      email: sstr(c.email, 200),
      phone: sstr(c.phone || addr.phone || '', 60),
      city: sstr(addr.city, 100),
      province: sstr(addr.province, 100),
      country: sstr(addr.country || addr.country_name, 100),
      address1: sstr(addr.address1, 200),
      zip: sstr(addr.zip, 30),
      ordersCount: Number(c.orders_count) || 0,
      totalSpent: Number(c.total_spent || 0).toFixed(2),
      currency: sstr(c.currency || defaultCurrency, 12),
      lastOrderId: c.last_order_id ? String(c.last_order_id) : '',
      lastOrderName: sstr(c.last_order_name, 40),
      state: sstr(c.state || 'enabled', 30),
      verifiedEmail: !!c.verified_email,
      emailMarketing: sstr(emailMkt, 40),
      smsMarketing: sstr(smsMkt, 40),
      tags: sstr(c.tags, 400),
      note: sstr(c.note, 1000),
      createdAt: sstr(c.created_at, 40),
      updatedAt: sstr(c.updated_at, 40),
      interactionStatus: 'new',
      lastInteractionAt: 0,
      interactions: []
    };
  }

  function nextPageInfoFromLink(linkHeader) {
    if (!linkHeader) return '';
    const m = /<([^>]+)>;\s*rel="next"/i.exec(linkHeader);
    if (!m) return '';
    try { return new URL(m[1]).searchParams.get('page_info') || ''; } catch (e) { return ''; }
  }

  async function shopifyFetchAllCustomers(cred) {
    const all = [];
    let pageInfo = '';
    const maxPages = 20;
    for (let page = 0; page < maxPages; page++) {
      const qs = pageInfo
        ? `limit=250&page_info=${encodeURIComponent(pageInfo)}`
        : 'limit=250';
      const url = `https://${cred.domain}/admin/api/${SHOPIFY_API_VER}/customers.json?${qs}`;
      let res = await fetch(url, {
        headers: {
          'X-Shopify-Access-Token': cred.token,
          'Accept': 'application/json'
        },
        signal: AbortSignal.timeout(25000)
      });
      if (res.status === 429) {
        const retrySec = Math.min(5, Number(res.headers.get('retry-after')) || 2);
        await new Promise(r => setTimeout(r, retrySec * 1000));
        res = await fetch(url, {
          headers: { 'X-Shopify-Access-Token': cred.token, 'Accept': 'application/json' },
          signal: AbortSignal.timeout(25000)
        });
      }
      const rawText = await res.text();
      let json = {};
      try { json = rawText ? JSON.parse(rawText) : {}; } catch (e) { /* ignore */ }
      if (!res.ok) {
        const detail = json.errors ? (typeof json.errors === 'string' ? json.errors : JSON.stringify(json.errors)) : rawText.slice(0, 200);
        throw new Error(`Shopify returned HTTP ${res.status}: ${detail || 'request failed'}`);
      }
      const batch = Array.isArray(json.customers) ? json.customers : [];
      for (const c of batch) all.push(normalizeShopifyCustomer(c, cred.currency || ''));
      const next = nextPageInfoFromLink(res.headers.get('link'));
      if (!next || !batch.length) break;
      pageInfo = next;
      const limitHdr = res.headers.get('x-shopify-shop-api-call-limit') || '';
      const parts = limitHdr.split('/');
      if (parts.length === 2 && Number(parts[0]) >= Number(parts[1]) - 5) {
        await new Promise(r => setTimeout(r, 500));
      }
    }
    return all;
  }

  function customerStats(list) {
    const arr = Array.isArray(list) ? list : [];
    let totalSpent = 0;
    let totalOrders = 0;
    let withInteractions = 0;
    let manualCount = 0;
    for (const c of arr) {
      totalSpent += Number(c.totalSpent) || 0;
      totalOrders += Number(c.ordersCount) || 0;
      if ((c.interactions && c.interactions.length) || (c.interactionStatus && c.interactionStatus !== 'new')) withInteractions++;
      if (c.source === 'manual') manualCount++;
    }
    return {
      total: arr.length,
      totalOrders,
      totalSpent: totalSpent.toFixed(2),
      withInteractions,
      manualCount
    };
  }

  app.get(api + '/customers', async (req, res) => {
    try {
      const key = sstr((req.query || {}).key, 200).trim().toLowerCase();
      if (!key) return bad(res, 'Website key is required.');
      const seoSites = await readSeoSites(db);
      const seoSite = seoSites[key] || null;
      const cred = await resolveShopifyCreds(key, seoSite);
      const stored = readSiteCustomers(key);
      res.json({
        ok: true,
        siteKey: key,
        connected: !!cred,
        shopDomain: (cred && cred.domain) || stored.shopDomain || '',
        currency: (cred && cred.currency) || stored.currency || '',
        lastFetchedAt: stored.lastFetchedAt || 0,
        customers: stored.customers || [],
        stats: customerStats(stored.customers || [])
      });
    } catch (e) {
      console.error('[WORKSHOP] get customers failed:', e.message);
      bad(res, e.message);
    }
  });

  app.post(api + '/customers/fetch', async (req, res) => {
    try {
      const key = sstr((req.body || {}).key, 200).trim().toLowerCase();
      if (!key) return bad(res, 'Website key is required.');
      const seoSites = await readSeoSites(db);
      const seoSite = seoSites[key] || null;
      const cred = await resolveShopifyCreds(key, seoSite);
      if (!cred) {
        return bad(res, 'No Shopify Admin API credentials found for ' + key + '. Add the Shopify token in the Workshop or configure SHOPIFY_STORES on the server.');
      }
      const fetched = await shopifyFetchAllCustomers(cred);
      const prev = readSiteCustomers(key);
      const prevByShopify = new Map();
      const preservedOthers = [];
      for (const old of (prev.customers || [])) {
        if (old.source === 'friend' || !old.shopifyId) preservedOthers.push(old);
        else prevByShopify.set(String(old.shopifyId), old);
      }
      const mergedShopify = fetched.map((c) => {
        const old = prevByShopify.get(String(c.shopifyId));
        if (!old) return c;
        return {
          ...c,
          interactionStatus: old.interactionStatus || 'new',
          lastInteractionAt: old.lastInteractionAt || 0,
          interactions: Array.isArray(old.interactions) ? old.interactions : []
        };
      });
      const merged = [...preservedOthers, ...mergedShopify];
      const payload = {
        siteKey: key,
        shopDomain: cred.domain,
        currency: cred.currency || prev.currency || (mergedShopify[0] && mergedShopify[0].currency) || '',
        lastFetchedAt: Date.now(),
        customers: merged
      };
      writeSiteCustomers(key, payload);
      res.json({
        ok: true,
        fetched: fetched.length,
        ...payload,
        stats: customerStats(merged)
      });
    } catch (e) {
      console.error('[WORKSHOP] fetch customers failed:', e.message);
      bad(res, e.message);
    }
  });

  app.post(api + '/customers/fetch-friend', async (req, res) => {
    try {
      const b = req.body || {};
      const key = sstr(b.key, 200).trim().toLowerCase();
      const rawFriendUrl = sstr(b.friendUrl, 300).trim();
      const rawFriendDomain = sstr(b.friendDomain, 200).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/+$/, '');
      const friendToken = sstr(b.friendToken, 500).trim();

      if (!key) return bad(res, 'Website key is required.');
      if (!rawFriendUrl) return bad(res, 'Enter the friend\'s website address (for example: www.colorshow.pk).');

      const validatedUrl = await assertPublicUrl(rawFriendUrl);
      const friendHost = new URL(validatedUrl).hostname.toLowerCase();
      const bareFriend = friendHost.replace(/^www\./, '');

      const seoSites = await readSeoSites(db);
      const seoFriend = seoSites[friendHost] || seoSites[bareFriend] || null;

      let cred = null;
      if (friendToken) {
        let domain = rawFriendDomain;
        if (domain && (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(domain) || isPrivateIp(domain))) {
          return bad(res, 'The .myshopify.com domain "' + domain + '" does not look valid (leave it blank to auto-detect, or enter e.g. storename.myshopify.com).');
        }
        if (!domain) {
          try {
            const probe = await safeGet(validatedUrl, { maxHops: 2, timeout: 9000 });
            const m = String(probe.body || '').match(/Shopify\.shop\s*=\s*["']([a-z0-9-]+\.myshopify\.com)["']/i)
              || String(probe.body || '').match(/([a-z0-9-]+\.myshopify\.com)/i);
            if (m) domain = m[1].toLowerCase();
          } catch (e) { /* fallback to bareFriend */ }
        }
        cred = { key: bareFriend, domain: domain || bareFriend, token: friendToken, currency: '' };
      } else {
        cred = await resolveShopifyCreds(friendHost, seoFriend);
        if (!cred && bareFriend !== friendHost) {
          cred = await resolveShopifyCreds(bareFriend, seoFriend);
        }
      }

      if (!cred) {
        return res.status(400).json({
          ok: false,
          needsCredentials: true,
          friendSite: bareFriend,
          error: 'No Shopify Admin API token is saved for ' + bareFriend + ' yet. Please paste your friend\'s Shopify Admin API access token (shpat_...) to fetch customer details.'
        });
      }

      const fetched = await shopifyFetchAllCustomers(cred);
      const prev = readSiteCustomers(key);
      const prevFriendById = new Map();
      const others = [];
      for (const old of (prev.customers || [])) {
        if (old.source === 'friend' && old.friendSite === bareFriend && old.shopifyId) {
          prevFriendById.set(String(old.shopifyId), old);
        } else {
          others.push(old);
        }
      }

      const friendCustomers = fetched.map((c) => {
        const old = prevFriendById.get(String(c.shopifyId));
        return {
          ...c,
          id: 'friend_' + bareFriend + '_' + String(c.shopifyId),
          source: 'friend',
          friendSite: bareFriend,
          interactionStatus: (old && old.interactionStatus) || 'new',
          lastInteractionAt: (old && old.lastInteractionAt) || 0,
          interactions: (old && Array.isArray(old.interactions)) ? old.interactions : []
        };
      });

      const merged = [...friendCustomers, ...others];
      const payload = {
        siteKey: key,
        shopDomain: prev.shopDomain || '',
        currency: prev.currency || '',
        lastFetchedAt: prev.lastFetchedAt || 0,
        customers: merged
      };
      writeSiteCustomers(key, payload);
      res.json({
        ok: true,
        fetched: friendCustomers.length,
        friendSite: bareFriend,
        friendShopDomain: cred.domain,
        ...payload,
        stats: customerStats(merged)
      });
    } catch (e) {
      console.error('[WORKSHOP] fetch friend customers failed:', e.message);
      bad(res, e.message);
    }
  });

  app.post(api + '/customers/add', async (req, res) => {
    try {
      const b = req.body || {};
      const key = sstr(b.key, 200).trim().toLowerCase();
      if (!key) return bad(res, 'Website key is required.');
      const firstName = sstr(b.firstName, 100).trim();
      const lastName = sstr(b.lastName, 100).trim();
      if (!firstName) return bad(res, 'First name is required.');

      const email = sstr(b.email, 200).trim();
      const phone = sstr(b.phone, 60).trim();
      const city = sstr(b.city, 100).trim();
      const province = sstr(b.province, 100).trim();
      const country = sstr(b.country, 100).trim();
      const address1 = sstr(b.address1, 200).trim();
      const tags = sstr(b.tags, 400).trim();
      const note = sstr(b.note, 1000).trim();
      const interactionStatus = ['new', 'contacted', 'follow-up', 'vip', 'resolved'].includes(b.interactionStatus)
        ? b.interactionStatus : 'new';
      const initialInteraction = sstr(b.initialInteraction, 600).trim();

      const seoSites = await readSeoSites(db);
      const seoSite = seoSites[key] || null;
      const cred = await resolveShopifyCreds(key, seoSite);

      let shopifySynced = false;
      let shopifyError = '';
      let customerRecord = null;

      if (b.syncToShopify !== false && cred) {
        try {
          const shopifyBody = {
            customer: {
              first_name: firstName,
              last_name: lastName,
              email: email || undefined,
              phone: phone || undefined,
              note: note || undefined,
              tags: tags || undefined,
              verified_email: !!email,
              addresses: (city || country || address1 || province)
                ? [{ address1, city, province, country, phone: phone || undefined, default: true }]
                : undefined
            }
          };
          const sRes = await fetch(`https://${cred.domain}/admin/api/${SHOPIFY_API_VER}/customers.json`, {
            method: 'POST',
            headers: {
              'X-Shopify-Access-Token': cred.token,
              'Content-Type': 'application/json',
              'Accept': 'application/json'
            },
            body: JSON.stringify(shopifyBody),
            signal: AbortSignal.timeout(20000)
          });
          const sText = await sRes.text();
          let sJson = {};
          try { sJson = sText ? JSON.parse(sText) : {}; } catch (e) { /* ignore */ }
          if (!sRes.ok || !sJson.customer) {
            const detail = sJson.errors ? (typeof sJson.errors === 'string' ? sJson.errors : JSON.stringify(sJson.errors)) : sText.slice(0, 200);
            throw new Error(detail || ('Shopify returned HTTP ' + sRes.status));
          }
          shopifySynced = true;
          customerRecord = normalizeShopifyCustomer(sJson.customer, cred.currency || '');
          customerRecord.interactionStatus = interactionStatus;
        } catch (e) {
          if (b.syncToShopify === true) {
            return bad(res, 'Could not add customer to Shopify: ' + e.message);
          }
          shopifyError = e.message;
        }
      } else if (b.syncToShopify === true && !cred) {
        return bad(res, 'Shopify credentials are not configured for ' + key + '.');
      }

      if (!customerRecord) {
        const nowIso = new Date().toISOString();
        customerRecord = {
          id: 'manual_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'),
          shopifyId: '',
          source: 'manual',
          firstName,
          lastName,
          name: [firstName, lastName].filter(Boolean).join(' '),
          email,
          phone,
          city,
          province,
          country,
          address1,
          zip: '',
          ordersCount: 0,
          totalSpent: '0.00',
          currency: (cred && cred.currency) || '',
          lastOrderId: '',
          lastOrderName: '',
          state: 'manual',
          verifiedEmail: false,
          emailMarketing: '',
          smsMarketing: '',
          tags,
          note,
          createdAt: nowIso,
          updatedAt: nowIso,
          interactionStatus,
          lastInteractionAt: 0,
          interactions: []
        };
      }

      if (initialInteraction) {
        const now = Date.now();
        customerRecord.lastInteractionAt = now;
        customerRecord.interactions = [{
          id: 'ix_' + now + '_' + crypto.randomBytes(2).toString('hex'),
          at: now,
          channel: sstr(b.interactionChannel || 'note', 30) || 'note',
          summary: initialInteraction,
          status: interactionStatus,
          by: sstr(b.by || 'Workshop', 60)
        }];
      }

      const prev = readSiteCustomers(key);
      const nextCustomers = [customerRecord, ...(prev.customers || [])];
      const payload = {
        siteKey: key,
        shopDomain: (cred && cred.domain) || prev.shopDomain || '',
        currency: (cred && cred.currency) || prev.currency || '',
        lastFetchedAt: prev.lastFetchedAt || 0,
        customers: nextCustomers
      };
      writeSiteCustomers(key, payload);
      res.json({
        ok: true,
        customer: customerRecord,
        shopifySynced,
        shopifyError,
        ...payload,
        stats: customerStats(nextCustomers)
      });
    } catch (e) {
      console.error('[WORKSHOP] add customer failed:', e.message);
      bad(res, e.message);
    }
  });

  app.post(api + '/customers/interaction', async (req, res) => {
    try {
      const b = req.body || {};
      const key = sstr(b.key, 200).trim().toLowerCase();
      const customerId = sstr(b.customerId, 120).trim();
      const summary = sstr(b.summary, 1000).trim();
      const channel = sstr(b.channel || 'note', 30).trim() || 'note';
      const status = ['new', 'contacted', 'follow-up', 'vip', 'resolved'].includes(b.status) ? b.status : '';
      if (!key || !customerId) return bad(res, 'Website key and customerId are required.');
      if (!summary && !status) return bad(res, 'Enter an interaction note or choose a status.');

      const prev = readSiteCustomers(key);
      const list = prev.customers || [];
      const idx = list.findIndex(c => String(c.id) === customerId);
      if (idx === -1) return bad(res, 'Customer not found.');

      const cust = { ...list[idx] };
      const now = Date.now();
      if (status) cust.interactionStatus = status;
      if (summary) {
        const entry = {
          id: 'ix_' + now + '_' + crypto.randomBytes(2).toString('hex'),
          at: now,
          channel,
          summary,
          status: cust.interactionStatus || 'new',
          by: sstr(b.by || 'Workshop', 60)
        };
        cust.interactions = [entry, ...(Array.isArray(cust.interactions) ? cust.interactions : [])].slice(0, 100);
        cust.lastInteractionAt = now;
      }
      list[idx] = cust;
      const payload = { ...prev, customers: list };
      writeSiteCustomers(key, payload);
      res.json({ ok: true, customer: cust, stats: customerStats(list) });
    } catch (e) {
      console.error('[WORKSHOP] customer interaction failed:', e.message);
      bad(res, e.message);
    }
  });

  // ---------------- Google Business Profile (per-site: Buffer / Make.com / Direct API) ----------------
  app.post(api + '/gbp/config', async (req, res) => {
    try {
      const b = req.body || {};
      const key = sstr(b.key, 200).trim().toLowerCase();
      if (!key) return bad(res, 'Website key is required.');

      const mode = ['buffer', 'make', 'direct'].includes(b.mode) ? b.mode : 'buffer';
      const patch = { gbpMode: mode, updatedAt: Date.now() };

      const plain = {
        gbpBufferChannelId: 120,
        gbpMakeLocationId: 120,
        gbpDirectAccountId: 120,
        gbpDirectLocationId: 120,
        gbpDirectClientId: 200
      };
      for (const [field, maxLen] of Object.entries(plain)) {
        if (b[field] !== undefined && b[field] !== null) {
          patch[field] = sstr(b[field], maxLen).trim();
        }
      }

      const secrets = {
        gbpBufferToken: 500,
        gbpMakeWebhookUrl: 500,
        gbpDirectClientSecret: 500,
        gbpDirectRefreshToken: 1000
      };
      const clearSet = new Set(Array.isArray(b.clearSecrets) ? b.clearSecrets : []);
      for (const [field, maxLen] of Object.entries(secrets)) {
        if (clearSet.has(field)) {
          patch[field] = '';
        } else if (typeof b[field] === 'string' && b[field].trim()) {
          patch[field] = sstr(b[field], maxLen).trim();
        }
      }

      await setDoc(doc(db, 'appData', SEO), { sites: { [key]: patch }, updatedAt: Date.now() }, { merge: true });
      res.json({ ok: true, key, mode });
    } catch (e) {
      console.error('[WORKSHOP] gbp config failed:', e.message);
      bad(res, e.message);
    }
  });

  app.post(api + '/gbp/upload', async (req, res) => {
    try {
      const b = req.body || {};
      const key = sstr(b.key || 'site', 80).toLowerCase().replace(/[^a-z0-9.-]/g, '_') || 'site';
      const dataUrl = String(b.dataUrl || '');
      const m = dataUrl.match(/^data:image\/(jpeg|jpg|png);base64,([A-Za-z0-9+/=]+)$/i);
      if (!m) return bad(res, 'Only JPG or PNG images are supported.');
      const ext = m[1].toLowerCase() === 'png' ? 'png' : 'jpg';
      const buf = Buffer.from(m[2], 'base64');
      if (!buf.length || buf.length > 8 * 1024 * 1024) return bad(res, 'Image must be between 1 byte and 8 MB.');

      const dir = path.join(process.cwd(), 'public', 'gbp-uploads');
      fs.mkdirSync(dir, { recursive: true });
      const fname = `${key}_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.${ext}`;
      fs.writeFileSync(path.join(dir, fname), buf);

      const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
      const host = String(req.headers['x-forwarded-host'] || req.get('host') || '').split(',')[0].trim();
      const url = host ? `${proto}://${host}/gbp-uploads/${fname}` : `/gbp-uploads/${fname}`;
      res.json({ ok: true, url, bytes: buf.length });
    } catch (e) {
      console.error('[WORKSHOP] gbp upload failed:', e.message);
      bad(res, e.message);
    }
  });

  app.post(api + '/gbp/post', async (req, res) => {
    try {
      const b = req.body || {};
      const key = sstr(b.key, 200).trim().toLowerCase();
      if (!key) return bad(res, 'Website key is required.');

      const summary = sstr(b.summary, 1500).trim();
      if (!summary) return bad(res, 'Post text is required.');

      const topicType = ['STANDARD', 'OFFER', 'EVENT'].includes(b.topicType) ? b.topicType : 'STANDARD';
      const ctaType = ['LEARN_MORE', 'CALL', 'ORDER', 'BOOK', 'SIGN_UP', 'SHOP', ''].includes(b.ctaType) ? b.ctaType : '';
      const ctaUrl = sstr(b.ctaUrl, 400).trim();
      const imageUrl = sstr(b.imageUrl, 500).trim();

      const seoSites = await readSeoSites(db);
      const site = seoSites[key] || {};
      const siteEnv = {};
      for (const l of String(site.envVars || '').split(/\r?\n/)) {
        const t = l.trim();
        if (!t || t.startsWith('#') || !t.includes('=')) continue;
        const idx = t.indexOf('=');
        const ek = t.slice(0, idx).trim();
        if (ek) siteEnv[ek] = t.slice(idx + 1).trim();
      }
      const mode = ['buffer', 'make', 'direct'].includes(b.mode) ? b.mode : (['buffer', 'make', 'direct'].includes(site.gbpMode) ? site.gbpMode : 'buffer');
      const siteUrl = sstr(site.url || ('https://' + key), 300);

      let externalId = '';
      let externalUrl = '';

      if (mode === 'buffer') {
        const token = sstr(site.gbpBufferToken || siteEnv.BUFFER_API_KEY, 500).trim() || String(process.env.BUFFER_API_KEY || '').trim();
        const channelId = sstr(site.gbpBufferChannelId || siteEnv.BUFFER_CHANNEL_ID, 120).trim();
        if (!token) return bad(res, 'Buffer API key is not configured. Add it in the Buffer tab or set BUFFER_API_KEY on the server.');
        if (!channelId) return bad(res, 'Buffer Channel ID is required for this website.');

        const assets = [];
        if (imageUrl) {
          const orgRes = await axios.post('https://api.buffer.com', {
            query: '{ account { organizations { id } } }'
          }, {
            headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
            timeout: 15000,
            validateStatus: () => true
          });
          const orgId = orgRes.data && orgRes.data.data && orgRes.data.data.account && orgRes.data.data.account.organizations && orgRes.data.data.account.organizations[0] && orgRes.data.data.account.organizations[0].id;
          if (!orgId) return bad(res, 'Could not resolve Buffer organization ID for image upload.');

          const imgRes = await axios.get(imageUrl, { responseType: 'arraybuffer', timeout: 20000, validateStatus: () => true });
          if (imgRes.status >= 400 || !imgRes.data) return bad(res, 'Could not fetch image URL for Buffer upload (HTTP ' + imgRes.status + ').');
          const imgBuf = Buffer.from(imgRes.data);
          const mime = String((imgRes.headers && imgRes.headers['content-type']) || 'image/jpeg').split(';')[0].trim() || 'image/jpeg';
          const fname = imageUrl.toLowerCase().endsWith('.png') ? 'post.png' : 'post.jpg';
          const b64 = (v) => Buffer.from(String(v)).toString('base64');
          const uploadMeta = `filename ${b64(fname)},organizationId ${b64(orgId)},filetype ${b64(mime)}`;

          const tusCreate = await axios.post('https://uploads.buffer.com/uploads', null, {
            headers: {
              Authorization: 'Bearer ' + token,
              'Tus-Resumable': '1.0.0',
              'Upload-Length': String(imgBuf.length),
              'Upload-Metadata': uploadMeta
            },
            timeout: 20000,
            validateStatus: () => true
          });
          const loc = tusCreate.headers && tusCreate.headers.location;
          if (tusCreate.status >= 400 || !loc) {
            return bad(res, 'Buffer media upload init failed (HTTP ' + tusCreate.status + ').');
          }
          const uploadUrl = loc.startsWith('http') ? loc : ('https://uploads.buffer.com' + loc);
          const tusPatch = await axios.patch(uploadUrl, imgBuf, {
            headers: {
              Authorization: 'Bearer ' + token,
              'Tus-Resumable': '1.0.0',
              'Content-Type': 'application/offset+octet-stream',
              'Upload-Offset': '0'
            },
            timeout: 30000,
            validateStatus: () => true
          });
          const assetId = tusPatch.data && tusPatch.data.id;
          if (tusPatch.status >= 400 || !assetId) {
            return bad(res, 'Buffer media upload failed (HTTP ' + tusPatch.status + ').');
          }
          assets.push({ image: { id: assetId } });
        }

        const gType = topicType === 'OFFER' ? 'offer' : (topicType === 'EVENT' ? 'event' : 'whats_new');
        const googleMeta = { type: gType };
        if (gType === 'whats_new' && ctaType) {
          const ctaMap = { LEARN_MORE: 'learn_more', CALL: 'call', ORDER: 'order', BOOK: 'book', SIGN_UP: 'signup', SHOP: 'shop' };
          googleMeta.detailsWhatsNew = { button: ctaMap[ctaType] || 'learn_more' };
          if (ctaType !== 'CALL' && (ctaUrl || siteUrl)) googleMeta.detailsWhatsNew.link = ctaUrl || siteUrl;
        } else if (gType === 'offer') {
          googleMeta.detailsOffer = { title: summary.slice(0, 58) };
          if (ctaUrl || siteUrl) googleMeta.detailsOffer.link = ctaUrl || siteUrl;
        } else if (gType === 'event') {
          googleMeta.detailsEvent = { title: summary.slice(0, 58) };
        }

        const input = {
          channelId,
          text: summary,
          schedulingType: 'automatic',
          mode: 'shareNow',
          needsApproval: false,
          assets,
          metadata: { google: googleMeta }
        };

        const gql = 'mutation CreatePost($input: CreatePostInput!) { createPost(input: $input) { ... on PostActionSuccess { post { id status } } ... on MutationError { message } } }';
        const r = await axios.post('https://api.buffer.com', { query: gql, variables: { input } }, {
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          timeout: 20000,
          validateStatus: () => true
        });
        if (r.status >= 400 || (r.data && r.data.errors && r.data.errors.length)) {
          const errMsg = (r.data && r.data.errors && r.data.errors[0] && r.data.errors[0].message) || ('Buffer HTTP ' + r.status);
          return bad(res, 'Buffer error: ' + errMsg);
        }
        const cp = r.data && r.data.data && r.data.data.createPost;
        if (cp && cp.message) return bad(res, 'Buffer error: ' + cp.message);
        externalId = (cp && cp.post && cp.post.id) ? String(cp.post.id) : '';
      } else if (mode === 'make') {
        const webhookUrl = sstr(site.gbpMakeWebhookUrl, 500).trim() || String(process.env.MAKE_GBP_WEBHOOK_URL || '').trim();
        if (!webhookUrl) return bad(res, 'Make.com Webhook URL is not configured. Paste it in the Make.com tab or set MAKE_GBP_WEBHOOK_URL on the server.');
        const payload = {
          siteKey: key,
          siteUrl,
          locationId: sstr(site.gbpMakeLocationId, 120).trim(),
          summary,
          topicType,
          ctaType,
          ctaUrl: ctaType === 'CALL' ? '' : (ctaUrl || siteUrl),
          imageUrl,
          postedAt: new Date().toISOString()
        };
        const r = await axios.post(webhookUrl, payload, { timeout: 20000, validateStatus: () => true });
        if (r.status >= 400) return bad(res, 'Make.com webhook returned HTTP ' + r.status);
        externalId = (r.data && (r.data.id || r.data.postId)) ? String(r.data.id || r.data.postId) : 'webhook-accepted';
      } else {
        const clientId = sstr(site.gbpDirectClientId, 200).trim() || String(process.env.GBP_CLIENT_ID || '').trim();
        const clientSecret = sstr(site.gbpDirectClientSecret, 500).trim() || String(process.env.GBP_CLIENT_SECRET || '').trim();
        const refreshToken = sstr(site.gbpDirectRefreshToken, 1000).trim() || String(process.env.GBP_REFRESH_TOKEN || '').trim();
        const rawAcct = sstr(site.gbpDirectAccountId, 120).trim();
        const rawLoc = sstr(site.gbpDirectLocationId, 120).trim();
        if (!clientId || !clientSecret || !refreshToken) {
          return bad(res, 'Direct GBP API OAuth credentials (Client ID, Client Secret, Refresh Token) are missing.');
        }
        if (!rawAcct || !rawLoc) {
          return bad(res, 'Direct GBP Account ID and Location ID are required.');
        }
        const tokRes = await axios.post('https://oauth2.googleapis.com/token', new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          refresh_token: refreshToken,
          grant_type: 'refresh_token'
        }).toString(), {
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          timeout: 15000,
          validateStatus: () => true
        });
        if (tokRes.status >= 400 || !tokRes.data || !tokRes.data.access_token) {
          const e = (tokRes.data && (tokRes.data.error_description || tokRes.data.error)) || ('HTTP ' + tokRes.status);
          return bad(res, 'Google OAuth refresh failed: ' + e);
        }
        const acct = rawAcct.startsWith('accounts/') ? rawAcct : ('accounts/' + rawAcct);
        const loc = rawLoc.startsWith('locations/') ? rawLoc : ('locations/' + rawLoc);
        const body = { languageCode: 'en', summary, topicType };
        if (ctaType) {
          body.callToAction = { actionType: ctaType };
          if (ctaType !== 'CALL' && (ctaUrl || siteUrl)) body.callToAction.url = ctaUrl || siteUrl;
        }
        if (imageUrl) body.media = [{ mediaFormat: 'PHOTO', sourceUrl: imageUrl }];

        const postRes = await axios.post(
          `https://mybusiness.googleapis.com/v4/${acct}/${loc}/localPosts`,
          body,
          {
            headers: { Authorization: 'Bearer ' + tokRes.data.access_token, 'Content-Type': 'application/json' },
            timeout: 20000,
            validateStatus: () => true
          }
        );
        if (postRes.status >= 400) {
          const errMsg = (postRes.data && postRes.data.error && postRes.data.error.message) || ('GBP API HTTP ' + postRes.status);
          return bad(res, 'Google Business Profile API error: ' + errMsg);
        }
        externalId = (postRes.data && postRes.data.name) ? String(postRes.data.name) : '';
        externalUrl = (postRes.data && postRes.data.searchUrl) ? String(postRes.data.searchUrl) : '';
      }

      const entry = {
        id: 'gbp_' + Date.now() + '_' + crypto.randomBytes(2).toString('hex'),
        at: Date.now(),
        mode,
        topicType,
        summary: summary.slice(0, 220),
        externalId,
        externalUrl
      };
      const prevPosts = Array.isArray(site.gbpPosts) ? site.gbpPosts : [];
      const nextPosts = [entry, ...prevPosts].slice(0, 10);
      await setDoc(doc(db, 'appData', SEO), { sites: { [key]: { gbpPosts: nextPosts, gbpMode: mode, updatedAt: Date.now() } }, updatedAt: Date.now() }, { merge: true });

      res.json({ ok: true, post: entry, posts: nextPosts, message: 'Published via ' + mode });
    } catch (e) {
      console.error('[WORKSHOP] gbp post failed:', e.message);
      bad(res, e.message);
    }
  });

    // --------------------------------------------------- Cloudflare Account & .env
  const CF_ENV_PATH = path.resolve('.env');
  const CF_ENV_KEYS = [
    'CLOUDFLARE_ACCOUNT_EMAIL',
    'CLOUDFLARE_ACCOUNT_ID',
    'CLOUDFLARE_D1_ALSHAAB_MAIL_ID',
    'CLOUDFLARE_MAIL_WORKER_URL',
    'CLOUDFLARE_API_TOKEN',
    'RESEND_API_KEY'
  ];

  function readServerEnvMap() {
    const out = {};
    try {
      if (fs.existsSync(CF_ENV_PATH)) {
        for (const line of fs.readFileSync(CF_ENV_PATH, 'utf8').split(/\r?\n/)) {
          const t = line.trim();
          if (!t || t.startsWith('#') || !t.includes('=')) continue;
          const i = t.indexOf('=');
          const k = t.slice(0, i).trim();
          if (k) out[k] = t.slice(i + 1).trim();
        }
      }
    } catch (e) {}
    return out;
  }

  function upsertServerEnv(updates) {
    let lines = [];
    try {
      if (fs.existsSync(CF_ENV_PATH)) lines = fs.readFileSync(CF_ENV_PATH, 'utf8').split(/\r?\n/);
    } catch (e) { lines = []; }
    const seen = new Set();
    const next = lines.map(line => {
      const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=/);
      if (m && Object.prototype.hasOwnProperty.call(updates, m[1])) {
        seen.add(m[1]);
        return m[1] + '=' + updates[m[1]];
      }
      return line;
    });
    for (const [k, v] of Object.entries(updates)) {
      if (!seen.has(k)) next.push(k + '=' + v);
    }
    fs.writeFileSync(CF_ENV_PATH, next.join('\n').replace(/\n+$/, '\n'), 'utf8');
  }

  app.get(api + '/cloudflare/env', async (req, res) => {
    try {
      const fileEnv = readServerEnvMap();
      const val = (k, defVal) => sstr(process.env[k] || fileEnv[k] || defVal || '', 300);
      res.json({
        ok: true,
        accountEmail: val('CLOUDFLARE_ACCOUNT_EMAIL', 'nadeemalsaham@gmail.com'),
        accountId: val('CLOUDFLARE_ACCOUNT_ID', '144268d1b30451db0b96535fa260c646'),
        d1MailId: val('CLOUDFLARE_D1_ALSHAAB_MAIL_ID', '5eb68c60-73ec-4d9c-a0fd-9e6ec5103ee0'),
        mailWorkerUrl: val('CLOUDFLARE_MAIL_WORKER_URL', 'https://alshaab-mail.nadeemalsaham.workers.dev'),
        hasCfApiToken: !!(process.env.CLOUDFLARE_API_TOKEN || fileEnv.CLOUDFLARE_API_TOKEN),
        hasResendApiKey: !!(process.env.RESEND_API_KEY || fileEnv.RESEND_API_KEY),
        envKeys: CF_ENV_KEYS
      });
    } catch (e) { bad(res, e.message); }
  });

  app.post(api + '/cloudflare/env', async (req, res) => {
    try {
      const b = req.body || {};
      const updates = {};
      const plain = {
        CLOUDFLARE_ACCOUNT_EMAIL: sstr(b.accountEmail || 'nadeemalsaham@gmail.com', 160).trim(),
        CLOUDFLARE_ACCOUNT_ID: sstr(b.accountId || '144268d1b30451db0b96535fa260c646', 120).trim(),
        CLOUDFLARE_D1_ALSHAAB_MAIL_ID: sstr(b.d1MailId || '5eb68c60-73ec-4d9c-a0fd-9e6ec5103ee0', 120).trim(),
        CLOUDFLARE_MAIL_WORKER_URL: sstr(b.mailWorkerUrl || 'https://alshaab-mail.nadeemalsaham.workers.dev', 240).trim()
      };
      for (const [k, v] of Object.entries(plain)) {
        if (v) { updates[k] = v.replace(/[\r\n]/g, ''); process.env[k] = updates[k]; }
      }
      if (typeof b.cfApiToken === 'string' && b.cfApiToken.trim()) {
        updates.CLOUDFLARE_API_TOKEN = b.cfApiToken.trim().replace(/[\r\n]/g, '');
        process.env.CLOUDFLARE_API_TOKEN = updates.CLOUDFLARE_API_TOKEN;
      }
      if (typeof b.resendApiKey === 'string' && b.resendApiKey.trim()) {
        updates.RESEND_API_KEY = b.resendApiKey.trim().replace(/[\r\n]/g, '');
        process.env.RESEND_API_KEY = updates.RESEND_API_KEY;
      }
      upsertServerEnv(updates);
      res.json({
        ok: true,
        savedKeys: Object.keys(updates),
        hasCfApiToken: !!process.env.CLOUDFLARE_API_TOKEN,
        hasResendApiKey: !!process.env.RESEND_API_KEY
      });
    } catch (e) { bad(res, e.message); }
  });

  console.log('[WORKSHOP] 🏗️ Websites Workshop API registered (fail-closed admin guard)');
}

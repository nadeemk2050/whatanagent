// ============================================================================
// 📱 PER-WEBSITE PWA IDENTITY — contract test
// ============================================================================
//   node scripts/otaccount-pwa-test.mjs
//
// Proves the three parts that make "one phone, several OTACCOUNT apps" work:
//   1. each site gets a distinct manifest id / name / icon
//   2. the shell HTML is rewritten for ?site=… before the browser parses it
//   3. the name can be saved by the website owner and is then reflected live
// ============================================================================
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { buildManifest, pwaIconSvg, pwaProfile, pwaShortName } from '../pwaProfile.mjs';
import { injectOtaccountShell } from '../otaccountShell.mjs';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'otaccount-pwa-'));
process.env.OT_DATA_DIR = TMP;
delete process.env.OT_PWA_NAMES;

const results = [];
const check = (label, cond, extra) => results.push([!!cond, label, extra]);

// ---------------------------------------------------------------------------
// 1. names, ids and icons
// ---------------------------------------------------------------------------
check('brandspoint.ae is BRANDSACC', pwaShortName('brandspoint.ae', 'Brandspoint.ae') === 'BRANDSACC');
check('www is normalised', pwaShortName('www.brandspoint.ae', 'Brandspoint.ae') === 'BRANDSACC');
check('other sites derive a distinct name', pwaShortName('another.pk', 'Another Store') === 'ANOTHERSTORE', pwaShortName('another.pk', 'Another Store'));
check('a bare domain still yields a name', pwaShortName('newshop.com') === 'NEWSHOP');

process.env.OT_PWA_NAMES = 'another.pk=ANOTHERACC';
check('OT_PWA_NAMES overrides the derived name', pwaShortName('another.pk', 'Another Store') === 'ANOTHERACC');
delete process.env.OT_PWA_NAMES;

const brandspoint = pwaProfile({ site: 'brandspoint.ae', name: 'Brandspoint.ae', url: 'https://brandspoint.ae' });
const another = pwaProfile({ site: 'another.pk', name: 'Another Store', url: 'https://another.pk' });
const other = pwaProfile({ site: 'third.example', name: 'Third' });

check('manifest id is unique per site', brandspoint.id !== another.id && another.id !== other.id
  && brandspoint.id.includes('brandspoint.ae'), [brandspoint.id, another.id, other.id]);
check('start_url carries the site so the installed app opens the right shop',
  brandspoint.startUrl.includes('site=brandspoint.ae') && brandspoint.startUrl.includes('url=https%3A%2F%2Fbrandspoint.ae'), brandspoint.startUrl);
check('theme colours differ between sites', brandspoint.themeColor !== another.themeColor, [brandspoint.themeColor, another.themeColor]);

const manifest = buildManifest(brandspoint);
check('manifest short_name is the home-screen label', manifest.short_name === 'BRANDSACC'
  && manifest.name.includes('BRANDSACC') && manifest.name.includes('OTACCOUNTS'), manifest.name);
check('manifest declares svg icons served per site', manifest.icons.length >= 1
  && manifest.icons[0].src.startsWith('/api/ot/icon?site=brandspoint.ae'), manifest.icons);
check('manifest scope stays on /otaccount/', manifest.scope === '/otaccount/' && manifest.start_url.startsWith('/otaccount/'));

const firstIcon = pwaIconSvg(brandspoint, 512);
const secondIcon = pwaIconSvg(another, 512);
check('icon draws the short name', firstIcon.includes('>BRANDSACC<') && firstIcon.includes('OTACCOUNTS'));
check('icons are valid svg documents', firstIcon.startsWith('<svg') && firstIcon.trim().endsWith('</svg>'));
check('each site has its own icon colour', firstIcon !== secondIcon && firstIcon.includes('hsl('));

// ---------------------------------------------------------------------------
// 2. shell injection
// ---------------------------------------------------------------------------
const shell = `<!doctype html><html><head><title>OTACCOUNT — NADSTOCKAPP v2.1</title>
<link rel="manifest" href="/otaccount/manifest.webmanifest">
<meta name="theme-color" content="#ffffff"></head><body><div id="root"></div></body></html>`;
const injected = injectOtaccountShell(shell, brandspoint);
check('title becomes the site name', injected.includes('<title>BRANDSACC — OTACCOUNTS</title>'), injected.slice(0, 200));
check('manifest link points at the site profile', injected.includes('rel="manifest"')
  && injected.includes('/api/ot/manifest?site=brandspoint.ae') && !injected.includes('/otaccount/manifest.webmanifest'));
check('apple and application names are added', injected.includes('name="apple-mobile-web-app-title" content="BRANDSACC"')
  && injected.includes('name="application-name" content="BRANDSACC"'));
check('ios keeps a png touch icon', injected.includes('rel="apple-touch-icon" href="/otaccount/pwa-192x192.png"'));
check('react root survives injection', injected.includes('<div id="root"></div>') && injected.includes('<meta name="theme-color" content="hsl('));

const withoutManifest = injectOtaccountShell('<html><head><title>x</title></head><body></body></html>', brandspoint);
check('a missing manifest link is inserted', withoutManifest.includes('<link id="ot-manifest" rel="manifest"'));

// ---------------------------------------------------------------------------
// 3. live routes + owner-set name
// ---------------------------------------------------------------------------
const { registerOtAccountRoutes } = await import('../otaccount.mjs');

const app = express();
app.use(express.json());
registerOtAccountRoutes(app);
const BASE = await new Promise((resolve) => {
  globalThis.__pwaSrv = app.listen(0, () => resolve('http://127.0.0.1:' + globalThis.__pwaSrv.address().port));
});

const get = async (url) => {
  const response = await fetch(BASE + url, { signal: AbortSignal.timeout(5000) });
  return { status: response.status, type: response.headers.get('content-type') || '', text: await response.text() };
};
const post = async (url, body, token) => {
  const response = await fetch(BASE + url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { 'x-ot-token': token } : {}) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
  return { status: response.status, body: await response.json().catch(() => null) };
};

let r = await get('/api/ot/manifest?site=brandspoint.ae&name=Brandspoint.ae&url=https://brandspoint.ae');
const liveManifest = JSON.parse(r.text);
check('manifest route answers as a manifest', r.status === 200 && /manifest\+json/.test(r.type)
  && liveManifest.short_name === 'BRANDSACC', liveManifest);
check('manifest route keeps the site start_url', liveManifest.start_url.includes('site=brandspoint.ae'));

r = await get('/api/ot/icon?site=brandspoint.ae&size=192');
check('icon route answers with svg', r.status === 200 && /svg/.test(r.type) && r.text.includes('>BRANDSACC<'));

r = await get('/api/ot/manifest?site=!!bad!!');
check('a bad site is refused', r.status === 400);

r = await post('/api/ot/auth/anon?site=brandspoint.ae', {});
const shared = r.body.token;
r = await post('/api/ot/connectivity/pwa-name?site=brandspoint.ae', { name: 'BRANDSHOP' }, shared);
check('a shared session cannot rename the app', r.status === 403, r.body);

r = await post('/api/ot/auth/register?site=brandspoint.ae', { email: 'owner@example.com', password: 'secret1' });
const ownerToken = r.body.token;
r = await post('/api/ot/connectivity/pwa-name?site=brandspoint.ae', { name: 'BRANDSHOP' }, ownerToken);
check('the website owner can set the app name', r.status === 200 && r.body.pwaName === 'BRANDSHOP', r.body);

r = await get('/api/ot/manifest?site=brandspoint.ae&name=Brandspoint.ae&url=https://brandspoint.ae');
check('the saved name reaches the manifest', JSON.parse(r.text).short_name === 'BRANDSHOP', r.text.slice(0, 160));

r = await post('/api/ot/connectivity/pwa-name?site=brandspoint.ae', { name: 'x' }, ownerToken);
check('too-short names are rejected', r.status === 400);

r = await get('/api/ot/manifest?site=another.pk&name=Another.pk&url=https://another.pk');
check('a second shop gets a different identity', JSON.parse(r.text).id !== liveManifest.id
  && JSON.parse(r.text).short_name !== 'BRANDSHOP', JSON.parse(r.text).short_name);

// ---------------------------------------------------------------------------
console.log('\n' + '='.repeat(70));
let failed = 0;
for (const [ok, label, extra] of results) {
  if (!ok) { failed += 1; console.log('❌ ' + label + (extra === undefined ? '' : ' → ' + JSON.stringify(extra))); }
  else console.log('✅ ' + label);
}
console.log('='.repeat(70));
console.log(`${results.length - failed}/${results.length} checks passed`);
await new Promise((resolve) => globalThis.__pwaSrv.close(resolve));
process.exit(failed === 0 ? 0 : 1);

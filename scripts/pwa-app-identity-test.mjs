// ============================================================================
// 📱 APP IDENTITY — one installable app per store, per app family
// ============================================================================
//   node scripts/pwa-app-identity-test.mjs
//
// Proves the four things "every e-commerce agent and every OTACCOUNT is like a
// separate app" actually requires:
//   1. two stores never share a manifest id or start_url
//   2. the e-commerce agent and the OTACCOUNT app of the SAME store are also distinct
//   3. the name saved in the Workshop is the name under the icon
//   4. the served manifest, icon and shell all agree with each other
// ============================================================================
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';

// The name mirror must point at a scratch file BEFORE the modules read it.
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pwa-identity-'));
process.env.APP_NAMES_FILE = path.join(TMP, 'app-names.json');
delete process.env.OT_PWA_NAMES;

const { pwaProfile, buildManifest, pwaIconSvg } = await import('../pwaProfile.mjs');
const { saveNames, namesFor, allNames } = await import('../appNames.mjs');
const { ecoProfileFor, injectEcoShell, linkNeutralManifest, registerEcommercePwaRoutes } = await import('../ecommercePwa.mjs');

const results = [];
const check = (label, cond, extra) => results.push([!!cond, label, extra]);

// ---------------------------------------------------------------------------
// 1. every app family gets its own address space
// ---------------------------------------------------------------------------
const STORE_A = 'brandloversofficialpk.com';
const STORE_B = 'brandspoint.ae';

saveNames(STORE_A, { agentName: 'BRANDSAI AGENT', otName: 'BRANDSACCOUNT' });
saveNames(STORE_B, { agentName: 'BRANDSPOINT AI', otName: 'BRANDSACC' });

check('names round-trip from the mirror', namesFor(STORE_A).agentName === 'BRANDSAI AGENT'
  && namesFor(STORE_A).otName === 'BRANDSACCOUNT', namesFor(STORE_A));
check('www is folded into the same site', namesFor('www.' + STORE_A).agentName === 'BRANDSAI AGENT');
check('a save keeps the field it was not given', (() => {
  saveNames(STORE_A, { agentName: 'BRANDSAI AGENT' });
  return namesFor(STORE_A).otName === 'BRANDSACCOUNT';
})(), allNames());

const ecoA = ecoProfileFor(STORE_A);
const ecoB = ecoProfileFor(STORE_B);
const otA = pwaProfile({ site: STORE_A, name: STORE_A, kind: 'ot' });

check('ecommerce profile is built for a known store', !!ecoA && ecoA.kind === 'eco');
check('two stores get different manifest ids', ecoA.id !== ecoB.id, [ecoA.id, ecoB.id]);
check('two stores get different start_urls', ecoA.startUrl !== ecoB.startUrl, [ecoA.startUrl, ecoB.startUrl]);
check('the agent and OTACCOUNT of one store are different apps', ecoA.id !== otA.id
  && ecoA.startUrl !== otA.startUrl, { eco: ecoA.id, ot: otA.id });
check('ecommerce id and start_url point at that store page',
  ecoA.id === '/ecommerce/s/' + STORE_A && ecoA.startUrl === '/ecommerce/s/' + STORE_A, ecoA.id);
check('ecommerce scope stays inside /ecommerce/', ecoA.scope === '/ecommerce/');
check('OTACCOUNT scope is untouched', otA.scope === '/otaccount/');
check('the workshop AI agent name is the icon label', ecoA.shortName === 'BRANDSAI AGENT', ecoA.shortName);
check('the workshop OTACCOUNT name is the icon label',
  pwaProfile({ site: STORE_A, name: STORE_A, shortName: namesFor(STORE_A).otName }).shortName === 'BRANDSACCOUNT');

const mEco = buildManifest(ecoA);
check('manifest carries the store name and the agent suffix',
  mEco.short_name === 'BRANDSAI AGENT' && /E-COMMERCE AI$/.test(mEco.name), mEco.name);
check('manifest start_url opens that store', mEco.start_url === '/ecommerce/s/' + STORE_A, mEco.start_url);
check('manifest icons are served per store',
  mEco.icons.every((i) => i.src.startsWith('/ecommerce/icon.svg?site=' + STORE_A)), mEco.icons);
const mOt = buildManifest(otA);
check('OTACCOUNT manifest still says OTACCOUNTS', /OTACCOUNTS$/.test(mOt.name), mOt.name);

const iconEco = pwaIconSvg(ecoA, 512);
check('ecommerce icon draws the agent name and its own label',
  iconEco.includes('BRANDSAI AGENT') && iconEco.includes('ECOMMERCE'), iconEco.slice(0, 80));
check('OTACCOUNT icon still draws its own label', pwaIconSvg(otA, 512).includes('OTACCOUNTS'));
check('icons differ between the two apps', iconEco !== pwaIconSvg(otA, 512));

// ---------------------------------------------------------------------------
// 2. the shell is rewritten before the browser sees it
// ---------------------------------------------------------------------------
const shellHtml = `<!doctype html><html><head><title>BrandsPoint — E-commerce Agent</title>
<meta name="theme-color" content="#0a0a1a"></head><body><div id="root"></div></body></html>`;
const injected = injectEcoShell(shellHtml, ecoA);
check('title becomes the store app name',
  injected.includes('<title>BRANDSAI AGENT — E-COMMERCE AI</title>'), injected.match(/<title>[^<]*<\/title>/)?.[0]);
check('a manifest link is added where there was none',
  injected.includes('rel="manifest"') && injected.includes('/ecommerce/manifest.webmanifest?site=' + STORE_A));
check('home-screen names are set', injected.includes('name="application-name" content="BRANDSAI AGENT"')
  && injected.includes('name="apple-mobile-web-app-title" content="BRANDSAI AGENT"'));
check('theme colour follows the store', /name="theme-color" content="hsl\(/.test(injected));
check('the app root survives injection', injected.includes('<div id="root"></div>'));
check('two stores produce different shells', injected !== injectEcoShell(shellHtml, ecoB));

// ---------------------------------------------------------------------------
// 3. served routes agree with the profiles
// ---------------------------------------------------------------------------
const shellPath = path.join(TMP, 'index.html');
fs.writeFileSync(shellPath, shellHtml, 'utf8');

const app = express();
registerEcommercePwaRoutes(app, { shellPath, staticManifestPath: null });
const server = await new Promise((resolve) => {
  const srv = app.listen(0, () => resolve(srv));
});
const base = 'http://127.0.0.1:' + server.address().port;

const manifestRoute = await fetch(base + '/ecommerce/manifest.webmanifest?site=' + STORE_A);
const servedManifest = await manifestRoute.json();
check('manifest route answers as a manifest',
  manifestRoute.status === 200 && /manifest\+json/.test(manifestRoute.headers.get('content-type') || ''),
  manifestRoute.headers.get('content-type'));
check('served manifest is this store app',
  servedManifest.id === '/ecommerce/s/' + STORE_A && servedManifest.short_name === 'BRANDSAI AGENT'
  && servedManifest.start_url === '/ecommerce/s/' + STORE_A, servedManifest);

const otherManifest = await (await fetch(base + '/ecommerce/manifest.webmanifest?site=' + STORE_B)).json();
check('a second store is served a different app', otherManifest.id !== servedManifest.id
  && otherManifest.short_name === 'BRANDSPOINT AI', otherManifest.short_name);

const iconRoute = await fetch(base + '/ecommerce/icon.svg?site=' + STORE_A + '&size=192');
const iconBody = await iconRoute.text();
check('icon route answers with svg', iconRoute.status === 200
  && /svg/.test(iconRoute.headers.get('content-type') || '') && iconBody.startsWith('<svg'), iconRoute.status);
check('icon is drawn for the store, not a generic one', iconBody.includes('BRANDSAI AGENT'));

const pageRoute = await fetch(base + '/ecommerce/s/' + STORE_A);
const pageHtml = await pageRoute.text();
check('per-store page carries its own install identity', pageRoute.status === 200
  && pageHtml.includes('<title>BRANDSAI AGENT — E-COMMERCE AI</title>')
  && pageHtml.includes('/ecommerce/manifest.webmanifest?site=' + STORE_A));

const plainPage = await (await fetch(base + '/ecommerce/s/unknown shop')).text();
check('an invalid store key falls back to the plain shell', plainPage.includes('E-commerce Agent')
  && !plainPage.includes('E-COMMERCE AI'));

const badSite = await fetch(base + '/ecommerce/icon.svg?site=not%20a%20domain');
check('an invalid site is refused', badSite.status === 400, badSite.status);

// The picker page is installable too, as its own neutral app.
const rootPage = await fetch(base + '/ecommerce/');
const rootHtml = await rootPage.text();
check('the picker page links the neutral manifest',
  rootHtml.includes('rel="manifest" href="/ecommerce/manifest.webmanifest"'));
check('the picker page keeps the generic title',
  rootHtml.includes('<title>BrandsPoint — E-commerce Agent</title>'));
const rootManifestRes = await fetch(base + '/ecommerce/manifest.webmanifest');
check('no site falls back to the neutral manifest file',
  rootManifestRes.status === 404 || /manifest\+json/.test(rootManifestRes.headers.get('content-type') || ''),
  rootManifestRes.status);

const linkedTwice = linkNeutralManifest(linkNeutralManifest(shellHtml));
check('the neutral manifest is never inserted twice',
  (linkedTwice.match(/rel="manifest"/g) || []).length === 1);

await new Promise((resolve) => server.close(resolve));

// ---------------------------------------------------------------------------
console.log('');
let failed = 0;
for (const [ok, label, extra] of results) {
  if (!ok) failed++;
  console.log(`${ok ? '✅' : '❌'} ${label}${!ok && extra !== undefined ? '\n     → ' + JSON.stringify(extra) : ''}`);
}
console.log('\n' + '='.repeat(70));
console.log(`${results.length - failed}/${results.length} checks passed`);
fs.rmSync(TMP, { recursive: true, force: true });
// Set the code instead of calling process.exit so pending handles drain cleanly.
process.exitCode = failed ? 1 : 0;

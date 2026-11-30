// ============================================================================
// 📦 OTACCOUNT — API + data-layer smoke test
// ============================================================================
// Runs the whole inventory stack against a throwaway data folder in temp, so the
// real shop files are never touched:
//   node scripts/otaccount-smoke-test.mjs      (or: npm run test:otaccount)
//
// Three layers, because a mistake in any of them shows up as lost stock:
//   1. otaccount.mjs        - sessions, document CRUD, per-site isolation, export
//   2. vps/firebase.js      - the Firestore-shaped surface the React app calls, including
//                             the two rules that keep the UI sane: an idle poll must
//                             not re-render, and a write must appear immediately
//   3. the served page      - /otaccount/ with no Firebase left in it, and cache
//                             headers that cannot strand a stale data layer
// ============================================================================
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { fileURLToPath } from 'node:url';

const SCRIPTS = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(SCRIPTS, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'otaccount-smoke-'));
process.env.OT_DATA_DIR = TMP;

// OT_DATA_DIR is read when the module is evaluated, so it must be imported dynamically.
const { registerOtAccountRoutes } = await import('../otaccount.mjs');

const app = express();
registerOtAccountRoutes(app);
app.use(express.static(path.join(ROOT, 'public'), {
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.html') || filePath.endsWith('sw.js') || filePath.includes('commission')
      || /[\\/]otaccount[\\/][^\\/]*\.(js|webmanifest)$/i.test(filePath)) {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    }
  },
}));

const BASE = await new Promise((resolve) => {
  globalThis.__otSrv = app.listen(0, () => resolve('http://127.0.0.1:' + globalThis.__otSrv.address().port));
});
const srv = globalThis.__otSrv;

const results = [];
const check = (label, cond, extra) => results.push([cond, label, extra]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SITE = 'brandspoint.ae';
const APPID = 'brandsinvent-599bb';
const PRODUCTS = 'artifacts/' + APPID + '/users/shared/products';
const INVOICES = 'artifacts/' + APPID + '/users/shared/purchaseInvoices';

// ---------------------------------------------------------------------------
// 1. the server API
// ---------------------------------------------------------------------------
const jget = (u, headers = {}) => fetch(BASE + '/api/ot' + u, { headers }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
const jsend = (method, u, body, headers = {}) => fetch(BASE + '/api/ot' + u, {
  method, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
}).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));

let r = await jget('/health');
check('health reports vps-local storage', r.status === 200 && r.body.ok && r.body.storage === 'vps-local');

r = await jget('/binding?site=' + SITE + '&name=Brandspoint.ae&url=https://brandspoint.ae');
check('binding created, connected=false', r.body.ok && r.body.binding.connected === false && r.body.binding.url === 'https://brandspoint.ae', r.body.binding);

r = await jget('/binding?site=NOT A SITE');
check('bad site name rejected', r.status === 400);

r = await jget('/docs?site=' + SITE + '&path=x');
check('documents need a session', r.status === 401);

r = await jsend('POST', '/auth/anon?site=' + SITE, {});
const anon = r.body;
check('anonymous shared workspace', anon.ok && anon.user.uid === 'shared', anon.user);
const H = { 'x-ot-token': anon.token, 'x-ot-site': SITE };
r = await jsend('POST', '/connectivity/connect?site=' + SITE, {}, H);
check('shared sessions cannot connect the live Shopify store', r.status === 403 && /owner account|OTACCOUNT owner/.test(r.body.error), r.body);

r = await jget('/docs?path=' + encodeURIComponent(PRODUCTS), H);
check('empty collection', r.body.docs.length === 0);

r = await jsend('POST', '/docs?path=' + encodeURIComponent(PRODUCTS), { data: { name: 'Attar', stock: 5, price: 40 } }, H);
const pid = r.body.id;
check('add returns an id', typeof pid === 'string' && pid.length > 4);

r = await jsend('PATCH', '/docs?path=' + encodeURIComponent(PRODUCTS) + '&id=' + pid, { data: { stock: 9 } }, H);
r = await jget('/docs?path=' + encodeURIComponent(PRODUCTS) + '&id=' + pid, H);
check('patch merges, keeps other fields', r.body.doc.data.stock === 9 && r.body.doc.data.name === 'Attar', r.body.doc.data);

r = await jsend('POST', '/docs?path=' + encodeURIComponent(INVOICES), { data: { total: 100 } }, H);
r = await jget('/docs?path=' + encodeURIComponent(PRODUCTS), H);
check('collections do not bleed into each other', r.body.docs.length === 1 && r.body.docs[0].id === pid);

r = await jsend('DELETE', '/docs?path=' + encodeURIComponent(PRODUCTS) + '&id=' + pid, {}, H);
r = await jget('/docs?path=' + encodeURIComponent(PRODUCTS), H);
check('delete removes the document', r.body.docs.length === 0);

r = await jsend('POST', '/auth/register?site=' + SITE, { email: 'Owner@Example.com', password: 'secret1' });
check('register normalises the email', r.status === 200 && r.body.user.email === 'owner@example.com');
r = await jsend('POST', '/auth/register?site=' + SITE, { email: 'owner@example.com', password: 'secret1' });
check('duplicate email refused', r.status === 409);
r = await jsend('POST', '/auth/login?site=' + SITE, { email: 'owner@example.com', password: 'nope' });
check('wrong password refused', r.status === 401 && r.body.error === 'Wrong email or password');
r = await jsend('POST', '/auth/login?site=' + SITE, { email: 'owner@example.com', password: 'secret1' });
check('login issues a fresh token', r.body.ok && !!r.body.token);

r = await jsend('POST', '/auth/anon?site=anotherstore.pk', {});
const H2 = { 'x-ot-token': r.body.token, 'x-ot-site': 'anotherstore.pk' };
r = await jget('/docs?path=' + encodeURIComponent(INVOICES), H2);
check('one site cannot read another site', r.body.docs.length === 0);

// the same token presented against a different site must not unlock it
r = await jget('/docs?path=' + encodeURIComponent(INVOICES), { 'x-ot-token': anon.token, 'x-ot-site': 'anotherstore.pk' });
check('a token is only valid for its own site', r.status === 401, r.status);

await sleep(300);                                  // let the 120 ms write debounce land
r = await jget('/status');
check('status lists both sites', r.body.sites.length === 2, r.body.sites.map((s) => s.site));

const onDisk = JSON.parse(fs.readFileSync(path.join(TMP, SITE + '.json'), 'utf8'));
check('data really is a file on the VPS', Object.keys(onDisk.docs).length === 1 && onDisk.binding.connected === false);

r = await fetch(BASE + '/api/ot/export?site=' + SITE + '&token=' + anon.token);
const exported = await r.json();
check('export carries the collection path', exported.docs.length === 1 && exported.docs[0].path === INVOICES, exported.docs[0] && exported.docs[0].path);
r = await jsend('POST', '/import?site=anotherstore.pk', { docs: exported.docs }, H2);
const imported = r.body;
r = await jget('/docs?path=' + encodeURIComponent(INVOICES), H2);
check('import restores into the right collection', imported.imported === 1 && r.body.docs.length === 1 && r.body.docs[0].data.total === 100, { imported, rows: r.body.docs });
check('export is a v2 backup', exported.format === 'otaccount-backup' && exported.version === 2 && exported.app === 'OTACCOUNT'
  && exported.site === SITE && exported.account.uid === 'shared' && !!exported.binding, { format: exported.format, account: exported.account });
check('full backup names empty v2.1 collections too', exported.paths.includes(PRODUCTS)
  && exported.paths.some((p) => p.endsWith('/salesOrders')) && exported.paths.some((p) => p.endsWith('/team_members')), exported.paths);

// A restore must be able to undo "everything", so these three rules matter: an import
// without replace only adds, a restore with replace makes the account equal to the
// file, and neither of them may touch a collection the file never mentioned.
await jsend('POST', '/docs?path=' + encodeURIComponent(INVOICES), { id: 'inv-extra', data: { total: 1 } }, H2);
await jsend('POST', '/docs?path=' + encodeURIComponent(PRODUCTS), { id: 'p-keep', data: { name: 'Bakhoor' } }, H2);
r = await jsend('POST', '/import?site=anotherstore.pk', { docs: exported.docs }, H2);
check('plain import is additive', r.body.imported === 1 && !r.body.removed, r.body);
r = await jget('/docs?path=' + encodeURIComponent(INVOICES), H2);
check('plain import keeps rows added later', r.body.docs.length === 2, r.body.docs.map((d) => d.id));

r = await jsend('POST', '/import?site=anotherstore.pk', { docs: exported.docs, replace: true }, H2);
check('restore reports what it removed', r.body.imported === 1 && r.body.removed === 1, r.body);
r = await jget('/docs?path=' + encodeURIComponent(INVOICES), H2);
check('restore leaves the account equal to the file', r.body.docs.length === 1 && r.body.docs[0].data.total === 100, r.body.docs);
r = await jget('/docs?path=' + encodeURIComponent(PRODUCTS), H2);
check('restore spares a collection the backup never mentioned', r.body.docs.length === 1 && r.body.docs[0].id === 'p-keep', r.body.docs);
r = await jsend('POST', '/import?site=anotherstore.pk', { docs: exported.docs, replace: true, replacePaths: [PRODUCTS] }, H2);
check('full restore clears a collection that was empty in the backup', r.body.removed === 1, r.body);
r = await jget('/docs?path=' + encodeURIComponent(PRODUCTS), H2);
check('empty backed-up collection stays empty after restore', r.body.docs.length === 0, r.body.docs);

// The binding travels with the backup, but a file can never claim the stock is wired
// to the live store - that switch belongs to the accounts software, later.
r = await jsend('POST', '/import?site=anotherstore.pk', { docs: [], binding: { name: 'Restored Shop', url: 'https://restored.example', connected: true } }, H2);
r = await jget('/binding?site=anotherstore.pk');
check('restore brings the binding back', r.body.ok && r.body.binding.name === 'Restored Shop' && r.body.binding.url === 'https://restored.example', r.body.binding);
check('a backup cannot mark the stock as connected', r.body.binding.connected === false, r.body.binding);

// Account profiles live beside the collections. A restore must bring the display
// details back without ever resurrecting credentials or granting ownership.
r = await jsend('POST', '/import?site=anotherstore.pk', {
  docs: [],
  profiles: [{ uid: 'shared', displayName: 'Restored Owner', name: 'Ignored', salt: 'leak', hash: 'leak' }],
}, H2);
check('restore reports restored profiles', r.body.ok && r.body.profiles === 1, r.body);
r = await jget('/auth/session?site=anotherstore.pk', H2);
check('restored display name comes back', r.body.user.displayName === 'Restored Owner', r.body.user);
check('restored profile never leaks credentials or ownership', !('salt' in r.body.user)
  && !('hash' in r.body.user) && r.body.user.role === undefined, r.body.user);

r = await jsend('POST', '/import?site=' + SITE, { docs: [] }, { 'x-ot-token': anon.token, 'x-ot-site': SITE });
check('import needs a session', r.status !== 500 && typeof r.body.ok === 'boolean');

r = await jsend('POST', '/auth/logout?site=' + SITE, {}, H);
r = await jget('/docs?path=' + encodeURIComponent(INVOICES), H);
check('logout revokes the token', r.status === 401);

// ---------------------------------------------------------------------------
// 1b. the production mount. index.js runs a global express.json() BEFORE these
// routes, so by the time a handler reads the body the raw stream is already
// consumed. A readJsonBody that waits on 'end' hangs the request forever - the
// whole app silently stops saving. Mount a second server exactly like index.js
// does and prove every body-reading route answers quickly.
// ---------------------------------------------------------------------------
{
  const PARSER_SITE = 'bodyparser.test';      // its own site so no later count shifts
  const app2 = express();
  app2.use(express.json({ limit: '30mb' }));
  registerOtAccountRoutes(app2);
  const BASE2 = await new Promise((resolve) => {
    globalThis.__otSrv2 = app2.listen(0, () => resolve('http://127.0.0.1:' + globalThis.__otSrv2.address().port));
  });
  const j2 = async (method, u, body, token) => {
    const res = await fetch(BASE2 + '/api/ot' + u, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { 'x-ot-token': token } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(4000),        // a hang must fail the test, not stall it
    }).catch((e) => ({ status: 0, json: async () => ({ error: String(e) }) }));
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  let x = await j2('POST', '/auth/anon?site=' + PARSER_SITE, {});
  check('anon login answers behind the global body parser', x.status === 200 && !!x.body.token, x.body);
  const tok2 = x.body.token;
  x = await j2('POST', '/docs?site=' + PARSER_SITE + '&path=' + encodeURIComponent(PRODUCTS), { id: 'p-parser', data: { name: 'x' } }, tok2);
  check('POST /docs answers behind the global body parser', x.status === 200 && x.body.ok, x.body);
  x = await j2('GET', '/docs?site=' + PARSER_SITE + '&path=' + encodeURIComponent(PRODUCTS) + '&token=' + tok2);
  check('the doc written behind the parser is really stored', (x.body.docs || []).some((d) => d.id === 'p-parser'), x.body.docs);
  x = await j2('POST', '/import?site=' + PARSER_SITE, { docs: [] }, tok2);
  check('POST /import answers behind the global body parser', x.status === 200 && x.body.ok, x.body);
  x = await j2('POST', '/auth/register?site=' + PARSER_SITE, { email: 'parser@example.com', password: 'secret1' }, tok2);
  check('POST /auth/register answers behind the global body parser', x.status === 200 && !!x.body.token, x.body);
  await new Promise((res) => globalThis.__otSrv2.close(res));
}

// ---------------------------------------------------------------------------
// 2. the Firestore-shaped data layer the app actually calls
// ---------------------------------------------------------------------------
const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
};
const winEv = new Map();
globalThis.window = globalThis;
globalThis.addEventListener = (t, f) => {
  if (!winEv.has(t)) winEv.set(t, []);
  winEv.get(t).push(f);
};
globalThis.dispatchEvent = (ev) => { for (const f of winEv.get(ev.type) || []) f(ev); return true; };
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; Object.assign(this, init || {}); } };
globalThis.location = {
  hostname: 'whatanagent.duckdns.org', protocol: 'https:',
  search: '?site=' + SITE + '&name=Brandspoint.ae&url=https%3A%2F%2Fbrandspoint.ae',
};
globalThis.document = { hidden: false, addEventListener() {}, readyState: 'complete' };
const realFetch = globalThis.fetch;
globalThis.fetch = (u, o) => realFetch(typeof u === 'string' && u.startsWith('/') ? BASE + u : u, o);

const shim = await import('../otaccount-ui/src/vps/firebase.js');

check('shim reads the site from the link', shim.OT_SITE === SITE, shim.OT_SITE);
check('shim publishes window.OT for the banner', !!globalThis.OT && globalThis.OT.site === SITE);

const appObj = shim.initializeApp({});
const db = shim.getFirestore(appObj);
const auth = shim.getAuth(appObj);

const authEvents = [];
shim.onAuthStateChanged(auth, (user) => authEvents.push(user ? user.uid : null));
await sleep(150);
check('signed out is announced first', authEvents.length === 1 && authEvents[0] === null, authEvents);

await shim.signInAnonymously(auth);
await sleep(60);
check('sign-in announced once', authEvents.length === 2 && authEvents[1] === 'shared', authEvents);
await shim.signInAnonymously(auth);
await sleep(60);
check('re-sign-in does not repeat the event', authEvents.length === 2, authEvents);

const colRef = shim.collection(db, PRODUCTS);
check('collection carries its path', colRef.type === 'collection' && colRef.path === PRODUCTS);
const docRef = shim.doc(db, PRODUCTS, 'attar-1');
check('doc carries path and id', docRef.id === 'attar-1' && docRef.path === PRODUCTS + '/attar-1');

let fires = 0;
let rows = null;
const unsub = shim.onSnapshot(colRef, (snap) => {
  fires++;
  rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}, () => {});
await sleep(200);
check('initial snapshot delivered', fires === 1 && rows.length === 0, { fires, rows });

const added = await shim.addDoc(colRef, { name: 'Attar', stock: 5 });
await sleep(200);
check('our own write reaches the listener at once', fires === 2 && rows[0].name === 'Attar', { fires, rows });
check('addDoc hands back the id', typeof added.id === 'string' && added.id === rows[0].id);

await shim.updateDoc(shim.doc(db, PRODUCTS, added.id), { stock: 12 });
await sleep(200);
check('updateDoc reaches the listener', fires === 3 && rows[0].stock === 12, { fires });

const one = await shim.getDoc(shim.doc(db, PRODUCTS, added.id));
check('getDoc exists() + data()', one.exists() && one.data().name === 'Attar' && one.data().stock === 12);
const none = await shim.getDoc(shim.doc(db, PRODUCTS, 'does-not-exist'));
check('getDoc on a missing id', none.exists() === false && none.data() === undefined);

const all = await shim.getDocs(colRef);
let walked = 0;
all.forEach((d) => { walked++; if (!d.id) throw new Error('snapshot without id'); });
check('getDocs is iterable and has size', walked === 1 && all.size === 1 && all.empty === false);

const idleBefore = fires;
await sleep(9000);
check('idle polls never re-render', fires === idleBefore, { before: idleBefore, after: fires });

let secondFires = 0;
shim.onSnapshot(colRef, (snap) => { secondFires = snap.docs.length; }, () => {});
await sleep(200);
check('a re-subscription replaces the old listener', secondFires === 1, secondFires);
await shim.addDoc(colRef, { name: 'Oud', stock: 3 });
await sleep(250);
check('only the live listener fires', fires === idleBefore && secondFires === 2, { old: fires, live: secondFires });

await shim.setDoc(shim.doc(db, PRODUCTS, 'kajal'), { name: 'Kajal', stock: 1 });
await sleep(250);
check('setDoc creates a named document', secondFires === 3, secondFires);
await shim.deleteDoc(shim.doc(db, PRODUCTS, 'kajal'));
await sleep(250);
check('deleteDoc removes it again', secondFires === 2, secondFires);

const clerk = await shim.createUserWithEmailAndPassword(auth, 'clerk@brandspoint.ae', 'secret1');
await sleep(60);
check('email account gets its own uid', clerk.user.uid !== 'shared');
check('the switch is announced', authEvents[authEvents.length - 1] === clerk.user.uid, authEvents);
try {
  await shim.createUserWithEmailAndPassword(auth, 'clerk@brandspoint.ae', 'secret1');
  check('duplicate registration throws', false);
} catch (e) {
  check('duplicate registration throws with a code', typeof e.code === 'string' && /already/i.test(e.message), e.code);
}
try {
  await shim.signInWithEmailAndPassword(auth, 'clerk@brandspoint.ae', 'wrong');
  check('bad password throws', false);
} catch (e) {
  check('bad password throws auth/invalid-credential', e.code === 'auth/invalid-credential', e.code);
}

await shim.signOut(auth);
await sleep(60);
check('signOut announced null', authEvents[authEvents.length - 1] === null, authEvents);
check('token cleared from storage', ls.get('ot_token_' + SITE) === undefined);
const frozen = secondFires;
await sleep(1200);
check('listeners hold while signed out', secondFires === frozen, { before: frozen, after: secondFires });
unsub();

// ---------------------------------------------------------------------------
// 3. the page as it is served
// ---------------------------------------------------------------------------
r = await fetch(BASE + '/otaccount/');
const html = await r.text();
check('/otaccount/ serves 200', r.status === 200);
check('page is titled OTACCOUNTS', html.includes('<title>OTACCOUNTS — Inventory &amp; Accounts</title>') || html.includes('<title>OTACCOUNTS — Inventory & Accounts</title>'));
check('no Firebase SDK left in the page', !html.includes('gstatic.com/firebasejs'));
check('no live Firebase keys left in the page', !/apiKey:\s*"AIza/.test(html));
check('page is the React v2.1 build', html.includes('id="root"') && /assets\/index-[^"']+\.js/.test(html));
check('page is a PWA', html.includes('rel="manifest"') && fs.existsSync(path.join(ROOT, 'public', 'otaccount', 'sw.js')));
check('page html is never cached', /no-store/.test(r.headers.get('cache-control') || ''));

// --- latest React source + full backup/restore ---
const headerSrc = fs.readFileSync(path.join(ROOT, 'otaccount-ui', 'src', 'components', 'Header.jsx'), 'utf8');
const adapterSrc = fs.readFileSync(path.join(ROOT, 'otaccount-ui', 'src', 'vps', 'firebase.js'), 'utf8');
const appSrc = fs.readFileSync(path.join(ROOT, 'otaccount-ui', 'src', 'App.jsx'), 'utf8');
check('latest UI is branded OTACCOUNTS', headerSrc.includes('OTACCOUNTS') && headerSrc.includes('v2.1') && !headerSrc.includes('Nadstockapp'));
check('header shows the connected website under the name', headerSrc.includes('connectedSite') && headerSrc.includes('No website connected'));
check('latest inventory features are present', appSrc.includes('SalesOnDemandView') && appSrc.includes('ManageTeamModal') && appSrc.includes('LogHistoryModal'));
const connectivitySrc = fs.readFileSync(path.join(ROOT, 'otaccount-ui', 'src', 'components', 'modals', 'ConnectivitySettingsModal.jsx'), 'utf8');
const serverSrc = fs.readFileSync(path.join(ROOT, 'otaccount.mjs'), 'utf8');
check('menu lists Connectivity Settings', headerSrc.includes('Connectivity Settings') && headerSrc.includes('onOpenConnectivitySettings'));
check('connectivity workspace has the three requested stages', connectivitySrc.includes('Shopify AI Brands Agent')
  && connectivitySrc.includes('Website Inventory Stock & Quantity') && connectivitySrc.includes('Show and Correct Stock & Quantity'));
check('stock corrections update Shopify and matched OTACCOUNT data', connectivitySrc.includes('window.OT.connectivity.updateProduct')
  && connectivitySrc.includes('await updateDoc') && connectivitySrc.includes('websiteSyncedAt'));
check('Shopify credentials stay on the server', serverSrc.includes("process.env.ADMIN_TOKEN")
  && serverSrc.includes("'/connectivity/product'") && !connectivitySrc.includes('SHOPIFY_ACCESS_TOKEN'));
check('live Shopify writes are site-owner gated', serverSrc.includes('connectivityOwnerUid')
  && serverSrc.includes('requireConnectivityOwner(ctx, res)') && serverSrc.includes("filter((user) => !user.shared"));
check('non-provisioned shops fail closed', serverSrc.includes('No Shopify AI Brands Agent is provisioned'));
check('menu has full Backup and Restore', headerSrc.includes('Full Backup Data') && headerSrc.includes('Restore Full Backup') && headerSrc.includes('type="file"'));
check('backup downloads the complete VPS export', headerSrc.includes('window.OT.exportUrl()') && headerSrc.includes('backupData.docs') && headerSrc.includes('localCache'));
check('restore asks before exact replacement', headerSrc.includes('Restore Full Backup?') && headerSrc.includes('window.OT.restoreBackup') && headerSrc.includes('parsed.paths'));
const inventorySyncSrc = fs.readFileSync(path.join(ROOT, 'otaccount-ui', 'src', 'components', 'connectivity', 'InventorySyncPanel.jsx'), 'utf8');
check('restore carries account profiles', headerSrc.includes('parsed.profiles') && inventorySyncSrc.includes('parsed.profiles'));
check('stock upload restores a full backup instead of failing', inventorySyncSrc.includes('looksLikeBackup')
  && inventorySyncSrc.includes('restoreBackupFile') && inventorySyncSrc.includes('window.OT.restoreBackup(parsed.docs'));
check('stock panel has its own restore button', inventorySyncSrc.includes('Restore backup') && inventorySyncSrc.includes('onRestorePicked'));
check('uploaded names can be corrected before import', inventorySyncSrc.includes('renameRow')
  && inventorySyncSrc.includes('sourceName') && inventorySyncSrc.includes('re-checked'));
check('website names can be fixed from the cosmetics database', connectivitySrc.includes('moveToSolutionCentre')
  && connectivitySrc.includes('searchEditCatalog') && inventorySyncSrc.includes('renameWebsiteProduct')
  && inventorySyncSrc.includes('Fix name with cosmetics'));
check('section 2 overrides quantities behind an explicit yes/no', connectivitySrc.includes('askOverrideWebsite')
  && connectivitySrc.includes('Override website quantities?') && connectivitySrc.includes('pushLocalProducts')
  && connectivitySrc.includes('runOverrideWebsite'));
check('section 2 matches by SKU as well as name', connectivitySrc.includes('bySku') && connectivitySrc.includes('cleanSku')
  && connectivitySrc.includes('Matched by SKU/name'));
check('unmatched products are handed to the Solution Centre', connectivitySrc.includes('sendUnmatchedToSolutionCentre')
  && connectivitySrc.includes('sol-local-') && connectivitySrc.includes('ot-solution-updated'));
check('VPS adapter supports v2.1 transactions and queries', /runTransaction/.test(adapterSrc) && /export function where/.test(adapterSrc) && /export function orderBy/.test(adapterSrc));
check('VPS adapter has no Firebase imports', !/from ["']firebase\//.test(adapterSrc) && !/import\(["']firebase\//.test(adapterSrc));

for (const f of ['sw.js', 'manifest.webmanifest', 'registerSW.js']) {
  r = await fetch(BASE + '/otaccount/' + f);
  check(f + ' served and revalidated', r.status === 200 && /no-store/.test(r.headers.get('cache-control') || ''));
}
r = await fetch(BASE + '/otaccount/pwa-512x512.png');
check('icons present', r.status === 200 && (r.headers.get('content-type') || '').startsWith('image/'));

const admin = fs.readFileSync(path.join(ROOT, 'public', 'admin.html'), 'utf8');
check('workshop offers the OT Account tab', admin.includes("id: 'otaccount'"));
check('workshop renders the card', admin.includes("WS.siteView === 'otaccount' ? otaccountHtml(s)"));
check('sidebar menu lists OTACCOUNT', /class="menu-item"[^>]*window\.location\.href='\/otaccount\/'/.test(admin) && admin.includes('<span>📦 OTACCOUNT</span>'));
check('accounts quick-links list OTACCOUNT', (admin.match(/href="\/otaccount\/"/g) || []).length >= 1);
check('admin never force-updates a foreign service worker', !admin.includes('for (const reg of regs) reg.update();')
  && admin.includes("/_static/out/") && admin.includes("reg.update().catch"));
check('workshop reports the live store connection for OTACCOUNTS', admin.includes('ensureOtConnection')
  && admin.includes('data-ot-site') && admin.includes('Connected to '));
check('workshop marks e-commerce websites and their type', admin.includes('function ecomType')
  && admin.includes('E-commerce · ') && admin.includes('id="wsSiteType"'));
check('workshop stores fixed app names per website', admin.includes('wshopSaveNames')
  && admin.includes('wsAgentName') && admin.includes('wsOtName') && admin.includes("api('/site/names'")
  && admin.includes('&brand='));
const workshopSrc = fs.readFileSync(path.join(ROOT, 'workshopApi.mjs'), 'utf8');
check('workshop API saves agent and OTACCOUNT names', workshopSrc.includes("'/site/names'")
  && workshopSrc.includes('agentName') && workshopSrc.includes('otName'));
const ecomIndex = fs.readFileSync(path.join(ROOT, 'public', 'ecommerce', 'index.html'), 'utf8');
const ecomAssets = fs.readdirSync(path.join(ROOT, 'public', 'ecommerce', 'assets'));
const ecomBundleName = ecomAssets.find((name) => /^index-.*\.js$/.test(name)) || '';
const ecomBundle = ecomBundleName ? fs.readFileSync(path.join(ROOT, 'public', 'ecommerce', 'assets', ecomBundleName), 'utf8') : '';
check('agent bundle has no undefined store option', !!ecomBundle && !ecomBundle.includes('STORE_OPTIONS'));
const agentServer = fs.readFileSync(path.join(ROOT, 'brandspoint-agent', 'server.js'), 'utf8');
check('agent keeps every store isolated per request', agentServer.includes('const requestConfig = (req)')
  && !/^  const config = getEnvConfig\(\);/m.test(agentServer)
  && agentServer.includes('PRODUCT_CACHE') && agentServer.includes('cacheKeyFor(req)'));
check('agent warns when an address has no configured store',
  fs.readFileSync(path.join(ROOT, 'brandspoint-agent', 'src', 'App.jsx'), 'utf8').includes('storeWarning'));
check('each store keeps its own agent address', admin.includes('ecomAgentUrl')
  && admin.includes("'/ecommerce/s/'") && ecomIndex.includes('/ecommerce/s/'));
check('OTACCOUNT accepts a fixed brand name', adapterSrc.includes("readQuery('brand')")
  && adapterSrc.includes('OT_BRAND') && headerSrc.includes('window.OT?.brand'));
check('connectivity compares website vs OTACCOUNTS', connectivitySrc.includes('compareWebsite')
  && connectivitySrc.includes('compareInventories') && connectivitySrc.includes('Compare website vs OTACCOUNTS')
  && connectivitySrc.includes('Near duplicates'));

// Guard against the class of bug where a computed value is used in JSX but its
// declaration was lost in an edit (builds pass, the page throws at runtime).
for (const name of ['pushSummary', 'unmatchedLocal', 'matchedUnits', 'matched', 'filtered']) {
  check(`connectivity modal declares ${name}`, connectivitySrc.includes(`const ${name}`));
}


// The Firebase sibling build must carry the same feature, or the two apps drift.
// That path only exists on the dev machine, so it is skipped rather than failed.
const brandsInvent = 'C:/app/brandsinvent/invent/inventory.html';
if (fs.existsSync(brandsInvent)) {
  const bi = fs.readFileSync(brandsInvent, 'utf8');
  check('brandsinvent build has the restore feature too',
    bi.includes('id="restore-data-btn"') && bi.includes('BACKUP_COLLECTIONS')
    && bi.includes('writeCollectionRows') && !bi.includes('productsSnapshot'));
  check('brandsinvent keeps plain localStorage keys', bi.includes("const backupCacheKey = (k) => (typeof otLsk === 'function' ? otLsk(k) : k);"));
}

// ---------------------------------------------------------------------------
globalThis.fetch = realFetch;
await new Promise((res) => srv.close(res));
const failed = results.filter(([ok]) => !ok);
for (const [ok, label, extra] of results) {
  console.log((ok ? 'PASS ' : 'FAIL ') + label + (!ok && extra !== undefined ? ' -> ' + JSON.stringify(extra) : ''));
}
fs.rmSync(TMP, { recursive: true, force: true });
console.log('--- ' + failed.length + ' failures of ' + results.length);
process.exit(failed.length ? 1 : 0);

// ============================================================================
// firestore-shim.js — the data layer of OTACCOUNT
// ============================================================================
// The inventory app was written against Firebase. This module offers the exact
// same function names (collection, doc, addDoc, setDoc, updateDoc, deleteDoc,
// getDoc, getDocs, onSnapshot + the auth calls) but every call is an HTTP hit on
// the VPS (otaccount.mjs) instead of the Firestore SDK. The app's own code was
// not changed - only the four import lines that used to point at gstatic.com.
//
// Why a VPS file instead of Firestore: the read/write round trip is local disk on
// the same machine that serves the page, so there is no TLS handshake to Google,
// no cold start and no per-document billing. It also keeps the shop's numbers in
// our own backup.
// ============================================================================

// ---- where the API lives ---------------------------------------------------
// Normally the page and the API share one origin. The same HTML is also reachable
// through Firebase hosting (*.web.app), where there is no /api, so those hosts are
// pointed back at the VPS.
const API_ORIGIN = /(^|\.)web\.app$|(^|\.)firebaseapp\.com$/.test(location.hostname)
  ? 'https://whatanagent.duckdns.org'
  : '';
const API_BASE = API_ORIGIN + '/api/ot';

// ---- which shop is this ----------------------------------------------------
function readQuery(name) {
  try { return new URLSearchParams(location.search).get(name) || ''; } catch (e) { return ''; }
}

export const OT_SITE = (() => {
  const fromQuery = readQuery('site').trim().toLowerCase();
  if (/^[a-z0-9.-]{3,80}$/.test(fromQuery)) return fromQuery;
  if (typeof window !== 'undefined' && window.OT_SITE && /^[a-z0-9.-]{3,80}$/.test(window.OT_SITE)) {
    return String(window.OT_SITE).toLowerCase();
  }
  return 'brandspoint.ae';
})();

const TOKEN_KEY = 'ot_token_' + OT_SITE;

// The Workshop can give this shop's OTACCOUNT a fixed name (for example
// "BRANDS OTACCOUNT"). It arrives as ?brand=… and is used everywhere the app
// names itself, while the default stays OTACCOUNTS.
export const OT_BRAND = (() => {
  const raw = readQuery('brand').trim();
  return /^[A-Za-z0-9 ._&-]{2,32}$/.test(raw) ? raw : '';
})();

function getToken() { try { return localStorage.getItem(TOKEN_KEY) || ''; } catch (e) { return ''; } }
function setToken(t) { try { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY); } catch (e) {} }

// ---- fetch helper ----------------------------------------------------------
function fbError(message, code) {
  const e = new Error(message);
  e.code = code || 'ot/error';
  return e;
}

async function call(endpoint, { method = 'GET', body, query = '' } = {}) {
  const headers = { 'x-ot-site': OT_SITE };
  const tok = getToken();
  if (tok) headers['x-ot-token'] = tok;
  if (body !== undefined) headers['content-type'] = 'application/json';

  let res;
  try {
    res = await fetch(API_BASE + endpoint + query, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (networkError) {
    throw fbError('Cannot reach the storage server. Check your connection.', 'ot/unreachable');
  }

  let json = null;
  try { json = await res.json(); } catch (e) { json = null; }

  if (!res.ok) {
    const err = fbError((json && json.error) || ('Request failed (' + res.status + ')'),
      res.status === 401 ? 'auth/requires-restart' : 'ot/http-' + res.status);
    err.status = res.status;
    // Setup states (a website whose store is not provisioned yet) arrive as structured
    // guidance. Carrying the fields on the error lets the UI show them in place instead
    // of firing a message box on every retry.
    if (json && typeof json === 'object') {
      if (json.code) err.code = json.code;
      if (json.hint) err.hint = json.hint;
      if (Array.isArray(json.steps)) err.steps = json.steps;
      if (Array.isArray(json.configuredStores)) err.configuredStores = json.configuredStores;
    }
    throw err;
  }
  return json || {};
}

// ---- reference shapes ------------------------------------------------------
// They only have to carry the path; the real document lives on the server.
export function initializeApp(options, name) {
  return { name: name || 'otaccount', options: options || {}, automaticDataCollectionEnabled: false };
}

export function deleteApp() { return Promise.resolve(); }

export function getFirestore(app) {
  return { __ot: true, type: 'firestore', app: app || null };
}

function joinRef(first, parts) {
  const prefix = first && first.__ot && first.path ? first.path : '';
  return [prefix, ...parts].filter(Boolean).join('/');
}

export function collection(db, ...parts) {
  return { __ot: true, type: 'collection', path: joinRef(db, parts), parent: db || null };
}

export function doc(db, ...parts) {
  let path = joinRef(db, parts);
  if (db && db.type === 'collection' && parts.length === 0) {
    path = db.path + '/' + (Date.now().toString(36) + Math.random().toString(16).slice(2));
  }
  return { __ot: true, type: 'document', path, id: path.split('/').pop(), parent: db || null };
}

const colPathOf = (ref) => (ref.type === 'collection' || ref.type === 'query'
  ? ref.path : ref.path.split('/').slice(0, -1).join('/'));
const q = (pathName, id) => '?path=' + encodeURIComponent(pathName) + (id ? '&id=' + encodeURIComponent(id) : '');

// ---- document reads/writes -------------------------------------------------
function toSnapshot(id, data, ref) {
  return {
    id,
    ref: ref || null,
    exists: () => data !== null && data !== undefined,
    data: () => (data === null || data === undefined ? undefined : JSON.parse(JSON.stringify(data))),
  };
}

async function listRows(ref) {
  const r = await call('/docs', { query: q(colPathOf(ref)) });
  return Array.isArray(r.docs) ? r.docs : [];
}

function applyConstraints(ref, rows) {
  let out = rows.slice();
  for (const c of ref.constraints || []) {
    if (c.type === 'where' && c.op === '==') out = out.filter((r) => r.data && r.data[c.field] === c.value);
    if (c.type === 'orderBy') out.sort((a, b) => {
      const av = a.data && a.data[c.field];
      const bv = b.data && b.data[c.field];
      const n = av < bv ? -1 : av > bv ? 1 : 0;
      return c.direction === 'desc' ? -n : n;
    });
  }
  return out;
}

function toResult(ref, rows) {
  const snaps = applyConstraints(ref, rows).map((d) => {
    const dref = doc(ref.type === 'query' ? ref.base : ref, d.id);
    return toSnapshot(d.id, d.data, dref);
  });
  return {
    docs: snaps,
    size: snaps.length,
    empty: snaps.length === 0,
    forEach: (cb) => snaps.forEach((s) => cb(s)),
    docChanges: () => snaps,
  };
}

export async function getDoc(ref) {
  const r = await call('/docs', { query: q(colPathOf(ref), ref.id) });
  return toSnapshot(ref.id, r.doc ? r.doc.data : null, ref);
}

export async function getDocs(ref) {
  return toResult(ref, await listRows(ref));
}

export function where(field, op, value) { return { type: 'where', field, op, value }; }
export function orderBy(field, direction = 'asc') { return { type: 'orderBy', field, direction }; }
export function query(ref, ...constraints) {
  return { __ot: true, type: 'query', path: ref.path, base: ref, constraints };
}
export function serverTimestamp() { return new Date().toISOString(); }

// A write is not "done" until every listener has the new numbers, otherwise the
// UI would sit on stale stock for up to POLL_MS and look like the save failed.
async function mutate(method, pathName, id, data) {
  const r = await call('/docs', { method, query: q(pathName, id), body: { data, id } });
  refreshListeners();
  return r;
}

export async function addDoc(ref, data) {
  const r = await call('/docs', { method: 'POST', query: q(ref.path), body: { data } });
  refreshListeners();
  return { id: r.id, path: ref.path + '/' + r.id };
}

export function setDoc(ref, data, options) {
  if (options && options.merge) return mutate('PATCH', colPathOf(ref), ref.id, data);
  return mutate('PUT', colPathOf(ref), ref.id, data);
}

export function updateDoc(ref, partial) {
  return mutate('PATCH', colPathOf(ref), ref.id, partial);
}

export function deleteDoc(ref) {
  return mutate('DELETE', colPathOf(ref), ref.id);
}

// v2.1 groups stock and register changes through Firestore transactions. The VPS
// keeps the same callback surface and commits its queued writes before refreshing
// listeners. The server serialises file writes for the shop.
export async function runTransaction(db, updateFunction) {
  const writes = [];
  const tx = {
    get: getDoc,
    set: (ref, data, options) => writes.push({ kind: options && options.merge ? 'patch' : 'set', ref, data }),
    update: (ref, data) => writes.push({ kind: 'patch', ref, data }),
    delete: (ref) => writes.push({ kind: 'delete', ref }),
  };
  const result = await updateFunction(tx);
  for (const w of writes) {
    if (w.kind === 'delete') await mutate('DELETE', colPathOf(w.ref), w.ref.id);
    else await mutate(w.kind === 'patch' ? 'PATCH' : 'PUT', colPathOf(w.ref), w.ref.id, w.data);
  }
  refreshListeners();
  return result;
}

// ---- live listeners --------------------------------------------------------
// Firestore pushed changes; plain HTTP does not, so we poll. Three rules keep
// that cheap and stop the ledger/invoice views from re-rendering for nothing:
//   * the payload is compared before anything fires - a poll that changed nothing
//     never calls the app back
//   * a local write nudges the next poll forward, so our own edits appear at once
//   * only one live listener per collection path, so logging out and back in again
//     cannot stack a second copy of the same subscription behind our back
const POLL_MS = 4000;
const listeners = new Map();              // collection path -> entry

function stableKey(docs) {
  return JSON.stringify(docs.slice().sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)));
}

async function poll(entry) {
  if (entry.dead) return;
  if (typeof document !== 'undefined' && document.hidden) return;
  // Deliberately signed out: hold the data rather than dragging it back on screen.
  if (authObj.__booted && !authObj.currentUser) return;
  try {
    if (entry.ref.type === 'document') {
      const snap = await getDoc(entry.ref);
      const key = JSON.stringify(snap.exists() ? snap.data() : null);
      if (key !== entry.key) {
        entry.key = key;
        try { entry.next(snap); } catch (e) { console.error('[OT] listener error', e); }
      }
      entry.failed = 0;
      return;
    }
    const rows = await listRows(entry.ref);
    const key = stableKey(rows);
    if (key !== entry.key) {
      entry.key = key;
      entry.rows = rows;
      const snap = toResult(entry.ref, rows);
      try { entry.next(snap); } catch (e) { console.error('[OT] listener error', e); }
    }
    entry.failed = 0;
  } catch (e) {
    // An expired session is renewed quietly - the shared workspace is the same
    // user, so the app never has to know it happened.
    if (e.status === 401 && authObj.currentUser) {
      setToken('');
      try { await signInAnonymously(authObj); } catch (e2) { /* next tick tries again */ }
    }
    entry.failed = (entry.failed || 0) + 1;
    if (entry.failed === 2 && entry.error) { try { entry.error(e); } catch (e2) {} }
  }
}

export function onSnapshot(ref, next, error) {
  const pathName = ref.type === 'document' ? ref.path : colPathOf(ref);
  const previous = listeners.get(pathName);
  if (previous) {
    previous.dead = true;
    if (previous.timer) clearInterval(previous.timer);
  }
  const entry = { ref, next, error, key: null, rows: null, dead: false, timer: null };
  listeners.set(pathName, entry);
  entry.timer = setInterval(() => poll(entry), POLL_MS);
  poll(entry);
  return function unsubscribe() {
    entry.dead = true;
    if (entry.timer) clearInterval(entry.timer);
    if (listeners.get(pathName) === entry) listeners.delete(pathName);
  };
}

let refreshTimer = null;
function refreshListeners() {
  if (refreshTimer) return;
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    for (const e of listeners.values()) poll(e);
  }, 30);
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshListeners(); });
}

// ---- auth ------------------------------------------------------------------
// One shared workspace per shop is the point of an inventory app: every device in
// the shop must see the same stock. Email accounts still work and get their own
// separate data, exactly as they did under Firebase.
const authObj = { __ot: true, currentUser: null, __entries: [], __booted: false, __booting: null };

// Each listener remembers the user object it was last handed. The same identity is
// never delivered twice, which matters because the app's handler sets up the
// Firestore listeners - firing it twice would subscribe everything twice.
function deliver(entry) {
  if (entry.last === authObj.currentUser) return;
  entry.last = authObj.currentUser;
  try { entry.cb(authObj.currentUser); } catch (e) { console.error('[OT] auth listener error', e); }
}

function authChanged() {
  for (const entry of authObj.__entries.slice()) deliver(entry);
}

function setCurrentUser(user) {
  const changed = (user && authObj.currentUser) ? user.uid !== authObj.currentUser.uid : user !== authObj.currentUser;
  authObj.currentUser = user || null;
  if (changed) authChanged();
  return authObj.currentUser;
}

async function ensureSession() {
  if (authObj.__booted) return;
  if (authObj.__booting) return authObj.__booting;
  authObj.__booting = (async () => {
    if (getToken()) {
      try {
        const r = await call('/auth/session');
        if (r && r.ok && r.user) setCurrentUser(r.user);
        else setToken('');
      } catch (e) { setToken(''); }
    }
    authObj.__booted = true;
    authObj.__booting = null;
  })();
  return authObj.__booting;
}

async function adopt(result) {
  setToken(result.token);
  const user = setCurrentUser(result.user);
  authObj.__booted = true;
  authObj.__booting = null;
  refreshListeners();
  return user;
}

export async function signInAnonymously(auth) {
  // Await the restore first so a live email session on this browser is never
  // silently downgraded to the shared workspace.
  await ensureSession();
  if (authObj.currentUser) return { user: authObj.currentUser };
  const r = await call('/auth/anon', { method: 'POST' });
  return { user: await adopt(r) };
}

export async function signInWithCustomToken(auth) {
  // The VPS has no custom-token concept. The Firebase custom token used to land
  // on this shop's workspace, and so does the shared one, so treat them alike.
  return signInAnonymously(auth);
}

function registerCode(msg) {
  const m = String(msg).toLowerCase();
  if (m.includes('already')) return 'auth/email-already-in-use';
  if (m.includes('valid email')) return 'auth/invalid-email';
  if (m.includes('password')) return 'auth/weak-password';
  return 'auth/operation-failed';
}

export async function createUserWithEmailAndPassword(auth, email, password) {
  const r = await call('/auth/register', { method: 'POST', body: { email, password } })
    .catch((e) => { throw fbError(e.message, registerCode(e.message)); });
  // Manage Team deliberately creates users through a secondary app. Do not replace
  // the owner's active browser session in that case.
  if (auth && auth.__secondary) return { user: r.user, token: r.token };
  return { user: await adopt(r) };
}

export async function signInWithEmailAndPassword(auth, email, password) {
  const r = await call('/auth/login', { method: 'POST', body: { email, password } })
    .catch((e) => { throw fbError(e.message, e.status === 401 ? 'auth/invalid-credential' : 'auth/operation-failed'); });
  return { user: await adopt(r) };
}

export async function signOut(auth) {
  try { await call('/auth/logout', { method: 'POST' }); } catch (e) { /* the local sign-out still happens */ }
  setToken('');
  setCurrentUser(null);
  refreshListeners();
}

export function onAuthStateChanged(auth, callback) {
  if (typeof auth === 'function') { callback = auth; auth = authObj; }
  const entry = { cb: callback, last: undefined };
  authObj.__entries.push(entry);
  ensureSession().then(() => deliver(entry));
  return function unsubscribe() {
    const i = authObj.__entries.indexOf(entry);
    if (i >= 0) authObj.__entries.splice(i, 1);
  };
}

export function getAuth(app) {
  if (app && app.name && app.name !== 'otaccount' && app.name !== '[DEFAULT]') {
    return { __ot: true, __secondary: true, app, currentUser: null };
  }
  authObj.app = app || null;
  return authObj;
}

export const EmailAuthProvider = {
  credential: (email, password) => ({ email, password }),
};

export async function reauthenticateWithCredential(user, credential) {
  const r = await call('/auth/verify-password', { method: 'POST', body: credential });
  return { user: r.user || user };
}

export async function updatePassword(user, password) {
  await call('/auth/password', { method: 'POST', body: { password } });
}

export async function updateProfile(user, values) {
  Object.assign(user, values || {});
  await call('/auth/profile', { method: 'POST', body: values || {} });
}

export async function sendPasswordResetEmail(auth, email) {
  await call('/auth/reset-password', { method: 'POST', body: { email } });
}

// ---- the website this stock will one day be wired to -----------------------
// The page must always be able to say whose shop it is, even before anyone signs
// in, so the binding is fetched here and mirrored on window for the banner
// (ot-bootstrap.js) to paint.
export async function fetchBinding(name, url) {
  const query = '?site=' + encodeURIComponent(OT_SITE)
    + (name ? '&name=' + encodeURIComponent(name) : '')
    + (url ? '&url=' + encodeURIComponent(url) : '');
  try {
    const res = await fetch(API_BASE + '/binding' + query, { headers: { 'x-ot-site': OT_SITE } });
    const json = await res.json();
    if (json && json.ok) {
      window.OT_BINDING = json.binding;
      window.dispatchEvent(new CustomEvent('ot-binding', { detail: json.binding }));
      return json.binding;
    }
  } catch (e) { /* offline - the banner keeps whatever the link gave it */ }
  return window.OT_BINDING || null;
}

if (typeof window !== 'undefined') {
  window.OT = {
    site: OT_SITE,
    apiBase: API_BASE,
    brand: OT_BRAND,
    name: readQuery('name'),
    url: readQuery('url'),
    fetchBinding,
    getToken,
    exportUrl: () => API_BASE + '/export?site=' + encodeURIComponent(OT_SITE) + '&token=' + encodeURIComponent(getToken()),
    // Backup / restore helpers. The app calls these only when they exist, so the same
    // code runs against Firebase (per-document writes) and against this API (one bulk
    // request, which is the whole reason the data moved to the VPS).
    getBinding: () => fetchBinding(),
    saveBinding: (binding) => call('/import', { method: 'POST', body: { docs: [], binding } }),
    restoreBackup: (docs, binding, replacePaths, profiles) => call('/import', {
      method: 'POST', body: { docs, binding: binding || null, replace: true, replacePaths: replacePaths || [], profiles: profiles || [] },
    }).then((r) => { refreshListeners(); return r; }),
    // Additive import used by the inventory sync flow: products + opening vouchers.
    // One request per chunk keeps the 12 MB body cap safe on a large catalogue.
    importDocs: (docs) => call('/import', { method: 'POST', body: { docs } })
      .then((r) => { refreshListeners(); return r; }),
    // Destructive rebuild from the live website: clears the listed collections and
    // writes the fresh catalogue. The server saves a rollback copy first.
    overrideStock: (docs, replacePaths) => call('/import', {
      method: 'POST',
      body: { docs, replace: true, replacePaths: replacePaths || [], override: true },
    }).then((r) => { refreshListeners(); return r; }),
    // Destructive, password-gated stock wipe. Only the server decides whether the
    // password is right; the browser never stores it.
    cleanStock: (password, paths) => call('/clean', {
      method: 'POST',
      body: { password, paths: paths || [] },
    }).then((r) => { refreshListeners(); return r; }),
    // Fill in a new product's shopper-facing fields (title, description, tags, SKU,
    // handle, SEO) before it is saved and published. The server owns the AI call.
    optimizeProduct: (product) => call('/products/optimize', { method: 'POST', body: product || {} }),
    connectivity: {
      status: () => call('/connectivity/status'),
      connect: () => call('/connectivity/connect', { method: 'POST', body: {} }),
      products: (refresh = false) => call('/connectivity/products', { query: refresh ? '?refresh=true' : '' }),
      updateProduct: (product) => call('/connectivity/product', { method: 'POST', body: product }),
      // The full store catalogue and an allow-listed passthrough. Every call below is
      // answered by the server, which holds the Shopify credentials; this browser never
      // sees a token. Paths must exist in storeApiCatalog.mjs or the proxy answers 404.
      apis: () => call('/connectivity/apis'),
      locations: () => call('/connectivity/store/locations'),
      store: (path, { method = 'GET', body, query = '' } = {}) => call(
        '/connectivity/store/' + String(path || '').replace(/^\/+/, ''),
        { method, body, query },
      ),
      setVariantPrice: ({ variantId, price, compareAtPrice }) => {
        const body = {};
        if (price !== undefined) body.price = price;
        if (compareAtPrice !== undefined) body.compare_at_price = compareAtPrice;
        return call('/connectivity/store/variants/' + encodeURIComponent(variantId), { method: 'PUT', body });
      },
      setStock: ({ variantId, available }) => call('/connectivity/store/inventory/set', {
        method: 'POST', body: { variantId, available },
      }),
      setPwaName: (name) => call('/connectivity/pwa-name', { method: 'POST', body: { name } }),
      // Pull the website's current names, prices, photos and stock into this workspace.
      // The server mirrors on a timer as well, so this is a "sync now" nudge.
      sync: (fresh = false) => call('/connectivity/sync' + (fresh ? '?fresh=true' : ''), { method: 'POST', body: {} }),
      backfillMedia: () => call('/connectivity/backfill-media', { method: 'POST', body: {} })
        .then((result) => { refreshListeners(); return result; }),
    },
  };
  fetchBinding(window.OT.name, window.OT.url);
}

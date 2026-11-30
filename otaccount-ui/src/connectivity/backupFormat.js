// ============================================================================
// 💾 BACKUP FORMAT — one parser for OTACCOUNT, NADSTOCK and server exports
// ============================================================================
// The two apps have shipped three backup shapes over time:
//   1. OTACCOUNT v2 / server export: { format:'otaccount-backup', docs:[{path,id,data}] }
//   2. NADSTOCK (brandsinvent):      { appId:'brandsinvent', data:{ products:[…], … } }
//   3. ad-hoc Firestore dumps:       { collections:{…} } or top-level collection arrays
//
// normalizeBackup() turns any of them into the same document list, rewrites the
// user scope to the account being restored into, drops credential fields, and
// lists every collection path so an exact restore can also clear ones that were
// empty in the backup.
// ============================================================================

export const APP_ID = "brandsinvent-599bb";

export const KNOWN_COLLECTIONS = [
  "products",
  "purchaseInvoices",
  "salesVouchers",
  "salesOrders",
  "team_members",
  "solutionCentre",
];

const SECRET_FIELDS = ["salt", "hash", "password", "passwordHash", "token", "session"];

const collectionPath = (appId, scope, name) => `artifacts/${appId}/users/${scope}/${name}`;

function cleanData(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const copy = { ...value };
  for (const field of SECRET_FIELDS) delete copy[field];
  return copy;
}

function entryId(entry, index) {
  return String(entry.id || entry.uid || entry.key || entry.docId || `restored-${index + 1}`);
}

function entryData(entry) {
  if (entry.data && typeof entry.data === "object" && !Array.isArray(entry.data)) return cleanData(entry.data);
  const copy = { ...entry };
  for (const field of ["id", "uid", "key", "docId", "path", "collection"]) delete copy[field];
  return cleanData(copy);
}

/** @returns {{docs:Array,paths:Array,counts:Object,binding:Object|null,localCache:Object,source:string,exportedAt:string}} */
export function normalizeBackup(raw, { appId = APP_ID, scope } = {}) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("This file is not a backup.");
  }

  const docs = [];
  const keys = new Set();
  const add = (path, id, data) => {
    if (!path) return;
    const docId = String(id || "").trim() || `restored-${docs.length + 1}`;
    const key = `${path}\u0000${docId}`;
    if (keys.has(key)) return;
    keys.add(key);
    docs.push({ path, id: docId, data: data && typeof data === "object" && !Array.isArray(data) ? cleanData(data) : {} });
  };
  const resolvePath = (path) => {
    if (!path) return "";
    const text = String(path);
    if (!scope) return text;
    // Restore into the account that is currently signed in, whichever user the
    // backup came from.
    return text.replace(/^artifacts\/[^/]+\/users\/[^/]+/, `artifacts/${appId}/users/${scope}`);
  };

  // ---- shape 1: docs with paths ------------------------------------------
  if (Array.isArray(raw.docs)) {
    raw.docs.forEach((entry, index) => {
      if (!entry || typeof entry !== "object") return;
      const collection = entry.collection || (entry.path && !String(entry.path).includes("/") ? entry.path : "");
      const path = entry.path ? resolvePath(entry.path) : (collection ? collectionPath(appId, scope, collection) : "");
      add(path, entryId(entry, index), entry.data ?? entryData(entry));
    });
  } else if (raw.docs && typeof raw.docs === "object") {
    for (const [path, entries] of Object.entries(raw.docs)) {
      const resolved = resolvePath(path);
      if (Array.isArray(entries)) {
        entries.forEach((entry, index) => add(resolved, entryId(entry, index), entry.data ?? entryData(entry)));
      } else if (entries && typeof entries === "object") {
        for (const [id, data] of Object.entries(entries)) add(resolved, id, data);
      }
    }
  }

  // ---- shapes 2 and 3: collection buckets --------------------------------
  const buckets = [
    raw.data && typeof raw.data === "object" && !Array.isArray(raw.data) ? raw.data : null,
    raw.collections && typeof raw.collections === "object" ? raw.collections : null,
    raw,
  ].filter(Boolean);

  for (const bucket of buckets) {
    for (const [name, value] of Object.entries(bucket)) {
      if (!KNOWN_COLLECTIONS.includes(name)) continue;
      if (Array.isArray(value)) {
        value.forEach((entry, index) => {
          if (!entry || typeof entry !== "object") return;
          add(collectionPath(appId, scope, name), entryId(entry, index), entryData(entry));
        });
      } else if (value && typeof value === "object") {
        for (const [id, data] of Object.entries(value)) add(collectionPath(appId, scope, name), id, data);
      }
    }
  }

  if (docs.length === 0) {
    throw new Error("No products, invoices, vouchers or orders were found in this file.");
  }

  const paths = new Set(docs.map((doc) => doc.path));
  if (scope) {
    for (const name of KNOWN_COLLECTIONS) paths.add(collectionPath(appId, scope, name));
  }

  const counts = {};
  for (const doc of docs) {
    const name = doc.path.split("/").pop();
    counts[name] = (counts[name] || 0) + 1;
  }

  // The export also carries the auth account list. Keep its display fields so a
  // restore does not lose them, minus anything that grants access.
  const profiles = [];
  if (Array.isArray(raw.profiles)) {
    for (const entry of raw.profiles) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      const uid = String(entry.uid || "").trim();
      if (!uid) continue;
      profiles.push({ ...cleanData(entry), uid });
    }
  }

  return {
    docs,
    paths: [...paths],
    counts,
    profiles,
    binding: raw.binding && typeof raw.binding === "object" ? raw.binding : null,
    localCache: raw.localCache && typeof raw.localCache === "object" ? raw.localCache : {},
    source: raw.format || raw.app || raw.appId || raw.ui || "backup",
    exportedAt: raw.exportedAt || raw.timestamp || "",
    site: raw.site || "",
  };
}

export function describeBackup(parsed) {
  const parts = Object.entries(parsed.counts || {}).map(([name, count]) => `${count} ${name}`);
  if (parsed.profiles?.length) parts.push(`${parsed.profiles.length} profile(s)`);
  const when = parsed.exportedAt ? ` · ${parsed.exportedAt}` : "";
  return `${parts.join(", ") || "no records"}${when}`;
}

/** localStorage keys that must never travel in a backup. */
export function safeLocalCache(cache) {
  const out = {};
  for (const [key, value] of Object.entries(cache || {})) {
    if (/token|password|secret/i.test(key)) continue;
    out[key] = value;
  }
  return out;
}

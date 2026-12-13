// ============================================================================
// 🏢 ACCPRO DATA CENTRE — company records synced from the ACCPRO desktop app
// ============================================================================
// ACCPRO users can make a company live either on Firebase (original) or on this
// VPS. This module is the VPS side of that second option.
//
// Storage: SQLite (node:sqlite, Node 22.5+) with a JSON-file fallback for older
// Node — same two-mode approach as commissionApi.mjs, so the server always runs.
//   data/accpro/accpro.db     (preferred)
//   data/accpro/accpro.json   (fallback)
//
// Identity: the desktop app sends its Firebase ID token. We verify it with
// firebase-admin and key every company to that UID. Licensing stays in Firebase,
// so a VPS company is still a licensed company.
//
// Browser access for the /accpro/ dashboard uses the workshop admin token
// (x-admin-token, same as admin.html), fail-closed when ADMIN_TOKEN is unset.
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.ACCPRO_DATA_DIR || path.join(__dirname, 'data', 'accpro');
const DB_FILE = path.join(DATA_DIR, 'accpro.db');
const JSON_FILE = path.join(DATA_DIR, 'accpro.json');
const MAX_RECORDS_PER_PUSH = 2000;
const MAX_PULL_LIMIT = 1000;
const VERSION = '1.0.0';

const require = createRequire(import.meta.url);

let DatabaseSync = null;
try { ({ DatabaseSync } = require('node:sqlite')); } catch (_e) { DatabaseSync = null; }

let store = null;
let lastUpdatedAt = 0;
let lastSeq = 0;              // strictly increasing, survives restarts (see migration)

const nextSeq = () => ++lastSeq;

const nowMonotonic = () => {
    const now = Date.now();
    lastUpdatedAt = now > lastUpdatedAt ? now : lastUpdatedAt + 1;
    return lastUpdatedAt;
};

const ensureDir = () => { try { fs.mkdirSync(DATA_DIR, { recursive: true }); } catch (_e) { /* exists */ } };

// ──────────────────────────────────────────────────────────────── SQLite store

function createSqliteStore() {
    if (!DatabaseSync) return null;
    ensureDir();
    const db = new DatabaseSync(DB_FILE);
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA synchronous = NORMAL;');
    db.exec('PRAGMA busy_timeout = 5000;');
    db.exec(`
        CREATE TABLE IF NOT EXISTS accpro_company (
            company_id     TEXT PRIMARY KEY,
            name           TEXT NOT NULL,
            owner_uid      TEXT NOT NULL,
            owner_email    TEXT,
            created_by     TEXT,
            stats          TEXT,
            record_count   INTEGER NOT NULL DEFAULT 0,
            created_at     INTEGER NOT NULL,
            updated_at     INTEGER NOT NULL,
            last_synced_at INTEGER
        );
        CREATE TABLE IF NOT EXISTS accpro_record (
            company_id      TEXT NOT NULL,
            id              TEXT NOT NULL,
            collection_name TEXT NOT NULL,
            body            TEXT NOT NULL,
            doc_ts          INTEGER NOT NULL,
            updated_at      INTEGER NOT NULL,
            deleted         INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (company_id, id)
        );
        CREATE INDEX IF NOT EXISTS idx_accpro_record_updated
            ON accpro_record (company_id, updated_at);
    `);

    // A monotonic sequence beats a timestamp as a cursor: millisecond collisions and
    // clock changes cannot make a client miss records.
    try { db.exec('ALTER TABLE accpro_record ADD COLUMN seq INTEGER NOT NULL DEFAULT 0'); } catch (_e) { /* exists */ }
    try {
        db.exec('CREATE INDEX IF NOT EXISTS idx_accpro_record_seq ON accpro_record (company_id, seq)');
        const legacy = db.prepare('SELECT COUNT(*) AS c FROM accpro_record WHERE seq = 0').get();
        if (legacy && Number(legacy.c) > 0) {
            db.exec('UPDATE accpro_record SET seq = rowid WHERE seq = 0');
        }
        const maxSeq = db.prepare('SELECT MAX(seq) AS m FROM accpro_record').get();
        lastSeq = Number(maxSeq?.m) || 0;
    } catch (e) {
        console.warn('[ACCPRO] seq migration:', e?.message || e);
    }

    try {
        const row = db.prepare('SELECT MAX(updated_at) AS m FROM accpro_record').get();
        if (row && Number(row.m) > lastUpdatedAt) lastUpdatedAt = Number(row.m);
    } catch (_e) { /* empty table */ }

    const readCompany = (id) => {
        const row = db.prepare('SELECT * FROM accpro_company WHERE company_id = ?').get(String(id));
        if (!row) return null;
        return {
            id: row.company_id,
            name: row.name,
            ownerUid: row.owner_uid,
            ownerEmail: row.owner_email || '',
            createdBy: row.created_by || '',
            stats: row.stats ? JSON.parse(row.stats) : null,
            recordCount: Number(row.record_count) || 0,
            createdAt: Number(row.created_at) || 0,
            updatedAt: Number(row.updated_at) || 0,
            lastSyncedAt: Number(row.last_synced_at) || 0
        };
    };

    return {
        mode: 'sqlite',
        file: DB_FILE,

        getCompany: readCompany,

        listCompanies() {
            return db.prepare('SELECT company_id FROM accpro_company ORDER BY updated_at DESC')
                .all()
                .map((row) => readCompany(row.company_id))
                .filter(Boolean);
        },

        upsertCompany(company) {
            const existing = readCompany(company.id);
            const at = nowMonotonic();
            if (!existing) {
                db.prepare(`INSERT INTO accpro_company
                    (company_id, name, owner_uid, owner_email, created_by, stats, record_count, created_at, updated_at, last_synced_at)
                    VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`)
                    .run(company.id, company.name, company.ownerUid, company.ownerEmail || '',
                        company.createdBy || '', company.stats ? JSON.stringify(company.stats) : null,
                        at, at, at);
            } else {
                db.prepare(`UPDATE accpro_company SET name = ?, stats = ?, updated_at = ?, last_synced_at = ?
                    WHERE company_id = ?`)
                    .run(company.name || existing.name,
                        company.stats ? JSON.stringify(company.stats) : JSON.stringify(existing.stats || null),
                        at, at, company.id);
            }
            return readCompany(company.id);
        },

        deleteCompany(id) {
            db.prepare('DELETE FROM accpro_record WHERE company_id = ?').run(String(id));
            db.prepare('DELETE FROM accpro_company WHERE company_id = ?').run(String(id));
        },

        pushRecords(companyId, records) {
            let upserted = 0;
            let cursor = 0;
            const insert = db.prepare(`INSERT INTO accpro_record
                (company_id, id, collection_name, body, doc_ts, updated_at, deleted, seq)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(company_id, id) DO UPDATE SET
                    collection_name = excluded.collection_name,
                    body = excluded.body,
                    doc_ts = excluded.doc_ts,
                    updated_at = excluded.updated_at,
                    deleted = excluded.deleted,
                    seq = excluded.seq`);
            // One transaction per batch: without it SQLite commits (and fsyncs) 1500 times.
            db.exec('BEGIN');
            try {
                for (const record of records) {
                    if (!record || !record.id) continue;
                    const at = nowMonotonic();
                    const seq = nextSeq();
                    insert.run(String(companyId), String(record.id), String(record.collectionName || ''),
                        JSON.stringify(record.data === undefined ? {} : record.data),
                        Number(record.timestamp) || at, at, record.deleted ? 1 : 0, seq);
                    upserted++;
                    cursor = seq;
                }
                db.exec('COMMIT');
            } catch (batchErr) {
                try { db.exec('ROLLBACK'); } catch (_e) { /* already rolled back */ }
                throw batchErr;
            }
            const countRow = db.prepare('SELECT COUNT(*) AS c FROM accpro_record WHERE company_id = ? AND deleted = 0').get(String(companyId));
            db.prepare('UPDATE accpro_company SET record_count = ?, last_synced_at = ?, updated_at = ? WHERE company_id = ?')
                .run(Number(countRow?.c) || 0, nowMonotonic(), nowMonotonic(), String(companyId));
            return { upserted, cursor };
        },

        pullRecords(companyId, since, limit) {
            const rows = db.prepare(`SELECT * FROM accpro_record
                WHERE company_id = ? AND seq > ?
                ORDER BY seq ASC LIMIT ?`)
                .all(String(companyId), Number(since) || 0, limit);
            return decodePage(rows, since);
        },

        companyBytes(companyId) {
            const row = db.prepare('SELECT SUM(LENGTH(body)) AS b FROM accpro_record WHERE company_id = ?').get(String(companyId));
            return Number(row?.b) || 0;
        },

        backup(companyId) {
            const rows = db.prepare('SELECT * FROM accpro_record WHERE company_id = ? ORDER BY updated_at ASC')
                .all(String(companyId));
            return { company: readCompany(companyId), records: decodePage(rows, 0).records };
        },

        summary() {
            const companies = db.prepare('SELECT COUNT(*) AS c FROM accpro_company').get();
            const records = db.prepare('SELECT COUNT(*) AS c, SUM(LENGTH(body)) AS b FROM accpro_record WHERE deleted = 0').get();
            return {
                companies: Number(companies?.c) || 0,
                records: Number(records?.c) || 0,
                bytes: Number(records?.b) || 0
            };
        }
    };
}

// ──────────────────────────────────────────────────────────────── JSON store

function createJsonStore() {
    ensureDir();
    let data = { companies: {}, records: {} };
    try {
        if (fs.existsSync(JSON_FILE)) {
            const parsed = JSON.parse(fs.readFileSync(JSON_FILE, 'utf8'));
            if (parsed && typeof parsed === 'object') {
                data = { companies: parsed.companies || {}, records: parsed.records || {} };
            }
        }
    } catch (e) {
        console.warn('[ACCPRO] ignoring unreadable store file:', e?.message || e);
    }

    // The JSON fallback must use the same monotonically increasing cursor as SQLite.
    let jsonLastSeq = 0;
    for (const bucket of Object.values(data.records || {})) {
        for (const record of Object.values(bucket || {})) {
            if (!Number(record.seq) && Number(record.updatedAt)) record.seq = Number(record.updatedAt);
            jsonLastSeq = Math.max(jsonLastSeq, Number(record.seq) || 0);
        }
    }
    lastSeq = Math.max(lastSeq, jsonLastSeq);

    const flush = () => {
        try {
            const tmp = `${JSON_FILE}.tmp`;
            fs.writeFileSync(tmp, JSON.stringify(data));
            fs.renameSync(tmp, JSON_FILE);
        } catch (e) {
            console.error('[ACCPRO] could not persist store:', e?.message || e);
        }
    };

    for (const records of Object.values(data.records)) {
        for (const record of Object.values(records)) {
            if (Number(record.updatedAt) > lastUpdatedAt) lastUpdatedAt = Number(record.updatedAt);
        }
    }

    const listFor = (companyId) => (data.records[String(companyId)] = data.records[String(companyId)] || {});

    const view = (companyId) => {
        const company = data.companies[String(companyId)];
        if (!company) return null;
        return {
            ...company,
            recordCount: Object.values(listFor(companyId)).filter((r) => !r.deleted).length
        };
    };

    return {
        mode: 'json',
        file: JSON_FILE,

        getCompany: view,

        listCompanies() {
            return Object.keys(data.companies)
                .map(view)
                .filter(Boolean)
                .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
        },

        upsertCompany(company) {
            const at = nowMonotonic();
            const existing = data.companies[String(company.id)] || {};
            data.companies[String(company.id)] = {
                id: String(company.id),
                name: company.name || existing.name || 'Untitled',
                ownerUid: company.ownerUid || existing.ownerUid || '',
                ownerEmail: company.ownerEmail || existing.ownerEmail || '',
                createdBy: company.createdBy || existing.createdBy || '',
                stats: company.stats || existing.stats || null,
                createdAt: existing.createdAt || at,
                updatedAt: at,
                lastSyncedAt: at
            };
            listFor(company.id);
            flush();
            return view(company.id);
        },

        deleteCompany(id) {
            delete data.records[String(id)];
            delete data.companies[String(id)];
            flush();
        },

        pushRecords(companyId, records) {
            const bucket = listFor(companyId);
            let upserted = 0;
            let cursor = 0;
            for (const record of records) {
                if (!record || !record.id) continue;
                const at = nowMonotonic();
                const seq = nextSeq();
                bucket[String(record.id)] = {
                    id: String(record.id),
                    collectionName: String(record.collectionName || ''),
                    data: record.data === undefined ? {} : record.data,
                    timestamp: Number(record.timestamp) || at,
                    updatedAt: at,
                    seq,
                    deleted: !!record.deleted
                };
                upserted++;
                cursor = seq;
            }
            const company = data.companies[String(companyId)];
            if (company) {
                company.recordCount = Object.values(bucket).filter((r) => !r.deleted).length;
                company.lastSyncedAt = nowMonotonic();
            }
            flush();
            return { upserted, cursor };
        },

        pullRecords(companyId, since, limit) {
            const rows = Object.values(listFor(companyId))
                .filter((r) => Number(r.seq) > Number(since || 0))
                .sort((a, b) => Number(a.seq) - Number(b.seq))
                .slice(0, limit);
            return decodePage(rows, since);
        },

        companyBytes(companyId) {
            return Object.values(listFor(companyId))
                .reduce((sum, record) => sum + Buffer.byteLength(JSON.stringify(record.data || {})), 0);
        },

        backup(companyId) {
            return {
                company: view(companyId),
                records: decodePage(Object.values(listFor(companyId)), 0).records
            };
        },

        summary() {
            const companies = Object.keys(data.companies).length;
            let records = 0;
            let bytes = 0;
            for (const bucket of Object.values(data.records)) {
                for (const record of Object.values(bucket)) {
                    if (record.deleted) continue;
                    records++;
                    bytes += Buffer.byteLength(JSON.stringify(record.data || {}));
                }
            }
            return { companies, records, bytes };
        }
    };
}

/** Shared row → wire shape, so both stores return identical JSON. */
function decodePage(rows, since) {
    const records = rows.map((row) => ({
        id: row.id,
        collectionName: row.collection_name !== undefined ? row.collection_name : row.collectionName,
        data: typeof row.body === 'string' ? safeParse(row.body) : (row.data || {}),
        timestamp: Number(row.doc_ts !== undefined ? row.doc_ts : row.timestamp) || 0,
        deleted: Number(row.deleted) === 1 || row.deleted === true
    }));
    const cursor = rows.length
        ? Math.max(...rows.map((row) => Number(row.seq) || 0))
        : Number(since) || 0;
    // Pull until an empty page is returned. This keeps 500-record pages from
    // stopping early when the server's maximum page size is larger.
    return { records, cursor, hasMore: rows.length > 0 };
}

const safeParse = (text) => { try { return JSON.parse(text); } catch (_e) { return {}; } };

export const getAccProStore = () => {
    if (!store) store = createSqliteStore() || createJsonStore();
    return store;
};

// ──────────────────────────────────────────────────────────────────── auth

let adminAuthPromise = null;

/** firebase-admin is CJS; ESM interop has varied across versions. Find the real API. */
const resolveAdminSdk = (mod) => {
    const candidates = [mod && mod.default && mod.default.default, mod && mod.default, mod];
    return candidates.find((candidate) => candidate && typeof candidate.auth === 'function') || null;
};

const getFirebaseAuth = async () => {
    if (!adminAuthPromise) {
        adminAuthPromise = (async () => {
            const mod = await import('firebase-admin');
            const admin = resolveAdminSdk(mod);
            if (!admin) throw new Error('firebase-admin auth API not found in module');
            if (!admin.apps || admin.apps.length === 0) admin.initializeApp();
            return admin.auth();
        })().catch((err) => {
            adminAuthPromise = null;
            throw err;
        });
    }
    return adminAuthPromise;
};

const readBearer = (req) => {
    const header = String(req.headers.authorization || '');
    const match = /^Bearer\s+(.+)$/i.exec(header);
    return match ? match[1].trim() : '';
};

// ACCPRO's Firebase project is `cashshams`, while this server's admin SDK belongs to
// the workshop project. Verifying a cashshams token with the wrong project fails, so
// fall back to Google's Identity Toolkit lookup, which needs only the public Web API
// key that already ships inside the ACCPRO bundle.
const ACCPRO_FIREBASE_API_KEY = process.env.ACCPRO_FIREBASE_API_KEY || 'AIzaSyDaKgWXJiz_NTYo4NBCXhVZ7qIo9SwkooY';
let adminVerificationUnusable = false;

const verifyWithIdentityToolkit = async (idToken) => {
    try {
        const res = await fetch(
            `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${ACCPRO_FIREBASE_API_KEY}`,
            { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken }) }
        );
        if (!res.ok) {
            const text = await res.text();
            console.warn('[ACCPRO] token lookup failed:', res.status, String(text).slice(0, 200));
            return null;
        }
        const data = await res.json();
        const account = data && Array.isArray(data.users) ? data.users[0] : null;
        if (!account || !account.localId) return null;
        return { uid: account.localId, email: String(account.email || '').toLowerCase() };
    } catch (e) {
        console.warn('[ACCPRO] token lookup error:', e?.message || e);
        return null;
    }
};

// Verifying a token used to cost a ~260ms round trip to Google on EVERY request.
// Tokens are valid for an hour, so a short-lived cache removes that entirely.
const TOKEN_CACHE_TTL_MS = 10 * 60 * 1000;
const TOKEN_CACHE_MAX = 500;
const tokenCache = new Map(); // sha256(token) -> { uid, email, expiresAt }

const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

const readCachedToken = (token) => {
    const key = hashToken(token);
    const hit = tokenCache.get(key);
    if (!hit) return null;
    if (hit.expiresAt <= Date.now()) {
        tokenCache.delete(key);
        return null;
    }
    // Refresh recency so the oldest entries are the ones evicted.
    tokenCache.delete(key);
    tokenCache.set(key, hit);
    return { uid: hit.uid, email: hit.email };
};

const writeCachedToken = (token, user) => {
    tokenCache.set(hashToken(token), {
        uid: user.uid,
        email: user.email,
        expiresAt: Date.now() + TOKEN_CACHE_TTL_MS
    });
    while (tokenCache.size > TOKEN_CACHE_MAX) {
        const oldest = tokenCache.keys().next().value;
        if (oldest === undefined) break;
        tokenCache.delete(oldest);
    }
};

const verifyAnyIdToken = async (idToken) => {
    const cached = readCachedToken(idToken);
    if (cached) return cached;

    let user = null;
    if (!adminVerificationUnusable) {
        try {
            const auth = await getFirebaseAuth();
            const decoded = await auth.verifyIdToken(idToken);
            user = { uid: decoded.uid, email: String(decoded.email || '').toLowerCase() };
        } catch (e) {
            const code = String(e?.code || '');
            const message = String(e?.message || '');
            // A real auth/* rejection is just a bad token. Anything else means the admin
            // SDK cannot serve this project (wrong project, no credentials, bad interop),
            // so switch to the lookup once instead of retrying on every request.
            const tokenProblem = code.startsWith('auth/') && !/aud|audience|project|issuer/i.test(message);
            if (tokenProblem) {
                console.warn('[ACCPRO] admin verify rejected token:', code);
            } else {
                adminVerificationUnusable = true;
                console.warn('[ACCPRO] admin SDK cannot verify ACCPRO tokens, using token lookup:', message);
            }
        }
    }
    if (!user) user = await verifyWithIdentityToolkit(idToken);
    if (user) writeCachedToken(idToken, user);
    return user;
};

const requireUser = async (req, res) => {
    const token = readBearer(req);
    if (!token) {
        res.status(401).json({ error: 'Missing Firebase ID token' });
        return null;
    }
    const user = await verifyAnyIdToken(token);
    if (!user) {
        res.status(401).json({ error: 'Invalid or expired token' });
        return null;
    }
    return { ...user, licence: readLicence(req) };
};

const adminConfigured = () => !!process.env.ADMIN_TOKEN;

const adminOk = (req) => {
    const expected = String(process.env.ADMIN_TOKEN || '');
    if (!expected) return false;
    const given = String(req.headers['x-admin-token'] || '');
    if (!given || given.length !== expected.length) return false;
    try { return crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected)); } catch (_e) { return false; }
};

/** Fail-closed admin gate, mirroring makeAdminGuard's behaviour. */
const requireAdmin = (req, res, next) => {
    if (!adminConfigured()) {
        return res.status(503).json({ error: 'ADMIN_TOKEN is not set on the server' });
    }
    if (!adminOk(req)) return res.status(401).json({ error: 'Admin token required' });
    return next();
};

/** Licence identity sent by the desktop app (stable across devices, unlike the UID). */
const readLicence = (req) => ({
    email: String(req.headers['x-accpro-license-email'] || '').toLowerCase().trim(),
    key: String(req.headers['x-accpro-license-key'] || '').trim()
});

/**
 * A company is reachable by its creator's UID, its owner email, or the ACCPRO
 * licence that registered it. The licence is what makes a company visible on a
 * second PC, exactly like the Firebase registry's ownerEmail/licenseKey filter.
 */
const ownsCompany = (company, user) => {
    if (!company || !user) return false;
    const licence = user.licence || {};
    const owners = [
        company.ownerUid,
        String(company.ownerEmail || '').toLowerCase(),
        String(company.createdBy || '').toLowerCase()
    ].filter(Boolean);
    const callers = [
        user.uid,
        String(user.email || '').toLowerCase(),
        String(licence.email || '').toLowerCase(),
        String(licence.key || '').toLowerCase()
    ].filter(Boolean);
    return callers.some((value) => owners.includes(value));
};

const publicCompany = (company) => ({
    id: company.id,
    name: company.name,
    ownerEmail: company.ownerEmail || '',
    createdBy: company.createdBy || '',
    stats: company.stats || null,
    recordCount: company.recordCount || 0,
    createdAt: company.createdAt || 0,
    updatedAt: company.updatedAt || 0,
    lastSyncedAt: company.lastSyncedAt || 0
});

const adminCompany = (company) => ({
    ...publicCompany(company),
    ownerUid: company.ownerUid || '',
    bytes: (() => { try { return getAccProStore().companyBytes(company.id); } catch (_e) { return 0; } })()
});

// ─────────────────────────────────────────────────────────── live stream
// One long-lived response per connected desktop app. Pushing a batch notifies the
// other devices immediately, instead of waiting for their 45s poll.
const streamClients = new Map(); // companyId -> Set<res>
const socketClients = new Map(); // companyId -> Set<WebSocket>

const publishRecordChange = (companyId, cursor, origin = '', records = null) => {
    const clients = streamClients.get(String(companyId));
    const payload = { companyId, cursor, origin, ...(records ? { records } : {}) };
    if (clients && clients.size > 0) {
        const ssePayload = `data: ${JSON.stringify(payload)}\n\n`;
        for (const res of clients) {
            try {
                res.write(ssePayload);
                if (typeof res.flush === 'function') res.flush();
            } catch (_e) { clients.delete(res); }
        }
    }

    const sockets = socketClients.get(String(companyId));
    if (sockets && sockets.size > 0) {
        const socketPayload = JSON.stringify(payload);
        for (const socket of sockets) {
            try {
                if (socket.readyState === WebSocket.OPEN) socket.send(socketPayload);
            } catch (_e) { sockets.delete(socket); }
        }
    }
};

export function attachAccProWebSocket(server) {
    const wss = new WebSocketServer({ noServer: true });

    server.on('upgrade', (req, socket, head) => {
        const url = new URL(req.url || '/', 'http://localhost');
        const match = /^\/api\/accpro\/ws\/([^/?]+)$/.exec(url.pathname);
        if (!match) return;

        wss.handleUpgrade(req, socket, head, (ws) => {
            wss.emit('connection', ws, req, decodeURIComponent(match[1]), url);
        });
    });

    wss.on('connection', async (socket, req, companyId, url) => {
        const token = String(url.searchParams.get('token') || '');
        if (!token) { socket.close(1008, 'Missing Firebase ID token'); return; }

        try {
            const user = await verifyAnyIdToken(token);
            if (!user) { socket.close(1008, 'Invalid Firebase ID token'); return; }

            const company = getAccProStore().getCompany(companyId);
            const licence = {
                email: String(url.searchParams.get('licenseEmail') || '').toLowerCase(),
                key: String(url.searchParams.get('licenseKey') || '')
            };
            if (company && !ownsCompany(company, { ...user, licence })) {
                socket.close(1008, 'Not your company');
                return;
            }

            const clients = socketClients.get(companyId) || new Set();
            socketClients.set(companyId, clients);
            clients.add(socket);

            socket.send(JSON.stringify({ companyId, connected: true }));
            const heartbeat = setInterval(() => {
                if (socket.readyState === WebSocket.OPEN) {
                    socket.ping();
                }
            }, 15000);

            socket.on('close', () => {
                clearInterval(heartbeat);
                clients.delete(socket);
                if (clients.size === 0) socketClients.delete(companyId);
            });
            socket.on('error', () => socket.close());
        } catch (e) {
            socket.close(1011, e?.message || 'ACCPRO WebSocket unavailable');
        }
    });

    return wss;
}

// ──────────────────────────────────────────────────────────────── routes

export function registerAccProRoutes(app) {
    const base = '/api/accpro';

    // CORS: the ACCPRO app runs on cashshams.web.app / localhost, not on this host.
    // Bearer tokens (not cookies) are used, so a wildcard origin is safe here.
    app.use(base, (req, res, next) => {
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'content-type, authorization, x-admin-token, x-accpro-license-email, x-accpro-license-key, x-accpro-device, content-encoding');
        res.setHeader('Access-Control-Max-Age', '86400');
        if (req.method === 'OPTIONS') return res.status(204).end();
        return next();
    });

    app.get(`${base}/health`, (req, res) => {
        const s = getAccProStore();
        res.json({ ok: true, version: VERSION, time: Date.now(), store: s.mode });
    });

    // ---- registry (desktop clients, Firebase token) ----------------------
    app.get(`${base}/registry`, async (req, res) => {
        const user = await requireUser(req, res);
        if (!user) return;
        try {
            const companies = getAccProStore().listCompanies()
                .filter((company) => ownsCompany(company, user))
                .map(publicCompany);
            res.json({ companies });
        } catch (e) {
            res.status(503).json({ error: e?.message || 'store unavailable' });
        }
    });

    app.post(`${base}/registry`, async (req, res) => {
        const user = await requireUser(req, res);
        if (!user) return;
        try {
            const body = req.body || {};
            const companyId = String(body.companyId || '').trim();
            if (!companyId) return res.status(400).json({ error: 'companyId is required' });

            const s = getAccProStore();
            const existing = s.getCompany(companyId);
            if (existing && !ownsCompany(existing, user)) {
                return res.status(403).json({ error: 'This company belongs to another account' });
            }
            const company = s.upsertCompany({
                id: companyId,
                name: String(body.name || existing?.name || 'Untitled Company').trim(),
                ownerUid: existing?.ownerUid || user.uid,
                ownerEmail: existing?.ownerEmail || user.licence.email || user.email,
                createdBy: String(body.createdBy || existing?.createdBy || user.licence.key || user.licence.email || user.email || ''),
                stats: body.stats || existing?.stats || null
            });
            res.json({ ok: true, company: publicCompany(company) });
        } catch (e) {
            res.status(503).json({ error: e?.message || 'store unavailable' });
        }
    });

    app.patch(`${base}/registry/:companyId`, async (req, res) => {
        const user = await requireUser(req, res);
        if (!user) return;
        try {
            const s = getAccProStore();
            const id = String(req.params.companyId);
            const existing = s.getCompany(id);
            if (!existing) return res.status(404).json({ error: 'Unknown company' });
            if (!ownsCompany(existing, user) && !adminOk(req)) return res.status(403).json({ error: 'Not your company' });
            const body = req.body || {};
            s.upsertCompany({
                ...existing,
                name: body.name || existing.name,
                stats: body.stats || existing.stats
            });
            res.json({ ok: true });
        } catch (e) {
            res.status(503).json({ error: e?.message || 'store unavailable' });
        }
    });

    app.delete(`${base}/registry/:companyId`, async (req, res) => {
        const user = await requireUser(req, res);
        if (!user) return;
        try {
            const s = getAccProStore();
            const id = String(req.params.companyId);
            const existing = s.getCompany(id);
            // Idempotent: deleting something already gone is a success, never a 404.
            if (!existing) return res.json({ ok: true, alreadyDeleted: true });
            if (!ownsCompany(existing, user) && !adminOk(req)) return res.status(403).json({ error: 'Not your company' });
            s.deleteCompany(id);
            res.json({ ok: true });
        } catch (e) {
            res.status(503).json({ error: e?.message || 'store unavailable' });
        }
    });

    // ---- records (desktop clients, Firebase token) -----------------------
    const guardCompany = async (req, res) => {
        const user = await requireUser(req, res);
        if (!user) return null;
        const s = getAccProStore();
        const id = String(req.params.companyId);
        const company = s.getCompany(id);
        if (!company) { res.status(404).json({ error: 'Unknown company' }); return null; }
        if (!ownsCompany(company, user)) { res.status(403).json({ error: 'Not your company' }); return null; }
        return { company, user, store: s };
    };

    app.get(`${base}/company/:companyId/records`, async (req, res) => {
        const user = await requireUser(req, res);
        if (!user) return;
        try {
            const s = getAccProStore();
            const id = String(req.params.companyId);
            const since = Number(req.query.since) || 0;
            const limit = Math.min(MAX_PULL_LIMIT, Math.max(1, Number(req.query.limit) || MAX_PULL_LIMIT));
            const company = s.getCompany(id);
            // Empty page for a company we have never seen: nothing to leak, no 404 noise
            // from the 45s background sync.
            if (!company) return res.json({ records: [], cursor: since, hasMore: false });
            if (!ownsCompany(company, user)) return res.status(403).json({ error: 'Not your company' });
            res.json(s.pullRecords(id, since, limit));
        } catch (e) {
            res.status(503).json({ error: e?.message || 'store unavailable' });
        }
    });

    app.post(`${base}/company/:companyId/records`, async (req, res) => {
        const user = await requireUser(req, res);
        if (!user) return;
        try {
            const s = getAccProStore();
            const id = String(req.params.companyId);
            const records = Array.isArray(req.body?.records) ? req.body.records : null;
            if (!records) return res.status(400).json({ error: 'records[] is required' });
            if (records.length > MAX_RECORDS_PER_PUSH) {
                return res.status(413).json({ error: `At most ${MAX_RECORDS_PER_PUSH} records per request` });
            }

            // The desktop app pushes its first batch before it registers the company,
            // so the registry row is created on demand from the token's identity.
            let company = s.getCompany(id);
            if (!company) {
                try {
                    company = s.upsertCompany({
                        id,
                        name: String(req.body?.companyName || 'Untitled Company').trim(),
                        ownerUid: user.uid,
                        ownerEmail: user.licence.email || user.email,
                        createdBy: user.licence.key || user.licence.email || user.email || '',
                        stats: null
                    });
                } catch (createErr) {
                    // Parallel batches can race to create the same company; the winner's row wins.
                    company = s.getCompany(id);
                    if (!company) throw createErr;
                }
            } else if (!ownsCompany(company, user)) {
                return res.status(403).json({ error: 'Not your company' });
            }

            const result = s.pushRecords(company.id, records);
            publishRecordChange(
                company.id,
                result.cursor,
                String(req.headers['x-accpro-device'] || ''),
                records
            );
            res.json({ ok: true, ...result });
        } catch (e) {
            res.status(503).json({ error: e?.message || 'store unavailable' });
        }
    });

    app.delete(`${base}/company/:companyId`, async (req, res) => {
        const user = await requireUser(req, res);
        if (!user) return;
        try {
            const s = getAccProStore();
            const id = String(req.params.companyId);
            const existing = s.getCompany(id);
            // Idempotent, and ownership still enforced when the company exists.
            if (!existing) return res.json({ ok: true, alreadyDeleted: true });
            if (!ownsCompany(existing, user)) return res.status(403).json({ error: 'Not your company' });
            s.deleteCompany(id);
            res.json({ ok: true });
        } catch (e) {
            res.status(503).json({ error: e?.message || 'store unavailable' });
        }
    });

    // ---- live change stream (desktop clients) ----------------------------
    app.get(`${base}/company/:companyId/stream`, async (req, res) => {
        const user = await requireUser(req, res);
        if (!user) return;
        try {
            const companyId = String(req.params.companyId);
            const company = getAccProStore().getCompany(companyId);
            if (company && !ownsCompany(company, user)) {
                return res.status(403).json({ error: 'Not your company' });
            }

            res.setHeader('Content-Type', 'text/event-stream');
            res.setHeader('Cache-Control', 'no-cache, no-transform');
            res.setHeader('Connection', 'keep-alive');
            res.setHeader('X-Accel-Buffering', 'no');
            if (typeof res.flushHeaders === 'function') res.flushHeaders();
            res.write(': connected\n\n');

            const clients = streamClients.get(companyId) || new Set();
            streamClients.set(companyId, clients);
            clients.add(res);

            const heartbeat = setInterval(() => {
                try { res.write(': ping\n\n'); } catch (_e) { /* closed */ }
            }, 15000);

            const cleanup = () => {
                clearInterval(heartbeat);
                const set = streamClients.get(companyId);
                if (set) {
                    set.delete(res);
                    if (set.size === 0) streamClients.delete(companyId);
                }
            };
            req.on('close', cleanup);
            req.on('error', cleanup);
        } catch (e) {
            res.status(503).json({ error: e?.message || 'store unavailable' });
        }
    });

    // ---- dashboard (workshop admin token) --------------------------------
    app.get(`${base}/admin/summary`, requireAdmin, (req, res) => {
        try { res.json({ ok: true, store: getAccProStore().mode, ...getAccProStore().summary() }); }
        catch (e) { res.status(503).json({ error: e?.message || 'store unavailable' }); }
    });

    app.get(`${base}/admin/companies`, requireAdmin, (req, res) => {
        try { res.json({ companies: getAccProStore().listCompanies().map(adminCompany) }); }
        catch (e) { res.status(503).json({ error: e?.message || 'store unavailable' }); }
    });

    app.get(`${base}/admin/company/:companyId/backup`, requireAdmin, (req, res) => {
        try {
            const backup = getAccProStore().backup(String(req.params.companyId));
            if (!backup.company) return res.status(404).json({ error: 'Unknown company' });
            res.setHeader('Content-Disposition',
                `attachment; filename="accpro-${String(backup.company.name || req.params.companyId).replace(/[^\w.-]+/g, '_')}.json"`);
            res.json({ exportedAt: new Date().toISOString(), ...backup });
        } catch (e) {
            res.status(503).json({ error: e?.message || 'store unavailable' });
        }
    });

    app.delete(`${base}/admin/company/:companyId`, requireAdmin, (req, res) => {
        try {
            getAccProStore().deleteCompany(String(req.params.companyId));
            res.json({ ok: true });
        } catch (e) {
            res.status(503).json({ error: e?.message || 'store unavailable' });
        }
    });

    console.log(`[ACCPRO] data centre routes ready (${getAccProStore().mode} store)`);
}

export default registerAccProRoutes;

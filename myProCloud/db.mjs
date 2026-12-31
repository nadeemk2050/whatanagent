// ============================================================================
// ☁️ myProCloud — SQLite store (data/myprocloud.db) — STRICT owner_id ISOLATION
// ============================================================================
// Every user-data table carries `owner_id NOT NULL`. Every user-scoped query
// (list, search, autocomplete, recent, get, update, delete, retention, sync,
// trash, counts, duplicate check) enforces `WHERE owner_id = ?` and rejects
// missing/invalid ownerId before touching SQLite.
// Separate tables store:
//   - mpc_sync_tokens    : per-user, per-device, revocable sync tokens
//   - mpc_admin_sessions : separate Boss Admin role sessions
//   - mpc_audit_log      : immutable audit log for cross-user & security events
// ============================================================================
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { encryptForUser, decryptForUser } from './crypto.mjs';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = process.env.CANDL_DATA_DIR || path.resolve(process.cwd(), 'data');
export const DB_PATH = process.env.MYPROCLOUD_DB_PATH || path.join(DATA_DIR, 'myprocloud.db');
export const THUMB_DIR = process.env.MYPROCLOUD_THUMB_DIR || path.join(DATA_DIR, 'myprocloud-thumbs');
export const UPLOAD_TMP_DIR = process.env.MYPROCLOUD_TMP_DIR || path.join(DATA_DIR, 'myprocloud-tmp');

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
fs.mkdirSync(THUMB_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_TMP_DIR, { recursive: true });

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS mpc_users (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  username         TEXT NOT NULL UNIQUE,
  display_name     TEXT NOT NULL,
  password_hash    TEXT NOT NULL,
  drive_id         INTEGER NOT NULL,
  gdrive_folder_id TEXT NOT NULL DEFAULT '',
  quota_gb         REAL NOT NULL DEFAULT 0,
  auto_cloud_only  INTEGER NOT NULL DEFAULT 0,
  keep_local_count INTEGER NOT NULL DEFAULT 100,
  sync_folders_json TEXT NOT NULL DEFAULT '[]',
  status           TEXT NOT NULL DEFAULT 'active',
  sync_token_hash  TEXT NOT NULL DEFAULT '',
  sync_token_hint  TEXT NOT NULL DEFAULT '',
  files_count      INTEGER NOT NULL DEFAULT 0,
  folders_count    INTEGER NOT NULL DEFAULT 0,
  bytes_used       INTEGER NOT NULL DEFAULT 0,
  last_login_at    INTEGER NOT NULL DEFAULT 0,
  last_sync_at     INTEGER NOT NULL DEFAULT 0,
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS mpc_sessions (
  token_hash   TEXT PRIMARY KEY,
  owner_id     INTEGER NOT NULL,
  user_id      INTEGER NOT NULL REFERENCES mpc_users(id) ON DELETE CASCADE,
  label        TEXT DEFAULT 'web',
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS mpc_admin_sessions (
  token_hash   TEXT PRIMARY KEY,
  actor_name   TEXT NOT NULL DEFAULT 'boss_admin',
  role         TEXT NOT NULL DEFAULT 'boss_admin',
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS mpc_sync_tokens (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id     INTEGER NOT NULL REFERENCES mpc_users(id) ON DELETE CASCADE,
  token_hash   TEXT NOT NULL UNIQUE,
  token_hint   TEXT NOT NULL DEFAULT '',
  device_label TEXT NOT NULL DEFAULT 'Desktop Sync',
  created_at   INTEGER NOT NULL,
  last_used_at INTEGER NOT NULL DEFAULT 0,
  revoked_at   INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS mpc_items (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id         INTEGER NOT NULL,
  user_id          INTEGER NOT NULL REFERENCES mpc_users(id) ON DELETE CASCADE,
  gdrive_file_id   TEXT NOT NULL,
  parent_gdrive_id TEXT NOT NULL DEFAULT '',
  name             TEXT NOT NULL,
  rel_path         TEXT NOT NULL DEFAULT '',
  is_folder        INTEGER NOT NULL DEFAULT 0,
  mime             TEXT NOT NULL DEFAULT 'application/octet-stream',
  size             INTEGER NOT NULL DEFAULT 0,
  md5              TEXT NOT NULL DEFAULT '',
  modified_time    TEXT NOT NULL DEFAULT '',
  cloud_only       INTEGER NOT NULL DEFAULT 0,
  has_thumb        INTEGER NOT NULL DEFAULT 0,
  pinned           INTEGER NOT NULL DEFAULT 0,
  trashed          INTEGER NOT NULL DEFAULT 0,
  updated_at       INTEGER NOT NULL,
  UNIQUE(user_id, gdrive_file_id)
);

CREATE TABLE IF NOT EXISTS mpc_sync_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id   INTEGER NOT NULL DEFAULT 0,
  user_id    INTEGER,
  action     TEXT NOT NULL,
  detail     TEXT DEFAULT '',
  source     TEXT DEFAULT 'web',
  at         INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS mpc_audit_log (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id       INTEGER NOT NULL DEFAULT 0,
  actor_role     TEXT NOT NULL,
  actor_name     TEXT NOT NULL,
  target_file_id TEXT NOT NULL DEFAULT '',
  action         TEXT NOT NULL,
  reason         TEXT NOT NULL DEFAULT '',
  ip             TEXT NOT NULL DEFAULT '',
  at             INTEGER NOT NULL
);
`);

function ensureColumn(table, column, definition) {
  const cols = db.prepare('PRAGMA table_info(' + table + ')').all();
  if (!cols.some((c) => c.name === column)) {
    db.exec('ALTER TABLE ' + table + ' ADD COLUMN ' + column + ' ' + definition);
  }
}

// Migrate legacy DBs smoothly
ensureColumn('mpc_users', 'keep_local_count', 'INTEGER NOT NULL DEFAULT 100');
ensureColumn('mpc_users', 'sync_folders_json', "TEXT NOT NULL DEFAULT '[]'");
ensureColumn('mpc_items', 'pinned', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('mpc_items', 'owner_id', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('mpc_sessions', 'owner_id', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('mpc_sync_log', 'owner_id', 'INTEGER NOT NULL DEFAULT 0');

// Backfill owner_id from user_id for any existing rows
db.exec('UPDATE mpc_items SET owner_id = user_id WHERE owner_id = 0');
db.exec('UPDATE mpc_sessions SET owner_id = user_id WHERE owner_id = 0');
db.exec('UPDATE mpc_sync_log SET owner_id = COALESCE(user_id, 0) WHERE owner_id = 0');

// Indexes partitioned by owner_id
db.exec(`
CREATE INDEX IF NOT EXISTS idx_mpc_items_owner_parent ON mpc_items(owner_id, parent_gdrive_id, trashed);
CREATE INDEX IF NOT EXISTS idx_mpc_items_owner_path ON mpc_items(owner_id, rel_path);
CREATE INDEX IF NOT EXISTS idx_mpc_items_owner_recent ON mpc_items(owner_id, trashed, modified_time DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_mpc_items_owner_file ON mpc_items(owner_id, gdrive_file_id);
CREATE INDEX IF NOT EXISTS idx_mpc_sessions_owner ON mpc_sessions(owner_id);
CREATE INDEX IF NOT EXISTS idx_mpc_sync_tokens_owner ON mpc_sync_tokens(owner_id, revoked_at);
CREATE INDEX IF NOT EXISTS idx_mpc_log_owner ON mpc_sync_log(owner_id, at DESC);
CREATE INDEX IF NOT EXISTS idx_mpc_audit_owner ON mpc_audit_log(owner_id, at DESC);
`);

// Backfill legacy single sync_token_hash into mpc_sync_tokens once
const legacyTokens = db.prepare("SELECT id, sync_token_hash, sync_token_hint, created_at FROM mpc_users WHERE sync_token_hash != ''").all();
for (const lt of legacyTokens) {
  const exists = db.prepare('SELECT id FROM mpc_sync_tokens WHERE token_hash = ?').get(lt.sync_token_hash);
  if (!exists) {
    db.prepare('INSERT OR IGNORE INTO mpc_sync_tokens (owner_id, token_hash, token_hint, device_label, created_at) VALUES (?,?,?,?,?)')
      .run(lt.id, lt.sync_token_hash, lt.sync_token_hint || '', 'Legacy Sync Agent', lt.created_at || Date.now());
  }
}

const now = () => Date.now();

function requireOwnerId(ownerId) {
  const id = Number(ownerId);
  if (!Number.isInteger(id) || id <= 0) {
    throw new Error('Strict isolation violation: valid owner_id is required');
  }
  return id;
}

// ── users (Boss Admin only) ─────────────────────────────────────────────────
export function listUsers() {
  return db.prepare('SELECT * FROM mpc_users ORDER BY id ASC').all();
}

export function getUser(id) {
  return db.prepare('SELECT * FROM mpc_users WHERE id = ?').get(Number(id)) || null;
}

export function getUserByUsername(username) {
  const clean = String(username || '').trim().toLowerCase();
  if (!clean) return null;
  return db.prepare('SELECT * FROM mpc_users WHERE username = ?').get(clean) || null;
}

export function getUserBySyncTokenHash(hash) {
  if (!hash) return null;
  const tokRow = db.prepare('SELECT * FROM mpc_sync_tokens WHERE token_hash = ? AND revoked_at = 0').get(String(hash));
  if (tokRow) {
    const user = getUser(tokRow.owner_id);
    if (!user) return null;
    db.prepare('UPDATE mpc_sync_tokens SET last_used_at = ? WHERE id = ? AND owner_id = ?').run(now(), tokRow.id, tokRow.owner_id);
    return { user, tokenRow: tokRow };
  }
  return null;
}

export function insertUser(u) {
  const t = now();
  const keepCount = u.keep_local_count !== undefined ? Math.max(0, Math.min(Number(u.keep_local_count) || 0, 50000)) : 100;
  const res = db.prepare(`INSERT INTO mpc_users
    (username, display_name, password_hash, drive_id, gdrive_folder_id, quota_gb,
     auto_cloud_only, keep_local_count, status, sync_token_hash, sync_token_hint, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    String(u.username || '').trim().toLowerCase(),
    String(u.display_name || u.username || '').trim(),
    String(u.password_hash || ''),
    Number(u.drive_id),
    String(u.gdrive_folder_id || ''),
    Number(u.quota_gb) || 0,
    u.auto_cloud_only ? 1 : 0,
    keepCount,
    u.status === 'paused' ? 'paused' : 'active',
    String(u.sync_token_hash || ''),
    String(u.sync_token_hint || ''),
    t, t
  );
  const createdId = Number(res.lastInsertRowid);
  if (u.sync_token_hash) {
    createSyncToken(createdId, u.sync_token_hash, u.sync_token_hint || '', 'Initial Sync Token');
  }
  return getUser(createdId);
}

export function updateUser(id, patch) {
  const uid = requireOwnerId(id);
  const allowed = [
    'display_name', 'password_hash', 'drive_id', 'gdrive_folder_id', 'quota_gb',
    'auto_cloud_only', 'keep_local_count', 'sync_folders_json', 'status', 'sync_token_hash', 'sync_token_hint',
    'files_count', 'folders_count', 'bytes_used', 'last_login_at', 'last_sync_at'
  ];
  const sets = [];
  const vals = [];
  for (const k of allowed) {
    if (patch[k] === undefined) continue;
    sets.push(`${k} = ?`);
    if (k === 'auto_cloud_only') vals.push(patch[k] ? 1 : 0);
    else if (k === 'keep_local_count') vals.push(Math.max(0, Math.min(Math.round(Number(patch[k]) || 0), 50000)));
    else if (k === 'sync_folders_json') vals.push(encryptForUser(uid, String(patch[k] || '[]')));
    else vals.push(patch[k]);
  }
  if (!sets.length) return getUser(uid);
  sets.push('updated_at = ?');
  vals.push(now());
  vals.push(uid);
  db.prepare(`UPDATE mpc_users SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
  return getUser(uid);
}

/** Decrypt per-user sync_folders_json (transparently handles legacy plaintext). */
export function getDecryptedSyncFolders(user) {
  if (!user || !user.id) return [];
  try {
    const raw = decryptForUser(user.id, user.sync_folders_json || '[]');
    const arr = JSON.parse(raw || '[]');
    return Array.isArray(arr) ? arr : [];
  } catch (e) {
    return [];
  }
}

export function deleteUser(id) {
  const uid = requireOwnerId(id);
  db.prepare('DELETE FROM mpc_users WHERE id = ?').run(uid);
}

// ── per-device revocable sync tokens ────────────────────────────────────────
export function createSyncToken(ownerId, tokenHash, tokenHintStr = '', deviceLabel = 'Desktop Sync') {
  const uid = requireOwnerId(ownerId);
  const t = now();
  const res = db.prepare(`INSERT INTO mpc_sync_tokens
    (owner_id, token_hash, token_hint, device_label, created_at, last_used_at, revoked_at)
    VALUES (?,?,?,?,?,0,0)`).run(
    uid,
    String(tokenHash),
    String(tokenHintStr || '').slice(0, 12),
    String(deviceLabel || 'Desktop Sync').trim().slice(0, 60),
    t
  );
  return db.prepare('SELECT id, owner_id, token_hint, device_label, created_at, last_used_at, revoked_at FROM mpc_sync_tokens WHERE owner_id = ? AND id = ?')
    .get(uid, Number(res.lastInsertRowid)) || null;
}

export function listSyncTokensForOwner(ownerId) {
  const uid = requireOwnerId(ownerId);
  return db.prepare(`SELECT id, owner_id, token_hint, device_label, created_at, last_used_at, revoked_at
    FROM mpc_sync_tokens WHERE owner_id = ? ORDER BY created_at DESC`).all(uid);
}

export function revokeSyncToken(ownerId, tokenId) {
  const uid = requireOwnerId(ownerId);
  const res = db.prepare('UPDATE mpc_sync_tokens SET revoked_at = ? WHERE owner_id = ? AND id = ? AND revoked_at = 0')
    .run(now(), uid, Number(tokenId));
  return res.changes > 0;
}

export function revokeAllSyncTokens(ownerId) {
  const uid = requireOwnerId(ownerId);
  db.prepare('UPDATE mpc_sync_tokens SET revoked_at = ? WHERE owner_id = ? AND revoked_at = 0').run(now(), uid);
}

// ── Boss Admin sessions (separate role) ─────────────────────────────────────
export function createAdminSession(tokenHash, actorName = 'boss_admin', ttlMs = 12 * 3600 * 1000) {
  const t = now();
  db.prepare('INSERT INTO mpc_admin_sessions (token_hash, actor_name, role, created_at, expires_at) VALUES (?,?,?,?,?)')
    .run(String(tokenHash), String(actorName || 'boss_admin').slice(0, 60), 'boss_admin', t, t + ttlMs);
}

export function getAdminSession(tokenHash) {
  if (!tokenHash) return null;
  const row = db.prepare("SELECT * FROM mpc_admin_sessions WHERE token_hash = ? AND role = 'boss_admin'").get(String(tokenHash));
  if (!row) return null;
  if (row.expires_at < now()) {
    db.prepare('DELETE FROM mpc_admin_sessions WHERE token_hash = ?').run(String(tokenHash));
    return null;
  }
  return row;
}

export function deleteAdminSession(tokenHash) {
  if (!tokenHash) return;
  db.prepare('DELETE FROM mpc_admin_sessions WHERE token_hash = ?').run(String(tokenHash));
}

// ── staff sessions ──────────────────────────────────────────────────────────
export function createSession(ownerId, tokenHash, label = 'web', ttlMs = 30 * 24 * 3600 * 1000) {
  const uid = requireOwnerId(ownerId);
  const t = now();
  db.prepare('INSERT INTO mpc_sessions (token_hash, owner_id, user_id, label, created_at, expires_at) VALUES (?,?,?,?,?,?)')
    .run(String(tokenHash), uid, uid, String(label || 'web').slice(0, 40), t, t + ttlMs);
}

export function getSession(tokenHash) {
  if (!tokenHash) return null;
  const row = db.prepare('SELECT * FROM mpc_sessions WHERE token_hash = ?').get(String(tokenHash));
  if (!row) return null;
  if (row.expires_at < now()) {
    db.prepare('DELETE FROM mpc_sessions WHERE owner_id = ? AND token_hash = ?').run(Number(row.owner_id), String(tokenHash));
    return null;
  }
  return row;
}

export function deleteSession(tokenHash) {
  if (!tokenHash) return;
  db.prepare('DELETE FROM mpc_sessions WHERE token_hash = ?').run(String(tokenHash));
}

export function deleteUserSessions(ownerId) {
  const uid = requireOwnerId(ownerId);
  db.prepare('DELETE FROM mpc_sessions WHERE owner_id = ?').run(uid);
}

// ── items index (ALL strictly scoped by WHERE owner_id = ?) ─────────────────
export function getItem(ownerId, gdriveFileId) {
  const uid = requireOwnerId(ownerId);
  return db.prepare('SELECT * FROM mpc_items WHERE owner_id = ? AND gdrive_file_id = ?')
    .get(uid, String(gdriveFileId)) || null;
}

export function listItemsByParent(ownerId, parentGdriveId) {
  const uid = requireOwnerId(ownerId);
  return db.prepare(`SELECT * FROM mpc_items
    WHERE owner_id = ? AND parent_gdrive_id = ? AND trashed = 0
    ORDER BY is_folder DESC, name COLLATE NOCASE ASC`)
    .all(uid, String(parentGdriveId));
}

export function listAllUserItems(ownerId) {
  const uid = requireOwnerId(ownerId);
  return db.prepare(`SELECT * FROM mpc_items
    WHERE owner_id = ? AND trashed = 0
    ORDER BY is_folder DESC, rel_path COLLATE NOCASE ASC`)
    .all(uid);
}

export function listRecentItems(ownerId, limit = 50) {
  const uid = requireOwnerId(ownerId);
  return db.prepare(`SELECT * FROM mpc_items
    WHERE owner_id = ? AND is_folder = 0 AND trashed = 0
    ORDER BY modified_time DESC, id DESC LIMIT ?`)
    .all(uid, Math.max(1, Math.min(Number(limit) || 50, 200)));
}

/** Partitioned search: filters by owner_id BEFORE ranking/LIMIT. */
export function searchUserItems(ownerId, query, limit = 100) {
  const uid = requireOwnerId(ownerId);
  const raw = String(query || '').trim().replace(/[%_]/g, '');
  if (!raw) return [];
  const q = '%' + raw + '%';
  const prefix = raw + '%';
  return db.prepare(`SELECT * FROM mpc_items
    WHERE owner_id = ? AND trashed = 0 AND (name LIKE ? OR rel_path LIKE ?)
    ORDER BY is_folder DESC,
             CASE WHEN name LIKE ? THEN 0 ELSE 1 END,
             name COLLATE NOCASE ASC
    LIMIT ?`)
    .all(uid, q, q, prefix, Math.max(1, Math.min(Number(limit) || 100, 300)));
}

/** Partitioned autocomplete: filters by owner_id BEFORE ranking/LIMIT. */
export function autocompleteUserItems(ownerId, query, limit = 10) {
  const uid = requireOwnerId(ownerId);
  const raw = String(query || '').trim().replace(/[%_]/g, '');
  if (!raw) return [];
  const q = '%' + raw + '%';
  return db.prepare(`SELECT gdrive_file_id, name, rel_path, is_folder, mime FROM mpc_items
    WHERE owner_id = ? AND trashed = 0 AND name LIKE ?
    ORDER BY is_folder DESC, name COLLATE NOCASE ASC LIMIT ?`)
    .all(uid, q, Math.max(1, Math.min(Number(limit) || 10, 30)));
}

export function upsertItem(item) {
  const uid = requireOwnerId(item.owner_id ?? item.user_id);
  const existing = getItem(uid, item.gdrive_file_id);
  const t = now();
  if (existing) {
    const cloudOnly = item.cloud_only !== undefined ? (item.cloud_only ? 1 : 0) : existing.cloud_only;
    const hasThumb = item.has_thumb !== undefined ? (item.has_thumb ? 1 : 0) : existing.has_thumb;
    db.prepare(`UPDATE mpc_items SET
      parent_gdrive_id = ?, name = ?, rel_path = ?, is_folder = ?, mime = ?,
      size = ?, md5 = ?, modified_time = ?, cloud_only = ?, has_thumb = ?, trashed = ?, updated_at = ?
      WHERE id = ? AND owner_id = ?`).run(
      String(item.parent_gdrive_id || ''),
      String(item.name || ''),
      String(item.rel_path || ''),
      item.is_folder ? 1 : 0,
      String(item.mime || 'application/octet-stream'),
      Number(item.size) || 0,
      String(item.md5 || ''),
      String(item.modified_time || ''),
      cloudOnly,
      hasThumb,
      item.trashed ? 1 : 0,
      t,
      existing.id,
      uid
    );
    return getItem(uid, item.gdrive_file_id);
  }
  db.prepare(`INSERT INTO mpc_items
    (owner_id, user_id, gdrive_file_id, parent_gdrive_id, name, rel_path, is_folder, mime, size, md5,
     modified_time, cloud_only, has_thumb, trashed, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    uid,
    uid,
    String(item.gdrive_file_id),
    String(item.parent_gdrive_id || ''),
    String(item.name || ''),
    String(item.rel_path || ''),
    item.is_folder ? 1 : 0,
    String(item.mime || 'application/octet-stream'),
    Number(item.size) || 0,
    String(item.md5 || ''),
    String(item.modified_time || ''),
    item.cloud_only ? 1 : 0,
    item.has_thumb ? 1 : 0,
    item.trashed ? 1 : 0,
    t
  );
  return getItem(uid, item.gdrive_file_id);
}

export function setItemCloudOnly(ownerId, gdriveFileId, cloudOnly) {
  const uid = requireOwnerId(ownerId);
  db.prepare('UPDATE mpc_items SET cloud_only = ?, updated_at = ? WHERE owner_id = ? AND gdrive_file_id = ?')
    .run(cloudOnly ? 1 : 0, now(), uid, String(gdriveFileId));
  return getItem(uid, gdriveFileId);
}

export function setItemHasThumb(ownerId, gdriveFileId, hasThumb) {
  const uid = requireOwnerId(ownerId);
  db.prepare('UPDATE mpc_items SET has_thumb = ?, updated_at = ? WHERE owner_id = ? AND gdrive_file_id = ?')
    .run(hasThumb ? 1 : 0, now(), uid, String(gdriveFileId));
}

export function setItemPinned(ownerId, gdriveFileId, pinned) {
  const uid = requireOwnerId(ownerId);
  if (pinned) {
    db.prepare('UPDATE mpc_items SET pinned = 1, cloud_only = 0, updated_at = ? WHERE owner_id = ? AND gdrive_file_id = ?')
      .run(now(), uid, String(gdriveFileId));
  } else {
    db.prepare('UPDATE mpc_items SET pinned = 0, updated_at = ? WHERE owner_id = ? AND gdrive_file_id = ?')
      .run(now(), uid, String(gdriveFileId));
  }
  return getItem(uid, gdriveFileId);
}

export function markItemTrashed(ownerId, gdriveFileId) {
  const uid = requireOwnerId(ownerId);
  db.prepare('UPDATE mpc_items SET trashed = 1, updated_at = ? WHERE owner_id = ? AND gdrive_file_id = ?')
    .run(now(), uid, String(gdriveFileId));
}

export function markItemUntrashed(ownerId, gdriveFileId) {
  const uid = requireOwnerId(ownerId);
  db.prepare('UPDATE mpc_items SET trashed = 0, updated_at = ? WHERE owner_id = ? AND gdrive_file_id = ?')
    .run(now(), uid, String(gdriveFileId));
  return getItem(uid, gdriveFileId);
}

export function listTrashedItems(ownerId) {
  const uid = requireOwnerId(ownerId);
  return db.prepare(`SELECT * FROM mpc_items
    WHERE owner_id = ? AND trashed = 1
    ORDER BY updated_at DESC LIMIT 200`).all(uid);
}

export function findDuplicateItem(ownerId, { md5 = '', name = '', size = 0 } = {}) {
  const uid = requireOwnerId(ownerId);
  if (md5) {
    const byMd5 = db.prepare(`SELECT * FROM mpc_items
      WHERE owner_id = ? AND is_folder = 0 AND trashed = 0 AND md5 = ? LIMIT 1`)
      .get(uid, String(md5));
    if (byMd5) return byMd5;
  }
  if (name && Number(size) > 0) {
    const byNS = db.prepare(`SELECT * FROM mpc_items
      WHERE owner_id = ? AND is_folder = 0 AND trashed = 0 AND LOWER(name) = LOWER(?) AND size = ? LIMIT 1`)
      .get(uid, String(name), Number(size));
    if (byNS) return byNS;
  }
  return null;
}

export function deleteItemRow(ownerId, gdriveFileId) {
  const uid = requireOwnerId(ownerId);
  db.prepare('DELETE FROM mpc_items WHERE owner_id = ? AND gdrive_file_id = ?')
    .run(uid, String(gdriveFileId));
}

/** Replace the live index for a user while preserving cloud_only / has_thumb / pinned / trashed flags. */
export function reconcileUserItems(ownerId, liveItems) {
  const uid = requireOwnerId(ownerId);
  const existing = db.prepare('SELECT gdrive_file_id, cloud_only, has_thumb, pinned, trashed FROM mpc_items WHERE owner_id = ?')
    .all(uid);
  const flags = new Map(existing.map((r) => [r.gdrive_file_id, r]));
  const seen = new Set();

  for (const it of liveItems) {
    seen.add(it.gdrive_file_id);
    const prev = flags.get(it.gdrive_file_id);
    upsertItem({
      ...it,
      owner_id: uid,
      user_id: uid,
      cloud_only: prev ? prev.cloud_only : (it.cloud_only || 0),
      has_thumb: prev ? prev.has_thumb : (it.has_thumb || 0),
      trashed: 0
    });
  }

  for (const prev of existing) {
    if (!seen.has(prev.gdrive_file_id) && !prev.trashed) {
      db.prepare('DELETE FROM mpc_items WHERE owner_id = ? AND gdrive_file_id = ?')
        .run(uid, prev.gdrive_file_id);
    }
  }

  return recomputeUserStats(uid);
}

export function recomputeUserStats(ownerId) {
  const uid = requireOwnerId(ownerId);
  const stats = db.prepare(`SELECT
    SUM(CASE WHEN is_folder = 0 THEN 1 ELSE 0 END) AS files_count,
    SUM(CASE WHEN is_folder = 1 THEN 1 ELSE 0 END) AS folders_count,
    COALESCE(SUM(CASE WHEN is_folder = 0 THEN size ELSE 0 END), 0) AS bytes_used
    FROM mpc_items WHERE owner_id = ? AND trashed = 0`).get(uid) || {};
  const fc = Number(stats.files_count) || 0;
  const dc = Number(stats.folders_count) || 0;
  const bu = Number(stats.bytes_used) || 0;
  updateUser(uid, { files_count: fc, folders_count: dc, bytes_used: bu });
  return { files_count: fc, folders_count: dc, bytes_used: bu };
}

/**
 * Rolling local cache retention — strictly scoped to `owner_id`:
 * Keep the newest `keepCount` unpinned files (plus ALL pinned files) as Local + Cloud,
 * mark older unpinned files as Cloud Only. Never counts or modifies another user's files.
 */
export function enforceKeepLocalLimit(ownerId, keepCount) {
  const uid = requireOwnerId(ownerId);
  const limit = Math.max(0, Math.min(Math.round(Number(keepCount) || 0), 50000));
  const files = db.prepare(`SELECT id, cloud_only, pinned FROM mpc_items
    WHERE owner_id = ? AND is_folder = 0 AND trashed = 0
    ORDER BY modified_time DESC, id DESC`).all(uid);

  let kept = 0;
  let unpinnedSeen = 0;
  let dehydrated = 0;
  let changed = 0;
  const t = now();
  const stmt = db.prepare('UPDATE mpc_items SET cloud_only = ?, updated_at = ? WHERE id = ? AND owner_id = ?');

  for (let i = 0; i < files.length; i++) {
    const isPinned = Number(files[i].pinned) === 1;
    let shouldCloudOnly = 0;
    if (isPinned) {
      shouldCloudOnly = 0;
      kept += 1;
    } else {
      shouldCloudOnly = unpinnedSeen >= limit ? 1 : 0;
      unpinnedSeen += 1;
      if (shouldCloudOnly) dehydrated += 1;
      else kept += 1;
    }
    if (Number(files[i].cloud_only) !== shouldCloudOnly) {
      stmt.run(shouldCloudOnly, t, files[i].id, uid);
      changed += 1;
    }
  }
  return { total_files: files.length, keep_local_count: limit, kept, dehydrated, changed };
}

export function getUserStorageBreakdown(ownerId) {
  const uid = requireOwnerId(ownerId);
  const row = db.prepare(`SELECT
    SUM(CASE WHEN is_folder = 0 THEN 1 ELSE 0 END) AS total_files,
    SUM(CASE WHEN is_folder = 0 AND cloud_only = 0 THEN 1 ELSE 0 END) AS local_files,
    SUM(CASE WHEN is_folder = 0 AND cloud_only = 1 THEN 1 ELSE 0 END) AS cloud_only_files,
    COALESCE(SUM(CASE WHEN is_folder = 0 AND cloud_only = 0 THEN size ELSE 0 END), 0) AS local_bytes,
    COALESCE(SUM(CASE WHEN is_folder = 0 AND cloud_only = 1 THEN size ELSE 0 END), 0) AS saved_bytes,
    COALESCE(SUM(CASE WHEN is_folder = 0 THEN size ELSE 0 END), 0) AS total_bytes
    FROM mpc_items WHERE owner_id = ? AND trashed = 0`).get(uid) || {};
  return {
    total_files: Number(row.total_files) || 0,
    local_files: Number(row.local_files) || 0,
    cloud_only_files: Number(row.cloud_only_files) || 0,
    local_bytes: Number(row.local_bytes) || 0,
    saved_bytes: Number(row.saved_bytes) || 0,
    total_bytes: Number(row.total_bytes) || 0
  };
}

// ── sync log (scoped by owner_id) ───────────────────────────────────────────
export function logSync(ownerId, action, detail = '', source = 'web') {
  try {
    const uid = Number(ownerId) > 0 ? Number(ownerId) : 0;
    db.prepare('INSERT INTO mpc_sync_log (owner_id, user_id, action, detail, source, at) VALUES (?,?,?,?,?,?)')
      .run(uid, uid || null, String(action).slice(0, 60), String(detail || '').slice(0, 500), String(source || 'web').slice(0, 20), now());
  } catch (e) { /* never break request */ }
}

export function listSyncLog(ownerId, limit = 60) {
  const uid = requireOwnerId(ownerId);
  return db.prepare('SELECT * FROM mpc_sync_log WHERE owner_id = ? ORDER BY at DESC LIMIT ?')
    .all(uid, Math.max(1, Math.min(Number(limit) || 60, 200)));
}

// ── immutable security & cross-user audit log ───────────────────────────────
export function writeAuditLog({
  ownerId = 0,
  actorRole = 'unknown',
  actorName = 'unknown',
  targetFileId = '',
  action = '',
  reason = '',
  ip = ''
} = {}) {
  try {
    const oid = Number(ownerId) > 0 ? Number(ownerId) : 0;
    db.prepare(`INSERT INTO mpc_audit_log
      (owner_id, actor_role, actor_name, target_file_id, action, reason, ip, at)
      VALUES (?,?,?,?,?,?,?,?)`).run(
      oid,
      String(actorRole || 'unknown').slice(0, 40),
      String(actorName || 'unknown').slice(0, 80),
      String(targetFileId || '').slice(0, 120),
      String(action || '').slice(0, 80),
      String(reason || '').slice(0, 300),
      String(ip || '').slice(0, 64),
      now()
    );
  } catch (e) { /* never crash caller */ }
}

export function listAuditLog({ ownerId = null, limit = 100 } = {}) {
  const lim = Math.max(1, Math.min(Number(limit) || 100, 500));
  if (ownerId !== null && ownerId !== undefined && Number(ownerId) > 0) {
    return db.prepare('SELECT * FROM mpc_audit_log WHERE owner_id = ? ORDER BY at DESC LIMIT ?')
      .all(Number(ownerId), lim);
  }
  return db.prepare('SELECT * FROM mpc_audit_log ORDER BY at DESC LIMIT ?').all(lim);
}

export default db;

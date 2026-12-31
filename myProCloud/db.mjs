// ============================================================================
// ☁️ myProCloud — SQLite store (data/myprocloud.db)
// ============================================================================
// Completely separate database from gdrive-service.db and the rest of the app.
// Stores staff user accounts, their isolated Google Drive root folder id,
// active sessions, a cached file/folder index (including cloud_only flags),
// and an append-only sync/audit trail.
// ============================================================================
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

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
  user_id      INTEGER NOT NULL REFERENCES mpc_users(id) ON DELETE CASCADE,
  label        TEXT DEFAULT 'web',
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS mpc_items (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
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
  trashed          INTEGER NOT NULL DEFAULT 0,
  updated_at       INTEGER NOT NULL,
  UNIQUE(user_id, gdrive_file_id)
);

CREATE TABLE IF NOT EXISTS mpc_sync_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER,
  action     TEXT NOT NULL,
  detail     TEXT DEFAULT '',
  source     TEXT DEFAULT 'web',
  at         INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mpc_items_user_parent ON mpc_items(user_id, parent_gdrive_id, trashed);
CREATE INDEX IF NOT EXISTS idx_mpc_items_user_path ON mpc_items(user_id, rel_path);
CREATE INDEX IF NOT EXISTS idx_mpc_log_user ON mpc_sync_log(user_id, at DESC);
`);

function ensureColumn(table, column, definition) {
  const cols = db.prepare('PRAGMA table_info(' + table + ')').all();
  if (!cols.some((c) => c.name === column)) {
    db.exec('ALTER TABLE ' + table + ' ADD COLUMN ' + column + ' ' + definition);
  }
}
ensureColumn('mpc_users', 'keep_local_count', 'INTEGER NOT NULL DEFAULT 100');
ensureColumn('mpc_users', 'sync_folders_json', "TEXT NOT NULL DEFAULT '[]'");
ensureColumn('mpc_items', 'pinned', 'INTEGER NOT NULL DEFAULT 0');

const now = () => Date.now();

// ── users ───────────────────────────────────────────────────────────────────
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
  return db.prepare('SELECT * FROM mpc_users WHERE sync_token_hash = ?').get(String(hash)) || null;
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
  return getUser(Number(res.lastInsertRowid));
}

export function updateUser(id, patch) {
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
    else vals.push(patch[k]);
  }
  if (!sets.length) return getUser(id);
  sets.push('updated_at = ?');
  vals.push(now());
  vals.push(Number(id));
  db.prepare(`UPDATE mpc_users SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
  return getUser(id);
}

export function deleteUser(id) {
  db.prepare('DELETE FROM mpc_users WHERE id = ?').run(Number(id));
}

// ── sessions ────────────────────────────────────────────────────────────────
export function createSession(userId, tokenHash, label = 'web', ttlMs = 30 * 24 * 3600 * 1000) {
  const t = now();
  db.prepare('INSERT INTO mpc_sessions (token_hash, user_id, label, created_at, expires_at) VALUES (?,?,?,?,?)')
    .run(String(tokenHash), Number(userId), String(label || 'web').slice(0, 40), t, t + ttlMs);
}

export function getSession(tokenHash) {
  if (!tokenHash) return null;
  const row = db.prepare('SELECT * FROM mpc_sessions WHERE token_hash = ?').get(String(tokenHash));
  if (!row) return null;
  if (row.expires_at < now()) {
    db.prepare('DELETE FROM mpc_sessions WHERE token_hash = ?').run(String(tokenHash));
    return null;
  }
  return row;
}

export function deleteSession(tokenHash) {
  if (!tokenHash) return;
  db.prepare('DELETE FROM mpc_sessions WHERE token_hash = ?').run(String(tokenHash));
}

export function deleteUserSessions(userId) {
  db.prepare('DELETE FROM mpc_sessions WHERE user_id = ?').run(Number(userId));
}

// ── items index ─────────────────────────────────────────────────────────────
export function getItem(userId, gdriveFileId) {
  return db.prepare('SELECT * FROM mpc_items WHERE user_id = ? AND gdrive_file_id = ?')
    .get(Number(userId), String(gdriveFileId)) || null;
}

export function listItemsByParent(userId, parentGdriveId) {
  return db.prepare(`SELECT * FROM mpc_items
    WHERE user_id = ? AND parent_gdrive_id = ? AND trashed = 0
    ORDER BY is_folder DESC, name COLLATE NOCASE ASC`)
    .all(Number(userId), String(parentGdriveId));
}

export function listAllUserItems(userId) {
  return db.prepare(`SELECT * FROM mpc_items
    WHERE user_id = ? AND trashed = 0
    ORDER BY is_folder DESC, rel_path COLLATE NOCASE ASC`)
    .all(Number(userId));
}

export function searchUserItems(userId, query, limit = 100) {
  const q = '%' + String(query || '').trim().replace(/[%_]/g, '') + '%';
  return db.prepare(`SELECT * FROM mpc_items
    WHERE user_id = ? AND trashed = 0 AND (name LIKE ? OR rel_path LIKE ?)
    ORDER BY is_folder DESC, name COLLATE NOCASE ASC LIMIT ?`)
    .all(Number(userId), q, q, Math.max(1, Math.min(Number(limit) || 100, 300)));
}

export function upsertItem(item) {
  const existing = getItem(item.user_id, item.gdrive_file_id);
  const t = now();
  if (existing) {
    const cloudOnly = item.cloud_only !== undefined ? (item.cloud_only ? 1 : 0) : existing.cloud_only;
    const hasThumb = item.has_thumb !== undefined ? (item.has_thumb ? 1 : 0) : existing.has_thumb;
    db.prepare(`UPDATE mpc_items SET
      parent_gdrive_id = ?, name = ?, rel_path = ?, is_folder = ?, mime = ?,
      size = ?, md5 = ?, modified_time = ?, cloud_only = ?, has_thumb = ?, trashed = ?, updated_at = ?
      WHERE id = ?`).run(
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
      existing.id
    );
    return getItem(item.user_id, item.gdrive_file_id);
  }
  db.prepare(`INSERT INTO mpc_items
    (user_id, gdrive_file_id, parent_gdrive_id, name, rel_path, is_folder, mime, size, md5,
     modified_time, cloud_only, has_thumb, trashed, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    Number(item.user_id),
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
  return getItem(item.user_id, item.gdrive_file_id);
}

export function setItemCloudOnly(userId, gdriveFileId, cloudOnly) {
  db.prepare('UPDATE mpc_items SET cloud_only = ?, updated_at = ? WHERE user_id = ? AND gdrive_file_id = ?')
    .run(cloudOnly ? 1 : 0, now(), Number(userId), String(gdriveFileId));
  return getItem(userId, gdriveFileId);
}

export function setItemHasThumb(userId, gdriveFileId, hasThumb) {
  db.prepare('UPDATE mpc_items SET has_thumb = ?, updated_at = ? WHERE user_id = ? AND gdrive_file_id = ?')
    .run(hasThumb ? 1 : 0, now(), Number(userId), String(gdriveFileId));
}

export function setItemPinned(userId, gdriveFileId, pinned) {
  if (pinned) {
    db.prepare('UPDATE mpc_items SET pinned = 1, cloud_only = 0, updated_at = ? WHERE user_id = ? AND gdrive_file_id = ?')
      .run(now(), Number(userId), String(gdriveFileId));
  } else {
    db.prepare('UPDATE mpc_items SET pinned = 0, updated_at = ? WHERE user_id = ? AND gdrive_file_id = ?')
      .run(now(), Number(userId), String(gdriveFileId));
  }
  return getItem(userId, gdriveFileId);
}

export function markItemTrashed(userId, gdriveFileId) {
  db.prepare('UPDATE mpc_items SET trashed = 1, updated_at = ? WHERE user_id = ? AND gdrive_file_id = ?')
    .run(now(), Number(userId), String(gdriveFileId));
}

export function markItemUntrashed(userId, gdriveFileId) {
  db.prepare('UPDATE mpc_items SET trashed = 0, updated_at = ? WHERE user_id = ? AND gdrive_file_id = ?')
    .run(now(), Number(userId), String(gdriveFileId));
  return getItem(userId, gdriveFileId);
}

export function listTrashedItems(userId) {
  return db.prepare(`SELECT * FROM mpc_items
    WHERE user_id = ? AND trashed = 1
    ORDER BY updated_at DESC LIMIT 200`).all(Number(userId));
}

export function findDuplicateItem(userId, { md5 = '', name = '', size = 0 } = {}) {
  if (md5) {
    const byMd5 = db.prepare(`SELECT * FROM mpc_items
      WHERE user_id = ? AND is_folder = 0 AND trashed = 0 AND md5 = ? LIMIT 1`)
      .get(Number(userId), String(md5));
    if (byMd5) return byMd5;
  }
  if (name && Number(size) > 0) {
    const byNS = db.prepare(`SELECT * FROM mpc_items
      WHERE user_id = ? AND is_folder = 0 AND trashed = 0 AND LOWER(name) = LOWER(?) AND size = ? LIMIT 1`)
      .get(Number(userId), String(name), Number(size));
    if (byNS) return byNS;
  }
  return null;
}

export function deleteItemRow(userId, gdriveFileId) {
  db.prepare('DELETE FROM mpc_items WHERE user_id = ? AND gdrive_file_id = ?')
    .run(Number(userId), String(gdriveFileId));
}

/** Replace the live index for a user while preserving cloud_only / has_thumb / pinned / trashed flags. */
export function reconcileUserItems(userId, liveItems) {
  const existing = db.prepare('SELECT gdrive_file_id, cloud_only, has_thumb, pinned, trashed FROM mpc_items WHERE user_id = ?')
    .all(Number(userId));
  const flags = new Map(existing.map((r) => [r.gdrive_file_id, r]));
  const seen = new Set();

  for (const it of liveItems) {
    seen.add(it.gdrive_file_id);
    const prev = flags.get(it.gdrive_file_id);
    upsertItem({
      ...it,
      user_id: userId,
      cloud_only: prev ? prev.cloud_only : (it.cloud_only || 0),
      has_thumb: prev ? prev.has_thumb : (it.has_thumb || 0),
      trashed: 0
    });
  }

  for (const prev of existing) {
    if (!seen.has(prev.gdrive_file_id) && !prev.trashed) {
      db.prepare('DELETE FROM mpc_items WHERE user_id = ? AND gdrive_file_id = ?')
        .run(Number(userId), prev.gdrive_file_id);
    }
  }

  return recomputeUserStats(userId);
}

export function recomputeUserStats(userId) {
  const stats = db.prepare(`SELECT
    SUM(CASE WHEN is_folder = 0 THEN 1 ELSE 0 END) AS files_count,
    SUM(CASE WHEN is_folder = 1 THEN 1 ELSE 0 END) AS folders_count,
    COALESCE(SUM(CASE WHEN is_folder = 0 THEN size ELSE 0 END), 0) AS bytes_used
    FROM mpc_items WHERE user_id = ? AND trashed = 0`).get(Number(userId)) || {};
  const fc = Number(stats.files_count) || 0;
  const dc = Number(stats.folders_count) || 0;
  const bu = Number(stats.bytes_used) || 0;
  updateUser(userId, { files_count: fc, folders_count: dc, bytes_used: bu });
  return { files_count: fc, folders_count: dc, bytes_used: bu };
}

/**
 * Rolling local cache retention:
 * Keep the newest `keepCount` unpinned files (plus ALL pinned files) as Local + Cloud (cloud_only = 0),
 * and mark all older unpinned files as Cloud Only (cloud_only = 1, thumbnail only on device).
 * Folders are never affected.
 */
export function enforceKeepLocalLimit(userId, keepCount) {
  const limit = Math.max(0, Math.min(Math.round(Number(keepCount) || 0), 50000));
  const files = db.prepare(`SELECT id, cloud_only, pinned FROM mpc_items
    WHERE user_id = ? AND is_folder = 0 AND trashed = 0
    ORDER BY modified_time DESC, id DESC`).all(Number(userId));

  let kept = 0;
  let unpinnedSeen = 0;
  let dehydrated = 0;
  let changed = 0;
  const t = now();
  const stmt = db.prepare('UPDATE mpc_items SET cloud_only = ?, updated_at = ? WHERE id = ?');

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
      stmt.run(shouldCloudOnly, t, files[i].id);
      changed += 1;
    }
  }
  return { total_files: files.length, keep_local_count: limit, kept, dehydrated, changed };
}

export function getUserStorageBreakdown(userId) {
  const row = db.prepare(`SELECT
    SUM(CASE WHEN is_folder = 0 THEN 1 ELSE 0 END) AS total_files,
    SUM(CASE WHEN is_folder = 0 AND cloud_only = 0 THEN 1 ELSE 0 END) AS local_files,
    SUM(CASE WHEN is_folder = 0 AND cloud_only = 1 THEN 1 ELSE 0 END) AS cloud_only_files,
    COALESCE(SUM(CASE WHEN is_folder = 0 AND cloud_only = 0 THEN size ELSE 0 END), 0) AS local_bytes,
    COALESCE(SUM(CASE WHEN is_folder = 0 AND cloud_only = 1 THEN size ELSE 0 END), 0) AS saved_bytes,
    COALESCE(SUM(CASE WHEN is_folder = 0 THEN size ELSE 0 END), 0) AS total_bytes
    FROM mpc_items WHERE user_id = ? AND trashed = 0`).get(Number(userId)) || {};
  return {
    total_files: Number(row.total_files) || 0,
    local_files: Number(row.local_files) || 0,
    cloud_only_files: Number(row.cloud_only_files) || 0,
    local_bytes: Number(row.local_bytes) || 0,
    saved_bytes: Number(row.saved_bytes) || 0,
    total_bytes: Number(row.total_bytes) || 0
  };
}

// ── sync log ────────────────────────────────────────────────────────────────
export function logSync(userId, action, detail = '', source = 'web') {
  try {
    db.prepare('INSERT INTO mpc_sync_log (user_id, action, detail, source, at) VALUES (?,?,?,?,?)')
      .run(userId ? Number(userId) : null, String(action).slice(0, 60), String(detail || '').slice(0, 500), String(source || 'web').slice(0, 20), now());
  } catch (e) { /* never break request */ }
}

export function listSyncLog(userId, limit = 60) {
  return db.prepare('SELECT * FROM mpc_sync_log WHERE user_id = ? ORDER BY at DESC LIMIT ?')
    .all(Number(userId), Math.max(1, Math.min(Number(limit) || 60, 200)));
}

export default db;

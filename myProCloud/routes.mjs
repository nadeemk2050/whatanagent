// ============================================================================
// 🌐 myProCloud — Express HTTP routes (STRICT USER ISOLATION)
// ============================================================================
// Security invariants:
//   1. Identity ONLY from server session (mpcs_) or revocable sync token (mpct_).
//      Never accepts user_id / owner_id from query, body, or browser.
//   2. Every DB query is scoped by owner_id = req.mpcUser.id.
//   3. One Google Drive root folder per user, stored server-side only.
//      Staff API responses never expose raw gdrive_folder_id / folder_url.
//   4. Download / preview / thumbnail only via expiring HMAC link bound to
//      (user_id, file_id, purpose, exp) [5–15 min]. Any foreign/guessed ID
//      returns 404 (never 403, never bytes) + audit entry.
//   5. Search / recent / autocomplete partitioned by owner_id before ranking.
//   6. Private Cache-Control headers on all user APIs; shared cache disabled.
//   7. Per-user revocable sync device tokens (list + revoke in Boss Admin).
//   8. Separate Boss Admin login/role (mpca_). Staff tokens get 403 on admin.
//      Every cross-user admin view/download/delete logs to mpc_audit_log.
//   9. Per-user HKDF encryption for sensitive sync_folders_json at rest.
//  10. Sliding-window rate limiting on login/search/download per user+IP.
// ============================================================================
import fs from 'fs';
import path from 'path';
import express from 'express';
import {
  listUsers, getUser, getUserByUsername, getUserBySyncTokenHash,
  insertUser, updateUser, deleteUser, getDecryptedSyncFolders,
  createSyncToken, listSyncTokensForOwner, revokeSyncToken, revokeAllSyncTokens,
  createAdminSession, getAdminSession, deleteAdminSession,
  createSession, getSession, deleteSession, deleteUserSessions,
  getItem, listItemsByParent, listAllUserItems, listRecentItems,
  searchUserItems, autocompleteUserItems,
  upsertItem, setItemCloudOnly, setItemHasThumb, setItemPinned,
  markItemTrashed, markItemUntrashed, listTrashedItems, findDuplicateItem, deleteItemRow,
  recomputeUserStats, enforceKeepLocalLimit, getUserStorageBreakdown,
  logSync, listSyncLog, writeAuditLog, listAuditLog, UPLOAD_TMP_DIR
} from './db.mjs';
import {
  hashPassword, verifyPassword, sha256, safeEq,
  newSessionToken, newAdminSessionToken, newSyncToken, tokenHint,
  signMediaLink, verifyMediaLink
} from './crypto.mjs';
import {
  listConnectedDrives, requireDriveAccount, ensureUserRootFolder,
  rescanUserFolder, ensureNestedPath, assertInsideUserRoot,
  findChildByName, uploadOrUpdateFile, createSubfolder,
  renameOrMoveItem, removeRemoteItem, generateLocalThumb,
  fetchThumbnailBuffer, downloadRemoteStream, getRemoteMeta, FOLDER_MIME
} from './driveOps.mjs';
import { buildPythonAgent, buildWindowsLauncher } from './agentTemplate.mjs';

const PAGE_DIR = path.join(process.cwd(), 'public', 'myprocloud');
const COOKIE_NAME = 'mpc_session';
const ADMIN_COOKIE_NAME = 'mpc_admin_session';

const safeName = (v) => String(v || 'file').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').slice(0, 140) || 'file';

function clientIp(req) {
  return String(req.headers['x-forwarded-for'] || req.ip || req.socket?.remoteAddress || 'unknown')
    .split(',')[0].trim().slice(0, 64);
}

function publicBase(req) {
  const fixed = String(process.env.MYPROCLOUD_PUBLIC_BASE_URL || process.env.GDRIVE_PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
  if (fixed) return fixed;
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  return proto + '://' + String(req.get('host') || 'localhost');
}

function parseCookies(req) {
  const raw = String(req.headers.cookie || '');
  const out = {};
  if (!raw) return out;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    try { out[k] = decodeURIComponent(v); } catch (e) { out[k] = v; }
  }
  return out;
}

function extractToken(req) {
  const auth = String(req.headers.authorization || '').trim();
  if (auth.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim();
  const cookies = parseCookies(req);
  if (cookies[COOKIE_NAME]) return cookies[COOKIE_NAME];
  return '';
}

function extractAdminToken(req) {
  const hdr = String(req.headers['x-myprocloud-admin'] || req.headers['x-gdrive-token'] || '').trim();
  if (hdr) return hdr;
  const cookies = parseCookies(req);
  if (cookies[ADMIN_COOKIE_NAME]) return cookies[ADMIN_COOKIE_NAME];
  return '';
}

function configuredAdminSecret() {
  return String(
    process.env.MYPROCLOUD_ADMIN_PASSWORD ||
    process.env.MYPROCLOUD_ADMIN_TOKEN ||
    process.env.GDRIVE_ADMIN_TOKEN ||
    ''
  ).trim();
}

// ── Sliding-window in-memory rate limiter (per user/key + IP) ───────────────
const rateBuckets = new Map();
function makeRateLimiter({ bucket, max, windowMs = 60_000, keyFn }) {
  return (req, res, next) => {
    const ip = clientIp(req);
    const idPart = keyFn ? keyFn(req) : (req.mpcUser ? `u:${req.mpcUser.id}` : 'anon');
    const k = `${bucket}:${idPart}:${ip}`;
    const nowMs = Date.now();
    let entry = rateBuckets.get(k);
    if (!entry || nowMs > entry.resetAt) {
      entry = { count: 0, resetAt: nowMs + windowMs };
      rateBuckets.set(k, entry);
      if (rateBuckets.size > 5000) {
        for (const [ek, ev] of rateBuckets.entries()) {
          if (nowMs > ev.resetAt) rateBuckets.delete(ek);
        }
      }
    }
    entry.count += 1;
    if (entry.count > max) {
      const retrySec = Math.max(1, Math.ceil((entry.resetAt - nowMs) / 1000));
      res.setHeader('Retry-After', String(retrySec));
      return res.status(429).json({ ok: false, error: 'Too many requests. Please slow down.' });
    }
    return next();
  };
}

const loginLimiter = makeRateLimiter({
  bucket: 'login',
  max: Number(process.env.MYPROCLOUD_LOGIN_RPM || 10),
  keyFn: (req) => String((req.body && req.body.username) || 'anon').trim().toLowerCase().slice(0, 40)
});
const searchLimiter = makeRateLimiter({
  bucket: 'search',
  max: Number(process.env.MYPROCLOUD_SEARCH_RPM || 60)
});
const downloadLimiter = makeRateLimiter({
  bucket: 'download',
  max: Number(process.env.MYPROCLOUD_DOWNLOAD_RPM || 120)
});

// ── Guards ──────────────────────────────────────────────────────────────────
function noStore(req, res, next) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Vary', 'Cookie, Authorization, X-Sync-Token');
  next();
}

function denyCrossUser(req, res, targetFileId, reason = 'Cross-user or outside-root access denied') {
  const actor = req.mpcUser;
  const isSync = req.mpcAuthMethod === 'sync_token';
  writeAuditLog({
    ownerId: actor ? actor.id : 0,
    actorRole: isSync ? 'sync_agent' : 'staff',
    actorName: actor ? actor.username : 'anonymous',
    targetFileId: String(targetFileId || ''),
    action: isSync ? 'security.cross_user_sync_denied' : 'security.cross_user_denied',
    reason,
    ip: clientIp(req)
  });
  // Always 404 (never 403, never file bytes) to prevent existence probing
  return res.status(404).json({ ok: false, error: 'Not found' });
}

function adminGuard(req, res, next) {
  // Explicitly reject staff session tokens / sync tokens on admin routes
  const staffTok = extractToken(req);
  const syncTok = String(req.headers['x-sync-token'] || '').trim();
  const givenAdmin = extractAdminToken(req);

  if (givenAdmin) {
    // 1. Check dedicated Boss Admin session token (mpca_...)
    const sess = getAdminSession(sha256(givenAdmin));
    if (sess && sess.role === 'boss_admin') {
      req.mpcAdmin = { role: 'boss_admin', name: sess.actor_name };
      return next();
    }
    // 2. Check configured static admin secret header (server-to-server / env)
    const secret = configuredAdminSecret();
    if (secret && safeEq(givenAdmin, secret)) {
      req.mpcAdmin = { role: 'boss_admin', name: 'boss_admin' };
      return next();
    }
  }

  // Staff token presented with no valid admin auth -> explicit 403 + audit
  if (staffTok || syncTok) {
    const s = staffTok ? getSession(sha256(staffTok)) : null;
    const u = s ? getUser(s.owner_id) : null;
    writeAuditLog({
      ownerId: u ? u.id : 0,
      actorRole: syncTok ? 'sync_agent' : 'staff',
      actorName: u ? u.username : 'staff_unknown',
      action: 'security.staff_blocked_admin',
      reason: `Attempted ${req.method} ${req.originalUrl}`,
      ip: clientIp(req)
    });
    return res.status(403).json({ ok: false, error: 'Boss Admin role required' });
  }

  // Fail closed when no admin credential is supplied
  return res.status(401).json({ ok: false, error: 'Boss Admin authentication required' });
}

function userAuth(req, res, next) {
  // 1. Per-device revocable sync token
  const syncTok = String(req.headers['x-sync-token'] || '').trim();
  if (syncTok) {
    const found = getUserBySyncTokenHash(sha256(syncTok));
    if (!found || !found.user) {
      writeAuditLog({
        ownerId: 0,
        actorRole: 'sync_agent',
        actorName: 'invalid_token',
        action: 'security.invalid_sync_token',
        reason: 'Unknown or revoked sync token',
        ip: clientIp(req)
      });
      return res.status(401).json({ ok: false, error: 'Invalid or revoked sync token' });
    }
    if (found.user.status !== 'active') return res.status(403).json({ ok: false, error: 'Account is paused' });
    req.mpcUser = found.user;
    req.mpcSyncToken = found.tokenRow;
    req.mpcAuthMethod = 'sync_token';
    req.mpcSource = 'desktop';
    return next();
  }

  // 2. Staff session token (cookie or Authorization: Bearer)
  const tok = extractToken(req);
  if (!tok || tok.startsWith('mpca_')) {
    return res.status(401).json({ ok: false, error: 'Sign in required' });
  }
  const sess = getSession(sha256(tok));
  if (!sess) return res.status(401).json({ ok: false, error: 'Session expired' });
  const u = getUser(sess.owner_id);
  if (!u) return res.status(401).json({ ok: false, error: 'User not found' });
  if (u.status !== 'active') return res.status(403).json({ ok: false, error: 'Account is paused' });
  req.mpcUser = u;
  req.mpcSessionHash = sha256(tok);
  req.mpcAuthMethod = 'session';
  req.mpcSource = String(req.headers['x-myprocloud-source'] || 'web');
  return next();
}

function mediaAuth(purpose) {
  return (req, res, next) => {
    const fileId = String(req.params.fileId || '').trim();
    const sig = String(req.query.sig || '').trim();
    const uid = Number(req.query.u || 0);
    const exp = Number(req.query.exp || 0);

    // If a signed link is presented, validate strictly (user + file + purpose + exp)
    if (sig || req.query.u !== undefined || req.query.exp !== undefined) {
      if (!sig || !uid || !exp || !verifyMediaLink(uid, fileId, sig, purpose, exp)) {
        writeAuditLog({
          ownerId: uid > 0 ? uid : 0,
          actorRole: 'signed_link',
          actorName: uid > 0 ? `u:${uid}` : 'anonymous',
          targetFileId: fileId,
          action: 'security.invalid_signed_link',
          reason: `Invalid/expired ${purpose} signed link`,
          ip: clientIp(req)
        });
        return res.status(404).json({ ok: false, error: 'Not found' });
      }
      const u = getUser(uid);
      if (!u || u.status !== 'active') {
        return res.status(404).json({ ok: false, error: 'Not found' });
      }
      // If caller also holds a DIFFERENT active session cookie, reject mismatch!
      const callerTok = extractToken(req);
      if (callerTok && !callerTok.startsWith('mpca_')) {
        const callerSess = getSession(sha256(callerTok));
        if (callerSess && Number(callerSess.owner_id) !== Number(uid)) {
          writeAuditLog({
            ownerId: uid,
            actorRole: 'staff',
            actorName: `u:${callerSess.owner_id}`,
            targetFileId: fileId,
            action: 'security.cross_user_signed_link',
            reason: `User ${callerSess.owner_id} opened signed link belonging to user ${uid}`,
            ip: clientIp(req)
          });
          return res.status(404).json({ ok: false, error: 'Not found' });
        }
      }
      req.mpcUser = u;
      req.mpcAuthMethod = 'signed_link';
      return next();
    }

    return userAuth(req, res, next);
  };
}

function publicUser(u, extra = {}, { includeDriveInternal = false } = {}) {
  if (!u) return null;
  const base = {
    id: u.id,
    username: u.username,
    display_name: u.display_name,
    quota_gb: u.quota_gb,
    auto_cloud_only: !!u.auto_cloud_only,
    keep_local_count: u.keep_local_count !== undefined && u.keep_local_count !== null ? Number(u.keep_local_count) : 100,
    sync_folders: getDecryptedSyncFolders(u),
    status: u.status,
    sync_token_hint: u.sync_token_hint,
    files_count: u.files_count,
    folders_count: u.folders_count,
    bytes_used: u.bytes_used,
    last_login_at: u.last_login_at,
    last_sync_at: u.last_sync_at,
    created_at: u.created_at,
    ...extra
  };
  if (includeDriveInternal) {
    base.drive_id = u.drive_id;
    base.gdrive_folder_id = u.gdrive_folder_id;
    base.folder_url = u.gdrive_folder_id ? `https://drive.google.com/drive/folders/${u.gdrive_folder_id}` : '';
  }
  return base;
}

function publicItem(user, it) {
  const fLink = signMediaLink(user.id, it.gdrive_file_id, 'file');
  const pLink = signMediaLink(user.id, it.gdrive_file_id, 'preview');
  const tLink = signMediaLink(user.id, it.gdrive_file_id, 'thumb');
  return {
    gdrive_file_id: it.gdrive_file_id,
    parent_gdrive_id: it.parent_gdrive_id,
    name: it.name,
    rel_path: it.rel_path,
    is_folder: !!it.is_folder,
    mime: it.mime,
    size: it.size,
    md5: it.md5,
    modified_time: it.modified_time,
    cloud_only: !!it.cloud_only,
    pinned: !!it.pinned,
    has_thumb: !!it.has_thumb,
    download_url: `/myprocloud/api/files/${it.gdrive_file_id}/download?u=${user.id}&exp=${fLink.exp}&sig=${fLink.sig}`,
    preview_url: `/myprocloud/api/files/${it.gdrive_file_id}/download?u=${user.id}&exp=${pLink.exp}&sig=${pLink.sig}&purpose=preview&inline=1`,
    thumb_url: `/myprocloud/api/files/${it.gdrive_file_id}/thumb?u=${user.id}&exp=${tLink.exp}&sig=${tLink.sig}`
  };
}

function buildBreadcrumbs(user, parentId) {
  const crumbs = [{ id: 'root', name: user.display_name || user.username }];
  if (!parentId || parentId === user.gdrive_folder_id || parentId === 'root') return crumbs;
  const chain = [];
  let cur = parentId;
  for (let i = 0; i < 20; i++) {
    const it = getItem(user.id, cur);
    if (!it) break;
    chain.unshift({ id: it.gdrive_file_id, name: it.name });
    if (!it.parent_gdrive_id || it.parent_gdrive_id === user.gdrive_folder_id) break;
    cur = it.parent_gdrive_id;
  }
  return crumbs.concat(chain);
}

function resolveUserParentId(user, requested) {
  const raw = String(requested || '').trim();
  if (!raw || raw === 'root') return user.gdrive_folder_id;
  return raw;
}

export function registerMyProCloudRoutes(app, multer) {
  const upload = multer({
    dest: UPLOAD_TMP_DIR,
    limits: { fileSize: 512 * 1024 * 1024 } // 512 MB per upload
  });

  // ── Page & PWA static assets ──────────────────────────────────────────────
  const serveIndex = (req, res) => {
    const file = path.join(PAGE_DIR, 'index.html');
    if (!fs.existsSync(file)) return res.status(404).send('myProCloud UI missing');
    res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.sendFile(file);
  };

  const serveAdmin = (req, res) => {
    const file = path.join(PAGE_DIR, 'admin.html');
    if (!fs.existsSync(file)) return res.status(404).send('myProCloud Admin UI missing');
    res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.sendFile(file);
  };

  app.get('/myprocloud', serveIndex);
  app.get('/myprocloud/', serveIndex);
  app.get('/myprocloud/admin', serveAdmin);
  app.get('/myprocloud/admin/', serveAdmin);
  app.get('/myprocloud/manifest.webmanifest', (req, res) => {
    res.set('Content-Type', 'application/manifest+json');
    res.sendFile(path.join(PAGE_DIR, 'manifest.webmanifest'));
  });
  app.get('/myprocloud/sw.js', (req, res) => {
    res.set('Content-Type', 'application/javascript');
    res.set('Cache-Control', 'no-cache');
    res.set('Service-Worker-Allowed', '/myprocloud');
    res.sendFile(path.join(PAGE_DIR, 'sw.js'));
  });
  app.get('/myprocloud/static/:file', (req, res) => {
    const name = path.basename(String(req.params.file || ''));
    const full = path.join(PAGE_DIR, name);
    if (!fs.existsSync(full)) return res.status(404).end();
    res.set('Cache-Control', 'no-cache');
    res.sendFile(full);
  });

  // ── Boss Admin Auth & Control API (separate role, fail-closed) ────────────
  const adminRouter = express.Router();
  adminRouter.use(noStore);

  adminRouter.post('/login', loginLimiter, express.json({ limit: '16kb' }), (req, res) => {
    const secret = configuredAdminSecret();
    if (!secret) {
      return res.status(503).json({ ok: false, error: 'Boss Admin password/token not configured on server' });
    }
    const given = String((req.body && (req.body.password || req.body.token)) || '').trim();
    if (!given || !safeEq(given, secret)) {
      writeAuditLog({
        ownerId: 0,
        actorRole: 'boss_admin_attempt',
        actorName: 'unknown',
        action: 'admin.login_failed',
        reason: 'Invalid Boss Admin credential',
        ip: clientIp(req)
      });
      return res.status(401).json({ ok: false, error: 'Invalid Boss Admin password' });
    }
    const tok = newAdminSessionToken();
    createAdminSession(sha256(tok), 'boss_admin');
    writeAuditLog({
      ownerId: 0,
      actorRole: 'boss_admin',
      actorName: 'boss_admin',
      action: 'admin.login',
      reason: 'Boss Admin signed in',
      ip: clientIp(req)
    });
    res.setHeader('Set-Cookie', `${ADMIN_COOKIE_NAME}=${encodeURIComponent(tok)}; Path=/myprocloud; HttpOnly; SameSite=Lax; Max-Age=${12 * 3600}`);
    res.json({ ok: true, token: tok, role: 'boss_admin' });
  });

  adminRouter.post('/logout', (req, res) => {
    const tok = extractAdminToken(req);
    if (tok && tok.startsWith('mpca_')) deleteAdminSession(sha256(tok));
    res.setHeader('Set-Cookie', `${ADMIN_COOKIE_NAME}=; Path=/myprocloud; HttpOnly; SameSite=Lax; Max-Age=0`);
    res.json({ ok: true });
  });

  adminRouter.use(adminGuard);

  adminRouter.get('/session', (req, res) => {
    res.json({ ok: true, role: req.mpcAdmin.role, name: req.mpcAdmin.name });
  });

  adminRouter.get('/drives', (req, res) => {
    res.json({ ok: true, drives: listConnectedDrives() });
  });

  adminRouter.get('/users', (req, res) => {
    const drives = new Map(listConnectedDrives().map((d) => [d.id, d]));
    const users = listUsers().map((u) => {
      const d = drives.get(u.drive_id);
      return publicUser(u, {
        drive_email: d ? d.email : '',
        drive_alias: d ? d.alias : `Drive #${u.drive_id}`
      }, { includeDriveInternal: true });
    });
    res.json({ ok: true, users });
  });

  adminRouter.post('/users', express.json({ limit: '32kb' }), async (req, res) => {
    try {
      const rawUser = String((req.body && req.body.username) || '').trim().toLowerCase();
      const username = rawUser.replace(/[^a-z0-9._-]/g, '');
      const displayName = String((req.body && req.body.display_name) || username).trim().slice(0, 80);
      const password = String((req.body && req.body.password) || '');
      const quotaGb = Math.max(0, Number((req.body && req.body.quota_gb) || 0));
      const autoCloudOnly = !!(req.body && req.body.auto_cloud_only);
      const keepLocalCount = req.body && req.body.keep_local_count !== undefined
        ? Math.max(0, Math.min(Math.round(Number(req.body.keep_local_count) || 0), 50000))
        : 100;

      if (username.length < 2) return res.status(400).json({ ok: false, error: 'Username must be at least 2 characters' });
      if (password.length < 4) return res.status(400).json({ ok: false, error: 'Password must be at least 4 characters' });
      if (getUserByUsername(username)) return res.status(409).json({ ok: false, error: `User "${username}" already exists` });

      const drives = listConnectedDrives();
      if (!drives.length) return res.status(400).json({ ok: false, error: 'No Google Drive connected yet' });
      const requestedDriveId = Number((req.body && req.body.drive_id) || 0);
      const drive = drives.find((d) => d.id === requestedDriveId) || drives.find((d) => d.status === 'active') || drives[0];

      const { userFolderId } = await ensureUserRootFolder(drive.id, username);
      const syncTok = newSyncToken();
      const user = insertUser({
        username,
        display_name: displayName || username,
        password_hash: hashPassword(password),
        drive_id: drive.id,
        gdrive_folder_id: userFolderId,
        quota_gb: quotaGb,
        auto_cloud_only: autoCloudOnly,
        keep_local_count: keepLocalCount,
        status: 'active',
        sync_token_hash: sha256(syncTok),
        sync_token_hint: tokenHint(syncTok)
      });

      logSync(user.id, 'user.created', `Folder created: myProCloud/${username}`, 'admin');
      writeAuditLog({
        ownerId: user.id,
        actorRole: 'boss_admin',
        actorName: req.mpcAdmin.name,
        action: 'admin.user_created',
        reason: `Created isolated folder myProCloud/${username}`,
        ip: clientIp(req)
      });

      res.status(201).json({
        ok: true,
        user: publicUser(user, { drive_email: drive.email, drive_alias: drive.alias }, { includeDriveInternal: true }),
        sync_token: syncTok
      });
    } catch (e) {
      res.status(500).json({ ok: false, error: e && e.message ? e.message : String(e) });
    }
  });

  adminRouter.patch('/users/:id', express.json({ limit: '32kb' }), (req, res) => {
    const u = getUser(req.params.id);
    if (!u) return res.status(404).json({ ok: false, error: 'User not found' });

    const patch = {};
    let newTok = null;
    if (req.body.display_name !== undefined) patch.display_name = String(req.body.display_name).trim().slice(0, 80);
    if (req.body.quota_gb !== undefined) patch.quota_gb = Math.max(0, Number(req.body.quota_gb) || 0);
    if (req.body.auto_cloud_only !== undefined) patch.auto_cloud_only = req.body.auto_cloud_only ? 1 : 0;
    if (req.body.keep_local_count !== undefined) {
      patch.keep_local_count = Math.max(0, Math.min(Math.round(Number(req.body.keep_local_count) || 0), 50000));
    }
    if (req.body.status !== undefined) patch.status = req.body.status === 'paused' ? 'paused' : 'active';
    if (req.body.password) {
      if (String(req.body.password).length < 4) return res.status(400).json({ ok: false, error: 'Password must be at least 4 characters' });
      patch.password_hash = hashPassword(req.body.password);
      deleteUserSessions(u.id);
    }
    if (req.body.rotate_sync_token) {
      revokeAllSyncTokens(u.id);
      newTok = newSyncToken();
      createSyncToken(u.id, sha256(newTok), tokenHint(newTok), 'Rotated by Boss Admin');
      patch.sync_token_hash = sha256(newTok);
      patch.sync_token_hint = tokenHint(newTok);
    }

    const updated = updateUser(u.id, patch);
    if (patch.keep_local_count !== undefined) {
      enforceKeepLocalLimit(u.id, patch.keep_local_count);
    }
    writeAuditLog({
      ownerId: u.id,
      actorRole: 'boss_admin',
      actorName: req.mpcAdmin.name,
      action: 'admin.user_updated',
      reason: Object.keys(patch).join(','),
      ip: clientIp(req)
    });
    res.json({ ok: true, user: publicUser(updated, {}, { includeDriveInternal: true }), ...(newTok ? { sync_token: newTok } : {}) });
  });

  // Per-user device / sync token list & revoke
  adminRouter.get('/users/:id/devices', (req, res) => {
    const u = getUser(req.params.id);
    if (!u) return res.status(404).json({ ok: false, error: 'User not found' });
    res.json({ ok: true, devices: listSyncTokensForOwner(u.id) });
  });

  adminRouter.post('/users/:id/devices/:tokenId/revoke', (req, res) => {
    const u = getUser(req.params.id);
    if (!u) return res.status(404).json({ ok: false, error: 'User not found' });
    const ok = revokeSyncToken(u.id, req.params.tokenId);
    if (!ok) return res.status(404).json({ ok: false, error: 'Device token not found or already revoked' });
    writeAuditLog({
      ownerId: u.id,
      actorRole: 'boss_admin',
      actorName: req.mpcAdmin.name,
      targetFileId: `token:${req.params.tokenId}`,
      action: 'admin.device_revoked',
      reason: 'Revoked sync agent token',
      ip: clientIp(req)
    });
    res.json({ ok: true, revoked: true });
  });

  // Boss Admin audited cross-user file view / download / delete
  adminRouter.get('/users/:id/files', (req, res) => {
    const u = getUser(req.params.id);
    if (!u) return res.status(404).json({ ok: false, error: 'User not found' });
    const reason = String(req.query.reason || 'Boss Admin review').slice(0, 200);
    const items = listAllUserItems(u.id).map((it) => publicItem(u, it));
    writeAuditLog({
      ownerId: u.id,
      actorRole: 'boss_admin',
      actorName: req.mpcAdmin.name,
      action: 'admin.view_files',
      reason,
      ip: clientIp(req)
    });
    res.json({ ok: true, user: publicUser(u, {}, { includeDriveInternal: true }), items });
  });

  adminRouter.get('/users/:id/files/:fileId/download', async (req, res) => {
    try {
      const u = getUser(req.params.id);
      if (!u) return res.status(404).json({ ok: false, error: 'Not found' });
      const fileId = String(req.params.fileId || '').trim();
      const item = getItem(u.id, fileId);
      if (!item) return res.status(404).json({ ok: false, error: 'Not found' });
      const reason = String(req.query.reason || 'Boss Admin download').slice(0, 200);
      writeAuditLog({
        ownerId: u.id,
        actorRole: 'boss_admin',
        actorName: req.mpcAdmin.name,
        targetFileId: fileId,
        action: 'admin.download_file',
        reason,
        ip: clientIp(req)
      });
      const account = requireDriveAccount(u.drive_id);
      const inside = await assertInsideUserRoot(account, fileId, u.gdrive_folder_id);
      if (!inside) return res.status(404).json({ ok: false, error: 'Not found' });
      const stream = await downloadRemoteStream(account, fileId);
      const name = safeName(item.name || 'file');
      res.setHeader('Content-Type', item.mime || 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${name.replace(/[^\x20-\x7e]/g, '_')}"`);
      stream.pipe(res);
    } catch (e) {
      if (!res.headersSent) res.status(500).json({ ok: false, error: e.message });
    }
  });

  adminRouter.delete('/users/:id/files/:fileId', async (req, res) => {
    try {
      const u = getUser(req.params.id);
      if (!u) return res.status(404).json({ ok: false, error: 'Not found' });
      const fileId = String(req.params.fileId || '').trim();
      const item = getItem(u.id, fileId);
      if (!item) return res.status(404).json({ ok: false, error: 'Not found' });
      const reason = String(req.query.reason || 'Boss Admin delete').slice(0, 200);
      const account = requireDriveAccount(u.drive_id);
      const inside = await assertInsideUserRoot(account, fileId, u.gdrive_folder_id);
      if (!inside) return res.status(404).json({ ok: false, error: 'Not found' });
      await removeRemoteItem(account, fileId, req.query.permanent === '1');
      if (req.query.permanent === '1') deleteItemRow(u.id, fileId);
      else markItemTrashed(u.id, fileId);
      recomputeUserStats(u.id);
      writeAuditLog({
        ownerId: u.id,
        actorRole: 'boss_admin',
        actorName: req.mpcAdmin.name,
        targetFileId: fileId,
        action: 'admin.delete_file',
        reason,
        ip: clientIp(req)
      });
      res.json({ ok: true, removed: true });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  adminRouter.get('/audit', (req, res) => {
    const ownerId = req.query.owner_id ? Number(req.query.owner_id) : null;
    const limit = Number(req.query.limit || 100);
    res.json({ ok: true, logs: listAuditLog({ ownerId, limit }) });
  });

  adminRouter.post('/users/:id/rescan', async (req, res) => {
    try {
      const u = getUser(req.params.id);
      if (!u) return res.status(404).json({ ok: false, error: 'User not found' });
      const { stats } = await rescanUserFolder(u);
      logSync(u.id, 'folder.rescan', `${stats.files_count} files, ${stats.folders_count} folders`, 'admin');
      res.json({ ok: true, user: publicUser(getUser(u.id), {}, { includeDriveInternal: true }), stats });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  adminRouter.delete('/users/:id', (req, res) => {
    const u = getUser(req.params.id);
    if (!u) return res.status(404).json({ ok: false, error: 'User not found' });
    writeAuditLog({
      ownerId: u.id,
      actorRole: 'boss_admin',
      actorName: req.mpcAdmin.name,
      action: 'admin.user_deleted',
      reason: `Removed login @${u.username} (Drive folder kept safe)`,
      ip: clientIp(req)
    });
    deleteUser(u.id);
    res.json({ ok: true, deleted: true, note: 'Google Drive folder was kept safe' });
  });

  app.use('/myprocloud/api/admin', adminRouter);

  // ── Auth API ──────────────────────────────────────────────────────────────
  const authRouter = express.Router();
  authRouter.use(noStore);

  authRouter.post('/login', loginLimiter, express.json({ limit: '16kb' }), (req, res) => {
    const username = String((req.body && req.body.username) || '').trim().toLowerCase();
    const password = String((req.body && req.body.password) || '');
    const u = getUserByUsername(username);
    if (!u || !verifyPassword(password, u.password_hash)) {
      return res.status(401).json({ ok: false, error: 'Invalid username or password' });
    }
    if (u.status !== 'active') {
      return res.status(403).json({ ok: false, error: 'Your myProCloud account is paused' });
    }

    const tok = newSessionToken();
    createSession(u.id, sha256(tok), 'web');
    updateUser(u.id, { last_login_at: Date.now() });
    logSync(u.id, 'auth.login', 'Signed in', 'web');

    res.setHeader('Set-Cookie', `${COOKIE_NAME}=${encodeURIComponent(tok)}; Path=/myprocloud; HttpOnly; SameSite=Lax; Max-Age=${30 * 24 * 3600}`);
    res.json({ ok: true, token: tok, user: publicUser(getUser(u.id)) });
  });

  authRouter.post('/logout', (req, res) => {
    const tok = extractToken(req);
    if (tok) deleteSession(sha256(tok));
    res.setHeader('Set-Cookie', `${COOKIE_NAME}=; Path=/myprocloud; HttpOnly; SameSite=Lax; Max-Age=0`);
    res.json({ ok: true });
  });

  authRouter.get('/me', userAuth, (req, res) => {
    res.json({
      ok: true,
      user: publicUser(req.mpcUser),
      logs: listSyncLog(req.mpcUser.id, 15)
    });
  });

  authRouter.post('/me/settings', userAuth, express.json({ limit: '16kb' }), (req, res) => {
    const patch = {};
    if (req.body.auto_cloud_only !== undefined) patch.auto_cloud_only = req.body.auto_cloud_only ? 1 : 0;
    if (req.body.keep_local_count !== undefined) {
      patch.keep_local_count = Math.max(0, Math.min(Math.round(Number(req.body.keep_local_count) || 0), 50000));
    }
    const updated = updateUser(req.mpcUser.id, patch);
    let retention = null;
    if (patch.keep_local_count !== undefined) {
      retention = enforceKeepLocalLimit(req.mpcUser.id, patch.keep_local_count);
      logSync(req.mpcUser.id, 'retention.update', `keep_last=${patch.keep_local_count} cloud_only=${retention.dehydrated}`, req.mpcSource);
    }
    res.json({
      ok: true,
      user: publicUser(updated),
      retention,
      storage: getUserStorageBreakdown(req.mpcUser.id)
    });
  });

  authRouter.get('/me/sync-folders', userAuth, (req, res) => {
    const u = getUser(req.mpcUser.id) || req.mpcUser;
    res.json({ ok: true, sync_folders: getDecryptedSyncFolders(u) });
  });

  authRouter.post('/me/sync-folders', userAuth, express.json({ limit: '64kb' }), (req, res) => {
    const raw = Array.isArray(req.body && req.body.sync_folders) ? req.body.sync_folders : [];
    const clean = raw.slice(0, 30).map((f) => ({
      id: String(f.id || '').slice(0, 60) || ('sf_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7)),
      label: String(f.label || 'Folder').trim().slice(0, 80),
      local_path: String(f.local_path || '').trim().slice(0, 400),
      cloud_subfolder: String(f.cloud_subfolder || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').trim().slice(0, 120),
      auto_sync: f.auto_sync !== false,
      sync_deletes: f.sync_deletes !== false,
      device: String(f.device || 'web').slice(0, 20),
      added_at: Number(f.added_at) || Date.now()
    }));
    const updated = updateUser(req.mpcUser.id, { sync_folders_json: JSON.stringify(clean) });
    logSync(req.mpcUser.id, 'config.sync_folders', `${clean.length} attached folder(s)`, req.mpcSource);
    res.json({ ok: true, sync_folders: clean, user: publicUser(updated) });
  });

  app.use('/myprocloud/api/auth', authRouter);

  // ── User File API (strictly isolated to session owner_id) ─────────────────
  const fileRouter = express.Router();
  fileRouter.use(noStore);

  fileRouter.get('/storage-stats', userAuth, (req, res) => {
    const user = getUser(req.mpcUser.id) || req.mpcUser;
    res.json({
      ok: true,
      keep_local_count: Number(user.keep_local_count ?? 100),
      auto_cloud_only: !!user.auto_cloud_only,
      storage: getUserStorageBreakdown(user.id)
    });
  });

  fileRouter.post('/apply-retention', userAuth, express.json({ limit: '16kb' }), (req, res) => {
    let user = getUser(req.mpcUser.id) || req.mpcUser;
    if (req.body && req.body.keep_local_count !== undefined) {
      const next = Math.max(0, Math.min(Math.round(Number(req.body.keep_local_count) || 0), 50000));
      user = updateUser(user.id, { keep_local_count: next });
    }
    const retention = enforceKeepLocalLimit(user.id, user.keep_local_count ?? 100);
    logSync(user.id, 'retention.apply', `kept=${retention.kept} cloud_only=${retention.dehydrated}`, req.mpcSource);
    res.json({
      ok: true,
      user: publicUser(user),
      retention,
      storage: getUserStorageBreakdown(user.id)
    });
  });

  fileRouter.get('/recent', userAuth, searchLimiter, (req, res) => {
    const user = req.mpcUser;
    const limit = Math.max(1, Math.min(Number(req.query.limit) || 50, 200));
    const items = listRecentItems(user.id, limit).map((it) => publicItem(user, it));
    res.json({ ok: true, items });
  });

  fileRouter.get('/autocomplete', userAuth, searchLimiter, (req, res) => {
    const user = req.mpcUser;
    const q = String(req.query.q || '').trim();
    const suggestions = autocompleteUserItems(user.id, q, 10);
    res.json({ ok: true, suggestions });
  });

  fileRouter.get('/list', userAuth, searchLimiter, async (req, res) => {
    try {
      const user = req.mpcUser;
      const q = String(req.query.q || '').trim();
      const parentId = resolveUserParentId(user, req.query.parentId);
      const refresh = req.query.refresh === '1';

      if (refresh || (user.files_count === 0 && user.folders_count === 0)) {
        await rescanUserFolder(user).catch(() => {});
      }

      if (q) {
        const hits = searchUserItems(user.id, q);
        return res.json({
          ok: true,
          parentId: user.gdrive_folder_id,
          breadcrumbs: buildBreadcrumbs(user, user.gdrive_folder_id),
          items: hits.map((it) => publicItem(user, it)),
          user: publicUser(getUser(user.id))
        });
      }

      if (parentId !== user.gdrive_folder_id) {
        const ownedFolder = getItem(user.id, parentId);
        if (!ownedFolder) return denyCrossUser(req, res, parentId, 'Attempted to list non-owned folder');
        const account = requireDriveAccount(user.drive_id);
        const inside = await assertInsideUserRoot(account, parentId, user.gdrive_folder_id);
        if (!inside) return denyCrossUser(req, res, parentId, 'Folder outside user root');
      }

      const items = listItemsByParent(user.id, parentId);
      updateUser(user.id, { last_sync_at: Date.now() });
      res.json({
        ok: true,
        parentId,
        breadcrumbs: buildBreadcrumbs(user, parentId),
        items: items.map((it) => publicItem(user, it)),
        user: publicUser(getUser(user.id))
      });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  fileRouter.get('/tree', userAuth, async (req, res) => {
    try {
      const user = req.mpcUser;
      if (req.query.live !== '0') {
        await rescanUserFolder(user);
      }
      const items = listAllUserItems(user.id);
      const updated = updateUser(user.id, { last_sync_at: Date.now() });
      res.json({
        ok: true,
        user: publicUser(updated),
        items: items.map((it) => publicItem(user, it))
      });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  fileRouter.post('/folder', userAuth, express.json({ limit: '16kb' }), async (req, res) => {
    try {
      const user = req.mpcUser;
      const name = String((req.body && req.body.name) || '').trim();
      const parentId = resolveUserParentId(user, req.body && req.body.parentId);
      if (!name) return res.status(400).json({ ok: false, error: 'Folder name is required' });

      if (parentId !== user.gdrive_folder_id && !getItem(user.id, parentId)) {
        return denyCrossUser(req, res, parentId, 'Create folder under non-owned parent');
      }
      const account = requireDriveAccount(user.drive_id);
      const inside = await assertInsideUserRoot(account, parentId, user.gdrive_folder_id);
      if (!inside) return denyCrossUser(req, res, parentId, 'Create folder outside root');

      const created = await createSubfolder(account, parentId, name);
      const parentItem = parentId === user.gdrive_folder_id ? null : getItem(user.id, parentId);
      const relPath = parentItem && parentItem.rel_path ? `${parentItem.rel_path}/${created.name}` : created.name;

      const row = upsertItem({
        owner_id: user.id,
        user_id: user.id,
        gdrive_file_id: created.id,
        parent_gdrive_id: parentId,
        name: created.name,
        rel_path: relPath,
        is_folder: 1,
        mime: FOLDER_MIME,
        size: 0,
        modified_time: created.modifiedTime || new Date().toISOString()
      });
      recomputeUserStats(user.id);
      logSync(user.id, 'folder.create', relPath, req.mpcSource);
      res.status(201).json({ ok: true, item: publicItem(user, row) });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  fileRouter.post('/upload', userAuth, upload.single('file'), async (req, res) => {
    const tmpFile = req.file;
    try {
      const user = req.mpcUser;
      if (!tmpFile) return res.status(400).json({ ok: false, error: 'No file attached' });

      if (user.quota_gb > 0) {
        const limitBytes = user.quota_gb * 1024 * 1024 * 1024;
        if (user.bytes_used + tmpFile.size > limitBytes) {
          return res.status(413).json({ ok: false, error: `Storage quota (${user.quota_gb} GB) exceeded` });
        }
      }

      const account = requireDriveAccount(user.drive_id);
      const relInput = String((req.body && req.body.relativePath) || '').replace(/\\/g, '/').replace(/^\/+/, '').trim();
      const cloudOnlyFlag = req.body && (req.body.cloudOnly === '1' || req.body.cloudOnly === 'true');
      let targetParentId = resolveUserParentId(user, req.body && req.body.parentId);
      let fileName = safeName(tmpFile.originalname || 'file');
      let relDir = '';

      if (relInput) {
        const parts = relInput.split('/').filter((p) => p && p !== '.' && p !== '..');
        if (parts.length > 1) {
          fileName = safeName(parts.pop());
          relDir = parts.join('/');
          targetParentId = await ensureNestedPath(account, user.gdrive_folder_id, relDir, user.id);
        } else if (parts.length === 1) {
          fileName = safeName(parts[0]);
          targetParentId = user.gdrive_folder_id;
        }
      } else {
        if (targetParentId !== user.gdrive_folder_id && !getItem(user.id, targetParentId)) {
          return denyCrossUser(req, res, targetParentId, 'Upload target folder not owned by user');
        }
        const inside = await assertInsideUserRoot(account, targetParentId, user.gdrive_folder_id);
        if (!inside) return denyCrossUser(req, res, targetParentId, 'Upload target outside root');
        const parentIt = targetParentId === user.gdrive_folder_id ? null : getItem(user.id, targetParentId);
        relDir = parentIt ? parentIt.rel_path : '';
      }

      const existing = await findChildByName(account, targetParentId, fileName);
      const { data: uploaded, updated } = await uploadOrUpdateFile(
        account,
        targetParentId,
        tmpFile.path,
        fileName,
        tmpFile.mimetype,
        existing ? existing.id : ''
      );

      const thumbOk = await generateLocalThumb(user.id, uploaded.id, tmpFile.path, tmpFile.mimetype);
      const relPath = relDir ? `${relDir}/${fileName}` : fileName;
      const isCloudOnly = cloudOnlyFlag || !!user.auto_cloud_only;

      const row = upsertItem({
        owner_id: user.id,
        user_id: user.id,
        gdrive_file_id: uploaded.id,
        parent_gdrive_id: targetParentId,
        name: uploaded.name || fileName,
        rel_path: relPath,
        is_folder: 0,
        mime: uploaded.mimeType || tmpFile.mimetype || 'application/octet-stream',
        size: Number(uploaded.size) || tmpFile.size || 0,
        md5: uploaded.md5Checksum || '',
        modified_time: uploaded.modifiedTime || new Date().toISOString(),
        cloud_only: isCloudOnly ? 1 : 0,
        has_thumb: thumbOk ? 1 : 0
      });

      recomputeUserStats(user.id);
      if (!user.auto_cloud_only && !cloudOnlyFlag) {
        enforceKeepLocalLimit(user.id, user.keep_local_count ?? 100);
      }
      updateUser(user.id, { last_sync_at: Date.now() });
      logSync(user.id, updated ? 'file.update' : 'file.upload', relPath, req.mpcSource);

      const freshRow = getItem(user.id, uploaded.id) || row;
      res.status(updated ? 200 : 201).json({ ok: true, updated, item: publicItem(user, freshRow) });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    } finally {
      if (tmpFile && tmpFile.path && fs.existsSync(tmpFile.path)) {
        try { fs.unlinkSync(tmpFile.path); } catch (e) { /* ignore */ }
      }
    }
  });

  fileRouter.patch('/:fileId', userAuth, express.json({ limit: '16kb' }), async (req, res) => {
    try {
      const user = req.mpcUser;
      const fileId = String(req.params.fileId || '').trim();
      let row = getItem(user.id, fileId);
      if (!row) return denyCrossUser(req, res, fileId, 'PATCH on non-owned file');

      const account = requireDriveAccount(user.drive_id);
      const inside = await assertInsideUserRoot(account, fileId, user.gdrive_folder_id);
      if (!inside) return denyCrossUser(req, res, fileId, 'PATCH outside root');

      if (req.body.name || req.body.newParentId) {
        const oldParentId = row.parent_gdrive_id;
        const newParentId = req.body.newParentId ? resolveUserParentId(user, req.body.newParentId) : undefined;
        if (newParentId && newParentId !== user.gdrive_folder_id) {
          if (!getItem(user.id, newParentId)) return denyCrossUser(req, res, newParentId, 'Move into non-owned parent');
          const okParent = await assertInsideUserRoot(account, newParentId, user.gdrive_folder_id);
          if (!okParent) return denyCrossUser(req, res, newParentId, 'Move outside root');
        }
        const updated = await renameOrMoveItem(account, fileId, {
          name: req.body.name ? safeName(req.body.name) : undefined,
          newParentId,
          oldParentId
        });
        const parentId = (updated.parents && updated.parents[0]) || newParentId || oldParentId || user.gdrive_folder_id;
        const parentItem = parentId === user.gdrive_folder_id ? null : getItem(user.id, parentId);
        const relPath = parentItem && parentItem.rel_path ? `${parentItem.rel_path}/${updated.name}` : updated.name;
        row = upsertItem({
          ...row,
          owner_id: user.id,
          user_id: user.id,
          gdrive_file_id: fileId,
          parent_gdrive_id: parentId,
          name: updated.name,
          rel_path: relPath,
          modified_time: updated.modifiedTime || new Date().toISOString()
        });
        logSync(user.id, 'item.rename', relPath, req.mpcSource);
      }

      if (req.body.cloud_only !== undefined) {
        row = setItemCloudOnly(user.id, fileId, !!req.body.cloud_only);
        logSync(user.id, row.cloud_only ? 'item.cloud_only' : 'item.restore', row.rel_path, req.mpcSource);
      }

      res.json({ ok: true, item: publicItem(user, row) });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  fileRouter.post('/:fileId/cloud-only', userAuth, async (req, res) => {
    try {
      const user = req.mpcUser;
      const fileId = String(req.params.fileId || '').trim();
      if (!getItem(user.id, fileId)) return denyCrossUser(req, res, fileId, 'cloud-only on non-owned file');
      const account = requireDriveAccount(user.drive_id);
      const inside = await assertInsideUserRoot(account, fileId, user.gdrive_folder_id);
      if (!inside) return denyCrossUser(req, res, fileId, 'cloud-only outside root');

      const meta = await getRemoteMeta(account, fileId);
      if (!meta.id || meta.trashed) {
        return res.status(409).json({ ok: false, error: 'File is not safely stored on Google Drive' });
      }
      const row = setItemCloudOnly(user.id, fileId, true);
      logSync(user.id, 'item.cloud_only', row ? row.rel_path : fileId, req.mpcSource);
      res.json({ ok: true, verified: true, item: row ? publicItem(user, row) : null });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  fileRouter.post('/:fileId/restore', userAuth, async (req, res) => {
    try {
      const user = req.mpcUser;
      const fileId = String(req.params.fileId || '').trim();
      if (!getItem(user.id, fileId)) return denyCrossUser(req, res, fileId, 'restore on non-owned file');
      const row = setItemCloudOnly(user.id, fileId, false);
      if (!row) return res.status(404).json({ ok: false, error: 'Not found' });
      logSync(user.id, 'item.restore', row.rel_path, req.mpcSource);
      res.json({ ok: true, item: publicItem(user, row) });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  fileRouter.get('/trash', userAuth, (req, res) => {
    const user = req.mpcUser;
    const items = listTrashedItems(user.id).map((it) => publicItem(user, it));
    res.json({ ok: true, items });
  });

  fileRouter.post('/check-duplicate', userAuth, express.json({ limit: '16kb' }), (req, res) => {
    const user = req.mpcUser;
    const md5 = String((req.body && req.body.md5) || '').trim().toLowerCase();
    const name = String((req.body && req.body.name) || '').trim();
    const size = Number((req.body && req.body.size) || 0);
    const dup = findDuplicateItem(user.id, { md5, name, size });
    res.json({ ok: true, duplicate: dup ? publicItem(user, dup) : null });
  });

  fileRouter.post('/:fileId/pin', userAuth, express.json({ limit: '8kb' }), (req, res) => {
    const user = req.mpcUser;
    const fileId = String(req.params.fileId || '').trim();
    const existing = getItem(user.id, fileId);
    if (!existing) return denyCrossUser(req, res, fileId, 'pin on non-owned file');
    const nextPinned = (req.body && req.body.pinned !== undefined) ? !!req.body.pinned : !existing.pinned;
    const row = setItemPinned(user.id, fileId, nextPinned);
    logSync(user.id, nextPinned ? 'item.pin' : 'item.unpin', row.rel_path, req.mpcSource);
    res.json({ ok: true, item: publicItem(user, row) });
  });

  fileRouter.post('/:fileId/untrash', userAuth, async (req, res) => {
    try {
      const user = req.mpcUser;
      const fileId = String(req.params.fileId || '').trim();
      if (!getItem(user.id, fileId)) return denyCrossUser(req, res, fileId, 'untrash on non-owned file');
      const account = requireDriveAccount(user.drive_id);
      const inside = await assertInsideUserRoot(account, fileId, user.gdrive_folder_id);
      if (!inside) return denyCrossUser(req, res, fileId, 'untrash outside root');

      const { driveFor } = await import('../gdriveService/drive.mjs');
      const drive = driveFor(account);
      await drive.files.update({
        fileId,
        requestBody: { trashed: false },
        supportsAllDrives: true
      }, { timeout: 30000 });

      const row = markItemUntrashed(user.id, fileId);
      recomputeUserStats(user.id);
      logSync(user.id, 'item.untrash', row ? row.rel_path : fileId, req.mpcSource);
      res.json({ ok: true, item: row ? publicItem(user, row) : null });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  fileRouter.delete('/:fileId', userAuth, async (req, res) => {
    try {
      const user = req.mpcUser;
      const fileId = String(req.params.fileId || '').trim();
      const permanent = req.query.permanent === '1';
      const existing = getItem(user.id, fileId);
      if (!existing) return denyCrossUser(req, res, fileId, 'delete on non-owned file');
      const account = requireDriveAccount(user.drive_id);
      const inside = await assertInsideUserRoot(account, fileId, user.gdrive_folder_id);
      if (!inside) return denyCrossUser(req, res, fileId, 'delete outside root');

      await removeRemoteItem(account, fileId, permanent);
      if (permanent) deleteItemRow(user.id, fileId);
      else markItemTrashed(user.id, fileId);
      recomputeUserStats(user.id);
      logSync(user.id, permanent ? 'item.delete_forever' : 'item.delete', existing.rel_path || fileId, req.mpcSource);
      res.json({ ok: true, removed: true, permanent });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  // Download or inline preview (bound to purpose: 'file' or 'preview')
  fileRouter.get('/:fileId/download', downloadLimiter, (req, res, next) => {
    const purpose = req.query.purpose === 'preview' ? 'preview' : 'file';
    return mediaAuth(purpose)(req, res, next);
  }, async (req, res) => {
    try {
      const user = req.mpcUser;
      const fileId = String(req.params.fileId || '').trim();
      const item = getItem(user.id, fileId);
      if (!item) return denyCrossUser(req, res, fileId, 'download on non-owned file');

      const account = requireDriveAccount(user.drive_id);
      const inside = await assertInsideUserRoot(account, fileId, user.gdrive_folder_id);
      if (!inside) return denyCrossUser(req, res, fileId, 'download outside root');

      const stream = await downloadRemoteStream(account, fileId);
      const name = safeName(item.name || 'file');
      const disp = req.query.inline === '1' ? 'inline' : 'attachment';

      res.setHeader('Content-Type', item.mime || 'application/octet-stream');
      res.setHeader('Content-Disposition', `${disp}; filename="${name.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`);
      res.setHeader('Cache-Control', 'no-store, private');
      stream.pipe(res);
    } catch (e) {
      if (!res.headersSent) res.status(500).json({ ok: false, error: e.message });
    }
  });

  // Thumbnail (strictly owned + signed link purpose='thumb')
  fileRouter.get('/:fileId/thumb', downloadLimiter, mediaAuth('thumb'), async (req, res) => {
    try {
      const user = req.mpcUser;
      const fileId = String(req.params.fileId || '').trim();
      const item = getItem(user.id, fileId);
      if (!item) return denyCrossUser(req, res, fileId, 'thumb on non-owned file');

      const account = requireDriveAccount(user.drive_id);
      const got = await fetchThumbnailBuffer(account, user.id, fileId);
      if (!got) return res.status(404).end();
      setItemHasThumb(user.id, fileId, true);
      res.setHeader('Content-Type', got.mime);
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.send(got.buf);
    } catch (e) {
      res.status(404).end();
    }
  });

  app.use('/myprocloud/api/files', fileRouter);

  // ── Personalized Desktop Sync Agent Downloads (creates revocable device) ─
  app.get('/myprocloud/api/desktop-agent', noStore, userAuth, (req, res) => {
    const user = req.mpcUser;
    const tok = newSyncToken();
    const label = String(req.query.device || 'Desktop Sync Agent').trim().slice(0, 60);
    createSyncToken(user.id, sha256(tok), tokenHint(tok), label);
    updateUser(user.id, { sync_token_hash: sha256(tok), sync_token_hint: tokenHint(tok) });
    logSync(user.id, 'agent.download', `Issued device token: ${label}`, 'web');

    const script = buildPythonAgent({
      serverUrl: publicBase(req),
      username: user.username,
      syncToken: tok
    });
    res.setHeader('Content-Type', 'text/x-python; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="myprocloud_sync.py"');
    res.send(script);
  });

  app.get('/myprocloud/api/desktop-agent-win', noStore, userAuth, (req, res) => {
    res.setHeader('Content-Type', 'application/x-bat; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="start-myprocloud-sync.bat"');
    res.send(buildWindowsLauncher());
  });
}

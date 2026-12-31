// ============================================================================
// 🌐 myProCloud — Express HTTP routes
// ============================================================================
// Surfaces:
//   GET  /myprocloud                          Web App & PWA shell
//   GET  /myprocloud/static/:file             Static assets
//   GET  /myprocloud/manifest.webmanifest     PWA manifest
//   GET  /myprocloud/sw.js                    PWA service worker
//
//   /myprocloud/api/admin/*                   Staff user/password management
//   /myprocloud/api/auth/*                    Login, logout, current session
//   /myprocloud/api/files/*                   Per-user isolated Drive storage
//   /myprocloud/api/desktop-agent             Personalized sync script download
// ============================================================================
import fs from 'fs';
import path from 'path';
import express from 'express';
import {
  listUsers, getUser, getUserByUsername, getUserBySyncTokenHash,
  insertUser, updateUser, deleteUser,
  createSession, getSession, deleteSession, deleteUserSessions,
  getItem, listItemsByParent, listAllUserItems, searchUserItems,
  upsertItem, setItemCloudOnly, setItemHasThumb, setItemPinned,
  markItemTrashed, markItemUntrashed, listTrashedItems, findDuplicateItem, deleteItemRow,
  recomputeUserStats, enforceKeepLocalLimit, getUserStorageBreakdown,
  logSync, listSyncLog, UPLOAD_TMP_DIR
} from './db.mjs';
import {
  hashPassword, verifyPassword, sha256,
  newSessionToken, newSyncToken, tokenHint,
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

const safeName = (v) => String(v || 'file').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').slice(0, 140) || 'file';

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
    out[k] = decodeURIComponent(v);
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

function adminGuard(req, res, next) {
  const token = String(process.env.MYPROCLOUD_ADMIN_TOKEN || process.env.GDRIVE_ADMIN_TOKEN || '').trim();
  if (!token) return next();
  const given = String(req.headers['x-myprocloud-admin'] || req.headers['x-gdrive-token'] || req.query.token || '').trim();
  if (given !== token) return res.status(401).json({ ok: false, error: 'Admin token required' });
  return next();
}

function userAuth(req, res, next) {
  const syncTok = String(req.headers['x-sync-token'] || '').trim();
  if (syncTok) {
    const u = getUserBySyncTokenHash(sha256(syncTok));
    if (!u) return res.status(401).json({ ok: false, error: 'Invalid sync token' });
    if (u.status !== 'active') return res.status(403).json({ ok: false, error: 'Account is paused' });
    req.mpcUser = u;
    req.mpcSource = 'desktop';
    return next();
  }

  const tok = extractToken(req);
  if (!tok) return res.status(401).json({ ok: false, error: 'Sign in required' });
  const sess = getSession(sha256(tok));
  if (!sess) return res.status(401).json({ ok: false, error: 'Session expired' });
  const u = getUser(sess.user_id);
  if (!u) return res.status(401).json({ ok: false, error: 'User not found' });
  if (u.status !== 'active') return res.status(403).json({ ok: false, error: 'Account is paused' });
  req.mpcUser = u;
  req.mpcSessionHash = sha256(tok);
  req.mpcSource = String(req.headers['x-myprocloud-source'] || 'web');
  return next();
}

function mediaAuth(kind) {
  return (req, res, next) => {
    const fileId = String(req.params.fileId || '').trim();
    const sig = String(req.query.sig || '').trim();
    const uid = Number(req.query.u || 0);
    if (sig && uid && verifyMediaLink(uid, fileId, sig, kind)) {
      const u = getUser(uid);
      if (u && u.status === 'active') {
        req.mpcUser = u;
        return next();
      }
    }
    return userAuth(req, res, next);
  };
}

function publicUser(u, extra = {}) {
  if (!u) return null;
  return {
    id: u.id,
    username: u.username,
    display_name: u.display_name,
    drive_id: u.drive_id,
    gdrive_folder_id: u.gdrive_folder_id,
    folder_url: u.gdrive_folder_id ? `https://drive.google.com/drive/folders/${u.gdrive_folder_id}` : '',
    quota_gb: u.quota_gb,
    auto_cloud_only: !!u.auto_cloud_only,
    keep_local_count: u.keep_local_count !== undefined && u.keep_local_count !== null ? Number(u.keep_local_count) : 100,
    sync_folders: (() => {
      try { const a = JSON.parse(u.sync_folders_json || '[]'); return Array.isArray(a) ? a : []; }
      catch (e) { return []; }
    })(),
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
}

function publicItem(user, it) {
  const sigFile = signMediaLink(user.id, it.gdrive_file_id, 'file');
  const sigThumb = signMediaLink(user.id, it.gdrive_file_id, 'thumb');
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
    download_url: `/myprocloud/api/files/${it.gdrive_file_id}/download?u=${user.id}&sig=${sigFile}`,
    preview_url: `/myprocloud/api/files/${it.gdrive_file_id}/download?u=${user.id}&sig=${sigFile}&inline=1`,
    thumb_url: `/myprocloud/api/files/${it.gdrive_file_id}/thumb?u=${user.id}&sig=${sigThumb}`
  };
}

function buildBreadcrumbs(user, parentId) {
  const crumbs = [{ id: user.gdrive_folder_id, name: user.display_name || user.username }];
  if (!parentId || parentId === user.gdrive_folder_id) return crumbs;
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

export function registerMyProCloudRoutes(app, multer) {
  const upload = multer({
    dest: UPLOAD_TMP_DIR,
    limits: { fileSize: 512 * 1024 * 1024 } // 512 MB per upload
  });

  // ── Page & PWA static assets ──────────────────────────────────────────────
  const serveIndex = (req, res) => {
    const file = path.join(PAGE_DIR, 'index.html');
    if (!fs.existsSync(file)) return res.status(404).send('myProCloud UI missing');
    res.set('Cache-Control', 'no-cache');
    res.sendFile(file);
  };

  const serveAdmin = (req, res) => {
    const file = path.join(PAGE_DIR, 'admin.html');
    if (!fs.existsSync(file)) return res.status(404).send('myProCloud Admin UI missing');
    res.set('Cache-Control', 'no-cache');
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

  // ── Admin API (manage staff users & passwords) ────────────────────────────
  const adminRouter = express.Router();
  adminRouter.use(adminGuard);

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
      });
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

      if (username.length < 2) return res.status(400).json({ ok: false, error: 'Username must be at least 2 characters (letters/numbers/._-)' });
      if (password.length < 4) return res.status(400).json({ ok: false, error: 'Password must be at least 4 characters' });
      if (getUserByUsername(username)) return res.status(409).json({ ok: false, error: `User "${username}" already exists` });

      // Default to Drive #1 (or first active connected drive in GDrive API Service Centre)
      const drives = listConnectedDrives();
      if (!drives.length) return res.status(400).json({ ok: false, error: 'No Google Drive connected in GDrive API Service Centre yet' });
      const requestedDriveId = Number((req.body && req.body.drive_id) || 0);
      const drive = drives.find((d) => d.id === requestedDriveId) || drives.find((d) => d.status === 'active') || drives[0];

      // Create the isolated folder myProCloud/<username> on Google Drive immediately.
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

      logSync(user.id, 'user.created', `Folder created in ${drive.email}: myProCloud/${username}`, 'admin');

      res.status(201).json({
        ok: true,
        user: publicUser(user, { drive_email: drive.email, drive_alias: drive.alias }),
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
      newTok = newSyncToken();
      patch.sync_token_hash = sha256(newTok);
      patch.sync_token_hint = tokenHint(newTok);
    }

    const updated = updateUser(u.id, patch);
    if (patch.keep_local_count !== undefined) {
      enforceKeepLocalLimit(u.id, patch.keep_local_count);
    }
    logSync(u.id, 'user.updated', Object.keys(patch).join(','), 'admin');
    res.json({ ok: true, user: publicUser(updated), ...(newTok ? { sync_token: newTok } : {}) });
  });

  adminRouter.post('/users/:id/rescan', async (req, res) => {
    try {
      const u = getUser(req.params.id);
      if (!u) return res.status(404).json({ ok: false, error: 'User not found' });
      const { stats } = await rescanUserFolder(u);
      logSync(u.id, 'folder.rescan', `${stats.files_count} files, ${stats.folders_count} folders`, 'admin');
      res.json({ ok: true, user: publicUser(getUser(u.id)), stats });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  adminRouter.delete('/users/:id', (req, res) => {
    const u = getUser(req.params.id);
    if (!u) return res.status(404).json({ ok: false, error: 'User not found' });
    deleteUser(u.id);
    // Deliberately keeps the staff member's Google Drive folder intact for safety!
    res.json({ ok: true, deleted: true, note: 'Google Drive folder was kept safe' });
  });

  app.use('/myprocloud/api/admin', adminRouter);

  // ── Auth API ──────────────────────────────────────────────────────────────
  const authRouter = express.Router();

  authRouter.post('/login', express.json({ limit: '16kb' }), (req, res) => {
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
    const drives = listConnectedDrives();
    const d = drives.find((x) => x.id === req.mpcUser.drive_id);
    res.json({
      ok: true,
      user: publicUser(req.mpcUser, { drive_email: d ? d.email : '', drive_alias: d ? d.alias : '' }),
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
    let folders = [];
    try { const parsed = JSON.parse(u.sync_folders_json || '[]'); if (Array.isArray(parsed)) folders = parsed; } catch (e) {}
    res.json({ ok: true, sync_folders: folders });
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

  // ── User File API (strictly isolated to user's own Drive folder) ──────────
  const fileRouter = express.Router();

  // Rolling local storage stats (how many kept locally vs Cloud Only thumbnail)
  fileRouter.get('/storage-stats', userAuth, (req, res) => {
    const user = getUser(req.mpcUser.id) || req.mpcUser;
    res.json({
      ok: true,
      keep_local_count: Number(user.keep_local_count ?? 100),
      auto_cloud_only: !!user.auto_cloud_only,
      storage: getUserStorageBreakdown(user.id)
    });
  });

  // Immediately enforce keep-last-N retention (keeps newest N Local+Cloud, older -> Cloud Only)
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

  // List directory contents (or search inside user's folder)
  fileRouter.get('/list', userAuth, async (req, res) => {
    try {
      const user = req.mpcUser;
      const q = String(req.query.q || '').trim();
      const parentId = String(req.query.parentId || user.gdrive_folder_id).trim();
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
        const account = requireDriveAccount(user.drive_id);
        const inside = await assertInsideUserRoot(account, parentId, user.gdrive_folder_id);
        if (!inside) return res.status(403).json({ ok: false, error: 'Folder is outside your myProCloud' });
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

  // Full recursive tree (used by Desktop Sync Agent & Browser Folder Sync)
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
        root_folder_id: user.gdrive_folder_id,
        items: items.map((it) => publicItem(user, it))
      });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  // Create subfolder
  fileRouter.post('/folder', userAuth, express.json({ limit: '16kb' }), async (req, res) => {
    try {
      const user = req.mpcUser;
      const name = String((req.body && req.body.name) || '').trim();
      const parentId = String((req.body && req.body.parentId) || user.gdrive_folder_id).trim();
      if (!name) return res.status(400).json({ ok: false, error: 'Folder name is required' });

      const account = requireDriveAccount(user.drive_id);
      const inside = await assertInsideUserRoot(account, parentId, user.gdrive_folder_id);
      if (!inside) return res.status(403).json({ ok: false, error: 'Parent folder is outside your myProCloud' });

      const created = await createSubfolder(account, parentId, name);
      const parentItem = parentId === user.gdrive_folder_id ? null : getItem(user.id, parentId);
      const relPath = parentItem && parentItem.rel_path ? `${parentItem.rel_path}/${created.name}` : created.name;

      const row = upsertItem({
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

  // Upload file (creates or updates if same name exists in target folder)
  fileRouter.post('/upload', userAuth, upload.single('file'), async (req, res) => {
    const tmpFile = req.file;
    try {
      const user = req.mpcUser;
      if (!tmpFile) return res.status(400).json({ ok: false, error: 'No file attached' });

      // Quota enforcement (if admin configured a quota_gb limit)
      if (user.quota_gb > 0) {
        const limitBytes = user.quota_gb * 1024 * 1024 * 1024;
        if (user.bytes_used + tmpFile.size > limitBytes) {
          return res.status(413).json({ ok: false, error: `Storage quota (${user.quota_gb} GB) exceeded` });
        }
      }

      const account = requireDriveAccount(user.drive_id);
      const relInput = String((req.body && req.body.relativePath) || '').replace(/\\/g, '/').replace(/^\/+/, '').trim();
      const cloudOnlyFlag = req.body && (req.body.cloudOnly === '1' || req.body.cloudOnly === 'true');
      let targetParentId = String((req.body && req.body.parentId) || user.gdrive_folder_id).trim();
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
        const inside = await assertInsideUserRoot(account, targetParentId, user.gdrive_folder_id);
        if (!inside) return res.status(403).json({ ok: false, error: 'Target folder is outside your myProCloud' });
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

      // Generate & cache lightweight thumbnail for images before deleting tmpFile
      const thumbOk = await generateLocalThumb(user.id, uploaded.id, tmpFile.path, tmpFile.mimetype);

      const relPath = relDir ? `${relDir}/${fileName}` : fileName;
      const isCloudOnly = cloudOnlyFlag || !!user.auto_cloud_only;

      const row = upsertItem({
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

  // Rename / move / toggle cloud_only
  fileRouter.patch('/:fileId', userAuth, express.json({ limit: '16kb' }), async (req, res) => {
    try {
      const user = req.mpcUser;
      const fileId = String(req.params.fileId || '').trim();
      const account = requireDriveAccount(user.drive_id);
      const inside = await assertInsideUserRoot(account, fileId, user.gdrive_folder_id);
      if (!inside) return res.status(403).json({ ok: false, error: 'File is outside your myProCloud' });

      let row = getItem(user.id, fileId);
      if (req.body.name || req.body.newParentId) {
        const oldParentId = row ? row.parent_gdrive_id : undefined;
        const newParentId = req.body.newParentId ? String(req.body.newParentId).trim() : undefined;
        if (newParentId) {
          const okParent = await assertInsideUserRoot(account, newParentId, user.gdrive_folder_id);
          if (!okParent) return res.status(403).json({ ok: false, error: 'Destination is outside your myProCloud' });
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
          ...(row || {}),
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

  // Mark file as Cloud Only (verifies it exists safely on Google Drive first!)
  fileRouter.post('/:fileId/cloud-only', userAuth, async (req, res) => {
    try {
      const user = req.mpcUser;
      const fileId = String(req.params.fileId || '').trim();
      const account = requireDriveAccount(user.drive_id);
      const inside = await assertInsideUserRoot(account, fileId, user.gdrive_folder_id);
      if (!inside) return res.status(403).json({ ok: false, error: 'File is outside your myProCloud' });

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

  // Restore file back to Local + Cloud
  fileRouter.post('/:fileId/restore', userAuth, async (req, res) => {
    try {
      const user = req.mpcUser;
      const fileId = String(req.params.fileId || '').trim();
      const row = setItemCloudOnly(user.id, fileId, false);
      if (!row) return res.status(404).json({ ok: false, error: 'File not found' });
      logSync(user.id, 'item.restore', row.rel_path, req.mpcSource);
      res.json({ ok: true, item: publicItem(user, row) });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  // List trashed items (Recycle Bin)
  fileRouter.get('/trash', userAuth, (req, res) => {
    const user = req.mpcUser;
    const items = listTrashedItems(user.id).map((it) => publicItem(user, it));
    res.json({ ok: true, items });
  });

  // Check if a file already exists in the user's cloud (duplicate detector)
  fileRouter.post('/check-duplicate', userAuth, express.json({ limit: '16kb' }), (req, res) => {
    const user = req.mpcUser;
    const md5 = String((req.body && req.body.md5) || '').trim().toLowerCase();
    const name = String((req.body && req.body.name) || '').trim();
    const size = Number((req.body && req.body.size) || 0);
    const dup = findDuplicateItem(user.id, { md5, name, size });
    res.json({ ok: true, duplicate: dup ? publicItem(user, dup) : null });
  });

  // Pin / Unpin offline favorite (pinned files are never turned Cloud Only by Keep-Last-N)
  fileRouter.post('/:fileId/pin', userAuth, express.json({ limit: '8kb' }), (req, res) => {
    const user = req.mpcUser;
    const fileId = String(req.params.fileId || '').trim();
    const existing = getItem(user.id, fileId);
    if (!existing) return res.status(404).json({ ok: false, error: 'File not found' });
    const nextPinned = (req.body && req.body.pinned !== undefined) ? !!req.body.pinned : !existing.pinned;
    const row = setItemPinned(user.id, fileId, nextPinned);
    logSync(user.id, nextPinned ? 'item.pin' : 'item.unpin', row.rel_path, req.mpcSource);
    res.json({ ok: true, item: publicItem(user, row) });
  });

  // Restore a file from Google Drive Trash (Recycle Bin undo)
  fileRouter.post('/:fileId/untrash', userAuth, async (req, res) => {
    try {
      const user = req.mpcUser;
      const fileId = String(req.params.fileId || '').trim();
      const account = requireDriveAccount(user.drive_id);
      const inside = await assertInsideUserRoot(account, fileId, user.gdrive_folder_id);
      if (!inside) return res.status(403).json({ ok: false, error: 'File is outside your myProCloud' });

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

  // Delete (moves to Google Drive Trash by default; ?permanent=1 deletes forever)
  fileRouter.delete('/:fileId', userAuth, async (req, res) => {
    try {
      const user = req.mpcUser;
      const fileId = String(req.params.fileId || '').trim();
      const permanent = req.query.permanent === '1';
      const account = requireDriveAccount(user.drive_id);
      const inside = await assertInsideUserRoot(account, fileId, user.gdrive_folder_id);
      if (!inside) return res.status(403).json({ ok: false, error: 'File is outside your myProCloud' });

      const existing = getItem(user.id, fileId);
      await removeRemoteItem(account, fileId, permanent);
      if (permanent) deleteItemRow(user.id, fileId);
      else markItemTrashed(user.id, fileId);
      recomputeUserStats(user.id);
      logSync(user.id, permanent ? 'item.delete_forever' : 'item.delete', existing ? existing.rel_path : fileId, req.mpcSource);
      res.json({ ok: true, removed: true, permanent });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  // Download or inline preview full file from Google Drive
  fileRouter.get('/:fileId/download', mediaAuth('file'), async (req, res) => {
    try {
      const user = req.mpcUser;
      const fileId = String(req.params.fileId || '').trim();
      const account = requireDriveAccount(user.drive_id);
      const inside = await assertInsideUserRoot(account, fileId, user.gdrive_folder_id);
      if (!inside) return res.status(403).json({ ok: false, error: 'File is outside your myProCloud' });

      const item = getItem(user.id, fileId);
      const meta = item || (await getRemoteMeta(account, fileId));
      const stream = await downloadRemoteStream(account, fileId);
      const name = safeName(meta.name || 'file');
      const disp = req.query.inline === '1' ? 'inline' : 'attachment';

      res.setHeader('Content-Type', meta.mime || meta.mimeType || 'application/octet-stream');
      res.setHeader('Content-Disposition', `${disp}; filename="${name.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`);
      stream.pipe(res);
    } catch (e) {
      if (!res.headersSent) res.status(500).json({ ok: false, error: e.message });
    }
  });

  // Lightweight thumbnail preview (cached disk or Google Drive thumbnailLink)
  fileRouter.get('/:fileId/thumb', mediaAuth('thumb'), async (req, res) => {
    try {
      const user = req.mpcUser;
      const fileId = String(req.params.fileId || '').trim();
      const account = requireDriveAccount(user.drive_id);
      const got = await fetchThumbnailBuffer(account, user.id, fileId);
      if (!got) return res.status(404).end();
      setItemHasThumb(user.id, fileId, true);
      res.setHeader('Content-Type', got.mime);
      res.setHeader('Cache-Control', 'private, max-age=86400');
      res.send(got.buf);
    } catch (e) {
      res.status(404).end();
    }
  });

  app.use('/myprocloud/api/files', fileRouter);

  // ── Personalized Desktop Sync Agent Downloads ─────────────────────────────
  app.get('/myprocloud/api/desktop-agent', userAuth, (req, res) => {
    const user = req.mpcUser;
    const tok = newSyncToken();
    updateUser(user.id, { sync_token_hash: sha256(tok), sync_token_hint: tokenHint(tok) });
    logSync(user.id, 'agent.download', 'Generated personalized desktop sync script', 'web');

    const script = buildPythonAgent({
      serverUrl: publicBase(req),
      username: user.username,
      syncToken: tok
    });
    res.setHeader('Content-Type', 'text/x-python; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="myprocloud_sync.py"');
    res.send(script);
  });

  app.get('/myprocloud/api/desktop-agent-win', userAuth, (req, res) => {
    res.setHeader('Content-Type', 'application/x-bat; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="start-myprocloud-sync.bat"');
    res.send(buildWindowsLauncher());
  });
}

// ============================================================================
// ☁️ myProCloud — Google Drive operations (strictly isolated per user folder)
// ============================================================================
// Reuses the existing connected Google Drive accounts from GDrive API Service
// Centre (gdriveService/db.mjs + gdriveService/drive.mjs). No second OAuth
// token or secret is ever needed.
//
// Folder layout on Google Drive:
//   <account.root_folder_id or Drive root> / myProCloud / <username> / ...
// Every user operation verifies the target file/folder is a descendant of that
// user's own root folder id so staff members can never see each other's files.
// ============================================================================
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { driveFor, ensureFolder } from '../gdriveService/drive.mjs';
import { getAccount, listAccounts } from '../gdriveService/db.mjs';
import { THUMB_DIR, reconcileUserItems, upsertItem } from './db.mjs';

const require = createRequire(import.meta.url);
let sharpLib = null;
try { sharpLib = require('sharp'); } catch (e) { /* optional */ }

export const FOLDER_MIME = 'application/vnd.google-apps.folder';
const TIMEOUT_MS = 120000;
const q = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");

export function listConnectedDrives() {
  return listAccounts().map((a) => ({
    id: a.id,
    alias: a.alias,
    email: a.email,
    status: a.status,
    last_health: a.last_health,
    quota_used: a.quota_used,
    quota_total: a.quota_total,
    root_folder_id: a.root_folder_id || ''
  }));
}

export function requireDriveAccount(driveId) {
  const acc = getAccount(driveId);
  if (!acc) throw new Error('Connected Google Drive #' + driveId + ' not found');
  if (acc.status !== 'active') throw new Error('Google Drive #' + driveId + ' is paused');
  return acc;
}

/** Ensure <root>/myProCloud/<username> exists in the selected Google Drive. */
export async function ensureUserRootFolder(driveId, username) {
  const account = requireDriveAccount(driveId);
  const parent = String(account.root_folder_id || '').trim();
  const appRootId = await ensureFolder(account, 'myProCloud', parent);
  const userFolderId = await ensureFolder(account, username, appRootId);
  return { account, appRootId, userFolderId };
}

/**
 * Recursively walk a user's isolated Drive folder and return all non-trashed
 * files and folders with their relative path (e.g. "Invoices/2026/inv.pdf").
 */
export async function scanUserDriveTree(account, rootFolderId, maxEntries = 10000, maxFolders = 500) {
  const drive = driveFor(account);
  const items = [];
  const queue = [{ id: rootFolderId, prefix: '' }];
  const visited = new Set([rootFolderId]);
  let foldersSeen = 0;

  while (queue.length && items.length < maxEntries && foldersSeen < maxFolders) {
    const cur = queue.shift();
    foldersSeen += 1;
    let pageToken = '';

    do {
      const res = await drive.files.list({
        q: `'${q(cur.id)}' in parents and trashed = false`,
        fields: 'nextPageToken, files(id,name,mimeType,size,md5Checksum,modifiedTime,parents,hasThumbnail,thumbnailLink)',
        pageSize: 1000,
        pageToken: pageToken || undefined,
        supportsAllDrives: true,
        includeItemsFromAllDrives: true
      }, { timeout: TIMEOUT_MS });

      const files = (res.data && res.data.files) || [];
      for (const f of files) {
        const isFolder = f.mimeType === FOLDER_MIME;
        const relPath = cur.prefix ? `${cur.prefix}/${f.name}` : f.name;
        items.push({
          gdrive_file_id: f.id,
          parent_gdrive_id: cur.id,
          name: f.name || 'Untitled',
          rel_path: relPath,
          is_folder: isFolder ? 1 : 0,
          mime: f.mimeType || (isFolder ? FOLDER_MIME : 'application/octet-stream'),
          size: isFolder ? 0 : (Number(f.size) || 0),
          md5: f.md5Checksum || '',
          modified_time: f.modifiedTime || '',
          has_thumb: f.hasThumbnail ? 1 : 0
        });
        if (isFolder && !visited.has(f.id)) {
          visited.add(f.id);
          queue.push({ id: f.id, prefix: relPath });
        }
        if (items.length >= maxEntries) break;
      }
      pageToken = (res.data && res.data.nextPageToken) || '';
    } while (pageToken && items.length < maxEntries);
  }

  return items;
}

/** Sync the SQLite index for a user directly from their Google Drive folder. */
export async function rescanUserFolder(user) {
  const account = requireDriveAccount(user.drive_id);
  const live = await scanUserDriveTree(account, user.gdrive_folder_id);
  const stats = reconcileUserItems(user.id, live);
  return { items: live, stats };
}

/** Find or create a nested relative path (e.g. "Photos/2026/Trip") inside userRootId. */
export async function ensureNestedPath(account, userRootId, relDir, userId = null) {
  const parts = String(relDir || '')
    .replace(/\\/g, '/')
    .split('/')
    .map((p) => p.trim())
    .filter((p) => p && p !== '.' && p !== '..');
  let cur = userRootId;
  let accPath = '';
  for (const seg of parts) {
    const parentId = cur;
    const nextId = await ensureFolder(account, seg, parentId);
    accPath = accPath ? `${accPath}/${seg}` : seg;
    if (userId) {
      upsertItem({
        user_id: userId,
        gdrive_file_id: nextId,
        parent_gdrive_id: parentId,
        name: seg,
        rel_path: accPath,
        is_folder: 1,
        mime: FOLDER_MIME,
        size: 0,
        modified_time: new Date().toISOString()
      });
    }
    cur = nextId;
  }
  return cur;
}

/**
 * Verify that `targetId` belongs inside `userRootId` by walking up parents.
 * Prevents any cross-user access even if someone crafts a Drive file ID.
 */
export async function assertInsideUserRoot(account, targetId, userRootId) {
  const target = String(targetId || '').trim();
  const root = String(userRootId || '').trim();
  if (!target || !root) return false;
  if (target === root) return true;

  const drive = driveFor(account);
  let cur = target;
  for (let depth = 0; depth < 25; depth++) {
    try {
      const res = await drive.files.get({
        fileId: cur,
        fields: 'id,parents,trashed',
        supportsAllDrives: true
      }, { timeout: 30000 });
      const data = res.data || {};
      const parents = data.parents || [];
      if (parents.includes(root)) return true;
      if (!parents.length) return false;
      cur = parents[0];
    } catch (e) {
      return false;
    }
  }
  return false;
}

/** Find an existing direct child file by exact name inside parentId. */
export async function findChildByName(account, parentId, name) {
  const drive = driveFor(account);
  const res = await drive.files.list({
    q: `'${q(parentId)}' in parents and name = '${q(name)}' and trashed = false`,
    fields: 'files(id,name,mimeType,size,md5Checksum,modifiedTime)',
    pageSize: 1,
    supportsAllDrives: true,
    includeItemsFromAllDrives: true
  }, { timeout: TIMEOUT_MS });
  return (res.data && res.data.files && res.data.files[0]) || null;
}

/** Upload a new file OR overwrite an existing file with the same name in parentId. */
export async function uploadOrUpdateFile(account, parentId, absPath, name, mime, existingFileId = '') {
  const drive = driveFor(account);
  const contentType = mime || 'application/octet-stream';

  if (existingFileId) {
    const res = await drive.files.update({
      fileId: existingFileId,
      media: { mimeType: contentType, body: fs.createReadStream(absPath) },
      fields: 'id,name,mimeType,size,md5Checksum,modifiedTime,parents',
      supportsAllDrives: true
    }, { timeout: TIMEOUT_MS });
    return { data: res.data || {}, updated: true };
  }

  const res = await drive.files.create({
    requestBody: { name, mimeType: contentType, parents: [parentId] },
    media: { mimeType: contentType, body: fs.createReadStream(absPath) },
    fields: 'id,name,mimeType,size,md5Checksum,modifiedTime,parents',
    supportsAllDrives: true
  }, { timeout: TIMEOUT_MS });
  return { data: res.data || {}, updated: false };
}

/** Create a subfolder inside parentId. */
export async function createSubfolder(account, parentId, name) {
  const drive = driveFor(account);
  const clean = String(name || 'New Folder').replace(/[\\/:*?"<>|]/g, '_').trim().slice(0, 120) || 'New Folder';
  const res = await drive.files.create({
    requestBody: { name: clean, mimeType: FOLDER_MIME, parents: [parentId] },
    fields: 'id,name,mimeType,modifiedTime,parents',
    supportsAllDrives: true
  }, { timeout: TIMEOUT_MS });
  return res.data || {};
}

/** Rename and/or move a file or folder. */
export async function renameOrMoveItem(account, fileId, { name, newParentId, oldParentId } = {}) {
  const drive = driveFor(account);
  const params = {
    fileId,
    fields: 'id,name,mimeType,size,md5Checksum,modifiedTime,parents',
    supportsAllDrives: true
  };
  if (name) params.requestBody = { name: String(name).trim().slice(0, 180) };
  if (newParentId && oldParentId && newParentId !== oldParentId) {
    params.addParents = newParentId;
    params.removeParents = oldParentId;
  }
  const res = await drive.files.update(params, { timeout: TIMEOUT_MS });
  return res.data || {};
}

/** Move to Google Drive Trash (safe default) or permanently delete. */
export async function removeRemoteItem(account, fileId, permanent = false) {
  const drive = driveFor(account);
  if (permanent) {
    await drive.files.delete({ fileId, supportsAllDrives: true }, { timeout: 30000 });
    return { deleted: true };
  }
  await drive.files.update({
    fileId,
    requestBody: { trashed: true },
    supportsAllDrives: true
  }, { timeout: 30000 });
  return { trashed: true };
}

/** Generate & cache a lightweight JPEG thumbnail from a local uploaded image file. */
export async function generateLocalThumb(userId, gdriveFileId, absPath, mime) {
  if (!sharpLib || !String(mime || '').startsWith('image/')) return false;
  try {
    const outPath = thumbPathFor(userId, gdriveFileId);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    await sharpLib(absPath)
      .rotate()
      .resize({ width: 320, height: 320, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 72 })
      .toFile(outPath);
    return true;
  } catch (e) {
    return false;
  }
}

export function thumbPathFor(userId, gdriveFileId) {
  const uid = Number(userId);
  if (!Number.isInteger(uid) || uid <= 0) {
    throw new Error('Strict isolation violation: valid owner_id required for thumbnail path');
  }
  const safeId = String(gdriveFileId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeId) throw new Error('Invalid file id for thumbnail path');
  const ownerDir = path.resolve(THUMB_DIR, String(uid));
  const target = path.resolve(ownerDir, `${safeId}.jpg`);
  if (!target.startsWith(ownerDir + path.sep)) {
    throw new Error('Thumbnail path escapes owner directory');
  }
  return target;
}

/** Fetch a thumbnail buffer (cached disk -> Google Drive thumbnailLink). */
export async function fetchThumbnailBuffer(account, userId, gdriveFileId) {
  const cached = thumbPathFor(userId, gdriveFileId);
  if (fs.existsSync(cached)) {
    return { buf: fs.readFileSync(cached), mime: 'image/jpeg' };
  }
  try {
    const drive = driveFor(account);
    const meta = await drive.files.get({
      fileId: gdriveFileId,
      fields: 'thumbnailLink,mimeType',
      supportsAllDrives: true
    }, { timeout: 15000 });
    const link = meta.data && meta.data.thumbnailLink;
    if (link) {
      const resp = await fetch(link);
      if (resp.ok) {
        const arr = await resp.arrayBuffer();
        const buf = Buffer.from(arr);
        fs.mkdirSync(path.dirname(cached), { recursive: true });
        fs.writeFileSync(cached, buf);
        return { buf, mime: resp.headers.get('content-type') || 'image/jpeg' };
      }
    }
  } catch (e) { /* fall through */ }
  return null;
}

/** Download full file stream from Google Drive. */
export async function downloadRemoteStream(account, fileId) {
  const drive = driveFor(account);
  const res = await drive.files.get({
    fileId,
    alt: 'media',
    supportsAllDrives: true
  }, { responseType: 'stream', timeout: TIMEOUT_MS });
  return res.data;
}

/** Get live Drive file metadata. */
export async function getRemoteMeta(account, fileId) {
  const drive = driveFor(account);
  const res = await drive.files.get({
    fileId,
    fields: 'id,name,mimeType,size,md5Checksum,modifiedTime,parents,trashed',
    supportsAllDrives: true
  }, { timeout: 30000 });
  return res.data || {};
}

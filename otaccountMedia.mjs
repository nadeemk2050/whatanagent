// ============================================================================
// OTACCOUNTS — invoice slip images
// ============================================================================
// Purchase and sales vouchers can carry up to 15 photos of the physical slip.
// The browser compresses each photo to <=100 KB and also sends a thumbnail.
//
// Storage:
//   originals  -> Google Drive  <Account>OTACCOUNTS / <purchase|sales> invoice images
//                                 <Account>OTACCOUNTS / sales on demand orders
//   thumbnails -> VPS           data/otaccount/<site>/invoice-images/<kind>/<ref>/thumbs
//
// Google Drive is used when the shared CANDL OAuth credentials are configured on
// the server (CANDL_GDRIVE_* / GDRIVE_* in .env). Without them the original is
// still kept on the VPS beside its thumbnail and flagged as not uploaded, so the
// feature never loses the photo.
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

export const MAX_INVOICE_IMAGES = 15;
const MAX_ONE_IMAGE_BYTES = 2 * 1024 * 1024;   // already compressed; this is the ceiling
const KINDS = new Set(['purchase', 'sales', 'sales-on-demand']);

const folderCache = new Map();                 // "<site>|<kind>" -> drive folder id

function safe(value, fallback = 'file') {
  return String(value || '')
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80) || fallback;
}

function decodeDataUrl(value) {
  const raw = String(value || '');
  const match = /^data:([^;,]+)?;base64,(.*)$/i.exec(raw);
  if (!match) return null;
  const buffer = Buffer.from(match[2], 'base64');
  if (!buffer.length || buffer.length > MAX_ONE_IMAGE_BYTES) return null;
  return { mime: match[1] || 'image/jpeg', buffer };
}

export function invoiceImageRoot(dataDir, site) {
  return path.join(dataDir, site, 'invoice-images');
}

export function resolveInvoiceImagePath(dataDir, site, relPath) {
  const root = invoiceImageRoot(dataDir, site);
  const target = path.resolve(root, String(relPath || '').replace(/^\/+/, ''));
  const guard = path.resolve(root) + path.sep;
  if (!target.startsWith(guard)) return null;
  return target;
}

/** Try to file the original on Drive. Never throws - returns a status instead. */
async function driveUpload({ accountName, kind, ref, absPath, fileName }) {
  try {
    const drive = require('./candlGdrive.cjs');
    if (typeof drive.isMockMode === 'function' && drive.isMockMode()) {
      return { status: 'not-configured' };
    }
    const rootName = safe(accountName, 'otaccounts').replace(/[^a-z0-9]/gi, '').toLowerCase() || 'otaccounts';
    const key = rootName + '|' + kind;
    let folderId = folderCache.get(key);
    if (!folderId) {
      // Find/create <account>otaccounts at the Drive root, then the kind subfolder.
      const roots = await drive.findFoldersByName(`${rootName}otaccounts`);
      let root = (roots && roots[0] && roots[0].id) || '';
      if (!root) root = await drive.createFolder(`${rootName}otaccounts`, 'root');
      if (!root || String(root).startsWith('folder_')) return { status: 'not-configured' };
      // Sales-on-demand orders are wish-list records, so their photos live in
      // their own clearly named folder rather than among the invoice images.
      const folderName = kind === 'sales-on-demand' ? 'sales on demand orders' : `${kind} invoice images`;
      folderId = await drive.getOrCreateSubfolder(root, folderName);
      if (!folderId || String(folderId).startsWith('folder_')) return { status: 'not-configured' };
      folderCache.set(key, folderId);
    }
    const uploaded = await drive.uploadFile(absPath, fileName, 'image/jpeg', folderId);
    if (!uploaded || !uploaded.id || String(uploaded.id).startsWith('file_')) {
      return { status: 'not-configured' };
    }
    return {
      status: 'uploaded',
      driveFileId: uploaded.id || '',
      driveLink: uploaded.webViewLink || '',
    };
  } catch (error) {
    return { status: 'failed', error: String(error && error.message || error).slice(0, 200) };
  }
}

/**
 * Save one slip image: original + thumbnail on the VPS, original also on Drive.
 * `ref` is the slip reference number and becomes the file's base name.
 */
export async function saveInvoiceImage({ dataDir, site, accountName, kind, ref, index, name, image, thumb }) {
  if (!KINDS.has(kind)) throw new Error('Unknown voucher kind');
  const original = decodeDataUrl(image);
  if (!original) throw new Error('Image is empty or too large');
  const thumbDecoded = decodeDataUrl(thumb) || { buffer: original.buffer, mime: 'image/jpeg' };

  const slip = safe(ref, 'slip');
  const baseName = `${slip}-${String(index + 1).padStart(2, '0')}`;
  const folder = path.join(invoiceImageRoot(dataDir, site), kind, safe(ref, 'slip'));
  const thumbFolder = path.join(folder, 'thumbs');
  fs.mkdirSync(thumbFolder, { recursive: true });

  const absOriginal = path.join(folder, `${baseName}.jpg`);
  const absThumb = path.join(thumbFolder, `${baseName}.jpg`);
  // Re-encode extensions to .jpg because the client always sends JPEG data URLs.
  fs.writeFileSync(absOriginal, original.buffer);
  fs.writeFileSync(absThumb, thumbDecoded.buffer);

  const relativeOriginal = path.relative(invoiceImageRoot(dataDir, site), absOriginal).split(path.sep).join('/');
  const relativeThumb = path.relative(invoiceImageRoot(dataDir, site), absThumb).split(path.sep).join('/');

  const drive = await driveUpload({
    accountName,
    kind,
    ref,
    absPath: absOriginal,
    fileName: `${baseName}.jpg`,
  });

  return {
    id: `${Date.now().toString(36)}-${index}-${Math.random().toString(36).slice(2, 6)}`,
    name: `${slip}-${String(index + 1).padStart(2, '0')}.jpg`,
    label: safe(name, 'slip'),
    size: original.buffer.length,
    mime: 'image/jpeg',
    filePath: relativeOriginal,
    thumbPath: relativeThumb,
    driveFileId: drive.driveFileId || '',
    driveLink: drive.driveLink || '',
    driveStatus: drive.status,
    createdAt: new Date().toISOString(),
  };
}

// ============================================================================
// 🔐 myProCloud — password hashing, tokens, expiring signed links, encryption
// ============================================================================
// Passwords are stored as scrypt hashes ("scrypt:<salt-hex>:<hash-hex>").
// Session tokens, admin tokens, and desktop sync tokens are stored only as
// SHA-256 hashes.
// Signed thumbnail/file links use HMAC-SHA256 bound to
// (userId, fileId, purpose, exp) with a strict 5–15 minute expiry window.
// Per-user encryption keys are derived via HKDF-SHA256 from the server-only
// master secret — NEVER stored in SQLite and NEVER sent to browsers.
// ============================================================================
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

const DATA_DIR = process.env.CANDL_DATA_DIR || path.resolve(process.cwd(), 'data');
const KEY_FILE = process.env.MYPROCLOUD_KEY_FILE || path.join(DATA_DIR, '.myprocloud.key');

export const MIN_LINK_TTL_SEC = 5 * 60;   // 5 minutes
export const MAX_LINK_TTL_SEC = 15 * 60;  // 15 minutes
export const DEFAULT_LINK_TTL_SEC = 10 * 60; // 10 minutes

let cachedKey = null;

function loadKey() {
  if (cachedKey) return cachedKey;
  const envKey = String(process.env.MYPROCLOUD_SECRET_KEY || process.env.GDRIVE_SERVICE_KEY || '').trim();
  if (envKey) {
    cachedKey = crypto.scryptSync(envKey, 'whatanagent-myprocloud', 32);
    return cachedKey;
  }
  try {
    const hex = fs.readFileSync(KEY_FILE, 'utf8').trim();
    if (/^[0-9a-f]{64}$/i.test(hex)) {
      cachedKey = Buffer.from(hex, 'hex');
      return cachedKey;
    }
  } catch (e) { /* not created yet */ }

  fs.mkdirSync(path.dirname(KEY_FILE), { recursive: true });
  const fresh = crypto.randomBytes(32);
  fs.writeFileSync(KEY_FILE, fresh.toString('hex'), { mode: 0o600 });
  try { fs.chmodSync(KEY_FILE, 0o600); } catch (e) { /* windows */ }
  console.log('[MYPROCLOUD] 🔑 created secret key at ' + KEY_FILE);
  cachedKey = fresh;
  return cachedKey;
}

/** Hash a user password using scrypt with a random 16-byte salt. */
export function hashPassword(password) {
  const pw = String(password || '');
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(pw, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

/** Constant-time password verification against a stored scrypt hash. */
export function verifyPassword(password, stored) {
  const parts = String(stored || '').split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hashHex] = parts;
  try {
    const expected = Buffer.from(hashHex, 'hex');
    const actual = crypto.scryptSync(String(password || ''), salt, 64);
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  } catch (e) {
    return false;
  }
}

export const sha256 = (v) => crypto.createHash('sha256').update(String(v || '')).digest('hex');

export function safeEq(a, b) {
  const A = Buffer.from(String(a || ''));
  const B = Buffer.from(String(b || ''));
  return A.length === B.length && crypto.timingSafeEqual(A, B);
}

/** Opaque bearer/cookie staff session token. */
export function newSessionToken() {
  return 'mpcs_' + crypto.randomBytes(24).toString('hex');
}

/** Opaque Boss Admin session token (separate prefix/role from staff). */
export function newAdminSessionToken() {
  return 'mpca_' + crypto.randomBytes(24).toString('hex');
}

/** Per-device revocable desktop sync token (shown once on creation). */
export function newSyncToken() {
  return 'mpct_' + crypto.randomBytes(24).toString('hex');
}

/** Last 4 chars hint safe for display. */
export const tokenHint = (t) => (t ? '…' + String(t).slice(-4) : '');

/** Clamp signed link TTL strictly within 5–15 minutes. */
export function clampLinkTtlSec(ttlSec = DEFAULT_LINK_TTL_SEC) {
  const n = Math.round(Number(ttlSec) || DEFAULT_LINK_TTL_SEC);
  return Math.max(MIN_LINK_TTL_SEC, Math.min(n, MAX_LINK_TTL_SEC));
}

/**
 * Create an expiring HMAC-SHA256 signed media link bound to:
 * (userId, fileId, purpose, exp).
 * Returns { sig, exp } where `exp` is a Unix timestamp in seconds.
 */
export function signMediaLink(userId, fileId, purpose = 'file', ttlSec = DEFAULT_LINK_TTL_SEC, nowSec = null) {
  const uid = Number(userId) || 0;
  const fid = String(fileId || '').trim();
  const p = String(purpose || 'file').trim();
  const base = nowSec !== null ? Math.floor(Number(nowSec)) : Math.floor(Date.now() / 1000);
  const exp = base + clampLinkTtlSec(ttlSec);
  const sig = crypto
    .createHmac('sha256', loadKey())
    .update(`mpc:v2:${p}:${uid}:${fid}:${exp}`)
    .digest('base64url')
    .slice(0, 27);
  return { sig, exp };
}

/**
 * Verify an expiring signed media link. Rejects missing/expired/mismatched
 * purpose, userId, or fileId. Returns boolean.
 */
export function verifyMediaLink(userId, fileId, sig, purpose = 'file', exp = 0, nowSec = null) {
  const uid = Number(userId) || 0;
  const fid = String(fileId || '').trim();
  const p = String(purpose || 'file').trim();
  const expNum = Math.floor(Number(exp) || 0);
  const current = nowSec !== null ? Math.floor(Number(nowSec)) : Math.floor(Date.now() / 1000);
  if (!uid || !fid || !sig || !expNum) return false;
  if (expNum < current) return false; // expired
  if (expNum > current + MAX_LINK_TTL_SEC + 60) return false; // reject abnormally long TTLs
  const expected = crypto
    .createHmac('sha256', loadKey())
    .update(`mpc:v2:${p}:${uid}:${fid}:${expNum}`)
    .digest('base64url')
    .slice(0, 27);
  return safeEq(sig, expected);
}

/**
 * Derive a unique 256-bit AES key per user via HKDF-SHA256 from the server-only
 * master secret. Keys are NEVER stored in the DB beside user data and NEVER
 * exposed to browsers or clients.
 */
export function deriveUserKey(ownerId) {
  const uid = Number(ownerId) || 0;
  if (!uid) throw new Error('ownerId required for key derivation');
  return Buffer.from(
    crypto.hkdfSync(
      'sha256',
      loadKey(),
      Buffer.from('myprocloud-per-user-salt-v1', 'utf8'),
      Buffer.from(`owner:${uid}`, 'utf8'),
      32
    )
  );
}

/** Encrypt sensitive per-user text with AES-256-GCM under that user's derived key. */
export function encryptForUser(ownerId, plaintext) {
  const key = deriveUserKey(ownerId);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(String(plaintext ?? ''), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('base64url')}:${tag.toString('base64url')}:${ct.toString('base64url')}`;
}

/** Decrypt sensitive per-user text encrypted by encryptForUser (passes through legacy plaintext). */
export function decryptForUser(ownerId, stored) {
  const raw = String(stored ?? '');
  if (!raw.startsWith('enc:v1:')) return raw;
  const parts = raw.split(':');
  if (parts.length !== 5) return '';
  const key = deriveUserKey(ownerId);
  const iv = Buffer.from(parts[2], 'base64url');
  const tag = Buffer.from(parts[3], 'base64url');
  const ct = Buffer.from(parts[4], 'base64url');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
}

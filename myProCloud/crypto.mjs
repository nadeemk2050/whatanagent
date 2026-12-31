// ============================================================================
// 🔐 myProCloud — password hashing, session tokens, sync tokens, signed links
// ============================================================================
// Passwords are stored as scrypt hashes ("scrypt:<salt-hex>:<hash-hex>").
// Session tokens and desktop sync tokens are stored only as SHA-256 hashes.
// Signed thumbnail/file links use HMAC-SHA256 with a server-only key so <img>
// tags and <a href> downloads work in browsers/PWA without leaking tokens.
// ============================================================================
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

const DATA_DIR = process.env.CANDL_DATA_DIR || path.resolve(process.cwd(), 'data');
const KEY_FILE = process.env.MYPROCLOUD_KEY_FILE || path.join(DATA_DIR, '.myprocloud.key');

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

/** Opaque bearer/cookie session token. */
export function newSessionToken() {
  return 'mpcs_' + crypto.randomBytes(24).toString('hex');
}

/** Long-lived desktop sync token (shown once on creation/rotation). */
export function newSyncToken() {
  return 'mpct_' + crypto.randomBytes(24).toString('hex');
}

/** Last 4 chars hint safe for display. */
export const tokenHint = (t) => (t ? '…' + String(t).slice(-4) : '');

/** HMAC signature for media/thumb URLs scoped to (userId, fileId). */
export function signMediaLink(userId, fileId, kind = 'file') {
  return crypto
    .createHmac('sha256', loadKey())
    .update(`mpc:${kind}:${userId}:${fileId}`)
    .digest('base64url')
    .slice(0, 22);
}

export function verifyMediaLink(userId, fileId, sig, kind = 'file') {
  if (!sig) return false;
  const expected = signMediaLink(userId, fileId, kind);
  return safeEq(sig, expected);
}

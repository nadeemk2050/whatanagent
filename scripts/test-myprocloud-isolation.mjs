// ============================================================================
// Automated Isolation & Security Test Suite for myProCloud
// Run: node scripts/test-myprocloud-isolation.mjs
// ============================================================================
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import express from 'express';
import multer from 'multer';

// Use a completely isolated temp directory so production data is never touched
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mpc-isolation-test-'));
process.env.CANDL_DATA_DIR = tmpRoot;
process.env.MYPROCLOUD_DB_PATH = path.join(tmpRoot, 'myprocloud.db');
process.env.MYPROCLOUD_THUMB_DIR = path.join(tmpRoot, 'thumbs');
process.env.MYPROCLOUD_TMP_DIR = path.join(tmpRoot, 'tmp');
process.env.MYPROCLOUD_SECRET_KEY = 'test-master-secret-key-for-isolation-suite-only';
process.env.MYPROCLOUD_ADMIN_PASSWORD = 'boss-secret-password-2026';
process.env.MYPROCLOUD_LOGIN_RPM = '100';

const dbMod = await import('../myProCloud/db.mjs');
const cryptoMod = await import('../myProCloud/crypto.mjs');
const driveOps = await import('../myProCloud/driveOps.mjs');
const { registerMyProCloudRoutes } = await import('../myProCloud/routes.mjs');

const results = [];
async function test(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  PASS  ${name}`);
  } catch (err) {
    results.push({ name, ok: false, err });
    console.error(`  FAIL  ${name}\n        ${err.message}`);
  }
}

// ── Static Query-Scope Audit (Rule 2) ───────────────────────────────────────
await test('STATIC: every user-data query in db.mjs is scoped by owner_id', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'myProCloud/db.mjs'), 'utf8');
  const prepareRe = /db\.prepare\(\s*([`'"])([\s\S]*?)\1\s*\)/g;
  const scopedTables = ['mpc_items', 'mpc_sessions', 'mpc_sync_tokens', 'mpc_sync_log'];
  const allowedExceptions = [
    /FROM mpc_sessions WHERE token_hash = \?/,          // single opaque session token lookup
    /DELETE FROM mpc_sessions WHERE token_hash = \?/,   // logout single session token
    /FROM mpc_sync_tokens WHERE token_hash = \?/,       // single opaque sync token lookup
    /INSERT INTO/i,
    /INSERT OR IGNORE INTO/i
  ];
  const violations = [];
  let m;
  while ((m = prepareRe.exec(src)) !== null) {
    const sql = m[2].replace(/\s+/g, ' ').trim();
    const touches = scopedTables.some((t) => sql.includes(t));
    if (!touches) continue;
    if (allowedExceptions.some((re) => re.test(sql))) continue;
    if (!/\bowner_id\b/i.test(sql)) {
      violations.push(sql);
    }
  }
  assert.strictEqual(violations.length, 0, `Unscoped queries found:\n${violations.join('\n')}`);
});

// ── Spin up Express app on random localhost port ────────────────────────────
const app = express();
registerMyProCloudRoutes(app, multer);
const server = http.createServer(app);
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const baseUrl = `http://127.0.0.1:${port}`;

async function req(urlPath, opts = {}) {
  const res = await fetch(baseUrl + urlPath, opts);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, headers: res.headers, text, json };
}

// Seed User A and User B directly
const tokA_sync = cryptoMod.newSyncToken();
const userA = dbMod.insertUser({
  username: 'alice',
  display_name: 'Alice',
  password_hash: cryptoMod.hashPassword('alice-pass-123'),
  drive_id: 1,
  gdrive_folder_id: 'root_folder_alice',
  keep_local_count: 1,
  sync_token_hash: cryptoMod.sha256(tokA_sync),
  sync_token_hint: cryptoMod.tokenHint(tokA_sync)
});

const tokB_sync = cryptoMod.newSyncToken();
const userB = dbMod.insertUser({
  username: 'bob',
  display_name: 'Bob',
  password_hash: cryptoMod.hashPassword('bob-pass-123'),
  drive_id: 1,
  gdrive_folder_id: 'root_folder_bob',
  keep_local_count: 2,
  sync_token_hash: cryptoMod.sha256(tokB_sync),
  sync_token_hint: cryptoMod.tokenHint(tokB_sync)
});

// Seed files directly for A and B
const fileA1 = dbMod.upsertItem({
  owner_id: userA.id,
  gdrive_file_id: 'file_alice_secret_1',
  parent_gdrive_id: 'root_folder_alice',
  name: 'Alice_Payroll_Secret.pdf',
  rel_path: 'Alice_Payroll_Secret.pdf',
  is_folder: 0,
  mime: 'application/pdf',
  size: 2048,
  modified_time: '2026-12-30T12:00:00Z'
});
const fileA2 = dbMod.upsertItem({
  owner_id: userA.id,
  gdrive_file_id: 'file_alice_old_2',
  parent_gdrive_id: 'root_folder_alice',
  name: 'Alice_Old_Invoice.pdf',
  rel_path: 'Alice_Old_Invoice.pdf',
  is_folder: 0,
  mime: 'application/pdf',
  size: 1024,
  modified_time: '2026-01-01T12:00:00Z'
});
const fileB1 = dbMod.upsertItem({
  owner_id: userB.id,
  gdrive_file_id: 'file_bob_1',
  parent_gdrive_id: 'root_folder_bob',
  name: 'Bob_Notes.txt',
  rel_path: 'Bob_Notes.txt',
  is_folder: 0,
  mime: 'text/plain',
  size: 512,
  modified_time: '2026-12-29T12:00:00Z'
});
const fileB2 = dbMod.upsertItem({
  owner_id: userB.id,
  gdrive_file_id: 'file_bob_2',
  parent_gdrive_id: 'root_folder_bob',
  name: 'Bob_Photo.jpg',
  rel_path: 'Bob_Photo.jpg',
  is_folder: 0,
  mime: 'image/jpeg',
  size: 4096,
  modified_time: '2026-12-28T12:00:00Z'
});
dbMod.recomputeUserStats(userA.id);
dbMod.recomputeUserStats(userB.id);

// Login Alice, Bob, and Boss Admin
const loginA = await req('/myprocloud/api/auth/login', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: 'alice', password: 'alice-pass-123' })
});
const sessA = loginA.json.token;

const loginB = await req('/myprocloud/api/auth/login', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: 'bob', password: 'bob-pass-123' })
});
const sessB = loginB.json.token;

const loginBoss = await req('/myprocloud/api/admin/login', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: 'boss-secret-password-2026' })
});
const bossToken = loginBoss.json.token;

// ── Acceptance Test 1 ───────────────────────────────────────────────────────
await test('TEST 1: A uploads; B list/search/autocomplete/recent/trash = invisible everywhere', async () => {
  // Also mark one trashed file for A
  dbMod.upsertItem({
    owner_id: userA.id,
    gdrive_file_id: 'file_alice_trashed',
    parent_gdrive_id: 'root_folder_alice',
    name: 'Alice_Trashed_Secret.pdf',
    rel_path: 'Alice_Trashed_Secret.pdf',
    is_folder: 0,
    mime: 'application/pdf',
    size: 100,
    trashed: 1
  });

  const headersB = { Authorization: `Bearer ${sessB}` };
  const listB = await req('/myprocloud/api/files/list', { headers: headersB });
  const searchB = await req('/myprocloud/api/files/list?q=Alice', { headers: headersB });
  const autoB = await req('/myprocloud/api/files/autocomplete?q=Alice', { headers: headersB });
  const recentB = await req('/myprocloud/api/files/recent', { headers: headersB });
  const trashB = await req('/myprocloud/api/files/trash', { headers: headersB });

  assert.strictEqual(listB.status, 200);
  assert(!JSON.stringify(listB.json).includes('Alice'), 'A leaked into B list');
  assert.strictEqual(searchB.json.items.length, 0, 'A leaked into B search');
  assert.strictEqual(autoB.json.suggestions.length, 0, 'A leaked into B autocomplete');
  assert(!JSON.stringify(recentB.json).includes('Alice'), 'A leaked into B recent');
  assert(!JSON.stringify(trashB.json).includes('Alice'), 'A leaked into B trash');
});

// ── Acceptance Test 2 ───────────────────────────────────────────────────────
await test('TEST 2: B opens A download/thumb/preview signed link directly = 404, no bytes', async () => {
  const fLink = cryptoMod.signMediaLink(userA.id, fileA1.gdrive_file_id, 'file');
  const tLink = cryptoMod.signMediaLink(userA.id, fileA1.gdrive_file_id, 'thumb');

  // With B's active session cookie/bearer
  const d1 = await req(`/myprocloud/api/files/${fileA1.gdrive_file_id}/download?u=${userA.id}&exp=${fLink.exp}&sig=${fLink.sig}`, {
    headers: { Authorization: `Bearer ${sessB}` }
  });
  const th1 = await req(`/myprocloud/api/files/${fileA1.gdrive_file_id}/thumb?u=${userA.id}&exp=${tLink.exp}&sig=${tLink.sig}`, {
    headers: { Authorization: `Bearer ${sessB}` }
  });
  assert.strictEqual(d1.status, 404);
  assert.strictEqual(th1.status, 404);

  // Expired signed link
  const expired = cryptoMod.signMediaLink(userA.id, fileA1.gdrive_file_id, 'file', 300, Math.floor(Date.now() / 1000) - 600);
  const d2 = await req(`/myprocloud/api/files/${fileA1.gdrive_file_id}/download?u=${userA.id}&exp=${expired.exp}&sig=${expired.sig}`);
  assert.strictEqual(d2.status, 404);

  // Wrong purpose (thumb sig used on download)
  const d3 = await req(`/myprocloud/api/files/${fileA1.gdrive_file_id}/download?u=${userA.id}&exp=${tLink.exp}&sig=${tLink.sig}`);
  assert.strictEqual(d3.status, 404);
});

// ── Acceptance Test 3 ───────────────────────────────────────────────────────
await test('TEST 3: B changes file ID or body user_id/owner_id = only B data or 404', async () => {
  const headersB = { Authorization: `Bearer ${sessB}`, 'Content-Type': 'application/json' };
  const dl = await req(`/myprocloud/api/files/${fileA1.gdrive_file_id}/download`, { headers: headersB });
  assert.strictEqual(dl.status, 404);

  const patch = await req(`/myprocloud/api/files/${fileA1.gdrive_file_id}`, {
    method: 'PATCH',
    headers: headersB,
    body: JSON.stringify({ name: 'hacked.pdf', user_id: userA.id, owner_id: userA.id })
  });
  assert.strictEqual(patch.status, 404);

  const pin = await req(`/myprocloud/api/files/${fileA1.gdrive_file_id}/pin`, {
    method: 'POST',
    headers: headersB,
    body: JSON.stringify({ pinned: true, user_id: userA.id })
  });
  assert.strictEqual(pin.status, 404);

  // Passing user_id=A in query string must NEVER return A's files
  const listSpoof = await req(`/myprocloud/api/files/list?user_id=${userA.id}&owner_id=${userA.id}`, { headers: headersB });
  assert.strictEqual(listSpoof.status, 200);
  assert(!JSON.stringify(listSpoof.json).includes('Alice'));
});

// ── Acceptance Test 4 ───────────────────────────────────────────────────────
await test('TEST 4: Staff link in incognito (no login) = login shell only, zero file names', async () => {
  const page = await req('/myprocloud');
  assert.strictEqual(page.status, 200);
  assert(!page.text.includes('Alice_Payroll_Secret'));
  assert(!page.text.includes('Bob_Notes'));

  const listNoAuth = await req('/myprocloud/api/files/list');
  assert.strictEqual(listNoAuth.status, 401);
  const recentNoAuth = await req('/myprocloud/api/files/recent');
  assert.strictEqual(recentNoAuth.status, 401);
  const meNoAuth = await req('/myprocloud/api/auth/me');
  assert.strictEqual(meNoAuth.status, 401);
});

// ── Acceptance Test 5 ───────────────────────────────────────────────────────
await test('TEST 5: A sync token used for B file = rejected (404) + audit entry; revoked token = 401', async () => {
  const res = await req(`/myprocloud/api/files/${fileB1.gdrive_file_id}/download`, {
    headers: { 'X-Sync-Token': tokA_sync }
  });
  assert.strictEqual(res.status, 404);
  const audit = dbMod.listAuditLog({ ownerId: userA.id, limit: 20 });
  assert(audit.some((l) => l.action === 'security.cross_user_sync_denied'), 'Missing audit entry for cross-user sync attempt');

  // Revoke Alice's token via Boss Admin and verify 401
  const devList = await req(`/myprocloud/api/admin/users/${userA.id}/devices`, {
    headers: { 'X-MyProCloud-Admin': bossToken }
  });
  assert.strictEqual(devList.status, 200);
  assert(devList.json.devices.length >= 1);
  const rev = await req(`/myprocloud/api/admin/users/${userA.id}/devices/${devList.json.devices[0].id}/revoke`, {
    method: 'POST',
    headers: { 'X-MyProCloud-Admin': bossToken }
  });
  assert.strictEqual(rev.status, 200);
  const afterRevoke = await req('/myprocloud/api/auth/me', {
    headers: { 'X-Sync-Token': tokA_sync }
  });
  assert.strictEqual(afterRevoke.status, 401);
});

// ── Acceptance Test 6 ───────────────────────────────────────────────────────
await test('TEST 6: Boss views A file = allowed + audit log entry; Staff token rejected on admin (403)', async () => {
  // Staff token blocked on admin endpoints with 403
  const staffAdmin = await req('/myprocloud/api/admin/users', {
    headers: { Authorization: `Bearer ${sessB}` }
  });
  assert.strictEqual(staffAdmin.status, 403);

  // No auth blocked with 401 (fail closed!)
  const noAuthAdmin = await req('/myprocloud/api/admin/users');
  assert.strictEqual(noAuthAdmin.status, 401);

  // Boss Admin views Alice's files -> allowed + audit entry written
  const viewRes = await req(`/myprocloud/api/admin/users/${userA.id}/files?reason=Support+check`, {
    headers: { 'X-MyProCloud-Admin': bossToken }
  });
  assert.strictEqual(viewRes.status, 200);
  assert(JSON.stringify(viewRes.json).includes('Alice_Payroll_Secret'));
  const audit = dbMod.listAuditLog({ ownerId: userA.id, limit: 20 });
  assert(audit.some((l) => l.action === 'admin.view_files' && l.reason === 'Support check'));
});

// ── Acceptance Test 7 ───────────────────────────────────────────────────────
await test('TEST 7: Logout invalidates session, APIs send no-store, SW wipes offline/share caches', async () => {
  const meBefore = await req('/myprocloud/api/auth/me', { headers: { Authorization: `Bearer ${sessA}` } });
  assert.strictEqual(meBefore.status, 200);
  assert(String(meBefore.headers.get('cache-control') || '').includes('no-store'));

  const logout = await req('/myprocloud/api/auth/logout', {
    method: 'POST',
    headers: { Authorization: `Bearer ${sessA}` }
  });
  assert.strictEqual(logout.status, 200);

  const meAfter = await req('/myprocloud/api/auth/me', { headers: { Authorization: `Bearer ${sessA}` } });
  assert.strictEqual(meAfter.status, 401);

  const swSrc = fs.readFileSync(path.join(process.cwd(), 'public/myprocloud/sw.js'), 'utf8');
  assert(swSrc.includes('CLEAR_USER_CACHES'), 'sw.js missing CLEAR_USER_CACHES handler');
  const appSrc = fs.readFileSync(path.join(process.cwd(), 'public/myprocloud/app.js'), 'utf8');
  assert(appSrc.includes('clearAllPrivateStateAndCaches'), 'app.js missing logout cache wipe');
});

// ── Acceptance Test 8 ───────────────────────────────────────────────────────
await test('TEST 8: Keep-Last-N retention for A never deletes, modifies, or counts B files', () => {
  const retA = dbMod.enforceKeepLocalLimit(userA.id, 1);
  // A has 2 unpinned active files (fileA1 newest kept, fileA2 dehydrated)
  assert.strictEqual(retA.total_files, 2);
  assert.strictEqual(retA.kept, 1);
  assert.strictEqual(retA.dehydrated, 1);

  const b1 = dbMod.getItem(userB.id, fileB1.gdrive_file_id);
  const b2 = dbMod.getItem(userB.id, fileB2.gdrive_file_id);
  assert.strictEqual(b1.cloud_only, 0, 'B file 1 should be untouched');
  assert.strictEqual(b2.cloud_only, 0, 'B file 2 should be untouched');

  const bStats = dbMod.getUserStorageBreakdown(userB.id);
  assert.strictEqual(bStats.total_files, 2);
});

// ── Extra Tests: Per-user encryption & thumbnail path containment ───────────
await test('EXTRA: per-user HKDF encryption protects sync_folders_json & thumbPathFor isolates owners', () => {
  const secretFolders = [{ label: 'Private Payroll', local_path: 'D:\\Payroll' }];
  dbMod.updateUser(userA.id, { sync_folders_json: JSON.stringify(secretFolders) });
  const rawRow = dbMod.getUser(userA.id);
  assert(String(rawRow.sync_folders_json).startsWith('enc:v1:'), 'sync_folders_json not encrypted at rest');
  const dec = dbMod.getDecryptedSyncFolders(rawRow);
  assert.strictEqual(dec[0].label, 'Private Payroll');
  // User B key cannot decrypt User A ciphertext
  let crossDecryptFailed = false;
  try { cryptoMod.decryptForUser(userB.id, rawRow.sync_folders_json); } catch { crossDecryptFailed = true; }
  assert(crossDecryptFailed, 'User B decrypted User A ciphertext!');

  const pA = driveOps.thumbPathFor(userA.id, 'abc_123');
  const pB = driveOps.thumbPathFor(userB.id, 'abc_123');
  assert.notStrictEqual(pA, pB);
  assert(pA.includes(`${path.sep}${userA.id}${path.sep}`));
  assert(pB.includes(`${path.sep}${userB.id}${path.sep}`));
});

server.close();
try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch {}

const failed = results.filter((r) => !r.ok);
console.log(`\nTotal: ${results.length} | Passed: ${results.length - failed.length} | Failed: ${failed.length}`);
if (failed.length) process.exit(1);

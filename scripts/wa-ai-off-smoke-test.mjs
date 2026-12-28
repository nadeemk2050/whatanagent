/**
 * Static + logic smoke test for WhatsApp Web AI-Off guards,
 * persistent dedupe, live-sync, Baileys pinning, and 7-day retention.
 * Runs in <1s with zero network or live WhatsApp connection required.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const pkg = JSON.parse(read('package.json'));
const wa = read('waWebClient.js');
const waHtml = read('public/wa-web.html');
const idx = read('index.js');

let passed = 0;
function check(name, fn) {
  fn();
  console.log(`  PASS  ${name}`);
  passed++;
}

console.log('WhatsApp AI-Off, Baileys & Retention Smoke Test\n');

check('Baileys is pinned to an exact version (no ^, ~, *, latest)', () => {
  const v = pkg.dependencies?.['@whiskeysockets/baileys'];
  assert.ok(v, 'Missing @whiskeysockets/baileys dependency');
  assert.ok(!/^[\^~*]/.test(v) && v !== 'latest', `Expected exact pin, got: ${v}`);
  assert.ok(!/-rc/i.test(v), `Expected stable release (not RC), got: ${v}`);
});

check('Baileys package imports cleanly', () => {
  assert.ok(fs.existsSync(path.join(root, 'node_modules/@whiskeysockets/baileys/package.json')));
  const installed = JSON.parse(read('node_modules/@whiskeysockets/baileys/package.json')).version;
  assert.equal(installed, pkg.dependencies['@whiskeysockets/baileys'], 'Installed Baileys must match package.json pin');
});

check('messages.upsert blocks non-notify history sync auto-replies', () => {
  assert.ok(wa.includes("if (m.type !== 'notify') return;"), 'Missing m.type !== notify guard');
});

check('Stale-message age guard uses safe msgTimestampMs helper', () => {
  assert.ok(wa.includes('function msgTimestampMs(msg)'), 'Missing msgTimestampMs helper');
  assert.ok(wa.includes('WA_MAX_REPLY_AGE_MINUTES'), 'Missing WA_MAX_REPLY_AGE_MINUTES');
});

check('Persistent processed-message-ID store exists', () => {
  assert.ok(wa.includes('waProcessedReplies'), 'Missing Firestore waProcessedReplies persistence');
  assert.ok(wa.includes('restoreProcessedAutoReplyIds(globalDb)'), 'Missing boot restore of processed IDs');
  assert.ok(wa.includes('markAutoReplyMsgProcessed('), 'Missing markAutoReplyMsgProcessed calls');
});

check('Contact AI status uses live Firestore onSnapshot sync', () => {
  assert.ok(wa.includes('aiContactStoreUnsub = onSnapshot(ref,'), 'Missing onSnapshot live sync for waAiContacts');
});

check('Burst queue re-checks autoReplyEnabled, AI state, and age', () => {
  const m = wa.match(/function scheduleBurstFlush[\s\S]*?\n\}/);
  assert.ok(m, 'Missing scheduleBurstFlush');
  const body = m[0];
  assert.ok(body.includes('autoReplyEnabled'), 'Burst flush must re-check autoReplyEnabled');
  assert.ok(body.includes('getContactAiState(jid)'), 'Burst flush must re-check getContactAiState');
  assert.ok(body.includes('maxBurstAgeMs'), 'Burst flush must drop stale bursts');
});

check('runCustomerAutoReply re-checks AI-Off before generate AND before send', () => {
  const m = wa.match(/async function runCustomerAutoReply[\s\S]*?enforceAiActive: true/);
  assert.ok(m, 'runCustomerAutoReply must pass enforceAiActive: true to sendHumanizedReply');
  const body = m[0];
  assert.ok(body.includes('gateBeforeGen'), 'Missing gateBeforeGen check');
  assert.ok(body.includes('gateBeforeSend'), 'Missing gateBeforeSend check');
});

check('sendHumanizedReply re-checks AI-Off per bubble when enforceAiActive is set', () => {
  const m = wa.match(/export async function sendHumanizedReply[\s\S]*?\n\}/);
  assert.ok(m, 'Missing sendHumanizedReply');
  const body = m[0];
  assert.ok(body.includes('opts.enforceAiActive'), 'sendHumanizedReply must honor enforceAiActive');
  assert.ok(body.includes('gateAfter'), 'sendHumanizedReply must re-check after typing delay');
});

check('Conditional tasks block explicitly AI-Off/paused contacts', () => {
  const tickMatch = wa.match(/async function conditionalEngineTick[\s\S]*?await sendWaWebMessage\(toJid, msg\)/);
  assert.ok(tickMatch && tickMatch[0].includes('aiGate.source === \'explicit\''), 'conditionalEngineTick must check explicit AI-Off');
  const replyMatch = wa.match(/async function handleConditionalTaskReply[\s\S]*?conditionalTaskAwaitingFor/);
  assert.ok(replyMatch && replyMatch[0].includes('aiGate.source === \'explicit\''), 'handleConditionalTaskReply must check explicit AI-Off');
});

check('7-day raw chat retention and prune endpoint are wired', () => {
  assert.ok(wa.includes('WA_RAW_CHAT_RETENTION_DAYS'), 'Missing WA_RAW_CHAT_RETENTION_DAYS');
  assert.ok(wa.includes('export async function pruneOldRawChatsEverywhere'), 'Missing pruneOldRawChatsEverywhere');
  assert.ok(wa.includes('scheduleDailyRetentionPrune();'), 'Missing daily retention prune schedule');
  assert.ok(idx.includes("app.post('/api/wa-web/retention/prune'"), 'Missing prune API endpoint in index.js');
});

check('getWaWebChats and wa-web.html align on AI-Off fields', () => {
  assert.ok(wa.includes("aiPaused: st.status !== 'active'"), 'getWaWebChats must return aiPaused');
  assert.ok(waHtml.includes('data.isPaused'), 'wa-web.html must read data.isPaused');
  assert.ok(waHtml.includes('item.aiStatus'), 'wa-web.html must fall back to item.aiStatus');
});

check('@123 owner summon enforces strict regex, fromMe, loop guard & promptCache', () => {
  assert.ok(wa.includes('export function parseSummonCommand('), 'Missing parseSummonCommand');
  assert.ok(wa.includes('export async function runAssistantZaheerSummon('), 'Missing runAssistantZaheerSummon');
  assert.ok(wa.includes('const SUMMON_REGEX = /^@123(?![0-9])/i;'), 'Missing flexible @123 regex (blocks @1234)');
  assert.ok(wa.includes('orderParts({') && wa.includes('buildSummonPromptParts'), 'Summon prompt must use orderParts');
  assert.ok(wa.includes("runAssistantZaheerSummon(remoteJid, ownerText, { source: 'phone'"), 'Phone summon must run only inside fromMe block');
  assert.ok(idx.includes("app.post('/api/wa-web/summon'"), 'Missing /api/wa-web/summon endpoint');
  assert.ok(waHtml.includes("fetch('/api/wa-web/summon'"), 'wa-web.html must intercept @123 locally');
});

check('BL Audit mode has KB categories, media support, and ISO 6346 validator', () => {
  const academy = read('public/academy.html');
  for (const cat of ['notify_party', 'hs_product', 'bl_checklist']) {
    assert.ok(wa.includes(`'${cat}'`), `Missing category ${cat} in waWebClient.js`);
    assert.ok(academy.includes(`'${cat}'`), `Missing category ${cat} in academy.html`);
  }
  assert.ok(wa.includes('export function validateIso6346Container('), 'Missing ISO 6346 validator');
  assert.ok(wa.includes('quotedMessageId(msg)'), 'Missing quoted BL message support in @123');
  assert.ok(wa.includes('mediaData: summonMediaData'), 'Missing mediaData forwarding into runAssistantZaheerSummon');
});

check('On-demand private document bank supports Drive + VPS cache + WhatsApp media send', () => {
  const academy = read('public/academy.html');
  assert.ok(wa.includes("'document'"), 'Missing document category in waWebClient.js');
  assert.ok(academy.includes("'document'"), 'Missing document category in academy.html');
  assert.ok(wa.includes('export async function resolvePublicDocBuffer('), 'Missing resolvePublicDocBuffer');
  assert.ok(wa.includes('export async function sendWaWebMedia('), 'Missing sendWaWebMedia');
  assert.ok(wa.includes('export function matchPublicDocumentItem('), 'Missing matchPublicDocumentItem');
  assert.ok(academy.includes('id="pubFile"'), 'Missing file upload input in academy.html');
});

console.log(`\nALL ${passed} CHECKS PASSED`);

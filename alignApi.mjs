// ============================================================================
// 🎯 ALIGNTASKS API — name login, team unlock gate, and stamped task writes
// ============================================================================
// Registered from index.js via registerAlignRoutes(app).
//
// SECURITY MODEL (boss-approved):
//   • Staff sign in with NAME + PASSWORD (no email, no phone).
//   • A second gate — the TEAM password — is required before ANY task write,
//     including for the owner. Management actions (staff, team password) only
//     need the owner's session.
//   • Every task write goes through this server. Firestore rules make the board
//     read-only for clients, so the gate cannot be bypassed by calling Firebase
//     directly.
//   • Stamps (who/when) are written by the SERVER from the verified session, so
//     they cannot be forged by a browser.
//   • Nobody — including the owner — can read another person's private task.
// ============================================================================
import { makeAdminGuard } from './adminGuard.mjs';
import { listAgents } from './agentsStore.mjs';
import {
  ALIGN_BASE, board, alignDb, alignAuth, alignAdminStatus
} from './alignAdmin.mjs';
import { getFetchGroupConfig, setFetchGroupConfig } from './fetchGroupConfig.mjs';
import {
  loginStaff, verifyStaffSession, verifyTeamUnlock, verifyAnyTeamUnlock, issueStaffSession,
  upsertStaff, listStaff, getStaffByHandle, getStaffByUid, deleteStaff,
  setTeamPassword, teamHasPassword, unlockTeam, authAudit, recentAuthEvents,
  normalizeHandle, SESSION_HOURS, UNLOCK_HOURS,
  getOwnProfile, updateOwnProfile, setStaffProfileFields, adminUpdateStaff, revealStaffPassword
} from './alignAuth.mjs';
import { registerAlignWaMultiRoutes } from './alignWaMulti.mjs';
import { listContacts as waListContacts } from './alignWaMulti.mjs';
import { setContact } from './contactStore.mjs';
import { registerAlignCrmRoutes } from './alignCrm.mjs';
import { registerAlignVesselRoutes } from './alignVessel.mjs';
import { registerAlignContainerRoutes } from './alignContainer.mjs';
import { doc as fsDoc, getDoc as fsGetDoc } from 'firebase/firestore';
import {
  QWEN_TEXT_MODEL, DASHSCOPE_COMPAT_BASE, OPENAI_BASE, LUNA_TEXT_MODEL,
  resolveDeepSeek, deepseekFetchExtras, GEMINI_AUDIO_CHAIN
} from './aiProviders.mjs';
import { orderParts, cacheStats, cachedTokensFrom, stableFingerprint, logCacheShape } from './promptCache.mjs';
import { recordAiCall } from './aiTracker.mjs';

const sstr = (v, n = 2000) => String(v == null ? '' : v).slice(0, n);
const bad = (res, msg, code = 400) => res.status(code).json({ ok: false, error: msg });
// The shared action password lets ANY team member edit/delete ANY task (boss rule: "with
// this password we can do anything"). Case-insensitive; override with ALIGN_ACTION_PASSWORD.
const actionPassword = () => String(process.env.ALIGN_ACTION_PASSWORD || process.env.ALIGN_STAFF_EDIT_PASSWORD || 'abcd').trim().toLowerCase();
function actionPasswordOk(b) {
  const given = String((b && (b.adminPassword || b.actionPassword || b.password)) || '').trim().toLowerCase();
  return !!given && given === actionPassword();
}

// ---------------------------------------------------------------- helpers
function sessionOf(req) {
  const raw = req.headers['x-align-session'] || (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  return verifyStaffSession(String(raw || '').trim());
}

function unlockOf(req) {
  return String(req.headers['x-align-unlock'] || '').trim();
}

function requireStaff(req, res, next) {
  const s = sessionOf(req);
  if (!s) return res.status(401).json({ ok: false, error: 'Please sign in with your name and password.' });
  req.staff = s;
  next();
}

function requireOwner(req, res, next) {
  if (!req.staff || req.staff.role !== 'owner') {
    return res.status(403).json({ ok: false, error: 'Only the owner can manage staff and team passwords.' });
  }
  next();
}

// Management (masters / user details / team password) is allowed either from a staff
// session with owner·admin role, OR from a verified Firebase login that the board already
// marks as owner·admin — so the owner does not have to pass the team gate to manage users.
async function resolveManager(req) {
  const s = sessionOf(req);
  if (s) {
    if (s.role !== 'owner' && s.role !== 'admin') return null;
    return { kind: 'staff', uid: s.uid, handle: s.handle, name: s.name, role: s.role };
  }
  const raw = String(req.headers['x-firebase-token'] || '').trim();
  if (!raw) return null;
  let decoded;
  try { decoded = await alignAuth().verifyIdToken(raw); } catch (e) { return null; }
  const uid = decoded.uid;
  const rec = getStaffByUid(uid);
  if (rec && (rec.role === 'owner' || rec.role === 'admin')) {
    return { kind: 'firebase', uid, handle: rec.handle, name: rec.name, role: rec.role };
  }
  try {
    const snap = await alignDb().doc(`${ALIGN_BASE}/users/${uid}`).get();
    if (snap.exists) {
      const u = snap.data() || {};
      const role = String(u.role || '');
      if (role === 'owner' || role === 'admin') {
        return { kind: 'firebase', uid, handle: String(u.name || decoded.email || uid), name: String(u.name || ''), role };
      }
    }
  } catch (e) { /* storage not configured */ }
  return null;
}

function requireManager(req, res, next) {
  resolveManager(req).then(m => {
    if (!m) return res.status(401).json({ ok: false, error: 'Sign in as the owner to manage team members.' });
    req.staff = req.staff || { uid: m.uid, handle: m.handle, name: m.name, role: m.role };
    req.manager = m;
    next();
  }).catch(() => res.status(401).json({ ok: false, error: 'Sign in as the owner to manage team members.' }));
}

// Team-member management (list, add, edit details, set/reveal passwords) is open to every
// signed-in team member — not only the owner. `req.staff` comes from requireStaff, which
// runs first. One guard stays: only an owner may change/remove an owner's record, so a
// member can never lock the owner out.
function requireStaffMember(req, res, next) {
  if (!req.staff || !req.staff.handle) {
    return res.status(401).json({ ok: false, error: 'Team sign in first — then you can manage team members.' });
  }
  next();
}

function isOwnerRecord(handle, teamIds) {
  const rec = getStaffByHandle(handle, teamIds);
  return !!(rec && (rec.role === 'owner' || rec.role === 'admin'));
}

function canTouchMember(req, handle) {
  const teams = staffTeams(req);
  if (!isOwnerRecord(handle, teams.length ? teams : undefined)) return true;
  return !!(req.staff && (req.staff.role === 'owner' || req.staff.role === 'admin'));
}

const stampOf = (staff) => ({
  uid: staff.uid,
  handle: staff.handle,
  name: staff.name
});

// The signed session only carries uid/handle/name/role, so team scope is read from the
// staff record (which is also the source of truth when membership changes).
function staffTeams(req) {
  try {
    const rec = req && req.staff && req.staff.uid ? getStaffByUid(req.staff.uid) : null;
    return rec && Array.isArray(rec.teamIds) ? rec.teamIds.slice() : [];
  } catch (e) {
    return [];
  }
}

function noAdmin(res) {
  const st = alignAdminStatus();
  return res.status(503).json({
    ok: false,
    error: 'AlignTasks storage is not configured on this server.',
    detail: st.error || ''
  });
}

// The board's Firestore rules resolve a member's teams from `users/<uid>.teamIds`.
// A staff member who signs in with a name (custom token) may not have that document
// yet, so keep it in sync from the staff record — otherwise their reads are denied.
async function ensureBoardUser(rec) {
  if (!rec || !rec.uid) return;
  try {
    const ref = alignDb().collection(`${ALIGN_BASE}/users`).doc(rec.uid);
    const email = String((rec.aliases && rec.aliases[0]) || (rec.handle + '@staff.align.internal')).toLowerCase();
    const snap = await ref.get();
    const existing = snap.exists ? (snap.data() || {}) : {};

    // Team membership must never be wiped: fall back to what the board already knows,
    // then to the board staff directory (which carries the team of a newly added member).
    let teamIds = Array.isArray(rec.teamIds) && rec.teamIds.length ? rec.teamIds.slice() : [];
    if (!teamIds.length && Array.isArray(existing.teamIds) && existing.teamIds.length) {
      teamIds = existing.teamIds.slice();
    }
    if (!teamIds.length) {
      try {
        const staffCol = alignDb().collection(`${ALIGN_BASE}/staff`);
        const found = await staffCol.where('email', '==', email).get();
        let hit = found.docs.find(d => String((d.data() || {}).teamId || ''));
        if (!hit) {
          const byHandle = await staffCol.get();
          hit = byHandle.docs.find(d => {
            const v = d.data() || {};
            return String(v.handle || v.name || '').toLowerCase() === String(rec.handle || '').toLowerCase() && v.teamId;
          });
        }
        const teamId = hit ? String((hit.data() || {}).teamId || '') : '';
        if (teamId) teamIds = [teamId];
      } catch (e) { /* directory may be unavailable */ }
    }

    const data = {
      name: rec.name || rec.handle,
      email,
      // The board UI enables its management screens for role 'admin', so an AlignTasks
      // owner/admin must land there too (a member maps to 'user').
      role: (rec.role === 'owner' || rec.role === 'admin') ? 'admin' : 'user',
      teamIds,
      active: rec.active !== false
    };
    if (teamIds.length) {
      data.defaultTeamId = existing.defaultTeamId && teamIds.includes(existing.defaultTeamId) ? existing.defaultTeamId : teamIds[0];
      const roles = Object.assign({}, existing.teamRoles || {});
      teamIds.forEach(id => { if (!roles[id]) roles[id] = (rec.role === 'owner' ? 'owner' : 'member'); });
      data.teamRoles = roles;
    }
    await ref.set(snap.exists ? data : Object.assign({ createdAt: new Date() }, data), { merge: true });
  } catch (e) {
    console.warn('[ALIGN] users doc sync skipped: ' + sstr(e.message, 120));
  }
}

// ---------------------------------------------------------------- routes
export function registerAlignRoutes(app, mainDb = null) {
  const api = '/api/align';
  const guard = makeAdminGuard({ adminToken: process.env.ADMIN_TOKEN, label: 'align' });
  // These responses are per-user and change constantly; a cached 200 would show stale
  // staff lists / task boards (browsers cache JSON GETs heuristically).
  app.use(api, (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  console.log('[ALIGN] 🎯 AlignTasks API registered');

  // Per-account WhatsApp linking (QR scan on the customer's own number, send-only).
  try { registerAlignWaMultiRoutes(app, { api, requireStaff }); }
  catch (e) { console.warn('[ALIGN] WhatsApp multi-account routes unavailable: ' + ((e && e.message) || e)); }

  // Vessel live tracking (AIS). Shared by everyone in the same team.
  const vesselAdmin = async (req) => {
    // The key itself is verified against the AIS service, so the identity check only has to
    // prove this is the main account owner — a verified Firebase login with that email is
    // enough (the team-login role is not required).
    const allowed = String(process.env.VESSEL_ADMIN_EMAIL || 'nadeemalsaham@gmail.com').toLowerCase();
    const raw = String(req.headers['x-firebase-token'] || '').trim();
    if (!raw) return false;
    try {
      const d = await alignAuth().verifyIdToken(raw);
      return String(d.email || '').toLowerCase() === allowed;
    } catch (e) { return false; }
  };
  const teamScope = (req) => (staffTeams(req)[0] || String((req.staff && req.staff.uid) || ''));
  try {
    registerAlignVesselRoutes(app, { api, requireStaff, scopeOf: teamScope, isAdmin: vesselAdmin });
  } catch (e) { console.warn('[ALIGN] Vessel tracking routes unavailable: ' + ((e && e.message) || e)); }
  try {
    registerAlignContainerRoutes(app, { api, requireStaff, scopeOf: teamScope, isAdmin: vesselAdmin });
  } catch (e) { console.warn('[ALIGN] Container tracking routes unavailable: ' + ((e && e.message) || e)); }

  // CRM: its own login, its own companies and its own team (independent of AlignTasks teams).
  try {
    registerAlignCrmRoutes(app, { api: '/api/crm', waListContacts });
  } catch (e) { console.warn('[ALIGN] CRM routes unavailable: ' + ((e && e.message) || e)); }

  // ============================================================ status
  app.get(api + '/status', (req, res) => {
    const st = alignAdminStatus();
    const s = sessionOf(req);
    res.json({
      ok: true,
      storage: { ready: st.ready, error: st.error },
      session: s ? { name: s.name, handle: s.handle, role: s.role } : null,
      sessionHours: SESSION_HOURS,
      unlockHours: UNLOCK_HOURS
    });
  });

  // ============================================================ staff login
  app.post(api + '/staff/login', async (req, res) => {
    // Which teams does the e-mail account that is signed in belong to? Team logins are
    // scoped by team, so two different accounts may each have a member called "nadeemk".
    let myTeams = [];
    let verified = false;
    const fbRaw = String(req.headers['x-firebase-token'] || '').trim();
    if (fbRaw) {
      try {
        const decoded = await alignAuth().verifyIdToken(fbRaw);
        verified = true;
        try {
          const u = await alignDb().doc(`${ALIGN_BASE}/users/${decoded.uid}`).get();
          myTeams = u.exists ? ((u.data() || {}).teamIds || []) : [];
        } catch (e) { /* storage unavailable: fall back to an unscoped lookup */ }
      } catch (e) {
        // Unverifiable token: keep the legacy name+password behaviour.
      }
    }
    try {
      const b = req.body || {};
      const name = sstr(b.name || b.handle, 60);
      const out = loginStaff(name, sstr(b.password, 200), verified ? (myTeams.length ? myTeams : ['__no-team__']) : undefined);

      // Also mint a Firebase custom token so the browser gets a real Firebase
      // identity (needed for Firestore reads and for the WebSocket session).
      let customToken = null;
      try {
        const rec = getStaffByUid(out.staff.uid);
        if (rec && rec.uid) {
          await ensureBoardUser(rec);
          customToken = await alignAuth().createCustomToken(rec.uid);
        }
      } catch (e) {
        // Not fatal: the staff session still works for every API call.
        console.warn('[ALIGN] custom token not issued: ' + sstr(e.message, 120));
      }

      res.json({ ok: true, ...out, customToken, teams: out.staff.teamIds || [] });
    } catch (e) {
      const isAuth = /incorrect|Too many|disabled|no password/i.test(e.message);
      let scoped = null;
      try {
        const b2 = req.body || {};
        scoped = getStaffByHandle(sstr(b2.name || b2.handle, 60), verified ? myTeams : undefined);
      } catch (err) { /* ignore */ }
      res.status(isAuth ? 401 : 400).json({
        ok: false,
        error: e.message,
        code: isAuth ? (scoped ? 'bad-password' : 'no-team-login') : undefined
      });
    }
  });

  // A customer who signs up with an e-mail gets its OWN team login (name + password) here.
  // The Firebase ID token proves who is asking, and the team list is read from that account's
  // board profile — so a new customer can never be attached to somebody else's board.
  app.post(api + '/staff/signup', async (req, res) => {
    try {
      const raw = String(req.headers['x-firebase-token'] || '').trim();
      if (!raw) return bad(res, 'Sign in with your email first.', 401);
      let decoded;
      try {
        decoded = await alignAuth().verifyIdToken(raw);
      } catch (e) {
        return bad(res, 'Your sign-in expired — sign in again.', 401);
      }
      const uid = decoded.uid;
      const b = req.body || {};
      const name = sstr(b.name || String(decoded.email || '').split('@')[0], 60).trim();
      const password = sstr(b.password, 200);
      if (!name) return bad(res, 'Enter your name.');
      if (password.length < 6) return bad(res, 'Choose a password of at least 6 characters.');

      let teamIdsAll = [];
      try {
        const snap = await alignDb().doc(`${ALIGN_BASE}/users/${uid}`).get();
        const u = snap.exists ? (snap.data() || {}) : {};
        teamIdsAll = Array.isArray(u.teamIds) ? u.teamIds.slice(0, 50) : [];
      } catch (e) {
        if (e.code === 'align-no-admin') return noAdmin(res);
        console.warn('[ALIGN] signup profile read skipped: ' + sstr(e.message, 120));
      }

      // The team the caller is actually working in (validated against their own teams).
      if (!teamIdsAll.length) return bad(res, 'Your team is not ready yet — reload the page and try again.', 409);
      const wantedTeam = sstr(b.teamId, 80);
      const teamIds = (wantedTeam && teamIdsAll.includes(wantedTeam)) ? [wantedTeam] : teamIdsAll;

      // Team logins are keyed per team, so a name used by another account is not a clash:
      // this account gets its own "nadeemk" inside its own team.
      const existing = getStaffByUid(uid);
      const handle = existing ? existing.handle : name;
      const saved = upsertStaff({
        handle,
        name,
        password,
        role: existing ? existing.role : 'owner',
        teamIds: teamIds,
        uid,
        aliases: decoded.email ? [String(decoded.email).toLowerCase()] : []
      });
      if (!saved) return bad(res, 'Could not create your team login.');
      const out = loginStaff(handle, password, teamIds);

      let customToken = null;
      try {
        const rec = getStaffByUid(uid);
        if (rec && rec.uid) {
          await ensureBoardUser(rec);
          customToken = await alignAuth().createCustomToken(rec.uid);
        }
      } catch (e) {
        console.warn('[ALIGN] signup custom token skipped: ' + sstr(e.message, 120));
      }
      authAudit({ action: 'staff_self_signup', handle, note: 'teams=' + (teamIds.length ? teamIds.join(',') : 'none') });
      res.json({ ok: true, ...out, customToken, teams: (out.staff && out.staff.teamIds) || teamIds });
    } catch (e) {
      if (e.code === 'align-no-admin') return noAdmin(res);
      bad(res, e.message);
    }
  });

  app.get(api + '/staff/me', requireStaff, (req, res) => {
    const rec = getStaffByUid(req.staff.uid);
    if (!rec) return res.status(404).json({ ok: false, error: 'Your staff record no longer exists. Ask the owner.' });
    res.json({
      ok: true,
      staff: { uid: rec.uid, handle: rec.handle, name: rec.name, role: rec.role, teamIds: rec.teamIds || [], active: rec.active !== false },
      expiresIn: Math.max(0, Math.round((req.staff.exp - Date.now()) / 1000))
    });
  });

  // A fresh Firebase custom token for the signed-in staff member. Used when the browser
  // has a valid staff session but no Firebase identity (new origin/tab or after a sign-out),
  // so dismissing the gate never drops the person back to the email login screen.
  app.get(api + '/staff/token', requireStaff, async (req, res) => {
    try {
      const rec = getStaffByUid(req.staff.uid);
      if (!rec || !rec.uid) return res.status(404).json({ ok: false, error: 'Staff record not found.' });
      await ensureBoardUser(rec);
      const customToken = await alignAuth().createCustomToken(rec.uid);
      res.json({ ok: true, customToken, uid: rec.uid, name: rec.name });
    } catch (e) {
      if (e.code === 'align-no-admin') return noAdmin(res);
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  // ============================================================ team unlock
  app.get(api + '/profile', requireStaff, (req, res) => {
    const rec = getOwnProfile(req.staff.uid);
    if (!rec) return res.status(404).json({ ok: false, error: 'Staff record not found.' });
    res.json({
      ok: true,
      profile: rec,
      editable: ['name', 'jobTitle', 'department', 'phone', 'whatsapp', 'timezone', 'avatarEmoji', 'bio', 'language'],
      locked: ['handle', 'role', 'teamIds', 'active', 'password']
    });
  });

  app.patch(api + '/profile', requireStaff, (req, res) => {
    try {
      const patch = req.body || {};
      // Never allow privilege escalation through the profile route.
      delete patch.role; delete patch.teamIds; delete patch.handle; delete patch.uid;
      delete patch.active; delete patch.password; delete patch.hash; delete patch.salt;
      const updated = updateOwnProfile(req.staff.uid, patch);
      authAudit({ action: 'profile_view_or_edit', handle: updated.handle });
      res.json({ ok: true, profile: updated });
    } catch (e) { bad(res, e.message); }
  });

  app.post(api + '/team/unlock', requireStaff, (req, res) => {
    try {
      const b = req.body || {};
      const teamId = sstr(b.teamId, 80);
      if (!teamId) return bad(res, 'A team is required.');
      const rec = getStaffByUid(req.staff.uid);
      if (!rec) return bad(res, 'Your staff record no longer exists.');
      const staffForToken = { uid: rec.uid, handle: rec.handle, name: rec.name };
      const out = unlockTeam({ teamId, password: sstr(b.password, 200), staff: staffForToken });
      res.json({ ok: true, teamId, ...out });
    } catch (e) {
      res.status(401).json({ ok: false, error: e.message });
    }
  });

  app.get(api + '/team/status', requireStaff, (req, res) => {
    const teamId = sstr(req.query.teamId, 80);
    const token = unlockOf(req);
    const t = teamId ? verifyTeamUnlock(token, teamId) : null;
    res.json({
      ok: true,
      teamId,
      hasPassword: teamId ? teamHasPassword(teamId) : false,
      unlocked: !!t && t.uid === req.staff.uid,
      expiresAt: t ? t.exp : 0
    });
  });

  // ============================================================ owner: teams + staff
  app.get(api + '/teams', requireStaff, async (req, res) => {
    try {
      const snap = await board('teams').limit(100).get();
      const teams = [];
      snap.forEach(d => {
        const x = d.data() || {};
        teams.push({
          id: d.id,
          name: sstr(x.name, 80),
          ownerUid: sstr(x.ownerUid, 80),
          hasPassword: teamHasPassword(d.id)
        });
      });
      res.json({ ok: true, teams });
    } catch (e) {
      if (e.code === 'align-no-admin') return noAdmin(res);
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  app.post(api + '/team/password', requireManager, (req, res) => {
    try {
      const b = req.body || {};
      const out = setTeamPassword(sstr(b.teamId, 80), sstr(b.password, 200), { name: sstr(b.name, 60) });
      res.json({ ok: true, ...out });
    } catch (e) { bad(res, e.message); }
  });

  app.get(api + '/staff', guard, (req, res) => {
    res.json({ ok: true, staff: listStaff(), sessionHours: SESSION_HOURS, unlockHours: UNLOCK_HOURS });
  });

  app.post(api + '/staff', guard, async (req, res) => {
    try {
      const b = req.body || {};
      const handle = normalizeHandle(b.handle || b.name);
      const password = sstr(b.password, 200);
      const name = sstr(b.name, 60).trim();
      if (!handle || !name) return bad(res, 'A name is required.');
      if (!password && !getStaffByHandle(handle)) return bad(res, 'A password is required for a new staff member.');

      let uid = (getStaffByHandle(handle) || {}).uid || '';

      // Give the staff member a real Firebase identity so Firestore rules and
      // team membership keep working. Synthetic email; never shown to the user.
      try {
        const auth = alignAuth();
        if (!uid) {
          const created = await auth.createUser({
            email: `${handle.replace(/\s+/g, '.')}@staff.align.internal`,
            password: String(password).toLowerCase(),
            displayName: name,
            disabled: b.active === false
          });
          uid = created.uid;
        } else if (password) {
          await auth.updateUser(uid, { password: String(password).toLowerCase() });
        }
        if (uid && b.active !== undefined) await auth.updateUser(uid, { disabled: b.active === false });
      } catch (e) {
        console.warn('[ALIGN] Firebase user step skipped: ' + sstr(e.message, 140));
      }

      const saved = upsertStaff({
        handle, name, password, uid,
        role: b.role, teamIds: Array.isArray(b.teamIds) ? b.teamIds : undefined,
        active: b.active,
        aliases: Array.isArray(b.aliases) ? b.aliases : undefined
      });
      res.json({ ok: true, staff: saved });
    } catch (e) {
      if (e.code === 'align-no-admin') return noAdmin(res);
      bad(res, e.message);
    }
  });

  app.delete(api + '/staff/:handle', guard, (req, res) => {
    try {
      deleteStaff(req.params.handle);
      res.json({ ok: true });
    } catch (e) { bad(res, e.message); }
  });

  // ---- team staff management (owner session, no dashboard token needed) ----
  // This is the panel inside AlignTasks: the owner is already signed in with a
  // staff name + password, so requiring ADMIN_TOKEN here would be a second login.
  app.get(api + '/team/staff', requireStaff, requireStaffMember, (req, res) => {
    const myTeams = staffTeams(req);
    res.json({ ok: true, staff: listStaff(myTeams.length ? myTeams : undefined) });
  });

  app.post(api + '/team/staff', requireStaff, requireStaffMember, async (req, res) => {
    try {
      const b = req.body || {};
      const handle = normalizeHandle(b.handle || b.name);
      const name = sstr(b.name, 60).trim();
      const myTeams = staffTeams(req);
      if (isOwnerRecord(handle, myTeams) && !canTouchMember(req, handle)) {
        return bad(res, 'Only an owner can change another owner’s login.', 403);
      }
      const password = sstr(b.password, 200);
      if (!handle || !name) return bad(res, 'A name is required.');
      if (handle.length < 2) return bad(res, 'Name must be at least 2 characters.');
      const existing = getStaffByHandle(handle, myTeams.length ? myTeams : undefined);
      if (!existing && !password) return bad(res, 'Set a password for the new member.');
      if (password && password.length < 6) return bad(res, 'Password must be at least 6 characters.');

      let uid = (existing || {}).uid || '';
      try {
        const auth = alignAuth();
        if (!uid) {
          const created = await auth.createUser({
            email: `${handle.replace(/\s+/g, '.')}@staff.align.internal`,
            password: String(password).toLowerCase(),
            displayName: name,
            disabled: b.active === false
          });
          uid = created.uid;
        } else if (password) {
          await auth.updateUser(uid, { password: String(password).toLowerCase() });
        }
        if (uid && b.active !== undefined) await auth.updateUser(uid, { disabled: b.active === false });
      } catch (e) {
        console.warn('[ALIGN] Firebase user step skipped: ' + sstr(e.message, 140));
      }

      // A new login must land in a team, otherwise Firestore shows them nothing.
      let teamIds = Array.isArray(b.teamIds) && b.teamIds.length ? b.teamIds : undefined;
      if (!teamIds && req.staff && req.staff.uid) {
        try {
          const myRec = getStaffByUid(req.staff.uid);
          if (myRec && Array.isArray(myRec.teamIds) && myRec.teamIds.length) {
            teamIds = myRec.teamIds.slice();
          } else {
            const u = await alignDb().doc(`${ALIGN_BASE}/users/${req.staff.uid}`).get();
            const t = u.exists ? (u.data() || {}).teamIds : null;
            if (Array.isArray(t) && t.length) teamIds = t.slice();
          }
        } catch (e) { /* ignore — stays without teams */ }
      }

      const saved = upsertStaff({
        handle, name, password, uid,
        role: b.role,
        teamIds,
        active: b.active,
        aliases: Array.isArray(b.aliases) ? b.aliases : undefined
      });
      authAudit({ action: 'staff_save', handle: saved.handle, note: 'by ' + (req.staff ? req.staff.handle : 'unknown') });
      try { await ensureBoardUser(getStaffByHandle(saved.handle, myTeams.length ? myTeams : undefined)); } catch (e) { /* non-fatal */ }
      // Mirror into the board staff directory (once per team) so the new member also shows
      // up in assignee pickers. Never creates duplicates.
      try {
        const rec = getStaffByHandle(saved.handle, myTeams.length ? myTeams : undefined) || {};
        const teams = Array.isArray(rec.teamIds) ? rec.teamIds : [];
        const email = String((rec.aliases && rec.aliases[0]) || (rec.handle + '@staff.align.internal')).toLowerCase();
        for (const teamId of teams) {
          const col = alignDb().collection(`${ALIGN_BASE}/staff`);
          const found = await col.where('teamId', '==', teamId).get();
          const hit = found.docs.find(d => {
            const v = d.data() || {};
            return String(v.email || '').toLowerCase() === email
              || String(v.handle || v.name || '').toLowerCase() === String(rec.handle || '').toLowerCase();
          });
          const data = {
            name: rec.name || saved.name,
            handle: rec.handle,
            email,
            role: rec.role || 'member',
            teamId,
            uid: rec.uid || '',
            active: rec.active !== false,
            updatedAt: new Date()
          };
          if (hit) await hit.ref.set(data, { merge: true });
          else await col.add(Object.assign({ createdAt: new Date() }, data));
        }
      } catch (e) {
        console.warn('[ALIGN] board staff mirror skipped: ' + sstr(e.message, 120));
      }
      res.json({ ok: true, staff: saved });
    } catch (e) {
      if (e.code === 'align-no-admin') return noAdmin(res);
      bad(res, e.message);
    }
  });

  app.delete(api + '/team/staff/:handle', requireStaff, requireStaffMember, (req, res) => {
    try {
      const myTeams = staffTeams(req);
      const scope = myTeams.length ? myTeams : undefined;
      if (isOwnerRecord(req.params.handle, scope) && !canTouchMember(req, req.params.handle)) {
        return bad(res, 'Only an owner can remove another owner’s login.', 403);
      }
      deleteStaff(req.params.handle, scope);
      authAudit({ action: 'staff_delete', handle: req.params.handle, note: 'by ' + req.staff.handle });
      res.json({ ok: true });
    } catch (e) { bad(res, e.message); }
  });

  // ---- reveal a member's team-login password (forgotten-password recovery) ----
  app.post(api + '/team/staff/reveal', requireStaff, requireStaffMember, (req, res) => {
    try {
      const handle = sstr((req.body || {}).handle, 60).trim();
      if (!handle) return bad(res, 'Which member?');
      const myTeams = staffTeams(req);
      const out = revealStaffPassword(handle, myTeams.length ? myTeams : undefined);
      authAudit({ action: 'password_reveal', handle: out.handle, note: 'by ' + req.staff.handle });
      res.json({ ok: true, ...out });
    } catch (e) { bad(res, e.message); }
  });

  // ---- edit a sub user (Settings -> Team Members -> Edit, and the profile dialog) ----
  // Saves name / email / WhatsApp / address / remarks and can reset the team-login
  // password. Any signed-in team member may do this; the admin password is still accepted
  // when the deployment sets ALIGN_STAFF_EDIT_PASSWORD, but the verified team session is
  // the real credential.
  app.post(api + '/team/staff/edit', requireStaff, requireStaffMember, async (req, res) => {
    try {
      const b = req.body || {};
      const expected = process.env.ALIGN_STAFF_EDIT_PASSWORD ? String(process.env.ALIGN_STAFF_EDIT_PASSWORD) : '';
      if (expected && b.adminPassword && String(b.adminPassword) !== expected) {
        authAudit({ action: 'subuser_edit_denied', handle: sstr(b.handle, 60), note: 'wrong admin password' });
        return bad(res, 'Wrong admin password. Nothing was saved.', 403);
      }
      const handle = sstr(b.handle, 60).trim();
      const name = sstr(b.name, 60).trim();
      if (!name) return bad(res, 'A name is required.');
      if ((handle || name) && !canTouchMember(req, handle || name)) {
        return bad(res, 'Only an owner can change another owner’s details.', 403);
      }
      const email = sstr(b.email, 120).trim();
      const password = sstr(b.password, 200);
      if (password && password.length < 6) return bad(res, 'Password must be at least 6 characters.');

      let saved = null;
      const myTeams = staffTeams(req);
      const scope = myTeams.length ? myTeams : undefined;
      if (handle || email) {
        saved = adminUpdateStaff({
          handle: handle || name,
          name,
          email,
          whatsapp: b.whatsapp,
          address: b.address,
          remarks: b.remarks,
          password: password || undefined,
          teamIds: scope
        });
      }

      // Keep the Firebase identity in step when a password was given.
      if (saved && password) {
        try {
          if (saved.uid && /^[A-Za-z0-9]{20,}$/.test(saved.uid)) {
            await alignAuth().updateUser(saved.uid, { password: String(password).toLowerCase(), displayName: name, disabled: saved.active === false });
          }
        } catch (e) { console.warn('[ALIGN] Firebase password sync skipped: ' + sstr(e.message, 120)); }
        try { await ensureBoardUser(getStaffByHandle(saved.handle, scope)); } catch (e) { /* non-fatal */ }
      }

      res.json({ ok: true, staffLogin: !!saved, staff: saved });
    } catch (e) {
      if (e.code === 'align-no-admin') return noAdmin(res);
      bad(res, e.message);
    }
  });

  app.get(api + '/auth/audit', guard, (req, res) => {
    res.json({ ok: true, events: recentAuthEvents(Number(req.query.max) || 100) });
  });

  // ============================================================ WhatsApp bridge
  // AlignTasks reminders are sent by THIS server through the WhatsApp Web session it
  // already holds (the linked company account — the same login as the dashboard), so a
  // reminder is a real WhatsApp message; no browser, phone or WhatsApp app must be open.
  // The Playwright-free plumbing lives in waWebClient.js (sendWaWebMessage / getWaWebChats).
  let waModCache = null;
  const waMod = async () => (waModCache || (waModCache = await import('./waWebClient.js')));
  const waDigits = (raw) => {
    let d = String(raw || '').replace(/[^0-9]/g, '');
    if (d.startsWith('00')) d = d.slice(2);
    if (d.startsWith('0')) d = '971' + d.slice(1);   // UAE local 05x -> 9715x
    return d;
  };

  app.get(api + '/wa/status', requireStaff, async (req, res) => {
    try {
      const wa = await waMod();
      const st = wa.getWaWebStatus() || {};
      let groups = 0;
      try {
        const snap = await alignDb().doc('appData/alignWaGroupsIndex').get();
        const v = snap.exists ? (snap.data() || {}) : {};
        groups = Number(v.count) || (Array.isArray(v.groups) ? v.groups.length : 0);
      } catch (e) { /* the index is optional */ }
      res.json({
        ok: true,
        connected: st.status === 'connected',
        status: st.status || 'disconnected',
        phone: (st.user && st.user.phone) || '',
        name: (st.user && st.user.name) || '',
        groups
      });
    } catch (e) {
      res.json({ ok: true, connected: false, status: 'unavailable', phone: '', name: '', groups: 0, error: sstr(e.message, 120) });
    }
  });

  app.get(api + '/wa/groups', requireStaff, async (req, res) => {
    try {
      const wa = await waMod();
      const force = String(req.query.refresh || '') === '1';
      let list = [];
      // Live source of truth: every group the linked WhatsApp is a member of (a group that was
      // created a minute ago is included even before it has any messages).
      if (typeof wa.fetchWaGroupsLive === 'function') {
        list = await wa.fetchWaGroupsLive(force);
      }
      if (!Array.isArray(list) || !list.length) {
        list = (wa.getWaWebChats() || [])
          .filter(c => c && c.isGroup)
          .map(c => ({ jid: c.id, name: String(c.name || 'Group').trim() }))
          .sort((a, b) => a.name.localeCompare(b.name));
      }
      res.json({ ok: true, total: list.length, groups: list.slice(0, 2000), at: Date.now() });
    } catch (e) {
      res.status(500).json({ ok: false, error: sstr(e.message, 160) });
    }
  });

  // 📥 WhatsApp Task Fetch Group: one group whose messages become "Tasks for All".
  app.get(api + '/fetch-group', requireStaff, async (req, res) => {
    try { res.json({ ok: true, ...(await getFetchGroupConfig()) }); }
    catch (e) { res.status(500).json({ ok: false, error: sstr(e.message || e, 160) }); }
  });

  app.post(api + '/fetch-group', requireStaff, async (req, res) => {
    try {
      const b = req.body || {};
      const jid = sstr(b.jid, 120).trim();
      const enabled = !!b.enabled;
      if (enabled && !/@g\.us$/i.test(jid)) return bad(res, 'Choose a WhatsApp group first.');
      const saved = await setFetchGroupConfig(
        { enabled, jid, name: sstr(b.name, 160) },
        (req.staff && req.staff.handle) || 'staff'
      );
      authAudit({ action: 'fetch_group_config', handle: (req.staff && req.staff.handle) || '', note: enabled ? ('on: ' + jid) : 'off' });
      res.json({ ok: true, ...saved });
    } catch (e) {
      if (e && e.code === 'align-no-admin') return noAdmin(res);
      res.status(500).json({ ok: false, error: sstr(e.message || e, 160) });
    }
  });

  // Individual (non-group) chats from the linked WhatsApp, so a reminder can go to any contact.
  app.get(api + '/wa/contacts', requireStaff, async (req, res) => {
    try {
      const wa = await waMod();
      const byPhone = new Map();

      // 1) The address book already resolves real phone numbers (LIDs included) and knows the
      //    saved name vs the WhatsApp profile name. That is the only reliable source of NAMES —
      //    a chat's `name` is often just the number, which is why the picker showed raw digits.
      const book = typeof wa.listWaWebAddressBook === 'function' ? (wa.listWaWebAddressBook() || []) : [];
      for (const r of book) {
        const phone = String(r.phone || '').replace(/\D/g, '');
        if (phone.length < 8 || phone.length > 15) continue;
        const saved = String(r.savedName || '').trim();
        const waName = String(r.waName || '').trim();
        const verified = String(r.verifiedName || '').trim();
        byPhone.set(phone, {
          phone,
          jid: phone + '@s.whatsapp.net',
          name: saved || waName || verified || '',
          hasName: !!(saved || waName || verified),
          hasChat: !!r.hasChat
        });
      }

      // 2) Chats contribute their live JID (direct chats only) and any chat-level name.
      const chats = wa.getWaWebChats() || [];
      for (const c of chats) {
        if (!c || c.isGroup) continue;
        const id = String(c.id || '');
        if (!id || /@(g\.us|broadcast|newsletter)$/i.test(id) || id === 'status@broadcast') continue;
        const phone = String(c.realPhone || c.phone || '').replace(/[^0-9]/g, '');
        if (phone.length < 8 || phone.length > 15) continue;
        const cur = byPhone.get(phone) || { phone, jid: id, name: '', hasName: false, hasChat: false };
        const nm = String(c.name || '').trim();
        if (!cur.name && nm && !/^[+\d\s()-]+$/.test(nm)) { cur.name = nm; cur.hasName = true; }
        cur.jid = id;
        cur.hasChat = true;
        byPhone.set(phone, cur);
      }

      const list = Array.from(byPhone.values())
        .map(r => ({ jid: r.jid, phone: r.phone, name: r.name || ('+' + r.phone), hasName: !!r.hasName, hasChat: !!r.hasChat }))
        .sort((a, b) => {
          if (a.hasName !== b.hasName) return a.hasName ? -1 : 1;   // named contacts first
          return String(a.name).localeCompare(String(b.name));
        });
      res.json({ ok: true, total: list.length, contacts: list.slice(0, 3000), at: Date.now() });
    } catch (e) {
      res.status(500).json({ ok: false, error: sstr(e.message, 160) });
    }
  });

  // Save a contact NAME + number from the AI follow-up picker.
  // Honest limitation: a linked device cannot write the phone's address book, so this name is
  // permanent inside WhatAnAgent (lists, sending, AI context) but does NOT appear on the phone.
  app.post(api + '/wa/contact', requireStaff, async (req, res) => {
    try {
      const b = req.body || {};
      const phone = String(b.phone || '').replace(/\D/g, '');
      const name = sstr(b.name, 80).trim();
      if (phone.length < 8 || phone.length > 15) return bad(res, 'Enter a full phone number with the country code.');
      if (!name) return bad(res, 'Enter a contact name.');
      await setContact(phone, { phone, name, source: 'AlignTasks (manual)', updatedAt: Date.now() }, { merge: true });
      try {
        const wa = await waMod();
        if (typeof wa.updateWaWebContactName === 'function') await wa.updateWaWebContactName(phone + '@s.whatsapp.net', name);
      } catch (e) { /* renaming the live chat is best effort */ }
      authAudit({ action: 'wa_contact_save', handle: req.staff.handle, note: phone });
      res.json({ ok: true, contact: { phone, name } });
    } catch (e) {
      res.status(500).json({ ok: false, error: sstr(e.message, 160) });
    }
  });

  // Send a reminder now (or a plain message) to members / groups / any phone number.
  app.post(api + '/wa/send', requireStaff, async (req, res) => {
    try {
      const b = req.body || {};
      const message = sstr(b.message, 900).trim();
      if (!message) return bad(res, 'Write the message first.');
      const targets = Array.isArray(b.targets) ? b.targets.slice(0, 25) : [];
      if (!targets.length) return bad(res, 'Pick at least one member, group or number.');
      const wa = await waMod();
      const st = wa.getWaWebStatus() || {};
      if (st.status !== 'connected') {
        return bad(res, 'The linked WhatsApp is not connected right now (' + (st.status || 'offline') + '). Nothing was sent.', 503);
      }
      const results = [];
      for (const t of targets) {
        const raw = String(t.id || '').trim();
        const isGroup = t.type === 'group' || /@g\.us$/i.test(raw);
        // groups and LID contacts keep their JID; a plain number becomes a phone JID
        const jid = isGroup ? raw : (waDigits(raw) ? waDigits(raw) + '@s.whatsapp.net' : (/@/.test(raw) ? raw : ''));
        const label = sstr(t.name, 80).trim() || jid;
        if (!jid) { results.push({ name: label, ok: false, error: 'no-whatsapp-number' }); continue; }
        try {
          await Promise.race([
            wa.sendWaWebMessage(jid, message),
            new Promise((_, rej) => setTimeout(() => rej(new Error('send-timeout-25s')), 25000))
          ]);
          results.push({ name: label, ok: true });
        } catch (e) {
          results.push({ name: label, ok: false, error: sstr(e.message || e, 160) });
        }
      }
      const sent = results.filter(r => r.ok).length;
      authAudit({ action: 'wa_reminder', handle: req.staff.handle, note: sent + '/' + results.length + ' sent' });
      res.json({ ok: sent > 0, sent, failed: results.length - sent, results, from: (st.user && st.user.phone) || '' });
    } catch (e) {
      if (e.code === 'align-no-admin') return noAdmin(res);
      bad(res, sstr(e.message || e, 200));
    }
  });

  // ============================================================ 🤖 AI follow-up on a task
  // A task can carry an AI brain: a chosen agent talks to a WhatsApp person/group, chases the
  // job on a routine, confirms it (keywords / AI read / proof), then reports and stops.
  // The chasing engine is the existing conditional-task state machine, so this is only the
  // configuration + a deterministic document per task.
  app.get(api + '/ai/agents', requireStaff, async (req, res) => {
    try {
      const rows = await listAgents({ fresh: false }).catch(() => []);
      const agents = (Array.isArray(rows) ? rows : []).map(a => ({
        id: a.id,
        name: a.name || a.id,
        role: a.role || a.jobTitle || '',
        status: a.status || 'newly_hired',
        confidence: a.confidence || 0,
        ready: a.status === 'ready'
      }));
      res.json({ ok: true, agents: agents.slice(0, 80) });
    } catch (e) { res.json({ ok: true, agents: [] }); }
  });

  // Keep the chasing document in step with the task (one doc per task: task_<id>).
  async function syncTaskAiFollowUp(taskId, kind, cfg, staff) {
    try {
      if (!taskId) return;
      const docId = 'task_' + taskId;
      const cref = alignDb().collection('conditionalTasks').doc(docId);
      if (!cfg || !cfg.enabled) { await cref.delete().catch(() => {}); return; }
      const cur = await cref.get();
      const prev = cur.exists ? (cur.data() || {}) : {};
      const started = (prev.taskId === taskId && prev.status === 'active') ? prev.stage : 'pending_send';
      await cref.set({
        taskId: taskId,
        taskKind: kind === 'assigned' ? 'assigned' : 'shared',
        source: 'aligntasks',
        title: cfg.title || prev.title || '',
        target: cfg.targetName || cfg.targetJid,
        targetJid: cfg.targetJid,
        targetType: cfg.targetType,
        message: cfg.firstMessage,
        waitMinutes: cfg.waitMinutes,
        retryAfterMinutes: cfg.retryAfterMinutes,
        maxRetries: cfg.maxRetries,
        activeFrom: cfg.activeFrom,
        activeTo: cfg.activeTo,
        notifyBoss: cfg.notifyBoss,
        onReplyMode: 'ai',
        agentId: cfg.agentId || '',
        agentName: cfg.agentName || '',
        confirmMode: cfg.confirmMode,
        confirmKeywords: cfg.confirmKeywords,
        requireProof: cfg.requireProof,
        onConfirm: cfg.onConfirm,
        announceJid: cfg.announceJid || '',
        announceName: cfg.announceName || '',
        honorPromise: cfg.honorPromise,
        language: cfg.language,
        status: 'active',
        stage: started || 'pending_send',
        nextActionAt: (prev.taskId === taskId && prev.nextActionAt) ? prev.nextActionAt : Date.now() + 15000,
        attempts: prev.taskId === taskId ? (prev.attempts || 0) : 0,
        updatedAt: Date.now(),
        createdBy: (staff && staff.name) || prev.createdBy || ''
      }, { merge: true });
      authAudit({ action: 'ai_followup_saved', handle: (staff && staff.handle) || '', note: taskId + ' → ' + (cfg.targetName || cfg.targetJid) });
    } catch (e) {
      console.warn('[ALIGN] ai follow-up sync skipped: ' + sstr(e.message, 120));
    }
  }

  function sanitizeAiFollowUp(raw) {
    if (!raw || typeof raw !== 'object') return null;
    if (raw.enabled !== true) return { enabled: false };
    const targetRaw = sstr(raw.targetJid, 220).trim();
    const isGroup = raw.targetType === 'group' || /@g\.us$/i.test(targetRaw);
    let jid = '';
    if (isGroup) jid = /@g\.us$/i.test(targetRaw) ? targetRaw : '';
    else jid = waDigits(targetRaw) ? waDigits(targetRaw) + '@s.whatsapp.net' : (/@/.test(targetRaw) ? targetRaw : '');
    if (!jid) return { enabled: false, error: 'Choose the WhatsApp person or group to talk to.' };
    return {
      enabled: true,
      agentId: sstr(raw.agentId, 80).trim(),
      agentName: sstr(raw.agentName, 80).trim(),
      targetType: isGroup ? 'group' : 'contact',
      targetJid: jid,
      targetName: sstr(raw.targetName, 140).trim(),
      firstMessage: sstr(raw.firstMessage, 900).trim(),
      waitMinutes: Math.min(Math.max(Number(raw.waitMinutes) || 120, 5), 1440),
      retryAfterMinutes: Math.min(Math.max(Number(raw.retryAfterMinutes) || 240, 10), 2880),
      maxRetries: Math.min(Math.max(Number(raw.maxRetries) || 3, 1), 10),
      activeFrom: Math.min(Math.max(Number(raw.activeFrom == null ? 8 : raw.activeFrom), 0), 23),
      activeTo: Math.min(Math.max(Number(raw.activeTo == null ? 21 : raw.activeTo), 1), 24),
      confirmMode: ['keywords', 'ai', 'proof'].includes(raw.confirmMode) ? raw.confirmMode : 'keywords',
      confirmKeywords: sstr(raw.confirmKeywords, 300).trim() || 'done, paid, received, sent, completed, ho gaya, de diya',
      requireProof: !!raw.requireProof,
      onConfirm: ['stop', 'mark_done', 'announce'].includes(raw.onConfirm) ? raw.onConfirm : 'stop',
      announceJid: sstr(raw.announceJid, 220).trim(),
      announceName: sstr(raw.announceName, 140).trim(),
      honorPromise: raw.honorPromise !== false,
      notifyBoss: raw.notifyBoss !== false,
      language: ['auto', 'en', 'ur'].includes(raw.language) ? raw.language : 'auto'
    };
  }

  // Attach / remove the AI follow-up on an existing task. Used by the Android app, which writes
  // tasks straight to Firestore and therefore has no team id to pass.
  app.post(api + '/task/ai', requireStaff, async (req, res) => {
    try {
      const b = req.body || {};
      const id = sstr(b.id, 120);
      const kind = b.kind === 'assigned' ? 'assigned' : 'shared';
      if (!id) return bad(res, 'A task id is required.');
      const ref = board(collectionFor(kind)).doc(id);
      const cur = await ref.get();
      if (!cur.exists) return bad(res, 'Task not found.', 404);
      const existing = cur.data() || {};
      const cfg = sanitizeAiFollowUp(b.aiFollowUp);
      if (cfg && cfg.enabled) {
        await ref.set({ aiFollowUp: cfg }, { merge: true });
        await syncTaskAiFollowUp(id, kind, Object.assign({ title: sstr(existing.description, 200) }, cfg), req.staff);
        return res.json({ ok: true, enabled: true, target: cfg.targetJid });
      }
      await ref.set({ aiFollowUp: { enabled: false } }, { merge: true });
      await syncTaskAiFollowUp(id, kind, { enabled: false }, req.staff);
      res.json({ ok: true, enabled: false });
    } catch (e) {
      if (e.code === 'align-no-admin') return noAdmin(res);
      bad(res, sstr(e.message, 200));
    }
  });

  // ============================================================ AI follow-ups (AI-linked tasks)
  // A task can have an AI staff member chasing it on WhatsApp. Those chasers live in
  // `conditionalTasks` (one doc per task: task_<id>). The Scheduled Reminders page lists them
  // separately so a chaser left running on an already-completed task can be paused or stopped.
  const AI_FU_TASK_COLLECTIONS = { shared: 'tasks_for_all', assigned: 'tasks' };
  async function aiFollowUpRows(teamId) {
    const snap = await alignDb().collection('conditionalTasks').limit(300).get();
    const rows = [];
    for (const d of snap.docs) {
      const v = d.data() || {};
      if (!v.taskId) continue;                                  // dashboard-only chasers have no task
      const col = AI_FU_TASK_COLLECTIONS[v.taskKind === 'assigned' ? 'assigned' : 'shared'];
      let task = null;
      try {
        const t = await board(col).doc(String(v.taskId)).get();
        task = t.exists ? (t.data() || {}) : null;
      } catch (e) { task = null; }
      // Team scope: a chaser is only shown to the team that owns its task.
      if (!task || String(task.teamId || '') !== String(teamId)) continue;
      const history = Array.isArray(v.history) ? v.history.slice(-3) : [];
      rows.push({
        id: d.id,
        taskId: String(v.taskId),
        taskKind: v.taskKind === 'assigned' ? 'assigned' : 'shared',
        taskTitle: sstr(task.description || v.title, 300),
        taskStatus: sstr(task.status, 40),
        taskDone: String(task.status || '') === 'Done',
        taskDue: task.dueDate || null,
        status: sstr(v.status, 20) || 'active',
        stage: sstr(v.stage, 40),
        nextActionAt: Number(v.nextActionAt) || 0,
        attempts: Number(v.attempts) || 0,
        maxRetries: Number(v.maxRetries) || 0,
        target: sstr(v.target, 120),
        targetType: sstr(v.targetType, 20),
        agentName: sstr(v.agentName, 80),
        lastSentAt: Number(v.lastSentAt) || 0,
        lastReply: sstr(v.lastReply, 200),
        lastReplyAt: Number(v.lastReplyAt) || 0,
        history
      });
    }
    // A stopped chaser on a finished task is what the boss wants to see first.
    rows.sort((a, b) => (Number(b.taskDone) - Number(a.taskDone)) || ((b.status === 'active') - (a.status === 'active')) || (a.nextActionAt - b.nextActionAt));
    return rows;
  }

  app.get(api + '/ai/followups', requireStaff, async (req, res) => {
    try {
      const teamId = sstr(req.query.teamId, 80);
      if (!teamId) return bad(res, 'A team is required.');
      const rows = await aiFollowUpRows(teamId);
      res.json({ ok: true, items: rows, active: rows.filter(r => r.status === 'active').length, done: rows.filter(r => r.taskDone).length });
    } catch (e) {
      if (e.code === 'align-no-admin') return noAdmin(res);
      res.status(500).json({ ok: false, error: sstr(e.message, 200) });
    }
  });

  app.post(api + '/ai/followups/action', requireStaff, async (req, res) => {
    try {
      const b = req.body || {};
      const teamId = sstr(b.teamId, 80);
      const id = sstr(b.id, 120);
      const action = sstr(b.action, 20);
      if (!teamId || !id) return bad(res, 'A team and a follow-up id are required.');
      const ref = alignDb().collection('conditionalTasks').doc(id);
      const cur = await ref.get();
      if (!cur.exists) return bad(res, 'This AI follow-up no longer exists.', 404);
      const v = cur.data() || {};
      const col = AI_FU_TASK_COLLECTIONS[v.taskKind === 'assigned' ? 'assigned' : 'shared'];
      const t = v.taskId ? await board(col).doc(String(v.taskId)).get() : null;
      if (!t || !t.exists || String((t.data() || {}).teamId || '') !== teamId) return bad(res, 'This AI follow-up belongs to another team.', 403);
      if (action === 'pause') { await ref.set({ status: 'paused', pausedAt: Date.now(), pausedBy: (req.staff && req.staff.name) || '' }, { merge: true }); return res.json({ ok: true, status: 'paused' }); }
      if (action === 'resume') { await ref.set({ status: 'active', stage: 'pending_send', nextActionAt: Date.now() + 20000 }, { merge: true }); return res.json({ ok: true, status: 'active' }); }
      if (action === 'stop') { await ref.set({ status: 'stopped', stage: 'done', stoppedAt: Date.now(), stoppedBy: (req.staff && req.staff.name) || '' }, { merge: true }); return res.json({ ok: true, status: 'stopped' }); }
      if (action === 'delete') {
        await ref.delete();
        await board(col).doc(String(v.taskId)).set({ aiFollowUp: { enabled: false } }, { merge: true }).catch(() => {});
        return res.json({ ok: true, deleted: true });
      }
      return bad(res, 'Unknown action.');
    } catch (e) {
      if (e.code === 'align-no-admin') return noAdmin(res);
      bad(res, sstr(e.message, 200));
    }
  });

  // Who receives the AI's own WhatsApp automations (daily plan + the automatic DONE/OK answer)?
  // Those two are what keeps writing "nothing pending — all clear" after a task is finished, so
  // they are listed next to the per-task chasers and can be silenced one person at a time.
  const ALIGN_TZ_DAY = (ms = Date.now()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));

  app.get(api + '/ai/watch', requireStaff, async (req, res) => {
    try {
      const teamId = sstr(req.query.teamId, 80);
      if (!teamId) return bad(res, 'A team is required.');
      const day = ALIGN_TZ_DAY();
      const staffSnap = await board('staff').where('teamId', '==', teamId).limit(300).get();
      const muteSnap = await alignDb().collection('alignAiMute').limit(500).get().catch(() => null);
      const mute = new Map();
      if (muteSnap) muteSnap.forEach(d => { const v = d.data() || {}; mute.set(String(v.email || d.id || '').toLowerCase(), v); });
      // One query for today's digest docs (N single reads would take ~15s from this server).
      const digestByEmail = new Map();
      try {
        const dgSnap = await alignDb().collection('alignDigestDaily').where('date', '==', day).limit(500).get();
        dgSnap.forEach(d => {
          const g = d.data() || {};
          const e = String(g.email || '').toLowerCase();
          if (e) digestByEmail.set(e, g);
        });
      } catch (e) { /* no digest docs today */ }
      const people = [];
      for (const d of staffSnap.docs) {
        const v = d.data() || {};
        const email = String(v.email || '').toLowerCase();
        if (!email) continue;
        const wa = String(v.whatsappNumber || '').replace(/[^0-9]/g, '');
        const m = mute.get(email) || {};
        const g = digestByEmail.get(email) || null;
        people.push({
          email,
          name: sstr(v.name || email.split('@')[0], 80),
          wa,
          digestOn: m.digest !== false,
          replyOn: m.reply !== false,
          digestToday: g ? { morningSentAt: Number(g.morningSentAt) || 0, eveningSentAt: Number(g.eveningSentAt) || 0, items: Array.isArray(g.items) ? g.items.length : 0 } : null
        });
      }
      people.sort((a, b) => (Number(!!b.wa) - Number(!!a.wa)) || a.name.localeCompare(b.name));
      res.json({ ok: true, day, people, silenced: people.filter(p => !p.digestOn || !p.replyOn).length });
    } catch (e) {
      if (e.code === 'align-no-admin') return noAdmin(res);
      res.status(500).json({ ok: false, error: sstr(e.message, 200) });
    }
  });

  app.post(api + '/ai/watch/action', requireStaff, async (req, res) => {
    try {
      const b = req.body || {};
      const teamId = sstr(b.teamId, 80);
      const email = sstr(b.email, 160).toLowerCase();
      const kind = sstr(b.kind, 20);
      const on = b.on !== false;
      if (!teamId || !email) return bad(res, 'A team and a person are required.');
      if (!['digest', 'reply'].includes(kind)) return bad(res, 'Unknown automation.');
      const staffSnap = await board('staff').where('teamId', '==', teamId).limit(300).get();
      const mine = staffSnap.docs.some(d => String((d.data() || {}).email || '').toLowerCase() === email);
      if (!mine) return bad(res, 'That person is not in this team.', 403);
      const id = email.replace(/[^a-z0-9@._-]/g, '_').slice(0, 120);
      const ref = alignDb().collection('alignAiMute').doc(id);
      const patch = { email, updatedAt: Date.now(), updatedBy: (req.staff && req.staff.name) || '' };
      patch[kind] = !!on;
      await ref.set(patch, { merge: true });
      res.json({ ok: true, email, kind, on: !!on });
    } catch (e) {
      if (e.code === 'align-no-admin') return noAdmin(res);
      bad(res, sstr(e.message, 200));
    }
  });

  // ============================================================ push notifications
  // Web Push: the phone/laptop gets a real notification even when the app is closed.
  let pushModCache = null;
  const pushMod = async () => (pushModCache || (pushModCache = await import('./alignPush.mjs')));

  // Which identities does this staff member answer to? Task reminders address people by board
  // email (or handle), so a device is registered under every alias it can be reached on.
  async function pushIdentities(req) {
    const staff = (req && req.staff) || {};
    const emails = new Set();
    const add = (v) => { const e = String(v || '').trim().toLowerCase(); if (e) emails.add(e); };
    add(staff.handle);
    add(staff.handle ? staff.handle + '@staff.align.internal' : '');
    (Array.isArray(staff.aliases) ? staff.aliases : []).forEach(add);
    try {
      const snap = await board('staff').where('teamId', '==', (req.teamId || '')).limit(100).get();
      snap.forEach(d => {
        const v = d.data() || {};
        const h = String(v.handle || '').toLowerCase();
        const nm = String(v.name || '').toLowerCase();
        if (h === String(staff.handle || '').toLowerCase() || nm === String(staff.name || '').toLowerCase()) {
          add(v.email);
          add(h);
        }
      });
    } catch (e) { /* team directory is optional */ }
    if (staff.uid) {
      try {
        const u = await alignDb().doc(`${ALIGN_BASE}/users/${staff.uid}`).get();
        if (u.exists) add((u.data() || {}).email);
      } catch (e) { /* ignore */ }
    }
    return { uid: staff.uid || '', name: staff.name || staff.handle || '', emails: Array.from(emails) };
  }

  app.get(api + '/push/key', requireStaff, async (req, res) => {
    try {
      const p = await pushMod();
      res.json({ ok: true, key: p.pushPublicKey() });
    } catch (e) { bad(res, sstr(e.message, 160)); }
  });

  app.post(api + '/push/subscribe', requireStaff, async (req, res) => {
    try {
      const b = req.body || {};
      const p = await pushMod();
      const who = await pushIdentities(req);
      const id = await p.savePushSubscription(b.subscription || b, Object.assign({ ua: b.ua || '' }, who));
      authAudit({ action: 'push_subscribe', handle: req.staff.handle, note: who.emails.join(', ').slice(0, 120) });
      res.json({ ok: true, id, emails: who.emails });
    } catch (e) { bad(res, sstr(e.message, 160)); }
  });

  app.post(api + '/push/unsubscribe', requireStaff, async (req, res) => {
    try {
      const p = await pushMod();
      const endpoint = sstr((req.body || {}).endpoint, 500);
      if (!endpoint) return bad(res, 'Which device?');
      await p.removePushSubscription(endpoint);
      res.json({ ok: true });
    } catch (e) { bad(res, sstr(e.message, 160)); }
  });

  app.post(api + '/push/test', requireStaff, async (req, res) => {
    try {
      const p = await pushMod();
      const who = await pushIdentities(req);
      const r = await p.sendPush({
        title: '🔔 AlignTasks notifications work',
        body: 'This is a test. Task reminders will arrive here even when the app is closed.',
        url: '/aligntasks/',
        tag: 'align-test'
      }, { email: who.emails[0] });
      res.json({ ok: true, ...r, emails: who.emails });
    } catch (e) { bad(res, sstr(e.message, 160)); }
  });

  // ============================================================ personal tasks
  // Private to the signed-in staff member. No team gate; never shared.
  app.get(api + '/personal', requireStaff, async (req, res) => {
    try {
      const snap = await alignDb().collection(`${ALIGN_BASE}/users/${req.staff.uid}/personal_tasks`).limit(300).get();
      const items = [];
      snap.forEach(d => items.push({ id: d.id, ...d.data() }));
      res.json({ ok: true, tasks: items });
    } catch (e) {
      if (e.code === 'align-no-admin') return noAdmin(res);
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  app.post(api + '/personal', requireStaff, async (req, res) => {
    try {
      const b = req.body || {};
      const desc = sstr(b.description || b.text, 500).trim();
      if (!desc) return bad(res, 'Describe the task.');
      const doc = {
        description: desc,
        category: sstr(b.category, 60) || 'General',
        priority: ['urgent', 'high', 'normal', 'low'].includes(b.priority) ? b.priority : 'normal',
        dueDate: sstr(b.dueDate, 40),
        notes: sstr(b.notes, 1000),
        repeat: { type: sstr(b.repeat, 20) || 'none' },
        status: 'To Do',
        isPersonal: true,
        ownerUid: req.staff.uid,
        ownerName: req.staff.name,
        createdByUid: req.staff.uid,
        createdByName: req.staff.name,
        createdAt: new Date(),
        updatedAt: new Date()
      };
      const ref = await alignDb().collection(`${ALIGN_BASE}/users/${req.staff.uid}/personal_tasks`).add(doc);
      res.json({ ok: true, task: { id: ref.id, ...doc } });
    } catch (e) {
      if (e.code === 'align-no-admin') return noAdmin(res);
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  app.patch(api + '/personal/:id', requireStaff, async (req, res) => {
    try {
      const b = req.body || {};
      const patch = { updatedAt: new Date(), updatedByUid: req.staff.uid, updatedByName: req.staff.name };
      if (b.description !== undefined) patch.description = sstr(b.description, 500);
      if (b.category !== undefined) patch.category = sstr(b.category, 60);
      if (b.priority !== undefined) patch.priority = sstr(b.priority, 20);
      if (b.dueDate !== undefined) patch.dueDate = sstr(b.dueDate, 40);
      if (b.notes !== undefined) patch.notes = sstr(b.notes, 1000);
      if (b.repeat !== undefined) patch.repeat = { type: sstr(b.repeat, 20) || 'none' };
      if (b.status !== undefined) {
        patch.status = b.status === 'Done' ? 'Done' : 'To Do';
        if (patch.status === 'Done') {
          patch.completedAt = new Date();
          patch.completedByUid = req.staff.uid;
          patch.completedByName = req.staff.name;
        } else {
          patch.completedAt = null;
          patch.completedByUid = null;
          patch.completedByName = null;
        }
      }
      await alignDb().doc(`${ALIGN_BASE}/users/${req.staff.uid}/personal_tasks/${req.params.id}`).set(patch, { merge: true });
      res.json({ ok: true });
    } catch (e) {
      if (e.code === 'align-no-admin') return noAdmin(res);
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  app.delete(api + '/personal/:id', requireStaff, async (req, res) => {
    try {
      await alignDb().doc(`${ALIGN_BASE}/users/${req.staff.uid}/personal_tasks/${req.params.id}`).delete();
      res.json({ ok: true });
    } catch (e) {
      if (e.code === 'align-no-admin') return noAdmin(res);
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  // ============================================================ team tasks (gated + stamped)
  // kind: 'shared' -> tasks_for_all, 'assigned' -> tasks
  const collectionFor = (kind) => (kind === 'shared' ? 'tasks_for_all' : 'tasks');

  app.get(api + '/tasks', requireStaff, async (req, res) => {
    try {
      const teamId = sstr(req.query.teamId, 80);
      if (!teamId) return bad(res, 'A team is required.');
      const out = { shared: [], assigned: [], mine: [] };

      const sharedSnap = await board('tasks_for_all').where('teamId', '==', teamId).limit(500).get();
      sharedSnap.forEach(d => out.shared.push({ id: d.id, kind: 'shared', ...d.data() }));

      const assignedSnap = await board('tasks').where('teamId', '==', teamId).limit(500).get();
      assignedSnap.forEach(d => {
        const t = d.data() || {};
        // 🔒 Privacy: an individual task is visible ONLY to its assignee.
        const visible = !t.assigneeUid
          ? true                                   // unassigned pool is shared work
          : (t.assigneeUid === req.staff.uid || t.assigneeEmail === req.staff.handle);
        if (visible) out.assigned.push({ id: d.id, kind: 'assigned', ...t });
      });
      out.mine = out.assigned.filter(t => t.assigneeUid === req.staff.uid);
      res.json({ ok: true, ...out });
    } catch (e) {
      if (e.code === 'align-no-admin') return noAdmin(res);
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  app.post(api + '/task/create', requireStaff, async (req, res) => {
    try {
      const b = req.body || {};
      const teamId = sstr(b.teamId, 80);
      // A task without a team id is invisible to everyone and breaks the board's
      // team-scoped read rule, so never accept one.
      if (!teamId) return bad(res, 'No team selected. Reload the page and try again.');

      const desc = sstr(b.description, 1000).trim();
      if (!desc) return bad(res, 'Describe the task.');

      const kind = b.kind === 'assigned' ? 'assigned' : 'shared';
      const now = Date.now();
      const stamp = stampOf(req.staff);
      const doc = {
        description: desc,
        status: 'To Do',
        teamId,
        createdAt: new Date(),
        createdBy: req.staff.handle,
        createdByUid: stamp.uid,
        createdByName: stamp.name,
        updatedAt: new Date(),
        updatedByUid: stamp.uid,
        updatedByName: stamp.name
      };
      if (b.dueDate) doc.dueDate = sstr(b.dueDate, 40);
      if (b.priority) doc.priority = sstr(b.priority, 20);
      if (Array.isArray(b.comments)) doc.comments = b.comments.slice(0, 50);
      const repeatType = sstr(b.repeat, 20);
      if (repeatType && repeatType !== 'none') doc.repeat = { type: repeatType };

      // A general task can be given to one person (responsible) or left to anyone.
      const who = sstr(b.assigneeHandle || b.assigneeEmail, 80).trim();
      if (kind === 'assigned' && !who) return bad(res, 'Choose who this task is for.');
      if (who) {
        const target = getStaffByHandle(who);
        if (!target) return bad(res, 'No staff member named "' + who + '".');
        doc.assigneeUid = target.uid;
        doc.assigneeEmail = target.handle;
        doc.assigneeName = target.name;
        doc.assignedByUid = stamp.uid;
        doc.assignedByName = stamp.name;
        doc.assignedAt = new Date();
      } else if (kind === 'shared') {
        // Unassigned: any team member may take it.
        doc.assigneeEmail = '';
        doc.assigneeName = '';
      }

      const ref = await board(collectionFor(kind)).add(doc);
      const aiCfg = sanitizeAiFollowUp(b.aiFollowUp);
      if (aiCfg && aiCfg.enabled) {
        doc.aiFollowUp = aiCfg;
        await ref.set({ aiFollowUp: aiCfg }, { merge: true });
        await syncTaskAiFollowUp(ref.id, kind, Object.assign({ title: desc }, aiCfg), req.staff);
      } else if (aiCfg) {
        await ref.set({ aiFollowUp: { enabled: false } }, { merge: true });
      }
      await auditTaskEvent(ref.id, 'created', stamp, { teamId, kind, description: desc });
      res.json({ ok: true, task: { id: ref.id, kind, ...doc } });
    } catch (e) {
      if (e.code === 'align-no-admin') return noAdmin(res);
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  app.post(api + '/task/update', requireStaff, async (req, res) => {
    try {
      const b = req.body || {};
      const teamId = sstr(b.teamId, 80);

      const id = sstr(b.id, 120);
      const kind = b.kind === 'assigned' ? 'assigned' : 'shared';
      if (!id) return bad(res, 'A task id is required.');

      const ref = board(collectionFor(kind)).doc(id);
      const cur = await ref.get();
      if (!cur.exists) return bad(res, 'Task not found.', 404);
      const existing = cur.data() || {};
      if (existing.teamId && existing.teamId !== teamId) return bad(res, 'That task belongs to another team.', 403);
      // Any team member may change it with the shared action password ("anything" rule).
      if (kind === 'assigned' && existing.assigneeUid && existing.assigneeUid !== req.staff.uid && req.staff.role !== 'owner' && !actionPasswordOk(b)) {
        return bad(res, 'This task belongs to someone else — enter the action password to change it.', 403);
      }

      const stamp = stampOf(req.staff);
      const patch = { updatedAt: new Date(), updatedByUid: stamp.uid, updatedByName: stamp.name };      if (!existing.teamId) patch.teamId = teamId;
      if (b.description !== undefined) patch.description = sstr(b.description, 1000);
      if (b.dueDate !== undefined) patch.dueDate = sstr(b.dueDate, 40);
      if (b.priority !== undefined) patch.priority = sstr(b.priority, 20);
      if (b.status !== undefined) {
        patch.status = sstr(b.status, 20) === 'Done' ? 'Done' : 'To Do';
        if (patch.status === 'Done') {
          patch.completedAt = new Date();
          patch.completedByUid = stamp.uid;
          patch.completedByName = stamp.name;
        } else {
          patch.completedAt = null;
          patch.completedByUid = null;
          patch.completedByName = null;
        }
      }
      if (b.assigneeHandle !== undefined) {
        const who = sstr(b.assigneeHandle, 80).trim();
        if (!who) {
          patch.assigneeUid = null; patch.assigneeEmail = null; patch.assigneeName = null;
        } else {
          const target = getStaffByHandle(who);
          if (!target) return bad(res, 'No staff member named "' + who + '".');
          patch.assigneeUid = target.uid;
          patch.assigneeEmail = target.handle;
          patch.assigneeName = target.name;
          patch.assignedByUid = stamp.uid;
          patch.assignedByName = stamp.name;
          patch.assignedAt = Date.now();
        }
      }

      await ref.set(patch, { merge: true });
      // 🤖 AI follow-up config travels with the task (creating / updating / removing the chaser).
      if (b.aiFollowUp !== undefined) {
        const aiCfg = sanitizeAiFollowUp(b.aiFollowUp);
        if (aiCfg && aiCfg.enabled) {
          await ref.set({ aiFollowUp: aiCfg }, { merge: true });
          await syncTaskAiFollowUp(id, kind, Object.assign({ title: patch.description || existing.description || '' }, aiCfg), req.staff);
        } else {
          await ref.set({ aiFollowUp: { enabled: false } }, { merge: true });
          await syncTaskAiFollowUp(id, kind, { enabled: false }, req.staff);
        }
      }
      // Only a real change to the task counts as an edit — a comment must never make a task
      // look "edited". The changed fields are kept so the board can say WHAT was modified.
      const changes = [];
      if (patch.description !== undefined && String(patch.description) !== String(existing.description || '')) changes.push('text');
      if (patch.dueDate !== undefined && String(patch.dueDate || '') !== String(existing.dueDate || '')) changes.push('due date');
      if (patch.priority !== undefined && String(patch.priority || '') !== String(existing.priority || '')) changes.push('priority');
      if (patch.assigneeEmail !== undefined && String(patch.assigneeEmail || '') !== String(existing.assigneeEmail || '')) changes.push('assignee');
      if (patch.projectId !== undefined && String(patch.projectId || '') !== String(existing.projectId || '')) changes.push('project');
      if (changes.length) {
        const log = Array.isArray(existing.editLog) ? existing.editLog.slice(-19) : [];
        log.push({ by: stamp.name, at: Date.now(), fields: changes });
        await ref.set({
          editedAt: new Date(),
          editedByUid: stamp.uid,
          editedByName: stamp.name,
          editedFields: changes,
          editLog: log
        }, { merge: true });
      }
      await auditTaskEvent(id, patch.status === 'Done' ? 'completed' : 'updated', stamp, { teamId, kind });
      res.json({ ok: true, edited: changes.length > 0, fields: changes });
    } catch (e) {
      if (e.code === 'align-no-admin') return noAdmin(res);
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  // Add a comment. Gated + attributed by the server so the author is truthful.
  app.post(api + '/task/comment', requireStaff, async (req, res) => {
    try {
      const b = req.body || {};
      const teamId = sstr(b.teamId, 80);

      const id = sstr(b.id, 120);
      const kind = b.kind === 'assigned' ? 'assigned' : 'shared';
      const text = sstr(b.text, 800).trim();
      if (!id) return bad(res, 'A task id is required.');
      if (!text) return bad(res, 'Write a comment first.');

      const ref = board(collectionFor(kind)).doc(id);
      const cur = await ref.get();
      if (!cur.exists) return bad(res, 'Task not found.', 404);
      const existing = cur.data() || {};
      if (existing.teamId && existing.teamId !== teamId) return bad(res, 'That task belongs to another team.', 403);
      // Any team member may change it with the shared action password ("anything" rule).
      if (kind === 'assigned' && existing.assigneeUid && existing.assigneeUid !== req.staff.uid && req.staff.role !== 'owner' && !actionPasswordOk(b)) {
        return bad(res, 'This task belongs to someone else — enter the action password to change it.', 403);
      }

      const stamp = stampOf(req.staff);
      const comments = Array.isArray(existing.comments) ? existing.comments.slice(-49) : [];
      comments.push({
        text,
        authorUid: stamp.uid,
        authorHandle: stamp.handle,
        authorName: stamp.name,
        createdAt: Date.now()
      });
      // A comment is a conversation, not a modification of the task: it must NOT touch the
      // edit stamps (that made every commented task show "Edited by …").
      await ref.set({
        comments,
        lastCommentAt: new Date(),
        lastCommentByUid: stamp.uid,
        lastCommentByName: stamp.name,
        commentCount: comments.length
      }, { merge: true });
      await auditTaskEvent(id, 'commented', stamp, { teamId, kind, description: text.slice(0, 120) });
      res.json({ ok: true, comments });
    } catch (e) {
      if (e.code === 'align-no-admin') return noAdmin(res);
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  app.post(api + '/task/delete', requireStaff, async (req, res) => {    try {
      const b = req.body || {};
      const teamId = sstr(b.teamId, 80);

      const id = sstr(b.id, 120);
      const kind = b.kind === 'assigned' ? 'assigned' : 'shared';
      if (!id) return bad(res, 'A task id is required.');

      const ref = board(collectionFor(kind)).doc(id);
      const cur = await ref.get();
      if (!cur.exists) return bad(res, 'Task not found.', 404);
      const existing = cur.data() || {};
      if (existing.teamId && existing.teamId !== teamId) return bad(res, 'That task belongs to another team.', 403);
      // Any team member may change it with the shared action password ("anything" rule).
      if (kind === 'assigned' && existing.assigneeUid && existing.assigneeUid !== req.staff.uid && req.staff.role !== 'owner' && !actionPasswordOk(b)) {
        return bad(res, 'This task belongs to someone else — enter the action password to change it.', 403);
      }

      await ref.delete();
      await alignDb().collection('conditionalTasks').doc('task_' + id).delete().catch(() => {});   // stop the AI chaser too
      await auditTaskEvent(id, 'deleted', stampOf(req.staff), { teamId, kind });
      res.json({ ok: true });
    } catch (e) {
      if (e.code === 'align-no-admin') return noAdmin(res);
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  app.get(api + '/task/events', requireStaff, async (req, res) => {
    try {
      const id = sstr(req.query.taskId, 120);
      let q = board('taskEvents').orderBy('at', 'desc').limit(Number(req.query.max) || 60);
      if (id) q = board('taskEvents').where('taskId', '==', id).orderBy('at', 'desc').limit(60);
      const snap = await q.get();
      const events = [];
      snap.forEach(d => events.push({ id: d.id, ...d.data() }));
      res.json({ ok: true, events });
    } catch (e) {
      if (e.code === 'align-no-admin') return noAdmin(res);
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  // ---------------------------------------------------------------- Voice Note -> AI Task Summary
  // 1) Audio -> transcript via waWebClient.transcribeAudioBuffer (Qwen3-ASR-Flash first, Gemini fallback)
  // 2) Transcript -> clean actionable task JSON via Qwen (QWEN_TEXT_MODEL), with DeepSeek & Gemini fallbacks
  // Static rules sit first (prefix-cache friendly via promptCache.orderParts).
  const VOICE_TASK_STABLE_RULES = [
    'You are AlignTasks Voice Assistant. Turn the speaker\'s voice transcript (may be Urdu, Hindi, Roman Urdu, English, Arabic, or a mix) into clean, actionable task(s).',
    'Rules:',
    '1. Produce a crisp, well-written, actionable task summary with zero filler words ("um", "ek kaam karo", "please add", "acha", etc.).',
    '2. Preserve all important details exactly: names, companies, phone numbers, amounts, currencies, dates/times, container/BL/invoice/order numbers.',
    '3. Write the task summary in clear, natural English by default unless the speaker explicitly asks to write it in Urdu or Arabic. NEVER output Devanagari/Hindi script.',
    '4. If the speaker clearly describes 2 or more separate, independent tasks, list each one cleanly in the "tasks" array (max 5). Otherwise put a single concise summary in both "summary" and "tasks" (1 item).',
    '5. If a specific due date or time is spoken, resolve it relative to the current date/time provided at the end and return "dueDate" as "YYYY-MM-DDTHH:MM" (24-hour local time); otherwise return "".',
    '6. Set "priority" to "urgent", "high", or "normal" based on tone and wording.',
    '7. If a team member name from the provided staff list is clearly assigned, return their exact name in "assigneeHint"; otherwise return "".',
    '8. Keep "notes" concise (only extra background details that do not fit in a crisp 1-2 line task summary, otherwise "").',
    '9. Return ONLY valid JSON matching this schema: {"summary": string, "tasks": string[], "notes": string, "dueDate": string, "priority": "normal"|"high"|"urgent", "assigneeHint": string}.'
  ].join('\n');
  let voiceTaskLastShape = '';

  let cachedAlignAiSettings = null;
  let cachedAlignAiSettingsAt = 0;
  async function loadMainAiSettings() {
    if (cachedAlignAiSettings && (Date.now() - cachedAlignAiSettingsAt) < 120000) return cachedAlignAiSettings;
    let d = {};
    try {
      if (mainDb) {
        const snap = await fsGetDoc(fsDoc(mainDb, 'appData', 'settings'));
        if (snap.exists()) d = snap.data() || {};
      }
    } catch (e) { /* env fallback */ }
    cachedAlignAiSettings = d;
    cachedAlignAiSettingsAt = Date.now();
    return d;
  }

  function parseVoiceTaskJson(rawText, fallbackTranscript) {
    let parsed = null;
    try {
      parsed = JSON.parse(String(rawText || '').replace(/^```json\s*|\s*```$/gi, '').trim());
    } catch (_) {
      const cleaned = String(rawText || '').trim();
      if (cleaned) parsed = { summary: cleaned, tasks: [cleaned], notes: '', dueDate: '', priority: 'normal', assigneeHint: '' };
    }
    if (!parsed) return null;
    const summary = sstr(parsed.summary || '', 1500).trim();
    const tasks = Array.isArray(parsed.tasks)
      ? parsed.tasks.map(t => sstr(t, 1500).trim()).filter(Boolean).slice(0, 5)
      : [];
    if (!tasks.length && summary) tasks.push(summary);
    const finalSummary = summary || tasks[0] || sstr(fallbackTranscript || '', 1500).trim();
    if (!finalSummary) return null;
    const dueRaw = sstr(parsed.dueDate || '', 30).trim();
    const dueDate = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(dueRaw) ? dueRaw.slice(0, 16) : '';
    const prioRaw = String(parsed.priority || 'normal').trim().toLowerCase();
    const priority = (prioRaw === 'urgent' || prioRaw === 'high') ? prioRaw : 'normal';
    return {
      summary: finalSummary,
      tasks: tasks.length ? tasks : [finalSummary],
      notes: sstr(parsed.notes || '', 1000).trim(),
      dueDate,
      priority,
      assigneeHint: sstr(parsed.assigneeHint || '', 80).trim()
    };
  }

  app.post(api + '/voice-task', requireStaff, async (req, res) => {
    try {
      const b = req.body || {};
      const rawAudio = String(b.audioBase64 || '').replace(/^data:[^;]+;base64,/, '').trim();
      if (!rawAudio) return bad(res, 'Audio recording is empty.');
      if (rawAudio.length > 16 * 1024 * 1024) return bad(res, 'Audio recording is too large (max ~12 MB).', 413);

      const rawMime = String(b.mimeType || 'audio/webm').split(';')[0].trim().toLowerCase();
      const allowedMimes = new Set([
        'audio/webm', 'audio/mp4', 'audio/m4a', 'audio/x-m4a',
        'audio/ogg', 'audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/aac', 'audio/flac', 'audio/3gpp'
      ]);
      const mimeType = allowedMimes.has(rawMime)
        ? (rawMime === 'audio/m4a' || rawMime === 'audio/x-m4a' ? 'audio/mp4' : (rawMime === 'audio/mp3' ? 'audio/mpeg' : rawMime))
        : 'audio/webm';

      const audioBuffer = Buffer.from(rawAudio, 'base64');
      if (!audioBuffer.length) return bad(res, 'Audio recording is empty.');

      const sectionKind = sstr(b.sectionKind || 'tasks_for_all', 40);
      const sectionTitle = sstr(b.sectionTitle || 'Tasks', 120);
      const staffNames = Array.isArray(b.staffNames)
        ? b.staffNames.map(x => sstr(x, 60).trim()).filter(Boolean).slice(0, 40)
        : [];
      const tz = sstr(b.timezone || 'Asia/Dubai', 60);
      const nowIso = sstr(b.nowLocal || new Date().toISOString(), 60);

      // Step 1: Resolve all configured server AI keys (env first, main appData/settings fallback)
      const st = await loadMainAiSettings();
      const openaiKey = String(process.env.OPENAI_API_KEY || st.OPENAI_API_KEY || '').trim();
      const openaiBase = String(process.env.OPENAI_BASE_URL || st.OPENAI_BASE_URL || OPENAI_BASE).replace(/\/+$/, '');
      const qwenKey = String(process.env.QWEN_API_KEY || process.env.DASHSCOPE_API_KEY || st.QWEN_API_KEY || st.DASHSCOPE_API_KEY || '').trim();
      const qwenBase = String(process.env.QWEN_BASE_URL || st.QWEN_BASE_URL || DASHSCOPE_COMPAT_BASE).replace(/\/+$/, '');
      const ds = resolveDeepSeek(st);
      const geminiKey = String(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || st.GEMINI_API_KEY || st.geminiApiKey || '').trim();

      const asrErrors = [];
      let transcript = sstr(b.transcript || '', 4000).trim();

      // Step 1a: OpenAI Audio Transcription (gpt-4o-mini-transcribe -> whisper-1) — accepts wav/webm/mp4/ogg/m4a/mp3 natively
      if (!transcript && openaiKey) {
        const extMap = {
          'audio/wav': 'wav', 'audio/webm': 'webm', 'audio/mp4': 'm4a',
          'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/aac': 'aac', 'audio/flac': 'flac'
        };
        const ext = extMap[mimeType] || 'wav';
        for (const asrModel of ['gpt-4o-mini-transcribe', 'whisper-1']) {
          const t0 = Date.now();
          try {
            const fd = new FormData();
            fd.append('file', new Blob([audioBuffer], { type: mimeType }), 'voice.' + ext);
            fd.append('model', asrModel);
            fd.append('prompt', 'Speaker may use Urdu, Roman Urdu, Hindi, English, or Arabic. Write Urdu/Hindi in Roman Urdu or English, never Devanagari script.');
            const r = await fetch(openaiBase + '/audio/transcriptions', {
              method: 'POST',
              headers: { Authorization: 'Bearer ' + openaiKey },
              body: fd,
              signal: AbortSignal.timeout(40000)
            });
            const j = await r.json().catch(() => ({}));
            const txt = String((j && j.text) || '').trim();
            recordAiCall({
              provider: 'openai',
              model: asrModel,
              area: 'AlignTasks Voice ASR',
              status: (r.ok && txt) ? 'success' : 'failed',
              error: r.ok ? (txt ? undefined : 'empty transcript') : ((j && j.error && j.error.message) || ('HTTP ' + r.status)),
              tokensIn: Number(j?.usage?.input_tokens) || 0,
              tokensOut: Number(j?.usage?.output_tokens) || 0,
              cachedTokens: 0,
              prompt: `[voice-asr:${sectionKind}] ${mimeType} (${audioBuffer.length}B)`,
              response: txt,
              durationMs: Date.now() - t0
            });
            if (r.ok && txt) {
              transcript = sstr(txt, 4000).trim();
              break;
            }
            asrErrors.push(`OpenAI ${asrModel}: ${(j && j.error && j.error.message) || ('HTTP ' + r.status)}`);
          } catch (e) {
            asrErrors.push(`OpenAI ${asrModel}: ${(e && e.message) || e}`);
          }
        }
      }

      // Step 1b: Qwen3-ASR-Flash (DashScope) directly with exact error capture
      if (!transcript && qwenKey) {
        const t0 = Date.now();
        try {
          const cut = qwenBase.indexOf('/compatible-mode');
          const nativeBase = (cut > 0 ? qwenBase.slice(0, cut) : qwenBase).replace(/\/+$/, '') + '/api/v1';
          const asrModel = String(process.env.QWEN_ASR_MODEL || st.QWEN_ASR_MODEL || 'qwen3-asr-flash').trim();
          const dataUri = 'data:' + mimeType + ';base64,' + rawAudio;
          const r = await fetch(nativeBase + '/services/aigc/multimodal-generation/generation', {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + qwenKey, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              model: asrModel,
              input: {
                messages: [
                  { role: 'user', content: [{ audio: dataUri }] }
                ]
              }
            }),
            signal: AbortSignal.timeout(40000)
          });
          const raw = await r.text();
          let j = {};
          try { j = JSON.parse(raw); } catch (_) { /* ignore */ }
          const c = j?.output?.choices?.[0]?.message?.content;
          const txt = (Array.isArray(c) ? c.map(x => x.text || '').join(' ') : String(c || '')).trim();
          recordAiCall({
            provider: 'qwen',
            model: asrModel,
            area: 'AlignTasks Voice ASR',
            status: (r.ok && txt) ? 'success' : 'failed',
            error: r.ok ? (txt ? undefined : 'empty transcript') : (j?.message || j?.code || ('HTTP ' + r.status)),
            tokensIn: Number(j?.usage?.input_tokens) || 0,
            tokensOut: Number(j?.usage?.output_tokens) || 0,
            cachedTokens: 0,
            prompt: `[voice-asr:${sectionKind}] ${mimeType} (${audioBuffer.length}B)`,
            response: txt,
            durationMs: Date.now() - t0
          });
          if (r.ok && txt) {
            transcript = sstr(txt, 4000).trim();
          } else {
            asrErrors.push(`Qwen ASR: ${j?.message || j?.code || ('HTTP ' + r.status)}`);
          }
        } catch (e) {
          asrErrors.push(`Qwen ASR: ${(e && e.message) || e}`);
        }
      }

      const semiBlock = [
        `Target section: ${sectionTitle} (${sectionKind})`,
        staffNames.length ? `Team members: ${staffNames.join(', ')}` : ''
      ].filter(Boolean).join('\n');

      // Step 2: Summarize transcript -> structured task JSON (OpenAI Luna -> Qwen -> DeepSeek -> direct transcript)
      if (transcript) {
        const volatileBlock = `Current local date/time (${tz}): ${nowIso}\nVoice transcript:\n${transcript}`;
        const promptParts = { stable: [VOICE_TASK_STABLE_RULES], semi: [semiBlock], volatile: [volatileBlock] };
        const systemPrompt = orderParts({ stable: promptParts.stable, semi: promptParts.semi });
        const fp = stableFingerprint(promptParts.stable);
        const shapeKey = fp + ':' + (staffNames.length ? 's' : 'n');
        if (shapeKey !== voiceTaskLastShape) {
          voiceTaskLastShape = shapeKey;
          logCacheShape('align-voice-task', cacheStats(promptParts), fp);
        }

        // 2a) OpenAI direct (LUNA_TEXT_MODEL — cheapest & verified live; uses max_completion_tokens, omits temperature)
        if (openaiKey) {
          const t0 = Date.now();
          try {
            const r = await fetch(openaiBase + '/chat/completions', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + openaiKey },
              body: JSON.stringify({
                model: LUNA_TEXT_MODEL,
                max_completion_tokens: 600,
                response_format: { type: 'json_object' },
                messages: [
                  { role: 'system', content: systemPrompt },
                  { role: 'user', content: volatileBlock }
                ]
              }),
              signal: AbortSignal.timeout(30000)
            });
            const j = await r.json().catch(() => ({}));
            const rawText = String(j?.choices?.[0]?.message?.content || '').trim();
            recordAiCall({
              provider: 'openai',
              model: LUNA_TEXT_MODEL,
              area: 'AlignTasks Voice Task',
              status: r.ok ? 'success' : 'failed',
              error: r.ok ? undefined : (j?.error?.message || ('HTTP ' + r.status)),
              tokensIn: Number(j?.usage?.prompt_tokens) || 0,
              tokensOut: Number(j?.usage?.completion_tokens) || 0,
              cachedTokens: cachedTokensFrom(j),
              prompt: `[voice-task:${sectionKind}] ${transcript.slice(0, 200)}`,
              response: rawText,
              durationMs: Date.now() - t0
            });
            if (r.ok && rawText) {
              const out = parseVoiceTaskJson(rawText, transcript);
              if (out) return res.json({ ok: true, model: LUNA_TEXT_MODEL, transcript, ...out });
            }
          } catch (e) {
            console.warn('[ALIGN VOICE] OpenAI summarize error:', (e && e.message) || e);
          }
        }

        // 2b) Qwen fallback
        if (qwenKey) {
          const t0 = Date.now();
          try {
            const r = await fetch(qwenBase + '/chat/completions', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + qwenKey },
              body: JSON.stringify({
                model: QWEN_TEXT_MODEL,
                enable_thinking: false,
                temperature: 0.2,
                max_tokens: 500,
                response_format: { type: 'json_object' },
                messages: [
                  { role: 'system', content: systemPrompt },
                  { role: 'user', content: volatileBlock }
                ]
              }),
              signal: AbortSignal.timeout(30000)
            });
            const j = await r.json().catch(() => ({}));
            const rawText = String(j?.choices?.[0]?.message?.content || '').trim();
            recordAiCall({
              provider: 'qwen',
              model: QWEN_TEXT_MODEL,
              area: 'AlignTasks Voice Task',
              status: r.ok ? 'success' : 'failed',
              error: r.ok ? undefined : (j?.error?.message || ('HTTP ' + r.status)),
              tokensIn: Number(j?.usage?.prompt_tokens) || 0,
              tokensOut: Number(j?.usage?.completion_tokens) || 0,
              cachedTokens: cachedTokensFrom(j),
              prompt: `[voice-task:${sectionKind}] ${transcript.slice(0, 200)}`,
              response: rawText,
              durationMs: Date.now() - t0
            });
            if (r.ok && rawText) {
              const out = parseVoiceTaskJson(rawText, transcript);
              if (out) return res.json({ ok: true, model: QWEN_TEXT_MODEL, transcript, ...out });
            }
          } catch (e) {
            console.warn('[ALIGN VOICE] Qwen summarize error:', (e && e.message) || e);
          }
        }

        // 2c) DeepSeek fallback
        if (ds.key) {
          const t0 = Date.now();
          try {
            const r = await fetch(ds.base + '/chat/completions', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + ds.key },
              body: JSON.stringify({
                model: ds.model,
                ...deepseekFetchExtras(ds.base),
                temperature: 0.2,
                max_tokens: 500,
                response_format: { type: 'json_object' },
                messages: [
                  { role: 'system', content: systemPrompt },
                  { role: 'user', content: volatileBlock }
                ]
              }),
              signal: AbortSignal.timeout(30000)
            });
            const j = await r.json().catch(() => ({}));
            const rawText = String(j?.choices?.[0]?.message?.content || '').trim();
            recordAiCall({
              provider: 'deepseek',
              model: ds.model,
              area: 'AlignTasks Voice Task',
              status: r.ok ? 'success' : 'failed',
              error: r.ok ? undefined : (j?.error?.message || ('HTTP ' + r.status)),
              tokensIn: Number(j?.usage?.prompt_tokens) || 0,
              tokensOut: Number(j?.usage?.completion_tokens) || 0,
              cachedTokens: cachedTokensFrom(j),
              prompt: `[voice-task:${sectionKind}] ${transcript.slice(0, 200)}`,
              response: rawText,
              durationMs: Date.now() - t0
            });
            if (r.ok && rawText) {
              const out = parseVoiceTaskJson(rawText, transcript);
              if (out) return res.json({ ok: true, model: ds.model, transcript, ...out });
            }
          } catch (e) {
            console.warn('[ALIGN VOICE] DeepSeek summarize error:', (e && e.message) || e);
          }
        }

        // 2d) Guaranteed fallback: never lose a working transcript even if text LLM is busy
        return res.json({
          ok: true,
          model: 'asr-direct',
          summary: transcript,
          tasks: [transcript],
          notes: '',
          dueDate: '',
          priority: 'normal',
          assigneeHint: '',
          transcript
        });
      }

      // Step 3: Last-resort Gemini multimodal fallback (only when both OpenAI and Qwen ASR failed)
      if (geminiKey) {
        const volatileBlock = `Current local date/time (${tz}): ${nowIso}\nAnalyze the attached audio and return the JSON task summary.`;
        const promptParts = { stable: [VOICE_TASK_STABLE_RULES], semi: [semiBlock], volatile: [volatileBlock] };
        const promptText = orderParts(promptParts);
        for (const model of GEMINI_AUDIO_CHAIN) {
          const t0 = Date.now();
          try {
            const r = await fetch(
              'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent?key=' + encodeURIComponent(geminiKey),
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  contents: [{
                    role: 'user',
                    parts: [
                      { text: promptText },
                      { inlineData: { mimeType, data: rawAudio } }
                    ]
                  }],
                  generationConfig: {
                    responseMimeType: 'application/json',
                    temperature: 0.2,
                    maxOutputTokens: 500
                  }
                }),
                signal: AbortSignal.timeout(45000)
              }
            );
            const j = await r.json().catch(() => ({}));
            const rawText = String(j?.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
            recordAiCall({
              provider: 'gemini',
              model,
              area: 'AlignTasks Voice Task',
              status: r.ok ? 'success' : 'failed',
              error: r.ok ? undefined : ((j && j.error && j.error.message) || ('HTTP ' + r.status)),
              tokensIn: Number(j?.usageMetadata?.promptTokenCount) || 0,
              tokensOut: Number(j?.usageMetadata?.candidatesTokenCount) || 0,
              cachedTokens: cachedTokensFrom(j),
              prompt: `[voice-task-direct:${sectionKind}] ${sectionTitle}`,
              response: rawText,
              durationMs: Date.now() - t0
            });
            if (!r.ok) {
              asrErrors.push(`Gemini ${model}: ${(j && j.error && j.error.message) || ('HTTP ' + r.status)}`);
              continue;
            }
            const out = parseVoiceTaskJson(rawText, '');
            if (out) return res.json({ ok: true, model, transcript: '', ...out });
          } catch (err) {
            asrErrors.push(`Gemini ${model}: ${(err && err.message) || err}`);
          }
        }
      }

      const detail = asrErrors.length
        ? asrErrors.slice(0, 3).join(' | ')
        : 'No speech AI key is configured (set OPENAI_API_KEY or QWEN_API_KEY).';
      return bad(res, 'Could not analyze the voice note — ' + detail, 422);
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message || 'Voice analysis failed' });
    }
  });

  console.log('[ALIGN]    routes: login, team unlock, personal tasks, stamped task writes, voice-task AI, audit');
}

// Append-only audit trail for task activity.
async function auditTaskEvent(taskId, action, stamp, meta = {}) {
  try {
    await board('taskEvents').add({
      taskId: sstr(taskId, 120),
      action: sstr(action, 30),
      byUid: stamp.uid,
      byName: stamp.name,
      byHandle: stamp.handle,
      teamId: sstr(meta.teamId, 80),
      kind: sstr(meta.kind, 20),
      description: sstr(meta.description, 200),
      at: Date.now()
    });
  } catch (e) { /* auditing must never break a write */ }
}

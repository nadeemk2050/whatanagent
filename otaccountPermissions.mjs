// ============================================================================
// 🔐 OTACCOUNTS — role enforcement (server side)
// ============================================================================
// The capability list lives in otaccount-ui/src/permissions.js, and both the UI
// and this module import it, so the two can never disagree about what a role
// may do. That file must stay dependency-free (no React, no browser APIs).
//
// Rules:
//   • the OWNER (first real account of the site) always has every capability;
//   • the shared/anonymous workspace is read-only;
//   • every other account gets the powers of its saved role, with the owner's
//     overrides from the "Roles & Capabilities" screen applied on top;
//   • a write we cannot classify is refused unless the caller is the owner, so
//     a new collection cannot silently become world-writable.
// ============================================================================
import { CAPABILITIES, resolveRolePowers, roleIdFromName } from './otaccount-ui/src/permissions.js';

const POWERS_PATH = 'settings';
const POWERS_ID = 'rolePowers';

const SHARED_POWERS = {
  'inventory.view': true,
  'products.create': true,
  'products.edit': true,
};

// A voucher (purchase/sale) moves stock by patching the product document. Those
// writes carry only these fields, so they can be allowed without granting the
// right to rename, recode or delete a product.
const STOCK_ONLY_FIELDS = new Set([
  'stock', 'updatedAt', 'updated_at', 'lastEditedBy', 'lastEditedAt', 'editCount',
]);
function isStockOnly(data) {
  const keys = Object.keys(data || {});
  return keys.length > 0 && keys.every(k => STOCK_ONLY_FIELDS.has(k));
}

// products / invoices / vouchers / team / sync. Verb is create | update | delete.
const WRITE_MAP = {
  products: { create: 'products.create', update: 'products.edit', delete: 'products.delete' },
  purchaseInvoices: { create: 'purchase.create', update: 'purchase.edit', delete: 'purchase.delete' },
  salesVouchers: { create: 'sales.create', update: 'sales.edit', delete: 'sales.delete' },
  salesOrders: { create: 'sales.onDemand', update: 'sales.onDemand', delete: 'sales.onDemand' },
  team_members: { create: 'team.manage', update: 'team.manage', delete: 'team.manage' },
  solutionCentre: { create: 'stock.sync', update: 'stock.sync', delete: 'stock.sync' },
  settings: { create: 'roles.manage', update: 'roles.manage', delete: 'roles.manage' },
};

/** The first real (non-shared) account of a site owns it — same rule as connectivity. */
export function ownerUidOf(state) {
  const users = Object.values(state?.users || {}).filter(u => u && !u.shared && u.uid !== 'shared');
  if (!users.length) return '';
  if (state.connectivityOwnerUid) {
    const hit = users.find(u => u.uid === state.connectivityOwnerUid);
    if (hit) return hit.uid;
  }
  const sorted = users
    .slice()
    .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
  return sorted[0].uid;
}

/** A member's profile document (`…/users/<uid>`) — not to be confused with team_members. */
function profileOf(state, uid) {
  for (const [key, doc] of Object.entries(state?.docs || {})) {
    if (!doc || doc.id !== uid) continue;
    const pathName = key.split('\u0000')[0] || '';
    if (/(^|\/)users$/.test(pathName)) return doc.data || {};
  }
  return null;
}

/**
 * The role that actually counts. The owner-controlled team_members record wins
 * over the profile document (which every account can write about itself), so a
 * member cannot promote themselves by editing their own profile.
 */
function roleNameFor(state, uid) {
  const email = String(state?.users?.[uid]?.email || '').toLowerCase();
  if (email) {
    for (const [key, doc] of Object.entries(state?.docs || {})) {
      const pathName = key.split('\u0000')[0] || '';
      if (!/(^|\/)team_members$/.test(pathName)) continue;
      if (String(doc?.data?.email || '').toLowerCase() === email) return doc.data.role || '';
    }
  }
  const profile = profileOf(state, uid);
  return (profile && profile.role) || '';
}

/**
 * Remove fields a limited account must never set on itself. Only holders of
 * team.manage may write roles; everyone else keeps the role the owner gave them.
 */
export function sanitizeWrite(state, pathName, id, data, uid) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return data;
  if (can(state, uid, 'team.manage')) return data;
  const parts = String(pathName || '').split('/').filter(Boolean);
  const collection = parts[parts.length - 1] || '';
  const strip = (fields) => {
    const out = { ...data };
    for (const field of fields) delete out[field];
    return out;
  };
  if (collection === 'users' && String(id) === String(uid)) {
    // ownerId stays writable: the login flow uses it to link a new team member to
    // the workspace that owns the data. Role and owner flags are not.
    return strip(['role', 'isOwner', 'isTeamMember', 'uid']);
  }
  if (collection === 'products') {
    // Sell price is a money field: only roles allowed to see it may write it.
    return can(state, uid, 'products.sellPrice') ? data : strip(['price', 'sellPrice']);
  }
  if (collection === 'purchaseInvoices' && !can(state, uid, 'products.sellPrice') && Array.isArray(data.items)) {
    // Keep the line items intact but never let a role without the price right
    // write a sell price into a voucher.
    return {
      ...data,
      items: data.items.map((item) => {
        if (!item || typeof item !== 'object') return item;
        const { sellPrice, ...rest } = item;
        return rest;
      }),
    };
  }
  if (collection === 'team_members') return strip(['role']);
  return data;
}

function overridesOf(state) {
  const doc = state?.docs ? state.docs[POWERS_PATH + '\u0000' + POWERS_ID] : null;
  return (doc && doc.data && doc.data.overrides) || {};
}

/**
 * Resolve what one account may do.
 * Returns { roleId, powers: { capabilityId: boolean }, owner, shared }.
 */
export function rolePowersFor(state, uid) {
  const user = state?.users ? state.users[uid] : null;
  const shared = uid === 'shared' || !!(user && user.shared);
  if (shared) return { roleId: 'shared', powers: { ...SHARED_POWERS }, owner: false, shared: true };

  const owner = ownerUidOf(state);
  if (owner && owner === uid) {
    const powers = {};
    for (const cap of CAPABILITIES) powers[cap.id] = true;
    return { roleId: 'owner', powers, owner: true, shared: false };
  }

  const roleId = roleIdFromName(roleNameFor(state, uid));
  const resolved = resolveRolePowers(overridesOf(state));
  return {
    roleId,
    powers: (roleId && resolved[roleId]) || {},
    owner: false,
    shared: false,
  };
}

export function can(state, uid, capabilityId) {
  if (!capabilityId) return true;
  const powers = rolePowersFor(state, uid).powers;
  if (capabilityId === 'stock.voucher') {
    return powers['products.edit'] === true
      || powers['purchase.create'] === true
      || powers['sales.create'] === true;
  }
  return powers[capabilityId] === true;
}

export function capabilityLabel(capabilityId) {
  if (capabilityId === 'stock.voucher') return 'Move stock with a voucher';
  const cap = CAPABILITIES.find(c => c.id === capabilityId);
  return cap ? cap.label.replace(/\s+\(.*\)$/, '') : capabilityId;
}

/**
 * Which capability guards this write? `null` means "cannot classify" and the
 * caller must be the owner.
 */
export function capabilityForWrite(state, pathName, id, method, uid, data) {
  const parts = String(pathName || '').split('/').filter(Boolean);
  const collection = parts[parts.length - 1] || '';
  const verb = method === 'POST' ? 'create' : method === 'DELETE' ? 'delete' : 'update';

  if (collection === 'products' && verb === 'update') {
    const keys = Object.keys(data || {});
    if (keys.length && keys.every(k => STOCK_ONLY_FIELDS.has(k))) return 'stock.voucher';
    // A purchase invoice can also carry the sell price for the product.
    if (keys.length && keys.every(k => STOCK_ONLY_FIELDS.has(k) || k === 'price' || k === 'sellPrice')
      && can(state, uid, 'products.sellPrice')) return 'products.sellPrice';
  }

  if (collection === 'users') {
    if (String(id) === String(uid)) return 'profile.edit';
    return 'team.manage';
  }

  if (collection === 'team_members' && verb !== 'create') {
    // A member may refresh their own login record (password/phone/address) without
    // being able to touch anyone else's. Role changes are ignored by enforcement
    // anyway — those come from the profile document.
    const key = String(pathName) + '\u0000' + String(id);
    const current = state?.docs ? state.docs[key] : null;
    const email = state?.users?.[uid] ? String(state.users[uid].email || '').toLowerCase() : '';
    if (current && email && String(current.data?.email || '').toLowerCase() === email) return 'profile.password';
  }

  if (collection === 'productLogs') {
    // Append-only audit rows are written next to the product action the caller was
    // already allowed to perform. Editing or removing a row is never granted to
    // staff - those verbs fall through to the owner-only rule below.
    if (verb !== 'create') return null;
    for (const cap of ['products.edit', 'products.create', 'products.delete']) {
      if (can(state, uid, cap)) return cap;
    }
    return null;
  }

  const row = WRITE_MAP[collection];
  return row ? row[verb] : null;
}

/** Express-style guard. Returns true when allowed; otherwise answers 403. */
export function requireCapability(state, uid, capabilityId, res) {
  if (can(state, uid, capabilityId)) return true;
  const info = rolePowersFor(state, uid);
  const ownerEmail = state?.users?.[ownerUidOf(state)]?.email || '';
  if (!info.roleId) {
    res.status(403).json({
      ok: false,
      error: `This account has no role yet. Ask the site owner${ownerEmail ? ' (' + ownerEmail + ')' : ''} to add you in Manage Team / Users.`,
    });
    return false;
  }
  res.status(403).json({
    ok: false,
    error: `Not allowed: ${capabilityLabel(capabilityId)} (role: ${info.roleId}). Ask the owner in Roles & Capabilities.`,
  });
  return false;
}

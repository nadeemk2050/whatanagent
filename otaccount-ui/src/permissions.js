// ============================================================================
// 🔐 ROLES & CAPABILITIES — the single source of truth for role powers
// ============================================================================
// Every feature of OTACCOUNTS is listed exactly once in CAPABILITIES. The
// "Roles & Capabilities" section draws its whole list from this array, so:
//
//   • add a new feature here  -> it appears for EVERY role automatically;
//   • change how a feature works -> nothing to do here (logic is elsewhere);
//   • a special/one-off ability -> just another entry, with a `note`.
//
// `defaults` is the out-of-the-box matrix. The owner can override any toggle
// in the app; overrides are stored per site (POWER_DOC) and merged on top of
// these defaults, so an edit here is never silently lost.
//
// HOW TO ADD A FEATURE (one object, nothing else):
//   { id: 'reports.gst', group: 'reports', label: 'GST report',
//     hint: 'Monthly GST summary', defaults: matrix('accountant', 'partner') }
//
// The Owner role is always all-on and cannot be limited.
// ============================================================================

export const ROLES = [
  { id: 'owner', label: 'Owner / Admin', hint: 'Full control of the workspace. Cannot be limited.', fixed: true },
  { id: 'manager', label: 'Manager', hint: 'Runs day-to-day operations. No website or backup control.' },
  { id: 'accountant', label: 'Accountant', hint: 'Vouchers, registers, ledgers and cost/profit.' },
  { id: 'purchaser', label: 'Purchaser', hint: 'Buys stock and maintains the product list.' },
  { id: 'sales', label: 'Sales Person', hint: 'Sells and quotes. Never sees cost or purchases.' },
  { id: 'dataentry', label: 'Data Entry', hint: 'Creates vouchers and maintains the product list — no voucher edits or reports.' },
  { id: 'partner', label: 'Partner (View Only)', hint: 'Read-only access to inventory and reports.' },
];

export const CAPABILITY_GROUPS = [
  { id: 'inventory', label: 'Inventory & Products' },
  { id: 'purchases', label: 'Purchases' },
  { id: 'sales', label: 'Sales' },
  { id: 'reports', label: 'Registers & Reports' },
  { id: 'admin', label: 'Administration' },
];

// Owner is always included; list the other roles that get the capability by
// default. Everything not listed is off by default.
function matrix(...roleIds) {
  const out = { owner: true };
  for (const role of ROLES) out[role.id] = role.id === 'owner' || roleIds.includes(role.id);
  return out;
}

const EVERYONE = ['manager', 'accountant', 'purchaser', 'sales', 'dataentry', 'partner'];

export const CAPABILITIES = [
  // ---------------------------------------------------------------- inventory
  { id: 'inventory.view', group: 'inventory', label: 'View inventory & stock levels',
    hint: 'The stock list, search and product cards.', defaults: matrix(...EVERYONE) },
  { id: 'inventory.export', group: 'inventory', label: 'Export & share inventory',
    hint: 'CSV/PDF downloads and share links from the stock list.', defaults: matrix('manager', 'accountant', 'partner') },
  { id: 'inventory.websiteLink', group: 'inventory', label: 'Website link on stock list',
    hint: 'The small globe in front of a product name that opens that product on the live website.', defaults: matrix(...EVERYONE) },
  { id: 'inventory.agentEdit', group: 'inventory', label: 'AI Agent edit icon on stock list',
    hint: 'The gear icon that opens a product in the AI Brands Agent to change its name, price or quantity.', defaults: matrix(...EVERYONE) },
  { id: 'products.create', group: 'inventory', label: 'Create products',
    hint: 'Add a product to the catalogue.', defaults: matrix('manager', 'accountant', 'purchaser', 'sales', 'dataentry') },
  { id: 'products.edit', group: 'inventory', label: 'Edit product details',
    hint: 'Rename, recode or change a product.', defaults: matrix('manager', 'accountant', 'purchaser', 'sales', 'dataentry') },
  { id: 'products.delete', group: 'inventory', label: 'Delete products',
    hint: 'Remove a product that has no stock movements.', defaults: matrix('manager', 'accountant', 'purchaser', 'sales', 'dataentry') },
  { id: 'stock.adjust', group: 'inventory', label: 'Adjust stock / opening stock',
    hint: 'Manual stock corrections and the opening-stock capture.', defaults: matrix('manager') },
  { id: 'stock.sync', group: 'inventory', label: 'Import stock files (Inventory Sync)',
    hint: 'Upload a website/stock file and apply the matched quantities.', defaults: matrix('manager') },
  { id: 'stock.override', group: 'inventory', label: 'Override stock from website',
    hint: 'Wipe OTACCOUNTS stock, sales and vouchers, then rebuild the catalogue and opening purchase invoices from the live website. A server backup is taken first.', defaults: matrix('manager') },
  { id: 'products.sellPrice', group: 'inventory', label: 'Set & see sell price',
    hint: 'The price a product is sold at. It is set from the AI Agent stock inventory (or the website), not from a purchase voucher.', defaults: matrix('manager') },

  // ---------------------------------------------------------------- purchases
  { id: 'purchase.create', group: 'purchases', label: 'Create purchase invoices',
    hint: 'Book stock in with a purchase voucher.', defaults: matrix('manager', 'accountant', 'purchaser', 'dataentry') },
  { id: 'purchase.edit', group: 'purchases', label: 'Edit purchase invoices',
    hint: 'Change an existing purchase (every edit is stamped).', defaults: matrix('manager', 'accountant') },
  { id: 'purchase.delete', group: 'purchases', label: 'Delete purchase invoices',
    hint: 'Remove a purchase and reverse its stock.', defaults: matrix('manager', 'accountant') },

  // -------------------------------------------------------------------- sales
  { id: 'sales.create', group: 'sales', label: 'Create sales vouchers',
    hint: 'Sell stock on a sales voucher.', defaults: matrix('manager', 'accountant', 'sales', 'dataentry') },
  { id: 'sales.edit', group: 'sales', label: 'Edit sales vouchers',
    hint: 'Change an existing sale (every edit is stamped).', defaults: matrix('manager', 'accountant') },
  { id: 'sales.delete', group: 'sales', label: 'Delete sales vouchers',
    hint: 'Remove a sale and return its stock.', defaults: matrix('manager', 'accountant') },
  { id: 'sales.onDemand', group: 'sales', label: 'Use Sales on Demand',
    hint: 'The password-protected on-demand selling screen.', defaults: matrix('manager', 'sales') },
  { id: 'invoices.shareValue', group: 'sales', label: 'Share invoice value',
    hint: 'Allow prices and totals to appear when an invoice is shared or saved as a PDF — otherwise only quantities are shown.', defaults: matrix('manager', 'accountant') },

  // ------------------------------------------------------------------ reports
  { id: 'reports.invoices', group: 'reports', label: 'All invoice details',
    hint: 'Every purchase and sale in one list.', defaults: matrix('manager', 'accountant', 'partner') },
  { id: 'reports.purchaseRegister', group: 'reports', label: 'Purchase register',
    hint: 'Supplier-wise purchase history.', defaults: matrix('manager', 'accountant', 'purchaser', 'partner') },
  { id: 'reports.salesRegister', group: 'reports', label: 'Sales register',
    hint: 'Customer-wise sales history.', defaults: matrix('manager', 'accountant', 'sales', 'partner') },
  { id: 'reports.statistics', group: 'reports', label: 'Statistics — cost & profit',
    hint: 'Margins and totals. Keep this off for sales staff.', defaults: matrix('manager', 'accountant', 'partner') },
  { id: 'reports.ledger', group: 'reports', label: 'Product ledgers',
    hint: 'Movement history for one product.', defaults: matrix('manager', 'accountant', 'purchaser', 'sales', 'partner') },
  { id: 'reports.logHistory', group: 'reports', label: 'Log history (audit trail)',
    hint: 'Who created or edited which document, and when.', defaults: matrix('manager', 'accountant') },

  // -------------------------------------------------------------------- admin
  { id: 'team.manage', group: 'admin', label: 'Manage team & users',
    hint: 'Create, edit and remove login accounts (never the owner).', defaults: matrix('manager') },
  { id: 'roles.manage', group: 'admin', label: 'Roles & capabilities',
    hint: 'This screen. Owner only so limits cannot be lifted by a limited role.', defaults: matrix() },
  { id: 'connectivity.manage', group: 'admin', label: 'Shopify connectivity & sync',
    hint: 'Connect the live website and push/pull stock.', defaults: matrix() },
  { id: 'backup.export', group: 'admin', label: 'Download a full backup',
    hint: 'One file with every product and voucher.', defaults: matrix() },
  { id: 'backup.restore', group: 'admin', label: 'Restore a full backup',
    hint: 'Replaces the workspace data. Owner only.', defaults: matrix() },
  { id: 'profile.edit', group: 'admin', label: 'Edit own profile & company',
    hint: 'Name, phone, address and the company name.', defaults: matrix(...EVERYONE) },
  { id: 'profile.password', group: 'admin', label: 'Change own password',
    hint: 'Own login password only.', defaults: matrix(...EVERYONE) },
];

// Where the owner's overrides live inside the per-site document store.
export const POWER_DOC = { path: 'settings', id: 'rolePowers' };

export const CAPABILITY_COUNT = CAPABILITIES.length;

/** Default matrix: { roleId: { capabilityId: boolean } }. */
export function defaultRolePowers() {
  return resolveRolePowers({});
}

/**
 * Merge stored overrides on top of the defaults. A capability the owner never
 * touched keeps its declared default, which is what makes a newly added
 * feature appear for every role without any migration.
 */
export function resolveRolePowers(overrides = {}) {
  const out = {};
  for (const role of ROLES) {
    const row = {};
    for (const cap of CAPABILITIES) {
      const base = cap.defaults[role.id] === true;
      const saved = overrides && overrides[role.id] ? overrides[role.id][cap.id] : undefined;
      if (role.fixed) row[cap.id] = true;
      else row[cap.id] = typeof saved === 'boolean' ? saved : base;
    }
    out[role.id] = row;
  }
  return out;
}

/** Only the toggles that differ from the defaults — keeps the saved doc small. */
export function changesFromDefaults(powers) {
  const out = {};
  for (const role of ROLES) {
    if (role.fixed) continue;
    const diff = {};
    for (const cap of CAPABILITIES) {
      const base = cap.defaults[role.id] === true;
      const value = powers[role.id] ? powers[role.id][cap.id] : base;
      if (value !== base) diff[cap.id] = value;
    }
    if (Object.keys(diff).length) out[role.id] = diff;
  }
  return out;
}

export function roleLabel(roleId) {
  const role = ROLES.find(r => r.id === roleId);
  return role ? role.label : roleId;
}

/**
 * Maps the free-text role saved on a team member (the Manage Team dropdown,
 * which still says "Data Entry 2" or "Partner (View Only)") onto a role id.
 * Used by the enforcement layer so old accounts keep working unchanged.
 */
export function roleIdFromName(name) {
  const raw = String(name || '').trim().toLowerCase();
  if (!raw) return '';
  if (/^(owner|admin)\b/.test(raw)) return 'owner';
  if (raw.startsWith('manager')) return 'manager';
  if (raw.startsWith('accountant')) return 'accountant';
  if (raw.startsWith('purchaser')) return 'purchaser';
  if (raw.startsWith('sales')) return 'sales';
  if (raw.startsWith('data entry') || raw.startsWith('dataentry')) return 'dataentry';
  if (raw.startsWith('partner')) return 'partner';
  return '';
}

/** How many capabilities a role currently has on (shown on the role cards). */
export function enabledCount(powers, roleId) {
  const row = powers[roleId] || {};
  return CAPABILITIES.filter(c => row[c.id]).length;
}

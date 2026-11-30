// ============================================================================
// 💾 BACKUP FORMAT — cross-app restore test
// ============================================================================
//   node scripts/otaccount-backup-format-test.mjs
// ============================================================================
import { describeBackup, normalizeBackup, safeLocalCache } from '../otaccount-ui/src/connectivity/backupFormat.js';

const results = [];
const check = (label, cond, extra) => results.push([!!cond, label, extra]);

const APP = 'brandsinvent-599bb';
const SCOPE = 'u-current';

// ---------------------------------------------------------------------------
// 1. OTACCOUNT v2 / server export
// ---------------------------------------------------------------------------
const v2 = {
  format: 'otaccount-backup',
  version: 2,
  app: 'OTACCOUNT',
  site: 'brandspoint.ae',
  exportedAt: '2026-11-30T00:00:00.000Z',
  binding: { name: 'Brandspoint', url: 'https://brandspoint.ae', connected: true },
  paths: [`artifacts/${APP}/users/u-old/products`],
  profiles: [
    { uid: 'u-old', email: 'a@b.c', displayName: 'Owner', name: 'Owner', companyName: 'NAD TRADING', role: 'Owner', salt: 'x', hash: 'y' },
  ],
  docs: [
    { path: `artifacts/${APP}/users/u-old/products`, id: 'p1', data: { name: 'ABH', stock: 5 } },
    { path: `artifacts/${APP}/users/u-old/purchaseInvoices`, id: 'i1', data: { items: [{ productId: 'p1', quantity: 5 }] } },
    { path: `artifacts/${APP}/users/u-old`, id: 'u-old', data: { name: 'Owner', email: 'a@b.c', salt: 'x', hash: 'y' } },
  ],
  localCache: { ot_theme: 'dark', ot_token_site: 'secret' },
};

let parsed = normalizeBackup(v2, { appId: APP, scope: SCOPE });
check('v2 docs are kept', parsed.docs.length === 3, parsed.counts);
check('v2 scope is rewritten to the signed-in account',
  parsed.docs.every((doc) => doc.path.includes(`/users/${SCOPE}`))
  && parsed.docs.every((doc) => !doc.path.includes('/users/u-old/')), parsed.docs.map((d) => d.path));
check('known collections are listed even when empty',
  parsed.paths.includes(`artifacts/${APP}/users/${SCOPE}/team_members`)
  && parsed.paths.includes(`artifacts/${APP}/users/${SCOPE}/solutionCentre`), parsed.paths);
check('v2 binding survives', parsed.binding?.name === 'Brandspoint');
check('credentials are stripped from restored documents', !JSON.stringify(parsed.docs).includes('"salt"'), parsed.docs[2]);
check('account profiles travel with the backup', parsed.profiles.length === 1 && parsed.profiles[0].uid === 'u-old'
  && parsed.profiles[0].companyName === 'NAD TRADING', parsed.profiles);
check('profile secrets never travel', !JSON.stringify(parsed.profiles).includes('"salt"')
  && !JSON.stringify(parsed.profiles).includes('"hash"'), parsed.profiles);
check('backup summary mentions counts, profiles and time', describeBackup(parsed).includes('products')
  && describeBackup(parsed).includes('1 profile(s)') && describeBackup(parsed).includes('2026-11-30'));

// ---------------------------------------------------------------------------
// 2. NADSTOCK / brandsinvent backup
// ---------------------------------------------------------------------------
const nadstock = {
  timestamp: '2026-11-29T10:00:00.000Z',
  appId: 'brandsinvent',
  user: 'owner@example.com',
  data: {
    products: [{ id: 'p1', name: 'ABH', stock: 3 }, { id: 'p2', name: 'Amika', stock: 1 }],
    purchaseInvoices: [{ id: 'i1', refNo: 'OPENING', items: [{ productId: 'p1', quantity: 3 }] }],
    salesVouchers: [{ id: 's1', buyerName: 'Walk in', items: [{ productId: 'p2', quantity: 1 }] }],
  },
};

parsed = normalizeBackup(nadstock, { appId: APP, scope: SCOPE });
check('NADSTOCK collections are restored', parsed.docs.length === 4, parsed.counts);
check('NADSTOCK counts are reported', parsed.counts.products === 2 && parsed.counts.purchaseInvoices === 1 && parsed.counts.salesVouchers === 1, parsed.counts);
check('NADSTOCK ids are preserved', parsed.docs.some((d) => d.id === 'p1') && parsed.docs.some((d) => d.id === 's1'));
check('NADSTOCK data lands in the current scope',
  parsed.docs.every((doc) => doc.path.startsWith(`artifacts/${APP}/users/${SCOPE}/`)), parsed.docs.map((d) => d.path));
check('NADSTOCK rows keep their business fields',
  parsed.docs.find((d) => d.id === 'p1').data.stock === 3 && !('id' in parsed.docs.find((d) => d.id === 'p1').data));
check('NADSTOCK backup has no binding', parsed.binding === null);

// ---------------------------------------------------------------------------
// 3. ad-hoc dumps
// ---------------------------------------------------------------------------
parsed = normalizeBackup({ products: [{ id: 'x', name: 'Top level' }], salesOrders: [{ id: 'o1', total: 10 }] }, { appId: APP, scope: SCOPE });
check('top-level collection arrays are accepted', parsed.docs.length === 2 && parsed.counts.salesOrders === 1, parsed.counts);

parsed = normalizeBackup({ collections: { team_members: { m1: { name: 'Clerk' } } } }, { appId: APP, scope: SCOPE });
check('collection maps are accepted', parsed.docs.length === 1 && parsed.docs[0].id === 'm1', parsed.docs);

parsed = normalizeBackup({ docs: [{ collection: 'solutionCentre', id: 'z1', data: { reason: 'missing' } }] }, { appId: APP, scope: SCOPE });
check('pathless docs with a collection name work', parsed.docs[0].path.endsWith('/solutionCentre'));

// ---------------------------------------------------------------------------
// 4. refusals and secrets
// ---------------------------------------------------------------------------
let refused = false;
try { normalizeBackup({ hello: 'world' }); } catch { refused = true; }
check('a file with no records is refused', refused);

refused = false;
try { normalizeBackup([]); } catch { refused = true; }
check('an array is refused', refused);

const cache = safeLocalCache({ ot_theme: 'dark', ot_token_site: 'abc', admin_password: 'x', recent_product_selection: '["p1"]' });
check('tokens and passwords stay out of the backup', cache.ot_theme === 'dark'
  && cache.recent_product_selection === '["p1"]' && !('ot_token_site' in cache) && !('admin_password' in cache), cache);

// ---------------------------------------------------------------------------
console.log('\n' + '='.repeat(70));
let failed = 0;
for (const [ok, label, extra] of results) {
  if (!ok) { failed += 1; console.log('❌ ' + label + (extra === undefined ? '' : ' → ' + JSON.stringify(extra))); }
  else console.log('✅ ' + label);
}
console.log('='.repeat(70));
console.log(`${results.length - failed}/${results.length} checks passed`);
process.exit(failed === 0 ? 0 : 1);

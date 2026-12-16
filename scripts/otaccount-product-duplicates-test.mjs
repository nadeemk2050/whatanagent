// ============================================================================
// 🔎 PRODUCT NAME DUPLICATE CHECK — contract test
// ============================================================================
//   node scripts/otaccount-product-duplicates-test.mjs
// ============================================================================
import { findProductNameMatches } from '../otaccount-ui/src/connectivity/productDuplicates.js';

const results = [];
const check = (label, cond, extra) => results.push([!!cond, label, extra]);

const products = [
  { id: '1', name: 'ABH Cool Brown Lip' },
  { id: '2', name: 'The Ordinary Niacinamide Serum' },
  { id: '3', name: 'Full Name 2' },
  { id: '4', name: 'Full Name 3' },
  { id: '5', name: 'Shampoo 120g' },
  { id: '6', name: 'Shampoo 450g' },
  { id: '7', name: 'Serum' },
];

const kinds = (name, opts) => findProductNameMatches(name, products, opts).map((m) => `${m.product.id}:${m.kind}`);

// ---------------------------------------------------------------------------
// exact duplicates (blocked)
// ---------------------------------------------------------------------------
check('identical name is an exact duplicate', kinds('ABH Cool Brown Lip').includes('1:exact'), kinds('ABH Cool Brown Lip'));
check('case difference is still an exact duplicate', kinds('abh cool brown lip').includes('1:exact'), kinds('abh cool brown lip'));

// ---------------------------------------------------------------------------
// punctuation / spacing / spelling (confirm with the operator)
// ---------------------------------------------------------------------------
check('a trailing dot is similar, not exact', kinds('ABH Cool Brown Lip.').includes('1:similar')
  && !kinds('ABH Cool Brown Lip.').includes('1:exact'), kinds('ABH Cool Brown Lip.'));
check('commas and hyphens are similar to the clean name',
  kinds('ABH. Cool-Brown, Lip').includes('1:similar'), kinds('ABH. Cool-Brown, Lip'));
check('a spelling mistake is flagged as similar',
  kinds('ABH Cool Brown Liip').includes('1:similar'), kinds('ABH Cool Brown Liip'));
check('a swapped pair of letters is flagged as similar',
  kinds('ABH Cool Brown Lpi').includes('1:similar'), kinds('ABH Cool Brown Lpi'));
check('a missing letter in a long name is flagged as similar',
  kinds('The Ordinary Niacinamid Serum').includes('2:similar'), kinds('The Ordinary Niacinamid Serum'));

// ---------------------------------------------------------------------------
// number / size differences are variants, not duplicates
// ---------------------------------------------------------------------------
check('different trailing number is not a duplicate', kinds('Full Name 1').length === 0, kinds('Full Name 1'));
check('Full Name 2 is not matched for Full Name 3', kinds('Full Name 4').length === 0, kinds('Full Name 4'));
check('full name with another number matches nothing',
  findProductNameMatches('Full Name 9', products).length === 0, findProductNameMatches('Full Name 9', products));
check('120g vs 450g is not a duplicate', findProductNameMatches('Shampoo 900g', products).length === 0,
  findProductNameMatches('Shampoo 900g', products));
check('a name with a number does not match the numberless item',
  findProductNameMatches('Serum 2', products).length === 0, findProductNameMatches('Serum 2', products));
check('exact same number and unit formatting is similar',
  kinds('Shampoo 120 g').includes('5:similar'), kinds('Shampoo 120 g'));

// ---------------------------------------------------------------------------
// unrelated names + editing exclusion
// ---------------------------------------------------------------------------
check('unrelated product names do not match', findProductNameMatches('Maybelline Mascara', products).length === 0);
check('editing a product ignores its own existing name',
  findProductNameMatches('ABH Cool Brown Lip', products, { excludeId: '1' }).length === 0,
  findProductNameMatches('ABH Cool Brown Lip', products, { excludeId: '1' }));
const ordered = findProductNameMatches('ABH Cool Brown Lip', [...products, { id: '8', name: 'ABH Cool Brown Lip.' }]);
check('exact matches sort before similar ones', ordered[0].kind === 'exact' && ordered[0].product.id === '1'
  && ordered.some((m) => m.product.id === '8' && m.kind === 'similar'), ordered.map((m) => `${m.product.id}:${m.kind}`));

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

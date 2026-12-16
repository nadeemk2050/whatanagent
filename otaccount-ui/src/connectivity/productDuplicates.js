// ============================================================================
// 🔎 PRODUCT NAME DUPLICATE CHECK
// ============================================================================
// Used before adding or renaming a product in OTACCOUNT so the same item cannot
// be catalogued twice by accident.
//
//   • Identical names (ignoring case) are blocked.
//   • Names that differ only by punctuation/spacing or by a small spelling
//     mistake are flagged as "similar" so the operator can confirm.
//   • Number/size differences are variants, not duplicates: "Serum 2" vs
//     "Serum 3" or "Shampoo 120g" vs "Shampoo 450g" are left alone because the
//     main name is the same and only the quantity differs.
//
// Dependency-free so the same rules run in Node tests.
// ============================================================================

/** Lowercase, strip accents/punctuation and collapse whitespace. */
export function normaliseNameForCompare(value) {
  return String(value || "")
    .replace(/&amp;/gi, " and ")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

// A number together with an optional size/weight unit: "2", "120g", "120 g", "500 ml".
function numericTokenRe() {
  return /\b\d+(?:[.,]\d+)?\s*(?:ml|g|kg|mg|oz|lb|lbs|ltr|litre|litres|liter|liters|pcs|pc|pack|packs|pk|cm|mm|inch|in|w|v)?\b/gi;
}

/** Split a name into the comparable pieces used by the checks below. */
export function analyseProductName(value) {
  const raw = String(value || "").trim();
  const normal = normaliseNameForCompare(value);
  const compact = normal.replace(/\s+/g, "");
  const numbers = [];
  const base = normal
    .replace(numericTokenRe(), (match) => {
      const digits = (match.match(/\d+(?:[.,]\d+)?/) || [""])[0].replace(",", ".");
      if (digits) numbers.push(digits);
      return " ";
    })
    .replace(/\s+/g, " ")
    .trim();
  const numericKey = numbers.join("|");
  return {
    raw,
    rawKey: raw.toLowerCase(),
    normal,
    compact,
    base,
    baseCompact: base.replace(/\s+/g, ""),
    numericKey,
  };
}

/** Optimal string alignment distance (Levenshtein plus adjacent transpositions). */
function editDistance(a, b) {
  if (a === b) return 0;
  const n = a.length;
  const m = b.length;
  if (!n) return m;
  if (!m) return n;
  let prev2 = null;
  let prev = Array.from({ length: m + 1 }, (_, j) => j);
  for (let i = 1; i <= n; i += 1) {
    const cur = [i];
    for (let j = 1; j <= m; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        best = Math.min(best, prev2[j - 2] + cost);
      }
      cur[j] = best;
    }
    prev2 = prev;
    prev = cur;
  }
  return prev[m];
}

/**
 * Existing products whose name is the same or looks like a duplicate of `name`.
 * Returns [{ product, kind: "exact" | "similar", distance, score }] with exact
 * matches first.
 */
export function findProductNameMatches(name, products = [], { excludeId = "" } = {}) {
  const target = analyseProductName(name);
  if (!target.compact) return [];
  const matches = [];
  for (const product of products || []) {
    if (!product) continue;
    if (excludeId && String(product.id) === String(excludeId)) continue;
    const other = analyseProductName(product.name);
    if (!other.compact) continue;
    // A different number/size is a product variant, never a fuzzy duplicate.
    if (target.numericKey !== other.numericKey) continue;

    if (target.rawKey === other.rawKey) {
      matches.push({ product, kind: "exact", distance: 0, score: 1 });
      continue;
    }
    if (target.compact === other.compact) {
      matches.push({ product, kind: "similar", distance: 0, score: 0.99 });
      continue;
    }
    if (target.baseCompact && target.baseCompact === other.baseCompact) {
      matches.push({ product, kind: "similar", distance: 1, score: 0.98 });
      continue;
    }
    if (!target.baseCompact || !other.baseCompact) continue;
    const distance = editDistance(target.baseCompact, other.baseCompact);
    const longest = Math.max(target.baseCompact.length, other.baseCompact.length);
    const allowed = Math.max(1, Math.round(longest * 0.15));
    if (distance <= allowed) {
      matches.push({ product, kind: "similar", distance, score: 1 - distance / Math.max(longest, 1) });
    }
  }
  matches.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "exact" ? -1 : 1;
    return b.score - a.score;
  });
  return matches;
}

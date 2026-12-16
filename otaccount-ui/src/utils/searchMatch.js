// ============================================================================
// 🔎 SEARCH MATCHING
// ============================================================================
// Shared search rules for every OTACCOUNTS search box (product dropdowns, manage
// products, inventory search, purchase/sales registers, invoices, filters, logs).
//
//   • Punctuation, spacing and accents are ignored, so "elf" finds "E.L.F.",
//     "e.l.f. cosmetics" and "ELF"; "mac" finds "M.A.C".
//   • "&" and "and" are treated as the same word.
//   • Every typed word must match somewhere in the searchable fields.
//   • A small synonym table maps common brand abbreviations and spelling
//     variants to each other, and fields such as tags/aliases are included.
//
// Dependency-free so the rules can be reused by the exported stock-list HTML
// and by Node tests.
// ============================================================================

const SYNONYM_GROUPS = [
  ["ysl", "yves saint laurent"],
  ["lrp", "la roche posay"],
  ["abh", "anastasia beverly hills"],
  ["kvd", "kat von d"],
  ["elf", "e.l.f", "elf cosmetics"],
  ["mac", "m.a.c"],
  ["nyx", "nyx cosmetics"],
  ["colour", "color"],
  ["moisturiser", "moisturizer"],
  ["lipgloss", "lip gloss"],
  ["cleanser", "face wash", "facewash"],
  ["sunscreen", "sun screen", "sunblock", "spf"],
];

/** Lowercase, strip accents/punctuation, normalise "&" and collapse spaces. */
export function normaliseSearchText(value) {
  return String(value === null || value === undefined ? "" : value)
    .replace(/&amp;/gi, " and ")
    .replace(/&/g, " and ")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    // Dots inside abbreviations ("e.l.f.", "m.a.c", "dr.jart") join the word.
    .replace(/\.(?=[a-z0-9]|$)/g, "")
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/** The same text with all spaces removed, so "e l f" matches "elf". */
export function compactSearchText(value) {
  return normaliseSearchText(value).replace(/\s+/g, "");
}

function buildSynonymMap() {
  const map = new Map();
  for (const group of SYNONYM_GROUPS) {
    const keys = [...new Set(group.map(normaliseSearchText).filter(Boolean))];
    for (const key of keys) {
      if (!map.has(key)) map.set(key, new Set());
      const set = map.get(key);
      for (const other of keys) if (other !== key) set.add(other);
    }
  }
  return map;
}

const SYNONYMS = buildSynonymMap();

function alternativesFor(term) {
  const key = normaliseSearchText(term);
  const extra = key && SYNONYMS.get(key);
  return extra ? [key, ...extra] : [key];
}

function textContains(haystackNormal, haystackCompact, needle) {
  const normal = normaliseSearchText(needle);
  if (!normal) return false;
  if (haystackNormal.includes(normal)) return true;
  const compact = normal.replace(/\s+/g, "");
  return compact ? haystackCompact.includes(compact) : false;
}

function tokenMatches(haystackNormal, haystackCompact, term) {
  return alternativesFor(term).some((alt) => textContains(haystackNormal, haystackCompact, alt));
}

/** Flatten a field or list of fields (including nested arrays/objects) into strings. */
function flatten(value, out = []) {
  if (value === null || value === undefined) return out;
  if (Array.isArray(value)) {
    for (const item of value) flatten(item, out);
    return out;
  }
  if (typeof value === "object") {
    for (const item of Object.values(value)) flatten(item, out);
    return out;
  }
  out.push(String(value));
  return out;
}

/**
 * True when `query` matches any of the supplied fields.
 *
 * @param {string} query
 * @param {Array|string} fields  one field or an array of fields/arrays
 * @param {{ text?: string, compact?: string }} [prepared] optional pre-normalised haystack
 */
export function matchesSearch(query, fields, prepared) {
  const normalQuery = normaliseSearchText(query);
  if (!normalQuery) return true;

  const haystackNormal = prepared?.text ?? normaliseSearchText(flatten(fields).join(" "));
  const haystackCompact = prepared?.compact ?? haystackNormal.replace(/\s+/g, "");

  // Fast path: the whole query (ignoring punctuation/spacing) appears in the fields.
  if (textContains(haystackNormal, haystackCompact, normalQuery)) return true;

  // Whole-phrase synonyms: "yves saint laurent" finds a product tagged "YSL".
  const phraseAlternatives = alternativesFor(normalQuery);
  for (const phrase of phraseAlternatives) {
    if (phrase !== normalQuery && textContains(haystackNormal, haystackCompact, phrase)) return true;
  }

  // Otherwise every typed word must appear (or one of its synonyms).
  const terms = normalQuery.split(" ").filter(Boolean);
  return terms.every((term) => tokenMatches(haystackNormal, haystackCompact, term));
}

/** Prepare a searchable haystack once (useful inside filter loops). */
export function prepareSearch(fields) {
  const text = normaliseSearchText(flatten(fields).join(" "));
  return { text, compact: text.replace(/\s+/g, "") };
}

/** Convenience for filtering a list by a key extractor. */
export function filterBySearch(items, query, keyOf) {
  if (!normaliseSearchText(query)) return items || [];
  return (items || []).filter((item) => matchesSearch(query, keyOf ? keyOf(item) : item));
}

export default matchesSearch;

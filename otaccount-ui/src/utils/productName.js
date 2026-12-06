// ============================================================================
// 📛 PRODUCT NAME CAPITALISATION
// ============================================================================
// A product name typed entirely in lowercase is title-cased the moment it is saved,
// so the same tidy name reaches OTACCOUNT and Shopify. Names that already contain a
// capital are left alone: that is how brand spellings such as YSL, e.l.f. and 111Skin
// survive a blanket title-case.
//
// This file is deliberately dependency-free and shared by:
//   • the OTACCOUNT UI (add / edit product)
//   • the OTACCOUNT server (every /docs write and import)
//   • the AI Brands Agent server (Shopify create / update and webhook corrections)
//   • the AI Brands Agent UI (quick add, edit form)

const SMALL_WORDS = new Set([
  'a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'from', 'in', 'into', 'nor',
  'of', 'on', 'onto', 'or', 'over', 'per', 'the', 'to', 'up', 'via', 'vs', 'with',
]);

// Units stay lowercase: "30 ml" reads correctly, "30 Ml" does not.
const LOWER_UNITS = new Set([
  'ml', 'g', 'kg', 'mg', 'oz', 'lb', 'cm', 'mm', 'm', 'pcs', 'pc', 'pk',
  'x', 'xs', 's', 'l', 'xl', 'xxl', 'xxxl',
]);

// Tokens that must come back as an acronym rather than a capitalised word.
const ACRONYMS = {
  ysl: 'YSL', nyx: 'NYX', mac: 'MAC', abh: 'ABH', spf: 'SPF', uv: 'UV',
  cbd: 'CBD', bha: 'BHA', aha: 'AHA', pha: 'PHA', led: 'LED', hd: 'HD',
  '3d': '3D', '4k': '4K', uk: 'UK', usa: 'USA', uae: 'UAE', pk: 'PK',
  ai: 'AI', diy: 'DIY', 'e.l.f.': 'e.l.f.',
};

const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const bareToken = (word) => String(word || '')
  .replace(/^[^a-z0-9]+/i, '')
  .replace(/[^a-z0-9.'’°]+$/i, '')
  .toLowerCase();

/**
 * Title-case a product name only when it is entirely lowercase.
 * Returns the input unchanged when it already carries any capital letter (or when
 * there is nothing to capitalise).
 *
 * @param {string} value  the raw product name
 * @param {string} brand  optional brand string, so "ysl" becomes the brand's own "YSL"
 */
export function normaliseProductName(value, brand = '') {
  const original = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  if (!original) return original;
  // \p{Lu} also catches accented capitals (É, Ä); leave intentional casing alone.
  if (/\p{Lu}/u.test(original)) return original;
  if (!/[a-z]/i.test(original)) return original;

  const words = original.split(' ');
  const brandWords = new Map();
  for (const part of String(brand || '').split(/\s+/)) {
    const key = bareToken(part);
    if (key) brandWords.set(key, part.trim());
  }

  return words.map((word, index) => {
    const bare = bareToken(word);
    if (!bare) return word;
    if (LOWER_UNITS.has(bare)) return word;
    // "30ml", "250g" and "6000mg" are sizes, not words.
    if (/^\d+(ml|g|kg|mg|oz|lb|cm|mm|pcs|pc)$/.test(bare)) return word;

    const brandWord = brandWords.get(bare);
    if (brandWord && /\p{Lu}/u.test(brandWord)) {
      return word.replace(new RegExp(escapeRe(bare), 'i'), brandWord);
    }
    if (ACRONYMS[bare]) {
      return word.replace(new RegExp(escapeRe(bare), 'i'), ACRONYMS[bare]);
    }
    // Connectors stay lowercase in the middle of a name: "Blush and Glow".
    if (index > 0 && index < words.length - 1 && SMALL_WORDS.has(bare)) return word;

    return word
      // 111skin -> 111Skin (brand names often begin with a number)
      .replace(/^(\d+)([a-z])/, (match, digits, letter) => digits + letter.toUpperCase())
      // First letter, and letters after a space, hyphen or apostrophe.
      .replace(/(^|[^A-Za-z0-9])([a-z])/g, (match, before, letter) => before + letter.toUpperCase());
  }).join(' ');
}

/** True when a name is entirely lowercase and would change under normalisation. */
export function needsNameCapitalisation(value) {
  const text = String(value == null ? '' : value).trim();
  if (!text || /\p{Lu}/u.test(text)) return false;
  return /\p{Ll}/u.test(text);
}

export default normaliseProductName;

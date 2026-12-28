// ============================================================================
// 🔎 INVENTORY FILTERS + SHAREABLE EXPORTS
// ============================================================================
// One filter model, reused by the UI, the saved filter sets and the exports:
//   { mode: 'and' | 'or', rows: [{ id, field, op, value, value2 }] }
//
// "Add filter" has no cap. A saved set is just a named copy of that object in
// localStorage, so a shop can keep "Low stock · linked", "No SKU", etc.
//
// Exports are self-contained files:
//   CSV          - opens in Excel / OTACCOUNT import
//   text list    - paste into WhatsApp / email
//   interactive  - one .html file, clickable rows or thumbnail cards, with a
//                  live search box and quantity badges on the images.
// ============================================================================
import { normaliseSiteBase } from "./inventorySync.js";
import { compactSearchText, matchesSearch, normaliseSearchText } from "../utils/searchMatch.js";

export const FILTER_FIELDS = [
  { id: "name", label: "Product name", type: "text", ops: ["contains", "not_contains", "starts_with", "equals"] },
  { id: "sku", label: "SKU", type: "text", ops: ["contains", "not_contains", "starts_with", "equals"] },
  { id: "stock", label: "Stock quantity", type: "number", ops: ["eq", "gt", "gte", "lt", "lte", "between"] },
  { id: "price", label: "Price", type: "number", ops: ["eq", "gt", "gte", "lt", "lte", "between"] },
  { id: "website", label: "Website link", type: "choice", ops: ["has", "missing"] },
  { id: "source", label: "Source", type: "choice", ops: ["equals"], options: ["website", "import", "solution"] },
];

export const OPERATOR_LABELS = {
  contains: "contains",
  not_contains: "does not contain",
  starts_with: "starts with",
  equals: "equals",
  eq: "=",
  gt: ">",
  gte: "≥",
  lt: "<",
  lte: "≤",
  between: "between",
  has: "has a link",
  missing: "has no link",
};

export const fieldById = (id) => FILTER_FIELDS.find((field) => field.id === id) || FILTER_FIELDS[0];

export function newFilter(field = "name") {
  const definition = fieldById(field);
  return {
    id: `f-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    field: definition.id,
    op: definition.ops[0],
    value: "",
    value2: "",
  };
}

const numeric = (value) => {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(String(value).replace(/[^0-9.-]/g, ""));
  return Number.isFinite(number) ? number : null;
};

const textOf = (value) => String(value === null || value === undefined ? "" : value).toLowerCase();

function predicate(row) {
  const definition = fieldById(row.field);
  const op = row.op;
  if (!op) return null;

  if (definition.id === "website") {
    const linked = (product) => !!(product.websiteUrl || product.websiteHandle || product.websiteProductId);
    return op === "has" ? linked : (product) => !linked(product);
  }

  if (definition.id === "source") {
    const wanted = String(row.value || "").toLowerCase();
    if (!wanted) return null;
    return (product) => String(product.source || "").toLowerCase() === wanted;
  }

  if (definition.type === "number") {
    const value = numeric(row.value);
    if (value === null) return null;
    const second = numeric(row.value2);
    switch (op) {
      case "eq": return (product) => numeric(product[definition.id]) === value;
      case "gt": return (product) => (numeric(product[definition.id]) ?? -Infinity) > value;
      case "gte": return (product) => (numeric(product[definition.id]) ?? -Infinity) >= value;
      case "lt": return (product) => (numeric(product[definition.id]) ?? Infinity) < value;
      case "lte": return (product) => (numeric(product[definition.id]) ?? Infinity) <= value;
      case "between": {
        if (second === null) return (product) => (numeric(product[definition.id]) ?? -Infinity) >= value;
        const low = Math.min(value, second);
        const high = Math.max(value, second);
        return (product) => {
          const current = numeric(product[definition.id]);
          return current !== null && current >= low && current <= high;
        };
      }
      default: return null;
    }
  }

  const value = textOf(row.value).trim();
  if (!value) return null;
  const normalValue = normaliseSearchText(row.value);
  const compactValue = compactSearchText(row.value);
  const normalField = (product) => normaliseSearchText(product[definition.id]);
  const compactField = (product) => compactSearchText(product[definition.id]);
  switch (op) {
    case "contains": return (product) => matchesSearch(row.value, [product[definition.id]]);
    case "not_contains": return (product) => !matchesSearch(row.value, [product[definition.id]]);
    case "starts_with": return (product) => normalField(product).startsWith(normalValue) || compactField(product).startsWith(compactValue);
    case "equals": return (product) => normalField(product) === normalValue || compactField(product) === compactValue;
    default: return null;
  }
}

/** Returns only the products that satisfy the filter set. Empty rows are ignored. */
export function applyFilters(products = [], filters = { mode: "and", rows: [] }) {
  const list = Array.isArray(products) ? products : [];
  const predicates = (filters.rows || []).map(predicate).filter(Boolean);
  if (predicates.length === 0) return list;
  const mode = filters.mode === "or" ? "or" : "and";
  return list.filter((product) => (mode === "or"
    ? predicates.some((test) => test(product))
    : predicates.every((test) => test(product))));
}

export function activeFilterCount(filters = {}) {
  return (filters.rows || []).filter((row) => predicate(row)).length;
}

export function describeFilters(filters = {}) {
  const parts = (filters.rows || []).filter((row) => predicate(row)).map((row) => {
    const definition = fieldById(row.field);
    const suffix = row.op === "between" && row.value2 !== "" && row.value2 !== undefined
      ? `${row.value}–${row.value2}`
      : row.value;
    return `${definition.label} ${OPERATOR_LABELS[row.op] || row.op}${definition.type === "choice" ? "" : " " + suffix}`;
  });
  return parts.join(filters.mode === "or" ? " OR " : " AND ");
}

// ---------------------------------------------------------------- links
export function productLink(product = {}, siteBase = "") {
  if (product.websiteUrl) return product.websiteUrl;
  const base = normaliseSiteBase(siteBase);
  const handle = product.websiteHandle || product.handle;
  if (base && handle) return `${base}/products/${encodeURIComponent(handle)}`;
  const query = product.sku || product.name || "";
  if (base && query) return `${base}/search?q=${encodeURIComponent(query)}`;
  return "";
}

// ---------------------------------------------------------------- export data
export function exportRows(products = [], siteBase = "") {
  return (products || []).map((product) => ({
    name: product.name || "",
    sku: product.sku || "",
    stock: Number(product.stock) || 0,
    price: product.price === null || product.price === undefined || product.price === "" ? "" : product.price,
    link: productLink(product, siteBase),
    image: product.image || product.websiteImage || "",
    websiteProductId: product.websiteProductId || "",
  }));
}

export function buildTextList(products = [], siteBase = "", title = "Stock list") {
  const lines = exportRows(products, siteBase).map((row) => {
    const meta = [
      `Qty: ${row.stock}`,
      row.sku ? `SKU: ${row.sku}` : "",
      row.price !== "" ? `Price: ${row.price}` : "",
    ].filter(Boolean).join(" · ");
    return `• ${row.name} — ${meta}${row.link ? "\n  " + row.link : ""}`;
  });
  return `${title}\n${lines.length} item(s)\n\n${lines.join("\n")}`;
}

const csvCell = (value) => `"${String(value === null || value === undefined ? "" : value).replace(/"/g, '""')}"`;

export function buildCsv(products = [], siteBase = "") {
  const header = ["Product Name", "SKU", "Stock", "Price", "Website Link"];
  const lines = [header.map(csvCell).join(",")];
  for (const row of exportRows(products, siteBase)) {
    lines.push([row.name, row.sku, row.stock, row.price, row.link].map(csvCell).join(","));
  }
  return lines.join("\r\n");
}

export function downloadText(filename, content, mime = "text/plain;charset=utf-8") {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function shareFileSupported() {
  if (typeof navigator === "undefined" || !navigator.canShare) return false;
  try {
    const probe = new File(["x"], "probe.txt", { type: "text/plain" });
    return navigator.canShare({ files: [probe] });
  } catch {
    return false;
  }
}

const escapeHtml = (value) => String(value === null || value === undefined ? "" : value)
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const initials = (name) => String(name || "?")
  .split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]).join("").toUpperCase();

/**
 * A single self-contained HTML file.
 *   layout 'list'  -> clickable rows
 *   layout 'cards' -> thumbnail boxes with a quantity badge on the image
 * Both carry a live search box, so the shared file stays usable after sending.
 */
export function buildInteractiveHtml({
  products = [],
  layout = "list",
  siteBase = "",
  title = "Stock list",
  includeImages = true,
  filterText = "",
} = {}) {
  const rows = exportRows(products, siteBase);
  const totalQty = rows.reduce((sum, row) => sum + (Number(row.stock) || 0), 0);
  const now = new Date();
  const generated = `${String(now.getDate()).padStart(2, "0")}/${String(now.getMonth() + 1).padStart(2, "0")}/${now.getFullYear()} ${now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" })}`;
  const searchable = (row) => {
    const normal = normaliseSearchText(`${row.name} ${row.sku || ""}`);
    const compact = normal.replace(/\s+/g, "");
    return escapeHtml(`${normal} ${compact}`);
  };

  const thumb = (row, size, isCard = false) => {
    const sizeStyle = isCard
      ? "width:100%;height:100%;border-radius:0"
      : `width:${size}px;height:${size}px`;
    const placeholder = `<span class="thumb ph" style="display:${includeImages && row.image ? "none" : "inline-flex"};${sizeStyle}">${escapeHtml(initials(row.name))}</span>`;
    if (includeImages && row.image) {
      return `<img class="thumb" src="${escapeHtml(row.image)}" alt="${escapeHtml(row.name)}" loading="lazy" onerror="this.style.display='none';this.nextElementSibling.style.display='inline-flex'">${placeholder}`;
    }
    return placeholder;
  };

  const items = layout === "cards"
    ? rows.map((row) => {
      const inner = `
        <div class="card-thumb">
          ${thumb(row, 156, true)}
          <span class="badge">Qty ${row.stock}</span>
        </div>
        <div class="card-body">
          <div class="card-name">${escapeHtml(row.name)}</div>
          <div class="card-meta">${row.sku ? "SKU " + escapeHtml(row.sku) : "No SKU"}${row.price !== "" ? " · AED " + escapeHtml(row.price) : ""}</div>
        </div>`;
      const search = searchable(row);
      return row.link
        ? `<a class="card" data-search="${search}" href="${escapeHtml(row.link)}" target="_blank" rel="noopener noreferrer">${inner}</a>`
        : `<div class="card" data-search="${search}">${inner}</div>`;
    }).join("\n")
    : rows.map((row) => {
      const inner = `
        ${thumb(row, 40)}
        <span class="row-name">${escapeHtml(row.name)}</span>
        <span class="row-sku">${escapeHtml(row.sku || "—")}</span>
        <span class="row-price">${row.price !== "" ? "AED " + escapeHtml(row.price) : "—"}</span>
        <span class="row-qty">Qty ${row.stock}</span>`;
      const search = searchable(row);
      return row.link
        ? `<a class="row" data-search="${search}" href="${escapeHtml(row.link)}" target="_blank" rel="noopener noreferrer">${inner}</a>`
        : `<div class="row" data-search="${search}">${inner}</div>`;
    }).join("\n");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif; background: #f4f6f8; color: #1c2b33; }
  header { position: sticky; top: 0; z-index: 2; background: #0f766e; color: #fff; padding: 14px 18px; box-shadow: 0 2px 8px rgba(0,0,0,.15); }
  header h1 { margin: 0 0 4px; font-size: 1.15rem; }
  header .sub { font-size: .78rem; opacity: .85; }
  .toolbar { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; margin-top: 10px; }
  .toolbar input { flex: 1 1 220px; min-width: 180px; padding: 8px 10px; border-radius: 8px; border: 0; font-size: .9rem; }
  .toolbar .count { font-size: .8rem; opacity: .9; }
  main { padding: 16px; max-width: 1200px; margin: 0 auto; }
  a { color: inherit; text-decoration: none; }
  .row { display: grid; grid-template-columns: 40px 1fr 130px 110px 90px; gap: 10px; align-items: center; background: #fff; border: 1px solid #e2e8ee; border-radius: 10px; padding: 10px 12px; margin-bottom: 8px; }
  .row:hover { border-color: #0f766e; box-shadow: 0 1px 6px rgba(15,118,110,.18); }
  .row-name { font-weight: 600; font-size: .9rem; }
  .row-sku, .row-price { font-size: .8rem; color: #5b6b75; }
  .row-qty { justify-self: end; font-weight: 700; color: #0f766e; background: #e6f4f1; border-radius: 999px; padding: 3px 10px; font-size: .8rem; }
  .thumb { border-radius: 8px; object-fit: cover; background: #e9edf1; display: inline-flex; align-items: center; justify-content: center; font-weight: 700; color: #607d8b; font-size: .8rem; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 14px; }
  .card { display: flex; flex-direction: column; background: #fff; border: 1px solid #e2e8ee; border-radius: 12px; overflow: hidden; }
  .card:hover { border-color: #0f766e; box-shadow: 0 3px 12px rgba(15,118,110,.18); transform: translateY(-1px); transition: .15s; }
  .card-thumb { position: relative; background: #eef2f5; }
  .card-thumb .thumb { width: 100%; height: 156px; border-radius: 0; }
  .badge { position: absolute; right: 8px; bottom: 8px; background: #0f766e; color: #fff; border-radius: 999px; padding: 3px 10px; font-size: .78rem; font-weight: 700; box-shadow: 0 1px 4px rgba(0,0,0,.25); }
  .card-body { padding: 10px 12px 12px; }
  .card-name { font-weight: 600; font-size: .87rem; line-height: 1.3; }
  .card-meta { margin-top: 4px; font-size: .76rem; color: #5b6b75; }
  .empty { text-align: center; color: #78909c; padding: 40px 10px; }
  footer { text-align: center; color: #90a4ae; font-size: .72rem; padding: 18px; }
</style>
</head>
<body>
<header>
  <h1>${escapeHtml(title)}</h1>
  <div class="sub">${rows.length} item(s) · total quantity ${totalQty} · generated ${escapeHtml(generated)}${filterText ? " · " + escapeHtml(filterText) : ""}</div>
  <div class="toolbar">
    <input id="q" type="search" placeholder="Search this list…" autocomplete="off">
    <span class="count" id="visible">${rows.length} shown</span>
  </div>
</header>
<main>
  <div class="${layout === "cards" ? "grid" : "list"}">
    ${items || '<div class="empty">No products in this list.</div>'}
  </div>
</main>
<footer>Tap any item to open it on the website. If the shop is in password/maintenance mode, the link opens the shop's password page.</footer>
<script>
(function () {
  var input = document.getElementById('q');
  var counter = document.getElementById('visible');
  var items = Array.prototype.slice.call(document.querySelectorAll('[data-search]'));
  if (!input) return;
  var GROUPS = [
    ['ysl', 'yves saint laurent'], ['lrp', 'la roche posay'],
    ['abh', 'anastasia beverly hills'], ['kvd', 'kat von d'],
    ['elf', 'e.l.f', 'elf cosmetics'], ['mac', 'm.a.c'],
    ['colour', 'color'], ['moisturiser', 'moisturizer'],
    ['cleanser', 'face wash', 'facewash'], ['sunscreen', 'sunblock', 'spf']
  ];
  function norm(value) {
    return String(value == null ? '' : value)
      .replace(/&amp;/gi, ' and ').replace(/&/g, ' and ')
      .normalize('NFD').replace(/[\\u0300-\\u036f]/g, '')
      .toLowerCase().replace(/\\.(?=[a-z0-9]|$)/g, '').replace(/['\\u2019]/g, '')
      .replace(/[^a-z0-9]+/g, ' ').trim().replace(/\\s+/g, ' ');
  }
  var synonyms = new Map();
  GROUPS.forEach(function (group) {
    var keys = group.map(norm).filter(Boolean);
    keys.forEach(function (key) {
      if (!synonyms.has(key)) synonyms.set(key, []);
      keys.forEach(function (other) { if (other !== key) synonyms.get(key).push(other); });
    });
  });
  function alternatives(term) {
    var key = norm(term);
    return [key].concat((key && synonyms.get(key)) || []);
  }
  function contains(haystack, needle) {
    var normal = norm(needle);
    if (!normal) return false;
    var compact = normal.replace(/\\s+/g, '');
    return haystack.indexOf(normal) > -1 || haystack.indexOf(compact) > -1;
  }
  input.addEventListener('input', function () {
    var raw = norm(input.value);
    var terms = raw.split(' ').filter(Boolean);
    var whole = alternatives(raw);
    var shown = 0;
    items.forEach(function (item) {
      var haystack = norm(item.getAttribute('data-search'));
      var itemMatch = raw ? (whole.some(function (phrase) { return contains(haystack, phrase); })
        || terms.every(function (term) { return alternatives(term).some(function (alt) { return contains(haystack, alt); }); })) : true;
      item.style.display = itemMatch ? '' : 'none';
      if (itemMatch) shown += 1;
    });
    counter.textContent = shown + ' shown';
  });
})();
</script>
</body>
</html>`;
}

// ============================================================================
// 🧮 INVENTORY SYNC — parsing, matching and document building
// ============================================================================
// Pure functions only: no React, no network. The panel calls these, and the
// behaviour is covered by scripts/otaccount-inventory-sync-test.mjs.
//
// Statuses:
//   matched   - one confident match (SKU first, then exact name)
//   fuzzy     - a close-but-unsure match -> Solution Centre
//   missing   - nothing similar on the website -> Solution Centre
//   duplicate - the same SKU/name appears twice in the file -> Solution Centre
//   invalid   - no name, or a negative/non-numeric quantity -> Solution Centre
// ============================================================================

export const cleanName = (value) => String(value || "")
  .replace(/&amp;/g, "and")
  .replace(/[\u0600-\u06FF]/g, " ")      // Arabic text never helps an English match
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, " ")
  .trim();

export const cleanSku = (value) => String(value || "").trim().toUpperCase();

export function toNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const text = String(value).replace(/[^0-9.,-]/g, "").replace(/,/g, "");
  if (!text) return null;
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
}

export function chunk(array, size) {
  const out = [];
  for (let index = 0; index < array.length; index += size) out.push(array.slice(index, index + size));
  return out;
}

// ---------------------------------------------------------------- CSV
export function detectDelimiter(text) {
  const firstLine = String(text || "").split(/\r?\n/)[0] || "";
  const tabs = (firstLine.match(/\t/g) || []).length;
  const commas = (firstLine.match(/,/g) || []).length;
  const semis = (firstLine.match(/;/g) || []).length;
  if (tabs >= commas && tabs >= semis && tabs > 0) return "\t";
  if (semis > commas && semis > 0) return ";";
  return ",";
}

export function parseDelimited(text, delimiter = detectDelimiter(text)) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  const source = String(text || "").replace(/^\uFEFF/, "");
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quoted) {
      if (char === '"') {
        if (source[index + 1] === '"') { field += '"'; index += 1; } else quoted = false;
      } else field += char;
    } else if (char === '"') {
      quoted = true;
    } else if (char === delimiter) {
      row.push(field); field = "";
    } else if (char === "\n") {
      row.push(field); rows.push(row); row = []; field = "";
    } else if (char !== "\r") {
      field += char;
    }
  }
  if (field.length > 0 || row.length > 0) { row.push(field); rows.push(row); }
  return rows.filter((cells) => cells.some((cell) => String(cell).trim() !== ""));
}

const FIELD_ALIASES = {
  name: ["name", "product", "product name", "productname", "title", "item", "item name", "itemname", "particulars", "description", "item description"],
  sku: ["sku", "code", "item code", "itemcode", "product code", "productcode", "article", "article no", "style", "style code", "ref", "reference"],
  barcode: ["barcode", "bar code", "ean", "gtin", "upc"],
  qty: ["qty", "quantity", "stock", "on hand", "onhand", "available", "balance", "closing", "closing stock", "closing qty", "qty in hand", "pcs", "units"],
  price: ["price", "rate", "cost", "cost price", "costprice", "purchase price", "buying price", "unit price", "unitprice", "amount"],
};

const normaliseHeader = (value) => String(value || "")
  .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

function headerFields(cells) {
  const mapped = {};
  (cells || []).forEach((cell, index) => {
    const header = normaliseHeader(cell);
    if (!header) return;
    for (const [field, aliases] of Object.entries(FIELD_ALIASES)) {
      if (mapped[field] !== undefined) continue;
      if (aliases.includes(header)) mapped[field] = index;
    }
  });
  return mapped;
}

/** Accepts a raw matrix (rows of cells) and returns normalised inventory rows. */
export function rowsFromMatrix(matrix) {
  if (!Array.isArray(matrix) || matrix.length === 0) return [];
  let headerIndex = -1;
  let mapped = {};
  for (let index = 0; index < Math.min(matrix.length, 10); index += 1) {
    const candidate = headerFields(matrix[index]);
    if (candidate.name !== undefined || candidate.sku !== undefined) { headerIndex = index; mapped = candidate; break; }
  }

  if (headerIndex === -1) {
    // No recognisable header: assume name, qty, price, sku in that order.
    mapped = { name: 0, qty: 1, price: 2, sku: 3 };
  }

  const records = [];
  for (let index = headerIndex + 1; index < matrix.length; index += 1) {
    const cells = matrix[index];
    const pick = (field) => (mapped[field] === undefined ? "" : cells[mapped[field]]);
    const name = String(pick("name") || "").trim();
    const sku = String(pick("sku") || "").trim();
    if (!name && !sku) continue;
    records.push({
      name: name || sku,
      sku,
      barcode: String(pick("barcode") || "").trim(),
      qty: toNumber(pick("qty")),
      price: toNumber(pick("price")),
    });
  }
  if (mapped.qty === undefined && records.length > 0) {
    throw new Error("No quantity column found. Use a header such as Qty, Quantity or Stock.");
  }
  return records;
}

/** Reads .csv/.tsv/.txt/.json/.xlsx/.xls and returns normalised rows. */
export async function parseInventoryFile(file) {
  if (!file) throw new Error("Choose a file first.");
  const name = String(file.name || "").toLowerCase();

  if (/\.xlsx?$/i.test(name)) {
    const XLSX = await import("xlsx");
    const buffer = await file.arrayBuffer();
    const workbook = XLSX.read(buffer, { type: "array" });
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    if (!sheet) throw new Error("The workbook has no sheets.");
    const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, blankrows: false, defval: "" });
    return rowsFromMatrix(matrix);
  }

  const text = await file.text();
  if (/\.json$/i.test(name)) {
    const parsed = JSON.parse(text);
    const list = Array.isArray(parsed) ? parsed : (parsed.items || parsed.products || parsed.rows || []);
    if (!Array.isArray(list)) throw new Error("The JSON file has no array of rows.");
    return list.map((entry) => ({
      name: String(entry.name || entry.title || entry.product || entry.sku || "").trim(),
      sku: String(entry.sku || entry.code || "").trim(),
      barcode: String(entry.barcode || entry.gtin || "").trim(),
      qty: toNumber(entry.qty ?? entry.quantity ?? entry.stock ?? entry.available),
      price: toNumber(entry.price ?? entry.rate ?? entry.cost),
    })).filter((row) => row.name || row.sku);
  }

  return rowsFromMatrix(parseDelimited(text));
}

// ---------------------------------------------------------------- matching
const tokens = (value) => new Set(cleanName(value).split(" ").filter((word) => word.length > 2));

function similarity(a, b) {
  const left = tokens(a);
  const right = tokens(b);
  if (left.size === 0 || right.size === 0) return 0;
  let shared = 0;
  for (const token of left) if (right.has(token)) shared += 1;
  return shared / (left.size + right.size - shared || 1);
}

function bestFuzzy(nameKey, website) {
  let best = null;
  let bestScore = 0;
  for (const candidate of website) {
    const score = similarity(nameKey, candidate.title);
    if (score > bestScore) { bestScore = score; best = candidate; }
  }
  return bestScore >= 0.6 ? best : null;
}

/**
 * Adds `status`, `websiteMatch` and `matchType` to every parsed row.
 * Duplicates are detected on SKU first, then on the cleaned name.
 */
export function analyseRows(rows, websiteProducts = []) {
  const bySku = new Map();
  const byName = new Map();
  for (const product of websiteProducts) {
    const sku = cleanSku(product.sku);
    if (sku) bySku.set(sku, product);
    const name = cleanName(product.title);
    if (name) byName.set(name, product);
  }

  const seen = new Map();
  return (rows || []).map((row, index) => {
    const key = "row-" + index;
    const qty = row.qty === null || row.qty === undefined ? null : Number(row.qty);
    const nameKey = cleanName(row.name);
    const skuKey = cleanSku(row.sku);
    const duplicateKey = skuKey || nameKey;

    let status = "matched";
    let note = "";

    if (!nameKey && !skuKey) {
      status = "invalid";
      note = "No product name or SKU.";
    } else if (qty === null || !Number.isFinite(qty) || qty < 0) {
      status = "invalid";
      note = "Quantity is missing or not a non-negative number.";
    }

    let duplicateOf = null;
    if (duplicateKey && seen.has(duplicateKey)) {
      duplicateOf = seen.get(duplicateKey);
      if (status !== "invalid") {
        status = "duplicate";
        note = `Same ${skuKey ? "SKU" : "name"} as row ${duplicateOf + 1}.`;
      }
    } else if (duplicateKey) {
      seen.set(duplicateKey, index);
    }

    let match = skuKey ? bySku.get(skuKey) || null : null;
    let matchType = match ? "sku" : null;
    if (!match && nameKey && byName.has(nameKey)) {
      match = byName.get(nameKey);
      matchType = "name";
    }
    if (!match && nameKey) {
      const fuzzy = bestFuzzy(nameKey, websiteProducts);
      if (fuzzy) { match = fuzzy; matchType = "fuzzy"; }
    }

    if (status === "matched") {
      if (!match) {
        status = "missing";
        note = "Not found on the website.";
      } else if (matchType === "fuzzy") {
        status = "fuzzy";
        note = `Closest website product: ${match.title}`;
      }
    }

    return {
      ...row,
      key,
      qty,
      priceNum: row.price === null || row.price === undefined ? null : Number(row.price),
      websiteMatch: match,
      matchType,
      status,
      note,
      duplicateOf,
    };
  });
}

// ---------------------------------------------------------------- comparison
// Website vs OTACCOUNT. Exact = the same name after case/punctuation/spacing is
// removed. Near = only a spacing, spelling or digit difference, so a human can
// decide; anything further apart is not reported as a duplicate at all.
const compactName = (value) => cleanName(value).replace(/\s+/g, "");
const digitsOf = (value) => (String(value || "").match(/\d+/g) || []).join("|");

/** Levenshtein distance, abandoned as soon as it must exceed `max`. */
function boundedEditDistance(a, b, max) {
  const n = a.length;
  const m = b.length;
  if (a === b) return 0;
  if (Math.abs(n - m) > max) return max + 1;
  let prev = new Array(m + 1);
  let cur = new Array(m + 1);
  for (let j = 0; j <= m; j += 1) prev[j] = j;
  for (let i = 1; i <= n; i += 1) {
    cur[0] = i;
    let rowMin = cur[0];
    const from = Math.max(1, i - max);
    const to = Math.min(m, i + max);
    for (let j = 1; j < from; j += 1) cur[j] = max + 1;
    for (let j = from; j <= to; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (cur[j] < rowMin) rowMin = cur[j];
    }
    for (let j = to + 1; j <= m; j += 1) cur[j] = max + 1;
    if (rowMin > max) return max + 1;
    const swap = prev; prev = cur; cur = swap;
  }
  return prev[m];
}

const allowedEdits = (compact) => (compact.length >= 8 ? 2 : 1);

function nearKind(nameA, nameB, compactA, compactB) {
  if (compactA === compactB) return "spacing";
  if (digitsOf(nameA) !== digitsOf(nameB)) return "digits";
  return "spelling";
}

function findNearPairs(items, nameOf) {
  const entries = (items || [])
    .map((item) => ({ item, name: nameOf(item), compact: compactName(nameOf(item)) }))
    .filter((entry) => entry.compact);
  const buckets = new Map();
  for (const entry of entries) {
    const bucket = buckets.get(entry.compact.length) || [];
    bucket.push(entry);
    buckets.set(entry.compact.length, bucket);
  }
  const out = [];
  for (const [length, bucket] of buckets) {
    for (let i = 0; i < bucket.length; i += 1) {
      const left = bucket[i];
      for (let j = i + 1; j < bucket.length; j += 1) {
        const right = bucket[j];
        if (left.compact === right.compact) {
          out.push({ kind: "spacing", a: left.name, b: right.name, distance: 0, itemA: left.item, itemB: right.item });
          continue;
        }
        const allowed = Math.min(allowedEdits(left.compact), allowedEdits(right.compact));
        const distance = boundedEditDistance(left.compact, right.compact, allowed);
        if (distance > 0 && distance <= allowed) {
          out.push({ kind: nearKind(left.name, right.name, left.compact, right.compact), a: left.name, b: right.name, distance, itemA: left.item, itemB: right.item });
        }
      }
      for (let longer = length + 1; longer <= length + 2; longer += 1) {
        for (const right of buckets.get(longer) || []) {
          const allowed = Math.min(allowedEdits(left.compact), allowedEdits(right.compact));
          if (right.compact.length - left.compact.length > allowed) continue;
          const distance = boundedEditDistance(left.compact, right.compact, allowed);
          if (distance > 0 && distance <= allowed) {
            out.push({ kind: nearKind(left.name, right.name, left.compact, right.compact), a: left.name, b: right.name, distance, itemA: left.item, itemB: right.item });
          }
        }
      }
    }
  }
  return out;
}

/** Duplicate pairs inside one catalogue list (spacing/spelling, not size variants). */
export function findDuplicatePairs(products = []) {
  return findNearPairs(products, (product) => String(product?.name || ""))
    .filter((pair) => pair.kind !== "digits");
}

/**
 * Website vs OTACCOUNT report. Quantities are compared only on exact name matches.
 * Returns: exact (with qty diff), qtyMismatch, near (cross-side near duplicates),
 * otOnly, websiteOnly, duplicates inside each side.
 */
export function compareInventories(localProducts = [], websiteProducts = []) {
  const local = (localProducts || []).filter((p) => p && (p.name || p.id));
  const web = (websiteProducts || []).filter((p) => p && (p.title || p.name || p.id));
  const localName = (p) => String(p.name || "");
  const webName = (p) => String(p.title || p.name || "");

  const localByName = new Map();
  const webByName = new Map();
  for (const p of local) {
    const key = cleanName(localName(p));
    if (key && !localByName.has(key)) localByName.set(key, p);
  }
  for (const p of web) {
    const key = cleanName(webName(p));
    if (key && !webByName.has(key)) webByName.set(key, p);
  }

  const exact = [];
  for (const [key, p] of localByName) {
    const match = webByName.get(key);
    if (!match) continue;
    const localQty = Number(p.stock) || 0;
    const websiteQty = Number(match.quantity) || 0;
    exact.push({
      local: p,
      website: match,
      localName: localName(p),
      websiteName: webName(match),
      localQty,
      websiteQty,
      difference: localQty - websiteQty,
      match: localQty === websiteQty,
    });
  }

  const otOnly = local.filter((p) => !webByName.has(cleanName(localName(p))));
  const websiteOnly = web.filter((p) => !localByName.has(cleanName(webName(p))));

  // Cross-side near pairs: a local name that is not on the website, paired with the
  // closest website product that differs only in spacing, a typo, or a number.
  const webEntries = web
    .map((item) => ({ item, compact: compactName(webName(item)) }))
    .filter((entry) => entry.compact);
  const webBuckets = new Map();
  for (const entry of webEntries) {
    const bucket = webBuckets.get(entry.compact.length) || [];
    bucket.push(entry);
    webBuckets.set(entry.compact.length, bucket);
  }

  const near = [];
  for (const p of otOnly) {
    const compact = compactName(localName(p));
    if (!compact) continue;
    const allowed = allowedEdits(compact);
    let best = null;
    for (let length = compact.length - allowed; length <= compact.length + allowed; length += 1) {
      const bucket = webBuckets.get(length);
      if (!bucket) continue;
      for (const candidate of bucket) {
        // The same cleaned name is an exact match, never a near duplicate.
        if (cleanName(localName(p)) === cleanName(webName(candidate.item))) continue;
        const distance = boundedEditDistance(compact, candidate.compact, allowed);
        if (distance > allowed) continue;
        if (!best || distance < best.distance) {
          best = { website: candidate.item, distance, compact: candidate.compact };
        }
      }
    }
    if (!best) continue;
    near.push({
      local: p,
      website: best.website,
      localName: localName(p),
      websiteName: webName(best.website),
      kind: nearKind(localName(p), webName(best.website), compact, best.compact),
      distance: best.distance,
    });
  }
  near.sort((a, b) => a.distance - b.distance);
  const usedWebsite = new Set();
  const nearPairs = near.filter((pair) => {
    const key = String(pair.website.id);
    if (usedWebsite.has(key)) return false;
    usedWebsite.add(key);
    return true;
  });

  return {
    totals: { ot: local.length, website: web.length },
    exact,
    qtyMismatch: exact.filter((row) => !row.match),
    near: nearPairs,
    otOnly,
    websiteOnly,
    duplicates: {
      // Inside one list, a size/number difference is a different product, not a
      // duplicate — only spacing and spelling pairs are reported there.
      ot: findNearPairs(local, localName).filter((pair) => pair.kind !== "digits").slice(0, 500),
      website: findNearPairs(web, webName).filter((pair) => pair.kind !== "digits").slice(0, 500),
    },
    generatedAt: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------- documents
const productsPath = (appId, scope) => `artifacts/${appId}/users/${scope}/products`;
const invoicesPath = (appId, scope) => `artifacts/${appId}/users/${scope}/purchaseInvoices`;

export function slugId(value, fallback = "item") {
  const slug = String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  return slug || fallback;
}

/** Normalise the shop address used to build product links. */
export function normaliseSiteBase(value) {
  const text = String(value || "").trim();
  if (!text) return "";
  const withProtocol = /^https?:\/\//i.test(text) ? text : "https://" + text;
  return withProtocol.replace(/\/+$/, "");
}

/** Public product URL from a handle (or a previously stored URL). */
export function websiteUrlFor(siteBase, product = {}) {
  if (product.websiteUrl) return product.websiteUrl;
  const base = normaliseSiteBase(siteBase);
  const handle = product.websiteHandle || product.handle || "";
  if (!base || !handle) return "";
  return `${base}/products/${encodeURIComponent(handle)}`;
}

const DATA_URL_RE = /^data:([^;,]+)?;base64,(.*)$/i;

/** Raw base64 for Shopify's image `attachment` field (any data URL prefix removed). */
export function imageAttachmentFromValue(value) {
  const text = String(value || "").trim();
  if (!text) return "";
  const match = DATA_URL_RE.exec(text);
  return String(match ? match[2] : text).trim();
}

/**
 * One Shopify image descriptor from a stored image value. Accepts a URL string,
 * a data URL, a prepared `{ attachment, filename, alt }` upload or a local
 * `{ src, alt }` pair. Returns null when there is nothing usable to send.
 */
export function buildImagePayload(image, fallbackAlt = "") {
  if (!image) return null;
  const source = typeof image === "string" ? { src: image } : image;
  if (!source || typeof source !== "object") return null;
  const alt = String(source.alt || source.altText || fallbackAlt || "").trim();
  const raw = String(source.attachment || source.image || source.dataUrl || "").trim();
  const src = String(source.src || source.url || "").trim();
  if (src && DATA_URL_RE.test(src)) return buildImagePayload({ ...source, attachment: src, src: "" }, alt);
  const value = raw;
  if (value) {
    const attachment = imageAttachmentFromValue(value);
    if (!attachment) return null;
    const providedName = String(source.filename || source.name || "").trim();
    if (providedName) return { attachment, filename: providedName, ...(alt ? { alt } : {}) };
    const mime = (DATA_URL_RE.exec(value) || [])[1] || "";
    const ext = /png/i.test(mime) ? "png" : /webp/i.test(mime) ? "webp" : "jpg";
    return { attachment, filename: `${slugId(alt || "product")}.${ext}`, ...(alt ? { alt } : {}) };
  }
  if (src && /^https?:\/\//i.test(src)) return { src, ...(alt ? { alt } : {}) };
  return null;
}

/**
 * Shopify payload for a brand-new product created from a stock row (manual or
 * from the cosmetics catalogue). Only defined fields are sent, and the price is
 * always a Shopify money string.
 */
export function buildWebsiteProductPayload({
  title, sku = "", barcode = "", price = "", descriptionHtml = "", vendor = "",
  productType = "", tags = "", imageUrl = "", imageAttachment = "", imageFilename = "",
  images = null,
} = {}) {
  const name = String(title || "").trim();
  if (!name) throw new Error("A product title is required.");
  // Keep inventory tracking on: the storefront only shows a stock number for a
  // tracked variant, and OTACCOUNT owns the quantity pushed to it afterwards.
  const variant = { price: budgetPrice(price), inventory_management: "shopify" };
  if (sku) variant.sku = String(sku).trim();
  if (barcode) variant.barcode = String(barcode).trim();

  const payload = { title: name, status: "active", published_scope: "web", variants: [variant] };
  if (descriptionHtml) payload.body_html = String(descriptionHtml);
  if (vendor) payload.vendor = String(vendor).trim();
  if (productType) payload.product_type = String(productType).trim();
  if (tags) payload.tags = Array.isArray(tags) ? tags.join(", ") : String(tags);
  const imageList = [];
  for (const image of (Array.isArray(images) ? images : (images ? [images] : []))) {
    const entry = buildImagePayload(image, name);
    if (entry) imageList.push(entry);
  }
  if (!imageList.length && imageAttachment) {
    const entry = buildImagePayload({ attachment: imageAttachment, filename: imageFilename, alt: name }, name);
    if (entry) imageList.push(entry);
  } else if (!imageList.length && imageUrl) {
    const entry = buildImagePayload({ src: imageUrl, alt: name }, name);
    if (entry) imageList.push(entry);
  }
  if (imageList.length) payload.images = imageList;
  return payload;
}

function budgetPrice(price) {
  const number = price === "" || price === null || price === undefined ? 0 : Number(price);
  if (!Number.isFinite(number) || number < 0) throw new Error("Price must be a non-negative number.");
  return number.toFixed(2);
}

function localIndex(localProducts = []) {
  const bySku = new Map();
  const byName = new Map();
  for (const product of localProducts) {
    const sku = cleanSku(product.sku);
    if (sku) bySku.set(sku, product);
    const name = cleanName(product.name);
    if (name) byName.set(name, product);
  }
  return { bySku, byName };
}

export function openingInvoice({ date, productId, quantity, actor, sellPrice }) {
  const price = Number(sellPrice);
  return {
    date,
    refNo: `OPENING-${date}`,
    narration: "Opening stock captured from the live website",
    items: [{
      productId,
      quantity: Number(quantity),
      ...(sellPrice !== undefined && sellPrice !== null && sellPrice !== '' && Number.isFinite(price) ? { sellPrice: price } : {}),
    }],
    timestamp: new Date().toISOString(),
    createdBy: actor || "OTACCOUNT",
    lastEditedBy: actor || "OTACCOUNT",
    editCount: 0,
    status: "Created",
  };
}

/**
 * Docs for the uploaded rows. Existing OTACCOUNT products (SKU, then name) keep
 * their id and get their stock set; newcomers get a stable `imp-…` id.
 */
export function buildImportDocs({ rows, localProducts = [], appId, scope, date, createInvoices = false, actor, siteBase = "" }) {
  const { bySku, byName } = localIndex(localProducts);
  const docs = [];
  const used = new Set();
  let created = 0;
  let updated = 0;
  let invoices = 0;

  for (const row of rows || []) {
    if (row.status === "invalid" || row.status === "duplicate") continue;
    const skuKey = cleanSku(row.sku);
    const nameKey = cleanName(row.name);
    // A row renamed before import (often from the cosmetics database) must still
    // update the local product it came from, not create a second one.
    const local = (skuKey && bySku.get(skuKey))
      || (nameKey && byName.get(nameKey))
      || (row.sourceName && byName.get(cleanName(row.sourceName)))
      || null;
    const id = local?.id || `imp-${slugId(row.sku || row.name)}`;
    if (used.has(id)) continue;
    used.add(id);

    const match = row.websiteMatch || null;
    const data = {
      name: row.name,
      stock: Number(row.qty) || 0,
      ...(row.sku ? { sku: row.sku } : {}),
      ...(row.barcode ? { barcode: row.barcode } : {}),
      ...(row.priceNum !== null && row.priceNum !== undefined ? { price: row.priceNum } : {}),
      ...(match?.id ? { websiteProductId: String(match.id) } : {}),
      ...(match?.variantId ? { websiteVariantId: String(match.variantId) } : {}),
      ...(match?.handle ? { websiteHandle: match.handle } : {}),
      ...(match?.image ? { image: match.image } : {}),
      ...(websiteUrlFor(siteBase, match || {}) ? { websiteUrl: websiteUrlFor(siteBase, match || {}) } : {}),
      source: "import",
      importedAt: new Date().toISOString(),
    };

    docs.push({ path: productsPath(appId, scope), id, data });
    if (local) updated += 1; else created += 1;

    if (createInvoices && !local && Number(row.qty) > 0) {
      docs.push({
        path: invoicesPath(appId, scope),
        id: `open-${id}-${date}`,
        data: openingInvoice({ date, productId: id, quantity: row.qty, actor }),
      });
      invoices += 1;
    }
  }

  return { docs, created, updated, invoices };
}

/**
 * "Fetch & Save": every live website product becomes an OTACCOUNT item. Products
 * already present are left alone (their ledgers are not reset), and in-stock
 * newcomers get one opening purchase voucher each, all dated `date`.
 */
export function buildWebsiteSeedDocs({ websiteProducts = [], localProducts = [], appId, scope, date, createInvoices = true, actor, siteBase = "" }) {
  const { bySku, byName } = localIndex(localProducts);
  const docs = [];
  let created = 0;
  let skipped = 0;
  let invoices = 0;

  for (const product of websiteProducts) {
    if (!product || !product.id) continue;
    const skuKey = cleanSku(product.sku);
    const nameKey = cleanName(product.title);
    const local = (skuKey && bySku.get(skuKey)) || (nameKey && byName.get(nameKey)) || null;
    if (local) { skipped += 1; continue; }

    const id = `web-${product.id}`;
    const stock = Number(product.quantity) || 0;
    docs.push({
      path: productsPath(appId, scope),
      id,
      data: {
        name: product.title || skuKey || id,
        stock,
        ...(product.sku ? { sku: product.sku } : {}),
        ...(product.price ? { price: product.price } : {}),
        ...(product.barcode ? { barcode: product.barcode } : {}),
        websiteProductId: String(product.id),
        ...(product.variantId ? { websiteVariantId: String(product.variantId) } : {}),
        ...(product.handle ? { websiteHandle: product.handle } : {}),
        ...(product.image ? { image: product.image } : {}),
        ...(websiteUrlFor(siteBase, product) ? { websiteUrl: websiteUrlFor(siteBase, product) } : {}),
        source: "website",
        importedAt: new Date().toISOString(),
      },
    });
    created += 1;

    if (createInvoices && stock > 0) {
      docs.push({
        path: invoicesPath(appId, scope),
        id: `open-${id}-${date}`,
        data: openingInvoice({ date, productId: id, quantity: stock, actor, sellPrice: product.price }),
      });
      invoices += 1;
    }
  }

  return { docs, created, skipped, invoices };
}

/** A Solution Centre record for a row that cannot be written without a decision. */
export function solutionRecord(row, reason, detail) {
  const id = `sol-${slugId(row.sku || row.name)}-${row.key}`;
  return {
    id,
    reason,
    detail: detail || row.note || "",
    name: row.name,
    sku: row.sku || "",
    qty: row.qty,
    price: row.priceNum,
    websiteProductId: row.websiteMatch?.id || null,
    websiteVariantId: row.websiteMatch?.variantId || null,
    websiteTitle: row.websiteMatch?.title || "",
    createdAt: new Date().toISOString(),
    status: "open",
  };
}

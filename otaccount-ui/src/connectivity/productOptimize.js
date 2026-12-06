// ============================================================================
// 🪄 PRODUCT OPTIMISATION (browser side)
// ============================================================================
// Adds a finished, shopper-facing record for a product that was entered with just
// a name. The server owns the AI call (POST /api/ot/products/optimize), so the
// catalogue is written with clean titles, descriptions, tags, SKUs and SEO text.
//
// If the server cannot be reached, this module still produces a complete record
// locally so adding a product never fails just because the optimiser is offline.
// ============================================================================

import { slugId } from "./inventorySync.js";

const asString = (value) => (typeof value === "string" ? value.trim() : "");

function cleanTitle(value) {
  const text = asString(value).replace(/\s+/g, " ");
  if (!text) return "";
  return text[0].toUpperCase() + text.slice(1);
}

function escapeHtml(value) {
  return asString(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function tagsFromName(name) {
  const words = asString(name).toLowerCase().match(/[a-z0-9]{3,}/g) || [];
  return [...new Set(words)].slice(0, 8);
}

function skuFromName(name) {
  const words = asString(name).toUpperCase().match(/[A-Z0-9]+/g) || [];
  return (words.join("-").slice(0, 20).replace(/-+$/, "")) || "SKU-" + Date.now().toString(36).toUpperCase().slice(-6);
}

/** Complete product record built without any network call. */
export function localProductFields({ name = "", sku = "", barcode = "" } = {}) {
  const title = cleanTitle(name) || asString(name) || "New Product";
  const description = `${title} is available now at our store. A quality product chosen for everyday use.`;
  return {
    name: title,
    description,
    descriptionHtml: `<p>${escapeHtml(description)}</p>`,
    tags: tagsFromName(title),
    sku: asString(sku) || skuFromName(title),
    barcode: asString(barcode),
    productType: "",
    vendor: "",
    seoTitle: `${title} | Buy Online`.slice(0, 60),
    seoDescription: `Shop ${title} online. Quality products with fast delivery.`.slice(0, 155),
    handle: slugId(title, "product"),
  };
}

/** Normalise whatever the server returned so the saved document has one shape. */
function normaliseFields(raw, fallback) {
  const out = { ...fallback };
  if (!raw || typeof raw !== "object") return out;
  for (const key of ["name", "description", "sku", "barcode", "productType", "vendor", "seoTitle", "seoDescription", "handle"]) {
    const value = asString(raw[key]);
    if (value) out[key] = value;
  }
  if (Array.isArray(raw.tags)) {
    const tags = raw.tags.map((tag) => asString(tag).toLowerCase()).filter(Boolean);
    if (tags.length) out.tags = tags.slice(0, 10);
  }
  out.name = cleanTitle(out.name) || fallback.name;
  out.handle = slugId(out.handle || out.name, "product");
  out.description = asString(out.description) || fallback.description;
  out.descriptionHtml = `<p>${escapeHtml(out.description)}</p>`;
  out.seoTitle = (asString(out.seoTitle) || fallback.seoTitle).slice(0, 60);
  out.seoDescription = (asString(out.seoDescription) || fallback.seoDescription).slice(0, 155);
  return out;
}

/**
 * Optimise a product's fields. Always resolves to a complete record.
 * Throws only when no name is supplied.
 */
export async function optimizeProductFields({ name = "", sku = "", barcode = "" } = {}) {
  const givenName = asString(name);
  if (!givenName) throw new Error("A product name is required.");
  const fallback = localProductFields({ name: givenName, sku, barcode });
  try {
    if (typeof window !== "undefined" && typeof window.OT?.optimizeProduct === "function") {
      const result = await window.OT.optimizeProduct({ name: givenName, sku: asString(sku), barcode: asString(barcode) });
      return normaliseFields(result?.fields, fallback);
    }
  } catch {
    // Offline or the optimiser is unavailable - the local record is still complete.
  }
  return fallback;
}

// ============================================================================
// 🔗 SYNC OTACCOUNT WRITES TO THE WEBSITE
// ============================================================================
// The ledger in OTACCOUNT is authoritative. After a purchase, sale, edit or
// delete changes a product, these helpers read the *fresh* document and push the
// resulting stock (and optionally name/price) to the linked website product.
//
// Absolute values are sent, not deltas: replaying the same sync twice is safe.
// A product that is not linked (no websiteProductId) is skipped quietly, and a
// site that is not connected does not produce error noise in the UI.
//
// Firestore is loaded lazily (and can be injected) so the logic is testable in
// plain Node: see scripts/otaccount-website-sync-test.mjs.
// ============================================================================

import { buildImagePayload, buildWebsiteProductPayload, cleanName, cleanSku, websiteUrlFor } from "./inventorySync.js";

const productPath = (appId, scope) => `artifacts/${appId}/users/${scope}/products`;

export function syncAvailable() {
  return typeof window !== "undefined" && !!window.OT?.connectivity?.updateProduct;
}

function isSkippable(error) {
  const message = String(error?.message || "");
  return error?.status === 403 || error?.status === 409
    || /not connected|Connect the Shopify|owner account|approved OTACCOUNT owner|provisioned/i.test(message);
}

async function firestoreApi() {
  const [{ doc, getDoc, updateDoc }, { db }] = await Promise.all([
    import("firebase/firestore"),
    import("../firebase"),
  ]);
  return { doc, getDoc, updateDoc, db };
}

async function defaultReadProduct(appId, scope, id) {
  const { doc, getDoc, db } = await firestoreApi();
  const snap = await getDoc(doc(db, productPath(appId, scope), id));
  return snap.exists() ? { id, ...snap.data() } : null;
}

async function rememberVariantId(appId, scope, productId, variantId, deps) {
  if (deps?.cacheVariant) return deps.cacheVariant(productId, variantId);
  const { doc, updateDoc, db } = await firestoreApi();
  await updateDoc(doc(db, productPath(appId, scope), productId), { websiteVariantId: String(variantId) });
}

/** Website products synced before the variant id was stored can still be written to. */
async function resolveVariantId(product, { appId, scope, deps } = {}) {
  if (product?.websiteVariantId) return String(product.websiteVariantId);
  if (!product?.websiteProductId) return null;
  const data = await window.OT.connectivity.store(`products/${encodeURIComponent(product.websiteProductId)}`);
  const variantId = data?.product?.variants?.[0]?.id;
  if (!variantId) return null;
  if (appId && scope && product.id) {
    try { await rememberVariantId(appId, scope, product.id, variantId, deps); } catch { /* cache only */ }
  }
  return String(variantId);
}

export async function pushProduct(product, changes = {}, options = {}) {
  if (!syncAvailable() || !product?.websiteProductId) return { status: "skipped" };
  const variantId = await resolveVariantId(product, options);
  if (!variantId) return { status: "failed", error: "No website variant is linked" };

  const body = { productId: String(product.websiteProductId), variantId };
  if (changes.name !== undefined && changes.name !== null && changes.name !== "") body.title = changes.name;
  if (changes.status !== undefined && changes.status !== null && changes.status !== "") body.status = String(changes.status).toLowerCase();
  if (changes.price !== undefined && changes.price !== null && changes.price !== "") body.price = Number(changes.price).toFixed(2);
  if (changes.stock !== undefined && changes.stock !== null) body.quantity = Number(changes.stock);
  if (changes.inventoryPolicy === "continue" || changes.inventoryPolicy === "deny") {
    body.inventoryPolicy = changes.inventoryPolicy;
  }
  if (Object.keys(body).length <= 2) return { status: "skipped" };

  await window.OT.connectivity.updateProduct(body);
  return { status: "updated", name: changes.name || product.name || product.id };
}

/**
 * Reads each local product after the write and pushes it to the website.
 * `fields` chooses what to send: stock, name, price, status, inventoryPolicy.
 * `deps.readProduct` / `deps.cacheVariant` exist for tests only.
 */
export async function pushLocalProducts({ appId, scope, productIds = [], fields = ["stock"], deps = {} }) {
  const results = { updated: [], skipped: [], failed: [] };
  const ids = [...new Set((productIds || []).filter(Boolean))];
  // Apps without a website connection (for example the brandsinvent copy) must not
  // pay for a document read per product just to discover there is nothing to push.
  if (!syncAvailable()) {
    results.skipped = ids;
    return results;
  }
  const readProduct = deps.readProduct || ((id) => defaultReadProduct(appId, scope, id));

  for (const id of ids) {
    try {
      const product = await readProduct(id);
      if (!product) { results.skipped.push(id); continue; }

      const changes = {};
      if (fields.includes("stock")) changes.stock = product.stock;
      if (fields.includes("name")) changes.name = product.name;
      if (fields.includes("price")) changes.price = product.price;
      if (fields.includes("status") && product.status) changes.status = product.status;
      if (fields.includes("inventoryPolicy")) {
        changes.inventoryPolicy = product.specialPriority ? "continue" : (product.inventoryPolicy || "deny");
      }

      const outcome = await pushProduct(product, changes, { appId, scope, deps });
      if (outcome.status === "updated") results.updated.push(outcome.name);
      else if (outcome.status === "failed") results.failed.push({ id, error: outcome.error });
      else results.skipped.push(product.name || id);
    } catch (error) {
      if (isSkippable(error)) results.skipped.push(id);
      else results.failed.push({ id, error: error.message });
    }
  }
  return results;
}

/**
 * Creates a product on the linked website and saves the resulting ids on the
 * local document, so the next stock push (purchase, sale, edit) finds it.
 *
 * Never throws. A disconnected website, a team member without owner rights or a
 * Shopify outage must not make "add product" look like it failed when the local
 * document was already written.
 *
 * Returns { linked: true, name, websiteProductId, websiteVariantId?, websiteUrl? }
 * or { linked: false, reason }.
 */
function imageSourceFromItem(item) {
  if (!item) return "";
  if (typeof item === "string") return item.trim();
  return String(item.src || item.url || "").trim();
}

function websiteImageSources(product) {
  const images = Array.isArray(product?.images) ? product.images : [];
  return images.map(imageSourceFromItem).filter(Boolean);
}

/** Local copies of the picked images, used only when Shopify echoes no image URLs back. */
function fallbackImageSources(images = []) {
  const list = Array.isArray(images) ? images : (images ? [images] : []);
  return list.map((image) => {
    if (!image) return "";
    if (typeof image === "string") return image.trim();
    if (image.preview) return String(image.preview);
    const src = imageSourceFromItem(image);
    if (src) return src;
    const attachment = String(image.attachment || image.image || "").trim();
    if (attachment) return attachment.startsWith("data:") ? attachment : `data:image/jpeg;base64,${attachment}`;
    return "";
  }).filter(Boolean);
}

export async function createWebsiteProduct({ appId, scope, productId, name, price = "", sku = "", barcode = "", descriptionHtml = "", vendor = "", productType = "", tags = "", stock = undefined, images = [] } = {}) {
  if (!syncAvailable() || typeof window.OT.connectivity.store !== "function") {
    return { linked: false, reason: "the website is not connected" };
  }
  const title = String(name || "").trim();
  if (!title) return { linked: false, reason: "the product has no name" };

  let product;
  try {
    const payload = buildWebsiteProductPayload({ title, sku, barcode, price, descriptionHtml, vendor, productType, tags, images });
    const created = await window.OT.connectivity.store("products", { method: "POST", body: payload });
    product = created?.product;
    if (!product?.id) throw new Error("The website did not return the new product.");
  } catch (error) {
    return {
      linked: false,
      reason: isSkippable(error)
        ? "the website did not allow this role to create products (ask the owner in Roles & Capabilities)"
        : (error?.message || "the website rejected the product"),
    };
  }

  const variantId = product?.variants?.[0]?.id;
  // A new Shopify variant starts at zero, so send the OTACCOUNT quantity as the
  // absolute stock value right away. Failure here must never undo the create.
  let stockNote = "";
  if (variantId && stock !== undefined && stock !== null && Number.isFinite(Number(stock))
    && typeof window.OT.connectivity.setStock === "function") {
    try {
      await window.OT.connectivity.setStock({
        variantId: String(variantId),
        available: Math.max(0, Math.trunc(Number(stock))),
      });
    } catch (error) {
      stockNote = `its website quantity could not be set (${error.message})`;
    }
  }

  const createdImages = websiteImageSources(product);
  const localImages = createdImages.length ? createdImages : fallbackImageSources(images);
  const url = websiteUrlFor(websiteBase(), { handle: product.handle });
  const link = {
    linked: true,
    name: title,
    websiteProductId: String(product.id),
    ...(variantId ? { websiteVariantId: String(variantId) } : {}),
    ...(product.handle ? { websiteHandle: product.handle } : {}),
    ...(url ? { websiteUrl: url } : {}),
    ...(localImages.length ? { image: localImages[0], images: localImages } : {}),
  };

  if (appId && scope && productId) {
    try {
      const { doc, updateDoc, db } = await firestoreApi();
      await updateDoc(doc(db, productPath(appId, scope), String(productId)), {
        websiteProductId: link.websiteProductId,
        ...(link.websiteVariantId ? { websiteVariantId: link.websiteVariantId } : {}),
        ...(link.websiteHandle ? { websiteHandle: link.websiteHandle } : {}),
        ...(link.websiteUrl ? { websiteUrl: link.websiteUrl } : {}),
        ...(localImages.length ? { image: localImages[0], images: localImages } : {}),
        websiteSyncedAt: new Date().toISOString(),
      });
    } catch (error) {
      // The product exists on the website but the local link could not be saved.
      link.note = `its local link was not saved (${error.message})`;
    }
  }
  if (stockNote) link.note = link.note ? `${link.note}; ${stockNote}` : stockNote;
  return link;
}

/**
 * Applies image additions/removals to an already linked website product. New
 * images are uploaded first, removals go through the product-images endpoint,
 * and the product is re-read so the caller stores the website's final list.
 *
 * Returns { uploaded, deleted, failed, images, skipped?, reason? } where
 * `images` is [{ id?, src, alt?, position? }] from Shopify. Single-image failures
 * are reported in `failed`; a product that is not linked is skipped.
 */
export async function syncWebsiteProductImages(product, { add = [], remove = [] } = {}) {
  const outcome = { uploaded: [], deleted: [], failed: [], images: [], read: false };
  const productId = product?.websiteProductId ? String(product.websiteProductId) : "";
  if (!productId) return { ...outcome, skipped: true, reason: "the product is not linked to the website" };
  if (!syncAvailable() || typeof window.OT.connectivity.store !== "function") {
    return { ...outcome, skipped: true, reason: "the website is not connected" };
  }
  const productPath = `products/${encodeURIComponent(productId)}`;
  const readImages = async () => {
    const data = await window.OT.connectivity.store(productPath);
    const list = Array.isArray(data?.product?.images) ? data.product.images : [];
    return list.map((image) => ({
      ...(image?.id ? { id: String(image.id) } : {}),
      src: String(image?.src || "").trim(),
      ...(image?.alt ? { alt: String(image.alt) } : {}),
      ...(image?.position !== undefined && image?.position !== null ? { position: image.position } : {}),
    })).filter((image) => image.src || image.id);
  };

  let existing = [];
  try { existing = await readImages(); }
  catch (error) {
    return { ...outcome, skipped: true, reason: error?.message || "the website product could not be read" };
  }
  const alt = String(product?.name || product?.title || "").trim();

  const removeList = Array.isArray(remove) ? remove : (remove ? [remove] : []);
  for (const item of removeList) {
    const wanted = typeof item === "string" ? { src: item } : (item || {});
    const target = wanted.id
      ? existing.find((image) => String(image.id) === String(wanted.id))
      : existing.find((image) => image.src === String(wanted.src || ""));
    if (!target?.id) continue;
    try {
      await window.OT.connectivity.store(`${productPath}/images/${encodeURIComponent(String(target.id))}`, { method: "DELETE" });
      outcome.deleted.push(String(target.id));
    } catch (error) {
      outcome.failed.push({ action: "delete", imageId: String(target.id), error: error?.message || "the website could not remove the image" });
    }
  }

  const addList = Array.isArray(add) ? add : (add ? [add] : []);
  for (const image of addList) {
    const descriptor = buildImagePayload(image, alt);
    if (!descriptor) continue;
    try {
      const result = await window.OT.connectivity.store(`${productPath}/images`, { method: "POST", body: { image: descriptor } });
      if (result?.image?.id || result?.image?.src) outcome.uploaded.push(result.image);
      else outcome.failed.push({ action: "upload", error: "the website did not return the uploaded image" });
    } catch (error) {
      outcome.failed.push({ action: "upload", error: error?.message || "the website could not add the image" });
    }
  }

  try {
    outcome.images = await readImages();
    outcome.read = true;
  } catch (error) {
    outcome.failed.push({ action: "read", error: error?.message || "the website images could not be re-read" });
  }
  return outcome;
}

/**
 * Removes a linked product from the website. Call it *before* the local document
 * is deleted, so a hard failure can stop the delete and let the operator retry.
 * Returns { status: "deleted" | "skipped" | "failed", name?, reason?, error? }.
 */
export async function deleteWebsiteProduct(product) {
  if (!syncAvailable() || !product?.websiteProductId) return { status: "skipped" };
  if (typeof window.OT.connectivity.store !== "function") return { status: "skipped" };
  const id = String(product.websiteProductId);
  try {
    await window.OT.connectivity.store(`products/${encodeURIComponent(id)}`, { method: "DELETE" });
    return { status: "deleted", name: product.name || id };
  } catch (error) {
    const message = String(error?.message || "");
    // A product that is already gone is the outcome we wanted.
    if (error?.status === 404 || /not found|does not exist|already deleted/i.test(message)) {
      return { status: "deleted", name: product.name || id, note: "already removed" };
    }
    if (isSkippable(error)) {
      return { status: "skipped", reason: "the website did not allow this role to delete products (ask the owner in Roles & Capabilities)" };
    }
    return { status: "failed", error: message || "the website could not remove the product" };
  }
}

function websiteBase() {
  if (typeof window === "undefined") return "";
  return window.OT_BINDING?.url
    || window.OT?.url
    || (window.OT?.site ? `https://${window.OT.site}` : "");
}

/** Sentence appended to the "product added" dialog. */
export function createNote(result) {
  if (!result) return "";
  if (result.linked) {
    return result.note
      ? ` It was created on the website, but ${result.note}.`
      : " It was also created on the website with its current stock.";
  }
  return ` It was saved in OTACCOUNT but not created on the website (${result.reason}).`;
}

/** Sentence appended to the "product deleted" dialog. */
export function deleteNote(result) {
  if (!result) return "";
  if (result.status === "deleted") {
    return result.note ? ` Website: ${result.note}.` : " It was also removed from the website.";
  }
  if (result.status === "skipped") {
    return result.reason ? ` Website unchanged: ${result.reason}.` : "";
  }
  return "";
}

/** Short sentence appended to the modal's success message. */
export function syncNote(results) {
  if (!results) return "";
  const bits = [];
  if (results.updated.length) bits.push(`${results.updated.length} updated on website`);
  if (results.failed.length) bits.push(`${results.failed.length} failed (${results.failed[0].error})`);
  if (results.updated.length && results.skipped.length) bits.push(`${results.skipped.length} not linked`);
  return bits.length ? ` Website: ${bits.join(" · ")}.` : "";
}

/**
 * What a push would actually do, so the operator sees the numbers *before* any
 * write: how many products have a website link and how many units they carry.
 * Kept in this module so every caller counts the same way.
 */
export function summarisePush(products = []) {
  let linked = 0;
  let unlinked = 0;
  let linkedStock = 0;
  let unlinkedStock = 0;
  for (const product of products) {
    const stock = Number(product?.stock) || 0;
    if (product?.websiteProductId) {
      linked += 1;
      linkedStock += stock;
    } else {
      unlinked += 1;
      unlinkedStock += stock;
    }
  }
  return { total: products.length, linked, unlinked, linkedStock, unlinkedStock };
}

/** One-sentence version of summarisePush() for dialogs. */
export function describePushSummary(summary = {}) {
  const total = Number(summary.total) || 0;
  const linked = Number(summary.linked) || 0;
  if (!total) return "There are no products to send.";
  if (!linked) {
    return `None of the ${total} product(s) has a website link, so ${Number(summary.unlinkedStock) || 0} unit(s) cannot be sent yet.`;
  }
  const head = `${linked} of ${total} product(s) are linked to the website and will receive ${Number(summary.linkedStock) || 0} unit(s) in total`;
  const tail = Number(summary.unlinked)
    ? ` ${summary.unlinked} item(s) carrying ${Number(summary.unlinkedStock) || 0} unit(s) have no website link and will be skipped.`
    : "";
  return head + "." + tail;
}

/**
 * Matches local products that have no website link against the live catalogue:
 * SKU first, then the exact cleaned name. This is what turns a restored backup
 * (which carries no Shopify ids) into products that can actually be synced.
 */
export function matchLocalToWebsite(localProducts = [], websiteProducts = [], siteBase = "") {
  const bySku = new Map();
  const byName = new Map();
  for (const web of websiteProducts || []) {
    const sku = cleanSku(web?.sku);
    if (sku) bySku.set(sku, web);
    const name = cleanName(web?.title || web?.name);
    if (name) byName.set(name, web);
  }

  const links = [];
  const unmatched = [];
  for (const product of localProducts || []) {
    if (!product || product.websiteProductId) continue;
    const match = (product.sku && bySku.get(cleanSku(product.sku))) || byName.get(cleanName(product.name)) || null;
    if (!match) { unmatched.push(product); continue; }
    const variantId = match.variantId || match.variants?.[0]?.id || "";
    const url = websiteUrlFor(siteBase, { handle: match.handle || match.websiteHandle });
    links.push({
      id: product.id,
      name: product.name,
      patch: {
        websiteProductId: String(match.id),
        ...(variantId ? { websiteVariantId: String(variantId) } : {}),
        ...(match.handle ? { websiteHandle: match.handle } : {}),
        ...(url ? { websiteUrl: url } : {}),
        ...(match.image ? { image: match.image } : {}),
        websiteSyncedAt: new Date().toISOString(),
      },
    });
  }
  return { links, unmatched };
}

/** Writes the matches found by matchLocalToWebsite() to the local products. */
export async function linkLocalProducts({ appId, scope, localProducts = [], websiteProducts = [], siteBase = "", deps = {} }) {
  const { links, unmatched } = matchLocalToWebsite(localProducts, websiteProducts, siteBase);
  if (!links.length) return { linked: [], failed: [], unmatched: unmatched.map((p) => p.name || p.id) };

  const write = deps.writeProduct || (async (id, patch) => {
    const { doc, updateDoc, db } = await firestoreApi();
    await updateDoc(doc(db, productPath(appId, scope), id), patch);
  });

  const linked = [];
  const failed = [];
  for (const link of links) {
    try {
      await write(link.id, link.patch);
      linked.push(link.name || link.id);
    } catch (error) {
      failed.push({ id: link.id, error: error.message });
    }
  }
  return { linked, failed, unmatched: unmatched.map((p) => p.name || p.id) };
}

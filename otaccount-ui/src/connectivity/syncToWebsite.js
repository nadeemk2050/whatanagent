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
  if (changes.price !== undefined && changes.price !== null && changes.price !== "") body.price = Number(changes.price).toFixed(2);
  if (changes.stock !== undefined && changes.stock !== null) body.quantity = Number(changes.stock);
  if (Object.keys(body).length <= 2) return { status: "skipped" };

  await window.OT.connectivity.updateProduct(body);
  return { status: "updated", name: changes.name || product.name || product.id };
}

/**
 * Reads each local product after the write and pushes it to the website.
 * `fields` chooses what to send: stock, name, price.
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

/** Short sentence appended to the modal's success message. */
export function syncNote(results) {
  if (!results) return "";
  const bits = [];
  if (results.updated.length) bits.push(`${results.updated.length} updated on website`);
  if (results.failed.length) bits.push(`${results.failed.length} failed (${results.failed[0].error})`);
  if (results.updated.length && results.skipped.length) bits.push(`${results.skipped.length} not linked`);
  return bits.length ? ` Website: ${bits.join(" · ")}.` : "";
}

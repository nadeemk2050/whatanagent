// ============================================================================
// 🛒 STORE API CATALOGUE — every website operation OTACCOUNT is allowed to use
// ============================================================================
// One list, three consumers:
//   * brandspoint-agent/storeApi.mjs   serves these routes against Shopify
//   * otaccount.mjs                    proxies only these routes to the browser
//   * the OTACCOUNT UI                 shows what is available
//
// Keeping the allow-list here (not in the proxy) means a request for a path that
// is not on this list is rejected before it can reach a store's Admin API.
//
// Adding a platform (WooCommerce, Salla, Zid, ...) means adding an implementation
// behind the same routes, then flipping its entry in STORE_PROVIDERS. The
// catalogue does not change shape, so OTACCOUNT needs no new UI for it.
// ============================================================================

export const STORE_API_VERSION = process.env.SHOPIFY_API_VERSION || '2024-04';

export const STORE_PROVIDERS = [
  { id: 'shopify', label: 'Shopify', implemented: true },
  { id: 'woocommerce', label: 'WooCommerce', implemented: false },
  { id: 'salla', label: 'Salla', implemented: false },
  { id: 'zid', label: 'Zid', implemented: false },
];

// category groups the list for the UI; write=true needs an OTACCOUNT owner.
export const STORE_API_CATALOG = [
  // ---- discovery ---------------------------------------------------------
  { category: 'Discovery', method: 'GET', path: 'apis', write: false, description: 'This catalogue: every store operation available to OTACCOUNT.' },
  { category: 'Discovery', method: 'GET', path: 'capabilities', write: false, description: 'Provider, API version, granted scopes and locations.' },
  { category: 'Discovery', method: 'GET', path: 'shop', write: false, description: 'Store name, domain, currency and timezone.' },
  { category: 'Discovery', method: 'GET', path: 'locations', write: false, description: 'Fulfilment locations - required for stock writes.' },

  // ---- products ----------------------------------------------------------
  { category: 'Products', method: 'GET', path: 'products', write: false, description: 'List products (limit, status, title, ids, since_id, page_info).' },
  { category: 'Products', method: 'GET', path: 'products/:id', write: false, description: 'One product with its variants and images.' },
  { category: 'Products', method: 'POST', path: 'products', write: true, description: 'Create a product.' },
  { category: 'Products', method: 'PUT', path: 'products/:id', write: true, description: 'Update title, description, tags, vendor, type, status, handle.' },
  { category: 'Products', method: 'DELETE', path: 'products/:id', write: true, description: 'Delete a product and its variants.' },
  { category: 'Products', method: 'GET', path: 'products/:id/images', write: false, description: 'List product images.' },
  { category: 'Products', method: 'POST', path: 'products/:id/images', write: true, description: 'Add an image (src URL or base64 attachment).' },
  { category: 'Products', method: 'PUT', path: 'products/:id/images/:imageId', write: true, description: 'Update an image alt text or position.' },
  { category: 'Products', method: 'DELETE', path: 'products/:id/images/:imageId', write: true, description: 'Delete an image.' },
  { category: 'Products', method: 'GET', path: 'products/:id/metafields', write: false, description: 'List product metafields.' },
  { category: 'Products', method: 'POST', path: 'products/:id/metafields', write: true, description: 'Create a product metafield.' },

  // ---- variants (price lives here) --------------------------------------
  { category: 'Variants', method: 'GET', path: 'products/:id/variants', write: false, description: 'List a product\'s variants.' },
  { category: 'Variants', method: 'POST', path: 'products/:id/variants', write: true, description: 'Create a variant.' },
  { category: 'Variants', method: 'PUT', path: 'variants/:id', write: true, description: 'Update price, compare-at price, SKU, barcode, weight and options.' },
  { category: 'Variants', method: 'DELETE', path: 'variants/:id', write: true, description: 'Delete a variant.' },
  { category: 'Variants', method: 'GET', path: 'variants/:id/metafields', write: false, description: 'List variant metafields.' },
  { category: 'Variants', method: 'POST', path: 'variants/:id/metafields', write: true, description: 'Create a variant metafield.' },
  { category: 'Variants', method: 'PUT', path: 'metafields/:id', write: true, description: 'Update any metafield by id.' },
  { category: 'Variants', method: 'DELETE', path: 'metafields/:id', write: true, description: 'Delete a metafield by id.' },

  // ---- inventory ---------------------------------------------------------
  { category: 'Inventory', method: 'GET', path: 'inventory', write: false, description: 'Inventory levels by inventory item and location.' },
  { category: 'Inventory', method: 'GET', path: 'inventory/items', write: false, description: 'Inventory items (tracking, cost, country of origin).' },
  { category: 'Inventory', method: 'GET', path: 'inventory/:inventoryItemId', write: false, description: 'Every location level for one inventory item.' },
  { category: 'Inventory', method: 'POST', path: 'inventory/set', write: true, description: 'Set an absolute available quantity (variantId is accepted).' },
  { category: 'Inventory', method: 'POST', path: 'inventory/adjust', write: true, description: 'Add or remove stock by a relative delta.' },
  { category: 'Inventory', method: 'POST', path: 'inventory/bulk-set', write: true, description: 'Set quantities for many items in one call.' },
  { category: 'Inventory', method: 'POST', path: 'stock-policy/no-order-deductions', write: true, description: 'Keep Shopify quantity tracking on so the storefront shows OTACCOUNT stock; order deductions are reversed by the orders/create webhook.' },

  // ---- orders (read-only: reconciliation, never a silent write) ---------
  { category: 'Orders', method: 'GET', path: 'orders', write: false, description: 'List orders (status, dates, financial and fulfilment status).' },
  { category: 'Orders', method: 'GET', path: 'orders/:id', write: false, description: 'One order with line items.' },

  // ---- customers (read-only) --------------------------------------------
  { category: 'Customers', method: 'GET', path: 'customers', write: false, description: 'List customers (limit, query, since_id).' },
  { category: 'Customers', method: 'GET', path: 'customers/:id', write: false, description: 'One customer.' },

  // ---- collections (read-only) ------------------------------------------
  { category: 'Collections', method: 'GET', path: 'collections', write: false, description: 'List custom and smart collections.' },
  { category: 'Collections', method: 'GET', path: 'collections/:id/products', write: false, description: 'Products in a collection.' },
];

const readPatterns = STORE_API_CATALOG
  .filter((entry) => !entry.write)
  .map((entry) => new RegExp('^' + entry.path.replace(/:([A-Za-z][A-Za-z0-9_]*)/g, '\\d{1,20}') + '$'));
const writePatterns = STORE_API_CATALOG
  .filter((entry) => entry.write)
  .map((entry) => new RegExp('^' + entry.path.replace(/:([A-Za-z][A-Za-z0-9_]*)/g, '\\d{1,20}') + '$'));

/**
 * Is this method + path pair one of the declared operations?
 * The proxy calls this before forwarding, so an unknown path never reaches a store.
 */
export function storeApiPathAllowed(method, pathName) {
  const verb = String(method || 'GET').toUpperCase();
  const clean = String(pathName || '').replace(/^\/+|\/+$/g, '');
  if (!clean) return false;
  const list = verb === 'GET' ? readPatterns : (verb === 'POST' || verb === 'PUT' || verb === 'PATCH' || verb === 'DELETE' ? writePatterns : []);
  return list.some((pattern) => pattern.test(clean));
}

export function storeApiCatalogFor(providerId = 'shopify') {
  const provider = STORE_PROVIDERS.find((p) => p.id === providerId) || null;
  return {
    provider,
    apiVersion: STORE_API_VERSION,
    apis: STORE_API_CATALOG,
    counts: {
      total: STORE_API_CATALOG.length,
      read: STORE_API_CATALOG.filter((a) => !a.write).length,
      write: STORE_API_CATALOG.filter((a) => a.write).length,
      categories: [...new Set(STORE_API_CATALOG.map((a) => a.category))],
    },
  };
}

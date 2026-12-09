// ============================================================================
// 🩺 SHOPIFY SEO DOCTOR — audit, plan and apply store fixes safely
// ============================================================================
// Purpose: turn the Brand Lovers audit into repeatable repairs, not advice.
//
//   * product SEO title + description metafields (missing / too long / wrong product)
//   * image alt text (empty or generic)
//   * collection descriptions + SEO fields (thin or missing)
//   * optional theme patches: Organization/WebSite/Product/Breadcrumb JSON-LD,
//     search noindex, lang="en-PK" — written with a backup of the old asset
//
// Every mutation is planned first (pure functions), so the same module is used by
// the CLI (`scripts/shopify-seo-doctor.mjs`), by tests, and later by the Workshop.
// Dry-run is the default; `--apply` is explicit and always writes a backup file.
//
// Credentials: reads the same `SHOPIFY_STORES` registry the agent uses, so nothing
// new has to be copied anywhere. A store with client credentials exchanges them for
// a 24h token exactly like the server does.
// ============================================================================

import fs from "node:fs";

export const DOCTOR_VERSION = "1.0.0";
export const DEFAULT_BRAND = "Brand Lovers PK";
export const API_VERSION = "2024-04";

const GENERIC_ALT = new Set(["", "image", "img", "product", "product image", "photo", "_img", "_img_slide_", "_img_slider_"]);

const nameKey = (value) => String(value || "")
  .toLowerCase()
  .replace(/&amp;/g, "and")
  .replace(/[^a-z0-9]+/g, " ")
  .trim();

export const cleanDomain = (value) => String(value || "")
  .trim()
  .toLowerCase()
  .replace(/^https?:\/\//, "")
  .replace(/\/+$/, "")
  .replace(/^www\./, "");

export function stripHtml(html) {
  return String(html || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'")
    .replace(/&[a-z]+;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const cutWords = (text, max) => {
  const value = String(text || "").trim();
  if (value.length <= max) return value;
  const slice = value.slice(0, max - 1);
  const space = slice.lastIndexOf(" ");
  return (space > max * 0.6 ? slice.slice(0, space) : slice).trimEnd() + "…";
};

/**
 * SEO title: the product name carries the buying intent, so it wins over the brand.
 * The brand suffix is added only when it still fits inside 60 characters.
 */
export function buildSeoTitle(title, brand = DEFAULT_BRAND) {
  const name = String(title || "").trim();
  if (!name) return brand || "";
  const withBrand = `${name} | ${brand}`;
  if (!brand) return cutWords(name, 60);
  if (withBrand.length <= 60) return withBrand;
  return cutWords(name, 60);
}

/** SEO description: the first useful sentence of the real description, else a safe template. */
export function buildSeoDescription(product, brand = DEFAULT_BRAND) {
  const name = String(product?.title || "").trim();
  const type = String(product?.product_type || "").trim().toLowerCase();
  const vendor = String(product?.vendor || "").trim();
  const plain = stripHtml(product?.body_html || "");
  if (plain.length >= 90) return cutWords(plain, 155);
  const kind = type || "beauty";
  const from = vendor ? ` from ${vendor}` : "";
  const template = `${name} — original ${kind}${from}, available online in Pakistan at ${brand}. Cash on delivery and nationwide shipping.`;
  return cutWords(template, 155);
}

/** The CeraVe case: a description that talks about a different product. */
export function findDescriptionConflicts(products = []) {
  const titles = (products || [])
    .map((p) => ({ id: String(p.id), title: String(p.title || "").trim() }))
    .filter((p) => p.title.length >= 14);
  const conflicts = new Map();
  for (const product of products || []) {
    const plain = stripHtml(product.body_html || "").toLowerCase();
    if (!plain) continue;
    for (const other of titles) {
      if (other.id === String(product.id)) continue;
      const key = other.title.toLowerCase().slice(0, 40);
      // Compare real words only; a short common prefix would create false positives.
      if (key.length >= 14 && plain.includes(key)) {
        conflicts.set(String(product.id), other.title);
        break;
      }
    }
  }
  return conflicts;
}

const isWeakSeoTitle = (value) => {
  const text = String(value || "").trim();
  return !text || text.length > 60 || /brand lovers official$/i.test(text);
};

const isWeakSeoDescription = (value, conflict) => {
  const text = String(value || "").trim();
  return !text || text.length < 90 || text.length > 165 || Boolean(conflict);
};

export function buildProductFix(product, { brand = DEFAULT_BRAND, conflict = "", catalogueProduct = null } = {}) {
  const storeTitle = String(product.title || "").trim();
  // The cosmetics database is the master record when a match exists; use its title
  // when the store title is missing, very short, or still carries Arabic text.
  const catalogueTitle = String(catalogueProduct?.title || "").trim();
  const useCatalogue = Boolean(catalogueTitle) && (!storeTitle || storeTitle.length < 18 || /[\u0600-\u06FF]/.test(storeTitle));
  const title = useCatalogue ? catalogueTitle : storeTitle;
  const update = { id: String(product.id), title, changes: {} };
  const currentTitle = product.metafields_global_title_tag || "";
  const currentDescription = product.metafields_global_description_tag || "";
  if (isWeakSeoTitle(currentTitle)) update.changes.title_tag = buildSeoTitle(title, brand);
  // Only regenerate when the SEO description itself is weak or repeats the wrong
  // product's name; a clean template must survive a second run untouched.
  const conflictInSeo = Boolean(conflict) && currentDescription
    && currentDescription.toLowerCase().includes(String(conflict).toLowerCase().slice(0, 40));
  if (isWeakSeoDescription(currentDescription, conflictInSeo)) {
    // Never reuse body copy that talks about a different product.
    const source = catalogueProduct?.descriptionHtml || (conflict ? "" : product.body_html);
    update.changes.description_tag = buildSeoDescription({ ...product, title, body_html: source }, brand);
  }

  const images = [];
  for (const [index, image] of (product.images || []).entries()) {
    const alt = String(image.alt || "").trim();
    if (GENERIC_ALT.has(alt.toLowerCase())) {
      const vendor = String(catalogueProduct?.vendor || product.vendor || "").trim();
      images.push({ id: String(image.id), alt: `${title}${vendor ? ` by ${vendor}` : ""} — image ${index + 1}` });
    }
  }
  if (images.length) update.images = images;

  // A product with no imagery can borrow the cosmetics database's first photo.
  const catalogueImage = (catalogueProduct?.images || [])[0]?.src || "";
  if (!(product.images || []).length && catalogueImage) {
    update.imageAdd = { src: catalogueImage, alt: `${title}${catalogueProduct?.vendor ? ` by ${catalogueProduct.vendor}` : ""}` };
  }

  const hasWork = Object.keys(update.changes).length > 0 || images.length > 0 || update.imageAdd;
  return hasWork ? update : null;
}

const isWeakCollectionDescription = (collection) => stripHtml(collection.body_html || "").length < 120;

export function buildCollectionFix(collection, { brand = DEFAULT_BRAND } = {}) {
  const name = String(collection.title || "").trim();
  const count = Number(collection.products_count) || 0;
  const range = count ? `Explore ${count} products` : "Explore the range";
  const body = `<p>${range} in ${name} at ${brand} — 100% original products with cash on delivery and nationwide shipping across Pakistan. Every order is checked before dispatch, and our team is on WhatsApp if you need help choosing.</p>`;
  const update = { id: String(collection.id), title: name, changes: {} };
  if (isWeakCollectionDescription(collection)) update.changes.body_html = body;
  if (isWeakSeoTitle(collection.metafields_global_title_tag || "")) {
    update.changes.title_tag = cutWords(`${name} in Pakistan — Original Products | ${brand}`, 60);
  }
  if (isWeakSeoDescription(collection.metafields_global_description_tag || "")) {
    update.changes.description_tag = cutWords(
      `Shop original ${name.toLowerCase()} online in Pakistan at ${brand}. Cash on delivery, nationwide shipping and easy returns.`,
      155,
    );
  }
  return Object.keys(update.changes).length ? update : null;
}

export function planStoreFixes(products = [], collections = [], options = {}) {
  const brand = options.brand || DEFAULT_BRAND;
  const catalogue = options.catalogue || null;
  const conflicts = findDescriptionConflicts(products);
  const productUpdates = [];
  for (const product of products) {
    const conflict = conflicts.get(String(product.id)) || "";
    const catalogueProduct = findCatalogueMatch(product, catalogue);
    const fix = buildProductFix(product, { brand, conflict, catalogueProduct });
    if (fix) productUpdates.push(fix);
  }
  const collectionUpdates = [];
  for (const collection of collections) {
    const fix = buildCollectionFix(collection, { brand });
    if (fix) collectionUpdates.push(fix);
  }
  const altCount = productUpdates.reduce((sum, p) => sum + (p.images?.length || 0), 0);
  const imageAdds = productUpdates.filter((p) => p.imageAdd).length;
  return {
    store: options.store || "",
    generatedAt: new Date().toISOString(),
    brand,
    catalogue: catalogue ? { count: catalogue.count, source: catalogue.source } : null,
    summary: {
      productsScanned: products.length,
      collectionsScanned: collections.length,
      catalogueMatches: products.filter((p) => findCatalogueMatch(p, catalogue)).length,
      productsToFix: productUpdates.length,
      collectionFixes: collectionUpdates.length,
      imageAltsToFix: altCount,
      imagesToAdd: imageAdds,
      descriptionConflicts: conflicts.size,
    },
    productUpdates,
    collectionUpdates,
  };
}

// ---------------------------------------------------------------- cosmetics database
export function loadCatalogue(filePath) {
  if (!filePath) return null;
  const raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
  const products = Array.isArray(raw) ? raw : raw.products || [];
  const bySku = new Map();
  const byHandle = new Map();
  const byTitle = new Map();
  for (const product of products) {
    const handle = String(product.handle || "").trim();
    if (handle && !byHandle.has(handle)) byHandle.set(handle, product);
    const title = nameKey(product.title);
    if (title && !byTitle.has(title)) byTitle.set(title, product);
    for (const variant of product.variants || []) {
      const sku = String(variant.sku || "").trim().toUpperCase();
      if (sku && !bySku.has(sku)) bySku.set(sku, product);
    }
  }
  return {
    products,
    bySku,
    byHandle,
    byTitle,
    count: products.length,
    source: raw.meta?.source || raw.source || "cosmetics database",
  };
}

/** SKU first, then handle, then the exact normalised title. */
export function findCatalogueMatch(product, catalogue) {
  if (!catalogue || !product) return null;
  for (const variant of product.variants || []) {
    const sku = String(variant.sku || "").trim().toUpperCase();
    if (sku && catalogue.bySku.has(sku)) return catalogue.bySku.get(sku);
  }
  const handle = String(product.handle || "").trim();
  if (handle && catalogue.byHandle.has(handle)) return catalogue.byHandle.get(handle);
  const title = nameKey(product.title);
  return (title && catalogue.byTitle.get(title)) || null;
}

// ---------------------------------------------------------------- theme
const JSONLD_SNIPPET = `{%- comment -%} Structured data for search engines — generated by shopify-seo-doctor {%- endcomment -%}
{%- assign store_name = shop.name -%}
<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": {{ shop.url | append: '/#organization' | json }},
      "name": {{ store_name | json }},
      "url": {{ shop.url | json }},
      "logo": {% if settings.logo %}{{ settings.logo | image_url: width: 512 | prepend: 'https:' | json }}{% else %}{{ shop.url | append: '/favicon.ico' | json }}{% endif %},
      "areaServed": "PK",
      "sameAs": []
    },
    {
      "@type": "WebSite",
      "@id": {{ shop.url | append: '/#website' | json }},
      "url": {{ shop.url | json }},
      "name": {{ store_name | json }},
      "publisher": { "@id": {{ shop.url | append: '/#organization' | json }} },
      "potentialAction": {
        "@type": "SearchAction",
        "target": {{ shop.url | append: '/search?q={search_term_string}' | json }},
        "query-input": "required name=search_term_string"
      }
    }{% if product %},
    {
      "@type": "Product",
      "name": {{ product.title | json }},
      "url": {{ shop.url | append: product.url | json }},
      "image": [{% for image in product.images limit: 4 %}{{ image | image_url: width: 1200 | prepend: 'https:' | json }}{% unless forloop.last %},{% endunless %}{% endfor %}],
      "description": {{ product.description | strip_html | truncate: 300 | json }},
      "sku": {{ product.selected_or_first_available_variant.sku | json }},
      "brand": { "@type": "Brand", "name": {{ product.vendor | default: store_name | json }} },
      "offers": {
        "@type": "Offer",
        "url": {{ shop.url | append: product.url | json }},
        "priceCurrency": {{ cart.currency.iso_code | json }},
        "price": {{ product.selected_or_first_available_variant.price | divided_by: 100.0 | json }},
        "availability": {% if product.available %}"https://schema.org/InStock"{% else %}"https://schema.org/OutOfStock"{% endif %}
      }
    }{% endif %}{% if product %},
    {
      "@type": "BreadcrumbList",
      "itemListElement": [
        { "@type": "ListItem", "position": 1, "name": "Home", "item": {{ shop.url | json }} }{% if product.collections.first %},
        { "@type": "ListItem", "position": 2, "name": {{ product.collections.first.title | json }}, "item": {{ shop.url | append: product.collections.first.url | json }} }{% endif %},
        { "@type": "ListItem", "position": {% if product.collections.first %}3{% else %}2{% endif %}, "name": {{ product.title | json }}, "item": {{ shop.url | append: product.url | json }} }
      ]
    }{% endif %}{% if collection %},
    {
      "@type": "BreadcrumbList",
      "itemListElement": [
        { "@type": "ListItem", "position": 1, "name": "Home", "item": {{ shop.url | json }} },
        { "@type": "ListItem", "position": 2, "name": {{ collection.title | json }}, "item": {{ shop.url | append: collection.url | json }} }
      ]
    }{% endif %}
  ]
}
</script>
`;

export function planThemePatches({ themeLiquid = "", snippet = "", storeName = DEFAULT_BRAND } = {}) {
  const patches = [];
  const original = String(themeLiquid || "");
  let next = original;

  if (!next.includes("render 'seo-jsonld'") && !next.includes('render "seo-jsonld"')) {
    next = next.replace(/<\/head>/i, "  {% render 'seo-jsonld' %}\n</head>");
    if (next !== original) patches.push("layout/theme.liquid: include the structured-data snippet");
  }
  if (!/name=["']robots["'][^>]*noindex/i.test(next)) {
    const before = next;
    next = next.replace(
      /<\/head>/i,
      "  {% if request.page_type == 'search' %}<meta name=\"robots\" content=\"noindex,follow\">{% endif %}\n</head>",
    );
    if (next !== before) patches.push("layout/theme.liquid: noindex the internal search page");
  }
  if (/<html[^>]*\blang=["']en["']/i.test(next)) {
    next = next.replace(/lang=["']en["']/i, 'lang="en-PK"');
    patches.push('layout/theme.liquid: lang="en-PK"');
  }

  return {
    themeLiquid: next,
    snippet: snippet || JSONLD_SNIPPET,
    snippetChanged: (snippet || "") !== JSONLD_SNIPPET,
    patches,
    comment: `Structured data + crawl hygiene (${storeName}) — generated ${new Date().toISOString().slice(0, 10)}`,
  };
}

export { JSONLD_SNIPPET };

// ---------------------------------------------------------------- credentials + client
export function resolveStoreCredentials(env = process.env, storeKey = "") {
  const key = cleanDomain(storeKey);
  let registry = {};
  try { registry = JSON.parse(env.SHOPIFY_STORES || "{}"); } catch { registry = {}; }
  const entry = registry[key] || registry[key.replace(/^www\./, "")] || null;
  if (entry && entry.domain) {
    return {
      key,
      domain: cleanDomain(entry.domain),
      token: String(entry.token || "").trim(),
      clientId: String(entry.clientId || "").trim(),
      clientSecret: String(entry.clientSecret || "").trim(),
    };
  }
  const legacyDomain = cleanDomain(env.SHOPIFY_STORE_URL);
  const legacyToken = String(env.SHOPIFY_ACCESS_TOKEN || "").trim();
  if (legacyDomain && legacyToken) return { key: legacyDomain, domain: legacyDomain, token: legacyToken };
  return null;
}

export async function ensureAdminToken(store, { fetchImpl = fetch } = {}) {
  if (!store) throw new Error("No store credentials.");
  if (store.token) return store.token;
  if (!store.clientId || !store.clientSecret) {
    throw new Error(`"${store.key}" has no static token and no client credentials.`);
  }
  const res = await fetchImpl(`https://${store.domain}/admin/oauth/access_token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: store.clientId,
      client_secret: store.clientSecret,
    }).toString(),
  });
  const raw = await res.text();
  if (!res.ok) throw new Error(`Token request failed (${res.status}): ${raw.slice(0, 120)}`);
  const json = JSON.parse(raw);
  if (!json.access_token) throw new Error("Token response had no access_token.");
  return String(json.access_token);
}

export function createAdminClient({ domain, token, fetchImpl = fetch, apiVersion = API_VERSION, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const base = `https://${domain}/admin/api/${apiVersion}`;
  async function request(path, { method = "GET", body } = {}) {
    let attempt = 0;
    while (true) {
      const res = await fetchImpl(base + path, {
        method,
        headers: {
          "X-Shopify-Access-Token": token,
          "content-type": "application/json",
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (res.status === 429 || res.status >= 500) {
        attempt += 1;
        if (attempt > 4) throw new Error(`Shopify ${res.status} on ${path}`);
        const wait = Number(res.headers.get("retry-after") || 0) * 1000 || attempt * 700;
        await sleep(wait);
        continue;
      }
      const text = await res.text();
      const json = text ? JSON.parse(text) : {};
      if (!res.ok) throw new Error(`Shopify ${res.status} on ${path}: ${json.errors || text.slice(0, 120)}`);
      return { json, headers: res.headers };
    }
  }

  async function paginate(path) {
    const out = [];
    let next = path;
    while (next) {
      const { json, headers } = await request(next);
      for (const key of Object.keys(json)) {
        if (Array.isArray(json[key])) out.push(...json[key]);
      }
      const link = headers.get("link") || "";
      const match = link.split(",").map((s) => s.trim()).find((s) => /rel="next"/.test(s));
      next = match ? match.match(/<([^>]+)>/)[1].replace(base, "") : "";
    }
    return out;
  }

  return { request, paginate, base };
}

// ---------------------------------------------------------------- apply
export async function applyPlan(plan, client, { dryRun = true, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const log = { products: 0, collections: 0, images: 0, errors: [], dryRun };
  for (const update of plan.productUpdates || []) {
    if (dryRun) { log.products += 1; log.images += update.images?.length || 0; continue; }
    try {
      if (Object.keys(update.changes || {}).length) {
        await client.request(`/products/${update.id}.json`, {
          method: "PUT",
          body: {
            product: {
              id: update.id,
              metafields_global_title_tag: update.changes.title_tag,
              metafields_global_description_tag: update.changes.description_tag,
            },
          },
        });
        log.products += 1;
        await sleep(550);
      }
      for (const image of update.images || []) {
        await client.request(`/products/${update.id}/images/${image.id}.json`, {
          method: "PUT",
          body: { image: { id: image.id, alt: image.alt } },
        });
        log.images += 1;
        await sleep(550);
      }
      if (update.imageAdd?.src) {
        await client.request(`/products/${update.id}/images.json`, {
          method: "POST",
          body: { image: { src: update.imageAdd.src, alt: update.imageAdd.alt } },
        });
        log.images += 1;
        await sleep(550);
      }
    } catch (error) {
      log.errors.push({ type: "product", id: update.id, error: error.message });
    }
  }

  for (const update of plan.collectionUpdates || []) {
    if (dryRun) { log.collections += 1; continue; }
    try {
      const collection = { id: update.id };
      if (update.changes.title_tag) collection.metafields_global_title_tag = update.changes.title_tag;
      if (update.changes.description_tag) collection.metafields_global_description_tag = update.changes.description_tag;
      if (update.changes.body_html) collection.body_html = update.changes.body_html;
      await client.request(`/collections/${update.id}.json`, { method: "PUT", body: { collection } });
      log.collections += 1;
      await sleep(550);
    } catch (error) {
      log.errors.push({ type: "collection", id: update.id, error: error.message });
    }
  }
  return log;
}

export async function applyThemePatches(client, patches, { dryRun = true, themeId, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  if (!patches || String(patches.themeLiquid || "").length < 60 || !String(patches.themeLiquid).includes("</head>")) {
    throw new Error("Refusing to write theme.liquid: the patched content looks empty or incomplete.");
  }
  const out = { written: [], dryRun };
  let targetTheme = themeId;
  if (!targetTheme) {
    const { json } = await client.request("/themes.json");
    const main = (json.themes || []).find((t) => t.role === "main") || json.themes?.[0];
    if (!main) throw new Error("No theme found.");
    targetTheme = main.id;
  }
  const writes = [
    { key: "layout/theme.liquid", value: patches.themeLiquid },
    { key: "snippets/seo-jsonld.liquid", value: patches.snippet },
  ];
  for (const asset of writes) {
    if (dryRun) { out.written.push(asset.key); continue; }
    await client.request(`/themes/${targetTheme}/assets.json`, {
      method: "PUT",
      body: { asset: { key: asset.key, value: asset.value } },
    });
    out.written.push(asset.key);
    await sleep(550);
  }
  return { ...out, themeId: targetTheme };
}

export async function loadThemeAssets(client, { themeId } = {}) {
  let targetTheme = themeId;
  if (!targetTheme) {
    const { json } = await client.request("/themes.json");
    const main = (json.themes || []).find((t) => t.role === "main") || json.themes?.[0];
    if (!main) throw new Error("No theme found.");
    targetTheme = main.id;
  }
  async function asset(key) {
    try {
      const { json } = await client.request(`/themes/${targetTheme}/assets.json?asset[key]=${encodeURIComponent(key)}`);
      return json?.asset?.value || "";
    } catch {
      return "";
    }
  }
  return {
    themeId: targetTheme,
    themeLiquid: await asset("layout/theme.liquid"),
    snippet: await asset("snippets/seo-jsonld.liquid"),
  };
}

export async function loadStoreData(client, { limit = 0 } = {}) {
  const products = await client.paginate("/products.json?limit=250&fields=id,title,handle,vendor,product_type,tags,body_html,images,variants,metafields_global_title_tag,metafields_global_description_tag");
  const collections = await client.paginate("/collections.json?limit=250");
  const slicedProducts = limit > 0 ? products.slice(0, limit) : products;
  return { products: slicedProducts, collections };
}

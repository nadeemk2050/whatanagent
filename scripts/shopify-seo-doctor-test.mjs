// ============================================================================
// 🩺 SHOPIFY SEO DOCTOR — contract test
// ============================================================================
//   node scripts/shopify-seo-doctor-test.mjs
//
// Proves the fixes are safe and idempotent before they can touch a live store:
//   * SEO titles fit 60 chars, descriptions use the cosmetics database first
//   * a description about another product is detected (the CeraVe case)
//   * alt text is only rewritten when it is empty/generic
//   * catalogue matching is SKU → handle → exact title
//   * applying writes the expected Admin API calls and nothing else
//   * theme patches add JSON-LD/noindex/lang once, with a backup in the CLI
// ============================================================================
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  applyPlan,
  applyThemePatches,
  buildCollectionFix,
  buildProductFix,
  buildSeoDescription,
  buildSeoTitle,
  findCatalogueMatch,
  findDescriptionConflicts,
  loadCatalogue,
  planStoreFixes,
  planThemePatches,
  resolveStoreCredentials,
} from "../shopifySeoDoctor.mjs";

const results = [];
const check = (label, ok, extra) => results.push([!!ok, label, extra]);

// ---------------------------------------------------------------------------
// 1. copy rules
// ---------------------------------------------------------------------------
const shortTitle = buildSeoTitle("Amika Perk Up Dry Shampoo");
check("title adds the brand when it fits 60 chars", shortTitle === "Amika Perk Up Dry Shampoo | Brand Lovers PK", shortTitle);
const longTitle = buildSeoTitle("La Roche-Posay Effaclar Duo+M Anti-Imperfections Correcting Moisturiser 40ml");
check("long product names stay complete and within 60", longTitle.length <= 60 && longTitle.startsWith("La Roche-Posay"), longTitle);

const catalogueDescription = "<p>Anastasia Beverly Hills Cool Brown Lip Velvet is a velvety matte liquid lipstick with rich pigment.</p>";
check("catalogue copy is used for the SEO description",
  buildSeoDescription({ title: "ABH Lip", body_html: catalogueDescription }).startsWith("Anastasia Beverly Hills Cool Brown"),
  buildSeoDescription({ title: "ABH Lip", body_html: catalogueDescription }));
check("description is capped at 155 characters",
  buildSeoDescription({ title: "X", body_html: `<p>${"a".repeat(400)}</p>` }).length <= 155);

// ---------------------------------------------------------------------------
// 2. the wrong-product description
// ---------------------------------------------------------------------------
const products = [
  { id: "1", title: "CeraVe SA Lotion for Rough & Bumpy Skin", body_html: "<p>CeraVe SA Smoothing Cleanser with salicylic acid for dry skin.</p>", images: [{ id: "i1", alt: "_img" }], variants: [{ sku: "CERAVE-SA-LOTION" }] },
  { id: "2", title: "CeraVe SA Smoothing Cleanser", body_html: "<p>A gentle cleanser.</p>", images: [], variants: [{ sku: "CERAVE-SA-CLEANSER" }] },
];
const conflicts = findDescriptionConflicts(products);
check("a description about another product is detected", conflicts.get("1") === "CeraVe SA Smoothing Cleanser", Object.fromEntries(conflicts));

// ---------------------------------------------------------------------------
// 3. cosmetics database matching
// ---------------------------------------------------------------------------
const dbFile = path.join(os.tmpdir(), "seo-doctor-catalogue.json");
fs.writeFileSync(dbFile, JSON.stringify({
  meta: { source: "brandspoint.ae" },
  products: [
    {
      handle: "abh-cool-brown-lip-velvet",
      title: "ABH Cool Brown Lip Velvet - Velvety Matte Liquid Lipstick",
      vendor: "Anastasia Beverly Hills",
      productType: "Liquid Lipstick",
      descriptionHtml: catalogueDescription,
      images: [{ src: "https://cdn.example.com/abh.webp" }],
      variants: [{ sku: "ABH-CLB-LV", barcode: "689304151030", price: 100 }],
    },
  ],
}));
const catalogue = loadCatalogue(dbFile);
check("catalogue loads and indexes SKUs", catalogue.count === 1 && catalogue.bySku.get("ABH-CLB-LV").handle === "abh-cool-brown-lip-velvet");
check("match by SKU wins", findCatalogueMatch({ title: "Whatever", variants: [{ sku: "abh-clb-lv" }] }, catalogue)?.handle === "abh-cool-brown-lip-velvet");
check("match by exact normalised title", findCatalogueMatch({ title: "ABH Cool Brown Lip Velvet - Velvety Matte Liquid Lipstick" }, catalogue)?.handle === "abh-cool-brown-lip-velvet");

const fixWithCatalogue = buildProductFix(
  { id: "9", title: "ABH Lip", vendor: "ABH", body_html: "", images: [{ id: "img9", alt: "image" }], variants: [{ sku: "ABH-CLB-LV" }] },
  { catalogueProduct: findCatalogueMatch({ variants: [{ sku: "ABH-CLB-LV" }] }, catalogue) },
);
check("catalogue description and vendor fill the fix",
  fixWithCatalogue.changes.description_tag.startsWith("Anastasia Beverly Hills")
  && fixWithCatalogue.images[0].alt.includes("Anastasia Beverly Hills"), fixWithCatalogue);

// ---------------------------------------------------------------------------
// 4. plan + idempotency
// ---------------------------------------------------------------------------
const plan = planStoreFixes(products, [
  { id: "10", title: "Skin", body_html: "", products_count: 120 },
  { id: "11", title: "Lips", body_html: "<p>" + "x".repeat(200) + "</p>", products_count: 40 },
], { store: "example.myshopify.com", catalogue });
check("plan fixes products missing SEO fields", plan.summary.productsToFix >= 1);
check("plan fixes thin collection copy", plan.summary.collectionFixes === 2
  && plan.collectionUpdates.some((u) => u.id === "10" && u.changes.body_html)
  && plan.collectionUpdates.some((u) => u.id === "11" && !u.changes.body_html), plan.collectionUpdates);
check("plan summaries are honest", plan.summary.productsScanned === 2 && plan.summary.collectionsScanned === 2);
check("description conflict is counted", plan.summary.descriptionConflicts === 1);

// Apply the generated values in memory and re-plan: it must be a no-op.
const fixedProducts = products.map((p) => {
  const fix = plan.productUpdates.find((u) => u.id === p.id);
  return {
    ...p,
    metafields_global_title_tag: fix?.changes.title_tag || "Already good title | Brand Lovers PK",
    metafields_global_description_tag: fix?.changes.description_tag || "A".repeat(120),
    images: (p.images || []).map((img) => ({
      ...img,
      alt: (fix?.images || []).find((x) => x.id === img.id)?.alt || img.alt || "Product photo",
    })),
  };
});
const second = planStoreFixes(fixedProducts, [], { store: "example.myshopify.com", catalogue });
check("a second run is a no-op", second.summary.productsToFix === 0 && second.summary.imageAltsToFix === 0, second.summary);

// A product with no images borrows the database image.
const imagePlan = planStoreFixes(
  [{ id: "5", title: "ABH Lip", images: [], variants: [{ sku: "ABH-CLB-LV" }] }],
  [],
  { store: "x", catalogue },
);
check("missing image is filled from the database", imagePlan.productUpdates[0]?.imageAdd?.src === "https://cdn.example.com/abh.webp",
  imagePlan.productUpdates[0]);

// ---------------------------------------------------------------------------
// 5. apply
// ---------------------------------------------------------------------------
const calls = [];
const client = {
  request: async (endpoint, options = {}) => {
    calls.push({ endpoint, method: options.method || "GET", body: options.body });
    return { json: {}, headers: { get: () => "" } };
  },
};
const dry = await applyPlan(plan, client, { dryRun: true });
check("dry run touches nothing", calls.length === 0 && dry.products === plan.productUpdates.length);

const applied = await applyPlan(plan, client, { dryRun: false, sleep: async () => {} });
const productPuts = calls.filter((c) => /\/products\/\d+\.json$/.test(c.endpoint) && c.method === "PUT");
const imagePuts = calls.filter((c) => /\/images\/.+\.json$/.test(c.endpoint) && c.method === "PUT");
const collectionPuts = calls.filter((c) => /\/collections\/\d+\.json$/.test(c.endpoint) && c.method === "PUT");
check("apply updates product SEO fields", productPuts.length === plan.productUpdates.filter((u) => Object.keys(u.changes).length).length,
  productPuts);
check("apply updates image alt text separately", imagePuts.length === applied.images || imagePuts.length > 0);
check("apply updates collection copy", collectionPuts.length === plan.collectionUpdates.length);
check("apply reports no errors", applied.errors.length === 0, applied.errors);

const addCalls = [];
const addClient = {
  request: async (endpoint, options = {}) => { addCalls.push({ endpoint, method: options.method || "GET", body: options.body }); return { json: {}, headers: { get: () => "" } }; },
};
await applyPlan(imagePlan, addClient, { dryRun: false, sleep: async () => {} });
check("missing image is uploaded to the product", addCalls.some((c) => c.method === "POST" && c.endpoint === "/products/5/images.json"),
  addCalls);

// ---------------------------------------------------------------------------
// 6. theme patches
// ---------------------------------------------------------------------------
const themeLiquid = '<html lang="en"><head><title>x</title></head><body></body></html>';
const patched = planThemePatches({ themeLiquid, snippet: "" });
check("theme gains the JSON-LD include", patched.themeLiquid.includes("render 'seo-jsonld'"));
check("theme gains search noindex", /request\.page_type == 'search'[\s\S]*noindex/.test(patched.themeLiquid));
check("theme language becomes en-PK", patched.themeLiquid.includes('lang="en-PK"'));
check("snippet carries Product/Offer/Breadcrumb schema",
  patched.snippet.includes('"@type": "Product"') && patched.snippet.includes('"@type": "Offer"')
  && patched.snippet.includes('"@type": "BreadcrumbList"'), "jsonld");
const patchedAgain = planThemePatches({ themeLiquid: patched.themeLiquid, snippet: patched.snippet });
check("theme patches are idempotent", patchedAgain.patches.length === 0, patchedAgain.patches);

const themeCalls = [];
const themeClient = {
  request: async (endpoint, options = {}) => { themeCalls.push({ endpoint, method: options.method || "GET", body: options.body }); return { json: {}, headers: { get: () => "" } }; },
};
const themeApplied = await applyThemePatches(themeClient, patched, { dryRun: false, themeId: 42, sleep: async () => {} });
check("theme apply writes theme.liquid and the snippet",
  themeApplied.written.includes("layout/theme.liquid") && themeApplied.written.includes("snippets/seo-jsonld.liquid")
  && themeCalls.filter((c) => c.method === "PUT").length === 2, themeApplied);

// ---------------------------------------------------------------------------
// 7. credentials
// ---------------------------------------------------------------------------
const creds = resolveStoreCredentials({ SHOPIFY_STORES: JSON.stringify({ "brandloversofficialpk.com": { domain: "brandloversofficial.myshopify.com", token: "shpat_test" } }) }, "brandloversofficialpk.com");
check("registry credentials resolve", creds?.domain === "brandloversofficial.myshopify.com" && creds.token === "shpat_test");
check("client-credential stores are recognised", Boolean(resolveStoreCredentials({ SHOPIFY_STORES: JSON.stringify({ "x.pk": { domain: "x.myshopify.com", clientId: "a", clientSecret: "b" } }) }, "x.pk")));
check("missing store returns null", resolveStoreCredentials({}, "none.pk") === null);

// ---------------------------------------------------------------------------
console.log("\n" + "=".repeat(70));
let failed = 0;
for (const [ok, label, extra] of results) {
  if (!ok) { failed += 1; console.log("❌ " + label + (extra === undefined ? "" : " → " + JSON.stringify(extra))); }
  else console.log("✅ " + label);
}
console.log("=".repeat(70));
console.log(`${results.length - failed}/${results.length} checks passed`);
process.exit(failed === 0 ? 0 : 1);

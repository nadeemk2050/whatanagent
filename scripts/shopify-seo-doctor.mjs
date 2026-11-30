#!/usr/bin/env node
// ============================================================================
// 🩺 shopify-seo-doctor — audit + repair CLI
// ============================================================================
//   node scripts/shopify-seo-doctor.mjs --store brandloversofficialpk.com
//   node scripts/shopify-seo-doctor.mjs --store brandloversofficialpk.com --apply
//   node scripts/shopify-seo-doctor.mjs --store brandloversofficialpk.com --theme --apply
//
// Dry-run is the default. Credentials come from the same SHOPIFY_STORES registry
// the agent uses (read from the environment or --env /opt/whatanagent/.env).
//
// Fixes:
//   * product SEO title/description (using the cosmetics database when a SKU,
//     handle or exact title matches; otherwise the product's own copy)
//   * image alt text, and a missing first image filled from the database
//   * collection descriptions and SEO fields
//   * optional theme patches: JSON-LD, search noindex, lang="en-PK", each with a
//     backup of the previous asset in backups/seo-doctor/
//
// Nothing is written without --apply, and every apply writes a backup first.
// ============================================================================
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  applyPlan,
  applyThemePatches,
  createAdminClient,
  ensureAdminToken,
  loadCatalogue,
  loadStoreData,
  loadThemeAssets,
  planStoreFixes,
  planThemePatches,
  resolveStoreCredentials,
} from "../shopifySeoDoctor.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

function parseArgs(argv) {
  const args = { apply: false, theme: false, json: false, catalog: true };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--store") args.store = argv[++i];
    else if (arg === "--env") args.env = argv[++i];
    else if (arg === "--brand") args.brand = argv[++i];
    else if (arg === "--limit") args.limit = Number(argv[++i]) || 0;
    else if (arg === "--catalog") { args.catalog = true; args.catalogFile = argv[++i]; }
    else if (arg === "--no-catalog") args.catalog = false;
    else if (arg === "--apply") args.apply = true;
    else if (arg === "--theme") args.theme = true;
    else if (arg === "--json") args.json = true;
    else if (arg === "--help" || arg === "-h") args.help = true;
    else if (!arg.startsWith("--") && !args.store) args.store = arg;
  }
  return args;
}

function readEnvFile(file) {
  const out = {};
  try {
    for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq < 1) continue;
      const key = trimmed.slice(0, eq).trim();
      let value = trimmed.slice(eq + 1).trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      out[key] = value;
    }
  } catch { /* no env file */ }
  return out;
}

function pickStore(env, requested) {
  if (requested) return requested;
  if (env.SHOPIFY_DEFAULT_STORE) return env.SHOPIFY_DEFAULT_STORE;
  try {
    const registry = JSON.parse(env.SHOPIFY_STORES || "{}");
    return Object.keys(registry)[0] || "";
  } catch {
    return "";
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log("usage: node scripts/shopify-seo-doctor.mjs --store <domain> [--apply] [--theme] [--limit N] [--no-catalog] [--env /path/.env] [--json]");
    return;
  }

  const env = { ...readEnvFile(args.env || path.join(ROOT, ".env")), ...process.env };
  const storeKey = pickStore(env, args.store);
  if (!storeKey) {
    throw new Error("No store given and none found in SHOPIFY_STORES / SHOPIFY_DEFAULT_STORE.");
  }

  const credentials = resolveStoreCredentials(env, storeKey);
  if (!credentials) {
    throw new Error(
      `No credentials for "${storeKey}". Set SHOPIFY_STORES in the environment or .env, ` +
      "or run this on the VPS where the deploy writes it.",
    );
  }

  const token = await ensureAdminToken(credentials);
  const client = createAdminClient({ domain: credentials.domain, token });
  const { products, collections } = await loadStoreData(client, { limit: args.limit });

  const catalogueFile = args.catalog
    ? (args.catalogFile || path.join(ROOT, "data", "catalog", "cosmetics.json"))
    : "";
  const catalogue = catalogueFile && fs.existsSync(catalogueFile) ? loadCatalogue(catalogueFile) : null;

  const plan = planStoreFixes(products, collections, {
    store: credentials.key,
    brand: args.brand || undefined,
    catalogue,
  });

  let themePlan = null;
  if (args.theme) {
    const assets = await loadThemeAssets(client);
    if (!assets.themeLiquid || assets.themeLiquid.length < 200) {
      throw new Error("Could not read layout/theme.liquid from the main theme. Refusing to patch blind.");
    }
    themePlan = planThemePatches({
      themeLiquid: assets.themeLiquid,
      snippet: assets.snippet,
      storeName: plan.brand,
    });
    themePlan.themeId = assets.themeId;
  }

  const output = {
    ok: true,
    store: credentials.key,
    catalogue: plan.catalogue,
    summary: plan.summary,
    theme: themePlan ? { patches: themePlan.patches, themeId: themePlan.themeId } : null,
    samples: plan.productUpdates.slice(0, 8).map((u) => ({
      id: u.id,
      title: u.title,
      titleTag: u.changes.title_tag,
      descriptionTag: u.changes.description_tag,
      images: u.images,
      imageAdd: u.imageAdd,
    })),
    collectionSamples: plan.collectionUpdates.slice(0, 5).map((u) => ({ id: u.id, title: u.title, changes: u.changes })),
    applied: null,
  };

  if (args.apply) {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const dir = path.join(ROOT, "backups", "seo-doctor");
    fs.mkdirSync(dir, { recursive: true });
    const backupFile = path.join(dir, `${credentials.key}-${stamp}.json`);
    fs.writeFileSync(backupFile, JSON.stringify({
      store: credentials.key,
      generatedAt: new Date().toISOString(),
      plan,
      theme: themePlan ? { themeId: themePlan.themeId, liquid: themePlan.themeLiquid, snippet: themePlan.snippet } : null,
    }, null, 2));
    output.backupFile = backupFile;

    output.applied = await applyPlan(plan, client, { dryRun: false, sleep });
    if (themePlan && (themePlan.patches.length || themePlan.snippetChanged)) {
      output.themeApplied = await applyThemePatches(client, themePlan, { dryRun: false, themeId: themePlan.themeId, sleep });
    }
  }

  if (args.json) {
    console.log(JSON.stringify(output, null, 2));
    return;
  }

  console.log(`\n🩺 ${credentials.key}`);
  console.log(`catalogue: ${plan.catalogue ? `${plan.catalogue.count} products (${plan.catalogue.source})` : "disabled"}`);
  console.log(`products scanned: ${plan.summary.productsScanned} | catalogue matches: ${plan.summary.catalogueMatches}`);
  console.log(`to fix: ${plan.summary.productsToFix} products, ${plan.summary.collectionFixes} collections, ${plan.summary.imageAltsToFix} alt texts, ${plan.summary.imagesToAdd} missing images`);
  console.log(`description conflicts found: ${plan.summary.descriptionConflicts}`);
  if (themePlan) console.log(`theme patches: ${themePlan.patches.join("; ") || "already applied"}`);
  for (const sample of output.samples.slice(0, 5)) {
    console.log(`\n· ${sample.title}`);
    if (sample.titleTag) console.log(`  title: ${sample.titleTag}`);
    if (sample.descriptionTag) console.log(`  desc:  ${sample.descriptionTag}`);
    if (sample.images?.length) console.log(`  alts:  ${sample.images.length} image(s)`);
    if (sample.imageAdd) console.log(`  adds the database image`);
  }
  if (args.apply) {
    console.log(`\n✅ applied: ${output.applied.products} products, ${output.applied.collections} collections, ${output.applied.images} images`);
    if (output.applied.errors.length) console.log(`⚠️ ${output.applied.errors.length} error(s)`);
    if (output.themeApplied) console.log(`theme written: ${output.themeApplied.written.join(", ")}`);
    console.log(`backup: ${path.relative(ROOT, output.backupFile)}`);
  } else {
    console.log("\n(dry run — re-run with --apply to write these changes)");
  }
}

main().catch((error) => {
  console.error("❌ " + error.message);
  process.exitCode = 1;
});

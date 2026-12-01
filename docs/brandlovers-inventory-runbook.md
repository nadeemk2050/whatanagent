# Brand Lovers stock reconciliation — background runbook

This runbook makes `brandloversofficialpk.com` inventory match the OTACCOUNT
**Current Stock Inventory Report** exactly (604 item types, 3,131 units, 701 rows
including 97 zero-stock rows).

The job runs **in GitHub Actions**, so you can close the laptop and switch it off.
GitHub's runner stays online, authenticates to Shopify with the existing
`BRANDLOVERS_*` repository secrets, writes the store, and uploads the plan,
verification and a full backup as build artifacts.

- Workflow: `.github/workflows/brandlovers-inventory-sync.yml`
- Engine: `scripts/brandlovers-inventory-sync.mjs`
- Read-only plan is the default. Apply requires `apply=true` **and**
  `confirm_total=3131`.

> The repository is public. The stock report and product prices are never
> committed. The parsed report travels in the private secret
> `BRANDLOVERS_STOCK_ROWS_GZ_B64` (≈20 KB, gzipped JSON).

---

## 1. One-time setup

The runner already needs the same Shopify secrets the deploy workflow uses:

| Secret | Meaning |
| --- | --- |
| `BRANDLOVERS_STORE_URL` | the store's `*.myshopify.com` admin domain |
| `BRANDLOVERS_ACCESS_TOKEN` | a non-expiring Admin API token, **or** |
| `BRANDLOVERS_CLIENT_ID` + `BRANDLOVERS_CLIENT_SECRET` | Dev Dashboard app credentials (24 h tokens, refreshed at run time) |

Then add the stock report as a secret. Generate it locally from the parsed rows:

```bash
node -e "const fs=require('fs'),z=require('zlib');const r=JSON.parse(fs.readFileSync('tmp-inventory/rows.json','utf8')).rows.map(({name,qty})=>({name,qty}));process.stdout.write(z.gzipSync(Buffer.from(JSON.stringify({rows:r}))).toString('base64'))" > /tmp/rows.b64
```

Copy the contents of `/tmp/rows.b64` into a new repository secret named
**`BRANDLOVERS_STOCK_ROWS_GZ_B64`**. Delete the file afterwards.

To regenerate the parsed rows from the PDF at any time:

```bash
node tmp-inventory/parse-pdf.mjs "inventory_report (3).pdf" tmp-inventory/rows.json
```

The parser is position-aware: it groups text by its Y coordinate before reading
the trailing quantity, so wrapped product names never gain or lose their stock.
Its output is asserted against the report header (604 / 3,131).

---

## 2. Run it (laptop can be off)

1. GitHub → **Actions** → **brandlovers-inventory-sync** → **Run workflow**.
2. First run with `apply = false`. This is read-only and uploads:
   - `plan-<timestamp>.json` — every stock write, activation, tag and new product
   - the per-row match report, including unmatched/ambiguous rows
3. Download the artifact and check:
   - `pdfUnits = 3131`, `pdfPositiveRows = 604`
   - `unmatchedPositiveRows` — items that will be created
   - `ambiguous` — rows where two products scored too closely; these are never written
4. Re-run with:
   - `apply = true`
   - `confirm_total = 3131`
   - `create_missing = true` (default)
   - `zero_unlisted = false` unless you really want every unlisted variant zeroed
   - `allow_unmatched = true` only after reviewing why rows did not match

The apply run uploads `verify-<timestamp>.json`; the run fails if the touched
items' stock does not add up to the report total.

---

## 3. What the engine changes

| Situation in the report vs the store | Action |
| --- | --- |
| Row matches a variant | `inventory_levels/set` to the exact PDF quantity |
| Matched product is draft/archived/unpublished | `status=active`, `published=true` |
| PDF quantity is 0 | activate, tag `sold-out`, `back-soon`, `wishlist` |
| Product exists on the site but not in the report | untouched by default; with `zero_unlisted` → stock 0 + `sold-out` + `back-soon` |
| Report row has no matching product | create it, enriched from the cosmetics database |
| New product has no price | **not published** (skipped and reported) |

New products are created with:

- a stable SKU (`BRAND-PRODUCT-SHADE-SIZE-<hash>` unless the database has one),
- price and copy from the cosmetics database, **scrubbed** of other stores' names
  (Highfy, Colorshow, Daraz, Noon, Sephora, Brandspoint, …),
- an optimised image: fetched from the database, converted to **WebP ≤ 1200 px**
  with `sharp`, uploaded, with descriptive alt text,
- an SEO title (≤ 60 chars) and description (≤ 155 chars).

Matching is product+variant level (the PDF line contains the shade and size).
Fuzzy names, spacing and spelling differences are resolved **to the store's own
name**; a duplicate product is never created for a typo. Two candidates within
0.05 of each other are marked ambiguous and skipped.

---

## 4. Rollback

Every apply writes `backups/brandlovers-inventory/<timestamp>.json` containing
the full product/variant snapshot and the plan, uploaded as an artifact.

- Restore quantities: re-run the engine with the previous report, or replay the
  `inventory_levels/set` calls recorded in the backup.
- Restore product status/tags: the backup has `status`, `published_at`, `tags`.
- Newly created products are listed in the plan under `newProducts`; archive them
  by ID if needed. Nothing is ever deleted.

---

## 5. Notes from the audit

- Target store is **brandloversofficialpk.com** (the `.pk` address in requests
  does not resolve; the live shop is `.com`).
- The stock report is confirmed to belong to this store: its top rows (NARS
  Ginger 38, e.l.f. Fair Beige/Fair Warm 38/37, NYX Dewy/Matte 37/35, Sheglam
  Love Cake 88…) match this catalogue, and `cosmetics/db/items.batch-01.csv`
  was generated from the same list.
- The storefront blocks non-browser clients behind Cloudflare, so the audit uses
  the Admin API (all statuses) or the public catalogue through a read proxy.
  The public catalogue only exposes published products — 256 products / 525
  variants at audit time — which is why the Admin API is required to see the
  ~757 inactive products and reconcile them.
- Prices are PKR and the catalogue is Pakistan-facing. Optimise images and copy
  for mobile-first buyers.

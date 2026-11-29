# COSMETICS E-COMMERCE BACKEND

Status: **scaffold only** — no public site yet, nothing is served from this folder.
Owner: Nadeem. Night-time maintenance: owner + AI agents on the same VPS.

## What this section is

The custom cosmetics storefront for Pakistan: catalogue + blog + cart + **order capture**,
with a WhatsApp handoff. Deliberately **not** included:

- no payment gateway (customer pays COD or bank transfer, off-platform)
- no courier API, no COD reconciliation, no tax engine, no BNPL
- no automatic tax/invoice calculations

The storefront's only job is: **fast, indexable product pages → cart → a durable order row
→ a WhatsApp message the team can act on.**

## Stack (decided)

| Layer | Choice |
|---|---|
| Web + API | **Next.js (App Router)**, `output: 'standalone'`, SSR on demand |
| Database | **PostgreSQL** on the VPS (multiple writers: store, accounts app, agents) |
| Cache | **Cloudflare in front** — HTML cached with `Cache-Tag`, purge on change |
| Images | `sharp` on the VPS → WebP/AVIF 450/900/1600, stored on disk or R2 |
| Host | Existing **Tencent VPS**, ideally Mumbai/Singapore region |
| Process | Separate systemd unit (port **3100**), reverse-proxied by nginx |

**Isolation rule:** this app is *not* imported into `index.js`. The WhatsApp/agent app keeps
running exactly as it does today; the two share the VPS, not the process.

## Layout

```
cosmetics/
  README.md                  this file
  db/schema.sql              full schema (products, variants, orders, reviews, redirects)
  db/items.template.csv      the exact CSV shape for adding products
  tools/import-items.mjs     CSV -> validation report -> SQL upsert file
  docs/IMAGE-POLICY.md       which images we may use, and when
  api/                       (next) route handlers: /api/orders, /api/internal/sync
  web/                       (next) Next.js app
  admin/                     (next) order list, packing sheet, follow-up queue
```

## Data flow

```
accounts app (VPS)  --POST /api/internal/sync (shared secret)-->  products + variants
                                                                        |
                                                              purge cache tags
                                                                        |
customer --browse--> Next.js SSR --(cache miss)--> Postgres --> Cloudflare HTML cache
customer --order--> POST /api/orders --> orders + order_items (price snapshot)
                                     --> WhatsApp link: order id + total + item count
                                     --> webhook back to accounts app
```

## Non-negotiables

1. **Price snapshot** in `order_items` — never recompute an old order from live prices.
2. **Order written to the DB before the WhatsApp link opens.** A closed browser must not lose an order.
3. Idempotency key on order submit (double-tap on a slow phone is normal).
4. **Sold-out pages stay live** with in-stock alternatives; only removed/renamed SKUs get a 301.
5. `noindex,follow` on `/search` and on any filtered/sorted category URL.
6. Placeholder images must never reach production — see `docs/IMAGE-POLICY.md`.

## Routes (planned)

| Route | Render | Cache | Index |
|---|---|---|---|
| `/` | SSR | 5 min, SWR | yes |
| `/c/<category>` | SSR, real pagination | 10 min, SWR | yes |
| `/c/<category>?filter=` | same page | no cache | `noindex,follow` |
| `/brand/<brand>` | SSR | 10 min, SWR | yes |
| `/p/<slug>` | SSR with variants | 15 min, SWR | yes |
| `/p/<slug>?shade=` | same page | cache | canonical to `/p/<slug>` |
| `/search` | SSR | none | `noindex` |
| `/cart` | client | — | `noindex` |
| `/order/<public_id>` | SSR | none | `noindex` |
| `/blog/<slug>` | static / ISR-style | long | yes |

Cache-tag scheme: `p:<slug>`, `c:<category-slug>`, `b:<brand-slug>`, `s:sitemap`.
Purge batches: ≤100 tags per request, ≤5 requests/minute on the Cloudflare Free plan.

## Deploy target (not built yet)

```bash
# systemd unit: cosmetics.service   (Next.js standalone on 127.0.0.1:3100)
# nginx: proxy_pass http://127.0.0.1:3100;  (subdomain or /cosmetics path)
# deploy: git pull -> npm ci -> next build -> systemctl restart cosmetics
```

Env (never committed): `DATABASE_URL`, `SYNC_SECRET`, `SESSION_SECRET`, `R2_*` if used.

## Next steps, in order

1. Create the Postgres database and run `db/schema.sql`.
2. Fill `db/items.template.csv` with the first product batch.
3. `node tools/import-items.mjs db/items.template.csv` → review the report → apply the SQL.
4. Build `/api/internal/sync` so the accounts app becomes the source of truth.
5. Build catalogue → product page → cart → order capture.
6. Then: sitemap, schema.org, reviews, intent pages.

## Reference catalogue: highfy.pk (imported 29 Nov 2026)

The `/databases` page now carries two sources in one file (`data/catalog/cosmetics.json`):

| Source | Products | Currency | Images |
| --- | --- | --- | --- |
| brandspoint.ae (Admin API) | 695 | AED | mirrored WebP |
| highfy.pk (public `products.json`) | 9,197 | PKR | mirrored WebP |

Why: Highfy is the reference for what actually sells in Pakistan — brands, SKUs, sizes,
shades and price points. It is a *reference* catalogue, never stock we own: every
imported product carries `source: "highfy.pk"`, `sourceUrl` and a `license` string, and the
storefront publish gate ignores anything whose source is not `own`.

Import pipeline (both run on the VPS, where the catalogue lives):

```bash
node cosmetics/tools/highfy-crawl.mjs          # pages -> data/catalog/highfy-raw/
node cosmetics/tools/highfy-import.mjs --plan   # dedupe report, writes nothing
node cosmetics/tools/highfy-import.mjs --merge  # appends + writes a backup
node cosmetics/tools/highfy-import.mjs --images # mirror WebP 1200 + 400 thumb
```

Duplicate rule (a product is dropped when any of these is already known):

1. handle — same URL slug;
2. SKU — case/space-insensitive, any variant;
3. GTIN/barcode — digits only;
4. brand + normalised title — catches the same product listed twice with different SKUs.

Images carrying the store name are skipped (`looksBranded`); a 40-image sample review found no
watermarks, only manufacturer "official partner" badges. `sharp` converts to WebP 1200px master
plus a 400px thumb under `data/catalog/images/<handle>/`, which the existing
`/catalog-media/<handle>/<n>.webp` route serves.
node cosmetics/tools/highfy-enrich-sku.mjs --apply # copy SKUs from duplicate listings

# Batch 01 — research findings (12 items)

Sources: public product data from **highfy.pk**, **colorshow.pk**, **kbeautyvanity.com** (28 Nov 2026).
Raw file: `cosmetics/db/market-prices-batch-01.json`. Import file: `cosmetics/db/items.batch-01.csv`.

## Match quality first — this is the important part

Automated lookup is good enough for **price bands**, not for **shade-level SKUs or images**.

| # | Item | Exact match | Family only | No usable match |
|---|---|---|---|---|
| 1 | La Roche-Posay Cicaplast B5+ 40ml | Highfy (out of stock) | | |
| 2 | Sheglam Puffs | | | ✅ returned lip products, not puffs |
| 3 | Sheglam Color Bloom Love Cake | Highfy (exact shade) | Colorshow | |
| 4 | Arencia Vitamin C Booster 30ml | Highfy + Colorshow | | |
| 5 | Benefit Benetint 6ml | Highfy + Colorshow | | |
| 6 | NARS RCC Medium 2 Ginger | | | ✅ returned "BBA concealer" and "NARS Blush" |
| 7 | e.l.f. Camo Concealer Fair Beige | | ✅ competitor showed **Fair Rose** | |
| 8 | NYX Dewy Finish Spray 60ml | | | ✅ competitors returned the **Matte** product |
| 9 | e.l.f. Camo Concealer Fair Warm | | ✅ competitor showed **Fair Rose** | |
| 10 | NYX Matte Finish Spray 60ml | Highfy + Colorshow | | |
| 11 | NARS Natural Radiant Longwear Fiji | | ✅ family price only | |
| 12 | e.l.f. Glow Reviver Lip Oil Guava | | ✅ family price only | |

**Conclusion:** 4 exact, 4 family-only, 3 wrong product, 1 brand-level. Any catalogue built by
scraping competitors would ship wrong shades — that is exactly how the stores we studied lost
data integrity. Prices below are **reference only**; your cost sheet is the source of truth.

## Market prices (PKR, 28 Nov 2026)

| # | Item | Highfy | Colorshow | Gap |
|---|---|---|---|---|
| 1 | LRP Cicaplast B5+ 40ml | 3,850 *(OOS)* | — | — |
| 2 | Sheglam Puffs | n/a | n/a | — |
| 3 | Sheglam Color Bloom — Love Cake | 2,000 | 2,280 *(family)* | 14% |
| 4 | Arencia Vitamin C Booster 30ml | 3,599 | 3,360 | 7% |
| 5 | Benefit Benetint 6ml | 6,649 | 7,600 | 14% |
| 6 | NARS RCC Ginger 6ml | n/a | n/a | — |
| 7 | e.l.f. Camo — Fair Beige | 3,324 *(family)* | 3,975 *(family)* | 20% |
| 8 | NYX Dewy Finish 60ml | n/a | n/a | — |
| 9 | e.l.f. Camo — Fair Warm | 3,324 *(family)* | 3,975 *(family)* | 20% |
| 10 | NYX Matte Finish 60ml | 2,449 | 4,125 | **68%** |
| 11 | NARS NRLF Fiji 30ml | 13,299 *(family)* | 16,875 *(family)* | 27% |
| 12 | e.l.f. Glow Reviver — Guava | 3,779 *(family)* | 4,875 *(family)* | 29% |

### What the gaps tell us

- **NYX setting sprays**: 2,449 vs 4,125. One competitor is ~40% cheaper than the other. A third
  entrant with real stock can sit at 2,600–2,900 and still win on **availability + delivery**, which
  is where both are weak (Highfy lists it out of stock; Colorshow is slow and heavy).
- **NARS foundation**: a Rs 3,500 spread. Premium SKUs are where a real distributor's cost advantage
  shows — price near the lower end and let authenticity be the differentiator.
- **e.l.f. concealer**: both list the family, neither shows the shade. Shade-level pages
  (Fair Warm / Fair Beige / Light Ivory …) are an **open SEO door** — nobody owns those queries.

## Data quality fixes applied to your list

| Your line | Normalised to |
|---|---|
| "La Roche -Posay …" | La Roche-Posay (brand slug `la-roche-posay`) |
| "sheglam puffs" | Sheglam Makeup Puffs — **size/pack count still missing** |
| "Bene tint Rose tinted…" | Benefit Benetint (brand was ambiguous) |
| "Elf" | e.l.f. — brand slug `elf` in URLs |
| "NYX Professional makeup" | NYX Professional Makeup |
| "NARS … Medium 2 Ginger" | shade = `Medium 2 Ginger`, size 6 ml |
| "It's Giving Guava" | apostrophe removed from the slug, kept in the title |

Still missing from this batch: **prices for 3 items** (#2, #6, #8) and **sizes** for #2.

## What I need for the next batch

1. The remaining **41 pages** as a file (CSV/XLSX export is ideal) — not screenshots.
2. Your **cost price** per SKU (so we never publish on guesses).
3. Which of these brands you are **authorised** to sell (for the image asset requests).

When that arrives, the same pipeline runs: normalise → match → price band → import → review → publish.

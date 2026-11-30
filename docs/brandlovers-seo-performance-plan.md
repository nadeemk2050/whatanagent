# Brand Lovers PK — Full-Stack & SEO Engineering Plan

Owner: full-stack engineer + technical SEO + CRO
Store audited: `brandloversofficialpk.com` (Shopify, Cloudflare, 257 products, 95 collections)
Audit date: 2026-11-30
Companion tool: `shopifySeoDoctor.mjs` + `scripts/shopify-seo-doctor.mjs`

> The `.pk` address in the request does not resolve. The live shop — and the one wired in
> the Workshop — is **brandloversofficialpk.com**. All work, ads, Search Console and
> Merchant Center must use the `.com` domain so authority is not split.

---

## 1. Baseline (measured, not estimated)

| Area | Measurement | Verdict |
| --- | --- | --- |
| HTTP | HTTP/2 + HSTS + Brotli, Cloudflare edge DXB, TTFB ≈ 0.46 s from UAE | Good |
| HTML | Home 354 KB raw / 54 KB br, ~2,000 DOM nodes, 44 inline scripts | Heavy |
| CSS | 14 render-blocking stylesheets, 117 KB raw (79 KB customizer CSS) | Critical |
| JS | 32 files, 273 KB raw; jQuery, Bootstrap, slick, fancybox, handlebars, masonry, instafeed | Critical |
| Fonts | 5 Google families (Jost ×4, Marcellus, Grand Hotel, Pacifico, Lato) + Font Awesome 4.7 + FA kit | Critical |
| Images | 59/59 lazy-loaded including the LCP slide; no `srcset`/`sizes`; alt text generic (`_img_slide_`) | Critical |
| Image delivery | Shopify CDN already serves **WebP** and honours `&width=` (banner: 1.19 MB PNG → 80 KB WebP; 45 KB at 800 px) | Good, under-used |
| Product images | WebP + sized (`_grande`, `_medium`) | Good |
| Structured data | **0 JSON-LD** on home, collection, product | Critical |
| H1 | **Missing on product and collection**; home H1 = "brand lovers official" | Critical |
| Meta | Home title 89 chars with duplicated brand suffix; product description describes a **different** product; `/collections/all` empty description; `/search` indexable | Critical |
| Taxonomy | 95 collections for 257 products; no brand hubs; no facet filters | High |
| Analytics | No GA4, GTM, Meta or TikTok pixel | Critical |
| Reviews | No review app, no star ratings, no `aggregateRating` | High |
| Trust | COD mentioned; delivery time/charges, originality guarantee and reviews not visible | High |
| Sitemap/robots | Valid sitemap index (257 products / 95 collections / 7 pages), Shopify robots | Good |
| Canonicals | `www` → non-www 301, self-canonical on paginated pages, `rel=prev/next` present | Good |

**Loading reality:** modern browsers already receive WebP, so the hero transfer is ≈ 435 KB for
6 slides rather than 2.5 MB — but **all slides load**, the LCP image waits for lazysizes, and
14 CSS + 9 head scripts + 5 font families block first paint. Mobile LCP is the real problem.

---

## 2. Definition of done (KPI targets)

| KPI | Target |
| --- | --- |
| Mobile LCP (4G/PSI) | < 2.5 s |
| INP / CLS | < 200 ms / < 0.1 |
| First-load transfer | < 1.5 MB |
| Requests | < 60 |
| Indexable collections | ≤ 25 (category + brand), each with unique copy |
| Every product/collection | valid SEO title, 90–155 char description, one H1 |
| Structured data | Organization, WebSite+SearchAction, Product+Offer, BreadcrumbList, FAQ |
| Tracking | GA4 + GSC + Merchant Center + Meta/TikTok pixels, consent mode |
| Reviews | star ratings on cards/PDP + `aggregateRating` schema |

---

## 3. Work breakdown (outline → expansion)

Format: **P0** = ship this week · **P1** = 2 weeks · **P2** = 4–6 weeks · **P3** = quarter.
Each task has an acceptance check and a rollback.

### P0 — Unblock speed and measurement (owner: full-stack)

#### P0.1 Image pipeline
- Compress hero/banner assets: WebP, width ≤ 1600, quality 75, target ≤ 150 KB.
- In Liquid, request correct sizes: `{{ image | image_url: width: 1600 }}` plus `srcset` 750/1100/1600.
- First slide: `loading="eager" fetchpriority="high"`; remaining slides `loading="lazy" decoding="async"`.
- Add `width`/`height` (or `aspect-ratio`) to every image and slider to kill CLS.
- **Accept:** PSI mobile LCP < 2.5 s; no image > 150 KB above the fold.
- **Rollback:** theme asset version history (Shopify keeps previous theme copy).

#### P0.2 Render path
- Merge/remove: `bootstrap.min.css`, `slick.css`, `slick-theme.css`, `fancybox.css`, `animate.min.css`,
  `font-awesome.min.css` where the section is not used on the page.
- Load non-critical CSS with `media="print" onload="this.media='all'"`.
- Remove `html5shiv`, `respond.min.js`, `modernizr-2.8.3`.
- Defer every script except the theme bootstrap; remove `handlebars`, `masonry`, `instafeed`,
  `fancybox`, `quickview` if their features are not used.
- **Accept:** ≤ 3 stylesheets and ≤ 3 blocking scripts in `<head>`.

#### P0.3 Fonts
- Keep Jost (400/600) + Marcellus; drop Lato, Pacifico, Grand Hotel (logo is an image).
- `display=swap`, preload the body WOFF2, self-host or one Google request.
- Remove Font Awesome 4.7 CDN **or** the FA kit — not both.
- **Accept:** ≤ 2 font families, ≤ 4 files, no third-party font CSS blocking.

#### P0.4 Apps and third parties
- Audit Shopify Apps: Quicky onboarding (unused?), ConversionBear Sales Pop (remove unless ROI proven),
  Engo customizer (remove if unused), BestPush (PDP only), getbutton.io → plain WhatsApp link.
- **Accept:** ≤ 2 app scripts on home; no popup before first interaction.

#### P0.5 Measurement
- GA4 via Shopify Web Pixels (or GTM), Search Console verification, sitemap submission,
  Merchant Center feed, Meta pixel + CAPI, TikTok pixel, consent mode.
- **Accept:** `view_item`, `add_to_cart`, `purchase` recorded in GA4 debug view.

### P1 — Technical SEO layer (owner: tech SEO)

#### P1.1 Structured data — automated by the doctor
- `Organization` (logo, phone, areaServed PK, sameAs), `WebSite` + `SearchAction`.
- `Product` + `Offer` (PKR, availability, brand, SKU, images), `BreadcrumbList`.
- `FAQPage` on help pages; `aggregateRating` once reviews exist.
- Run: `node scripts/shopify-seo-doctor.mjs --store brandloversofficialpk.com --theme --apply`.
- **Accept:** Rich Results Test passes Product + Breadcrumb; zero schema errors.

#### P1.2 Headings and meta
- One H1 per page (product name / collection name / home value proposition).
- Title pattern: `Primary keyword | Brand Lovers PK`, ≤ 60 chars, no lowercase duplicate suffix.
- Description 90–155 characters, unique, from the cosmetics database when matched.
- `/search` → `noindex,follow`; keep canonical self.
- `lang="en-PK"`, `og:locale=en_PK`.
- **Accept:** script `--apply` leaves zero weak titles/descriptions; spot-check 10 URLs.

#### P1.3 Taxonomy
- Consolidate 95 collections → category (8–10) + brand hubs (15–25).
- Delete or `noindex` empty/thin collections; write 150–300 word intros for kept ones.
- Add facets (Shopify Search & Discovery): brand, concern, skin type, price, in stock.
- **Accept:** every indexable collection has ≥ 8 products and unique copy; filters work on mobile.

#### P1.4 Internal links
- Breadcrumbs visible + schema; related products; “shop by brand/concern”; footer policy links.
- **Accept:** no orphan products; max 3 clicks from home.

### P2 — Content, trust and conversion (owner: SEO + CRO)

- Review app (Judge.me/Loox): photo reviews, star ratings on cards, automated review requests.
- PDP template: benefits, ingredients, how-to-use, delivery/returns accordions, sticky add-to-cart,
  authenticity badge, stock urgency.
- Trust bar site-wide: 100% Original · COD · 2–4 day delivery · easy returns · WhatsApp.
- Cart/checkout: delivery time + charges visible before checkout; local payment options.
- Search: autocomplete, typo tolerance, brand suggestions.
- **Accept:** PDP conversion rate baseline recorded; review count > 50; cart abandonment measured.

### P3 — Authority and content engine (owner: SEO + content)

Keyword map (primary → supporting):

| Page type | Primary intent | Example |
| --- | --- | --- |
| Home | cosmetics online Pakistan | `cosmetics online in Pakistan` |
| Category | skin/eye/body care | `skin care products in Pakistan`, `eye care`, `body lotion` |
| Brand hub | brand + Pakistan | `CeraVe Pakistan`, `The Ordinary Pakistan` |
| Product | brand + product + size | `CeraVe SA Lotion 237ml price in Pakistan` |
| Guide | problem/solution | `sunscreen for oily skin in Pakistan` |
| Trust | authenticity | `how to check original cosmetics in Pakistan` |

Cadence: 2 guides + 1 authenticity/comparison post per month; each links to 3–5 money pages.
Distribution: Google Business Profile, Instagram/TikTok, Pakistani beauty communities,
influencer seeding, PR, brand authorised-retailer listings.
**Accept:** GSC impressions/clicks trending up for the 20 tracked queries; ≥ 10 referring domains.

---

## 4. Automations built in this repo

### 4.1 `shopifySeoDoctor.mjs`
Pure planning + safe apply:

- matches store products to the **cosmetics database** (`data/catalog/cosmetics.json`) by
  **SKU → handle → exact normalised title**;
- uses the database title/vendor/description/image when a match exists, and the product’s own
  copy otherwise;
- detects **wrong-product descriptions** (the CeraVe SA Lotion case) and never reuses that copy;
- rewrites only missing/weak SEO fields, so re-running is a no-op;
- fixes generic image alt text (`_img`, `_img_slide_`) and can add the database image to a product
  that has none;
- optional theme patches: JSON-LD snippet include, search `noindex`, `lang="en-PK"`,
  written with a backup of the old asset.

### 4.2 Runbook (on the VPS, where `SHOPIFY_STORES` already lives)

```bash
cd /opt/whatanagent

# 1) dry run — prints counts and samples, writes nothing
node scripts/shopify-seo-doctor.mjs --store brandloversofficialpk.com

# 2) apply SEO copy + alt text + missing images
node scripts/shopify-seo-doctor.mjs --store brandloversofficialpk.com --apply

# 3) include theme fixes (JSON-LD, search noindex, lang) and apply
node scripts/shopify-seo-doctor.mjs --store brandloversofficialpk.com --theme --apply

# 4) restrict to the first N products while validating
node scripts/shopify-seo-doctor.mjs --store brandloversofficialpk.com --limit 10 --apply
```

Backups: `backups/seo-doctor/<store>-<timestamp>.json` (git-ignored) contain the full plan and the
previous theme assets. Rollback: re-upload the old `layout/theme.liquid` / snippet from the backup,
or restore the Shopify theme version.

### 4.3 Verification

```bash
node scripts/shopify-seo-doctor-test.mjs   # 30 contract checks
node scripts/otaccount-smoke-test.mjs      # 123 app checks
```

---

## 5. Risks and guards

| Risk | Guard |
| --- | --- |
| Wrong product matched in the database | match only SKU/handle/exact title; never fuzzy |
| Overwriting good copy | only missing/weak/long/conflicted fields are touched |
| Theme breakage | backup before write; Shopify theme history; apply after dry run |
| API rate limits | 550 ms between writes, 429 retries with `Retry-After` |
| Client-credential stores | token exchanged at run time, never stored in the repo |
| Catalogue gaps (e.g. CeraVe absent) | fall back to the product’s own copy + safe template |

---

## 6. Delivery order (what happens first)

1. P0.5 measurement (so every later change is provable).
2. P0.1–P0.3 images/fonts/CSS (largest LCP and transfer win).
3. P1.1–P1.2 schema + headings + meta via the doctor.
4. P0.4 apps cleanup (after confirming which apps are in use).
5. P1.3 taxonomy + filters (biggest UX/SEO structural win).
6. P2 reviews/trust/PDP (conversion).
7. P3 content and authority (ranking growth).

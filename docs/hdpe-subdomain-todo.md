# HDPE Subdomain (hdpe.arabianpolyplast.com) — Remaining To-Dos

Audit date: live check via VPS. Platform: WordPress on Hostinger, Cloudflare-proxied.

## What is ALREADY done (verified live)
| Item | Status |
|---|---|
| 16 pages (homepage + 15 product pages), unique titles/H1/meta | ✅ |
| Canonical + `robots: index,follow` on every page | ✅ |
| Rank Math sitemap index (post/page/category), 16 page URLs | ✅ |
| robots.txt clean + sitemap declared | ✅ |
| Product schema + FAQPage schema on product pages | ✅ |
| FAQ blocks on product pages | ✅ |
| Internal links hub→grades→siblings + 1 link to main site/pg | ✅ |
| GA4 tag present | ✅ |
| WhatsApp link present | ✅ |
| HTTPS (Cloudflare), viewport, `llms.txt` | ✅ |
| ~840 words/ page, unique content | ✅ |

## Remaining — I can do once WordPress auth works
1. **Images** (0 images on every page). Add optimised WebP (≤1200px, quality 82) to each of the 15 product pages + hero, with descriptive alt text. Photos are the product for a scrap trader; also unlocks image-search traffic + Core Web Vitals.
2. **Contact page** `/contact` — map, phone, WhatsApp, email, quote prompt (currently 404).
3. **About page** `/about` — company + CR + coverage (currently 404).
4. **Privacy / Terms / Cookie** pages (currently 404) — trust + legal.
5. **Organization + BreadcrumbList schema** on the homepage (product pages already have Product/FAQ).
6. Re-add all 5 pages to the sitemap (Rank Math auto).
7. **Page caching** (Hostinger LiteSpeed Cache) to cut TTFB below ~300ms.

## Remaining — needs YOU (accounts / off-site)
- **Google Search Console**: the Domain property for `arabianpolyplast.com` (DNS-verified) already **covers this subdomain** — just submit `https://hdpe.arabianpolyplast.com/sitemap_index.xml` and Request Indexing on the 16 URLs.
- **Bing Webmaster Tools** + **IndexNow** (rebuild the key file at site root; uploads/ path is blocked by Hostinger CDN).
- **Google Business Profile**, **Facebook/LinkedIn**, **directories/citations**, **reviews** — off-site authority.
- **Internal links from the main site → subdomain** (optional; passes authority). I can add a footer link from the static main repo if you want.
- **Case studies / real project pages** (content needing real facts).

## Blocker right now
WP credentials in `.env` (`WP_BASE_URL=hdpe…`, `WP_USER`, `WP_APP_PASSWORD`) return **401 "Incorrect username or password"** on both REST and XML-RPC. Fix: WP Admin → Users → Profile → Application Passwords → **revoke old, create new**; confirm the **username** (the login, not display name). Then everything in “I can do” runs automatically.

# OhhWowGo — Hostinger WordPress build

The production site is a custom, lightweight WordPress theme for **Oman and the UAE**.
It is a classifieds + B2B-leads marketplace: free direct posting, WhatsApp contact, AI-assisted
ads, no checkout, no escrow, no account required.

The SvelteKit prototype in `../ohhwowgo/` is a design/data reference only. Nothing from it is
deployed.

## What is in this folder

```
ohhwowgo-wp/
  README.md
  ohhwowgo/                    ← the WordPress theme (upload this folder)
    style.css                  theme header
    functions.php              bootstrap
    inc/                       listing CPT, meta, posting, AI proxy, SEO, admin, CLI
    templates/market.php       /uae/ and /uae/motors/
    page-post-listing.php      /post/
    single-listing.php         /listing/<slug>/
    taxonomy-listing_category.php  /browse/motors/
    parts/                     listing card, filter bar
    assets/                    one CSS file, two small JS files, favicon
    inc/data/demo-listings.json
```

## Architecture

| Layer | Job |
|---|---|
| Hostinger WordPress + MySQL | Source of truth: listings, photos, pages, settings |
| Cloudflare | DNS, SSL, CDN, WAF, asset caching, apex→www |
| Existing VPS (`ohhwowgoAi.mjs` route in this repo) | Server-side AI draft; provider key never reaches the browser |
| Websites Workshop | Register the site, health/SEO checks, manager/engineers |

## Install WordPress

1. In Hostinger hPanel, create the WordPress site for `ohhwowgo.com`.
   The live install currently uses the apex host; `www` redirects to it. Use
   **alwaseemsharjah001@gmail.com** as the admin email during setup.
2. Set the site timezone to **UTC** (Settings → General). Listings use dates; UTC keeps expiry
   predictable across OM and UAE.
3. Set the site title to **OhhWowGo** and the tagline to
   **Buy smart. Sell fast. Free classifieds for Oman and the UAE.**
4. Choose one canonical host and keep it in Settings → General. The live site uses
   `https://ohhwowgo.com`; `www.ohhwowgo.com` redirects there. If you switch to `www`, update
   the Workshop key and the Cloudflare instruction below at the same time.

## Install the theme

A ready-to-upload zip is generated at `ohhwowgo-wp/ohhwowgo-theme.zip`. To rebuild it on
Linux/macOS or WSL (recommended, so the archive uses forward-slash paths):

```bash
cd ohhwowgo-wp && rm -f ohhwowgo-theme.zip && zip -qr ohhwowgo-theme.zip ohhwowgo
```

On Windows, use 7-Zip or the WSL command above. Do not use `Compress-Archive`: it writes
backslash paths that WordPress may fail to extract.

Then WordPress Admin → Appearance → Themes → Add New → Upload Theme → **Activate**.

On activation the theme:

- creates the `market`, `listing_category` and `listing_city` terms;
- creates **Post a free ad** (`/post/`) with the posting template;
- creates **Safety & posting rules** (`/safety/`);
- sets `/%postname%/` permalinks if none are set;
- schedules the hourly expiry job.

After activation open **Settings → Permalinks** and press **Save** once. This flushes the
`/uae/…`, `/browse/…`, `/sitemap.xml` and `/llms.txt` rules.

The `style.css` header is the WordPress theme identity; the real stylesheet is
`assets/css/main.css`, enqueued once.

## First content

### Demo catalogue (optional)

The theme ships the same fictional catalogue used by the design prototype. Import it while
building the site:

```bash
wp owg-demo-import
wp owg-demo-import --fresh     # remove old demos, import again
wp owg-demo-import --remove    # remove demos before launch
```

Demo sellers, prices and WhatsApp numbers are fictional. They are tagged `_owg_demo_id`.

### Launch categories

The design launches with **Motors, Property, Mobiles** in **Dubai, Sharjah, Muscat, Sohar**.
The theme already contains ten categories and nineteen cities; a category page is only linked
and indexed once it has a live listing, and an empty category URL returns 404. This avoids
thin pages while leaving room to grow.

### Admin email

```bash
wp option update admin_email alwaseemsharjah001@gmail.com
```

The footer contact link and the new-ad notification use this address. Consider a WP Mail SMTP
plugin so Hostinger mail reliably reaches Gmail.

## Search, analytics and IndexNow

Everything technical is already in the theme. Only the account-issued values below need the
site owner. Open **Settings → OhhWowGo SEO** in WP admin to paste them; no code edit is needed.

| Item | What to paste | Where it goes |
|---|---|---|
| Google Search Console | The `content` value from the HTML-tag method, or verify a Domain property by DNS TXT and leave this empty | `<meta name="google-site-verification">` |
| Bing Webmaster Tools | The `content` value from the `msvalidate.01` tag | `<meta name="msvalidate.01">` |
| GA4 | Measurement id `G-XXXXXXXXXX` | GA4 tag with Consent Mode v2 |
| IndexNow | Leave the generated 32-character key | `/{key}.txt` at the site root |

GA4 starts with `analytics_storage: denied`; the footer cookie banner only grants analytics
storage after the visitor presses **Accept**. The privacy page already explains this.

The IndexNow key is generated on first use and stays stable. Publishing a listing pings
`api.indexnow.org` automatically. To submit the homepage, hubs and all live listings at once:

```bash
curl -X POST -u 'admin:APP_PASSWORD' \
  https://ohhwowgo.com/wp-json/owg/v1/indexnow-submit \
  -H 'Content-Type: application/json' -d '{}'
```

Read or update the values over REST (useful for the Workshop or a one-off script):

```bash
curl -u 'admin:APP_PASSWORD' https://ohhwowgo.com/wp-json/owg/v1/seo-settings
curl -X POST -u 'admin:APP_PASSWORD' https://ohhwowgo.com/wp-json/owg/v1/seo-settings \
  -H 'Content-Type: application/json' \
  -d '{"gsc_verify":"TOKEN","bing_verify":"TOKEN","ga4_id":"G-XXXXXXXXXX"}'
```

Current launch state: robots.txt, canonicals, Organization/Product/Breadcrumb/FAQ/ItemList
schema, sitemap, `llms.txt`, www→apex 301, IndexNow, the contact page and the consent banner are
live and verified. Google Search Console, Bing Webmaster Tools and GA4 still need the owner's
account values; until then their process steps stay blocked in the Workshop.

## Mobile and home-page order

The home page is ordered for a phone-first visitor:

1. the header search (the only search field);
2. the latest-ads slider — five cards per view on desktop, two per swipe on a phone;
3. the live category boxes;
4. the UAE / Oman market cards and FAQ;
5. the brand introduction and stats at the bottom.

Every page gets a sticky bottom navigation (Home / UAE / Oman / Post). Listing pages replace
it with a sticky WhatsApp bar. Inputs use 16px type to stop iOS zoom, primary controls are at
least 44px tall, and the header/footer respect phone safe areas.

## Posting flow

- `/post/` has no account requirement: name, WhatsApp, title, description, category, market,
  city, price, optional area/condition, up to 4 photos, and the rules checkbox.
- Photos can be **taken with the camera or chosen from the gallery**. The browser saves them as
  **high-quality PNG** (WebP/JPEG fallback only if a PNG would exceed the upload ceiling) and only
  resizes images larger than 1920px. Nothing is squeezed to a byte target.
- The first photo is the cover; the upload box also supports drag-and-drop and clipboard paste.
- Every photo gets a search-friendly file name (from the ad title) and descriptive alt text
  (title, category, city and market).
- **Cosmetics** has its own category, and an optional **product website** field adds a
  “Visit product website” button to the ad (useful when a cosmetics seller has their own shop).
- The server validates everything, normalises `050…` to `971…` (UAE) / `968…` (Oman), checks a honeypot and
  limits an IP to 3 posts per 10 minutes.
- Listings publish immediately, as requested. Moderation is done in **Listings** in WP admin:
  edit, unpublish or change the expiry date. There is no separate approval queue.
- A new ad sends a notification to the admin email, with edit and view links.
- The listing expires after 30 days and the hourly cron moves it to Draft. Expired ads return 404.
- Photos go to the normal WordPress media library; the first is the featured image, the rest are
  the gallery. Admin can add/remove up to three extra photos from the listing edit screen.

**Cache warning:** `/post/` emits `no-store` headers because it contains nonces. Exclude it from
LiteSpeed and Cloudflare page caching anyway.

## Manager-side posting (Websites Workshop)

The theme exposes two authenticated routes so the **Websites Workshop → Managerial Add
Posts** tab can publish on behalf of a friend or client:

| Route | Auth | Job |
|---|---|---|
| `GET /wp-json/owg/v1/post-form` | public | Markets, cities, categories, ad types, conditions and price units — the same schema as `/post/`, so the manager form never drifts. |
| `POST /wp-json/owg/v1/admin-listing` | `edit_posts` | Creates a listing from JSON. Accepts any country's WhatsApp number, a draft/publish status, featured/verified flags, an expiry in days, and up to four photo URLs (sideloaded into the media library). |
| `GET /wp-json/owg/v1/admin-listings` | `edit_posts` | The 30 most recent listings with status, market, price, WhatsApp number and edit/view links. |

The Workshop calls these with the site's stored WordPress username and **application
password** (Users → Profile → Application Passwords). It never uses the owner's normal
login. A number such as `+92 300 1234567` is stored as `923001234567`, so the ad's Chat
button opens that person's WhatsApp even though the site serves Oman and the UAE.

## AI optimiser

The button on `/post/` calls WordPress `admin-ajax.php`, which calls the VPS route
`POST /api/owg/ai-draft` server-side. The browser never sees the provider key.

On the VPS:

```bash
# add to the server environment, then restart the Node app
OWG_AI_SECRET="a long random string"
QWEN_API_KEY="..."          # already used by the agent
```

The route is registered in `index.js` via `ohhwowgoAi.mjs`. It uses `QWEN_TEXT_MODEL` from
`aiProviders.mjs`, keeps the system prompt byte-identical for cache hits, and caps output at 260
tokens. Requests are rejected unless the `x-owg-secret` header matches.

In `wp-config.php` on Hostinger:

```php
define( 'OWG_AI_URL', 'https://<vps-public-host>/api/owg/ai-draft' );
define( 'OWG_AI_SECRET', '<the same secret>' );
```

Without these constants the button still works: it returns a deterministic starter draft. The
dashboard widget shows whether the remote optimiser is connected.

If the button keeps saying **Starter draft** even though the constants are set, check that the
VPS actually has `OWG_AI_SECRET` in its environment, that the two secrets match exactly, and that
the WordPress server can reach `OWG_AI_URL` over HTTPS.

## Websites Workshop

The site is registered through the same API as the **Add New Website** button:

```bash
# from the repo root
export WORKSHOP_BASE="https://<admin-host>"
export ADMIN_TOKEN="<the server's ADMIN_TOKEN>"
export WP_USER="ohwow-workshop"
export WP_APP_PASSWORD="<WordPress application password>"

node scripts/register-ohhwowgo-workshop.mjs --dry-run
node scripts/register-ohhwowgo-workshop.mjs
```

Create a Workshop-only WordPress administrator and an application password first:

```bash
wp user create ohwow-workshop workshop@ohhwowgo.com --role=administrator --user_pass='<long random>'
wp user application-password create ohwow-workshop "Websites Workshop" --porcelain
```

Store the application password in the Workshop, not in this repository. After the site is live,
open the Workshop → Inspect → tick the access approvals it lists. Never put `ADMIN_TOKEN` or the
application password in a committed file.

The Workshop stores the CMS user and application password in `appData/seoAgent`. The repo's
`firestore.rules` now makes `appData/seoAgent` and `appData/websitesWorkshop` server-only; public
clients get 403 while the admin API (Admin SDK) continues to work. Deploy rule changes with
`firebase deploy --only firestore:rules`. Rotate the WordPress application password after it is
stored, and keep the new one in the Workshop only.

## Cloudflare

1. Add `ohhwowgo.com` to Cloudflare and switch the nameservers at Hostinger.
2. SSL/TLS mode: **Full (strict)**. Hostinger must have a valid origin certificate.
3. Cache rules:
   - **Bypass cache:** `/wp-admin/*`, `/wp-login.php`, `/wp-json/*`, `/wp-admin/admin-ajax.php`,
     `/post/*`, and requests carrying the `wordpress_logged_in_` cookie.
   - **Cache long:** `*.css`, `*.js`, `*.jpg`, `*.jpeg`, `*.png`, `*.webp`, `*.svg`, `*.woff2`.
   - Leave HTML caching to LiteSpeed unless you enable Cloudflare APO. A stale listing page is
     worse than a missing cache hit.
4. The live install canonicalises to `https://ohhwowgo.com`. If you change the WordPress
   Site Address to `www`, add a Redirect Rule `ohhwowgo.com/*` → `https://www.ohhwowgo.com/$1`
   and update the Workshop site key.
5. Enable WAF managed rules and Bot Fight Mode if available. Turn on HSTS only after HTTPS is
   confirmed on both hosts.

## Hostinger settings

- PHP 8.0+ (8.2 recommended), `upload_max_filesize=8M`, `post_max_size=40M`,
  `memory_limit=256M`, `max_execution_time=120` (photo resizing).
- Enable LiteSpeed cache if the plan provides it. Exclude `/post/*`, `/wp-admin/*`,
  `/wp-admin/admin-ajax.php`, `/wp-json/*` and logged-in cookies.
- Replace WP-Cron with a real cron every 15 minutes:
  ```bash
  /usr/bin/php /home/<user>/domains/ohhwowgo.com/public_html/wp-cron.php >/dev/null 2>&1
  ```
  The expiry job runs hourly through it.
- Backups: keep Hostinger's daily backups **and** copy the database + `wp-content/uploads` to the
  VPS nightly. Do not rely on one host for both the live site and the only backup.
- Do not create a physical `robots.txt` file in the web root. The theme generates it so the
  sitemap URL and the AI-crawler rules stay correct.
- Security: strong admin password, no `admin` username, keep WordPress and the theme updated,
  remove unused plugins/themes. XML-RPC is disabled by the theme. Install a login limiter only if
  the host does not provide one.

## Demo data warning

The launch build currently has 20 fictional demo listings (prices and sellers are examples).
Their WhatsApp numbers are deliberately invalid placeholders, but the ads should still be removed
before any real marketing:

```bash
wp owg-demo-import --remove
```

or, authenticated as an administrator:

```http
POST /wp-json/owg/v1/demo-import
{"remove": true}
```

## Before launch checklist

- [ ] WordPress installed with the real admin email, HTTPS live, `www` canonical.
- [ ] Theme activated, permalinks saved, `/post/` and `/safety/` present.
- [ ] `wp owg-demo-import --remove` removes fictional ads; real ads imported or posted.
- [ ] Test one real post with 2–4 photos end to end; confirm the WhatsApp link opens the right chat.
- [ ] Test AI draft with the remote endpoint connected and with it disconnected (fallback).
- [ ] Create Terms and Privacy pages; WordPress's privacy page is linked automatically.
- [ ] Add the site to Google Search Console and Bing Webmaster Tools; submit `/sitemap.xml`.
- [ ] Register in the Websites Workshop, inspect, tick approvals, assign staff.
- [ ] Set a Hostinger cron for WP-Cron and take one restore test backup.
- [ ] Confirm `/search`, `/post/` and filtered listing URLs are `noindex`.

## What is intentionally not included yet

- No user accounts or phone OTP. The WhatsApp number is the identity for now.
- No moderation queue — direct publish, as decided. Add Cloudflare Turnstile or a review queue
  when spam appears.
- No payments, checkout or escrow. Contact happens on WhatsApp.
- Search is WordPress `WP_Query`. At roughly 10k+ listings, put Meilisearch/Typesense on the VPS
  and keep WordPress as the source of truth.
- Images stay in the WordPress media library with WordPress resizing. Move to R2/VPS offload only
  when media volume justifies it.
- English only. Roman-Urdu and Arabic keywords still match because all text is indexed.
- Seed sellers are fictional; replace them before launch.

## Roadmap that fits the current stack

1. Verified-seller workflow (document upload + admin badge) and saved searches.
2. Featured/boosted ads and B2B lead packages (monetisation).
3. Cloudflare Turnstile on posting if spam appears.
4. Meilisearch on the VPS for instant search and typo tolerance.
5. Urdu/Arabic UI and city landing pages once there is real stock.
6. WhatsApp posting bot (deliberately deferred; direct posting is the launch path).

## Validation status

Every PHP file passes `php -l` on PHP 8.5, and every JS file passes `node --check`. The theme was
deployed to the live WordPress install and verified end to end: home, country hubs, category
archives, a listing page, the posting form with a photo, WhatsApp normalisation, the AI fallback,
`/sitemap.xml`, `/llms.txt`, `/robots.txt`, and the Privacy/Terms pages. The real AI optimiser
still needs the VPS route and `OWG_AI_*` constants configured; until then the live button returns
the deterministic starter draft.

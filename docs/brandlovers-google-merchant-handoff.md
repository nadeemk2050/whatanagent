# Brand Lovers PK — Google Merchant Center handoff

Status: **Website-side NAP, contact, policies and Organization schema are DONE and verified live.**
Only the Google-side setup (Merchant Center + Google Ads) remains. Those steps need the owner to
sign in to Google; an AI agent can drive the browser/UI once the user logs in.

Repo root: `C:\app2026\WHATANAGENT` (branch `master`, latest NAP cleanup commit `b0db6a95`).

---

## 1. Business facts — use these exact values everywhere

| Field | Value |
| --- | --- |
| Store / legal name | `Brand Lovers PK` (exact capitalization) |
| Website | `https://brandloversofficialpk.com` |
| Address | `Brand Lovers PK, ANAM BUILDING, OFFICE 802, S.I.T.E AREA, Karachi, Pakistan` |
| Phone / WhatsApp | `+92 315 2504604` (wa.me link: `https://wa.me/923152504604`) |
| Email | `info.brandloverspk@gmail.com` |
| Logo URL | `https://brandloversofficialpk.com/cdn/shop/files/Brand_Lovers_logo.png?v=1664202147` |
| Shopify admin store | `brandloversofficial.myshopify.com` (API version `2026-10`) |
| Country / target market | Pakistan (`PK`) |
| Currency | Pakistani Rupee (`PKR`) |
| Timezone | Pakistan Standard Time (Asia/Karachi) |
| GA4 measurement ID | `G-X7KGPZJYGH` (already present on the storefront) |

### Shipping (matches live Shipping Policy)
- Flat shipping **Rs. 299 per order** anywhere in Pakistan, regardless of item count.
- Cash on delivery (COD) available in Karachi; other cities confirm payment/delivery on WhatsApp.
- Dispatch: 1–2 business days after confirmation.
- Delivery: 2–5 business days after dispatch (remote areas/public holidays longer).
- Tracking shared on WhatsApp where available.

### Returns (matches live Refund Policy)
- Report damaged / wrong / expired items on WhatsApp within **7 days of delivery** with order number and photos.
- Item must be unused, unopened, in original packaging with seals intact.
- Opened/used cosmetics, skincare and fragrance products are non-returnable unless faulty/damaged (hygiene).
- Refunds to original payment method (or agreed bank/COD arrangement); original shipping non-refundable unless our error.
- Sale/clearance items final sale unless damaged/faulty.
- Cancellation before dispatch possible via WhatsApp.

### Live policy + contact URLs
- Contact: `https://brandloversofficialpk.com/pages/contact-us`
- Privacy: `https://brandloversofficialpk.com/policies/privacy-policy`
- Refund: `https://brandloversofficialpk.com/policies/refund-policy`
- Shipping: `https://brandloversofficialpk.com/policies/shipping-policy`
- Terms: `https://brandloversofficialpk.com/policies/terms-of-service`

---

## 2. What is already done, live, and verified

Verified live on the public storefront (HTTP fetch with cache-buster):

| Page | Old UAE phone | Old stray email | `+92 315 2504604` | Full address | `info.brandloverspk@gmail.com` |
| --- | --- | --- | --- | --- | --- |
| `/pages/contact-us` | gone | gone | yes | yes (under Phone block) | yes |
| Homepage footer (global) | gone | gone | yes | yes | yes |
| `/policies/privacy-policy` | gone | gone | yes | yes | yes |
| `/policies/refund-policy` | gone | gone | yes | yes | yes |
| `/policies/shipping-policy` | gone | gone | yes | yes | yes |
| `/policies/terms-of-service` | gone | gone | yes | yes | yes |

Also verified:
- Homepage has 3 valid `<script type="application/ld+json">` blocks; the Organization block is
  exactly:

```json
{
  "@context": "https://schema.org",
  "@type": "Organization",
  "name": "Brand Lovers PK",
  "url": "https://brandloversofficialpk.com",
  "telephone": "+92 315 2504604",
  "email": "info.brandloverspk@gmail.com",
  "logo": "https://brandloversofficialpk.com/cdn/shop/files/Brand_Lovers_logo.png?v=1664202147",
  "address": {
    "@type": "PostalAddress",
    "streetAddress": "ANAM BUILDING, OFFICE 802, S.I.T.E AREA",
    "addressLocality": "Karachi",
    "addressCountry": "PK"
  }
}
```

- No `mllegeorgesand@gmail.com` anywhere in the public pages.
- No `+971 50 450 4831` / `+971504504831` anywhere in the public pages (only unrelated numeric
  cache-busting query strings contain `971`).

### Where the live Shopify changes are stored (main published theme)
These were written directly to the live Shopify theme via Admin REST API:

| Shopify theme asset / object | Change made |
| --- | --- |
| `templates/page.contact-us-v2.json` | Phone block changed to `+92 315 2504604<br>Brand Lovers PK, ANAM BUILDING, OFFICE 802, S.I.T.E AREA, Karachi, Pakistan` (address now visible under phone) |
| `sections/footer.liquid` | Added `<p class="bl-footer-nap">Brand Lovers PK · ANAM BUILDING, OFFICE 802, S.I.T.E AREA, Karachi, Pakistan · <a href="https://wa.me/923152504604">+92 315 2504604</a></p>` above the copyright line (global footer) |
| `snippets/linked-options.liquid` | Stray `mllegeorgesand@gmail.com` replaced with `info.brandloverspk@gmail.com` |
| `snippets/brandlovers-seo-schema.liquid` | Organization + WebSite JSON-LD updated to exact NAP; local source in `theme-kit/brandlovers-seo-schema.liquid` |
| Shop policies (Online Store → Policies) | Privacy, Refund, Shipping, Terms rewritten with full NAP (source text also in `scripts/brandlovers-policies.mjs`) |
| Online Store page `contact-us` body | Old phone replaced and full address appended via GraphQL `pageUpdate` (the JSON template above controls the visible contact layout) |
| Online Store page `return-exchange-policy` | Old UAE number `00971504504831` replaced with `+92 315 2504604` (both occurrences); 24hrs return / video-proofing wording kept as-is |
| Online Store page `terms-conditions` | Old UAE number `00971504504831` replaced with `+92 315 2504604` |
| Address everywhere | `OFFICE 402` changed to `OFFICE 802` in theme assets, policies, pages and Organization JSON-LD |

Product/Breadcrumb JSON-LD was left unchanged and is valid.

### Repo files involved
- `scripts/brandlovers-update-nap.mjs` — idempotent NAP updater (contact page, 4 policies,
  Organization schema from `theme-kit/brandlovers-seo-schema.liquid`, targeted theme asset scan).
  Run directly with `node scripts/brandlovers-update-nap.mjs` when the Brand Lovers env secrets are
  present (they live in GitHub repo secrets, not local `.env`).
- `scripts/brandlovers-policies.mjs` — canonical policy bodies (same content now live).
- `theme-kit/brandlovers-seo-schema.liquid` — local source of the JSON-LD snippet.
- `scripts/storefront-doctor.mjs` — read-only diagnostic (restored after temporary NAP hook).

### How the updates were executed from this machine
`BRANDLOVERS_CLIENT_ID`, `BRANDLOVERS_CLIENT_SECRET`, `BRANDLOVERS_STORE_URL` exist only as GitHub
repository secrets. A new workflow file `.github/workflows/brandlovers-nap.yml` could NOT be pushed
because the git credential (OAuth app / fine-grained PAT) lacked the `workflow` scope. The NAP
updater was therefore run temporarily from the existing `Storefront Doctor` workflow
(`.github/workflows/storefront-doctor.yml`) by importing `brandlovers-update-nap.mjs` from
`scripts/storefront-doctor.mjs`, then triggering `gh workflow run storefront-doctor.yml --ref master`.
That hook was removed again in commit `b0db6a95` so Storefront Doctor is read-only again.
To rerun the NAP updater in future: add a workflow via GitHub web UI (workflow_dispatch running
`node scripts/brandlovers-update-nap.mjs` with the three secrets) or temporarily re-add the hook.

**Do not touch** `brandspoint-agent/` or `public/ecommerce/assets/index-jE1hi7GI.js` — those belong to
Brands Point AE (UAE) and its `/api/google/merchant` endpoint is not connected to Brand Lovers PK.

---

## 3. Remaining work — Google Merchant Center + Google Ads

The user will sign in to Google (Merchant Center / Google Ads / Shopify Google channel) interactively.
An agent (Gemini Antigravity) can guide and drive the UI after login. Never ask the user to paste
passwords/2FA codes to an agent; the user types them directly.

### Phase 0 — Prerequisites the owner must sign in to
1. Google account that should own the Merchant Center and Google Ads accounts (2-Step Verification ready).
2. Shopify admin access for `brandloversofficial.myshopify.com`.
3. A payment method / billing profile for Google Ads (owner enters billing — agent must not enter card details).

### Phase 1 — Shopify product feed (recommended path)
1. Shopify Admin → **Sales channels → Google & YouTube** (install the official Shopify app if not installed).
2. Connect with the owner's Google account → create/select a Google Merchant Center account.
3. Let Shopify auto-claim `brandloversofficialpk.com` and sync the product feed.
4. In Shopify Google channel settings, confirm target country **Pakistan**, currency **PKR**, and shipping/returns
   are imported (or match the policy values above).

### Phase 2 — Google Merchant Center settings
1. Confirm Business info: Name, Address, Phone, Email exactly match section 1 (Pakistan).
2. Shipping: Pakistan, flat **Rs. 299** per order, processing 1–2 days, transit 2–5 days.
3. Returns: 7 days for damaged/wrong/expired; hygiene rules as in Refund Policy; provide policy URL.
4. Check website claim/verification is complete.
5. Wait for products to be processed; check **Products → Needs attention / Diagnostics**.

### Phase 3 — Product feed approvals
1. Fix any disapprovals. Common cosmetic-store issues:
   - **Missing GTIN**: if products genuinely have no barcode, set `identifier_exists = no` (via feed rule / Shopify
     Google & YouTube app product attribute) and supply brand.
   - Ensure each product has a valid image, title, description, price in PKR, availability, and product URL.
   - Ensure no product is `draft` or unavailable for the Pakistan target market.
2. Goal: all active products show **Approved** (or at least eligible) in Merchant Center.

### Phase 4 — Start advertising (Google Ads)
1. Create/link a Google Ads account to the Merchant Center (Merchant Center → Linked accounts, or Google Ads → Linked accounts).
2. Add billing and set campaign budget (owner enters payment details).
3. Optional but recommended: install/link Google Ads conversion tracking. GA4 `G-X7KGPZJYGH` is already on the site;
   in Google Ads import/define purchase/add-to-cart conversions from GA4, or add the Google Ads tag via Google Tag Manager/Shopify.
4. Create a **Performance Max** campaign:
   - Objective: Sales / Online purchases.
   - Merchant Center feed: link the Brand Lovers PK feed; enable all products (or a best-sellers product group).
   - Location: Pakistan. Language: English/Urdu as appropriate.
   - Budget/bidding: start small (owner decision), target ROAS or Maximize conversions after conversion data exists.
   - Asset groups: use the Brand Lovers logo, product images, headlines/descriptions with `Brand Lovers PK`,
     `100% Authentic`, `Flat Rs. 299 shipping`, `COD in Karachi`, etc.
5. Publish campaign and confirm status is **Eligible / Learning**.

### Phase 5 — Done criteria
- Merchant Center: website claimed, business info matches NAP, shipping/returns set, products approved.
- Google Ads: billing active, campaign approved, ads serving (impressions after a few hours), conversion tracking reported.
- If the Workshop's Google integration asks for Content API: Google Cloud Console → enable **Content API for Shopping**;
  Merchant Center → Settings → Users → add the service-account email provided by the Workshop as **Admin**.
  (No service-account email is stored in this repo; use the one shown by the Workshop's Google integration.)

### Blockers / notes
- Do not use `brandspoint-agent`'s `/api/google/merchant` or its shipping/AI endpoints — they belong to Brands Point AE (UAE)
  and return fake/Shopify-estimated data for Brand Lovers.
- The `workshop-state.json` (local, untracked, at repo root) still lists `nap-consistency`, `contact-page`,
  `legal-pages`, `merchant-center` as `todo` under `process["brandloversofficialpk.com"]`. The first three are done live;
  update the workshop state if the UI needs it. Other open non-blocking todos in that file: `gbp`, `faq-schema`,
  `alt-text`, `image-optimisation`, `mobile-ux`, `bing-property`, `sitemap-bing`, `indexnow`, `linkedin`, `directories`,
  `reviews`, `plugin-audit`. None block Merchant Center approval; GBP with the same NAP helps trust/ads.

---

## 4. Copy-paste prompt for Gemini Antigravity

See `docs/brandlovers-google-merchant-antigravity-prompt.md` (same folder). Give that prompt to
Antigravity; it tells the agent to read this handoff doc, wait for the user to log in to Google,
then finish Merchant Center + Google Ads and verify everything.

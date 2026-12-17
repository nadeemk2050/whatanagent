# Prompt for Gemini Antigravity — finish Google Merchant Center + ads for Brand Lovers PK

Copy the fenced prompt below into Gemini Antigravity. The user will handle the Google login
interactively when the agent reaches a sign-in screen.

```text
You are finishing Google Merchant Center + Google Ads setup for the Shopify store Brand Lovers PK
(https://brandloversofficialpk.com). The website-side work is ALREADY DONE and verified live.

FIRST: read `docs/brandlovers-google-merchant-handoff.md` in repo `C:\app2026\WHATANAGENT`
(also on GitHub nadeemk2050/whatanagent, branch master). It contains the exact NAP, business
facts, live URLs, shipping/returns policy values, what was already changed in Shopify, and the
remaining step-by-step plan. Use those exact values everywhere; do not invent or change them.

YOUR JOB:
1. Confirm from the handoff doc that the user is logged in to the right Google account and Shopify
   admin. If a sign-in / 2FA / billing screen appears, pause and let the user type credentials,
   card numbers or 2FA codes themselves. Never ask the user to paste passwords or card details to you.
2. Shopify Admin (brandloversofficial.myshopify.com) → Sales channels → Google & YouTube:
   install/connect the official Shopify Google & YouTube app, select or create the Merchant Center
   account, let it claim https://brandloversofficialpk.com and sync the product feed.
   Target country Pakistan, currency PKR.
3. Google Merchant Center:
   - Business info must match exactly:
     Name: Brand Lovers PK
     Address: Brand Lovers PK, ANAM BUILDING, OFFICE 802, S.I.T.E AREA, Karachi, Pakistan
     Phone: +92 315 2504604
     Email: info.brandloverspk@gmail.com
     Website: https://brandloversofficialpk.com
   - Shipping: Pakistan, flat Rs. 299 per order, processing 1–2 business days, transit 2–5 business days.
   - Returns: 7 days for damaged/wrong/expired items, hygiene rules per Refund Policy; link
     https://brandloversofficialpk.com/policies/refund-policy
   - Website claim/verification complete.
   - Check Products → Diagnostics/Needs attention. Fix disapprovals. For cosmetics without real
     barcodes, set identifier_exists = no and ensure brand is set. Ensure images, titles,
     descriptions, PKR prices, availability and URLs are valid. Goal: products Approved.
4. Google Ads:
   - Create/link Google Ads to the Merchant Center; let the user handle billing/payment.
   - Link conversion tracking: GA4 G-X7KGPZJYGH is already on the site; import purchase /
     add-to-cart conversions from GA4 or add the Google Ads tag.
   - Create a Performance Max campaign: objective Sales/Online purchases, feed = Brand Lovers PK
     Merchant Center products, location Pakistan, asset group with Brand Lovers logo
     (https://brandloversofficialpk.com/cdn/shop/files/Brand_Lovers_logo.png?v=1664202147),
     product images, headlines/descriptions using Brand Lovers PK, 100% Authentic, Flat Rs. 299
     shipping, COD in Karachi. Start with a small budget chosen by the user and publish.
   - Confirm campaign/ads are Eligible and serving.
5. If the user's Workshop/Google integration requires Content API for Shopping: enable it in
   Google Cloud Console and add the service-account email shown by the Workshop as Admin in
   Merchant Center → Settings → Users. There is no service-account email in the repo; use the
   Workshop's displayed email.
6. Do NOT use brandspoint-agent's /api/google/merchant or shipping endpoints — they belong to a
   different store (Brands Point AE, UAE) and are not Brand Lovers.
7. Optionally update local `workshop-state.json` (repo root, key
   process["brandloversofficialpk.com"]): mark nap-consistency, contact-page, legal-pages and
   merchant-center appropriate statuses as you verify them.
8. Finish by reporting: Merchant Center account ID, website claim status, shipping/returns status,
   count of approved vs disapproved products (and what you fixed), Google Ads campaign name/status,
   conversion tracking status, and any item still blocked on the user (billing, verification, etc.).

Start by reading docs/brandlovers-google-merchant-handoff.md and checking the current browser state.
```

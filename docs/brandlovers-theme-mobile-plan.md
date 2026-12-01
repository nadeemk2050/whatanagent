# Brand Lovers — Mobile-First Theme Redesign (Colorshow-style) — Plan & Outline Expansion

> **Goal:** make `brandloversofficialpk.com` feel like colorshow.pk on mobile — clean white header
> (hamburger ⇄ centered logo ⇄ cart), a full-width pill search, rounded pastel hero, tight
> product grid, floating WhatsApp, and a sticky bottom nav — while staying **fast, light and
> user-friendly**, and **original** (we recreate the layout/UX pattern; we do **not** copy
> colorshow's theme code, logo, or imagery — that is copyright infringement).

---

## 0) Access reality (important)

The Admin API app currently has **read-only** theme access (`PUT theme asset → 403`).
So this kit is built to be **pasted into the theme code editor** (or applied by me once you add
the `write_themes` scope to the app). Never edit the **live** theme blindly — duplicate it first:

> Shopify Admin → Online Store → Themes → **⋯ → Duplicate** (`Home1` → `Home1 - Mobile`).
> Test on the duplicate via **Preview**; **Publish** only when happy.

Live theme today: **Ohey** (`Home1`, id 127361679492). It loads jQuery + Bootstrap + Slick +
FontAwesome + PageFly — heavy. The kit is written to **not** add more frameworks (vanilla JS only).

---

## 1) Outline expansion pattern (the structure we build toward)

```
<header>                          ← .menu_moblie  (appears < 1200px; we restyle for mobile)
  ├─ hamburger  .menuleft         (opens existing .box_contentmenu drawer)
  ├─ logo       .logo_menumoblie  (centered, responsive height)
  └─ actions    .menuright        (search icon, wishlist, cart + .number-cart badge)
[search bar]                      ← NEW #bl-search pill, sticky, injected by kit
<hero banner>                     ← existing slider; restyle to rounded + control dots
<value props row>                 ← (optional) Free delivery / COD / Original
<product grid>                    ← .product-item-v* → rounded cards, 2–3 col mobile
<collections / brand strip>
<footer>
[bottom nav]                      ← NEW .bl-bottom-nav (Home / Shop / Search / Wishlist / Cart)
[WhatsApp float]                  ← NEW .bl-wa (bottom-right, above bottom nav)
```

Section-by-section work:
1. **Header** — white bg, sticky, 56px, centered logo, pink cart badge, subtle shadow.
2. **Search** — full-width pill with magnifier + "Search For Products", pink focus ring, instant.
3. **Hero** — rounded (16px) banners, ≤70vh, arrows/dots reused from Slick; lazy images.
4. **Product card** — 12px radius, 1:1 image, truncate title to 2 lines, price bold, Add-to-cart
   button full-width, wishlist heart top-right, SALE badge pill.
5. **Bottom nav** — 5 icons, 52px, safe-area padding, active pink.
6. **WhatsApp** — 52px circle, brand green, offset above bottom nav.

---

## 2) Design tokens (edit these to match Brand Lovers' brand palette)

```css
--bl-pink:   #ff2d8f;   /* primary accent (colorshow-ish). Change to your brand colour. */
--bl-ink:    #1a1a1a;
--bl-muted:  #6b7280;
--bl-line:   #ececec;
--bl-radius: 14px;
--bl-wa:     #25d366;   /* WhatsApp green */
```
Put the brand colour where `--bl-pink` appears (badges, buttons, active nav, focus rings).

---

## 3) Performance / SEO (mobile) — the "fast, light" half

- **Images:** every product image `loading="lazy"` + explicit width/height; hero uses
  `fetchpriority=high`. Convert catalog images to WebP (≤1200px) — already done for new products.
- **Kill dead weight on mobile:** the theme loads PageFly + FontAwesome + Slick + Bootstrap even on
  mobile. On the duplicate theme, load font-awesome only where used; defer non-critical JS. (The kit
  itself adds **zero** frameworks.)
- **Fonts:** one family (`Jost` already loaded) — preconnect is present; keep it.
- **Core Web Vitals:** target LCP < 2.5s on 4G — hero image priority + lazy below the fold.
- **SEO:** keep one H1 per page; product schema already via theme. Ensure titles like
  "Buy {Product} in Pakistan | Brand Lovers" and meta descriptions ≤155 chars.

---

## 4) Rollout (safe, reversible)

1. Duplicate `Home1` → `Home1 - Mobile`.
2. Open duplicate → **Edit code** → paste `brandlovers-mobile.liquid` content just before
   `</body>` in `layout/theme.liquid` (one file, self-contained).
3. **Preview** on mobile (use Chrome device toolbar, 390px). Tune `--bl-pink`, grid columns.
4. Publish when satisfied. Keep the old theme published-but-backup for instant rollback.

**Rollback:** remove the pasted block, or re-publish the previous theme.

---

## 5) What the kit changes vs what needs a section tweak

| Item | Kit (CSS/JS) does it | Needs theme-section settings/JSON |
|---|---|---|
| Header layout / cart badge | ✅ CSS | — |
| Sticky pill search | ✅ injected | — |
| Rounded product cards / grid | ✅ CSS (verify col count) | grid setting in collection section |
| Bottom nav + WhatsApp | ✅ injected | set WhatsApp number |
| Rounded hero + control dots | ✅ CSS (reuses Slick) | choose banner images |
| 3-column grid exactly | ⚠️ CSS best-effort | set in Ohey collection settings |

Pixel-exact 3-column grid and hero sliders depend on the section settings — do those in the
Theme editor (Online Store → Customize) after the kit is in.

# Brand Lovers Mobile Kit — Install

A **self-contained** mobile UI kit (no jQuery/Bootstrap/Slick added) that gives your Ohey theme a
colorshow-style mobile experience: white sticky header (hamburger ⇄ centered logo ⇄ cart), a
sticky full-width **search pill**, rounded product cards, a **bottom nav**, and a **floating WhatsApp**
button. It only *styles* the parts of the theme that already exist plus injects 3 small blocks.

> Original design, not copied from colorshow. Change `--bl-pink` to your brand colour.

## Files
- `brandlovers-mobile.liquid` — the whole kit (CSS + HTML + JS in one block).

## Install (2 minutes, safe)

1. **Duplicate the theme first:** Admin → Online Store → Themes → `Home1` → **⋯ → Duplicate**.
2. On the **duplicate**, click **Edit code**.
3. Open `layout/theme.liquid` and paste the **entire contents of `brandlovers-mobile.liquid`**
   just **before the closing `</body>`** tag (near the bottom).
4. Edit the two `assign` lines at the very top for your **WhatsApp number** and URLs.
5. Click **Save**, then **Preview** on mobile (Chrome → toggle device, width 390px).

If it looks right → **Publish**. If not → remove the pasted block (instant rollback), or re-publish
the old theme.

## Tuning
- **Brand colour:** change `--bl-pink` in the `<style>` block.
- **3-column grid / hero style:** set these in Theme editor → the collection section / slideshow
  section (they are section settings, not CSS). The kit rounds images and buttons automatically.
- **WhatsApp position:** adjust `.bl-wa { bottom: ... }`.
- **Hide bottom nav on a page:** add `body.template-{{template}} .bl-bottom-nav{display:none;}`.

## Notes / limits
- The app that manages your store has **read-only theme access** (write = 403). So either you paste
  this (above), **or** add the **`write_themes`** scope to that app and I can push it to a duplicate
  theme for you automatically.
- Pixel-perfect 3-column product grid depends on the Ohey collection-section setting; the kit gives
  the card styling and spacing, but the column count is a theme setting.

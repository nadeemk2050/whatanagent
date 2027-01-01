# Brand Lovers PK — URL Redirect Log & Prevention Rules

Store: `brandloversofficialpk.com` (`brandloversofficial.myshopify.com`)

## Prevention Rules (Binding for Every Future Product Edit)

1. **Never change a product handle** after it is indexed in Google or synced to Google Merchant Center. If a handle must change, create the 301 URL redirect the **same day** and refresh the Merchant feed.
2. **Never delete a product with traffic.** Set it to **Draft / Archive** only after a redirect plan (Class A → exact live product, Class B → closest collection, Class C → 404/410).
3. **Never redirect everything to the homepage.** Use one direct redirect per old path (no chains, no loops).
4. **Always log every redirect below** with date, old URL, new URL, reason, and live verification.

## Redirect Log

| Date | Old URL | New URL | Reason | Verified |
| --- | --- | --- | --- | --- |
| 2027-01-01 | `/collections/skin/products/advanced-clinicals-anti-aging-rescue-cream-bulgarian-rose-16-oz-454-gm` | `/products/advanced-clinicals-bulgarian-rose-anti-aging-rescue-cream-454-g` | Known Google Shopping 404 (`?srsltid=`); handle word order changed + old `/collections/skin` path | yes (301→200) |
| 2027-01-01 | `/products/advanced-clinicals-anti-aging-rescue-cream-bulgarian-rose-16-oz-454-gm` | `/products/advanced-clinicals-bulgarian-rose-anti-aging-rescue-cream-454-g` | Bare product path of known Google Shopping 404 (also returning 404) | yes (301→200) |
| 2027-01-01 | `/collections/all/products/cerave-moisturising-lotion-562-ml` | `/products/cera-ve-moisturizing-lotion-562-ml` | Google Page-1 #4 indexed URL returning 404 (UK vs US spelling) | yes (301→200) |
| 2027-01-01 | `/products/anua-10-niacinamide-10-txa-4-anua-niacinamide-10-txa-4-serum` | `/products/anua-10-niacinamide-10-txa-4-anua-niacinamide-10-txa-4-serum-30-ml` | Class A: exact same product (adds `-30-ml`) | exists→`/collections/all` |
| 2027-01-01 | `/products/olaplex-n-6-blond-smoother-leave-in-styling-treatment` | `/products/olaplex-n-6-blond-smoother-leave-in-styling-treatment-100ml` | Class A: exact same product (adds `-100ml`) | exists→`/collections/all` |
| 2027-01-01 | `/products/one-size-setting-spray` | `/products/one-size-setting-spray-143-ml` | Class A: exact same product (adds `-143-ml`) | exists→`/collections/all` |
| 2027-01-01 | `/products/panoxyl-acne-foaming-wash-for-face-body` | `/products/panoxyl-acne-foaming-wash-for-face-body-156-g` | Class A: exact same product (adds `-156-g`) | exists→`/collections/all` |
| 2027-01-01 | `/products/ofra-blush-mai-tai-liquid-to-baked-and-smoothing-blush` | `/products/ofra-blush-mai-tai-liquid-to-baked-and-smoothing-blush-10-g` | Class A: exact same product (adds `-10-g`) | exists→`/collections/all` |
| 2027-01-01 | `/products/ofra-blush-rose-ultra-pigmented-pressed-blush` | `/products/ofra-blush-rose-ultra-pigmented-pressed-blush-10-g` | Class A: exact same product (adds `-10-g`) | exists→`/collections/all` |
| 2027-01-01 | `/products/ofra-pro-palette-refillable-pro-palette-with-mirror` | `/products/ofra-pro-palette-refillable-pro-palette-with-mirror-34-ml` | Class A: exact same product (adds `-34-ml`) | exists→`/collections/all` |
| 2027-01-01 | `/products/nivea-crema-mani-3-in-1-anti-eta-q10` | `/products/nivea-crema-mani-3-in-1-anti-eta-q10-100-ml-hand-cream` | Class A: exact same product (adds `-100-ml-hand-cream`) | exists→`/collections/all` |
| 2027-01-01 | `/products/natasha-denona-bronze-cheek-palette-15g` | `/products/natasha-denona-bronze-cheek-face-glow-palette-15-g` | Class A: exact same 15g palette | exists→`/collections/all` |
| 2027-01-01 | `/products/natasha-denona-love-face-eyeshadow-cheek-essential-palette` | `/products/natasha-denona-love-face-palette-eye-cheek-essential-14-5-g` | Class A: exact same palette (adds `-14-5-g`) | exists→`/collections/all` |
| 2027-01-01 | `/products/laneige-besties-set-les-essentials` | `/products/laneige-besties-set-les-essentials-30g-10ml-20ml-10ml-3g` | Class A: exact same set (adds sizes) | exists→`/collections/all` |
| 2027-01-01 | `/products/e-l-f-halo-glow-blush-beauty-wand-berry-radiant-copy` | `/products/elf-halo-glow-beauty-wand-blush-cushion-tip-applicator-berry-radiant-10-ml` | Class A: exact same shade Berry Radiant | exists→`/collections/all` |
| 2027-01-01 | `/products/elf-glow-reviver-lip-oil-infused-with-apricot-oil-shade-money-mauve-7-6-ml-damage-box-1` | `/products/lf-glow-reviver-lip-oil-infused-with-apricot-oil-shade-money-mauve-7-6-ml` | Class A: exact same shade Money Mauve 7.6 ml | exists→`/collections/all` |

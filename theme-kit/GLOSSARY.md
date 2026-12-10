# Brand Lovers — Storefront Parts Glossary

The shared vocabulary for this store. When a request mentions one of these names
(for example “the marquee” or “the category cards”), it means exactly the part
listed here. Numbers match the labels used in the Theme Controller’s
**📚 Parts Help & Glossary** panel.

Aliases are listed at the bottom so different names for the same part are never
ambiguous.

---

## 1. Browser (Chrome) — not editable

| # | Part | What it is | Where it lives |
|---|------|------------|----------------|
| 1 | Tab strip / tab bar | Row of browser tabs; each has a favicon, title and close ×; + opens a new tab. | Chrome UI |
| 2 | Toolbar / address bar (omnibox) | Back, forward, reload, address bar, bookmark star, extensions, profile, ⋮ menu. | Chrome UI |
| 3 | Bookmarks bar | Saved shortcuts such as Gmail, YouTube, Maps. | Chrome UI |

---

## 2. Top of every page

| # | Part | What it is | Where it lives |
|---|------|------------|----------------|
| 4 | Announcement bar | Thin top strip: “CASH ON DELIVERY IN KARACHI · RS 299 SHIPPING ALL OVER PAKISTAN”. | `theme-kit/brandlovers-fast-header.liquid` → `bl_announcement_text` |
| 5 | Header | Logo, search, Account and the pink Bag/cart button with item count. | `brandlovers-fast-header.liquid` |
| 6 | Main menu / navigation bar | Best Sellers, Glow Recipe, Hot Deals, Makeup, Skincare, K-Beauty, Haircare, Body Care, Fragrances. | Header snippet + Shopify `main-menu` navigation |
| 7 | Promo bar / marquee | Pink “FLASH DEAL · …” strip below the menu. Different from the announcement bar (#4). | Theme section badge + secondary announcement |

---

## 3. Homepage

| # | Part | What it is | Where it lives |
|---|------|------------|----------------|
| 8 | Hero banners / promo tiles | Large promo cards near the top (“Free Gift Wrapping”, “Healthy Skin Everyday”). Up to four cards; inactive cards are published hidden. | Theme Controller → Section Headings → Hero promo cards (#8); `brandlovers-fast-theme.liquid` promo blocks (`heroBanners`) |
| 9 | Section heading (Shop By Category) | Title, subtitle and optional right-side link at the top of the category area. Same component family as #11. | Theme Controller → Section Headings → Shop by Category (#9); `category_title` / `category_subtitle` settings |
| 10 | Category cards / collection tiles | The row of category cards linking to collections. | Theme Controller → Category Details (`category-*` blocks) |
| 11 | Section header block | Reusable title + subtitle + right-side action link used by every section. | Theme Controller → Section Headings & Action Links (#9, #11); `.bl-fast-section-heading` |
| 12 | Category card (detail) | The whole clickable category tile (same element as #10). | Theme Controller → Category Details → `category-*` block |
| 12a | Category image | Square image/placeholder; falls back to the collection featured image. | Theme Controller → Category Details → Category image URL (`image_url` / collection image) |
| 12b | Category name | Bold label: Skincare, Makeup, Haircare… | Theme Controller → Category Details → Category name (`title`) |
| 12c | Category sublabel | Small “Collection” text. | Theme Controller → Category Details → Category sublabel (`subtitle`) |
| 13 | Placeholder / coming soon card | Category tile with no image/collection yet. | Block titled “coming soon” |
| 14 | Section action link | “View all”, “Shop collection”, “See offers”. | Theme Controller → Section Headings → Action label / Action URL; anchor in `.bl-fast-section-heading` |
| 15 | Product grid | Row/wrap of product cards, four columns on desktop. | `.bl-fast-products` |
| 16 | Product card / product tile | Image + name + price + Add to Cart. | `theme-kit/bl-product-card.liquid` |
| 17 | Hot Deals section | “Hot Deals” heading, “Limited-time offers”, “See offers” and its product grid. | `hot_*` section settings |
| 18 | Section background band | Light pink tint behind a section (e.g. Hot Deals). Purely visual. | Section/CSS background |

---

## 4. Footer

| # | Part | What it is | Where it lives |
|---|------|------------|----------------|
| 19 | Footer | The whole bottom area of the site. | Shopify global footer section |
| 20 | Footer brand block | BL logo + “100% Original Imported Beauty Products, Delivered Across Pakistan”. | Footer settings |
| 21 | Social icons row | Facebook, Instagram, WhatsApp. | Footer social links |
| 22 | Footer menu columns | Help & Information, Useful Links, Categories. | Footer navigation menus |
| 23 | Footer column heading | Underlined column titles. | Menu title |
| 24 | Footer links | Return & Exchange Policy, Shipping Policy, About Us, Eyes, Lips… | Menu items |
| 25 | Footer bottom bar / copyright | Strip below the columns, normally the copyright line. | Footer settings |

---

## 5. Cart drawer

| # | Part | What it is | Where it lives |
|---|------|------------|----------------|
| 26 | Cart drawer / side cart / mini cart | Slide-out “BrandLovers Bag” panel. | `brandlovers-fast-header.liquid` (`data-bl-bag-*`) |
| 27 | Cart drawer header | “BrandLovers Bag”, “2 items”, “100% Authentic”. | Header snippet |
| 28 | Close button (×) | Round × at the top right of the drawer. | Header snippet |
| 29 | Cart line item / cart row | One product inside the bag. | Header snippet |
| 29a | Product thumbnail | Small product image in the row. | Header snippet |
| 29b | Product title | Product name. | Header snippet |
| 29c | Price | Line price under the title. | Header snippet |
| 29d | Quantity stepper | − 1 + quantity control. | Header snippet |
| 29e | Remove line item (×) | Small × that deletes the row. | Header snippet |
| 30 | Cart summary block | Subtotal / Shipping / Total rows. | Header snippet |
| 31 | Proceed to Checkout button | Pink button that opens Shopify checkout. | Header snippet |
| 32 | Cart note / shipping disclaimer | “Flat Rs. 299 shipping per order · taxes calculated at checkout”. | Header snippet |

---

## 6. Shopify checkout

The checkout is Shopify’s own page, not the theme. Only branding, payment
methods and shipping rates apply here.

| # | Part | What it is | Where it lives |
|---|------|------------|----------------|
| 33 | Checkout page | Shopify one-page checkout. | Shopify checkout |
| 34 | Checkout header / progress indicator | Top strip with cart icon and step progress. | Shopify checkout |
| 35 | Contact section | Email/phone field + Sign in link. | Shopify checkout |
| 36 | Delivery section / shipping address form | Name, country, address, apartment, city, postal code, phone. | Shopify checkout |
| 37 | Form field / input | Any individual input or dropdown. | Shopify checkout |
| 38 | Checkbox / marketing opt-in | Email/news/text opt-ins. | Shopify checkout |
| 39 | Shipping method section | “Flat Shipping (Rs. 299)” radio option. | Shopify delivery profiles (Theme Controller → Shipping Policy Edit) |
| 40 | Order summary column | Right-hand panel with products, discount and totals. | Shopify checkout |
| 41 | Order summary line item | Thumbnail + quantity badge + title + price. | Shopify checkout |
| 42 | Discount code field + Apply button | Promo code row. | Shopify checkout |
| 43 | Totals block | Subtotal · 2 items / Shipping / Total (PKR). | Shopify checkout |
| 44 | Payment section | Payment heading, security note, payment choices. | Shopify checkout |
| 45 | Payment method option | Cash on Delivery (COD) and its description. | Shopify payment settings |
| 46 | Security note | “All transactions are secure and encrypted.” | Shopify checkout |
| 47 | Billing address section | Same as shipping / different billing address. | Shopify checkout |
| 48 | Complete order button | Final blue place-order button. | Shopify checkout |
| 49 | Checkout footer / copyright | “All rights reserved brand lovers official”. | Shopify checkout branding |

---

## 7. Collection page

| # | Part | What it is | Where it lives |
|---|------|------------|----------------|
| 50 | Collection page / collection template | Full listing page, e.g. `/collections/best-selling-products`. | `theme-kit/brandlovers-collection.liquid` + `templates/collection.json` |
| 51 | Collection hero / collection banner | Large banner at the top (image or gradient placeholder). | Collection section hero |
| 52 | Breadcrumb | “Home / Best Selling Products”. | `.bl-collection-breadcrumb` |
| 53 | Collection title (H1) | Collection name. | Shopify collection title |
| 54 | Collection description | Optional intro text under the title. | Shopify collection description |
| 55 | Product count badge | “567 products” pill. | `collection.products_count` |
| 56 | Collection toolbar | Row holding Filter button and Sort control. | `.bl-collection-toolbar` |
| 57 | Sort control / sort dropdown | “Sort” + “Best selling”; reloads in the chosen order. | `.bl-collection-sort` |
| 58 | Filter button | Mobile “Filter” button that opens the filter sheet. | `.bl-collection-filter-button` |
| 59 | Filter sidebar / filter panel | Left filter column or mobile bottom sheet. | `.bl-collection-filters` |
| 60 | Filter group | Collapsible blocks: Availability, Price. | `collection.filters` |
| 61 | Filter option + count | Checkbox row with result count (“In stock 558”). | Filter values |
| 62 | Price filter | Min / Max inputs + Apply price. | Price range filter |
| 63 | Collection product grid | Four-column product grid. | `.bl-collection-grid` |
| 64 | Product card | Same card as #16, on the collection page. | `bl-product-card.liquid` |
| 65 | Pagination / pager | Page controls below the grid. | `{% paginate %}` |
| 66 | Page number button | 2, 3, 24… | Pagination parts |
| 67 | Active page | Filled pink current page number. | `.bl-collection-pagination .active` |
| 68 | Pagination ellipsis | “…” hiding skipped pages. | Pagination parts |
| 69 | Next-page arrow | → link. | `paginate.next` |
| 70 | Previous-page arrow | ← link (not on page 1). | `paginate.previous` |
| 71 | Empty state | “No products found” + shop-all link. | `.bl-collection-empty` |

---

## Common aliases

| You might say | It means |
|---------------|----------|
| Top bar / announcement | #4 Announcement bar |
| Navbar / menu / navigation | #6 Main menu |
| Marquee / promo strip / flash bar | #7 Promo bar (not #4) |
| Hero / banner / slider | #8 Hero banners |
| Category grid / collection tiles | #10 Category cards |
| View-all link / section CTA | #14 Section action link |
| Bag / mini cart / side cart | #26 Cart drawer |
| Cart row / product row | #29 Cart line item |
| Checkout summary / right panel | #40 Order summary |
| Shipping option / shipping rate | #39 Shipping method |
| COD option | #45 Payment method option |
| Pager | #65 Pagination |

---

## Where to change things

- **Homepage sections** (#8–#18): `theme-kit/brandlovers-fast-theme.liquid`, plus the Theme Controller panels (Section Headings & Action Links, Hero promo cards, Category Details, Shipping Policy Edit).
- **Header, announcement, menu, cart drawer** (#4–#7, #26–#32): `theme-kit/brandlovers-fast-header.liquid`.
- **Footer** (#19–#25): Shopify theme footer section and navigation menus.
- **Checkout** (#33–#49): Shopify checkout settings, payment settings and delivery profiles — not theme code.
- **Collection page** (#50–#71): `theme-kit/brandlovers-collection.liquid` and the Shopify collection template.

# Image policy — cosmetics storefront

The store must never publish an image we do not have the right to use. This file is the rule;
`product_images.source_kind` and `license_status` are the enforcement.

## Allowed in production

| `source_kind` | Where it comes from | Notes |
|---|---|---|
| `own_photo` | Your phone/camera, shot in your own light | Best for SEO + trust; also the only way to show your actual stock/packaging |
| `brand_kit` | The brand's official retailer/asset pack (email your distributor manager) | Normal and expected for authorised resellers — ask for "e-commerce image pack, white background, 2000px" |
| `supplier` | Your importer/wholesaler's product images | Keep the letter/WhatsApp permission on file |

## Dev only — must be replaced before launch

| `source_kind` | What it is | Rule |
|---|---|---|
| `placeholder` | An image pulled from a public retailer page so pages look real while you build | `license_status = 'replace_before_launch'`, stored with `storage_key = 'PENDING/...'` |

While `storage_key` starts with `PENDING/`, the renderer may serve `source_url` directly so you can
see a page. The publish gate below forbids active products with pending media.

## Never

- A competitor's **edited** image: watermarked, re-coloured, or with their logo/price overlay.
- Hotlinking someone else's CDN in production (it breaks, and it advertises their store).
- Scraping Google Images / Pinterest into the catalogue.
- Brand imagery for a brand you are not authorised to sell (it triggers IP complaints — the exact
  failure mode the Highfy disclaimer exists to manage).

## Publish gate (run before every launch or bulk publish)

```sql
select p.slug, i.source_kind, i.license_status, i.storage_key
from products p
join product_images i on i.product_id = p.id
where p.status = 'active'
  and (i.source_kind = 'placeholder'
       or i.license_status <> 'cleared'
       or i.storage_key like 'PENDING/%');
```

Zero rows = safe. Any row = that product is not publishable yet.

## Practical order of work

1. **Batch 1 (now):** placeholders with provenance recorded, so the catalogue can be built.
2. **Batch 2:** email each brand's distributor manager for the asset pack (one email, 8 brands).
3. **Batch 3:** photograph the top 50 movers yourself — packaging, texture swatch, size in hand.
4. Only then flip `status = 'active'`.

## Request template (copy/paste to each brand)

> Subject: E-commerce image pack — authorised reseller (Pakistan)
>
> We are an authorised reseller of [BRAND] in Pakistan (stockist of [X] SKUs) and are launching our
> own storefront. Could you share the official e-commerce image pack — white background, minimum
> 2000 px, plus any shade/finish lifestyle shots — and confirm we may use it on our website and in
> Meta/Google product feeds?

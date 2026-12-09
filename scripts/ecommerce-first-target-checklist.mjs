export const ECOMMERCE_FIRST_TARGET_CHECKLIST = [
  {
    id: "gsc-property",
    label: "Verify Search Console domain property",
    action: "Add a domain property, verify it by DNS, add the indexing service account as Owner, and submit sitemap.xml.",
  },
  {
    id: "ga4-property",
    label: "Create and link GA4",
    action: "Create the Brand/market property, add the web data stream, install G-{measurement-id}, add the service account as Viewer, and link it to Search Console.",
  },
  {
    id: "merchant-center",
    label: "Configure Merchant Center access",
    action: "Add the indexing service account as Admin and enable the Content API for Shopping.",
  },
  {
    id: "meta-pixel",
    label: "Install Meta Pixel",
    action: "Prefer Shopify Customer Events/Web Pixel Manager. Discover and verify the existing pixel ID before adding a duplicate.",
  },
  {
    id: "structured-data",
    label: "Install Organization and Product structured data",
    action: "Add Organization and WebSite on every page, plus Product, Offer, availability, SKU/GTIN and BreadcrumbList on product pages.",
  },
  {
    id: "storefront-basics",
    label: "Verify storefront basics",
    action: "Confirm primary domain and WWW redirect, HTTPS, robots.txt, sitemap, canonical tags, title, meta description and Hreflang where applicable.",
  },
  {
    id: "catalogue-readiness",
    label: "Check commerce catalogue",
    action: "Verify active/published products, prices, stock, variants, images, descriptions, SEO titles and collection metadata.",
  },
];

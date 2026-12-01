// Render the 15 scrap product pages to HTML + structured data.
//
// The layout is deliberately plain and fast: no framework, no webfont, no tracking.
// It is a reference page for a technical buyer, so the priorities are readable
// specification tables, real internal links, and machine-readable schema.

import { SITE, COMMON, PRODUCTS, LINK_MAP } from './content.mjs';

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

const bySlug = new Map(PRODUCTS.map((p) => [p.slug, p]));

// Generate the "what to check" bullets from the product's own specification rows so
// the advice is specific to the grade rather than boilerplate.
function checksFor(p) {
  const rows = p.specs.map(([k]) => k);
  const pick = (re) => rows.find((r) => re.test(r));
  const out = [];

  const contam = pick(/contamination|pvc content|fittings|gaskets|reinforcement|attach/i);
  if (contam) out.push([
    `Declare ${contam.toLowerCase()} before the offer, not after`,
    `This row decides whether the lot reaches the end use you have in mind. An undeclared `
    + `figure changes both the price and which buyers can use the material at all.`
  ]);

  const form = pick(/^form$/i);
  if (form) out.push([
    'Confirm the physical form against your processing equipment',
    `The form a lot ships in changes your handling cost more than the material does. Verify `
    + `it against what your granulator, washer or furnace can accept without extra preparation.`
  ]);

  const moisture = pick(/moisture|odour/i);
  if (moisture) out.push([
    'Measure moisture and odour on a sample, not from a description',
    `Both are cheap to measure and expensive to get wrong. Moisture is weight you pay `
    + `freight on; odour can close off an end market even when every other number is fine.`
  ]);

  if (!out.length) {
    out.push([
      'Define the acceptance criteria in writing before loading',
      'A specification that is not written into the offer is not a specification. Put the '
      + 'limits you care about on the contract.'
    ]);
  }
  return out.slice(0, 3);
}

function siblingLinks(p) {
  const slugs = LINK_MAP[p.slug] || [];
  return slugs.map((s) => bySlug.get(s)).filter(Boolean);
}

function renderProductSchema(p) {
  // Product schema with no fabricated price: scrap is quoted per lot, so an offer
  // without a price is the honest representation.
  return {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: p.name,
    description: p.metaDescription,
    category: 'Recycled plastic and metal scrap',
    material: p.polymer,
    url: `${SITE.baseUrl}/${p.slug}/`,
    brand: { '@type': 'Brand', name: SITE.brand },
    manufacturer: {
      '@type': 'Organization',
      name: SITE.legalName,
      address: {
        '@type': 'PostalAddress',
        addressLocality: SITE.city,
        addressCountry: SITE.countryCode
      }
    },
    offers: {
      '@type': 'Offer',
      availability: 'https://schema.org/InStock',
      priceCurrency: 'USD',
      priceSpecification: {
        '@type': 'PriceSpecification',
        description: 'Quoted per lot against the inspected specification'
      },
      seller: { '@type': 'Organization', name: SITE.legalName }
    }
  };
}

function renderFaqSchema(p) {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: p.faqs.map(([q, a]) => ({
      '@type': 'Question',
      name: q,
      acceptedAnswer: { '@type': 'Answer', text: a }
    }))
  };
}

function renderBreadcrumbSchema(p) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE.baseUrl}/` },
      { '@type': 'ListItem', position: 2, name: 'Scrap grades', item: `${SITE.baseUrl}/grades/` },
      { '@type': 'ListItem', position: 3, name: p.name, item: `${SITE.baseUrl}/${p.slug}/` }
    ]
  };
}

export function renderPage(p) {
  const siblings = siblingLinks(p);
  const checks = checksFor(p);

  const faqHtml = p.faqs.map(([q, a]) => `
      <details class="faq">
        <summary>${esc(q)}</summary>
        <p>${esc(a)}</p>
      </details>`).join('');

  const specRows = p.specs.map(([k, v]) => `
          <tr><th scope="row">${esc(k)}</th><td>${esc(v)}</td></tr>`).join('');

  const appItems = p.applications.map((a) => `<li>${esc(a)}</li>`).join('');

  const checkItems = checks.map(([t, d]) => `<li><strong>${esc(t)}.</strong> ${esc(d)}</li>`).join('');

  const linkItems = siblings.map((s) =>
    `<li><a href="/${s.slug}/">${esc(s.name)}</a> — ${esc(s.metaDescription.split('.')[0])}.</li>`
  ).join('');

  const body = `
    <nav class="crumbs" aria-label="Breadcrumb">
      <a href="/">Home</a> <span aria-hidden="true">›</span>
      <a href="/grades/">Scrap grades</a> <span aria-hidden="true">›</span>
      <span aria-current="page">${esc(p.name)}</span>
    </nav>

    <h1>${esc(p.h1)}</h1>
    <p class="lede">${esc(p.metaDescription)}</p>

    ${p.intro.map((t) => `<p>${esc(t)}</p>`).join('\n    ')}

    <h2>Specification at a glance</h2>
    <div class="tablewrap">
      <table>
        <caption>Typical specification — ${esc(p.name)}</caption>
        <tbody>${specRows}
        </tbody>
      </table>
    </div>
    <p class="note">${esc(COMMON.specDisclaimer)}</p>

    <h2>Where this grade is used</h2>
    <p>${esc(p.name)} suits processors whose equipment and product decide which
      specification rows matter most. Usual end uses:</p>
    <ul class="apps">${appItems}</ul>

    <h2>What to check before you buy</h2>
    <ul class="checks">${checkItems}</ul>

    <h2>Buying ${esc(p.name)} in Oman</h2>
    <p>${esc(SITE.legalName)} handles ${esc(p.name)} within its plastic scrap in Oman and
      metal scrap range. Material is collected across Muscat, Barka, Sohar, Al Batinah and
      Salalah, and is available for local delivery inside Oman or for export to the GCC and
      worldwide.</p>

    <h2>Inspection, sampling and shipping</h2>
    <p>${esc(COMMON.samplePolicy)} Loading is arranged from ${SITE.ports.map(esc).join(' or ')},
      with ${SITE.incoterms.map(esc).join(', ')} terms available depending on destination.
      ${esc(COMMON.paymentNote)}</p>
    <p>${esc(SITE.legalName)} trades under ${esc(SITE.cr)} and has operated from
      ${esc(SITE.city)}, ${esc(SITE.country)} since ${SITE.established}. Local collection is
      available across Oman, and export is handled through the ports above.</p>

    <h2>Frequently asked questions</h2>
    <div class="faqs">${faqHtml}
    </div>

    <h2>Related scrap grades</h2>
    <ul class="related">${linkItems}</ul>

    <div class="cta">
      <h2>Request a specification sheet</h2>
      <p>Send the grade, the volume and the destination port, and you will get a written
        offer with the inspected specification for the lot.</p>
      <p class="cta-links">
        <a class="btn" href="https://wa.me/${SITE.whatsappRaw}">WhatsApp ${esc(SITE.whatsapp)}</a>
        <a class="btn ghost" href="tel:${SITE.phoneRaw}">Call ${esc(SITE.phone)}</a>
        <a class="btn ghost" href="mailto:${SITE.email}">${esc(SITE.email)}</a>
      </p>
      <p class="fine">Full company profile and local trading pages:
        <a href="${SITE.mainSite}">${SITE.mainSite.replace(/^https?:\/\//, '')}</a>. Current
        available lots: <a href="${SITE.marketSite}">market.arabianpolyplast.com</a>.</p>
    </div>`;

  const schemaBlocks = [renderProductSchema(p), renderFaqSchema(p), renderBreadcrumbSchema(p)];

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(p.seoTitle)}</title>
<meta name="description" content="${esc(p.metaDescription)}">
<link rel="canonical" href="${SITE.baseUrl}/${p.slug}/">
<meta property="og:type" content="article">
<meta property="og:title" content="${esc(p.seoTitle)}">
<meta property="og:description" content="${esc(p.metaDescription)}">
<meta property="og:url" content="${SITE.baseUrl}/${p.slug}/">
<meta name="twitter:card" content="summary">
<style>
${STYLES}
</style>
${schemaBlocks.map((s) => `<script type="application/ld+json">${JSON.stringify(s)}</script>`).join('\n')}
</head>
<body>
<header class="top">
  <a class="brand" href="/">${esc(SITE.brand)}</a>
  <nav><a href="/grades/">Grades</a><a href="${SITE.marketSite}">Market</a><a href="${SITE.mainSite}">Main site</a></nav>
</header>
<main>
${body}
</main>
<footer class="foot">
  <p>${esc(SITE.legalName)} · ${esc(SITE.cr)} · ${esc(SITE.city)}, ${esc(SITE.country)}</p>
  <p><a href="tel:${SITE.phoneRaw}">${esc(SITE.phone)}</a> ·
     <a href="https://wa.me/${SITE.whatsappRaw}">WhatsApp ${esc(SITE.whatsapp)}</a> ·
     <a href="mailto:${SITE.email}">${esc(SITE.email)}</a></p>
</footer>
</body>
</html>`;

  // Word count of the page's own prose. The breadcrumb, CTA block and footer are
  // identical on all 15 pages, so they are excluded: the requirement is 600–900 words
  // of unique material, and counting shared boilerplate would misreport it.
  const unique = body
    .replace(/<nav class="crumbs"[\s\S]*?<\/nav>/i, ' ')
    .replace(/<div class="cta">[\s\S]*?<\/div>/i, ' ');
  const countWords = (s) => {
    const text = s
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&[a-z]+;/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return text ? text.split(' ').length : 0;
  };
  const wordCount = countWords(unique);
  const totalWordCount = countWords(body);

  return {
    slug: p.slug,
    name: p.name,
    seoTitle: p.seoTitle,
    seoTitleLength: p.seoTitle.length,
    metaDescription: p.metaDescription,
    metaDescriptionLength: p.metaDescription.length,
    html,
    wordCount,
    totalWordCount,
    schema: schemaBlocks
  };
}

const STYLES = `
:root{--ink:#12181f;--muted:#5a6570;--line:#e2e6ea;--brand:${SITE.themeColour};--bg:#fff}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.65 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif}
main{max-width:820px;margin:0 auto;padding:24px 18px 64px}
a{color:var(--brand)}
h1{font-size:clamp(1.5rem,4vw,2.1rem);line-height:1.2;margin:.6em 0 .4em}
h2{font-size:1.15rem;margin:2em 0 .5em;padding-bottom:.25em;border-bottom:1px solid var(--line)}
.lede{font-size:1.05rem;color:var(--muted);margin:0 0 1.2em}
.crumbs{font-size:.82rem;color:var(--muted);padding:6px 0}
.crumbs a{color:var(--muted);text-decoration:none}
.tablewrap{overflow-x:auto;margin:1em 0}
table{border-collapse:collapse;width:100%;font-size:.92rem}
caption{text-align:left;font-size:.8rem;color:var(--muted);padding-bottom:6px}
th,td{border:1px solid var(--line);padding:8px 10px;vertical-align:top;text-align:left}
th{background:#f7f9fa;font-weight:600;width:38%}
.note{font-size:.82rem;color:var(--muted);border-left:3px solid var(--line);padding-left:12px}
ul.apps,ul.checks,ul.related{padding-left:1.15em}
ul.apps li,ul.checks li,ul.related li{margin:.4em 0}
.faq{border:1px solid var(--line);border-radius:10px;padding:0;margin:.6em 0;background:#fff}
.faq summary{cursor:pointer;padding:12px 14px;font-weight:600;list-style:none}
.faq summary::-webkit-details-marker{display:none}
.faq summary::after{content:"+";float:right;font-weight:400;color:var(--muted)}
.faq[open] summary::after{content:"–"}
.faq p{margin:0;padding:0 14px 14px;color:#2a333c}
.cta{margin-top:2.5em;padding:20px;border:1px solid var(--line);border-radius:12px;background:#f8fbfa}
.cta h2{margin-top:0;border:0}
.cta-links{display:flex;flex-wrap:wrap;gap:10px;margin:1em 0 .6em}
.btn{display:inline-block;padding:10px 16px;border-radius:999px;background:var(--brand);color:#fff;text-decoration:none;font-size:.9rem;font-weight:600}
.btn.ghost{background:#fff;color:var(--brand);border:1.5px solid var(--brand)}
.fine{font-size:.82rem;color:var(--muted);margin-bottom:0}
.top{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:12px 18px;border-bottom:1px solid var(--line);position:sticky;top:0;background:#fff;z-index:5}
.brand{font-weight:700;text-decoration:none;color:var(--ink)}
.top nav a{margin-left:14px;font-size:.88rem;text-decoration:none}
.foot{border-top:1px solid var(--line);padding:18px;text-align:center;font-size:.82rem;color:var(--muted)}
@media(max-width:520px){th{width:44%}}
`;

export { bySlug };

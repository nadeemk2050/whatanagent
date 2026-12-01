// Publish the 15 scrap pages to WordPress over the REST API.
//
// READ-ONLY BY DEFAULT. Nothing is created until you pass --apply.
//
//   node scripts/wp-publish-hdpe.mjs                 # dry run: test the connection and list what would change
//   node scripts/wp-publish-hdpe.mjs --apply         # create / update the pages
//   node scripts/wp-publish-hdpe.mjs --apply --menu  # also build the navigation menu
//
// Credentials come from the environment, never from the repo:
//   WP_BASE_URL          https://hdpe.arabianpolyplast.com
//   WP_USER              your WordPress username
//   WP_APP_PASSWORD      the 24-character application password
//   WP_SEO_PLUGIN        rankmath | yoast | none        (optional, auto-detected)
//
// Pages are matched by slug, but applying overwrites their content and resets the
// front page. Review and back up any existing edits before running with --apply.

import { PRODUCTS, SITE } from '../hdpe-pages/content.mjs';
import { renderPage } from '../hdpe-pages/render.mjs';

const APPLY = process.argv.includes('--apply');
const BUILD_MENU = process.argv.includes('--menu');

const BASE = String(process.env.WP_BASE_URL || SITE.baseUrl).replace(/\/+$/, '');
const USER = String(process.env.WP_USER || '').trim();
const PASS = String(process.env.WP_APP_PASSWORD || '').trim().replace(/\s+/g, '');
const SEO = String(process.env.WP_SEO_PLUGIN || '').trim().toLowerCase();
// 'publish' by default. Use 'draft' to stage the pages before DNS exists, so nothing
// is publicly crawlable at the temporary Hostinger hostname.
const STATUS = String(process.env.WP_STATUS || 'publish').trim().toLowerCase();

if (!USER || !PASS) {
  console.error('WP_USER and WP_APP_PASSWORD must be set in the environment.');
  console.error('Create one at: WP Admin -> Users -> Profile -> Application Passwords.');
  process.exit(1);
}

const auth = 'Basic ' + Buffer.from(`${USER}:${PASS}`).toString('base64');

async function wp(pathname, { method = 'GET', body } = {}) {
  const res = await fetch(`${BASE}/wp-json${pathname}`, {
    method,
    headers: {
      Authorization: auth,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': 'WhatAnAgent/1.0'
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON error page */ }
  if (!res.ok) {
    const msg = (json && (json.message || json.code)) || text.slice(0, 300);
    throw new Error(`${method} ${pathname} -> ${res.status}: ${msg}`);
  }
  return json;
}

// Which SEO plugin is installed decides the meta key names. Detected, not assumed.
async function detectSeoPlugin() {
  if (SEO) return SEO;
  try {
    const plugins = await wp('/wp/v2/plugins');
    if (Array.isArray(plugins)) {
      if (plugins.some((p) => /seo-by-rank-math|rank-math/i.test(String(p.plugin)))) return 'rankmath';
      if (plugins.some((p) => /wordpress-seo|yoast/i.test(String(p.plugin)))) return 'yoast';
    }
  } catch { /* plugin listing often needs extra capability; fall through */ }
  // Fall back to probing the namespace each plugin registers.
  try { await wp('/rankmath/v1'); return 'rankmath'; } catch { /* not rank math */ }
  try { await wp('/yoast/v1'); return 'yoast'; } catch { /* not yoast */ }
  return 'none';
}

function seoMeta(plugin, page) {
  if (plugin === 'rankmath') {
    return {
      rank_math_title: page.seoTitle,
      rank_math_description: page.metaDescription,
      rank_math_focus_keyword: page.name
    };
  }
  if (plugin === 'yoast') {
    return { _yoast_wpseo_title: page.seoTitle, _yoast_wpseo_metadesc: page.metaDescription };
  }
  return {};
}

async function findPageBySlug(slug) {
  const found = await wp(`/wp/v2/pages?slug=${encodeURIComponent(slug)}&status=any&per_page=1`);
  return Array.isArray(found) && found.length ? found[0] : null;
}

(async () => {
  console.log(`Base URL : ${BASE}`);
  console.log(`Mode     : ${APPLY ? 'APPLY (writes)' : 'DRY RUN (no writes)'}`);
  console.log(`Status   : ${STATUS}`);
  console.log('');

  // ── 1. prove the connection and the identity behind it ────────────────────
  let me;
  try {
    me = await wp('/wp/v2/users/me?context=edit');
  } catch (err) {
    console.error(`Cannot authenticate against the WordPress REST API.\n  ${err.message}`);
    console.error('\nCheck, in this order:');
    console.error('  1. The subdomain resolves and WordPress is not in "Coming Soon" mode.');
    console.error('  2. WP_BASE_URL is https with no trailing slash.');
    console.error('  3. The application password has no spaces (or is quoted).');
    console.error('  4. The user has the Editor or Administrator role.');
    process.exit(1);
  }
  console.log(`Authenticated as: ${me.name || me.slug} (id ${me.id})`);
  const caps = me.capabilities || {};
  console.log(`Can publish pages: ${caps.publish_pages ? 'yes' : 'NO'}`);
  console.log(`Can edit pages   : ${caps.edit_pages ? 'yes' : 'NO'}`);
  if (!caps.publish_pages) {
    console.error('\nThis user cannot publish pages. Use an Administrator or Editor account.');
    process.exit(1);
  }

  const plugin = await detectSeoPlugin();
  console.log(`SEO plugin: ${plugin}${plugin === 'none' ? ' (page titles/descriptions will not be set by REST)' : ''}`);

  const themeCheck = await wp('/');
  console.log(`Site name: ${themeCheck.name || '(unset)'} — ${themeCheck.description || '(no tagline)'}`);
  console.log('');

  // ── 2. plan ───────────────────────────────────────────────────────────────
  const rendered = PRODUCTS.map((p) => ({ product: p, page: renderPage(p) }));

  const plan = [];
  for (const { product, page } of rendered) {
    const existing = await findPageBySlug(product.slug);
    plan.push({ product, page, existing });
  }

  const toCreate = plan.filter((x) => !x.existing);
  const toUpdate = plan.filter((x) => x.existing);

  console.log(`Pages already present : ${toUpdate.length}`);
  console.log(`Pages to create       : ${toCreate.length}`);
  console.log('');
  for (const x of plan) {
    const state = x.existing ? `update id ${x.existing.id}` : 'create';
    console.log(`  ${x.product.slug.padEnd(22)} ${String(x.page.wordCount).padStart(4)} words  ${state}`);
  }

  if (!APPLY) {
    console.log('\nDry run only. Re-run with --apply to write these pages.');
    return;
  }

  // ── 3. write ──────────────────────────────────────────────────────────────
  console.log('\nWriting pages…');
  const ids = {};
  let ok = 0, failed = 0;

  for (const { product, page, existing } of plan) {
    // The Hostinger AI theme is a block theme: it renders the page title as <h1>.
    // Emitting our own <h1> as well would give two H1s on one page, so the in-page
    // heading and breadcrumb are dropped here and the page title carries the heading.
    const bodyHtml = page.html
      .split('<main>')[1].split('</main>')[0]
      .replace(/<nav class="crumbs"[\s\S]*?<\/nav>/i, '')
      .replace(/<h1>[\s\S]*?<\/h1>/i, '')
      .trim();

    // The WordPress page has no visible breadcrumb, so do not publish the standalone
    // preview's breadcrumb schema or its /grades/ link on the live site.
    const schemaHtml = page.schema
      .filter((s) => s['@type'] !== 'BreadcrumbList')
      .map((s) => `<script type="application/ld+json">${JSON.stringify(s)}</script>`)
      .join('\n');

    const payload = {
      slug: product.slug,
      // Rank Math (and WordPress core) ignore rank_math_* over REST, so the two fields
      // that actually drive output are used instead: the page title becomes the
      // document title, and the excerpt becomes the meta description.
      title: page.seoTitle,
      excerpt: page.metaDescription,
      content: `${bodyHtml}\n${schemaHtml}`,
      status: STATUS,
      comment_status: 'closed',
      ping_status: 'closed',
      meta: seoMeta(plugin, page)
    };
    try {
      const saved = existing
        ? await wp(`/wp/v2/pages/${existing.id}`, { method: 'POST', body: payload })
        : await wp('/wp/v2/pages', { method: 'POST', body: payload });
      ids[product.slug] = saved.id;
      ok++;
      console.log(`  ${existing ? 'updated' : 'created'} ${product.slug} -> id ${saved.id}  ${saved.link || ''}`);
      if (payload.meta && Object.keys(payload.meta).length === 0) {
        // nothing to do; meta empty because plugin is none
      } else if (!saved.meta || Object.keys(saved.meta).length === 0) {
        console.log(`    note: meta did not persist — the SEO plugin may not expose these keys over REST`);
      }
    } catch (err) {
      failed++;
      console.log(`  FAILED ${product.slug}: ${String(err.message).slice(0, 250)}`);
    }
  }

  console.log(`\nPages: ${ok} written, ${failed} failed`);
  if (failed) {
    console.error('Investigate before running again; applying overwrites existing page content.');
    process.exitCode = 1;
    return;
  }

  // ── the grades landing page ───────────────────────────────────────────────
  // The default WordPress front page is the blog index, which gives a vague title
  // and no internal links to the 15 pages. This index targets "plastic scrap in
  // Oman" and links to every grade, passing equity downwards.
  console.log('\nBuilding the grades landing page…');
  try {
    const cards = PRODUCTS.map((p) =>
      `<li><a href="/${p.slug}/"><strong>${p.name} in Oman</strong></a> — `
      + `${p.metaDescription.split('. ')[0].replace(/[.]+$/, '')}.</li>`
    ).join('\n');

    const intro = `Plastic scrap in Oman and metal scrap from ${SITE.city}: PET, HDPE, LDPE, `
      + `PC, PVC, UPVC and PP, plus aluminium and ferrous scrap. Each grade page below states `
      + `how the grade is defined, what the specification figures mean, and what to check `
      + `before buying a container.`;

    const closing = `<h2>Enquire about availability</h2>
<p>Contact us to discuss current availability, specifications, collection and delivery.</p>
<p><a href="${SITE.mainSite}">Company profile and local trading pages</a> ·
   <a href="${SITE.marketSite}">current available lots</a> ·
   <a href="https://wa.me/${SITE.whatsappRaw}">WhatsApp ${SITE.whatsapp}</a></p>`;

    const itemList = {
      '@context': 'https://schema.org',
      '@type': 'ItemList',
      name: 'Plastic and metal scrap grades in Oman',
      numberOfItems: PRODUCTS.length,
      itemListElement: PRODUCTS.map((p, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        name: p.name,
        url: `${SITE.baseUrl}/${p.slug}/`
      }))
    };

    const content = `<h1>Plastic Scrap in Oman: 15 Material Grades</h1>\n`
      + `<p>${intro}</p>\n<ul>\n${cards}\n</ul>\n${closing}\n`
      + `<script type="application/ld+json">${JSON.stringify(itemList)}</script>`;

    const payload = {
      slug: 'scrap-grades',
      title: 'Plastic Scrap in Oman — 15 Material Grades',
      // Kept under 155 characters: Rank Math uses this as the meta description.
      excerpt: 'Explore plastic scrap in Oman, including PET, HDPE, LDPE, PC, PVC and PP, '
        + 'plus aluminium and steel scrap specifications.',
      content,
      status: STATUS,
      comment_status: 'closed',
      ping_status: 'closed'
    };

    const existingIdx = await findPageBySlug('scrap-grades');
    const savedIdx = existingIdx
      ? await wp(`/wp/v2/pages/${existingIdx.id}`, { method: 'POST', body: payload })
      : await wp('/wp/v2/pages', { method: 'POST', body: payload });
    console.log(`  ${existingIdx ? 'updated' : 'created'} /scrap-grades/ -> id ${savedIdx.id}`);

    // Point the front page at it, which also replaces the vague blog-index title.
    const setFront = await wp('/wp/v2/settings', {
      method: 'POST',
      body: { show_on_front: 'page', page_on_front: savedIdx.id }
    });
    if (setFront.show_on_front !== 'page' || Number(setFront.page_on_front) !== savedIdx.id) {
      throw new Error('WordPress did not confirm the requested front page.');
    }
    console.log(`  front page set to /scrap-grades/ (show_on_front=${setFront.show_on_front})`);
  } catch (err) {
    console.error(`  landing page failed: ${String(err.message).slice(0, 200)}`);
    process.exitCode = 1;
    return;
  }

  // ── optional menu ──────────────────────────────────────────────────────
  if (BUILD_MENU) {
    console.log('\nBuilding navigation menu…');
    try {
      const menu = await wp('/wp/v2/menus', {
        method: 'POST',
        body: { name: 'Scrap grades', slug: 'scrap-grades' }
      }).catch(async (err) => {
        // A menu with this slug already exists — find it instead of failing.
        if (/already exists|term_exists/i.test(String(err.message))) {
          const list = await wp('/wp/v2/menus?per_page=100');
          return (list || []).find((m) => m.slug === 'scrap-grades');
        }
        throw err;
      });
      if (menu && menu.id) {
        for (const p of PRODUCTS) {
          if (!ids[p.slug]) continue;
          await wp('/wp/v2/menu-items', {
            method: 'POST',
            body: {
              title: p.name,
              menus: menu.id,
              object: 'page',
              object_id: ids[p.slug],
              type: 'post_type',
              status: 'publish'
            }
          }).catch((err) => console.log(`  menu item skipped for ${p.slug}: ${String(err.message).slice(0, 120)}`));
        }
        console.log(`  menu "Scrap grades" populated (id ${menu.id})`);
      }
    } catch (err) {
      console.log(`  menu build failed: ${String(err.message).slice(0, 200)}`);
      console.log('  (the pages themselves are unaffected)');
    }
  }

  console.log('\nDone.');
  console.log(`Sitemap: try ${BASE}/wp-sitemap.xml (core) or ${BASE}/sitemap_index.xml (Yoast/Rank Math)`);
})().catch((err) => {
  console.error('FATAL: ' + ((err && err.stack) || err));
  process.exit(1);
});

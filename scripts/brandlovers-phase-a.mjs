// Brand Lovers PK — Phase A store tasks (run in GitHub Actions with repo secrets).
//   node scripts/brandlovers-phase-a.mjs redirects   -> import docs/brandlovers-404-redirects.csv
//   node scripts/brandlovers-phase-a.mjs draft-zero  -> set ACTIVE products with Rs 0 price AND no image to DRAFT
//   node scripts/brandlovers-phase-a.mjs blog        -> create "Beauty Guide" blog + first posts (skips existing)
// Add APPLY=1 to write; without it every task is a dry run.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const API = process.env.SHOPIFY_API_VERSION || '2026-10';
const STORE = (process.env.BRANDLOVERS_STORE_URL || 'brandloversofficial.myshopify.com').replace(/^https?:\/\//, '').replace(/\/+$/, '');
const ID = String(process.env.BRANDLOVERS_CLIENT_ID || '').trim();
const SECRET = String(process.env.BRANDLOVERS_CLIENT_SECRET || '').trim();
const APPLY = ['1', 'true', 'yes'].includes(String(process.env.APPLY || '').toLowerCase());
const TASK = process.argv[2];
if (!ID || !SECRET) { console.error('BRANDLOVERS_CLIENT_ID and BRANDLOVERS_CLIENT_SECRET must be set.'); process.exit(1); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tokRes = await fetch(`https://${STORE}/admin/oauth/access_token`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ grant_type: 'client_credentials', client_id: ID, client_secret: SECRET })
});
const token = (await tokRes.json()).access_token;
if (!token) { console.error('token exchange failed'); process.exit(1); }

async function rest(p, method = 'GET', body) {
  for (let i = 0; i < 8; i++) {
    const res = await fetch(`https://${STORE}/admin/api/${API}/${p}`, {
      method, headers: { 'X-Shopify-Access-Token': token, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined
    });
    if (res.status === 429) { await sleep(Number(res.headers.get('retry-after') || 2) * 1000); continue; }
    const text = await res.text();
    return { status: res.status, ok: res.ok, json: text ? JSON.parse(text) : {} };
  }
  throw new Error(`${method} ${p} rate limited`);
}

console.log(`Task: ${TASK} | Mode: ${APPLY ? 'APPLY' : 'DRY RUN'}`);

// ── redirects ───────────────────────────────────────────────────────────────
if (TASK === 'redirects' || TASK === 'redirects-collections') {
  const file = TASK === 'redirects-collections' ? 'brandlovers-404-collection-redirects.csv' : 'brandlovers-404-redirects.csv';
  const rows = fs.readFileSync(path.join(ROOT, 'docs', file), 'utf8')
    .split(/\r?\n/).slice(1).filter(Boolean)
    .map((l) => l.split('","').map((s) => s.replace(/^"|"$/g, '')));
  let created = 0, exists = 0, failed = 0;
  for (const [from, to] of rows) {
    if (!from || !to) continue;
    if (!APPLY) { console.log(`  [DRY] ${from} -> ${to}`); continue; }
    const r = await rest('redirects.json', 'POST', { redirect: { path: from, target: to } });
    if (r.ok) created++;
    else if (r.status === 422) exists++;
    else { failed++; console.log(`  [ERR ${r.status}] ${from}: ${JSON.stringify(r.json).slice(0, 150)}`); }
    await sleep(350);
  }
  console.log(`${TASK}: total=${rows.length} created=${created} alreadyExisted=${exists} failed=${failed}`);
}

// ── draft Rs 0 products with no image ───────────────────────────────────────
if (TASK === 'draft-zero') {
  let since = 0, drafted = 0, found = 0;
  for (;;) {
    const r = await rest(`products.json?limit=250&status=active&since_id=${since}&fields=id,title,images,variants`);
    const batch = r.json.products || [];
    if (!batch.length) break;
    for (const p of batch) {
      const zero = (p.variants || []).every((v) => Number(v.price) === 0);
      const noImg = !(p.images || []).length;
      if (zero && noImg) {
        found++;
        if (!APPLY) { console.log(`  [DRY] draft: ${p.title}`); continue; }
        const u = await rest(`products/${p.id}.json`, 'PUT', { product: { id: p.id, status: 'draft' } });
        if (u.ok) { drafted++; console.log(`  [OK] drafted: ${p.title}`); } else console.log(`  [ERR ${u.status}] ${p.title}`);
        await sleep(400);
      }
    }
    since = batch[batch.length - 1].id;
    if (batch.length < 250) break;
  }
  console.log(`Rs0 + no-image active products: found=${found} drafted=${drafted}`);
}

// ── blog ────────────────────────────────────────────────────────────────────
if (TASK === 'blog') {
  const posts = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'brandlovers-blog-posts.json'), 'utf8'));
  const blogs = (await rest('blogs.json')).json.blogs || [];
  let blog = blogs.find((b) => b.handle === 'beauty-guide');
  if (!blog) {
    if (!APPLY) console.log('  [DRY] would create blog "Beauty Guide" (/blogs/beauty-guide)');
    else {
      const c = await rest('blogs.json', 'POST', { blog: { title: 'Beauty Guide', handle: 'beauty-guide', commentable: 'no' } });
      blog = c.json.blog;
      console.log(`  [OK] created blog id=${blog && blog.id}`);
    }
  } else console.log(`  blog exists id=${blog.id}`);
  for (const post of posts) {
    if (!blog) { console.log(`  [DRY] would publish: ${post.title}`); continue; }
    const existing = (await rest(`blogs/${blog.id}/articles.json?handle=${post.handle}`)).json.articles || [];
    if (existing.length) { console.log(`  exists: /blogs/beauty-guide/${post.handle}`); continue; }
    if (!APPLY) { console.log(`  [DRY] would publish: ${post.title}`); continue; }
    const a = await rest(`blogs/${blog.id}/articles.json`, 'POST', {
      article: {
        title: post.title, handle: post.handle, author: 'Brand Lovers PK', tags: post.tags,
        summary_html: post.summary, body_html: post.body, published: true,
        metafields: [
          { namespace: 'global', key: 'title_tag', type: 'single_line_text_field', value: post.seoTitle },
          { namespace: 'global', key: 'description_tag', type: 'single_line_text_field', value: post.seoDescription }
        ]
      }
    });
    console.log(a.ok ? `  [OK] published https://brandloversofficialpk.com/blogs/beauty-guide/${post.handle}` : `  [ERR ${a.status}] ${JSON.stringify(a.json).slice(0, 200)}`);
  }
}

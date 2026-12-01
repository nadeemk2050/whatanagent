// Brand Lovers PK — read-only inspection of product SEO state.
//
// Answers one question definitively: after the cleanup pass, are product SEO titles
// genuinely empty, which products they are, and what does Shopify echo back from a
// single productUpdate call?
//
//   node scripts/brandlovers-seo-inspect.mjs
//
// Writes nothing.

const API_VERSION = '2026-10';
const STORE = (process.env.BRANDLOVERS_STORE_URL || 'brandloversofficial.myshopify.com')
  .replace(/^https?:\/\//, '')
  .replace(/\/+$/, '');
const CLIENT_ID = String(process.env.BRANDLOVERS_CLIENT_ID || '').trim();
const CLIENT_SECRET = String(process.env.BRANDLOVERS_CLIENT_SECRET || '').trim();

async function getToken() {
  const res = await fetch(`https://${STORE}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET
    })
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`token exchange failed ${res.status}: ${text.slice(0, 200)}`);
  return JSON.parse(text).access_token;
}

function makeClient(token) {
  return async function gql(query, variables) {
    const res = await fetch(`https://${STORE}/admin/api/${API_VERSION}/graphql.json`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': token },
      body: JSON.stringify({ query, variables })
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`GraphQL HTTP ${res.status}: ${text.slice(0, 300)}`);
    const json = JSON.parse(text);
    if (json.errors) throw new Error('GraphQL errors: ' + JSON.stringify(json.errors).slice(0, 500));
    return json.data;
  };
}

const QUERY = `#graphql
query Products($cursor: String) {
  products(first: 100, after: $cursor) {
    edges {
      node {
        id
        title
        handle
        status
        vendor
        seo { title description }
      }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;

(async () => {
  const token = await getToken();
  const gql = makeClient(token);

  const all = [];
  let cursor = null;
  for (;;) {
    const d = await gql(QUERY, { cursor });
    for (const e of d.products.edges) all.push(e.node);
    if (!d.products.pageInfo.hasNextPage) break;
    cursor = d.products.pageInfo.endCursor;
  }

  console.log(`products read        : ${all.length}`);
  console.log(`distinct product ids : ${new Set(all.map((p) => p.id)).size}`);

  const emptyTitle = all.filter((p) => !String((p.seo && p.seo.title) || '').trim());
  const nullSeo = all.filter((p) => !p.seo);
  const hasTitle = all.filter((p) => String((p.seo && p.seo.title) || '').trim());

  console.log(`seo object is null   : ${nullSeo.length}`);
  console.log(`seo.title empty      : ${emptyTitle.length}`);
  console.log(`seo.title present    : ${hasTitle.length}`);

  const byStatus = {};
  for (const p of emptyTitle) byStatus[p.status] = (byStatus[p.status] || 0) + 1;
  console.log(`empty-title by status: ${JSON.stringify(byStatus)}`);

  const byStatusAll = {};
  for (const p of all) byStatusAll[p.status] = (byStatusAll[p.status] || 0) + 1;
  console.log(`all products by status: ${JSON.stringify(byStatusAll)}`);

  console.log('\n--- 8 products with EMPTY seo.title ---');
  for (const p of emptyTitle.slice(0, 8)) {
    console.log(`  ${p.handle} [${p.status}]`);
    console.log(`    title   : ${JSON.stringify(p.title)}`);
    console.log(`    vendor  : ${JSON.stringify(p.vendor)}`);
    console.log(`    seo     : ${JSON.stringify(p.seo)}`);
  }

  console.log('\n--- 8 products WITH seo.title ---');
  for (const p of hasTitle.slice(0, 8)) {
    console.log(`  ${p.handle} [${p.status}]`);
    console.log(`    seo.title: ${JSON.stringify(p.seo.title)} (${String(p.seo.title).length})`);
  }

  // Description integrity tells us whether the same write damaged that field too.
  const emptyDesc = all.filter((p) => !String((p.seo && p.seo.description) || '').trim());
  console.log(`\nseo.description empty: ${emptyDesc.length}`);

  console.log('\n--- what the raw REST record looks like for one product ---');
  const sample = emptyTitle[0] || hasTitle[0];
  if (sample) {
    const idNum = String(sample.id).split('/').pop();
    const r = await fetch(`https://${STORE}/admin/api/${API_VERSION}/products/${idNum}.json?fields=id,title,handle,status,vendor`, {
      headers: { 'X-Shopify-Access-Token': token }
    });
    console.log(`  REST status ${r.status}`);
    console.log('  ' + (await r.text()).slice(0, 400));
  }
})().catch((err) => {
  console.error('FATAL: ' + ((err && err.stack) || err));
  process.exit(1);
});

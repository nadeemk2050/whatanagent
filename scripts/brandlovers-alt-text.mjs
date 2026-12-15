// Brand Lovers PK — fill empty product image alt text from the product title.
// Safe: never overwrites an existing alt text. Dry-run unless APPLY=true.
//
//   APPLY=true node scripts/brandlovers-alt-text.mjs
//
// Runs in GitHub Actions where BRANDLOVERS_CLIENT_ID + BRANDLOVERS_CLIENT_SECRET exist.
const API_VERSION = process.env.SHOPIFY_API_VERSION || '2026-10';
const STORE = (process.env.BRANDLOVERS_STORE_URL || 'brandloversofficial.myshopify.com').replace(/^https?:\/\//, '').replace(/\/+$/, '');
const CLIENT_ID = String(process.env.BRANDLOVERS_CLIENT_ID || '').trim();
const CLIENT_SECRET = String(process.env.BRANDLOVERS_CLIENT_SECRET || '').trim();
const APPLY = String(process.env.APPLY || '').toLowerCase() === 'true';
if (!CLIENT_ID || !CLIENT_SECRET) { console.error('BRANDLOVERS_CLIENT_ID and BRANDLOVERS_CLIENT_SECRET must be set.'); process.exit(1); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getToken() {
  const res = await fetch(`https://${STORE}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: CLIENT_ID, client_secret: CLIENT_SECRET })
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`token exchange failed ${res.status}: ${text.slice(0, 200)}`);
  const json = JSON.parse(text);
  if (!json.access_token) throw new Error('token response had no access_token');
  return json.access_token;
}
const token = await getToken();

async function gql(query, variables) {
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
}

async function rest(pathName, method = 'GET', body) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const res = await fetch(`https://${STORE}/admin/api/${API_VERSION}/${pathName}`, {
      method,
      headers: { 'X-Shopify-Access-Token': token, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined
    });
    if (res.status === 429) {
      const wait = Number(res.headers.get('retry-after') || 2) * 1000;
      await sleep(wait);
      continue;
    }
    const text = await res.text();
    if (!res.ok) throw new Error(`${method} ${pathName} -> ${res.status}: ${text.slice(0, 250)}`);
    return text ? JSON.parse(text) : {};
  }
  throw new Error(`${method} ${pathName} -> rate limited`);
}

async function gqlWithRetry(fn, attempt = 0) {
  try { return await fn(); } catch (e) {
    if (!/THROTTLED|Throttled|429|rate limit/i.test(String(e.message || '')) || attempt >= 6) throw e;
    const wait = Math.min(30000, 1500 * Math.pow(2, attempt));
    await sleep(wait);
    return gqlWithRetry(fn, attempt + 1);
  }
}

// Does this API version expose productUpdateMedia / fileUpdate?
let hasUpdateMedia = false;
let hasFileUpdate = false;
try {
  const intro = await gql(`{ __schema { mutationType { name fields { name } } } }`);
  const mt = intro.__schema && intro.__schema.mutationType;
  const names = ((mt && mt.fields) || []).map((f) => f.name);
  console.log('mutation root:', mt && mt.name, '| media/image/alt mutations:', names.filter((n) => /media|image|alt/i.test(n)).join(', ') || 'none');
  console.log('file/product update mutations:', names.filter((n) => /file|product.*update|update.*product/i.test(n)).join(', ') || 'none');
  hasUpdateMedia = names.includes('productUpdateMedia');
  hasFileUpdate = names.includes('fileUpdate');
  for (const typeName of ['FileUpdateInput', 'ProductUpdateInput', 'MediaUpdateInput', 'UpdateMediaInput', 'MediaImage']) {
    const t = await gql(`{ __type(name: "${typeName}") { kind fields { name } inputFields { name } } }`);
    if (t.__type) {
      const namesList = (t.__type.inputFields || t.__type.fields || []).map((x) => x.name);
      console.log(typeName + ':', namesList.filter((n) => /media|image|alt|file/i.test(n)).join(', ') || 'none');
    }
  }
} catch (e) {
  console.log('introspection failed, will use REST:', e.message);
}
console.log('productUpdateMedia available:', hasUpdateMedia, '| fileUpdate available:', hasFileUpdate);

const PRODUCTS_QUERY = `
query Products($cursor: String) {
  products(first: 50, after: $cursor) {
    pageInfo { hasNextPage endCursor }
    edges {
      node {
        id
        title
        handle
        media(first: 50) {
          edges {
            node {
              id
              __typename
              ... on MediaImage { alt }
            }
          }
        }
      }
    }
  }
}`;

const UPDATE_MEDIA_MUTATION = `
mutation UpdateMedia($productId: ID!, $media: [UpdateMediaInput!]!) {
  productUpdateMedia(productId: $productId, media: $media) {
    media { ... on MediaImage { id alt image { altText } } }
    mediaUserErrors { field message code }
  }
}`;

const FILE_UPDATE_MUTATION = `
mutation FileUpdate($files: [FileUpdateInput!]!) {
  fileUpdate(files: $files) {
    files { ... on MediaImage { id alt } }
    userErrors { field message code }
  }
}`;

let products = 0, scannedMedia = 0, missing = 0, updated = 0, failed = 0, productsChanged = 0;
let cursor = null;
let useGraphql = hasUpdateMedia;

for (;;) {
  const data = await gqlWithRetry(() => gql(PRODUCTS_QUERY, { cursor }));
  const conn = data.products;
  for (const edge of conn.edges) {
    const p = edge.node;
    products++;
    const mediaEdges = (p.media && p.media.edges) || [];
    scannedMedia += mediaEdges.length;
    const lacking = mediaEdges
      .map((e) => e.node)
      .filter((n) => n && n.__typename === 'MediaImage' && !String(n.alt || '').trim());
    if (!lacking.length) continue;
    missing += lacking.length;
    const alt = String(p.title || 'Brand Lovers product').replace(/\s+/g, ' ').trim().slice(0, 512);
    if (!APPLY) continue;
    let done = false;
    if (useGraphql) {
      try {
        const res = await gqlWithRetry(() => gql(UPDATE_MEDIA_MUTATION, {
          productId: p.id,
          media: lacking.map((m) => ({ id: m.id, alt }))
        }));
        const errs = (res.productUpdateMedia && res.productUpdateMedia.mediaUserErrors) || [];
        if (errs.length) throw new Error(JSON.stringify(errs).slice(0, 300));
        updated += lacking.length;
        productsChanged++;
        done = true;
      } catch (e) {
        if (/productUpdateMedia|UpdateMediaInput|Field|Unknown argument|input/i.test(String(e.message || ''))) {
          console.log('GraphQL productUpdateMedia failed, switching to fileUpdate/REST:', e.message.slice(0, 200));
          useGraphql = false;
        } else {
          failed += lacking.length;
          console.log(`FAILED product ${p.handle}: ${e.message.slice(0, 200)}`);
          done = true;
        }
      }
    }
    if (!done && hasFileUpdate) {
      try {
        const res = await gqlWithRetry(() => gql(FILE_UPDATE_MUTATION, {
          files: lacking.map((m) => ({ id: m.id, alt }))
        }));
        const errs = (res.fileUpdate && res.fileUpdate.userErrors) || [];
        if (errs.length) throw new Error(JSON.stringify(errs).slice(0, 300));
        updated += lacking.length;
        productsChanged++;
        done = true;
      } catch (e) {
        failed += lacking.length;
        console.log(`FAILED product ${p.handle} (fileUpdate): ${e.message.slice(0, 200)}`);
        done = true;
      }
    }
    if (!done) {
      // REST fallback — one image per call, paced.
      const pid = String(p.id).split('/').pop();
      let prodOk = false;
      for (const m of lacking) {
        const mid = String(m.id).split('/').pop();
        try {
          await rest(`products/${pid}/images/${mid}.json`, 'PUT', { image: { id: Number(mid), alt } });
          updated++;
          prodOk = true;
          await sleep(350);
        } catch (e) {
          failed++;
          console.log(`FAILED image ${p.handle}/${mid}: ${e.message.slice(0, 160)}`);
        }
      }
      if (prodOk) productsChanged++;
    }
    await sleep(120);
  }
  if (!conn.pageInfo.hasNextPage) break;
  cursor = conn.pageInfo.endCursor;
}

console.log(`Scanned ${products} products / ${scannedMedia} media items.`);
console.log(`Media missing alt text: ${missing}`);
if (!APPLY) {
  console.log('DRY RUN — re-run with APPLY=true to fill the alt text.');
} else {
  console.log(`Updated ${updated} media alt texts across ${productsChanged} products; failed ${failed}.`);
  if (failed) process.exitCode = 1;
}

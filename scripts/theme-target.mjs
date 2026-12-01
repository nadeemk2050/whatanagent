// Find the theme the workflow should push into, and any duplicate copies to remove.
//
// `shopify theme push --unpublished --theme <name>` creates a NEW theme every run, so
// repeated pushes piled up copies. This resolves a single stable target instead: if a
// theme with the name already exists (unpublished), reuse its numeric id so the next
// push updates it in place.
//
// Themes come from the Admin API, because `shopify theme list --json` is not supported
// by the CLI version used here.
//
//   node scripts/theme-target.mjs <store> <theme-name>
//
// Needs BRANDLOVERS_CLIENT_ID and BRANDLOVERS_CLIENT_SECRET in the environment.
// Prints JSON: { "id": "<numeric id or empty>", "duplicates": ["<numeric id>", ...] }
// Never deletes anything itself; the caller decides.

const API_VERSION = '2026-10';
const store = process.argv[2];
const name = process.argv[3];
const CLIENT_ID = String(process.env.BRANDLOVERS_CLIENT_ID || '').trim();
const CLIENT_SECRET = String(process.env.BRANDLOVERS_CLIENT_SECRET || '').trim();

function out(obj) {
  console.log(JSON.stringify(obj));
  process.exit(0);
}

if (!store || !name) {
  console.error('usage: node scripts/theme-target.mjs <store> <theme-name>');
  process.exit(1);
}
if (!CLIENT_ID || !CLIENT_SECRET) {
  out({ id: '', duplicates: [], note: 'no admin credentials' });
}

const host = store.replace(/^https?:\/\//, '').replace(/\/+$/, '');

const numeric = (gid) => String(gid).split('/').pop();

try {
  const tokenRes = await fetch(`https://${host}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET
    })
  });
  if (!tokenRes.ok) out({ id: '', duplicates: [], note: `token ${tokenRes.status}` });
  const token = (await tokenRes.json()).access_token;

  const gqlRes = await fetch(`https://${host}/admin/api/${API_VERSION}/graphql.json`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': token },
    body: JSON.stringify({
      query: `#graphql
        query { themes(first: 100) { nodes { id name role updatedAt } } }`
    })
  });
  if (!gqlRes.ok) out({ id: '', duplicates: [], note: `graphql ${gqlRes.status}` });
  const payload = await gqlRes.json();
  if (payload.errors) out({ id: '', duplicates: [], note: JSON.stringify(payload.errors).slice(0, 160) });
  const data = payload.data || {};
  if (!data.themes) out({ id: '', duplicates: [], note: 'themes missing from response' });

  const matches = (data.themes.nodes || [])
    .filter((t) => t.name === name && t.role !== 'MAIN' && t.role !== 'LIVE')
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));

  const [newest, ...older] = matches;
  out({
    id: newest ? numeric(newest.id) : '',
    duplicates: older.map((t) => numeric(t.id)),
    found: matches.length
  });
} catch (err) {
  out({ id: '', duplicates: [], note: String((err && err.message) || err).slice(0, 160) });
}

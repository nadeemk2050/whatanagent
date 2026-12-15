// Smoke test for the storefront search module (no server required for the pure parts).
// Usage: node scripts/storefront-search-smoke.mjs [baseUrl]
const base = process.argv[2] || 'http://127.0.0.1:3000';

async function getJson(url, opts) {
  const res = await fetch(url, { signal: AbortSignal.timeout(10000), ...opts });
  const text = await res.text();
  let body; try { body = JSON.parse(text); } catch (_) { body = { raw: text.slice(0, 200) }; }
  return { status: res.status, body };
}

const checks = [];
function check(name, ok, detail) {
  checks.push({ name, ok: !!ok, detail });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : ''));
}

try {
  const health = await getJson(base + '/health');
  check('health responds', health.status === 200 && health.body?.service === 'storefront-search', JSON.stringify({
    db: health.body?.db?.mode, catalog: health.body?.catalog?.products, cache: health.body?.cache?.size
  }));
  check('health has upstream checks', health.body?.upstream && typeof health.body.upstream.qwenKeyConfigured === 'boolean');
} catch (e) {
  check('health responds', false, e.message + ' (is the server running on ' + base + '?)');
}

try {
  const s = await getJson(base + '/api/storefront/ai-search?q=' + encodeURIComponent('lipstik'));
  check('search responds', s.status === 200 && s.body?.ok === true, 'source=' + s.body?.source + ' rewritten=' + s.body?.rewritten + ' count=' + s.body?.count);
  check('dictionary rewrites typo', /lipstick/i.test(String(s.body?.rewritten || '')), s.body?.rewritten);
} catch (e) {
  check('search responds', false, e.message);
}

try {
  const u = await getJson(base + '/api/storefront/ai-search?q=' + encodeURIComponent('لپ اسٹک'));
  check('urdu query works', u.status === 200 && u.body?.language === 'ur', 'rewritten=' + u.body?.rewritten + ' source=' + u.body?.source);
} catch (e) {
  check('urdu query works', false, e.message);
}

try {
  const admin = await getJson(base + '/api/storefront/search/stats');
  check('admin endpoint is guarded', admin.status === 401 || admin.status === 503, 'status=' + admin.status);
} catch (e) {
  check('admin endpoint is guarded', false, e.message);
}

const failed = checks.filter(c => !c.ok);
console.log('\n' + (checks.length - failed.length) + '/' + checks.length + ' checks passed');
process.exit(failed.length ? 1 : 0);

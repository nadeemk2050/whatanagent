// Remove Pakistan / PKR / +92 references from the live OhhWowGo WordPress site.
//
// Credentials come from the environment and are never printed or written:
//   OWG_WP_BASE=https://ohhwowgo.com OWG_WP_USER=... OWG_WP_PASSWORD=... \
//   node scripts/owg-wp-fix-pakistan.mjs [--dry-run]
//
// It preserves serialized data by using the REST API (not raw SQL), updates
// pages, listings and site settings, then deletes unused Pakistan-related terms.

const base = String(process.env.OWG_WP_BASE || 'https://ohhwowgo.com').replace(/\/+$/, '');
const user = String(process.env.OWG_WP_USER || '');
const pass = String(process.env.OWG_WP_PASSWORD || '');
const dryRun = process.argv.includes('--dry-run');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125 Safari/537.36';
const jar = new Map();

const REPLACEMENTS = [
	[/Pakistan/g, 'Oman'],
	[/pakistan/g, 'oman'],
	[/PAKISTAN/g, 'OMAN'],
	[/Pakistani/g, 'Omani'],
	[/pakistani/g, 'omani'],
	[/PKR/g, 'OMR'],
	[/pkr/g, 'omr'],
	[/\+92/g, '+968'],
];

const CITY_SLUGS = ['karachi', 'islamabad', 'rawalpindi', 'faisalabad', 'lahore', 'peshawar', 'quetta', 'multan'];

function storeCookies(res) {
	const list = typeof res.headers.getSetCookie === 'function'
		? res.headers.getSetCookie()
		: (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')] : []);
	for (const line of list) {
		const first = String(line).split(';')[0];
		const eq = first.indexOf('=');
		if (eq > 0) jar.set(first.slice(0, eq), first.slice(eq + 1));
	}
}
function cookieHeader() {
	return [...jar.entries()].map(([k, v]) => k + '=' + v).join('; ');
}
async function req(path, opts = {}) {
	const headers = new Headers(opts.headers || {});
	headers.set('user-agent', UA);
	if (jar.size) headers.set('cookie', cookieHeader());
	const res = await fetch(new URL(path, base), { ...opts, headers, redirect: opts.redirect || 'manual' });
	storeCookies(res);
	return res;
}
async function getFollow(path, max = 8) {
	let res = await req(path);
	while ([301, 302, 303, 307, 308].includes(res.status) && max-- > 0) {
		const loc = res.headers.get('location');
		if (!loc) break;
		res = await req(loc);
	}
	return res;
}

function replaced(value) {
	if (typeof value !== 'string' || !value) return { value, changed: false };
	let out = value;
	for (const [re, to] of REPLACEMENTS) out = out.replace(re, to);
	return { value: out, changed: out !== value };
}

let nonce = '';
async function rest(path, opts = {}) {
	const headers = new Headers(opts.headers || {});
	headers.set('user-agent', UA);
	headers.set('cookie', cookieHeader());
	if (nonce) headers.set('X-WP-Nonce', nonce);
	if (opts.body && !headers.has('content-type')) headers.set('content-type', 'application/json');
	const res = await fetch(new URL('wp/v2/' + path, base + '/wp-json/'), { ...opts, headers });
	const text = await res.text();
	let data = null;
	try { data = text ? JSON.parse(text) : null; } catch { data = text; }
	if (!res.ok) {
		const msg = data && data.message ? data.message : String(text).slice(0, 200);
		throw new Error(opts.method + ' ' + path + ' -> ' + res.status + ' ' + msg);
	}
	return data;
}

async function login() {
	await req('/wp-login.php');
	const login = await req('/wp-login.php', {
		method: 'POST',
		headers: { 'content-type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams({
			log: user,
			pwd: pass,
			'wp-submit': 'Log In',
			redirect_to: base + '/wp-admin/',
			testcookie: '1',
		}),
	});
	if (![...jar.keys()].some((k) => k.startsWith('wordpress_logged_in'))) {
		throw new Error('login failed: ' + login.status);
	}
}

async function findNonce() {
	const ajax = await req('/wp-admin/admin-ajax.php?action=rest-nonce');
	const ajaxText = (await ajax.text()).trim();
	if (/^[A-Za-z0-9]{8,12}$/.test(ajaxText)) return ajaxText;

	const page = await getFollow('/wp-admin/post-new.php?post_type=page');
	const html = await page.text();
	const m = html.match(/wpApiSettings\s*=\s*\{[^}]*"nonce"\s*:\s*"([^"]+)"/) ||
		html.match(/"nonce"\s*:\s*"([A-Za-z0-9]{8,12})"/);
	if (!m) throw new Error('could not find a REST nonce');
	return m[1];
}

async function processPostType(type, label) {
	const items = await rest(type + '?per_page=100&context=edit&status=any&orderby=id&order=asc');
	let updated = 0;
	for (const item of items) {
		const title = replaced(item.title && item.title.raw);
		const content = replaced(item.content && item.content.raw);
		const excerpt = replaced(item.excerpt && item.excerpt.raw);
		if (!title.changed && !content.changed && !excerpt.changed) continue;
		const hits = (item._links && item.link) || item.link || ('#' + item.id);
		if (dryRun) {
			console.log('[dry] ' + label + ' ' + item.id + ' ' + hits);
			updated++;
			continue;
		}
		await rest(type + '/' + item.id, {
			method: 'POST',
			body: JSON.stringify({
				title: title.value,
				content: content.value,
				excerpt: excerpt.value,
			}),
		});
		console.log('updated ' + label + ' ' + item.id + ' ' + hits);
		updated++;
	}
	console.log(label + ': ' + updated + ' of ' + items.length + ' changed');
}

async function processSettings() {
	const s = await rest('settings');
	const title = replaced(s.title);
	const description = replaced(s.description);
	if (!title.changed && !description.changed) {
		console.log('settings: clean');
		return;
	}
	if (dryRun) {
		console.log('[dry] settings would change:', { title: title.value, description: description.value });
		return;
	}
	await rest('settings', {
		method: 'POST',
		body: JSON.stringify({ title: title.value, description: description.value }),
	});
	console.log('settings updated:', { title: title.value, description: description.value });
}

async function deleteBadTerms(taxonomy) {
	let terms = [];
	try {
		terms = await rest(taxonomy + '?per_page=100');
	} catch (e) {
		console.log(taxonomy + ': not readable (' + e.message + ')');
		return;
	}
	for (const term of terms) {
		const name = String(term.name || '');
		const slug = String(term.slug || '');
		const badName = /pakistan|pkr/i.test(name) || /pakistan|pkr/i.test(slug);
		const badEmptyCity = CITY_SLUGS.includes(slug.toLowerCase()) && Number(term.count) === 0;
		if (!badName && !badEmptyCity) continue;
		if (dryRun) {
			console.log('[dry] delete term', taxonomy, term.id, name, 'count=' + term.count);
			continue;
		}
		try {
			await rest(taxonomy + '/' + term.id + '?force=true', { method: 'DELETE' });
			console.log('deleted term', taxonomy, term.id, name, 'count=' + term.count);
		} catch (e) {
			console.log('term delete failed', taxonomy, term.id, name, e.message);
		}
	}
}

async function main() {
	if (!user || !pass) throw new Error('OWG_WP_USER / OWG_WP_PASSWORD are required');
	await login();
	nonce = await findNonce();
	console.log('login ok; REST nonce ready' + (dryRun ? ' (dry run)' : ''));

	await processSettings();
	await processPostType('pages', 'page');
	await processPostType('posts', 'post');
	await processPostType('listing', 'listing');

	for (const taxonomy of ['market', 'listing_city', 'listing_category', 'categories', 'tags']) {
		await deleteBadTerms(taxonomy);
	}
	console.log('done');
}

main().catch((e) => {
	console.error('error:', e.message);
	process.exit(1);
});

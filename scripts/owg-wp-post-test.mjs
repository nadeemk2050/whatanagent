// End-to-end test of the OhhWowGo front-end posting flow.
//
// Creates one temporary listing with a 1x1 PNG, verifies it, then deletes the
// listing and its attachment through the REST API. Credentials come from env.
//
//   OWG_WP_BASE=https://ohhwowgo.com \
//   OWG_APP_USER=... OWG_APP_PASS='...' \
//   node scripts/owg-wp-post-test.mjs
const base = String(process.env.OWG_WP_BASE || 'https://ohhwowgo.com').replace(/\/+$/, '');
const appUser = String(process.env.OWG_APP_USER || '');
const appPass = String(process.env.OWG_APP_PASS || '');
const auth = appUser && appPass
	? { Authorization: 'Basic ' + Buffer.from(appUser + ':' + appPass).toString('base64') }
	: {};
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125 Safari/537.36';
const PNG = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X1ZkAAAAASUVORK5CYII=',
	'base64'
);

async function get(path, opts = {}) {
	const headers = new Headers(opts.headers || {});
	headers.set('user-agent', UA);
	return fetch(new URL(path, base), { ...opts, headers, redirect: 'follow' });
}

async function main() {
	const page = await get('/post/');
	const html = await page.text();
	const nonce = (html.match(/name="owg_nonce" value="([^"]+)"/) || [])[1];
	const token = (html.match(/name="owg_token" value="([^"]+)"/) || [])[1];
	if (!nonce || !token) {
		console.log('post page nonce/token missing:', page.status);
		process.exit(1);
	}

	const form = new FormData();
	form.set('action', 'owg_submit_listing');
	form.set('owg_nonce', nonce);
	form.set('owg_token', token);
	form.set('owg_ts', String(Math.floor(Date.now() / 1000) - 5));
	form.set('owg_market', 'uae');
	form.set('owg_city', 'dubai');
	form.set('owg_category', 'motors');
	form.set('owg_type', 'sell');
	form.set('owg_title', 'Deploy test — iPhone 13 128 GB');
	form.set('owg_description', 'This is a temporary deploy test listing with enough detail to pass validation. It will be removed automatically.');
	form.set('owg_price', '1234');
	form.set('owg_price_unit', 'total');
	form.set('owg_condition', 'used');
	form.set('owg_area', 'Deploy Test Area');
	form.set('owg_name', 'Deploy Test');
	form.set('owg_whatsapp', '0501234567');
	form.set('owg_agree', '1');
	form.set('owg_website', '');
	form.append('owg_photos[]', new Blob([PNG], { type: 'image/png' }), 'test.png');

	const res = await fetch(base + '/wp-admin/admin-post.php', {
		method: 'POST',
		headers: { 'user-agent': UA },
		body: form,
		redirect: 'manual'
	});
	const location = res.headers.get('location') || '';
	console.log('submit:', res.status, location ? 'redirect' : 'no redirect');
	if (!location) {
		console.log((await res.text()).slice(0, 300));
		process.exit(2);
	}

	const listingUrl = new URL(location, base).toString();
	console.log('location:', listingUrl.replace(/^https:\/\/ohhwowgo\.com/, ''));
	const listing = await get(listingUrl);
	const listingHtml = await listing.text();
	const imageMatch = listingHtml.match(/wp-content\/uploads\/[^"']+/);
	const mediaId = '';
	const errorCode = (listingUrl.match(/owg_error=([a-z]+)/) || [])[1] || '';
	if (errorCode) {
		const notice = (listingHtml.match(/class="notice error"[^>]*>([\s\S]*?)<\/div>/i) || [])[1] || '';
		console.log('form error:', errorCode, notice.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180));
	}
	console.log('listing:', listing.status, 'success', /notice ok/.test(listingHtml), 'wa', /wa\.me\/971501234567/.test(listingHtml), 'photo', !!imageMatch);

	let deleted = 'no';
	if (auth.Authorization) {
		const search = await fetch(base + '/wp-json/wp/v2/listing?search=Deploy%20test&per_page=10', { headers: { ...auth, 'user-agent': UA } });
		const rows = await search.json();
		for (const row of Array.isArray(rows) ? rows : []) {
			if (!/^Deploy test/i.test(row.title?.rendered || '')) continue;
			const del = await fetch(base + '/wp-json/wp/v2/listing/' + row.id + '?force=true', {
				method: 'DELETE',
				headers: { ...auth, 'user-agent': UA }
			});
			deleted = String(del.status);
			if (row.featured_media) {
				await fetch(base + '/wp-json/wp/v2/media/' + row.featured_media + '?force=true', {
					method: 'DELETE',
					headers: { ...auth, 'user-agent': UA }
				});
			}
		}
	}
	console.log('cleanup listing:', deleted);
}

main().catch((error) => {
	console.error('post test error:', error.message);
	process.exit(1);
});

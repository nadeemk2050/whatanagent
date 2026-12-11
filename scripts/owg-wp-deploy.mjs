// Deploy the OhhWowGo theme to a WordPress site using a normal admin login.
//
// Credentials come from the environment and are never printed or written.
//
//   OWG_WP_BASE=https://ohhwowgo.com \
//   OWG_WP_USER=admin \
//   OWG_WP_PASSWORD='...' \
//   node scripts/owg-wp-deploy.mjs --check
//
// Remove --check to upload the theme zip and activate it.
import fs from 'node:fs';

const base = String(process.env.OWG_WP_BASE || 'https://ohhwowgo.com').replace(/\/+$/, '');
const user = String(process.env.OWG_WP_USER || '');
const pass = String(process.env.OWG_WP_PASSWORD || '');
const zipPath = String(process.env.OWG_THEME_ZIP || 'ohhwowgo-wp/ohhwowgo-theme.zip');
const slug = String(process.env.OWG_THEME_SLUG || 'ohhwowgo');
const checkOnly = process.argv.includes('--check');
const demoFresh = process.argv.includes('--demo-fresh');
const flushPermalinks = process.argv.includes('--flush-permalinks');
const replaceTheme = process.argv.includes('--replace-theme');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125 Safari/537.36';

const jar = new Map();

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
	return [...jar.entries()].map(([key, value]) => key + '=' + value).join('; ');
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
		const location = res.headers.get('location');
		if (!location) break;
		res = await req(location);
	}
	return res;
}

function decodeEntities(value) {
	return String(value || '')
		.replace(/&amp;/g, '&')
		.replace(/&#038;/g, '&')
		.replace(/&quot;/g, '"');
}

function uploadNonce(html) {
	const anchor = html.indexOf('action="update.php?action=upload-theme"');
	const chunk = anchor >= 0 ? html.slice(anchor, anchor + 5000) : html;
	const match = chunk.match(/name="_wpnonce"\s+value="([^"]+)"/i);
	return match ? match[1] : '';
}

async function verify() {
	const pages = ['/', '/uae/', '/oman/', '/post/', '/safety/', '/browse/motors/'];
	for (const path of pages) {
		try {
			const res = await getFollow(path);
			const body = res.status === 200 ? await res.text() : '';
			const theme = /wp-content\/themes\/([a-z0-9_-]+)/i.exec(body);
			console.log(path, res.status, theme ? 'theme=' + theme[1] : '');
		} catch (error) {
			console.log(path, 'ERR', error.message);
		}
	}
}

async function importLiveDemoFresh() {
	const admin = await getFollow('/wp-admin/');
	const html = await admin.text();
	const nonceMatch =
		html.match(/"nonce":"([^"]+)"/i) ||
		html.match(/_wpnonce["'=:\s]+([a-f0-9]+)/i);
	if (!nonceMatch) {
		console.log('REST nonce not found; demo import skipped');
		return;
	}
	const imported = await req('/wp-json/owg/v1/demo-import', {
		method: 'POST',
		headers: {
			'content-type': 'application/json',
			'x-wp-nonce': nonceMatch[1]
		},
		body: JSON.stringify({ fresh: true })
	});
	const text = await imported.text();
	console.log('demo fresh:', imported.status, text.slice(0, 300));
}

async function flushWordPressPermalinks() {
	const page = await getFollow('/wp-admin/options-permalink.php');
	const html = await page.text();
	const nonceMatch =
		html.match(/name="_wpnonce"[^>]*value="([^"]+)"/i) ||
		html.match(/name="_wpnonce"[^>]*value="([^"]+)"/i);
	if (!nonceMatch) {
		console.log('permalink nonce not found; flush skipped');
		return;
	}
	const body = new URLSearchParams({
		permalink_structure: '/%postname%/',
		selection: '/%postname%/',
		_wpnonce: nonceMatch[1],
		_wp_http_referer: '/wp-admin/options-permalink.php',
		submit: 'Save Changes'
	});
	const saved = await req('/wp-admin/options-permalink.php', {
		method: 'POST',
		headers: { 'content-type': 'application/x-www-form-urlencoded' },
		body
	});
	console.log('permalink flush:', saved.status);
}

async function main() {
	if (!user || !pass) {
		console.error('Set OWG_WP_USER and OWG_WP_PASSWORD.');
		process.exit(1);
	}

	await req('/wp-login.php');
	const body = new URLSearchParams({
		log: user,
		pwd: pass,
		'wp-submit': 'Log In',
		redirect_to: base + '/wp-admin/',
		testcookie: '1'
	});
	const login = await req('/wp-login.php', {
		method: 'POST',
		headers: { 'content-type': 'application/x-www-form-urlencoded' },
		body
	});
	const loggedIn = [...jar.keys()].some((key) => key.startsWith('wordpress_logged_in'));
	if (!loggedIn) {
		const page = await login.text();
		console.log('login failed:', login.status, /login_error/.test(page) ? 'credentials rejected' : 'no auth cookie');
		process.exit(2);
	}

	const admin = await getFollow('/wp-admin/');
	console.log('login ok, wp-admin:', admin.status);
	if (demoFresh) await importLiveDemoFresh();
	if (flushPermalinks) await flushWordPressPermalinks();
	if (checkOnly) return;

	if (replaceTheme) {
		const themesPage = await getFollow('/wp-admin/themes.php');
		const themesHtml = await themesPage.text();
		const fallbackMatch = themesHtml.match(/href="([^"]*action=activate[^"]*stylesheet=([^"&]+)[^"]*)"/i);
		if (fallbackMatch && !/stylesheet=ohhwowgo/i.test(fallbackMatch[1])) {
			const fallbackUrl = decodeEntities(fallbackMatch[1]);
			await getFollow(fallbackUrl);
			console.log('fallback theme activated');
		} else {
			console.log('fallback theme link not found');
		}

		const refreshed = await getFollow('/wp-admin/themes.php');
		const refreshedHtml = await refreshed.text();
		const deleteMatch =
			refreshedHtml.match(/href="([^"]*action=delete[^"]*stylesheet=ohhwowgo[^"]*)"/i) ||
			refreshedHtml.match(/href="([^"]*stylesheet=ohhwowgo[^"]*action=delete[^"]*)"/i);
		if (deleteMatch) {
			const deleteUrl = decodeEntities(deleteMatch[1]);
			await getFollow(deleteUrl);
			console.log('old OhhWowGo theme deleted');
		} else {
			console.log('old theme delete link not found');
		}
	}

	const installPage = await getFollow('/wp-admin/theme-install.php?browse=upload');
	const installHtml = await installPage.text();
	const nonce = uploadNonce(installHtml);
	if (!nonce) {
		console.log('theme upload form not found; admin page status', installPage.status);
		console.log(/DISALLOW_FILE_MODS|not allowed|disabled/i.test(installHtml) ? 'file modifications look disabled' : 'check the admin response');
		return;
	}

	if (!fs.existsSync(zipPath)) {
		console.error('theme zip not found:', zipPath);
		process.exit(1);
	}

	const form = new FormData();
	form.append('_wpnonce', nonce);
	form.append('overwrite', 'upgrade');
	form.append('themezip', new Blob([fs.readFileSync(zipPath)], { type: 'application/zip' }), 'ohhwowgo-theme.zip');
	const upload = await req('/wp-admin/update.php?action=upload-theme', { method: 'POST', body: form });
	const uploadHtml = await upload.text();
	const installed = /Theme installed successfully/i.test(uploadHtml);
	const exists = /Destination folder already exists/i.test(uploadHtml);
	console.log('upload:', upload.status, installed ? 'installed' : exists ? 'already installed' : 'no success marker');
	if (!installed && !exists) {
		const errorMatch = uploadHtml.match(/<p[^>]*>([^<]*(?:error|failed|not allowed)[^<]*)<\/p>/i);
		if (errorMatch) console.log('upload message:', errorMatch[1].trim().slice(0, 200));
	}

	const themesPage = await getFollow('/wp-admin/themes.php');
	const themesHtml = await themesPage.text();
	const linkMatch = themesHtml.match(/href="([^"]*action=activate[^"]*stylesheet=ohhwowgo[^"]*)"/i);
	if (!linkMatch) {
		const active = /ohhwowgo[^"]*"[\s\S]{0,200}active|active[^"]*"[\s\S]{0,200}ohhwowgo/i.test(themesHtml);
		console.log('activation link not found; active marker:', active ? 'yes' : 'no');
	} else {
		const activateUrl = decodeEntities(linkMatch[1]);
		const activated = await getFollow(activateUrl);
		console.log('activate:', activated.status);
	}

	await verify();
}

main().catch((error) => {
	console.error('deploy error:', error.message);
	process.exit(1);
});

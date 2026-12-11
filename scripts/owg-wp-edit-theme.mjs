// Update one file in the active OhhWowGo theme through the WordPress theme editor.
//
// Used for a fast live fix without FTP. The admin login is the same as the
// deploy script; credentials come from the environment and are never printed.
//
//   OWG_WP_BASE=https://ohhwowgo.com OWG_WP_USER=admin OWG_WP_PASSWORD='...' \
//   node scripts/owg-wp-edit-theme.mjs inc/seo.php
import fs from 'node:fs';
import path from 'node:path';

const base = String(process.env.OWG_WP_BASE || 'https://ohhwowgo.com').replace(/\/+$/, '');
const user = String(process.env.OWG_WP_USER || '');
const pass = String(process.env.OWG_WP_PASSWORD || '');
const theme = 'ohhwowgo';
const relative = process.argv[2] || 'inc/seo.php';
const localFile = path.join('ohhwowgo-wp', 'ohhwowgo', relative);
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
async function req(url, opts = {}) {
	const headers = new Headers(opts.headers || {});
	headers.set('user-agent', UA);
	if (jar.size) headers.set('cookie', cookieHeader());
	const res = await fetch(new URL(url, base), { ...opts, headers, redirect: 'manual' });
	storeCookies(res);
	return res;
}
async function getFollow(url, max = 8) {
	let res = await req(url);
	while ([301, 302, 303, 307, 308].includes(res.status) && max-- > 0) {
		const location = res.headers.get('location');
		if (!location) break;
		res = await req(location);
	}
	return res;
}

async function main() {
	if (!fs.existsSync(localFile)) {
		console.error('local file not found:', localFile);
		process.exit(1);
	}
	const newContent = fs.readFileSync(localFile, 'utf8');

	await req('/wp-login.php');
	const login = await req('/wp-login.php', {
		method: 'POST',
		headers: { 'content-type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams({
			log: user,
			pwd: pass,
			'wp-submit': 'Log In',
			redirect_to: base + '/wp-admin/',
			testcookie: '1'
		})
	});
	if (![...jar.keys()].some((key) => key.startsWith('wordpress_logged_in'))) {
		console.log('login failed:', login.status);
		process.exit(2);
	}

	const editorUrl = '/wp-admin/theme-editor.php?file=' + encodeURIComponent(relative) + '&theme=' + theme;
	const page = await getFollow(editorUrl);
	const html = await page.text();
	if (/File editing is disabled|DISALLOW_FILE_EDIT/i.test(html)) {
		console.log('theme editor is disabled');
		process.exit(3);
	}
	const anchor = html.indexOf('id="template"');
	const chunk = anchor >= 0 ? html.slice(anchor, anchor + 8000) : html;
	const nonceMatch = chunk.match(/name="nonce"\s+value="([^"]+)"/i) || chunk.match(/name="_wpnonce"\s+value="([^"]+)"/i) || html.match(/name="nonce"\s+value="([^"]+)"/i);
	if (!nonceMatch) {
		console.log('theme editor nonce not found; page', page.status);
		console.log('title:', (html.match(/<title[^>]*>([^<]*)/i) || [])[1] || '');
		console.log('has template form:', /id="template"/.test(html), 'has newcontent:', /newcontent/.test(html));
		const n = html.indexOf('newcontent');
		if (n >= 0) console.log('newcontent context:', html.slice(Math.max(0, n - 400), n + 200).replace(/\s+/g, ' ').slice(0, 600));
		const w = html.indexOf('_wpnonce');
		if (w >= 0) console.log('nonce context:', html.slice(Math.max(0, w - 300), w + 300).replace(/\s+/g, ' '));
		const msg = html.match(/(?:error|notice|disabled)[^<]{0,200}/i);
		if (msg) console.log('message:', msg[0]);
		process.exit(4);
	}

	const body = new URLSearchParams();
	body.set('nonce', nonceMatch[1]);
	body.set('theme', theme);
	body.set('file', relative);
	body.set('action', 'update');
	body.set('newcontent', newContent);
	let saved = await req('/wp-admin/theme-editor.php', {
		method: 'POST',
		headers: { 'content-type': 'application/x-www-form-urlencoded' },
		body
	});
	if ([301, 302, 303, 307, 308].includes(saved.status)) {
		const location = saved.headers.get('location');
		if (location) saved = await req(location);
	}
	const savedHtml = await saved.text();
	const ok = /File edited successfully|updated=true/i.test(savedHtml) || /owg_serve_llms_early/.test(savedHtml);
	console.log('theme editor save:', saved.status, ok ? 'ok' : 'no success marker');
	console.log('bytes posted:', Buffer.byteLength(newContent));
}

main().catch((error) => {
	console.error('edit error:', error.message);
	process.exit(1);
});

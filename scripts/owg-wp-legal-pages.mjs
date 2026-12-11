// Create/update the live Privacy and Terms pages and remove the WordPress default post.
//
//   OWG_WP_BASE=https://ohhwowgo.com OWG_APP_USER=... OWG_APP_PASS='...' \
//   node scripts/owg-wp-legal-pages.mjs
const base = String(process.env.OWG_WP_BASE || 'https://ohhwowgo.com').replace(/\/+$/, '');
const user = String(process.env.OWG_APP_USER || '');
const pass = String(process.env.OWG_APP_PASS || '');
const auth = { Authorization: 'Basic ' + Buffer.from(user + ':' + pass).toString('base64'), 'user-agent': 'Mozilla/5.0' };
const jsonHeaders = { ...auth, 'content-type': 'application/json' };
const email = 'alwaseemsharjah001@gmail.com';

const privacy = `<h2>Who we are</h2>
<p>OhhWowGo is a classifieds marketplace for Oman and the United Arab Emirates. For any privacy request, email <a href="mailto:${email}">${email}</a>.</p>
<h2>What we collect</h2>
<ul>
<li>Listing details you submit: title, description, price, city, area, photos, the name you choose to show, and your WhatsApp number.</li>
<li>Technical data needed to run and protect the site: IP address for spam and rate limiting, browser information, timestamps, and administrator login cookies.</li>
<li>Messages you send us by email or WhatsApp.</li>
</ul>
<h2>Why we use it</h2>
<p>To publish your ad, let buyers contact you, prevent spam and fraud, keep the site secure, and respond to reports. We do not sell personal data. If you accept analytics cookies, Google Analytics 4 helps us understand which pages and listings are useful; you can decline and the marketplace still works.</p>
<h2>Who can see it</h2>
<p>Your listing, the name you enter, city, area, photos and WhatsApp number are public. Do not post information you want to keep private. Our hosting provider (Hostinger), CDN and security provider (Cloudflare), and our own servers process data to run the site. WhatsApp is a separate service with its own privacy policy.</p>
<h2>How long we keep it</h2>
<p>Listings stay live for 30 days and are then unpublished. Backups and security logs may be kept for a limited period for recovery and abuse prevention. You can ask us to remove an ad or your data sooner.</p>
<h2>Cookies</h2>
<p>The public marketplace does not use advertising cookies. WordPress sets cookies only for logged-in administrators. If you accept analytics cookies, Google Analytics 4 may set <code>_ga</code> cookies so we can measure page and listing performance; the tag loads with analytics storage denied until you accept, and you can change your choice by clearing this site's data in your browser.</p>
<h2>Your choices</h2>
<p>Email us to access, correct or delete the data connected to your ad. We may need to verify that the request comes from the person who posted it.</p>
<h2>Security</h2>
<p>We use HTTPS and access controls. No online service can guarantee absolute security.</p>
<h2>Changes</h2>
<p>We may update this policy. The latest version is always on this page.</p>`;

const contact = `<h2>Talk to OhhWowGo</h2>
<p>Questions about an ad, a safety report, or a seller? Email <a href="mailto:${email}">${email}</a>. We usually reply within one business day.</p>
<h2>Report a listing</h2>
<p>Use the report link on the ad and include the listing URL. For urgent safety issues, email us with “URGENT” in the subject.</p>
<h2>Posting help</h2>
<p>Read the <a href="/safety/">Safety &amp; posting rules</a> before you post. Posting is free and does not require an account.</p>
<h2>Business & partnerships</h2>
<p>For verified-seller plans, bulk listings or advertising, email <a href="mailto:${email}">${email}</a> with your business name, city and category.</p>`;

const terms = `<h2>The service</h2>
<p>OhhWowGo is a free classifieds board for Oman and the UAE. We are not a party to any sale, do not hold payments, and do not guarantee any listing, seller or buyer.</p>
<h2>Posting an ad</h2>
<p>You must be at least 18, provide accurate information, own the item or be authorised to sell it, and use a WhatsApp number you control. Post one ad per item and do not duplicate or spam the board.</p>
<h2>Prohibited items and behaviour</h2>
<p>Do not post stolen or counterfeit goods, weapons, drugs, illegal services, recalled safety equipment, personal data, live animals shipped in cargo, or anything illegal in Oman or the UAE. We may remove ads and block users who break these rules.</p>
<h2>Deals and safety</h2>
<p>Buyers and sellers deal directly with each other. Meet in a public place, inspect the item before paying, and never send a deposit before you have seen it. Follow the <a href="/safety/">Safety &amp; posting rules</a>.</p>
<h2>Your content</h2>
<p>You keep ownership of your content and give OhhWowGo a licence to display it on the site and in search or social previews. Do not post content you do not have the rights to use.</p>
<h2>Liability</h2>
<p>The service is provided “as is”. To the extent permitted by law, OhhWowGo is not liable for losses arising from deals between users, user content, downtime or third-party services.</p>
<h2>Changes and contact</h2>
<p>We may update these terms. The latest version is always on this page. Questions: <a href="mailto:${email}">${email}</a>.</p>`;

async function findPage(slug) {
	const res = await fetch(base + '/wp-json/wp/v2/pages?slug=' + encodeURIComponent(slug) + '&status=any&per_page=10', { headers: auth });
	const rows = await res.json();
	return Array.isArray(rows) ? rows[0] || null : null;
}

async function upsert(slug, title, content) {
	const existing = await findPage(slug);
	const url = existing ? base + '/wp-json/wp/v2/pages/' + existing.id : base + '/wp-json/wp/v2/pages';
	const res = await fetch(url, {
		method: 'POST',
		headers: jsonHeaders,
		body: JSON.stringify({ title, content, status: 'publish', slug })
	});
	const data = await res.json();
	console.log(slug, res.status, data.id, data.link, data.status);
	return data;
}

async function main() {
	if (!user || !pass) {
		console.error('Set OWG_APP_USER and OWG_APP_PASS.');
		process.exit(1);
	}

	const privacyPage = await upsert('privacy-policy', 'Privacy Policy', privacy);
	const termsPage = await upsert('terms', 'Terms of Use', terms);
	const contactPage = await upsert('contact', 'Contact OhhWowGo', contact);

	const posts = await (await fetch(base + '/wp-json/wp/v2/posts?per_page=20&status=any', { headers: auth })).json();
	for (const post of Array.isArray(posts) ? posts : []) {
		const title = (post.title && post.title.rendered) || '';
		if (/^Hello world!?$/i.test(title)) {
			const del = await fetch(base + '/wp-json/wp/v2/posts/' + post.id + '?force=true', { method: 'DELETE', headers: auth });
			console.log('removed default post', post.id, del.status);
		}
	}

	console.log('privacy id', privacyPage.id, 'terms id', termsPage.id, 'contact id', contactPage.id);
}

main().catch((error) => {
	console.error('legal pages error:', error.message);
	process.exit(1);
});

// ============================================================================
// OhhWowGo — sync the Websites Workshop process + to-do list
// ============================================================================
// The Workshop API is the same one the admin dashboard uses:
//   POST /api/workshop/process   { key, step, status, note }
//   POST /api/workshop/todo/add  { key, text, suggestion, status }
//
// Usage:
//   ADMIN_TOKEN=... WORKSHOP_BASE=https://whatanagent.duckdns.org \
//     node scripts/owg-workshop-sync.mjs
//
// Add --dry-run to print the plan without writing anything.
// Re-running is safe: process steps are upserts and identical to-dos are skipped.
// ============================================================================

const DRY = process.argv.includes('--dry-run');
const TODOS_ONLY = process.argv.includes('--todos-only');
const key = 'ohhwowgo.com';
const base = String(process.env.WORKSHOP_BASE || 'https://whatanagent.duckdns.org').replace(/\/+$/, '');
const token = String(process.env.ADMIN_TOKEN || '').trim();

if (!token) {
	console.error('ADMIN_TOKEN is required.');
	process.exit(1);
}

const headers = {
	'content-type': 'application/json',
	'x-admin-token': token
};

const steps = [
	['gsc-property', 'blocked', 'Verification meta hook is live and tested. Needs the owner Google account: add a Domain property for ohhwowgo.com and verify by DNS TXT at Hostinger DNS, or use the URL-prefix HTML tag and paste the token in Settings → OhhWowGo SEO.'],
	['index-follow', 'done', 'Live pages output no site-wide noindex; robots.txt allows /. Home, hubs and listings are index,follow. /post/ and /search are intentionally noindex.'],
	['robots-txt', 'done', 'Clean single block at https://ohhwowgo.com/robots.txt. Only https://ohhwowgo.com/sitemap.xml is declared; AI crawlers are allowed; /post/ and /search are disallowed.'],
	['sitemap-google', 'blocked', 'Sitemap is live with 21 listings, market/category hubs and legal/contact pages. Submit it in Search Console after the property is verified; this cannot be done without the owner Google account.'],
	['bing-property', 'blocked', 'IndexNow is live and accepted (HTTP 202), but Bing Webmaster verification still needs the owner Microsoft/Bing account. Use “Import from Google Search Console” once GSC is verified.'],
	['sitemap-bing', 'blocked', 'Submit https://ohhwowgo.com/sitemap.xml in Bing Webmaster Tools after the property is verified.'],
	['indexnow', 'done', 'Key 68813bd2f2740c0a4646f1b08e12103b is served at https://ohhwowgo.com/68813bd2f2740c0a4646f1b08e12103b.txt. Bulk submission of 24 URLs returned HTTP 202. Publishing a listing pings IndexNow automatically.'],
	['canonicals', 'done', 'Canonical tags verified on the home page, market/category hubs, listings and legal pages. Filtered hubs canonicalise to the clean hub URL.'],
	['www-redirect', 'done', 'https://www.ohhwowgo.com/ returns a single 301 to https://ohhwowgo.com/ with the path preserved (Hostinger force_www=false).'],
	['schema', 'done', 'WebSite + Organization on home; Product/Offer + BreadcrumbList on listings; ItemList on the latest-ads slider; FAQPage on the visible FAQ block. JSON-LD parses cleanly.'],
	['internal-links', 'done', 'Header/footer link both markets; home links every live category, market hub and listing; breadcrumbs and related listings link back.'],
	['llms-txt', 'done', 'Served by the theme at /llms.txt (parse_request priority 0) with markets, categories and live listings; Hostinger cache purged after the change.'],
	['ga4', 'blocked', 'GA4 tag + Consent Mode v2 + cookie banner are implemented and tested with a dummy id. Needs the owner GA4 measurement id (G-XXXXXXXXXX) in Settings → OhhWowGo SEO.'],
	['ga4-gsc', 'blocked', 'Requires both a GA4 property and a verified Search Console property. Then link them in GA4 Admin → Product links → Search Console.'],
	['gbp', 'blocked', 'No Google Business Profile yet. Owner must create and verify it (phone/postcard) and decide which Sharjah/Dubai address and phone to publish.'],
	['facebook-page', 'blocked', 'No Facebook Page or Meta token. Owner must create the Page and supply a long-lived Page token; this is off-site, not a theme task.'],
	['linkedin', 'blocked', 'Owner to create the LinkedIn company page with the same logo, description and URL used by the Organization schema.'],
	['directories', 'todo', 'After GSC/GBP: submit tier-1 citations (Google Business Profile, Bing Places, Apple Business Connect, Facebook, LinkedIn, Oman/UAE business directories). Keep the name, address and phone identical everywhere.'],
	['reviews', 'blocked', 'Needs a verified Google Business Profile first; then ask the first 5 real sellers or buyers for a review.'],
	['case-studies', 'na', 'Not applicable to a classifieds marketplace. Replace with seller success stories after 30 days of real listings.'],
	['core-web-vitals', 'doing', 'Mobile layout verified at 390px: no horizontal overflow, 2-card swipe slider, 63px bottom nav, 4:3 images. PageSpeed API quota was exhausted; capture LCP/CLS after GSC/GA4 are connected.'],
	['image-optimisation', 'doing', 'WordPress serves 640x480 and 240x180 sizes at quality 82 with srcset and lazy loading. WebP conversion of the 20 demo photos is the remaining step.'],
	['caching-cdn', 'doing', 'Hostinger CDN is present; static assets carry Cache-Control max-age=2592000; HTML is dynamic (x-hcdn-cache-status: DYNAMIC). Purge route works after every theme change.'],
	['plugin-audit', 'done', 'Only Hostinger platform plugins are active. The homepage emits one stylesheet and two scripts; no page builder, jQuery or SEO-plugin bloat.'],
	['mobile-ux', 'done', 'Verified at 390x844: viewport-fit=cover, safe-area header/footer, sticky bottom nav, sticky WhatsApp CTA on listings, 16px inputs, 44px targets, two-column listing grid, no horizontal overflow.'],
	['https-mixed', 'done', 'No http:// subresources on the homepage; CSP upgrade-insecure-requests is present; the canonical host is HTTPS.'],
	['homepage-copy', 'done', 'H1 “Fresh ads in Oman & the UAE”; title is 44 characters; meta description is 135 characters; the intro moved to the bottom and the duplicate hero search was removed.'],
	['material-meta', 'na', 'No material/product-family pages. Market and category hubs have unique titles and descriptions; filtered hubs are canonicalised and noindexed.'],
	['faq-schema', 'done', 'Visible five-question FAQ block plus FAQPage JSON-LD on the home page.'],
	['alt-text', 'done', 'Every rendered listing image uses the listing title as alt text; decorative category art is aria-hidden.'],
	['nap-consistency', 'na', 'No physical NAP for a classifieds marketplace. The same admin email appears in Organization schema, the footer, the contact page and the privacy page.'],
	['contact-page', 'done', 'Published https://ohhwowgo.com/contact/ (page id 37), linked from the footer; covers reports, posting help and business contact.'],
	['legal-pages', 'done', 'Privacy Policy (GA4 + consent wording), Terms, and Safety & posting rules are published and linked. The cookie banner only appears when GA4 is configured.'],
	['whatsapp-cta', 'done', 'Every listing has a WhatsApp button; mobile listing pages get a sticky WhatsApp bar with the price and city.'],
	['lead-form', 'done', 'Free posting form with nonce, honeypot, timestamp check and IP rate limit; no account and no checkout.'],
	['scrap-market', 'na', 'The whole site is the classifieds marketplace; no separate scrap market is needed.']
];

const todos = [
	['done', 'Remove the duplicate landing-page search bar; keep one header search'],
	['done', 'Move the intro text to the bottom and put the latest ads first'],
	['done', 'Add a sliding latest-ads carousel (5 per view on desktop, 2 per swipe on mobile)'],
	['done', 'Add sticky mobile navigation: Home / UAE / Oman / Post'],
	['done', 'Add a sticky WhatsApp CTA bar on every listing page'],
	['done', 'Add 16px inputs, 44px tap targets and phone safe-area padding'],
	['done', 'Publish the Contact page and link it in the footer'],
	['done', 'Update the Privacy Policy for GA4 and add a consent-gated cookie banner'],
	['done', 'Add Google/Bing verification meta hooks and a GA4 Consent Mode tag'],
	['done', 'Generate and serve the IndexNow key; submit 24 URLs (HTTP 202)'],
	['done', 'Add a visible FAQ block with FAQPage schema'],
	['done', 'Clean robots.txt and declare one sitemap'],
	['done', 'Verify the www → apex 301, canonicals and HTTPS'],
	['done', 'Audit the mobile layout at 390px: no overflow, 4:3 images, 2-card slider'],
	['done', 'Keep only Hostinger platform plugins; the front end emits 1 CSS + 2 JS'],
	['done', 'Publish privacy, terms, safety and contact pages'],
	['blocked', 'Verify ohhwowgo.com in Google Search Console and submit /sitemap.xml', 'Owner: add a Domain property and verify by DNS TXT at Hostinger DNS, or use the URL-prefix HTML tag and paste the token in Settings → OhhWowGo SEO. Then submit https://ohhwowgo.com/sitemap.xml.'],
	['blocked', 'Create the GA4 property and paste the G-XXXXXXXXXX measurement id', 'Owner: create a GA4 property (UAE timezone Asia/Dubai, currency AED; add an Oman stream if needed). Paste the measurement id in Settings → OhhWowGo SEO. Link GA4 to GSC once both exist.'],
	['blocked', 'Verify in Bing Webmaster Tools and submit the sitemap', 'Owner: sign in to Bing Webmaster Tools with the Google account, use “Import from Google Search Console” or paste the msvalidate.01 token, then submit https://ohhwowgo.com/sitemap.xml.'],
	['todo', 'Create the Google Business Profile, Facebook Page and LinkedIn page', 'Owner decisions needed: which address and phone to publish, page/company names, logo files. Send the URLs and the Meta Page token when ready.'],
	['todo', 'Submit tier-1 directory citations and collect the first 5 reviews', 'Use the same name, address, phone and email on every profile. Ask the first five real sellers or buyers for a Google review after the GBP is verified.'],
	['todo', 'Run mobile PageSpeed/Lighthouse and fix the remaining LCP/CLS', 'Measure https://ohhwowgo.com/ and one listing page on mobile. The PageSpeed API quota was exhausted; use Lighthouse locally or the GSC Core Web Vitals report after setup.'],
	['todo', 'Convert the 20 demo photos to WebP and set media-library alt text', 'Keep the existing srcset sizes, but serve WebP where supported. The rendered alt text already uses the listing title; set the media-library alt too for image search.'],
	['blocked', 'Rotate the exposed WordPress password, application password and Workshop ADMIN_TOKEN', 'These credentials were shared in chat. Change the WP admin password, revoke the “ohhwowgo ai” application password, and replace ADMIN_TOKEN 2831 with a long random value in the VPS .env and Workshop.'],
	['todo', 'Decide: keep the 20 demo listings or remove them before real sellers arrive', 'They use invalid WhatsApp placeholders (971000000000 / 96800000000) and fictional sellers. Remove with the demo-remove command or replace them with the first real listings.'],
	['todo', 'Add a real site contact number or WhatsApp to the Contact page', 'The contact page currently uses email only. A monitored WhatsApp number gives buyers a second route and matches the marketplace behaviour.'],
	['todo', 'Re-run the Workshop audit 7 days after GSC/GA4/Bing are connected', 'Check indexed pages, sitemap status, Core Web Vitals and the first queries. Mark the blocked steps done when the accounts are live.']
];

async function api(path, options = {}) {
	const res = await fetch(base + path, {
		...options,
		headers: { ...headers, ...(options.headers || {}) }
	});
	const text = await res.text();
	let data = null;
	try {
		data = JSON.parse(text);
	} catch {
		/* keep raw text */
	}
	if (!res.ok || !data || data.ok !== true) {
		throw new Error(path + ' → HTTP ' + res.status + ' ' + ((data && (data.error || data.code)) || text.slice(0, 200)));
	}
	return data;
}

async function main() {
	console.log('Workshop: ' + base + ' · site: ' + key + (DRY ? ' · DRY RUN' : ''));

	const state = await api('/api/workshop/state', { method: 'GET' });
	const existing = Array.isArray((state.todos || {})[key]) ? state.todos[key] : [];
	const seen = new Set(existing.map((item) => String(item.text || '').trim().toLowerCase()));
	console.log('Existing to-dos: ' + existing.length + ' · existing process steps: ' + Object.keys(((state.process || {})[key] || {}).steps || {}).length);

	if (DRY) {
		console.log('\nProcess plan:');
		for (const [step, status, note] of steps) console.log('  ' + status.padEnd(8) + step.padEnd(22) + note.slice(0, 90));
		console.log('\nTo-do plan:');
		for (const [status, text] of todos) console.log('  ' + status.padEnd(8) + text);
		return;
	}

	let processOk = 0;
	const processErrors = [];
	if (TODOS_ONLY) {
		console.log('Skipping process steps (--todos-only).');
	} else {
		for (const [step, status, note] of steps) {
			try {
				await api('/api/workshop/process', {
					method: 'POST',
					body: JSON.stringify({ key, name: 'OhhWowGo', step, status, note })
				});
				processOk++;
				process.stdout.write('.');
			} catch (error) {
				processErrors.push(error.message);
				process.stdout.write('x');
			}
		}
		console.log('\nProcess steps saved: ' + processOk + '/' + steps.length);
	}

	let todoAdded = 0;
	let todoSkipped = 0;
	const todoErrors = [];
	for (const [status, text, suggestion] of todos) {
		const normal = String(text).trim().toLowerCase();
		if (seen.has(normal)) {
			todoSkipped++;
			continue;
		}
		try {
			await api('/api/workshop/todo/add', {
				method: 'POST',
				body: JSON.stringify({
					key,
					text,
					suggestion: suggestion || '',
					status,
					by: 'owg-workshop-sync',
					byName: 'OhhWowGo launch'
				})
			});
			seen.add(normal);
			todoAdded++;
			process.stdout.write('.');
		} catch (error) {
			todoErrors.push(error.message);
			process.stdout.write('x');
		}
	}
	console.log('\nTo-dos added: ' + todoAdded + ' · skipped (already present): ' + todoSkipped);

	if (processErrors.length) {
		console.log('\nProcess errors:');
		processErrors.forEach((line) => console.log('  ' + line));
	}
	if (todoErrors.length) {
		console.log('\nTo-do errors:');
		todoErrors.forEach((line) => console.log('  ' + line));
	}

	const after = await api('/api/workshop/state', { method: 'GET' });
	const mine = (after.process || {})[key] || {};
	const counts = { done: 0, doing: 0, todo: 0, blocked: 0, na: 0 };
	for (const rec of Object.values(mine.steps || {})) {
		if (counts[rec.status] !== undefined) counts[rec.status]++;
	}
	console.log('\nRead back: ' + counts.done + ' done · ' + counts.doing + ' doing · ' + counts.todo + ' to-do · ' + counts.blocked + ' blocked · ' + counts.na + ' n/a · ' + (after.todos || {})[key]?.length + ' tasks');
}

main().catch((error) => {
	console.error('Workshop sync failed: ' + error.message);
	process.exit(1);
});

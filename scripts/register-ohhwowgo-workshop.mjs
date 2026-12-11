// Register OhhWowGo in the Websites Workshop.
//
// This calls the same endpoint as the "Add website" button in the admin UI
// (POST /api/workshop/site), so the site lands in appData/seoAgent.sites and
// appData/websitesWorkshop exactly where the workshop expects it.
//
// Usage, from the repo root:
//   node --env-file=.env scripts/register-ohhwowgo-workshop.mjs --dry-run
//   node --env-file=.env scripts/register-ohhwowgo-workshop.mjs
//
// If .env is not present, export the variables in the shell instead.
//
// Required
//   ADMIN_TOKEN               the same ADMIN_TOKEN the agent server runs with
//
// Optional
//   WORKSHOP_BASE             default http://127.0.0.1:3000
//   SITE_URL                  default https://ohhwowgo.com (the live canonical host)
//   WP_ADMIN_URL              default https://ohhwowgo.com/wp-admin
//   WP_SITEMAP_URL            default https://ohhwowgo.com/sitemap.xml
//   WP_USER                   workshop-only WordPress username (stored by the workshop)
//   WP_APP_PASSWORD           WordPress application password (stored by the workshop)
//   APPROVED_BY               who approved the access
//
// The script never prints the app password. It is safe to run again: the API is
// an upsert, so a second run updates the record instead of duplicating it.

const DRY = process.argv.includes('--dry-run');
const base = String(process.env.WORKSHOP_BASE || 'http://127.0.0.1:3000').replace(/\/+$/, '');
const token = String(process.env.ADMIN_TOKEN || '').trim();

// The live WordPress Site Address is the apex host; www redirects to it. Keep the
// Workshop key and canonical URLs on the same host. Override SITE_URL if that changes.
const siteUrl = String(process.env.SITE_URL || 'https://ohhwowgo.com');
const payload = {
	name: 'OhhWowGo',
	url: siteUrl,
	cmsPlatform: 'wordpress',
	cmsAdminUrl: String(process.env.WP_ADMIN_URL || 'https://ohhwowgo.com/wp-admin'),
	sitemapUrl: String(process.env.WP_SITEMAP_URL || 'https://ohhwowgo.com/sitemap.xml'),
	approvedBy: String(process.env.APPROVED_BY || ''),
	notes:
		'Classifieds + B2B leads for Oman and the UAE. Free direct posting, WhatsApp contact, AI listing optimiser. Hostinger WordPress origin, Cloudflare edge, VPS for AI/search/backups.'
};

if (process.env.WP_USER) payload.cmsUsername = String(process.env.WP_USER);
if (process.env.WP_APP_PASSWORD) payload.cmsPassword = String(process.env.WP_APP_PASSWORD);

if (DRY) {
	const shown = { ...payload };
	if (shown.cmsPassword) shown.cmsPassword = '[set from WP_APP_PASSWORD]';
	console.log('POST ' + base + '/api/workshop/site');
	console.log(JSON.stringify(shown, null, 2));
	console.log('\nDry run only. Re-run without --dry-run to save it.');
	process.exit(0);
}

if (!token) {
	console.error('ADMIN_TOKEN is not set.');
	console.error('Run with: node --env-file=.env scripts/register-ohhwowgo-workshop.mjs');
	process.exit(1);
}

let res;
try {
	res = await fetch(base + '/api/workshop/site', {
		method: 'POST',
		headers: {
			'content-type': 'application/json',
			'x-admin-token': token
		},
		body: JSON.stringify(payload)
	});
} catch (e) {
	console.error('Could not reach the Workshop at ' + base + ': ' + e.message);
	console.error('Is the agent server running? Start it with `npm start`, or set WORKSHOP_BASE to the deployed admin host.');
	process.exit(1);
}

const text = await res.text();
let data = null;
try {
	data = JSON.parse(text);
} catch {
	/* keep raw text for the error below */
}

if (!res.ok || !data || data.ok !== true) {
	const reason = (data && (data.error || data.code)) || text.slice(0, 300) || 'HTTP ' + res.status;
	console.error('Workshop rejected the site: ' + reason);
	if (res.status === 401) console.error('The token is wrong — use the ADMIN_TOKEN value from the running server environment.');
	if (res.status === 503) console.error('The server has no ADMIN_TOKEN configured, so the workshop gate is closed.');
	process.exit(1);
}

console.log('Added to the Websites Workshop: ' + data.key);
console.log('Next: open the workshop, run Inspect, then tick the approvals it asks for.');

// ============================================================================
// OhhWowGo — Google Search Console + GA4 provisioning
// ============================================================================
// Reuses the existing `seo-agent` service account stored in
// appData/seoAgent.sites[*].gscAccess (the same bot already used for the group's
// other Search Console properties). It never prints the private key.
//
//   node scripts/owg-google-provision.mjs --check
//   OWG_APP_USER=admin OWG_APP_PASS='app password' \
//     node scripts/owg-google-provision.mjs --gsc
//   OWG_APP_USER=admin OWG_APP_PASS='app password' \
//     node scripts/owg-google-provision.mjs --ga4
//
// --gsc: request a META verification token, save it in the theme, verify the
//        URL-prefix property, add the owner email if possible, submit the sitemap.
// --ga4: create (or reuse) a GA4 property + web stream and save the measurement id.
// ============================================================================

import crypto from 'node:crypto';
import { initializeApp } from 'firebase/app';
import { getFirestore, doc, getDoc } from 'firebase/firestore';

const CHECK = process.argv.includes('--check');
const DO_GSC = process.argv.includes('--gsc') || process.argv.includes('--all');
const DO_GA4 = process.argv.includes('--ga4') || process.argv.includes('--all');
const SITE = 'https://ohhwowgo.com/';
const SITEMAP = 'https://ohhwowgo.com/sitemap.xml';
const SITE_KEY = 'ohhwowgo.com';
const OWNER_EMAIL = 'alwaseemsharjah001@gmail.com';
const WP_BASE = 'https://ohhwowgo.com';
const WP_USER = String(process.env.OWG_APP_USER || '');
const WP_PASS = String(process.env.OWG_APP_PASS || '');
const WORKSHOP_BASE = String(process.env.WORKSHOP_BASE || 'https://whatanagent.duckdns.org').replace(/\/+$/, '');
const WORKSHOP_TOKEN = String(process.env.ADMIN_TOKEN || '').trim();

const firebaseConfig = {
	apiKey: 'AIzaSyDGhwmtpHazLrDWDXjK3WoGPh610mrJeaI',
	authDomain: 'whatanagent-a1e59.firebaseapp.com',
	projectId: 'whatanagent-a1e59',
	storageBucket: 'whatanagent-a1e59.firebasestorage.app',
	messagingSenderId: '410197132578',
	appId: '1:410197132578:web:97cfc3ae33f39ed3df917b'
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const b64url = (value) => Buffer.from(value).toString('base64url');

function apiError(label, status, text) {
	return new Error(label + ' → HTTP ' + status + ' ' + String(text || '').replace(/\s+/g, ' ').slice(0, 500));
}

async function googleToken(serviceAccount, scopes) {
	const now = Math.floor(Date.now() / 1000);
	const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
	const claims = b64url(JSON.stringify({
		iss: serviceAccount.client_email,
		scope: scopes.join(' '),
		aud: 'https://oauth2.googleapis.com/token',
		iat: now,
		exp: now + 3600
	}));
	const input = header + '.' + claims;
	const signature = crypto.sign('RSA-SHA256', Buffer.from(input), serviceAccount.private_key).toString('base64url');
	const assertion = input + '.' + signature;
	const res = await fetch('https://oauth2.googleapis.com/token', {
		method: 'POST',
		headers: { 'content-type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams({
			grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
			assertion
		})
	});
	const text = await res.text();
	let data = null;
	try { data = JSON.parse(text); } catch { /* raw */ }
	if (!res.ok || !data || !data.access_token) throw apiError('Google token', res.status, text);
	return data.access_token;
}

async function googleFetch(token, method, url, body) {
	const res = await fetch(url, {
		method,
		headers: {
			authorization: 'Bearer ' + token,
			...(body ? { 'content-type': 'application/json' } : {})
		},
		body: body ? JSON.stringify(body) : undefined
	});
	const text = await res.text();
	let data = null;
	try { data = text ? JSON.parse(text) : null; } catch { /* raw */ }
	if (!res.ok) throw apiError(method + ' ' + url, res.status, text);
	return { status: res.status, data, text };
}

async function loadServiceAccount() {
	const app = initializeApp(firebaseConfig, 'owg-google-' + Date.now());
	const db = getFirestore(app);
	const snap = await getDoc(doc(db, 'appData', 'seoAgent'));
	if (!snap.exists()) throw new Error('appData/seoAgent does not exist');
	const sites = snap.data().sites || {};
	const keys = Object.keys(sites).sort((a, b) => (a === 'alqaryangroup.com' ? -1 : b === 'alqaryangroup.com' ? 1 : 0));
	for (const key of keys) {
		const raw = sites[key] && sites[key].gscAccess;
		if (!raw) continue;
		let parsed = raw;
		if (typeof raw === 'string') {
			try { parsed = JSON.parse(raw); } catch { continue; }
		}
		if (parsed && parsed.client_email && parsed.private_key) {
			return { serviceAccount: parsed, source: key };
		}
	}
	throw new Error('No usable service account in appData/seoAgent.sites[*].gscAccess');
}

function wpAuth() {
	if (!WP_USER || !WP_PASS) throw new Error('Set OWG_APP_USER and OWG_APP_PASS for WordPress REST.');
	return 'Basic ' + Buffer.from(WP_USER + ':' + WP_PASS).toString('base64');
}

async function wpJson(method, path, body) {
	const auth = wpAuth();
	const res = await fetch(WP_BASE + path, {
		method,
		headers: {
			authorization: auth,
			'user-agent': 'Mozilla/5.0',
			...(body ? { 'content-type': 'application/json' } : {})
		},
		body: body ? JSON.stringify(body) : undefined
	});
	const text = await res.text();
	let data = null;
	try { data = JSON.parse(text); } catch { /* raw */ }
	if (!res.ok) throw apiError('WordPress ' + path, res.status, text);
	return data;
}

async function setSeoOption(payload) {
	const data = await wpJson('POST', '/wp-json/owg/v1/seo-settings', payload);
	console.log('Saved in WordPress:', Object.keys(payload).join(', '));
	return data;
}

async function purgeCache() {
	try {
		await wpJson('DELETE', '/wp-json/hostinger-tools-plugin/v1/clear-cache');
		console.log('Hostinger cache purged.');
	} catch (error) {
		console.log('Cache purge skipped:', error.message);
	}
}

async function listGscSites(token) {
	const { data } = await googleFetch(token, 'GET', 'https://www.googleapis.com/webmasters/v3/sites');
	return (data && data.siteEntry) || [];
}

async function verifyGsc(serviceAccount) {
	if (!WP_USER || !WP_PASS) throw new Error('Set OWG_APP_USER and OWG_APP_PASS for --gsc.');
	const scopes = [
		'https://www.googleapis.com/auth/webmasters',
		'https://www.googleapis.com/auth/siteverification'
	];
	const token = await googleToken(serviceAccount, scopes);

	const existing = await listGscSites(token);
	const already = existing.find((site) => site.siteUrl === SITE || site.siteUrl === 'sc-domain:ohhwowgo.com');
	if (already) {
		console.log('Search Console already lists ' + already.siteUrl + ' (' + already.permissionLevel + ').');
	} else {
		console.log('Requesting a META verification token for ' + SITE);
		const tokenRes = await googleFetch(token, 'POST', 'https://www.googleapis.com/siteVerification/v1/token', {
			site: { type: 'SITE', identifier: SITE },
			verificationMethod: 'META'
		});
		const verificationToken = tokenRes.data && tokenRes.data.token;
		if (!verificationToken) throw new Error('Site Verification API returned no token.');

		await setSeoOption({ gsc_verify: verificationToken });
		await purgeCache();
		console.log('Verification meta is live; waiting 6s before Google fetches it…');
		await sleep(6000);

		try {
			const verified = await googleFetch(token, 'POST', 'https://www.googleapis.com/siteVerification/v1/webResource?verificationMethod=META', {
				site: { type: 'SITE', identifier: SITE }
			});
			console.log('GSC verified:', verified.status, verified.data && verified.data.id ? 'webResource ' + verified.data.id : 'ok');
			const owners = Array.isArray(verified.data && verified.data.owners) ? verified.data.owners.slice() : [];
			if (!owners.includes(OWNER_EMAIL)) {
				try {
					await googleFetch(token, 'PUT', 'https://www.googleapis.com/siteVerification/v1/webResource/' + encodeURIComponent(verified.data.id), {
						id: verified.data.id,
						site: { type: 'SITE', identifier: SITE },
						owners: owners.concat(OWNER_EMAIL)
					});
					console.log('Added ' + OWNER_EMAIL + ' as a verified owner.');
				} catch (error) {
					console.log('Could not add the owner email (add it in the GSC UI):', error.message);
				}
			}
		} catch (error) {
			console.log('Verification failed:', error.message);
			console.log('The meta token is saved in Settings → OhhWowGo SEO, so it can be retried.');
			return false;
		}
	}

	try {
		const siteEnc = encodeURIComponent(SITE);
		const sitemapEnc = encodeURIComponent(SITEMAP);
		const submitted = await googleFetch(token, 'PUT', 'https://www.googleapis.com/webmasters/v3/sites/' + siteEnc + '/sitemaps/' + sitemapEnc);
		console.log('Sitemap submitted to Search Console:', submitted.status === 204 ? '204 No Content / accepted' : submitted.status);
	} catch (error) {
		console.log('Sitemap submission failed:', error.message);
		return false;
	}
	return true;
}

async function findProperty(token, accountName) {
	const list = await googleFetch(token, 'GET', 'https://analyticsadmin.googleapis.com/v1beta/properties?filter=' + encodeURIComponent('parent:' + accountName));
	const properties = (list.data && list.data.properties) || [];
	return properties.find((property) => property.displayName === 'OhhWowGo') || null;
}

async function verifyGa4(serviceAccount) {
	if (!WP_USER || !WP_PASS) throw new Error('Set OWG_APP_USER and OWG_APP_PASS for --ga4.');
	const scopes = [
		'https://www.googleapis.com/auth/analytics.readonly',
		'https://www.googleapis.com/auth/analytics.edit'
	];
	const token = await googleToken(serviceAccount, scopes);

	const accounts = await googleFetch(token, 'GET', 'https://analyticsadmin.googleapis.com/v1beta/accounts');
	const list = (accounts.data && accounts.data.accounts) || [];
	if (!list.length) {
		console.log('The service account cannot see any GA4 account. GA4 stays blocked.');
		return false;
	}
	console.log('GA4 accounts visible to the service account:');
	list.forEach((account) => console.log('  ' + account.name + ' · ' + account.displayName));

	for (const account of list) {
		let property = await findProperty(token, account.name);
		if (!property) {
			try {
				const created = await googleFetch(token, 'POST', 'https://analyticsadmin.googleapis.com/v1beta/properties', {
					parent: account.name,
					displayName: 'OhhWowGo',
					timeZone: 'Asia/Dubai',
					currencyCode: 'AED',
					industryCategory: 'SHOPPING'
				});
				property = created.data;
				console.log('Created GA4 property ' + property.name + ' under ' + account.name + '.');
			} catch (error) {
				console.log('Could not create a property under ' + account.name + ': ' + error.message);
				continue;
			}
		} else {
			console.log('Reusing GA4 property ' + property.name + ' under ' + account.name + '.');
		}

		const streams = await googleFetch(token, 'GET', 'https://analyticsadmin.googleapis.com/v1beta/' + property.name + '/dataStreams');
		const webStreams = (streams.data && streams.data.dataStreams) || [];
		let stream = webStreams.find((item) => item.type === 'WEB_DATA_STREAM' && item.webStreamData && item.webStreamData.defaultUri && item.webStreamData.defaultUri.indexOf('ohhwowgo.com') !== -1);
		if (!stream) {
			try {
				const created = await googleFetch(token, 'POST', 'https://analyticsadmin.googleapis.com/v1beta/' + property.name + '/dataStreams', {
					type: 'WEB_DATA_STREAM',
					displayName: 'OhhWowGo Website',
					webStreamData: { defaultUri: 'https://ohhwowgo.com' }
				});
				stream = created.data;
				console.log('Created web stream ' + stream.name + '.');
			} catch (error) {
				console.log('Could not create a web stream: ' + error.message);
				continue;
			}
		}
		const measurementId = stream && stream.webStreamData && stream.webStreamData.measurementId;
		if (!measurementId) {
			console.log('No measurement id returned for ' + property.name + '.');
			continue;
		}
		await setSeoOption({ ga4_id: measurementId });
		await purgeCache();
		console.log('GA4 measurement id saved: ' + measurementId);
		return true;
	}
	return false;
}

async function workshopStep(step, status, note) {
	if (!WORKSHOP_TOKEN) return;
	const res = await fetch(WORKSHOP_BASE + '/api/workshop/process', {
		method: 'POST',
		headers: { 'content-type': 'application/json', 'x-admin-token': WORKSHOP_TOKEN },
		body: JSON.stringify({ key: SITE_KEY, name: 'OhhWowGo', step, status, note })
	});
	const text = await res.text();
	if (!res.ok) console.log('Workshop step ' + step + ' failed: HTTP ' + res.status + ' ' + text.slice(0, 200));
	else console.log('Workshop step ' + step + ' → ' + status);
}

async function main() {
	const { serviceAccount, source } = await loadServiceAccount();
	console.log('Service account: ' + serviceAccount.client_email + ' (from ' + source + ')');

	if (CHECK) {
		const gscToken = await googleToken(serviceAccount, ['https://www.googleapis.com/auth/webmasters.readonly', 'https://www.googleapis.com/auth/analytics.readonly']);
		const sites = await listGscSites(gscToken);
		console.log('\nSearch Console sites visible to this service account:');
		sites.forEach((site) => console.log('  ' + site.siteUrl + ' · ' + site.permissionLevel));
		const accounts = await googleFetch(gscToken, 'GET', 'https://analyticsadmin.googleapis.com/v1beta/accounts');
		const list = (accounts.data && accounts.data.accounts) || [];
		console.log('\nGA4 accounts visible:');
		list.forEach((account) => console.log('  ' + account.name + ' · ' + account.displayName));
		return;
	}

	let gscOk = false;
	let ga4Ok = false;
	if (DO_GSC) {
		try {
			gscOk = await verifyGsc(serviceAccount);
		} catch (error) {
			console.log('GSC failed:', error.message);
		}
	}
	if (DO_GA4) {
		try {
			ga4Ok = await verifyGa4(serviceAccount);
		} catch (error) {
			console.log('GA4 failed:', error.message);
		}
	}

	if (gscOk) {
		await workshopStep('gsc-property', 'done', 'Verified with the existing seo-agent service account via the META tag on https://ohhwowgo.com/. Owner email added where the API allowed it. Sitemap submitted.');
		await workshopStep('sitemap-google', 'done', 'Submitted https://ohhwowgo.com/sitemap.xml to Google Search Console via the Webmasters API.');
	}
	if (ga4Ok) {
		await workshopStep('ga4', 'done', 'GA4 property “OhhWowGo” created (Asia/Dubai, AED) with a web stream for https://ohhwowgo.com. Measurement id saved in Settings → OhhWowGo SEO.');
		await workshopStep('ga4-gsc', 'todo', 'Link the GA4 property to Search Console in GA4 Admin → Product links → Search Console. The Admin API does not expose that link.');
	}
}

main().catch((error) => {
	console.error('Provision failed:', error.message);
	process.exit(1);
});

// ============================================================================
// 🛍️ OhhWowGo — AI listing draft endpoint
// ============================================================================
// WordPress calls this server-to-server with a shared secret. The model key
// never reaches the browser. The system prompt is byte-identical on every call
// (so the provider can cache it); all per-listing data sits at the end in the
// user message, per the prompt-cache contract in AGENTS.md.
//
//   POST /api/owg/ai-draft
//   header: x-owg-secret: <OWG_AI_SECRET>
//   body:   { market, category, type, title, notes, price, city, condition }
//   200:    { ok: true, title, description }
//
// Environment:
//   OWG_AI_SECRET      required; fail closed when missing
//   QWEN_API_KEY       required (or DASHSCOPE_API_KEY)
//   QWEN_BASE_URL      optional; defaults to the DashScope compatible endpoint
//   OWG_AI_MODEL       optional; defaults to QWEN_TEXT_MODEL
// ============================================================================
import crypto from 'node:crypto';
import { QWEN_TEXT_MODEL, DASHSCOPE_COMPAT_BASE } from './aiProviders.mjs';
import { orderParts, cachedTokensFrom, cacheStats, logCacheShape, stableFingerprint } from './promptCache.mjs';
import { recordAiCall } from './aiTracker.mjs';

const MARKETS = {
	uae: {
		name: 'United Arab Emirates',
		short: 'UAE',
		currency: 'AED',
		cities: ['dubai', 'abu-dhabi', 'sharjah', 'ajman', 'al-ain', 'ras-al-khaimah', 'fujairah', 'umm-al-quwain']
	},
	oman: {
		name: 'Oman',
		short: 'OM',
		currency: 'OMR',
		cities: ['muscat', 'seeb', 'sohar', 'salalah', 'nizwa', 'sur', 'bawshar', 'muttrah', 'rustaq', 'barka', 'khasab', 'ibri', 'al-buraimi', 'suwaiq']
	}
};

// Names must match ohhwowgo-wp/inc/helpers.php. Validation only; the prompt uses
// the label the WordPress site sends after checking its own allowlist.
const CATEGORIES = {
	motors: 'Motors',
	property: 'Property',
	'mobiles': 'Mobiles & Electronics',
	home: 'Home & Furniture',
	jobs: 'Jobs',
	services: 'Services',
	business: 'Business & Industrial',
	fashion: 'Fashion & Beauty',
	'kids-pets': 'Kids & Pets',
	leisure: 'Sports & Leisure'
};

const TYPES = {
	sell: 'For sale',
	rent: 'For rent',
	job: 'Job',
	service: 'Service',
	wanted: 'Wanted'
};

const CITY_NAMES = {
	uae: {
		dubai: 'Dubai',
		'abu-dhabi': 'Abu Dhabi',
		sharjah: 'Sharjah',
		ajman: 'Ajman',
		'al-ain': 'Al Ain',
		'ras-al-khaimah': 'Ras Al Khaimah',
		fujairah: 'Fujairah',
		'umm-al-quwain': 'Umm Al Quwain'
	},
	oman: {
		muscat: 'Muscat',
		seeb: 'Seeb',
		sohar: 'Sohar',
		salalah: 'Salalah',
		nizwa: 'Nizwa',
		sur: 'Sur',
		bawshar: 'Bawshar',
		muttrah: 'Muttrah',
		rustaq: 'Rustaq',
		barka: 'Barka',
		khasab: 'Khasab',
		ibri: 'Ibri',
		'al-buraimi': 'Al Buraimi',
		suwaiq: 'Suwaiq'
	}
};

// Stable prefix. Do not add per-listing values here.
const SYSTEM_PROMPT = `You write classified ads for OhhWowGo, a marketplace for Oman and the United Arab Emirates.

Reply with JSON only, with exactly two keys: "title" and "description".

Rules:
- title: 6 to 90 characters. Specific, plain text, sentence case. No ALL CAPS, no emojis, no phone numbers, no links, no quotation marks around it.
- description: two short paragraphs separated by a blank line. 50 to 110 words. Plain English. Use only facts present in the input. Never invent specifications, history, documents, warranties or a price. If a detail is missing, leave it out.
- End the description with: "Message me on WhatsApp for more photos and details."
- Do not mention AI, OhhWowGo, "this listing" or the posting process.
- Jobs: describe the role, requirements and salary only if stated.
- Wanted ads: describe what the buyer is looking for and the budget only if stated.
- Services: describe the service, coverage area and starting price only if stated.
- No contact details, no promises, no legal or safety claims.`;

const RATE_LIMIT = 120;
const RATE_WINDOW_MS = 60 * 60 * 1000;
const hits = new Map();
let shapeLogged = false;

function secretMatches(supplied, expected) {
	const a = Buffer.from(String(supplied || ''));
	const b = Buffer.from(String(expected || ''));
	if (!a.length || a.length !== b.length) return false;
	try {
		return crypto.timingSafeEqual(a, b);
	} catch {
		return false;
	}
}

function clientIp(req) {
	const raw = String(
		req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.ip || ''
	).split(',')[0].trim();
	return raw.slice(0, 80);
}

function allowed(ip) {
	const now = Date.now();
	const rec = hits.get(ip);
	if (!rec || rec.until < now) {
		hits.set(ip, { count: 1, until: now + RATE_WINDOW_MS });
		if (hits.size > 2000) hits.clear();
		return true;
	}
	if (rec.count >= RATE_LIMIT) return false;
	rec.count += 1;
	return true;
}

function cleanText(value, limit) {
	return String(value == null ? '' : value)
		.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
		.trim()
		.slice(0, limit);
}

function cleanMultiline(value, limit) {
	return String(value == null ? '' : value)
		.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
		.replace(/\r\n/g, '\n')
		.trim()
		.slice(0, limit);
}

function parseModelJson(text) {
	const cleaned = String(text || '').replace(/```(?:json)?/gi, '').trim();
	try {
		return JSON.parse(cleaned);
	} catch {
		/* try the first object in the string */
	}
	const start = cleaned.indexOf('{');
	const end = cleaned.lastIndexOf('}');
	if (start >= 0 && end > start) {
		try {
			return JSON.parse(cleaned.slice(start, end + 1));
		} catch {
			return null;
		}
	}
	return null;
}

function normaliseInput(body) {
	const market = String(body.market || '').trim();
	const category = String(body.category || '').trim();
	const type = String(body.type || '').trim();
	const city = String(body.city || '').trim();
	const condition = String(body.condition || '').trim();

	return {
		market,
		category,
		type,
		city,
		condition,
		title: cleanText(body.title, 200),
		notes: cleanMultiline(body.notes, 1200),
		price: cleanText(body.price, 30)
	};
}

function buildUserPrompt(input) {
	const market = MARKETS[input.market];
	const city = CITY_NAMES[input.market] && CITY_NAMES[input.market][input.city] ? CITY_NAMES[input.market][input.city] : '';
	const condition = ['new', 'used', 'refurbished'].includes(input.condition) ? input.condition : '';
	const price = input.price ? `${market.currency} ${input.price.replace(/[^\d.,]/g, '')}` : '';

	// Semi-stable facts first, the seller's own text last.
	return orderParts({
		stable: [],
		semi: [
			[
				`MARKET: ${market.name} (${market.short})`,
				`CATEGORY: ${CATEGORIES[input.category]}`,
				`TYPE: ${TYPES[input.type]}`,
				city ? `CITY: ${city}` : '',
				condition ? `CONDITION: ${condition}` : '',
				price ? `PRICE: ${price}` : ''
			]
				.filter(Boolean)
				.join('\n')
		],
		volatile: [
			[
				`SELLER'S DRAFT TITLE: ${input.title || '(none)'}`,
				'DETAILS THE SELLER TYPED:',
				input.notes || '(none)',
				'',
				'Write the JSON now.'
			].join('\n')
		]
	});
}

async function callModel({ input, apiKey, baseUrl, model }) {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), 25000);
	try {
		const response = await fetch(baseUrl.replace(/\/+$/, '') + '/chat/completions', {
			method: 'POST',
			headers: {
				'content-type': 'application/json',
				authorization: `Bearer ${apiKey}`
			},
			body: JSON.stringify({
				model,
				messages: [
					{ role: 'system', content: SYSTEM_PROMPT },
					{ role: 'user', content: buildUserPrompt(input) }
				],
				max_tokens: 260,
				temperature: 0.4,
				enable_thinking: false,
				stream: false
			}),
			signal: controller.signal
		});

		const text = await response.text();
		let data = null;
		try {
			data = JSON.parse(text);
		} catch {
			data = null;
		}
		if (!response.ok) {
			const message = (data && (data.error?.message || data.message)) || text.slice(0, 200) || 'Provider error';
			const error = new Error(String(message));
			error.status = response.status;
			error.providerBody = text.slice(0, 500);
			throw error;
		}
		const content = data?.choices?.[0]?.message?.content;
		if (!content) throw new Error('The provider returned no content.');
		const parsed = parseModelJson(content);
		if (!parsed) throw new Error('The provider returned non-JSON content.');

		const title = cleanText(parsed.title, 95);
		const description = cleanMultiline(parsed.description, 900);
		if (title.length < 6 || description.length < 20) {
			throw new Error('The provider returned an incomplete draft.');
		}

		return { data, content, title, description };
	} finally {
		clearTimeout(timer);
	}
}

/**
 * Register the route on the existing Express app.
 *
 * @param {import('express').Express} app
 */
export function registerOhhwowgoAiRoutes(app) {
	app.post('/api/owg/ai-draft', async (req, res) => {
		const secret = String(process.env.OWG_AI_SECRET || '');
		if (!secret) {
			return res.status(503).json({ ok: false, error: 'AI draft is not configured on this server.' });
		}
		if (!secretMatches(req.get('x-owg-secret'), secret)) {
			return res.status(401).json({ ok: false, error: 'Unauthorized.' });
		}

		const ip = clientIp(req);
		if (ip && !allowed(ip)) {
			return res.status(429).json({ ok: false, error: 'Too many drafts. Try again later.' });
		}

		const input = normaliseInput(req.body || {});
		if (!MARKETS[input.market]) return res.status(400).json({ ok: false, error: 'Unknown market.' });
		if (!CATEGORIES[input.category]) return res.status(400).json({ ok: false, error: 'Unknown category.' });
		if (!TYPES[input.type]) return res.status(400).json({ ok: false, error: 'Unknown type.' });
		if (input.city && !(CITY_NAMES[input.market] || {})[input.city]) {
			input.city = '';
		}
		if (input.title.length < 6 && input.notes.length < 6) {
			return res.status(400).json({ ok: false, error: 'Add a working title or a few details first.' });
		}

		if (!shapeLogged) {
			shapeLogged = true;
			logCacheShape(
				'OhhWowGo listing draft',
				cacheStats({ stable: [SYSTEM_PROMPT], semi: [], volatile: [buildUserPrompt(input)] }),
				stableFingerprint(SYSTEM_PROMPT)
			);
		}

		const apiKey = String(process.env.QWEN_API_KEY || process.env.DASHSCOPE_API_KEY || '');
		const baseUrl = String(process.env.QWEN_BASE_URL || DASHSCOPE_COMPAT_BASE);
		const model = String(process.env.OWG_AI_MODEL || QWEN_TEXT_MODEL);
		if (!apiKey) {
			return res.status(503).json({ ok: false, error: 'AI key is not configured on this server.' });
		}

		try {
			const result = await callModel({ input, apiKey, baseUrl, model });
			const usage = result.data?.usage || {};
			recordAiCall({
				provider: 'qwen',
				model,
				area: 'OhhWowGo listing draft',
				tokensIn: Number(usage.prompt_tokens) || 0,
				tokensOut: Number(usage.completion_tokens) || 0,
				cachedTokens: cachedTokensFrom(result.data),
				prompt: buildUserPrompt(input),
				response: result.content
			});
			return res.json({ ok: true, title: result.title, description: result.description });
		} catch (error) {
			console.warn('[OWG-AI] draft failed:', error.message);
			return res.status(502).json({ ok: false, error: 'The AI draft failed. Try again in a moment.' });
		}
	});
}

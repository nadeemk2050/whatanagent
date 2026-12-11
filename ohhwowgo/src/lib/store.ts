// Storage for listings posted through the site.
//
// Cloudflare KV is the production store:
//   listing:<id>  full listing JSON (+ a compact summary in the key metadata)
//   img:<id>      one JPEG, with the content type in the metadata
// The home and category pages read key metadata, so a screen of cards costs one
// list() call instead of one read per listing. R2 is used automatically when a
// MEDIA binding exists.
//
// With no KV binding (local `vite dev`, `npm test`) everything falls back to
// module memory, so the posting flow and the tests work end to end. Memory is
// per-process and never persisted — do not rely on it in production.
import type { Listing, PhotoRef } from './market';
import { allLive, isLive } from './market';
import { categoryBySlug, countryBySlug, isCity, slugify, typeBySlug } from './site';

export type KV = {
	get(key: string, type?: 'text' | 'json' | 'arrayBuffer'): Promise<any>;
	put(key: string, value: any, opts?: { metadata?: unknown; expirationTtl?: number }): Promise<void>;
	delete(key: string): Promise<void>;
	list(opts?: { prefix?: string; limit?: number; cursor?: string }): Promise<{
		keys: { name: string; metadata?: any }[];
		list_complete: boolean;
		cursor?: string;
	}>;
};

export type R2Like = {
	put(
		key: string,
		value: ArrayBuffer,
		opts?: { httpMetadata?: { contentType?: string; cacheControl?: string } }
	): Promise<unknown>;
	get(key: string): Promise<{
		arrayBuffer(): Promise<ArrayBuffer>;
		httpMetadata?: { contentType?: string };
	} | null>;
};

export type Env = {
	MARKET?: KV;
	MEDIA?: R2Like;
	QWEN_API_KEY?: string;
	DASHSCOPE_API_KEY?: string;
	AI_BASE_URL?: string;
	AI_MODEL?: string;
};

export type Summary = {
	id: string;
	slug: string;
	title: string;
	summary: string;
	country: string;
	category: string;
	type: string;
	price: number | null;
	currency: string;
	priceUnit?: string;
	priceFrom?: boolean;
	negotiable?: boolean;
	city: string;
	area?: string;
	condition?: string;
	publishedAt: string;
	expiresAt: string;
	photos: string[];
	priceNote?: string;
	posted: true;
};

export const MAX_PHOTOS = 4;
export const PHOTO_BYTES = 600 * 1024;
const LISTING_DAYS = 30;
const POSTS_PER_10_MIN = 3;

const memoryListings = new Map<string, Listing>();
const memoryMedia = new Map<string, { bytes: Uint8Array; type: string }>();
const memoryRate = new Map<string, { count: number; until: number }>();

export function newId(): string {
	return 'owg-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
}

function today(): string {
	return new Date().toISOString().slice(0, 10);
}

function summaryOf(l: Listing): Summary {
	const text = (l.description || '').replace(/\s+/g, ' ').trim();
	return {
		id: l.id,
		slug: l.slug,
		title: l.title,
		summary: text.length > 160 ? text.slice(0, 157).trimEnd() + '…' : text,
		country: l.country,
		category: l.category,
		type: l.type,
		price: l.price,
		currency: l.currency,
		priceUnit: l.priceUnit,
		priceFrom: l.priceFrom,
		negotiable: l.negotiable,
		city: l.city,
		area: l.area,
		condition: l.condition,
		publishedAt: l.publishedAt,
		expiresAt: l.expiresAt,
		photos: (l.photos || []).map((p) => (typeof p === 'string' ? p : p.id)),
		priceNote: '',
		posted: true
	};
}

export async function postedSummaries(env?: Env): Promise<Summary[]> {
	const kv = env?.MARKET;
	const out: Summary[] = [];

	if (kv) {
		let cursor: string | undefined;
		do {
			const page = await kv.list({ prefix: 'listing:', limit: 400, cursor });
			for (const k of page.keys) {
				const s = k.metadata as Summary | undefined;
				if (s && s.slug && isLive(s)) out.push(s);
			}
			cursor = page.list_complete ? undefined : page.cursor;
		} while (cursor);
	} else {
		for (const l of memoryListings.values()) {
			if (isLive(l)) out.push(summaryOf(l));
		}
	}

	return out.sort((a, b) => (a.publishedAt < b.publishedAt ? 1 : -1));
}

/** Seed listings (shipped with the app) plus everything posted through the form. */
export async function mergedLive(env?: Env): Promise<(Listing | Summary)[]> {
	const posted = await postedSummaries(env);
	const postedSlugs = new Set(posted.map((s) => s.slug));
	const seed = allLive().filter((l) => !postedSlugs.has(l.slug));
	return [...posted, ...seed].sort((a, b) => (a.publishedAt < b.publishedAt ? 1 : -1));
}

export async function getPosted(env: Env | undefined, slug: string): Promise<Listing | null> {
	const kv = env?.MARKET;
	if (kv) {
		const found = (await postedSummaries(env)).find((s) => s.slug === slug);
		if (!found) return null;
		const raw = await kv.get('listing:' + found.id, 'text');
		if (!raw) return null;
		try {
			const listing = JSON.parse(String(raw)) as Listing;
			return isLive(listing) ? listing : null;
		} catch {
			return null;
		}
	}
	for (const listing of memoryListings.values()) {
		if (listing.slug === slug && isLive(listing)) return listing;
	}
	return null;
}

export async function getMedia(env: Env | undefined, id: string) {
	if (!/^[a-z0-9-]{6,90}$/i.test(id)) return null;

	if (env?.MEDIA) {
		try {
			const obj = await env.MEDIA.get('img/' + id);
			if (obj) {
				return {
					bytes: await obj.arrayBuffer(),
					type: obj.httpMetadata?.contentType || 'image/jpeg'
				};
			}
		} catch {
			/* fall through to KV */
		}
	}

	const kv = env?.MARKET;
	if (kv) {
		const buf = await kv.get('img:' + id, 'arrayBuffer');
		if (!buf) return null;
		const listed = await kv.list({ prefix: 'img:' + id, limit: 1 });
		const type = listed.keys[0]?.metadata?.type || 'image/jpeg';
		return { bytes: buf as ArrayBuffer, type };
	}

	const held = memoryMedia.get(id);
	return held || null;
}

// ---------------------------------------------------------------- validation
export type PostInput = {
	title: string;
	description: string;
	country: string;
	category: string;
	type: string;
	price?: string | number | null;
	priceUnit?: string;
	priceFrom?: boolean;
	negotiable?: boolean;
	city: string;
	area?: string;
	condition?: string;
	contactName: string;
	whatsapp: string;
	agree?: boolean;
	photos?: { dataUrl: string; w?: number; h?: number }[];
	hp?: string;
};

function cleanPrice(v: unknown): number | null | 'bad' {
	if (v == null || String(v).trim() === '') return null;
	const n = Number(String(v).replace(/[,\s]/g, ''));
	if (!Number.isFinite(n) || n < 0 || n > 9_999_999_999) return 'bad';
	return Math.round(n * 100) / 100;
}

export function normaliseWhatsApp(raw: unknown, countrySlug: string): string {
	let digits = String(raw || '').replace(/\D/g, '');
	if (digits.startsWith('00')) digits = digits.slice(2);
	const dial = String(countryBySlug(countrySlug)?.dial || '').replace(/\D/g, '');
	if (!digits) return '';
	if (digits.startsWith('0') && dial) digits = dial + digits.slice(1);
	else if (dial && !digits.startsWith(dial) && digits.length <= 10) digits = dial + digits;
	return digits;
}

export function validatePost(b: PostInput): string {
	if (String(b.hp || '').trim()) return 'Rejected.';

	const title = String(b.title || '').trim();
	if (title.length < 6) return 'Give the ad a clear title (at least 6 characters).';
	if (title.length > 100) return 'Title is too long (max 100 characters).';

	const desc = String(b.description || '').trim();
	if (desc.length < 20) return 'Add a few details (at least 20 characters) so buyers know what to expect.';
	if (desc.length > 5000) return 'Description is too long (max 5,000 characters).';

	if (!countryBySlug(b.country)) return 'Choose the market: UAE or Oman.';
	if (!categoryBySlug(b.category)) return 'Choose a category.';
	if (!typeBySlug(b.type)) return 'Choose the ad type.';
	if (!isCity(b.country, b.city)) return 'Choose a city.';
	if (String(b.area || '').trim().length > 60) return 'Area is too long (max 60 characters).';

	const price = cleanPrice(b.price);
	if (price === 'bad') return 'Enter the price as a number, for example 25000.';
	if (price != null && b.type === 'rent' && price <= 0) return 'Enter the monthly or yearly rent.';
	if (price == null && (b.type === 'sell' || b.type === 'rent')) {
		return b.type === 'rent' ? 'Enter the rent.' : 'Enter a price, or 0 if you are giving it away.';
	}
	if (price == null && b.type === 'job') {
		// Salary is optional; the card says "Salary not stated".
	}
	const unit = String(b.priceUnit || 'total');
	if (!['total', 'month', 'year'].includes(unit)) return 'Choose a valid price period.';

	const name = String(b.contactName || '').trim();
	if (name.length < 2) return 'Add your name so buyers know who they are dealing with.';
	if (name.length > 60) return 'Name is too long (max 60 characters).';

	const wa = normaliseWhatsApp(b.whatsapp, b.country);
	if (wa.length < 10 || wa.length > 15) {
		return 'Enter a WhatsApp number with the country code, for example +971 50 123 4567.';
	}

	const photos = Array.isArray(b.photos) ? b.photos : [];
	if (photos.length > MAX_PHOTOS) return 'Up to ' + MAX_PHOTOS + ' photos per ad.';

	if (!b.agree) return 'Please confirm the ad follows the posting rules.';
	return '';
}

export function decodeDataUrl(dataUrl: string): { bytes: Uint8Array; type: string } | null {
	const m = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
	if (!m) return null;
	const bin = atob(m[2]);
	const bytes = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
	if (bytes.length > PHOTO_BYTES) return null;
	return { bytes, type: m[1] === 'image/jpg' ? 'image/jpeg' : m[1] };
}

async function tooManyPosts(env: Env | undefined, ip: string): Promise<boolean> {
	if (!ip) return false;
	const now = Date.now();
	const key = 'rate:post:' + ip;
	const kv = env?.MARKET;

	if (kv) {
		let state = { count: 0, until: 0 };
		try {
			state = JSON.parse(String((await kv.get(key, 'text')) || '{}'));
		} catch {
			/* start fresh */
		}
		if (state.until > now && state.count >= POSTS_PER_10_MIN) return true;
		const next =
			state.until > now
				? { count: state.count + 1, until: state.until }
				: { count: 1, until: now + 10 * 60 * 1000 };
		await kv.put(key, JSON.stringify(next), { expirationTtl: 10 * 60 });
		return false;
	}

	const held = memoryRate.get(ip);
	if (held && held.until > now) {
		if (held.count >= POSTS_PER_10_MIN) return true;
		held.count += 1;
		return false;
	}
	memoryRate.set(ip, { count: 1, until: now + 10 * 60 * 1000 });
	return false;
}

// ---------------------------------------------------------------- create
export async function createListing(
	env: Env | undefined,
	b: PostInput,
	ip: string
): Promise<{ ok: true; slug: string } | { ok: false; error: string }> {
	const bad = validatePost(b);
	if (bad) return { ok: false, error: bad };

	const kv = env?.MARKET;
	if (await tooManyPosts(env, ip)) {
		return { ok: false, error: 'You just posted — please wait 10 minutes before the next ad.' };
	}

	const id = newId();
	const slug = slugify(String(b.title)) + '-' + id.slice(-4);
	const now = new Date();
	const expires = new Date(now.getTime() + LISTING_DAYS * 86400000).toISOString().slice(0, 10);
	const country = countryBySlug(b.country)!;
	const wa = normaliseWhatsApp(b.whatsapp, b.country);
	const price = cleanPrice(b.price);
	const unit = ['total', 'month', 'year'].includes(String(b.priceUnit))
		? (b.priceUnit as 'total' | 'month' | 'year')
		: 'total';

	const photos: PhotoRef[] = [];
	const incoming = (b.photos || []).slice(0, MAX_PHOTOS);
	for (let i = 0; i < incoming.length; i++) {
		const decoded = decodeDataUrl(incoming[i].dataUrl);
		if (!decoded) continue;
		const imgId = id + '-' + i;
		if (env?.MEDIA) {
			await env.MEDIA.put('img/' + imgId, decoded.bytes.buffer as ArrayBuffer, {
				httpMetadata: {
					contentType: decoded.type,
					cacheControl: 'public, max-age=31536000, immutable'
				}
			});
		} else if (kv) {
			await kv.put('img:' + imgId, decoded.bytes.buffer, { metadata: { type: decoded.type } });
		} else {
			memoryMedia.set(imgId, decoded);
		}
		photos.push({ id: imgId, w: incoming[i].w, h: incoming[i].h });
	}

	const listing: Listing = {
		id,
		slug,
		country: country.slug,
		category: String(b.category),
		type: String(b.type),
		title: String(b.title).trim(),
		description: String(b.description).trim(),
		price: price === 'bad' ? null : price,
		currency: country.currency,
		priceUnit: unit,
		priceFrom: b.type === 'service' ? b.priceFrom !== false : false,
		negotiable: !!b.negotiable,
		city: String(b.city),
		area: String(b.area || '').trim(),
		condition: ['new', 'used', 'refurbished'].includes(String(b.condition)) ? String(b.condition) : '',
		attributes: {},
		photos,
		seller: {
			name: String(b.contactName).trim(),
			verified: false,
			whatsapp: wa
		},
		publishedAt: now.toISOString().slice(0, 10),
		expiresAt: expires,
		status: 'live',
		featured: false
	};

	const summary = summaryOf(listing);

	if (kv) {
		// TODO: swap status to "pending" and add an admin approve step before launch.
		await kv.put('listing:' + id, JSON.stringify(listing), {
			metadata: { ...summary, status: 'live' }
		});
	} else {
		memoryListings.set(id, listing);
	}

	return { ok: true, slug };
}

// Catalogue access + display/SEO helpers for OhhWowGo.
//
// Seed listings ship with the app; listings posted through the form live in
// store.ts (Cloudflare KV, with an in-memory fallback for local dev). Every page
// reads through the functions here and in store.ts so both sources look the same.
import raw from './data/listings.json';
import {
	SITE,
	CATEGORIES,
	COUNTRIES,
	categoryBySlug,
	cityName,
	countryBySlug,
	typeBySlug,
	type Category
} from './site';

export type PhotoRef = { id: string; w?: number; h?: number };

export type Listing = {
	id: string;
	slug: string;
	country: string;
	category: string;
	type: string;
	title: string;
	description: string;
	price: number | null;
	currency: string;
	priceUnit?: 'total' | 'month' | 'year';
	priceFrom?: boolean;
	negotiable?: boolean;
	city: string;
	area?: string;
	condition?: string;
	attributes?: Record<string, string>;
	photos: PhotoRef[];
	seller: { name: string; verified?: boolean; whatsapp: string };
	publishedAt: string;
	expiresAt: string;
	status: string;
	featured?: boolean;
};

/** The card-sized shape shared by seed listings and KV summaries. */
export type CardItem = {
	slug: string;
	title: string;
	summary?: string;
	description?: string;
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
	photos?: (PhotoRef | string)[];
	publishedAt: string;
	expiresAt?: string;
	status?: string;
	posted?: boolean;
	priceNote?: string;
};

type Catalogue = { generatedAt: string; listings: Listing[] };

const catalogue = raw as Catalogue;

function today(): string {
	return new Date().toISOString().slice(0, 10);
}

export function isLive(l: { status?: string; expiresAt?: string }): boolean {
	return (l.status || 'live') === 'live' && (!l.expiresAt || l.expiresAt >= today());
}

export function allLive(): Listing[] {
	return catalogue.listings
		.filter(isLive)
		.sort((a, b) => (a.publishedAt < b.publishedAt ? 1 : -1));
}

export function listingBySlug(slug: string): Listing | undefined {
	return allLive().find((l) => l.slug === slug);
}

export function categoriesWithCounts(items: CardItem[]): (Category & { count: number })[] {
	return CATEGORIES.map((c) => ({
		...c,
		count: items.filter((l) => l.category === c.slug).length
	})).filter((c) => c.count > 0);
}

export function countriesWithCounts(items: CardItem[]) {
	return COUNTRIES.map((c) => ({
		...c,
		count: items.filter((l) => l.country === c.slug).length
	}));
}

export function categoryCount(items: CardItem[], category: string): number {
	return items.filter((l) => l.category === category).length;
}

export function categoryName(slug: string): string {
	return categoryBySlug(slug)?.name || slug;
}

export function typeLabel(slug: string): string {
	return typeBySlug(slug)?.label || slug;
}

export function formatNumber(n: number): string {
	return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function priceLabel(l: CardItem): string {
	if (l.price == null) {
		if (l.priceNote) return l.priceNote;
		if (l.type === 'job') return 'Salary not stated';
		if (l.type === 'wanted') return 'Budget on request';
		return 'Price on request';
	}
	const base = (l.currency ? l.currency + ' ' : '') + formatNumber(l.price);
	const prefix = l.priceFrom ? 'From ' : l.type === 'wanted' ? 'Budget ' : '';
	if (l.priceUnit === 'month') return prefix + base + '/mo';
	if (l.priceUnit === 'year') return prefix + base + '/yr';
	return prefix + base;
}

export function publishedLabel(date: string): string {
	const then = Date.parse(date + 'T00:00:00Z');
	if (!Number.isFinite(then)) return date;
	const days = Math.floor((Date.now() - then) / 86400000);
	if (days <= 0) return 'Today';
	if (days === 1) return 'Yesterday';
	if (days < 30) return days + ' days ago';
	return new Date(then).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function photoId(l: { photos?: unknown }): string {
	const p = Array.isArray(l.photos) ? l.photos[0] : null;
	if (!p) return '';
	if (typeof p === 'string') return p;
	return (p as PhotoRef).id || '';
}

export function mediaUrl(id: string): string {
	return '/media/' + id;
}

export function waLink(l: CardItem & { seller?: { whatsapp?: string } }): string {
	const number = String(l.seller?.whatsapp || '').replace(/\D/g, '');
	const text = `Hello, I saw "${l.title}" on OhhWowGo (${canonical('/listing/' + l.slug)}) and I am interested.`;
	return `https://wa.me/${number}?text=${encodeURIComponent(text)}`;
}

export function cityLabel(l: CardItem): string {
	return cityName(l.country, l.city);
}

export function countryName(l: CardItem): string {
	return countryBySlug(l.country)?.name || l.country;
}

// ---------------------------------------------------------------- search
export function searchListings(items: CardItem[], q: string): CardItem[] {
	const needle = String(q || '')
		.toLowerCase()
		.replace(/\s+/g, ' ')
		.trim();
	if (!needle) return items;
	const words = needle.split(' ');
	return items.filter((l) => {
		const cat = categoryBySlug(l.category);
		const hay = [
			l.title,
			l.summary || '',
			l.description || '',
			l.city,
			cityLabel(l),
			l.area || '',
			l.country,
			countryName(l),
			categoryName(l.category),
			cat ? cat.keywords.join(' ') : '',
			typeLabel(l.type),
			l.condition || '',
			l.price != null ? String(l.price) : ''
		]
			.join(' ')
			.toLowerCase();
		return words.every((w) => hay.includes(w));
	});
}

// ---------------------------------------------------------------- SEO
export function canonical(path: string): string {
	return SITE.base + (path === '/' ? '/' : path.replace(/\/$/, ''));
}

/** JSON-LD as a string that is safe inside a <script> tag. */
export function ldScript(obj: unknown): string {
	return JSON.stringify(obj).replace(/</g, '\\u003c');
}

export function breadcrumb(items: { name: string; path: string }[]) {
	return {
		'@context': 'https://schema.org',
		'@type': 'BreadcrumbList',
		itemListElement: items.map((it, i) => ({
			'@type': 'ListItem',
			position: i + 1,
			name: it.name,
			item: canonical(it.path)
		}))
	};
}

export function websiteLd() {
	return {
		'@context': 'https://schema.org',
		'@type': 'WebSite',
		name: SITE.name,
		url: SITE.base,
		description: SITE.description,
		inLanguage: 'en',
		potentialAction: {
			'@type': 'SearchAction',
			target: { '@type': 'EntryPoint', urlTemplate: SITE.base + '/search?q={search_term_string}' },
			'query-input': 'required name=search_term_string'
		},
		areaServed: COUNTRIES.map((c) => ({ '@type': 'Country', name: c.name }))
	};
}

export function organizationLd() {
	return {
		'@context': 'https://schema.org',
		'@type': 'Organization',
		name: SITE.name,
		url: SITE.base,
		email: SITE.email,
		description: SITE.description,
		areaServed: ['OM', 'AE']
	};
}

export function itemListLd(items: CardItem[], name: string) {
	return {
		'@context': 'https://schema.org',
		'@type': 'ItemList',
		name,
		numberOfItems: items.length,
		itemListElement: items.map((l, i) => ({
			'@type': 'ListItem',
			position: i + 1,
			url: canonical('/listing/' + l.slug),
			name: l.title
		}))
	};
}

function conditionLd(condition?: string): string | undefined {
	if (condition === 'new') return 'https://schema.org/NewCondition';
	if (condition === 'used') return 'https://schema.org/UsedCondition';
	if (condition === 'refurbished') return 'https://schema.org/RefurbishedCondition';
	return undefined;
}

/**
 * Rich result data for one listing. Jobs and wanted ads get their own semantic
 * type; everything else is a Product with an Offer only when a real price exists.
 */
export function listingLd(l: Listing) {
	const url = canonical('/listing/' + l.slug);
	const category = categoryName(l.category);
	const description = (l.description || '').replace(/\s+/g, ' ').slice(0, 900);
	const images = (l.photos || []).map((p) => canonical(mediaUrl(typeof p === 'string' ? p : p.id)));
	const country = countryBySlug(l.country);
	const city = cityLabel(l);

	if (l.type === 'job') {
		const ld: Record<string, unknown> = {
			'@context': 'https://schema.org',
			'@type': 'JobPosting',
			title: l.title,
			description,
			datePosted: l.publishedAt,
			validThrough: l.expiresAt,
			url,
			hiringOrganization: { '@type': 'Organization', name: l.seller.name },
			jobLocation: {
				'@type': 'Place',
				address: {
					'@type': 'PostalAddress',
					addressLocality: city,
					addressCountry: country?.iso || l.country
				}
			},
			directApply: false
		};
		const employment = (l.attributes?.['Type'] || '').toLowerCase();
		if (employment.includes('full')) ld.employmentType = 'FULL_TIME';
		else if (employment.includes('part')) ld.employmentType = 'PART_TIME';
		if (l.price != null) {
			ld.baseSalary = {
				'@type': 'MonetaryAmount',
				currency: l.currency,
				value: { '@type': 'QuantitativeValue', value: l.price, unitText: 'MONTH' }
			};
		}
		return ld;
	}

	if (l.type === 'wanted') {
		return {
			'@context': 'https://schema.org',
			'@type': 'Demand',
			name: l.title,
			description,
			url,
			areaServed: city ? { '@type': 'City', name: city } : { '@type': 'Country', name: country?.name },
			seller: { '@type': 'Person', name: l.seller.name }
		};
	}

	const product: Record<string, unknown> = {
		'@context': 'https://schema.org',
		'@type': 'Product',
		name: l.title,
		description,
		category,
		url
	};
	if (images.length) product.image = images;
	if (l.attributes) {
		product.additionalProperty = Object.entries(l.attributes).map(([name, value]) => ({
			'@type': 'PropertyValue',
			name,
			value
		}));
	}
	const condition = conditionLd(l.condition);
	if (condition) product.itemCondition = condition;

	if (l.price != null) {
		const unitText = l.priceUnit === 'month' ? 'MONTH' : l.priceUnit === 'year' ? 'YEAR' : undefined;
		product.offers = {
			'@type': 'Offer',
			url,
			priceCurrency: l.currency,
			price: l.price,
			priceValidUntil: l.expiresAt,
			availability: 'https://schema.org/InStock',
			priceSpecification: {
				'@type': 'UnitPriceSpecification',
				price: l.price,
				priceCurrency: l.currency,
				...(unitText ? { unitText } : {})
			},
			seller: { '@type': 'Person', name: l.seller.name }
		};
	}
	return product;
}

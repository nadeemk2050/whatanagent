// Brand, markets and taxonomy for OhhWowGo.
//
// This file is deliberately dependency-free: it is imported by both server routes
// (for SEO/breadcrumbs) and browser components (for selects and labels).

export const SITE = {
	name: 'OhhWowGo',
	domain: 'www.ohhwowgo.com',
	base: 'https://www.ohhwowgo.com',
	email: 'hello@ohhwowgo.com',
	description:
		'Free classifieds for Oman and the UAE. Buy and sell cars, property, phones, furniture, jobs, services and industrial equipment — post in a minute and chat directly on WhatsApp.',
	tagline: 'Buy smart. Sell fast. Say ohh wow.'
};

export type Country = {
	slug: string;
	name: string;
	short: string;
	currency: string;
	dial: string;
	iso: string;
	blurb: string;
	cities: { slug: string; name: string }[];
};

export const COUNTRIES: Country[] = [
	{
		slug: 'uae',
		name: 'United Arab Emirates',
		short: 'UAE',
		currency: 'AED',
		dial: '+971',
		iso: 'AE',
		blurb: 'Dubai, Abu Dhabi, Sharjah and the Northern Emirates.',
		cities: [
			{ slug: 'dubai', name: 'Dubai' },
			{ slug: 'abu-dhabi', name: 'Abu Dhabi' },
			{ slug: 'sharjah', name: 'Sharjah' },
			{ slug: 'ajman', name: 'Ajman' },
			{ slug: 'al-ain', name: 'Al Ain' },
			{ slug: 'ras-al-khaimah', name: 'Ras Al Khaimah' },
			{ slug: 'fujairah', name: 'Fujairah' },
			{ slug: 'umm-al-quwain', name: 'Umm Al Quwain' }
		]
	},
	{
		slug: 'oman',
		name: 'Oman',
		short: 'OM',
		currency: 'OMR',
		dial: '+968',
		iso: 'OM',
		blurb: 'Muscat, Seeb, Sohar, Salalah and cities across Oman.',
		cities: [
			{ slug: 'muscat', name: 'Muscat' },
			{ slug: 'seeb', name: 'Seeb' },
			{ slug: 'sohar', name: 'Sohar' },
			{ slug: 'salalah', name: 'Salalah' },
			{ slug: 'nizwa', name: 'Nizwa' },
			{ slug: 'sur', name: 'Sur' },
			{ slug: 'bawshar', name: 'Bawshar' },
			{ slug: 'muttrah', name: 'Muttrah' },
			{ slug: 'rustaq', name: 'Rustaq' },
			{ slug: 'barka', name: 'Barka' },
			{ slug: 'khasab', name: 'Khasab' },
			{ slug: 'ibri', name: 'Ibri' },
			{ slug: 'al-buraimi', name: 'Al Buraimi' },
			{ slug: 'suwaiq', name: 'Suwaiq' }
		]
	}
];

export type Category = {
	slug: string;
	name: string;
	icon: string;
	blurb: string;
	art: [string, string];
	keywords: string[];
};

export const CATEGORIES: Category[] = [
	{
		slug: 'motors',
		name: 'Motors',
		icon: '🚗',
		blurb: 'Cars, bikes, parts and plates',
		art: ['#ff8a00', '#e8390e'],
		keywords: ['car', 'cars', 'auto', 'vehicle', 'bike', 'motorcycle', 'scooter', 'tyres']
	},
	{
		slug: 'property',
		name: 'Property',
		icon: '🏠',
		blurb: 'Flats, villas, plots and rentals',
		art: ['#0f9b8e', '#0b6e99'],
		keywords: ['flat', 'apartment', 'house', 'villa', 'plot', 'rent', 'studio', 'office']
	},
	{
		slug: 'mobiles',
		name: 'Mobiles & Electronics',
		icon: '📱',
		blurb: 'Phones, laptops, TVs and gadgets',
		art: ['#5561ff', '#8f2dff'],
		keywords: ['iphone', 'samsung', 'phone', 'mobile', 'laptop', 'tv', 'camera', 'console']
	},
	{
		slug: 'home',
		name: 'Home & Furniture',
		icon: '🛋️',
		blurb: 'Sofas, appliances, decor and tools',
		art: ['#f5a524', '#d97706'],
		keywords: ['sofa', 'bed', 'table', 'furniture', 'fridge', 'washing machine', 'decor']
	},
	{
		slug: 'jobs',
		name: 'Jobs',
		icon: '💼',
		blurb: 'Full-time, part-time and freelance',
		art: ['#1d74f5', '#0b3d91'],
		keywords: ['job', 'hiring', 'salary', 'vacancy', 'full time', 'part time', 'freelance']
	},
	{
		slug: 'services',
		name: 'Services',
		icon: '🛠️',
		blurb: 'Repairs, trades, tuition and help',
		art: ['#12a150', '#0b7a55'],
		keywords: ['repair', 'service', 'technician', 'plumber', 'electrician', 'tuition', 'cleaning']
	},
	{
		slug: 'business',
		name: 'Business & Industrial',
		icon: '🏭',
		blurb: 'Machinery, wholesale and B2B',
		art: ['#4b5563', '#1f2937'],
		keywords: ['machine', 'machinery', 'wholesale', 'industrial', 'factory', 'bulk', 'b2b']
	},
	{
		slug: 'fashion',
		name: 'Fashion & Beauty',
		icon: '👗',
		blurb: 'Clothing, abayas, shoes and cosmetics',
		art: ['#e8468c', '#9d174d'],
		keywords: ['abaya', 'lawn', 'dress', 'shoes', 'bag', 'makeup', 'cosmetics', 'fabric']
	},
	{
		slug: 'kids-pets',
		name: 'Kids & Pets',
		icon: '🧸',
		blurb: 'Gear, toys, strollers and animals',
		art: ['#38bdf8', '#0e7490'],
		keywords: ['baby', 'stroller', 'toy', 'kids', 'cat', 'dog', 'pet', 'kitten']
	},
	{
		slug: 'leisure',
		name: 'Sports & Leisure',
		icon: '🎾',
		blurb: 'Bikes, gym, music and gaming',
		art: ['#a855f7', '#6d28d9'],
		keywords: ['bike', 'cricket', 'football', 'gym', 'guitar', 'gaming', 'camping']
	}
];

export type ListingType = {
	slug: string;
	label: string;
	verb: string;
	hint: string;
};

export const TYPES: ListingType[] = [
	{ slug: 'sell', label: 'For sale', verb: 'Selling', hint: 'Sell something you own' },
	{ slug: 'rent', label: 'For rent', verb: 'Renting out', hint: 'Offer a property for rent' },
	{ slug: 'job', label: 'Job', verb: 'Hiring', hint: 'Post a vacancy or look for work' },
	{ slug: 'service', label: 'Service', verb: 'Offering a service', hint: 'Advertise a trade or service' },
	{ slug: 'wanted', label: 'Wanted', verb: 'Looking for', hint: 'Ask the market for something' }
];

export function countryBySlug(slug: string | undefined | null): Country | undefined {
	return COUNTRIES.find((c) => c.slug === slug);
}

export function categoryBySlug(slug: string | undefined | null): Category | undefined {
	return CATEGORIES.find((c) => c.slug === slug);
}

export function typeBySlug(slug: string | undefined | null): ListingType | undefined {
	return TYPES.find((t) => t.slug === slug);
}

export function countryPath(slug: string): string {
	return '/' + slug;
}

export function categoryPath(slug: string): string {
	return '/category/' + slug;
}

export function countryCategoryPath(country: string, category: string): string {
	return '/' + country + '/' + category;
}

export function cityName(countrySlug: string, citySlug: string): string {
	const country = countryBySlug(countrySlug);
	return country?.cities.find((c) => c.slug === citySlug)?.name || citySlug;
}

export function isCity(countrySlug: string, citySlug: string): boolean {
	const country = countryBySlug(countrySlug);
	return !!country?.cities.some((c) => c.slug === citySlug);
}

export function slugify(s: string): string {
	return String(s || '')
		.toLowerCase()
		.normalize('NFKD')
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 64);
}

/** A readable path for a country page used in navs and JSON-LD. */
export function listingPath(slug: string): string {
	return '/listing/' + slug;
}

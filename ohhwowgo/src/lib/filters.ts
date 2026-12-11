import type { CardItem } from './market';
import { searchListings } from './market';

export type SortKey = 'newest' | 'price-asc' | 'price-desc';
export const SORT_OPTIONS: { slug: SortKey; label: string }[] = [
	{ slug: 'newest', label: 'Newest first' },
	{ slug: 'price-asc', label: 'Price: low to high' },
	{ slug: 'price-desc', label: 'Price: high to low' }
];

export type Filters = {
	q: string;
	country: string;
	category: string;
	city: string;
	type: string;
	min: number | null;
	max: number | null;
	sort: SortKey;
};

const SORTS: SortKey[] = ['newest', 'price-asc', 'price-desc'];

function num(v: string | null): number | null {
	if (v == null || String(v).trim() === '') return null;
	const n = Number(String(v).replace(/[,\s]/g, ''));
	return Number.isFinite(n) && n >= 0 ? n : null;
}

export function readFilters(params: URLSearchParams): Filters {
	const sort = String(params.get('sort') || 'newest') as SortKey;
	return {
		q: String(params.get('q') || '').trim().slice(0, 120),
		country: String(params.get('country') || '').trim(),
		category: String(params.get('category') || '').trim(),
		city: String(params.get('city') || '').trim(),
		type: String(params.get('type') || '').trim(),
		min: num(params.get('min')),
		max: num(params.get('max')),
		sort: SORTS.includes(sort) ? sort : 'newest'
	};
}

export function applyFilters(items: CardItem[], f: Filters): CardItem[] {
	let out = items;
	if (f.country) out = out.filter((l) => l.country === f.country);
	if (f.category) out = out.filter((l) => l.category === f.category);
	if (f.city) out = out.filter((l) => l.city === f.city);
	if (f.type) out = out.filter((l) => l.type === f.type);
	if (f.min != null || f.max != null) {
		out = out.filter((l) => {
			if (l.price == null) return false;
			if (f.min != null && l.price < f.min) return false;
			if (f.max != null && l.price > f.max) return false;
			return true;
		});
	}
	if (f.q) out = searchListings(out, f.q);

	const sorted = [...out];
	if (f.sort === 'price-asc') {
		sorted.sort((a, b) => (a.price == null ? 1 : b.price == null ? -1 : a.price - b.price));
	} else if (f.sort === 'price-desc') {
		sorted.sort((a, b) => (a.price == null ? 1 : b.price == null ? -1 : b.price - a.price));
	} else {
		sorted.sort((a, b) => (a.publishedAt < b.publishedAt ? 1 : -1));
	}
	return sorted;
}

export function hasActiveFilters(f: Filters, fixed: ('country' | 'category')[] = []): boolean {
	if (f.q || f.city || f.type || f.min != null || f.max != null) return true;
	if (f.sort !== 'newest') return true;
	if (!fixed.includes('country') && f.country) return true;
	if (!fixed.includes('category') && f.category) return true;
	return false;
}

export function pageNumber(params: URLSearchParams, pageCount: number): number {
	const raw = Number(params.get('page') || 1);
	const page = Number.isFinite(raw) ? Math.floor(raw) : 1;
	return Math.min(Math.max(page, 1), Math.max(pageCount, 1));
}

export function paginate<T>(items: T[], page: number, perPage = 18) {
	const pageCount = Math.max(1, Math.ceil(items.length / perPage));
	const pageSafe = Math.min(Math.max(page, 1), pageCount);
	return {
		items: items.slice((pageSafe - 1) * perPage, pageSafe * perPage),
		page: pageSafe,
		pageCount
	};
}

/** Build a URL for the current path with a few query parameters changed. */
export function buildHref(path: string, params: URLSearchParams, patch: Record<string, string | number | null>): string {
	const usp = new URLSearchParams(params);
	for (const [key, value] of Object.entries(patch)) {
		if (value == null || value === '') usp.delete(key);
		else usp.set(key, String(value));
	}
	const qs = usp.toString();
	return qs ? `${path}?${qs}` : path;
}

/** Keep only filter parameters worth carrying between pages. */
export function cleanParams(f: Filters): URLSearchParams {
	const usp = new URLSearchParams();
	if (f.q) usp.set('q', f.q);
	if (f.country) usp.set('country', f.country);
	if (f.category) usp.set('category', f.category);
	if (f.city) usp.set('city', f.city);
	if (f.type) usp.set('type', f.type);
	if (f.min != null) usp.set('min', String(f.min));
	if (f.max != null) usp.set('max', String(f.max));
	if (f.sort !== 'newest') usp.set('sort', f.sort);
	return usp;
}

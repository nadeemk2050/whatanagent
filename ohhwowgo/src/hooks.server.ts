import type { Handle } from '@sveltejs/kit';

const APEX = 'ohhwowgo.com';
const WWW = 'www.ohhwowgo.com';

export const handle: Handle = async ({ event, resolve }) => {
	const host = (event.request.headers.get('host') || '').toLowerCase();

	// Canonical host only. The Worker is attached to both apex and www.
	if (host === APEX) {
		const url = new URL(event.request.url);
		url.host = WWW;
		url.protocol = 'https:';
		return new Response(null, { status: 301, headers: { location: url.toString() } });
	}

	const response = await resolve(event);
	response.headers.set('x-content-type-options', 'nosniff');
	response.headers.set('referrer-policy', 'strict-origin-when-cross-origin');
	response.headers.set('x-frame-options', 'SAMEORIGIN');
	response.headers.set('permissions-policy', 'camera=(), microphone=(), geolocation=()');
	return response;
};

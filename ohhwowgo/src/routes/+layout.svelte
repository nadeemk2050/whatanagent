<script lang="ts">
	import type { Snippet } from 'svelte';
	import '../app.css';
	import { CATEGORIES, COUNTRIES, SITE, categoryPath, countryPath } from '#lib/site';

	let { children }: { children: Snippet } = $props();
	const year = new Date().getFullYear();
</script>

<header class="site-header">
	<div class="wrap header-inner">
		<a class="brand" href="/" aria-label="OhhWowGo home">
			<svg class="brand-mark" viewBox="0 0 64 64" width="38" height="38" aria-hidden="true">
				<defs>
					<linearGradient id="owg-mark" x1="0" y1="0" x2="1" y2="1">
						<stop offset="0" stop-color="#ff8a00" />
						<stop offset="1" stop-color="#e01b6a" />
					</linearGradient>
				</defs>
				<rect width="64" height="64" rx="18" fill="url(#owg-mark)" />
				<circle cx="30" cy="33" r="14" fill="none" stroke="#fff" stroke-width="6" />
				<path d="M51 9l2.2 5.3L59 17l-5.8 2.2L51 25l-2.2-5.8L43 17l5.8-2.7z" fill="#fff" opacity=".92" />
			</svg>
			<span class="brand-name">Ohh<span class="wow">Wow</span>Go</span>
		</a>

		<form class="header-search" action="/search" method="get" role="search">
			<input
				type="search"
				name="q"
				placeholder="Search cars, phones, flats, jobs…"
				aria-label="Search OhhWowGo"
				autocomplete="off"
			/>
			<button class="btn btn-primary btn-search" type="submit">Search</button>
		</form>

		<nav class="header-markets" aria-label="Markets">
			{#each COUNTRIES as c}
				<a href={countryPath(c.slug)}>{c.short}</a>
			{/each}
		</nav>

		<a class="btn btn-primary header-post" href="/post">Post free</a>
	</div>
</header>

<main id="main">
	{@render children()}
</main>

<footer class="site-footer">
	<div class="wrap footer-grid">
		<div>
			<a class="brand" href="/" aria-label="OhhWowGo home">
				<span class="brand-name">Ohh<span class="wow">Wow</span>Go</span>
			</a>
			<p class="muted small" style="margin:10px 0 0">
				{SITE.tagline}<br />
				Free classifieds for Oman and the UAE.
			</p>
		</div>
		<div>
			<strong>Markets</strong>
			<a href="/uae">UAE classifieds</a>
			<a href="/oman">Oman classifieds</a>
			<a href="/safety">Safety &amp; posting rules</a>
		</div>
		<div>
			<strong>Popular</strong>
			{#each CATEGORIES.slice(0, 5) as c}
				<a href={categoryPath(c.slug)}>{c.name}</a>
			{/each}
		</div>
		<div>
			<strong>Get started</strong>
			<a href="/post">Post a free ad</a>
			<a href="/search">Search everything</a>
			<a href="mailto:{SITE.email}">{SITE.email}</a>
		</div>
	</div>
	<div class="wrap footer-bottom">
		<span>© {year} {SITE.name}</span>
		<span>Listings are posted by users — always meet safely.</span>
	</div>
</footer>

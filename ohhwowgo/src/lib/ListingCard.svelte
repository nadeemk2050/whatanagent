<script lang="ts">
	import type { CardItem } from '#lib/market';
	import { cityLabel, photoId, priceLabel, publishedLabel, typeLabel } from '#lib/market';
	import { categoryBySlug } from '#lib/site';

	let { item, wide = false }: { item: CardItem; wide?: boolean } = $props();

	const category = $derived(categoryBySlug(item.category));
	const shot = $derived(photoId(item));
	const art = $derived(category?.art || ['#ff8a00', '#e01b6a']);
</script>

<a class="listing-card" class:wide href={'/listing/' + item.slug}>
	{#if shot}
		<img
			class="card-art photo"
			src={'/media/' + shot}
			alt={item.title}
			width="400"
			height="300"
			loading="lazy"
			decoding="async"
		/>
	{:else}
		<div
			class="card-art"
			style="--a:{art[0]};--b:{art[1]}"
			aria-hidden="true"
		>
			<span class="art-icon">{category?.icon || '✨'}</span>
			<span class="art-glow"></span>
		</div>
	{/if}

	<div class="card-body">
		<div class="chips">
			<span class="chip chip-{item.type}">{typeLabel(item.type)}</span>
			<span class="chip chip-soft">{category?.name || item.category}</span>
		</div>
		<h3>{item.title}</h3>
		<p class="price">{priceLabel(item)}</p>
		<p class="card-meta">
			{cityLabel(item)}
			{#if item.area}
				· {item.area}
			{/if}
			· {publishedLabel(item.publishedAt)}
		</p>
	</div>
</a>

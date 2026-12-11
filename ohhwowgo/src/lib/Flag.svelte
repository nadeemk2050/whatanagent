<script lang="ts">
	let { country, size = 20 }: { country: string; size?: number } = $props();
</script>

{#if country === 'uae'}
	<svg
		class="flag"
		width={size * 1.5}
		height={size}
		viewBox="0 0 30 20"
		role="img"
		aria-label="United Arab Emirates"
	>
		<rect width="30" height="20" fill="#fff" />
		<rect width="8" height="20" fill="#d92626" />
		<rect x="8" width="22" height="6.67" fill="#1c8a4b" />
		<rect x="8" y="13.33" width="22" height="6.67" fill="#141414" />
	</svg>
{:else if country === 'oman'}
	<svg
		class="flag"
		width={size * 1.5}
		height={size}
		viewBox="0 0 30 20"
		role="img"
		aria-label="Oman"
	>
		<rect width="30" height="20" fill="#fff" />
		<rect width="7.5" height="20" fill="#c8102e" />
		<rect x="7.5" width="22.5" height="10" fill="#fff" />
		<rect x="7.5" y="10" width="22.5" height="10" fill="#0b7d3e" />
	</svg>
{/if}

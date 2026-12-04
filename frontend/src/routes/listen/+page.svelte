<script lang="ts">
	import { fromStore } from 'svelte/store';
	import { Headphones } from 'lucide-svelte';
	import { integrationStore } from '$lib/stores/integration';
	import LocalMusicLibrary from '$lib/components/LocalMusicLibrary.svelte';

	const integrations = fromStore(integrationStore);
	const sources = $derived(
		[
			{ enabled: integrations.current.navidrome, label: 'Navidrome', href: '/library/navidrome' },
			{ enabled: integrations.current.plex, label: 'Plex', href: '/library/plex' },
			{ enabled: integrations.current.jellyfin, label: 'Jellyfin', href: '/library/jellyfin' }
		].filter((source) => source.enabled)
	);
</script>

<svelte:head>
	<title>SongArr Player</title>
</svelte:head>

{#if integrations.current.localfiles}
	<LocalMusicLibrary playerOnly />
{:else if integrations.current.loaded}
	<section class="liquid-glass mx-auto max-w-2xl space-y-5 rounded-3xl p-7">
		<Headphones class="size-9 text-primary" />
		<h1 class="text-3xl font-semibold">Your library</h1>
		{#if sources.length}
			<nav aria-label="Music sources" class="flex flex-wrap gap-2">
				{#each sources as source (source.href)}
					<a class="btn btn-outline" href={source.href}>{source.label}</a>
				{/each}
			</nav>
		{:else}
			<p class="text-base-content/70">
				Ask your server admin to connect a music library in SongArr Web.
			</p>
		{/if}
	</section>
{:else}
	<p role="status" class="p-6 text-base-content/70">Loading your library…</p>
{/if}

<script lang="ts">
	import { onDestroy } from 'svelte';
	import { createQuery } from '@tanstack/svelte-query';
	import { api } from '$lib/api/client';
	import { CACHE_TTL } from '$lib/constants';
	import { albumHrefOrNull, artistHrefOrNull } from '$lib/utils/entityRoutes';
	import type { GenreDetailResponse } from '$lib/types';
	import GenreArtistCard from '$lib/components/GenreArtistCard.svelte';
	import GenreAlbumCard from '$lib/components/GenreAlbumCard.svelte';
	import { ArrowLeft, Disc3, Library, Mic } from 'lucide-svelte';

	let { genre }: { genre: string } = $props();
	const pageSize = 12;
	const sections = [
		{ id: 'artists', label: 'Artists', icon: Mic },
		{ id: 'albums', label: 'Albums', icon: Disc3 },
		{ id: 'library', label: 'In your library', icon: Library }
	] as const;
	type Section = (typeof sections)[number]['id'];

	let section = $state<Section>('artists');
	let artistPages = $state<NonNullable<GenreDetailResponse['popular']>[]>([]);
	let albumPages = $state<NonNullable<GenreDetailResponse['popular']>[]>([]);
	let pending = $state<Section | null>(null);
	let loadError = $state('');
	const controller = new AbortController();
	onDestroy(() => controller.abort());

	const endpoint = $derived('/api/v1/home/genre/' + encodeURIComponent(genre));
	const query = createQuery(() => ({
		queryKey: ['genre-detail', 'compact', genre.toLowerCase()],
		staleTime: CACHE_TTL.GENRE_DETAIL,
		queryFn: ({ signal }) =>
			api.global.get<GenreDetailResponse>(endpoint + '?limit=' + pageSize, { signal })
	}));
	const artists = $derived([
		...(query.data?.popular?.artists ?? []),
		...artistPages.flatMap((p) => p.artists)
	]);
	const albums = $derived([
		...(query.data?.popular?.albums ?? []),
		...albumPages.flatMap((p) => p.albums)
	]);
	const displayedArtists = $derived(
		section === 'library' ? (query.data?.library?.artists ?? []) : artists
	);
	const displayedAlbums = $derived(
		section === 'library' ? (query.data?.library?.albums ?? []) : albums
	);
	const moreArtists = $derived((artistPages.at(-1) ?? query.data?.popular)?.has_more_artists);
	const moreAlbums = $derived((albumPages.at(-1) ?? query.data?.popular)?.has_more_albums);

	async function loadMore(kind: 'artists' | 'albums') {
		if (pending) return;
		pending = kind;
		loadError = '';
		const offset = pageSize * ((kind === 'artists' ? artistPages.length : albumPages.length) + 1);
		const offsetKey = kind === 'artists' ? 'artist_offset' : 'album_offset';
		try {
			const result = await api.global.get<GenreDetailResponse>(
				endpoint +
					'?' +
					new URLSearchParams({
						limit: String(pageSize),
						section: kind,
						[offsetKey]: String(offset)
					}),
				{ signal: controller.signal }
			);
			if (result.popular) {
				if (kind === 'artists') artistPages.push(result.popular);
				else albumPages.push(result.popular);
			}
		} catch {
			if (!controller.signal.aborted) loadError = 'Could not load more results. Try again.';
		} finally {
			pending = null;
		}
	}
	const relatedGenres = $derived.by(() => {
		const low = genre.toLowerCase();
		const map: Record<string, string[]> = {
			pop: ['R&B', 'Synthwave', 'K-Pop', 'Indie Rock', 'Electronic'],
			'hip hop': ['R&B', 'Trap', 'Soul', 'Funk', 'Afrobeats'],
			'r&b': ['Soul', 'Hip Hop', 'Pop', 'Funk', 'Lo-Fi'],
			rock: ['Indie Rock', 'Alternative', 'Metal', 'Punk', 'Blues'],
			electronic: ['House', 'Techno', 'Synthwave', 'Ambient', 'Drum & Bass'],
			jazz: ['Soul', 'Blues', 'Lo-Fi', 'Funk', 'Ambient'],
			metal: ['Rock', 'Punk', 'Alternative', 'Shoegaze'],
			ambient: ['Lo-Fi', 'Electronic', 'Classical', 'Soundtrack']
		};
		for (const [key, list] of Object.entries(map)) {
			if (low.includes(key)) return list.filter((g) => g.toLowerCase() !== low);
		}
		return ['Pop', 'Hip Hop', 'Indie Rock', 'Electronic', 'Lo-Fi'].filter(
			(g) => g.toLowerCase() !== low
		);
	});
	const libraryCount = $derived(
		(query.data?.library?.artists?.length ?? 0) + (query.data?.library?.albums?.length ?? 0)
	);
</script>

<main class="mx-auto max-w-7xl px-4 py-6 sm:px-6">
	<header
		class="mb-6 rounded-3xl border border-primary/20 bg-linear-to-br from-primary/20 via-base-200 to-base-100 px-5 py-6 sm:px-8 sm:py-8"
	>
		<a href="/genre" class="btn btn-ghost btn-sm -ml-2 mb-3">
			<ArrowLeft class="h-4 w-4" /> Browse genres
		</a>
		<h1 class="text-4xl font-bold tracking-tight capitalize sm:text-5xl">{genre}</h1>
		{#if relatedGenres.length > 0}
			<div class="mt-4 flex flex-wrap items-center gap-1.5">
				<span class="mr-1 text-xs font-medium text-base-content/60">Related:</span>
				{#each relatedGenres as rel (rel)}
					<a
						href="/genre?name={encodeURIComponent(rel)}"
						class="badge badge-outline badge-sm hover:badge-primary transition-colors"
					>
						{rel}
					</a>
				{/each}
			</div>
		{/if}
	</header>

	<div class="mb-6 flex flex-wrap gap-2" aria-label="Genre results">
		{#each sections as item (item.id)}
			{@const count =
				item.id === 'artists'
					? artists.length
					: item.id === 'albums'
						? albums.length
						: libraryCount}
			<button
				type="button"
				class="btn btn-sm {section === item.id ? 'btn-primary' : 'btn-ghost'}"
				aria-pressed={section === item.id}
				onclick={() => {
					section = item.id;
					loadError = '';
				}}
			>
				<item.icon class="h-4 w-4" />
				{item.label}
				{#if !query.isPending && count > 0}
					<span class="badge badge-xs {section === item.id ? 'badge-neutral' : 'badge-ghost'}">
						{count}
					</span>
				{/if}
			</button>
		{/each}
	</div>

	{#if query.isPending}
		<div class="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6" aria-label="Loading genre">
			{#each Array(6) as _, index (index)}
				<div class="skeleton aspect-square rounded-xl"></div>
			{/each}
		</div>
	{:else if query.isError}
		<p class="mb-3">Couldn't load this genre.</p>
		<button type="button" class="btn btn-primary btn-sm" onclick={() => query.refetch()}
			>Try again</button
		>
	{:else}
		{#each section === 'library' ? (['artists', 'albums'] as const) : [section] as kind (kind)}
			{@const hasEntries =
				kind === 'artists' ? displayedArtists.length > 0 : displayedAlbums.length > 0}
			{@const more = kind === 'artists' ? moreArtists : moreAlbums}
			<section class="mb-8" aria-label={kind}>
				{#if section === 'library'}
					<h2 class="mb-3 text-lg font-semibold capitalize">{kind}</h2>
				{/if}
				{#if hasEntries}
					<div class="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
						{#if kind === 'artists'}
							{#each displayedArtists as artist, index (index)}
								<GenreArtistCard {artist} href={artistHrefOrNull(artist.mbid)} />
							{/each}
						{:else}
							{#each displayedAlbums as album, index (index)}
								<GenreAlbumCard {album} href={albumHrefOrNull(album.mbid)} />
							{/each}
						{/if}
					</div>
				{:else}
					<p class="py-4 text-sm text-base-content/65">
						No {kind}{section === 'library' ? ' in your library' : ''} for this genre yet.
					</p>
				{/if}
				{#if section !== 'library' && more}
					<button
						class="btn btn-outline btn-sm mt-5"
						type="button"
						disabled={pending !== null}
						onclick={() => loadMore(kind)}
					>
						{pending === kind ? 'Loading…' : 'Load more ' + kind}
					</button>
				{/if}
			</section>
		{/each}
		{#if loadError}<p role="alert" class="text-error">{loadError}</p>{/if}
	{/if}
</main>

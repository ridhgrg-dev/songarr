<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { musicSourceStore } from '$lib/stores/musicSource';
	import { getHomeQuery } from '$lib/queries/HomeQuery.svelte';
	import GenreGrid from '$lib/components/GenreGrid.svelte';
	import GenreDetail from './GenreDetail.svelte';
	import { Compass, Shuffle, Sparkles } from 'lucide-svelte';

	const genre = $derived(page.url.searchParams.get('name')?.trim() ?? '');
	const genres = getHomeQuery(
		() => musicSourceStore.getPageSource('home'),
		() => !genre
	);

	type GenreCategory = 'all' | 'popular' | 'pop_rnb' | 'hiphop' | 'rock_metal' | 'electronic' | 'chill';
	let activeCategory = $state<GenreCategory>('all');

	const categories: { id: GenreCategory; label: string; keywords: string[] }[] = [
		{ id: 'all', label: 'All Genres', keywords: [] },
		{ id: 'popular', label: 'Top Picks', keywords: ['pop', 'hip hop', 'r&b', 'rock', 'electronic', 'indie', 'afrobeats', 'k-pop'] },
		{ id: 'pop_rnb', label: 'Pop & R&B', keywords: ['pop', 'r&b', 'soul', 'funk', 'k-pop', 'afrobeats', 'disco'] },
		{ id: 'hiphop', label: 'Hip-Hop & Trap', keywords: ['hip hop', 'rap', 'trap', 'grime', 'drill'] },
		{ id: 'rock_metal', label: 'Rock & Metal', keywords: ['rock', 'metal', 'punk', 'indie', 'shoegaze', 'grunge', 'alternative'] },
		{ id: 'electronic', label: 'Electronic & Dance', keywords: ['electronic', 'techno', 'house', 'drum', 'synthwave', 'trance', 'dubstep', 'edm'] },
		{ id: 'chill', label: 'Chill, Jazz & Folk', keywords: ['ambient', 'lo-fi', 'jazz', 'blues', 'folk', 'classical', 'acoustic', 'reggae', 'country', 'soundtrack'] }
	];

	const commonGenres = [
		'Pop',
		'Hip Hop',
		'R&B',
		'Electronic',
		'Indie Rock',
		'Rock',
		'Afrobeats',
		'Lo-Fi',
		'House',
		'Techno',
		'Synthwave',
		'Soul',
		'Jazz',
		'Funk',
		'Alternative',
		'Metal',
		'Punk',
		'Shoegaze',
		'Drum & Bass',
		'Ambient',
		'Folk',
		'Country',
		'Blues',
		'Reggae',
		'K-Pop',
		'Classical',
		'Acoustic',
		'Soundtrack'
	];

	const genreDirectory = $derived.by(() => {
		const suggestions = genres.data?.genre_list?.items ?? [];
		const seen = new Set(suggestions.map((item) => item.name.toLowerCase()));
		return [
			...suggestions,
			...commonGenres.filter((name) => !seen.has(name.toLowerCase())).map((name) => ({ name }))
		];
	});

	const filteredDirectory = $derived.by(() => {
		if (activeCategory === 'all') return genreDirectory;
		const cat = categories.find((c) => c.id === activeCategory);
		if (!cat || cat.keywords.length === 0) return genreDirectory;
		const matched = genreDirectory.filter((item) => {
			const low = item.name.toLowerCase();
			return cat.keywords.some((kw) => low.includes(kw));
		});
		return matched.length > 0 ? matched : genreDirectory;
	});

	function exploreRandomGenre() {
		const pool = filteredDirectory.length > 0 ? filteredDirectory : genreDirectory;
		if (pool.length === 0) return;
		const pick = pool[Math.floor(Math.random() * pool.length)];
		goto(`/genre?name=${encodeURIComponent(pick.name)}`);
	}
</script>

<svelte:head>
	<title>{genre || 'Browse genres'} - SongArr</title>
</svelte:head>

{#if genre}
	{#key genre}
		<GenreDetail {genre} />
	{/key}
{:else}
	<main class="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
		<header
			class="mb-6 rounded-3xl border border-primary/20 bg-linear-to-br from-primary/20 via-base-200/90 to-secondary/15 p-5 shadow-lg sm:p-8"
		>
			<div class="flex flex-wrap items-end justify-between gap-4">
				<div>
					<div class="mb-2 inline-flex items-center gap-1.5 rounded-full bg-primary/15 px-3 py-1 text-xs font-semibold text-primary">
						<Sparkles class="h-3.5 w-3.5" />
						{genreDirectory.length} genres ready to explore
					</div>
					<h1 class="flex items-center gap-3 text-3xl font-bold tracking-tight sm:text-4xl">
						<Compass class="h-8 w-8 text-primary sm:h-9 sm:w-9" />
						Browse Genres
					</h1>
					<p class="mt-1.5 text-sm text-base-content/70 sm:text-base">
						Dive into curated sounds, top artists, and albums — or jump straight into something new.
					</p>
				</div>
				<button
					type="button"
					class="btn btn-primary btn-sm sm:btn-md gap-2 shadow-md"
					onclick={exploreRandomGenre}
				>
					<Shuffle class="h-4 w-4" />
					Surprise me
				</button>
			</div>

			<div class="mt-5 flex flex-wrap gap-2" role="tablist" aria-label="Genre mood categories">
				{#each categories as cat (cat.id)}
					<button
						type="button"
						role="tab"
						aria-selected={activeCategory === cat.id}
						class="btn btn-xs sm:btn-sm rounded-full transition-all {activeCategory === cat.id
							? 'btn-primary shadow-sm'
							: 'btn-ghost bg-base-100/50 hover:bg-base-100'}"
						onclick={() => (activeCategory = cat.id)}
					>
						{cat.label}
					</button>
				{/each}
			</div>
		</header>

		<GenreGrid
			title={categories.find((c) => c.id === activeCategory)?.label ?? 'Genres'}
			genres={filteredDirectory}
			genreArtists={genres.data?.genre_artists}
			genreArtistImages={genres.data?.genre_artist_images}
			searchable
		/>
	</main>
{/if}

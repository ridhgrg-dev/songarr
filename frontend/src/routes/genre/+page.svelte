<script lang="ts">
	import { page } from '$app/state';
	import { musicSourceStore } from '$lib/stores/musicSource';
	import { getHomeQuery } from '$lib/queries/HomeQuery.svelte';
	import GenreGrid from '$lib/components/GenreGrid.svelte';
	import GenreDetail from './GenreDetail.svelte';

	const genre = $derived(page.url.searchParams.get('name')?.trim() ?? '');
	const genres = getHomeQuery(
		() => musicSourceStore.getPageSource('home'),
		() => !genre
	);

	const commonGenres = [
		'Ambient',
		'Blues',
		'Classical',
		'Country',
		'Electronic',
		'Folk',
		'Funk',
		'Hip Hop',
		'Indie Rock',
		'Jazz',
		'Metal',
		'Pop',
		'Punk',
		'R&B',
		'Reggae',
		'Rock',
		'Soul',
		'Techno'
	];
	const genreDirectory = $derived.by(() => {
		const suggestions = genres.data?.genre_list?.items ?? [];
		const seen = new Set(suggestions.map((item) => item.name.toLowerCase()));
		return [
			...suggestions,
			...commonGenres.filter((name) => !seen.has(name.toLowerCase())).map((name) => ({ name }))
		];
	});
</script>

<svelte:head>
	<title>{genre || 'Browse genres'} - SongArr</title>
</svelte:head>

{#if genre}
	{#key genre}
		<GenreDetail {genre} />
	{/key}
{:else}
	<main class="mx-auto max-w-7xl px-4 py-8 sm:px-6">
		<h1 class="mb-6 text-3xl font-bold tracking-tight sm:text-4xl">Browse genres</h1>
		<GenreGrid
			title="Genres"
			genres={genreDirectory}
			genreArtists={genres.data?.genre_artists}
			genreArtistImages={genres.data?.genre_artist_images}
			searchable
		/>
	</main>
{/if}

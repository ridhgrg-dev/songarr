<script lang="ts">
	import { run } from 'svelte/legacy';

	import { onMount, onDestroy } from 'svelte';
	import { browser } from '$app/environment';
	import { goto } from '$app/navigation';
	import AlbumCard from '$lib/components/AlbumCard.svelte';
	import SongRow from '$lib/components/SongRow.svelte';
	import SearchArtistCard from '$lib/components/SearchArtistCard.svelte';
	import ViewMoreAlbumCard from '$lib/components/ViewMoreAlbumCard.svelte';
	import ViewMoreArtistCard from '$lib/components/ViewMoreArtistCard.svelte';
	import ArtistCardSkeleton from '$lib/components/ArtistCardSkeleton.svelte';
	import AlbumCardSkeleton from '$lib/components/AlbumCardSkeleton.svelte';
	import type { Artist, Album, SongSearchResult, EnrichmentSource } from '$lib/types';
	import { searchStore } from '$lib/stores/search';
	import {
		fetchEnrichmentBatch,
		applyArtistEnrichment,
		applyAlbumEnrichment
	} from '$lib/utils/enrichment';
	import { isAbortError } from '$lib/utils/errorHandling';
	import { api } from '$lib/api/client';
	import {
		AlertCircle,
		ArrowRight,
		Check,
		Clock,
		Music,
		RefreshCw,
		Search,
		X
	} from 'lucide-svelte';
	import { playerStore } from '$lib/stores/player.svelte';
	import { recentSearches } from '$lib/stores/recentSearches.svelte';
	import SearchTopResult from '$lib/components/SearchTopResult.svelte';

	interface Props {
		data: { query: string };
	}

	let { data }: Props = $props();

	let artists: Artist[] = $state([]);
	let albums: Album[] = $state([]);
	let songs: SongSearchResult[] = $state([]);
	let topArtist: Artist | null = $state(null);
	let topAlbum: Album | null = $state(null);
	let loadingArtists = $state(false);
	let loadingAlbums = $state(false);
	let hasSearched = $state(false);
	let searchError = $state<string | null>(null);
	let showToast = $state(false);
	let toastText = $state('Added to Library');
	let toastTimeout: ReturnType<typeof setTimeout> | null = null;
	let abortController: AbortController | null = null;
	let enrichmentController: AbortController | null = null;
	let enrichmentSource: EnrichmentSource = $state('none');

	let isSearching = $derived(loadingArtists || loadingAlbums);
	let hasResults = $derived(artists.length > 0 || albums.length > 0 || songs.length > 0);
	let hasTopResult = $derived(topArtist != null || topAlbum != null);
	let displayedArtists = $derived(
		topArtist ? artists.filter((a) => a.musicbrainz_id !== topArtist?.musicbrainz_id) : artists
	);
	let displayedAlbums = $derived(
		topAlbum ? albums.filter((a) => a.musicbrainz_id !== topAlbum?.musicbrainz_id) : albums
	);

	function navigateToBucket(bucket: 'artists' | 'albums' | 'songs') {
		if (data.query) {
			goto(`/search/${bucket}?q=${encodeURIComponent(data.query)}`);
		}
	}

	function showStatusToast(message: string, durationMs = 3000) {
		if (toastTimeout) clearTimeout(toastTimeout);
		toastText = message;
		showToast = true;
		toastTimeout = setTimeout(() => {
			showToast = false;
			toastTimeout = null;
		}, durationMs);
	}

	function handleAlbumAdded() {
		showStatusToast('Added to Library', 3000);
	}

	function handleSongRequested(msg: string) {
		showStatusToast(msg, 3500);
	}

	async function fetchEnrichment() {
		if (artists.length === 0 && albums.length === 0) return;

		if (enrichmentController) {
			enrichmentController.abort();
		}
		enrichmentController = new AbortController();

		const artistRequests = artists.map((a) => ({
			musicbrainz_id: a.musicbrainz_id,
			name: a.title
		}));
		const albumRequests = albums.map((a) => ({
			musicbrainz_id: a.musicbrainz_id,
			artist_name: a.artist || '',
			album_name: a.title
		}));

		try {
			const enrichment = await fetchEnrichmentBatch(
				artistRequests,
				albumRequests,
				enrichmentController.signal
			);
			if (!enrichment) return;

			enrichmentSource = enrichment.source;
			artists = applyArtistEnrichment(artists, enrichment);
			albums = applyAlbumEnrichment(albums, enrichment);
			searchStore.setEnrichmentSource(enrichmentSource);
		} catch (error) {
			if (isAbortError(error)) {
				return;
			}
		}
	}

	async function performSearch(q: string, force = false) {
		const normalizedQuery = q.trim();
		searchError = null;
		if (normalizedQuery.length >= 2) {
			recentSearches.add(normalizedQuery);
		}
		const cached = force ? null : searchStore.getCache(normalizedQuery, { allowStale: true });
		const hasCachedResults = !!cached;
		const shouldRefresh = force || !cached || searchStore.isStale(cached.timestamp);

		if (cached) {
			hasSearched = true;
			artists = cached.artists;
			albums = cached.albums;
			songs = cached.songs ?? [];
			topArtist = cached.topArtist ?? null;
			topAlbum = cached.topAlbum ?? null;
			enrichmentSource = cached.enrichmentSource;
			loadingArtists = false;
			loadingAlbums = false;
		}

		if (abortController) {
			abortController.abort();
		}
		if (enrichmentController) {
			enrichmentController.abort();
		}

		if (!normalizedQuery) {
			artists = [];
			albums = [];
			songs = [];
			topArtist = null;
			topAlbum = null;
			hasSearched = false;
			enrichmentSource = 'none';
			searchStore.clear();
			return;
		}

		if (!shouldRefresh) {
			return;
		}

		abortController = new AbortController();
		hasSearched = true;
		if (!hasCachedResults) {
			artists = [];
			albums = [];
			songs = [];
			enrichmentSource = 'none';
		}
		loadingArtists = true;
		loadingAlbums = true;

		try {
			const responseData = await api.get<{
				artists?: Artist[];
				albums?: Album[];
				songs?: SongSearchResult[];
				top_artist?: Artist | null;
				top_album?: Album | null;
			}>(
				`/api/v1/search?q=${encodeURIComponent(normalizedQuery)}&limit_artists=6&limit_albums=12&limit_songs=8`,
				{ signal: abortController.signal }
			);
			artists = responseData.artists || [];
			albums = responseData.albums || [];
			songs = responseData.songs || [];
			topArtist = responseData.top_artist ?? null;
			topAlbum = responseData.top_album ?? null;
			searchError = null;
		} catch (e) {
			if (isAbortError(e)) {
				return;
			}
			searchError =
				e instanceof Error && e.message
					? e.message
					: 'Could not complete search. Please try again.';
			if (!hasCachedResults) {
				artists = [];
				albums = [];
				songs = [];
				topArtist = null;
				topAlbum = null;
			}
		} finally {
			loadingArtists = false;
			loadingAlbums = false;
		}

		if (searchError) {
			return;
		}

		searchStore.setResults(
			normalizedQuery,
			artists,
			albums,
			enrichmentSource,
			topArtist,
			topAlbum,
			songs
		);

		void fetchEnrichment();
	}

	let lastQuery = $state('');

	run(() => {
		if (browser && data.query && data.query !== lastQuery) {
			lastQuery = data.query;
			performSearch(data.query);
		} else if (browser && !data.query) {
			artists = [];
			albums = [];
			songs = [];
			topArtist = null;
			topAlbum = null;
			hasSearched = false;
			searchError = null;
			lastQuery = '';
			searchStore.clear();
		}
	});

	onMount(() => {
		if (browser) {
			const handleRefresh = () => {
				if (data.query) {
					performSearch(data.query);
				}
			};
			window.addEventListener('search-refresh', handleRefresh);

			return () => {
				window.removeEventListener('search-refresh', handleRefresh);
			};
		}
	});

	onDestroy(() => {
		if (toastTimeout) {
			clearTimeout(toastTimeout);
			toastTimeout = null;
		}
		if (abortController) {
			abortController.abort();
			abortController = null;
		}
		if (enrichmentController) {
			enrichmentController.abort();
			enrichmentController = null;
		}
	});
</script>

{#if hasSearched || isSearching}
	<div
		class="px-4 sm:px-6 lg:px-8 pt-6 pb-2 flex flex-col sm:flex-row sm:items-end justify-between gap-4"
	>
		<div>
			<p class="text-[11px] font-bold uppercase tracking-[0.16em] text-primary/80 mb-1">
				Search Results
			</p>
			<h1 class="text-2xl sm:text-3xl font-extrabold tracking-tight">
				&ldquo;{data.query}&rdquo;
			</h1>
		</div>

		<div
			class="inline-flex items-center gap-1 rounded-xl bg-base-200/90 p-1 border border-white/[0.06] flex-wrap self-start sm:self-auto"
			role="tablist"
			aria-label="Search categories"
		>
			<button
				type="button"
				role="tab"
				aria-selected="true"
				class="px-3.5 py-1.5 rounded-lg text-sm font-semibold bg-primary text-primary-content shadow-sm cursor-pointer transition-all"
			>
				All
			</button>
			<button
				type="button"
				role="tab"
				aria-selected="false"
				class="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-sm font-medium text-base-content/70 hover:text-base-content hover:bg-base-300/70 cursor-pointer transition-all"
				onclick={() => navigateToBucket('songs')}
			>
				<span>Songs</span>
				{#if songs.length > 0}
					<span
						class="rounded-full bg-accent/15 text-accent px-1.5 py-0.5 text-[10px] font-bold tabular-nums"
					>
						{songs.length}
					</span>
				{/if}
			</button>
			<button
				type="button"
				role="tab"
				aria-selected="false"
				class="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-sm font-medium text-base-content/70 hover:text-base-content hover:bg-base-300/70 cursor-pointer transition-all"
				onclick={() => navigateToBucket('artists')}
			>
				<span>Artists</span>
				{#if artists.length > 0}
					<span
						class="rounded-full bg-base-content/10 px-1.5 py-0.5 text-[10px] font-bold tabular-nums"
					>
						{artists.length}
					</span>
				{/if}
			</button>
			<button
				type="button"
				role="tab"
				aria-selected="false"
				class="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-sm font-medium text-base-content/70 hover:text-base-content hover:bg-base-300/70 cursor-pointer transition-all"
				onclick={() => navigateToBucket('albums')}
			>
				<span>Albums</span>
				{#if albums.length > 0}
					<span
						class="rounded-full bg-base-content/10 px-1.5 py-0.5 text-[10px] font-bold tabular-nums"
					>
						{albums.length}
					</span>
				{/if}
			</button>
		</div>
	</div>
{/if}

{#if isSearching && !hasResults}
	<section class="px-4 sm:px-6 lg:px-8 py-4 space-y-8">
		<div>
			<h2 class="text-xl font-bold mb-4">Artists</h2>
			<div class="bg-base-200/40 border border-white/10 rounded-2xl p-4">
				<div
					class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4"
				>
					{#each Array(6) as _, i (`artist-skeleton-${i}`)}
						<ArtistCardSkeleton variant="detailed" />
					{/each}
				</div>
			</div>
		</div>

		<div>
			<div class="flex items-center justify-between mb-4">
				<h2 class="text-xl font-bold">Albums</h2>
			</div>
			<div class="bg-base-200/40 border border-white/10 rounded-2xl p-4">
				<div
					class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4"
				>
					{#each Array(6) as _, i (`album-skeleton-${i}`)}
						<AlbumCardSkeleton />
					{/each}
				</div>
			</div>
		</div>
	</section>
{:else if hasSearched}
	<section class="px-4 sm:px-6 lg:px-8 py-4 space-y-8">
		{#if searchError}
			<div class="alert alert-error rounded-2xl shadow-sm" role="alert">
				<AlertCircle class="h-5 w-5 shrink-0" aria-hidden="true" />
				<div class="flex-1 min-w-0">
					<p class="font-semibold text-sm">Search failed</p>
					<p class="text-xs opacity-90">{searchError}</p>
				</div>
				<button
					type="button"
					class="btn btn-sm btn-ghost border border-current/25 gap-1.5"
					onclick={() => performSearch(data.query, true)}
				>
					<RefreshCw class="h-3.5 w-3.5" />
					Retry
				</button>
			</div>
		{/if}

		{#if !searchError || hasResults}
			{#if hasTopResult && !isSearching}
				<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
					{#if topArtist}
						<SearchTopResult artist={topArtist} />
					{/if}
					{#if topAlbum}
						<SearchTopResult album={topAlbum} />
					{/if}
				</div>
			{/if}

			<div>
				<div class="flex items-center justify-between mb-3.5">
					<div class="flex items-center gap-2.5">
						<h2 class="text-xl font-bold tracking-tight">Songs</h2>
						<span
							class="hidden sm:inline-flex items-center gap-1 rounded-full bg-accent/12 border border-accent/20 px-2.5 py-0.5 text-[11px] font-semibold text-accent"
						>
							<Music class="h-3 w-3" />
							1-click track request
						</span>
					</div>
					{#if songs.length > 0}
						<a
							href={`/search/songs?q=${encodeURIComponent(data.query)}`}
							class="btn btn-ghost btn-xs rounded-full text-primary hover:bg-primary/10 gap-1"
						>
							See all songs <ArrowRight class="h-3.5 w-3.5" />
						</a>
					{/if}
				</div>
				{#if loadingAlbums && songs.length === 0}
					<div class="bg-base-200/40 border border-white/10 rounded-2xl p-4 space-y-2.5">
						{#each Array(4) as _, i (`song-skeleton-${i}`)}
							<div class="h-16 rounded-xl bg-base-100/50 animate-pulse"></div>
						{/each}
					</div>
				{:else if songs.length > 0}
					<div class="bg-base-200/40 border border-white/10 rounded-2xl p-4 space-y-2.5">
						{#each songs.slice(0, 8) as song (song.recording_mbid)}
							<SongRow {song} onrequested={handleSongRequested} />
						{/each}
					</div>
				{:else}
					<div
						class="p-8 bg-base-200/40 border border-white/10 rounded-2xl text-center text-base-content/60"
					>
						No songs found
					</div>
				{/if}
			</div>

			<div>
				<h2 class="text-xl font-bold tracking-tight mb-3.5">Artists</h2>
				{#if loadingArtists}
					<div class="bg-base-200/40 border border-white/10 rounded-2xl p-4">
						<div
							class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4"
						>
							{#each Array(6) as _, i (`artist-skeleton-${i}`)}
								<ArtistCardSkeleton variant="detailed" />
							{/each}
						</div>
					</div>
				{:else if displayedArtists.length > 0}
					<div class="bg-base-200/40 border border-white/10 rounded-2xl p-4 overflow-hidden">
						<div
							class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4"
						>
							{#each displayedArtists.slice(0, 5) as artist (artist.musicbrainz_id)}
								<SearchArtistCard {artist} {enrichmentSource} />
							{/each}
							<ViewMoreArtistCard />
						</div>
					</div>
				{:else}
					<div
						class="p-8 bg-base-200/40 border border-white/10 rounded-2xl text-center text-base-content/60"
					>
						No artists found
					</div>
				{/if}
			</div>

			<div>
				<div class="flex items-center justify-between mb-4">
					<h2 class="text-xl font-bold">Albums</h2>
					{#if displayedAlbums.length > 0}
						<a
							href={`/search/albums?q=${encodeURIComponent(data.query)}`}
							class="text-sm text-primary hover:underline"
						>
							View more <ArrowRight class="h-4 w-4 inline align-middle" />
						</a>
					{/if}
				</div>
				{#if loadingAlbums}
					<div class="bg-base-200/40 border border-white/10 rounded-2xl p-4">
						<div
							class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4"
						>
							{#each Array(6) as _, i (`album-skeleton-${i}`)}
								<AlbumCardSkeleton />
							{/each}
						</div>
					</div>
				{:else if displayedAlbums.length > 0}
					<div class="bg-base-200/40 border border-white/10 rounded-2xl p-4">
						<div
							class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4"
						>
							{#each displayedAlbums as album (album.musicbrainz_id)}
								<AlbumCard {album} {enrichmentSource} onadded={handleAlbumAdded} />
							{/each}
							<ViewMoreAlbumCard />
						</div>
					</div>
				{:else}
					<div
						class="p-8 bg-base-200/40 border border-white/10 rounded-2xl text-center text-base-content/60"
					>
						No albums found
					</div>
				{/if}
			</div>
		{/if}
	</section>
{:else}
	<div class="mx-auto max-w-2xl px-4 sm:px-6 py-16 sm:py-24 text-center">
		<div
			class="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-accent/20 via-primary/20 to-secondary/20 border border-white/10 shadow-lg"
		>
			<Search class="h-7 w-7 text-primary" />
		</div>
		<h1 class="text-2xl sm:text-3xl font-extrabold tracking-tight mb-2">
			Find your next favorite track
		</h1>
		<p class="text-sm sm:text-base text-base-content/60 max-w-md mx-auto mb-8">
			Search for individual songs, full albums, or artists to add straight to Lidarr. Press
			<kbd class="kbd kbd-xs mx-0.5">⌘K</kbd> anytime to search.
		</p>

		{#if recentSearches.items.length > 0}
			<div class="rounded-2xl bg-base-200/40 border border-white/10 p-4 text-left">
				<div class="flex items-center justify-between mb-3">
					<span class="text-xs font-semibold uppercase tracking-wider text-base-content/50">
						Recent Searches
					</span>
					<button
						type="button"
						class="text-xs text-base-content/45 hover:text-base-content cursor-pointer"
						onclick={() => recentSearches.clear()}
					>
						Clear all
					</button>
				</div>
				<div class="flex flex-wrap gap-2">
					{#each recentSearches.items as term (term)}
						<div
							class="inline-flex items-center gap-1 rounded-full bg-base-300/70 border border-white/[0.06] hover:border-primary/35 pl-3 pr-1.5 py-1.5 text-sm transition-colors"
						>
							<button
								type="button"
								class="inline-flex items-center gap-1.5 text-base-content/85 hover:text-primary cursor-pointer"
								onclick={() => goto(`/search?q=${encodeURIComponent(term)}`)}
							>
								<Clock class="h-3.5 w-3.5 opacity-50" />
								<span>{term}</span>
							</button>
							<button
								type="button"
								class="p-0.5 rounded-full opacity-45 hover:opacity-100 hover:bg-base-100/60 cursor-pointer"
								onclick={() => recentSearches.remove(term)}
								aria-label="Remove {term}"
							>
								<X class="h-3.5 w-3.5" />
							</button>
						</div>
					{/each}
				</div>
			</div>
		{/if}
	</div>
{/if}

{#if showToast}
	<div
		class="fixed right-4 z-[75] transition-all duration-300"
		style="bottom: calc(var(--ms-bottom-nav-offset, 0px) + {playerStore.isPlayerVisible
			? 'var(--ms-player-height, 0px) + '
			: ''}0.75rem);"
		role="status"
		aria-live="polite"
	>
		<div class="alert alert-success shadow-lg">
			<Check class="h-6 w-6" />
			<span>{toastText}</span>
		</div>
	</div>
{/if}

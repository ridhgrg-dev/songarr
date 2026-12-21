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
		ChevronRight,
		Clock,
		Compass,
		Flame,
		Music,
		RefreshCw,
		Search,
		Sparkles,
		TrendingUp,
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
	let searchInput = $state('');
	let searchDebounce: ReturnType<typeof setTimeout> | null = null;

	const BROWSE_GENRES = [
		{ name: 'Pop', color: 'linear-gradient(135deg, #be185d, #831843)' },
		{ name: 'Hip-Hop', color: 'linear-gradient(135deg, #b45309, #78350f)' },
		{ name: 'Rock', color: 'linear-gradient(135deg, #b91c1c, #7f1d1d)' },
		{ name: 'Electronic', color: 'linear-gradient(135deg, #0369a1, #1e3a8a)' },
		{ name: 'R&B', color: 'linear-gradient(135deg, #6d28d9, #4c1d95)' },
		{ name: 'Indie', color: 'linear-gradient(135deg, #0f766e, #115e59)' },
		{ name: 'Jazz', color: 'linear-gradient(135deg, #a16207, #713f12)' },
		{ name: 'Country', color: 'linear-gradient(135deg, #c2410c, #7c2d12)' }
	];

	function handleInlineInput() {
		if (searchDebounce) clearTimeout(searchDebounce);
		const q = searchInput.trim();
		if (!q) {
			goto('/search', { replaceState: true, keepFocus: true });
			return;
		}
		searchDebounce = setTimeout(() => {
			goto(`/search?q=${encodeURIComponent(q)}`, { replaceState: true, keepFocus: true });
		}, 280);
	}

	function handleInlineSubmit(e: SubmitEvent) {
		e.preventDefault();
		if (searchDebounce) clearTimeout(searchDebounce);
		const q = searchInput.trim();
		if (q) {
			goto(`/search?q=${encodeURIComponent(q)}`);
		}
	}

	function clearInlineSearch() {
		if (searchDebounce) clearTimeout(searchDebounce);
		searchInput = '';
		goto('/search', { replaceState: true });
	}

	run(() => {
		if (browser && data.query && data.query !== lastQuery) {
			lastQuery = data.query;
			searchInput = data.query;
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
			searchInput = '';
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
		if (searchDebounce) {
			clearTimeout(searchDebounce);
			searchDebounce = null;
		}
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

<!-- Exact Plexamp v4 Search Bar (always ready at top of Search tab) -->
<div
	class="sticky top-[calc(3.25rem+var(--ms-safe-top))] md:top-[calc(3.6rem+var(--ms-safe-top))] z-30 bg-[#0d0d11]/90 backdrop-blur-xl border-b border-white/[0.06] px-4 py-3 sm:px-6 lg:px-8"
>
	<form class="max-w-3xl mx-auto flex items-center gap-2" onsubmit={handleInlineSubmit}>
		<div class="relative flex-1">
			<Search
				class="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-white/45"
			/>
			<input
				type="search"
				bind:value={searchInput}
				oninput={handleInlineInput}
				placeholder="Artists, albums, songs..."
				aria-label="Search music"
				class="w-full rounded-xl bg-white/[0.08] border border-white/[0.08] py-2.5 pl-10 pr-10 text-sm text-white placeholder:text-white/45 focus:outline-none focus:border-primary/60 focus:bg-white/[0.11] transition-colors"
			/>
			{#if searchInput}
				<button
					type="button"
					class="absolute right-2.5 top-1/2 -translate-y-1/2 flex h-6 w-6 items-center justify-center rounded-full bg-white/10 text-white/70 hover:text-white"
					onclick={clearInlineSearch}
					aria-label="Clear search"
				>
					<X class="h-3.5 w-3.5" />
				</button>
			{/if}
		</div>
	</form>
</div>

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
	<!-- Plexamp v4 Search Idle Screen + Folded-In Discover Hub -->
	<div class="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8 py-5 space-y-8">
		<div class="flex items-center justify-between">
			<h1 class="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
				Search
			</h1>
			<a
				href="/search/songs"
				class="inline-flex items-center gap-1.5 rounded-full bg-white/[0.07] hover:bg-white/[0.12] px-3 py-1.5 text-xs font-semibold text-white/85 transition-colors"
			>
				<Music class="h-3.5 w-3.5" style="color: rgb(var(--plexamp-accent));" />
				<span>Find Song</span>
			</a>
		</div>

		{#if recentSearches.items.length > 0}
			<section>
				<div class="plexamp-section-header">
					<h2 class="text-sm font-bold uppercase tracking-wider text-white/50">Recent Searches</h2>
					<button
						type="button"
						class="text-xs font-medium text-white/45 hover:text-white cursor-pointer"
						onclick={() => recentSearches.clear()}
					>
						Clear
					</button>
				</div>
				<div
					class="divide-y divide-white/[0.06] rounded-xl bg-white/[0.03] border border-white/[0.06] overflow-hidden"
				>
					{#each recentSearches.items as term (term)}
						<div
							class="flex items-center justify-between gap-2 px-3.5 py-2.5 hover:bg-white/[0.05] transition-colors"
						>
							<button
								type="button"
								class="flex min-w-0 flex-1 items-center gap-3 text-left text-sm text-white/90 cursor-pointer"
								onclick={() => goto(`/search?q=${encodeURIComponent(term)}`)}
							>
								<Clock class="h-4 w-4 shrink-0 text-white/40" />
								<span class="truncate">{term}</span>
							</button>
							<button
								type="button"
								class="p-1 rounded-full text-white/40 hover:text-white hover:bg-white/10 cursor-pointer"
								onclick={() => recentSearches.remove(term)}
								aria-label="Remove {term}"
							>
								<X class="h-3.5 w-3.5" />
							</button>
						</div>
					{/each}
				</div>
			</section>
		{/if}

		<!-- Discover Hub folded cleanly into Search -->
		<section class="space-y-3">
			<h2 class="plexamp-section-title">Discover</h2>
			<div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
				<a
					href="/discover"
					class="group flex items-center justify-between rounded-xl p-4 transition-transform active:scale-[0.98]"
					style="background: linear-gradient(135deg, rgba(229,160,13,0.28), rgba(22,22,28,0.95)); border: 1px solid rgba(229,160,13,0.25);"
				>
					<div class="flex items-center gap-3">
						<Compass class="h-6 w-6" style="color: rgb(var(--plexamp-accent));" />
						<div>
							<p class="text-sm font-bold text-white">Discover Queue</p>
							<p class="text-xs text-white/60">Personalized picks & mixes</p>
						</div>
					</div>
					<ChevronRight class="h-4 w-4 text-white/45 group-hover:text-white transition-colors" />
				</a>
				<a
					href="/popular"
					class="group flex items-center justify-between rounded-xl bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.06] p-4 transition-colors"
				>
					<div class="flex items-center gap-3">
						<Flame class="h-5 w-5 text-amber-400" />
						<div>
							<p class="text-sm font-bold text-white">Popular Albums</p>
							<p class="text-xs text-white/55">Most listened releases</p>
						</div>
					</div>
					<ChevronRight class="h-4 w-4 text-white/40 group-hover:text-white" />
				</a>
				<a
					href="/trending"
					class="group flex items-center justify-between rounded-xl bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.06] p-4 transition-colors"
				>
					<div class="flex items-center gap-3">
						<TrendingUp class="h-5 w-5 text-emerald-400" />
						<div>
							<p class="text-sm font-bold text-white">Trending Artists</p>
							<p class="text-xs text-white/55">Rising across charts</p>
						</div>
					</div>
					<ChevronRight class="h-4 w-4 text-white/40 group-hover:text-white" />
				</a>
			</div>
		</section>

		<!-- Plexamp-style Browse Genres Grid -->
		<section class="space-y-3">
			<div class="flex items-center gap-2">
				<Sparkles class="h-4 w-4" style="color: rgb(var(--plexamp-accent));" />
				<h2 class="plexamp-section-title">Browse Genres</h2>
			</div>
			<div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
				{#each BROWSE_GENRES as g (g.name)}
					<a
						href={`/genre?name=${encodeURIComponent(g.name)}`}
						class="flex h-20 items-end rounded-xl p-3.5 font-display text-base font-bold text-white shadow-sm transition-transform hover:scale-[1.02] active:scale-[0.97]"
						style="background: {g.color};"
					>
						{g.name}
					</a>
				{/each}
			</div>
		</section>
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

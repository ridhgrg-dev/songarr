<script lang="ts">
	import { API } from '$lib/constants';
	import { api } from '$lib/api/client';
	import { onDestroy } from 'svelte';
	import { playerStore } from '$lib/stores/player.svelte';
	import { playbackToast } from '$lib/stores/playbackToast.svelte';
	import LocalMixes from '$lib/components/LocalMixes.svelte';
	import LocalBrowseViews from '$lib/components/LocalBrowseViews.svelte';
	import LocalSongModal from '$lib/components/LocalSongModal.svelte';
	import LocalArtistModal from '$lib/components/LocalArtistModal.svelte';
	import { buildQueueItemsFromLocal, compareDiscTrack } from '$lib/player/queueHelpers';
	import {
		getLocalFilesSidebarCachedData,
		getLocalFilesAlbumsListCachedData,
		isLocalFilesSidebarCacheStale,
		isLocalFilesAlbumsListCacheStale,
		setLocalFilesAlbumsListCachedData,
		setLocalFilesSidebarCachedData
	} from '$lib/utils/localFilesCache';
	import {
		createLibraryController,
		type LibraryAdapter,
		type SidebarData
	} from '$lib/utils/libraryController.svelte';
	import LibraryPage from '$lib/components/LibraryPage.svelte';
	import type {
		LocalAlbumSummary,
		LocalArtistSummary,
		LocalGenreInfo,
		LocalPaginatedResponse,
		LocalSongItem,
		LocalStorageStats,
		LocalTrackInfo
	} from '$lib/types';
	import {
		Disc3,
		HardDrive,
		Headphones,
		ListPlus,
		ListStart,
		Mic,
		Music,
		Play,
		RefreshCw,
		Search,
		X
	} from 'lucide-svelte';

	let { playerOnly = false }: { playerOnly?: boolean } = $props();

	function formatSize(bytes: number): string {
		if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
		if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
		return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
	}

	const adapter: LibraryAdapter<LocalAlbumSummary> = {
		sourceType: 'local',

		getAlbumId: (a) => a.lidarr_album_id,
		getAlbumName: (a) => a.name,
		getArtistName: (a) => a.artist_name,
		getAlbumMbid: (a) => a.musicbrainz_id ?? undefined,
		getAlbumImageUrl: (a) => a.cover_url ?? null,
		getAlbumYear: (a) => a.year,

		async fetchAlbums({ limit, offset, sortBy, sortOrder, search, genre, signal }) {
			const url = API.local.albums(limit, offset, sortBy, search, sortOrder, genre || undefined);
			const data: LocalPaginatedResponse = await api.get(url, { signal });
			return { items: data.items, total: data.total };
		},

		async fetchSidebarData(signal) {
			const [recent, genres] = await Promise.all([
				api.get<LocalAlbumSummary[]>(API.local.recent(), { signal }),
				api.get<LocalGenreInfo[]>(API.local.genres(40), { signal }).catch(() => [])
			]);
			return {
				data: {
					recentAlbums: recent.filter((album) => album.lidarr_album_id > 0),
					favoriteAlbums: [],
					genres: genres.map((g) => g.name),
					moods: [],
					stats: null
				},
				hasFreshData: true
			};
		},

		fetchAlbumQueueItems: getAlbumQueue,

		async launchPlayback(album, shuffle) {
			const tracks = await getAlbumQueue(album);
			if (tracks.length) playerStore.playQueue(tracks, 0, shuffle);
		},

		getAlbumsListCached: (key) => getLocalFilesAlbumsListCachedData(key),
		setAlbumsListCached: (key, data) => setLocalFilesAlbumsListCachedData(data, key),
		isAlbumsListCacheStale: (ts) => isLocalFilesAlbumsListCacheStale(ts),
		getSidebarCached: () => {
			const c = getLocalFilesSidebarCachedData();
			if (!c) return null;
			return {
				data: {
					recentAlbums: c.data.recentAlbums.filter((album) => album.lidarr_album_id > 0),
					favoriteAlbums: [],
					genres: [],
					moods: [],
					stats: null
				} as SidebarData<LocalAlbumSummary>,
				timestamp: c.timestamp
			};
		},
		setSidebarCached: (data) =>
			setLocalFilesSidebarCachedData({
				recentAlbums: data.recentAlbums,
				stats: null
			}),
		isSidebarCacheStale: (ts) => isLocalFilesSidebarCacheStale(ts),

		sortOptions: [
			{ value: 'name', label: 'Name' },
			{ value: 'date_added', label: 'Date Added' },
			{ value: 'year', label: 'Year' }
		],
		defaultSortBy: 'name',
		ascValue: 'asc',
		descValue: 'desc',
		getDefaultSortOrder: (field) => (field === 'name' ? 'asc' : 'desc'),
		supportsGenres: true,
		supportsMoods: false,
		supportsDecades: false,
		supportsTags: false,
		supportsFavorites: false,
		supportsShuffle: true,
		errorMessage: "Couldn't reach the local files service"
	};

	async function getAlbumQueue(album: LocalAlbumSummary) {
		const tracks: LocalTrackInfo[] = await api.get(API.local.albumTracks(album.lidarr_album_id));
		const sorted = [...tracks].sort(compareDiscTrack);
		return buildQueueItemsFromLocal(sorted, {
			albumId: album.musicbrainz_id || String(album.lidarr_album_id),
			albumName: album.name,
			artistName: album.artist_name,
			coverUrl: album.cover_url ?? null,
			artistId: album.artist_mbid ?? undefined
		});
	}

	type LocalSongHit = {
		title: string;
		artist_name: string;
		album_name: string;
		format: string;
		lidarr_album_id: number;
		musicbrainz_id: string;
		artist_mbid?: string | null;
		cover_url?: string | null;
	};
	type LocalArtistHit = {
		name: string;
		artist_mbid: string | null;
		album_count: number;
		track_count: number;
		cover_url: string | null;
		first_album_id: number;
	};
	type LocalSearchAllResponse = {
		songs: LocalSongHit[];
		artists: LocalArtistHit[];
		albums: LocalAlbumSummary[];
	};

	const ctrl = createLibraryController(adapter);
	let browseView = $state<'albums' | 'artists' | 'songs'>('albums');
	let typedStats = $state<LocalStorageStats | null>(null);
	let scanning = $state(false);
	let statsError = $state(false);
	let refreshing = $state(false);
	let refreshMessage = $state('');
	let unifiedQuery = $state('');
	let searchBusy = $state(false);
	let searchTab = $state<'all' | 'songs' | 'artists' | 'albums'>('all');
	let searchResults = $state<LocalSearchAllResponse | null>(null);
	let searchSongModalOpen = $state(false);
	let searchSelectedSong = $state<LocalSongItem | null>(null);
	let searchArtistModalOpen = $state(false);
	let searchSelectedArtist = $state<LocalArtistSummary | null>(null);
	let searchDebounce: ReturnType<typeof setTimeout> | null = null;
	let searchAbort: AbortController | null = null;
	const storageRequest = new AbortController();
	onDestroy(() => {
		if (searchDebounce) clearTimeout(searchDebounce);
		searchAbort?.abort();
		storageRequest.abort();
	});

	function handleUnifiedSearchInput() {
		if (searchDebounce) clearTimeout(searchDebounce);
		const q = unifiedQuery.trim();
		if (!q) {
			searchAbort?.abort();
			searchResults = null;
			searchBusy = false;
			return;
		}
		searchDebounce = setTimeout(() => {
			void runUnifiedSearch(q);
		}, 200);
	}

	async function runUnifiedSearch(q: string) {
		searchAbort?.abort();
		const ac = new AbortController();
		searchAbort = ac;
		searchBusy = true;
		try {
			const res = await api.get<LocalSearchAllResponse>(API.local.searchAll(q, 18), {
				signal: ac.signal
			});
			if (!ac.signal.aborted) searchResults = res;
		} catch {
			// ignore aborted or transient errors
		} finally {
			if (searchAbort === ac) searchBusy = false;
		}
	}

	function clearUnifiedSearch() {
		unifiedQuery = '';
		if (searchDebounce) clearTimeout(searchDebounce);
		searchAbort?.abort();
		searchResults = null;
		searchBusy = false;
	}

	function normalizeTrackName(text: string): string {
		return text
			.normalize('NFKD')
			.replace(/[\u0300-\u036f]/g, '')
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, ' ')
			.trim();
	}

	async function playSongHit(
		song: LocalSongHit,
		action: boolean | 'play' | 'next' | 'queue' = 'play'
	) {
		const mode: 'play' | 'next' | 'queue' =
			action === true ? 'queue' : action === false ? 'play' : action;
		if (!song.lidarr_album_id) {
			playbackToast.show(`Could not locate album files for "${song.title}"`, 'warning');
			return;
		}
		try {
			const tracks: LocalTrackInfo[] = await api.get(API.local.albumTracks(song.lidarr_album_id));
			const sorted = [...tracks].sort(compareDiscTrack);
			const items = buildQueueItemsFromLocal(sorted, {
				albumId: song.musicbrainz_id || String(song.lidarr_album_id),
				albumName: song.album_name,
				artistName: song.artist_name,
				coverUrl: song.cover_url ?? null,
				artistId: song.artist_mbid ?? undefined
			});
			if (!items.length) {
				playbackToast.show(`No playable audio files found for "${song.title}"`, 'warning');
				return;
			}
			const want = normalizeTrackName(song.title);
			const matched = items.findIndex((it) => {
				const norm = normalizeTrackName(it.trackName);
				return norm === want || norm.includes(want) || want.includes(norm);
			});
			const idx = matched >= 0 ? matched : 0;
			if (mode === 'queue') {
				playerStore.addToQueue(items[idx]);
			} else if (mode === 'next') {
				playerStore.playNext(items[idx]);
			} else {
				playerStore.playQueue(items, idx, false);
			}
		} catch {
			playbackToast.show(`Failed to load "${song.title}" for playback`, 'error');
		}
	}

	function openSearchSongDetails(song: LocalSongHit) {
		searchSelectedSong = {
			title: song.title,
			artist_name: song.artist_name,
			album_name: song.album_name,
			format: song.format,
			lidarr_album_id: song.lidarr_album_id,
			musicbrainz_id: song.musicbrainz_id,
			artist_mbid: song.artist_mbid ?? null,
			cover_url: song.cover_url ?? null,
			genres: []
		};
		searchSongModalOpen = true;
	}

	function openSearchArtistDetails(artist: LocalArtistHit) {
		searchSelectedArtist = {
			name: artist.name,
			artist_mbid: artist.artist_mbid ?? null,
			album_count: artist.album_count,
			track_count: artist.track_count,
			cover_url: artist.cover_url ?? null,
			first_album_id: artist.first_album_id,
			album_ids: artist.first_album_id ? [artist.first_album_id] : [],
			genres: []
		};
		searchArtistModalOpen = true;
	}

	async function playArtistHit(artist: LocalArtistHit) {
		if (!artist.first_album_id) return;
		try {
			const tracks: LocalTrackInfo[] = await api.get(API.local.albumTracks(artist.first_album_id));
			const sorted = [...tracks].sort(compareDiscTrack);
			const items = buildQueueItemsFromLocal(sorted, {
				albumId: String(artist.first_album_id),
				albumName: artist.name,
				artistName: artist.name,
				coverUrl: artist.cover_url ?? null,
				artistId: artist.artist_mbid ?? undefined
			});
			if (items.length) playerStore.playQueue(items, 0, true);
		} catch {
			// ignore
		}
	}

	async function refreshLibrary() {
		refreshing = true;
		refreshMessage = '';
		try {
			const syncRes = await api.global
				.post<{ status?: string; artists?: number; albums?: number }>('/api/v1/library/sync')
				.catch(() => null);
			await api.post(API.local.refresh(), undefined, { signal: storageRequest.signal });
			await Promise.all([ctrl.fetchAlbums(true, true), ctrl.fetchSidebar(true)]);
			if (!ctrl.fetchError) {
				if (syncRes && typeof syncRes.albums === 'number' && syncRes.status === 'success') {
					refreshMessage = `Synced ${syncRes.artists ?? 0} artists, ${syncRes.albums} albums.`;
				} else {
					refreshMessage = 'Library synced.';
				}
			}
		} catch {
			if (!storageRequest.signal.aborted)
				refreshMessage = "Couldn't sync from Lidarr. Your last loaded library is still available.";
		} finally {
			refreshing = false;
		}
	}

	async function getStorageDetails() {
		scanning = true;
		statsError = false;
		try {
			typedStats = await api.get<LocalStorageStats>(API.local.stats(), {
				signal: storageRequest.signal
			});
		} catch {
			statsError = !storageRequest.signal.aborted;
		} finally {
			scanning = false;
		}
	}
</script>

<LibraryPage
	{ctrl}
	headerTitle="Local Music"
	recentLabel="Recently Added"
	contextMenuBackdrop
	hideSearch
	embedded={!playerOnly}
	showCustomBrowse={browseView !== 'albums'}
	emptyTitle="No local files found"
	emptyDescription={playerOnly
		? 'Ask your server admin to check the music folder.'
		: 'Check that your music folder is mounted and set up in Settings.'}
>
	{#snippet headerIcon()}
		<Headphones class="h-8 w-8 text-accent" />
	{/snippet}

	{#snippet browseHeader()}
		<div class="mb-4 flex flex-wrap items-center justify-between gap-3">
			<div
				class="inline-flex rounded-full border border-base-content/15 bg-base-200/80 p-1"
				role="tablist"
				aria-label="Browse library by"
			>
				{#each [{ id: 'albums', label: 'Albums', icon: Disc3 }, { id: 'artists', label: 'Artists', icon: Mic }, { id: 'songs', label: 'Songs', icon: Music }] as tab (tab.id)}
					<button
						type="button"
						role="tab"
						aria-selected={browseView === tab.id}
						class="btn btn-sm rounded-full gap-1.5 {browseView === tab.id
							? 'btn-primary shadow-sm'
							: 'btn-ghost'}"
						onclick={() => (browseView = tab.id as typeof browseView)}
					>
						<tab.icon class="h-3.5 w-3.5" />
						{tab.label}
					</button>
				{/each}
			</div>
		</div>
	{/snippet}

	{#snippet customBrowseContent()}
		{#if browseView !== 'albums'}
			<LocalBrowseViews
				mode={browseView}
				genres={ctrl.genres}
				onPlaySong={(song, enqueueOnly) => playSongHit(song, enqueueOnly)}
			/>
		{/if}
	{/snippet}

	{#snippet statsPanel()}
		<!-- Unified Local Search (Songs, Artists & Albums) -->
		<div class="mb-5">
			<label
				class="input input-bordered flex w-full items-center gap-2 rounded-2xl bg-base-200/80 shadow-sm"
			>
				<Search class="h-4 w-4 shrink-0 text-base-content/55" />
				<input
					type="search"
					class="grow"
					bind:value={unifiedQuery}
					oninput={handleUnifiedSearchInput}
					placeholder="Search your music — songs, artists, albums, year, or genre…"
					aria-label="Search songs, artists, and albums"
				/>
				{#if unifiedQuery}
					<button
						type="button"
						class="btn btn-ghost btn-xs btn-circle"
						aria-label="Clear music search"
						onclick={clearUnifiedSearch}
					>
						<X class="h-3.5 w-3.5" />
					</button>
				{/if}
			</label>

			{#if unifiedQuery.trim()}
				<div class="mt-3 rounded-2xl border border-white/10 bg-base-200/90 p-4 shadow-md">
					<div class="mb-3 flex flex-wrap items-center justify-between gap-2">
						<div class="flex flex-wrap gap-1.5" role="tablist" aria-label="Search result types">
							{#each [{ id: 'all', label: 'All' }, { id: 'songs', label: `Songs (${searchResults?.songs.length ?? 0})` }, { id: 'artists', label: `Artists (${searchResults?.artists.length ?? 0})` }, { id: 'albums', label: `Albums (${searchResults?.albums.length ?? 0})` }] as tab (tab.id)}
								<button
									type="button"
									role="tab"
									aria-selected={searchTab === tab.id}
									class="btn btn-xs rounded-full {searchTab === tab.id
										? 'btn-primary'
										: 'btn-ghost'}"
									onclick={() => (searchTab = tab.id as typeof searchTab)}
								>
									{tab.label}
								</button>
							{/each}
						</div>
						{#if searchBusy}
							<span class="text-xs text-base-content/60">Searching…</span>
						{/if}
					</div>

					{#if searchResults}
						{@const noHits =
							searchResults.songs.length === 0 &&
							searchResults.artists.length === 0 &&
							searchResults.albums.length === 0}
						{#if noHits && !searchBusy}
							<p class="py-4 text-center text-sm text-base-content/60">
								No local songs, artists, or albums matched "{unifiedQuery.trim()}".
							</p>
						{:else}
							<div class="space-y-4">
								{#if (searchTab === 'all' || searchTab === 'songs') && searchResults.songs.length > 0}
									<div>
										<h3
											class="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-base-content/60"
										>
											<Music class="h-3.5 w-3.5" /> Songs
										</h3>
										<div
											class="divide-y divide-white/[0.07] rounded-2xl border border-white/[0.08] bg-white/[0.04] backdrop-blur-md overflow-hidden"
										>
											{#each searchResults.songs.slice(0, searchTab === 'all' ? 6 : 18) as song, idx (`${song.lidarr_album_id}-${song.title}-${idx}`)}
												<div
													class="flex items-center gap-3 px-3 py-2.5 transition-colors hover:bg-white/[0.06] group"
												>
													<button
														type="button"
														class="btn btn-primary btn-xs btn-circle shrink-0"
														aria-label={`Play ${song.title}`}
														disabled={!song.lidarr_album_id}
														onclick={() => void playSongHit(song, 'play')}
													>
														<Play class="h-3 w-3 fill-current ml-0.5" />
													</button>
													{#if song.cover_url}
														<img
															src={song.cover_url}
															alt=""
															class="h-9 w-9 shrink-0 rounded object-cover"
															loading="lazy"
														/>
													{/if}
													<button
														type="button"
														class="min-w-0 flex-1 text-left cursor-pointer"
														onclick={() => openSearchSongDetails(song)}
													>
														<p
															class="truncate text-sm font-medium group-hover:text-sky-300 transition-colors"
														>
															{song.title}
														</p>
														<p class="truncate text-xs text-base-content/60">
															{song.artist_name}{song.album_name ? ` · ${song.album_name}` : ''}
														</p>
													</button>
													<span class="badge badge-xs badge-ghost uppercase">{song.format}</span>
													{#if song.lidarr_album_id}
														<button
															type="button"
															class="btn btn-ghost btn-xs btn-circle"
															aria-label={`Play ${song.title} next`}
															title="Play next"
															onclick={() => void playSongHit(song, 'next')}
														>
															<ListStart class="h-3.5 w-3.5" />
														</button>
														<button
															type="button"
															class="btn btn-ghost btn-xs btn-circle"
															aria-label={`Add ${song.title} to queue`}
															title="Add to queue"
															onclick={() => void playSongHit(song, 'queue')}
														>
															<ListPlus class="h-3.5 w-3.5" />
														</button>
													{/if}
												</div>
											{/each}
										</div>
									</div>
								{/if}

								{#if (searchTab === 'all' || searchTab === 'artists') && searchResults.artists.length > 0}
									<div>
										<h3
											class="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-base-content/60"
										>
											<Mic class="h-3.5 w-3.5" /> Artists
										</h3>
										<div class="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
											{#each searchResults.artists.slice(0, searchTab === 'all' ? 6 : 18) as artist (artist.name)}
												<div
													class="flex items-center gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.04] p-2.5 backdrop-blur-md transition-colors hover:bg-white/[0.08]"
												>
													{#if artist.cover_url}
														<img
															src={artist.cover_url}
															alt=""
															class="h-10 w-10 shrink-0 rounded-full object-cover"
															loading="lazy"
														/>
													{:else}
														<div
															class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-base-300"
														>
															<Mic class="h-4 w-4 opacity-60" />
														</div>
													{/if}
													<button
														type="button"
														class="min-w-0 flex-1 text-left cursor-pointer"
														onclick={() => openSearchArtistDetails(artist)}
													>
														<p
															class="truncate text-sm font-semibold hover:text-sky-300 transition-colors"
														>
															{artist.name}
														</p>
														<p class="text-xs text-base-content/60">
															{artist.album_count}
															{artist.album_count === 1 ? 'album' : 'albums'} · {artist.track_count} tracks
														</p>
													</button>
													<button
														type="button"
														class="btn btn-ghost btn-xs btn-circle"
														aria-label={`Play ${artist.name}`}
														onclick={() => playArtistHit(artist)}
													>
														<Play class="h-3.5 w-3.5" />
													</button>
												</div>
											{/each}
										</div>
									</div>
								{/if}

								{#if (searchTab === 'all' || searchTab === 'albums') && searchResults.albums.length > 0}
									<div>
										<h3
											class="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-base-content/60"
										>
											<Disc3 class="h-3.5 w-3.5" /> Albums
										</h3>
										<div class="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
											{#each searchResults.albums.slice(0, searchTab === 'all' ? 6 : 18) as album (album.lidarr_album_id)}
												<div
													class="flex items-center gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.04] p-2.5 backdrop-blur-md transition-colors hover:bg-white/[0.08]"
												>
													{#if album.cover_url}
														<img
															src={album.cover_url}
															alt=""
															class="h-10 w-10 shrink-0 rounded object-cover"
															loading="lazy"
														/>
													{:else}
														<div
															class="flex h-10 w-10 shrink-0 items-center justify-center rounded bg-base-300"
														>
															<Disc3 class="h-4 w-4 opacity-60" />
														</div>
													{/if}
													<button
														type="button"
														class="min-w-0 flex-1 text-left cursor-pointer"
														onclick={() => ctrl.openDetail(album)}
													>
														<p
															class="truncate text-sm font-semibold hover:text-sky-300 transition-colors"
														>
															{album.name}
														</p>
														<p class="truncate text-xs text-base-content/60">
															{album.artist_name}{album.year ? ` · ${album.year}` : ''}
														</p>
													</button>
													<button
														type="button"
														class="btn btn-ghost btn-xs btn-circle"
														aria-label={`Play ${album.name}`}
														onclick={() => adapter.launchPlayback(album, false)}
													>
														<Play class="h-3.5 w-3.5" />
													</button>
												</div>
											{/each}
										</div>
									</div>
								{/if}
							</div>
						{/if}
					{/if}
				</div>
			{/if}
		</div>

		{#if !playerOnly}
			<div class="mb-4 flex flex-wrap items-center gap-2">
				<button
					type="button"
					class="btn btn-outline btn-sm"
					disabled={refreshing}
					onclick={refreshLibrary}
				>
					<RefreshCw class="h-4 w-4 {refreshing ? 'animate-spin' : ''}" />
					{refreshing ? 'Syncing…' : 'Sync library'}
				</button>
				<button
					type="button"
					class="btn btn-ghost btn-sm"
					disabled={scanning}
					onclick={getStorageDetails}
				>
					<HardDrive class="h-4 w-4" />
					{scanning ? 'Reading storage…' : 'Storage details'}
				</button>
				{#if statsError}<span role="status" class="text-sm text-error"
						>Couldn't load storage details.</span
					>{/if}
				{#if refreshMessage}<span role="status" class="text-sm text-base-content/70"
						>{refreshMessage}</span
					>{/if}
			</div>
		{/if}
		<LocalMixes />
		{#if typedStats}
			<div class="stats stats-vertical sm:stats-horizontal shadow-sm w-full mb-6 bg-base-200">
				<div class="stat px-4 py-3">
					<div class="stat-title text-xs">Tracks</div>
					<div class="stat-value text-lg">{typedStats.total_tracks.toLocaleString()}</div>
				</div>
				<div class="stat px-4 py-3">
					<div class="stat-title text-xs">Artists</div>
					<div class="stat-value text-lg">{typedStats.total_artists}</div>
				</div>
				<div class="stat px-4 py-3">
					<div class="stat-title text-xs">Total Size</div>
					<div class="stat-value text-lg">{typedStats.total_size_human}</div>
				</div>
				<div class="stat px-4 py-3">
					<div class="stat-title text-xs">Disk Free</div>
					<div class="stat-value text-lg">{typedStats.disk_free_human}</div>
				</div>
				{#if Object.keys(typedStats.format_breakdown).length > 0}
					<div class="stat px-4 py-3">
						<div class="stat-title text-xs">Formats</div>
						<div class="flex gap-1 mt-1 flex-wrap">
							{#each Object.entries(typedStats.format_breakdown) as [fmt, info] (fmt)}
								<span class="badge badge-xs badge-ghost">{fmt}: {info.count}</span>
							{/each}
						</div>
					</div>
				{/if}
			</div>
		{/if}
	{/snippet}

	{#snippet recentCardOverlay(album)}
		{#if album.primary_format}
			<div class="absolute bottom-1 right-1">
				<span class="badge badge-xs badge-ghost">{album.primary_format}</span>
			</div>
		{/if}
	{/snippet}

	{#snippet cardTopLeftBadge(_album)}
		<div class="badge badge-sm gap-1 badge-accent">
			<Headphones class="h-3 w-3" />
		</div>
	{/snippet}

	{#snippet cardTopRightExtra(album)}
		{#if album.primary_format}
			<div class="badge badge-sm badge-ghost">{album.primary_format}</div>
		{/if}
	{/snippet}

	{#snippet cardBottomLeft(album)}
		{#if album.year}
			<div class="badge badge-sm badge-ghost">{album.year}</div>
		{/if}
	{/snippet}

	{#snippet cardBodyExtra(album)}
		<div class="flex items-center justify-between">
			<p class="text-xs opacity-70 line-clamp-1 flex-1">{album.artist_name}</p>
			{#if album.total_size_bytes > 0}
				<span class="text-xs opacity-40 shrink-0 ml-1">{formatSize(album.total_size_bytes)}</span>
			{/if}
		</div>
	{/snippet}

	{#snippet emptyIcon()}
		<Headphones class="h-12 w-12 opacity-20" />
	{/snippet}
</LibraryPage>

<LocalSongModal
	bind:open={searchSongModalOpen}
	song={searchSelectedSong}
	onclose={() => (searchSongModalOpen = false)}
/>

<LocalArtistModal
	bind:open={searchArtistModalOpen}
	artist={searchSelectedArtist}
	onclose={() => (searchArtistModalOpen = false)}
/>

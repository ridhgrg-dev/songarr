<script lang="ts">
	import { API } from '$lib/constants';
	import { api } from '$lib/api/client';
	import { onDestroy } from 'svelte';
	import { playerStore } from '$lib/stores/player.svelte';
	import LocalMixes from '$lib/components/LocalMixes.svelte';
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
		LocalPaginatedResponse,
		LocalStorageStats,
		LocalTrackInfo
	} from '$lib/types';
	import { HardDrive, Headphones, RefreshCw } from 'lucide-svelte';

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

		async fetchAlbums({ limit, offset, sortBy, sortOrder, search, signal }) {
			const url = API.local.albums(limit, offset, sortBy, search, sortOrder);
			const data: LocalPaginatedResponse = await api.get(url, { signal });
			return { items: data.items, total: data.total };
		},

		async fetchSidebarData(signal) {
			const recent = await api.get<LocalAlbumSummary[]>(API.local.recent(), { signal });
			return {
				data: {
					recentAlbums: recent.filter((album) => album.lidarr_album_id > 0),
					favoriteAlbums: [],
					genres: [],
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
		supportsGenres: false,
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

	const ctrl = createLibraryController(adapter);
	let typedStats = $state<LocalStorageStats | null>(null);
	let scanning = $state(false);
	let statsError = $state(false);
	let refreshing = $state(false);
	let refreshMessage = $state('');
	const storageRequest = new AbortController();
	onDestroy(() => storageRequest.abort());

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
				refreshMessage =
					"Couldn't sync from Lidarr. Your last loaded library is still available.";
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
	emptyTitle="No local files found"
	emptyDescription={playerOnly
		? 'Ask your server admin to check the music folder.'
		: 'Check that your music folder is mounted and set up in Settings.'}
>
	{#snippet headerIcon()}
		<Headphones class="h-8 w-8 text-accent" />
	{/snippet}

	{#snippet statsPanel()}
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

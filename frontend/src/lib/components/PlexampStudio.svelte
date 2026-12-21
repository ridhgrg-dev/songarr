<script lang="ts">
	import { onMount } from 'svelte';
	import { api } from '$lib/api/client';
	import { API } from '$lib/constants';
	import type { QueueItem } from '$lib/player/types';
	import { playerStore } from '$lib/stores/player.svelte';
	import { ratingsStore } from '$lib/stores/ratings.svelte';
	import { offlineCacheStore } from '$lib/stores/offlineCache.svelte';
	import { playbackToast } from '$lib/stores/playbackToast.svelte';
	import { openGlobalPlaylistModal } from '$lib/components/AddToPlaylistModal.svelte';
	import StarRating from '$lib/components/StarRating.svelte';
	import { getCoverUrl } from '$lib/utils/errorHandling';
	import {
		BarChart3,
		CheckCircle2,
		Clock3,
		CloudDownload,
		Compass,
		Disc3,
		Filter,
		History,
		ListPlus,
		Play,
		Plus,
		Radio,
		Route,
		Save,
		Shuffle,
		Sparkles,
		Star,
		Trash2,
		Wand2,
		X
	} from 'lucide-svelte';

	type StudioTab = 'sage' | 'stations' | 'adventure' | 'mixer' | 'smart' | 'fixations' | 'offline';

	interface Props {
		initialTab?: StudioTab;
		compact?: boolean;
	}

	let { initialTab = 'stations', compact = false }: Props = $props();
	let selectedTab = $state<StudioTab | null>(null);
	const activeTab = $derived<StudioTab>(selectedTab ?? initialTab);

	function setActiveTab(tab: StudioTab): void {
		selectedTab = tab;
	}

	// ── Plexamp Pro: Sonic Sage AI Prompt state ──
	let sagePrompt = $state('');
	let sageCount = $state(20);
	let sageBusy = $state(false);
	let sageResult = $state<{
		title: string;
		prompt: string;
		explanation: string;
		matched_vibes: string[];
		tracks: QueueItem[];
	} | null>(null);
	const SAGE_PRESETS = [
		'Late night chill electronic',
		'High energy 90s rock workout',
		'Rainy day melancholic acoustic',
		'Upbeat 2010s pop dance party',
		'Deep focus ambient & jazz',
		'Nostalgic 80s classic road trip'
	];

	// ── Offline Smart Station Download state ──
	let offlineStationId = $state('library_radio');
	let offlineTrackLimit = $state(30);

	// ── Stations state ──
	interface StationsResponse {
		core: Array<{ id: string; title: string; subtitle: string; kind: string; gradient: string }>;
		decades: Array<{ id: string; title: string; decade: number; album_count: number }>;
		genres: Array<{ id: string; title: string; genre: string; album_count: number }>;
		total_playable_albums: number;
	}
	let stations = $state<StationsResponse | null>(null);
	let loadingStations = $state(false);
	let busyStationId = $state<string | null>(null);

	// ── Library artists helper for Sonic Adventure & Mix Builder ──
	let libraryArtists = $state<string[]>([]);
	let libraryGenres = $state<string[]>([]);
	let libraryDecades = $state<number[]>([]);

	// ── Sonic Adventure state ──
	let seedInput = $state('');
	let adventureSeeds = $state<string[]>([]);
	let adventureTrackCount = $state(20);
	let adventureBusy = $state(false);
	let adventureResult = $state<{
		seeds: string[];
		waypoints: string[];
		tracks: QueueItem[];
	} | null>(null);

	// ── Mix Builder state ──
	let mixArtists = $state<string[]>([]);
	let mixArtistInput = $state('');
	let mixGenres = $state<string[]>([]);
	let mixDecades = $state<number[]>([]);
	let mixMinRating = $state(0);
	let mixUnplayedOnly = $state(false);
	let mixIncludeSimilar = $state(true);
	let mixSort = $state<
		'shuffle' | 'chronological' | 'highest_rated' | 'most_played' | 'least_played'
	>('shuffle');
	let mixLimit = $state(25);
	let mixBusy = $state(false);
	let mixTracks = $state<QueueItem[]>([]);
	let mixMatchedAlbums = $state(0);
	let smartName = $state('');
	let savingSmart = $state(false);

	// ── Smart Playlists state ──
	interface SmartPlaylist {
		id: string;
		name: string;
		rules: Record<string, unknown>;
		created_at: number;
		updated_at: number;
	}
	let smartPlaylists = $state<SmartPlaylist[]>([]);
	let busySmartId = $state<string | null>(null);

	// ── Aural Fixations & History state ──
	interface FixationTrack {
		track_key: string;
		source_type: string;
		track_source_id: string;
		track_name: string;
		artist_name: string;
		album_name: string;
		album_id: string;
		cover_url?: string | null;
		stream_url?: string | null;
		format?: string | null;
		duration_seconds?: number | null;
		play_count?: number;
		played_at?: number;
		rating?: number;
	}
	interface FixationsResponse {
		days: number | null;
		total_plays: number;
		unique_tracks: number;
		unique_artists: number;
		total_minutes: number;
		top_tracks: FixationTrack[];
		top_artists: Array<{
			artist_name: string;
			play_count: number;
			unique_tracks: number;
			cover_url?: string | null;
		}>;
		top_albums: Array<{
			album_name: string;
			artist_name: string;
			album_id: string;
			cover_url?: string | null;
			play_count: number;
		}>;
		rediscover: FixationTrack[];
	}
	let fixationDays = $state<number>(30);
	let fixations = $state<FixationsResponse | null>(null);
	let playHistory = $state<FixationTrack[]>([]);
	let loadingFixations = $state(false);

	function formatBytes(bytes: number): string {
		if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
		if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
		return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
	}

	function fixationToQueueItem(row: FixationTrack): QueueItem {
		return {
			trackSourceId: row.track_source_id,
			trackName: row.track_name,
			artistName: row.artist_name,
			trackNumber: 1,
			albumId: row.album_id || row.track_source_id,
			albumName: row.album_name,
			coverUrl: row.cover_url ?? null,
			sourceType: (row.source_type || 'local') as QueueItem['sourceType'],
			streamUrl: row.stream_url ?? undefined,
			format: row.format ?? undefined,
			duration: row.duration_seconds ?? undefined
		};
	}

	async function loadStationsAndCatalog() {
		loadingStations = true;
		try {
			const [st, artistsRes] = await Promise.all([
				api.get<StationsResponse>('/api/v1/plexamp/stations'),
				api
					.get<{ items: Array<{ name: string }> }>(API.local.artists(100, 0, 'track_count', 'desc'))
					.catch(() => ({ items: [] }))
			]);
			stations = st;
			libraryGenres = st.genres.map((g) => g.genre);
			libraryDecades = st.decades.map((d) => d.decade);
			libraryArtists = artistsRes.items.map((a) => a.name).filter(Boolean);
		} catch {
			// leave graceful empty state
		} finally {
			loadingStations = false;
		}
	}

	async function loadSmartPlaylists() {
		try {
			smartPlaylists = await api.get<SmartPlaylist[]>('/api/v1/plexamp/smart-playlists');
		} catch {
			// ignore
		}
	}

	async function loadFixations(days: number) {
		fixationDays = days;
		loadingFixations = true;
		try {
			const [fx, hist] = await Promise.all([
				api.get<FixationsResponse>(`/api/v1/plexamp/fixations?days=${days}&limit=12`),
				api.get<FixationTrack[]>('/api/v1/plexamp/history?limit=40')
			]);
			fixations = fx;
			playHistory = hist;
		} catch {
			// ignore
		} finally {
			loadingFixations = false;
		}
	}

	onMount(() => {
		void ratingsStore.syncFromServer();
		void loadStationsAndCatalog();
		void loadSmartPlaylists();
		void loadFixations(30);
	});

	async function runSonicSage(customPrompt?: string, autoPlay = false) {
		const prompt = (customPrompt ?? sagePrompt).trim();
		if (prompt.length < 2) {
			playbackToast.show('Describe a mood, genre, or era for Sonic Sage', 'warning');
			return;
		}
		if (customPrompt) sagePrompt = customPrompt;
		sageBusy = true;
		try {
			const res = await api.post<{
				title: string;
				prompt: string;
				explanation: string;
				matched_vibes: string[];
				tracks: QueueItem[];
			}>('/api/v1/plexamp/sonic-sage', { prompt, track_count: sageCount });
			sageResult = res;
			if (!res.tracks?.length) {
				playbackToast.show('No matching library tracks found for that prompt', 'warning');
				return;
			}
			if (autoPlay) {
				playerStore.playQueue(res.tracks, 0, false);
				playbackToast.show(`Sonic Sage: ${res.title} (${res.tracks.length} tracks)`, 'info');
			}
		} catch {
			playbackToast.show('Sonic Sage could not generate playlist', 'error');
		} finally {
			sageBusy = false;
		}
	}

	async function handlePlayStation(stationId: string) {
		busyStationId = stationId;
		try {
			await playerStore.playPlexampStation(stationId);
		} finally {
			if (busyStationId === stationId) busyStationId = null;
		}
	}

	function addAdventureSeed(name: string) {
		const clean = name.trim();
		if (!clean || adventureSeeds.length >= 5) return;
		if (adventureSeeds.some((s) => s.toLowerCase() === clean.toLowerCase())) return;
		adventureSeeds = [...adventureSeeds, clean];
		seedInput = '';
	}

	function removeAdventureSeed(name: string) {
		adventureSeeds = adventureSeeds.filter((s) => s !== name);
	}

	async function runSonicAdventure(autoPlay = false) {
		if (adventureSeeds.length < 2) {
			playbackToast.show('Pick at least 2 seed artists to map a Sonic Adventure', 'warning');
			return;
		}
		adventureBusy = true;
		try {
			const res = await api.post<{ seeds: string[]; waypoints: string[]; tracks: QueueItem[] }>(
				'/api/v1/plexamp/sonic-adventure',
				{ seeds: adventureSeeds, track_count: adventureTrackCount }
			);
			adventureResult = res;
			if (!res.tracks.length) {
				playbackToast.show(
					'Could not find playable library tracks matching those seed artists',
					'warning'
				);
				return;
			}
			if (autoPlay) {
				playerStore.playQueue(res.tracks, 0, false);
				playbackToast.show(`Sonic Adventure: ${res.waypoints.join(' → ')}`, 'info');
			}
		} catch {
			playbackToast.show('Failed to build Sonic Adventure', 'error');
		} finally {
			adventureBusy = false;
		}
	}

	function toggleMixGenre(g: string) {
		mixGenres = mixGenres.includes(g) ? mixGenres.filter((x) => x !== g) : [...mixGenres, g];
	}

	function toggleMixDecade(d: number) {
		mixDecades = mixDecades.includes(d) ? mixDecades.filter((x) => x !== d) : [...mixDecades, d];
	}

	function addMixArtist(name: string) {
		const clean = name.trim();
		if (!clean) return;
		if (!mixArtists.some((a) => a.toLowerCase() === clean.toLowerCase())) {
			mixArtists = [...mixArtists, clean];
		}
		mixArtistInput = '';
	}

	function currentMixRules() {
		return {
			artists: mixArtists,
			genres: mixGenres,
			decades: mixDecades,
			min_rating: mixMinRating,
			unplayed_only: mixUnplayedOnly,
			include_similar: mixIncludeSimilar,
			sort: mixSort,
			limit: mixLimit
		};
	}

	async function runMixBuilder(autoPlay = false) {
		mixBusy = true;
		try {
			const res = await api.post<{ tracks: QueueItem[]; matched_albums: number }>(
				'/api/v1/plexamp/mix-builder',
				currentMixRules()
			);
			mixTracks = res.tracks ?? [];
			mixMatchedAlbums = res.matched_albums ?? 0;
			if (!mixTracks.length) {
				playbackToast.show('No library tracks matched those filters', 'warning');
				return;
			}
			if (autoPlay) {
				playerStore.playQueue(mixTracks, 0, false);
				playbackToast.show(`Playing custom mix (${mixTracks.length} tracks)`, 'info');
			}
		} catch {
			playbackToast.show('Could not build custom mix', 'error');
		} finally {
			mixBusy = false;
		}
	}

	async function saveCurrentAsSmartPlaylist() {
		const name = smartName.trim();
		if (!name) {
			playbackToast.show('Give your Smart Playlist a name first', 'warning');
			return;
		}
		savingSmart = true;
		try {
			await api.post('/api/v1/plexamp/smart-playlists', { name, rules: currentMixRules() });
			smartName = '';
			await loadSmartPlaylists();
			playbackToast.show(`Saved Smart Playlist "${name}"`, 'info');
		} catch {
			playbackToast.show('Could not save Smart Playlist', 'error');
		} finally {
			savingSmart = false;
		}
	}

	async function playSmartPlaylist(id: string) {
		busySmartId = id;
		try {
			const res = await api.post<{ playlist: SmartPlaylist; tracks: QueueItem[] }>(
				`/api/v1/plexamp/smart-playlists/${encodeURIComponent(id)}/play`,
				{}
			);
			if (!res.tracks?.length) {
				playbackToast.show('No matching tracks in library right now', 'warning');
				return;
			}
			playerStore.playQueue(res.tracks, 0, false);
			playbackToast.show(`Playing "${res.playlist.name}" (${res.tracks.length} tracks)`, 'info');
		} catch {
			playbackToast.show('Could not play Smart Playlist', 'error');
		} finally {
			if (busySmartId === id) busySmartId = null;
		}
	}

	async function deleteSmartPlaylist(id: string) {
		try {
			await api.delete(`/api/v1/plexamp/smart-playlists/${encodeURIComponent(id)}`);
			smartPlaylists = smartPlaylists.filter((p) => p.id !== id);
			playbackToast.show('Deleted Smart Playlist', 'info');
		} catch {
			playbackToast.show('Could not delete Smart Playlist', 'error');
		}
	}

	const filteredArtistSuggestions = $derived(
		seedInput.trim()
			? libraryArtists
					.filter(
						(a) =>
							a.toLowerCase().includes(seedInput.trim().toLowerCase()) &&
							!adventureSeeds.some((s) => s.toLowerCase() === a.toLowerCase())
					)
					.slice(0, 8)
			: libraryArtists
					.filter((a) => !adventureSeeds.some((s) => s.toLowerCase() === a.toLowerCase()))
					.slice(0, 12)
	);
</script>

<section class="liquid-glass rounded-3xl p-4 sm:p-5 space-y-5">
	<!-- Header + Liquid Glass Feature Tabs -->
	<div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
		<div>
			<div class="flex items-center gap-2">
				<Sparkles class="h-4 w-4 text-primary" />
				<h2 class="font-display text-lg sm:text-xl font-bold tracking-tight">Sonic Studio</h2>
			</div>
			{#if !compact}
				<p class="text-xs text-base-content/60 mt-0.5">
					Stations · Sonic Adventure · Mix Builder · Smart Playlists · Aural Fixations · Offline
					Cache
				</p>
			{/if}
		</div>

		<div
			class="flex flex-wrap gap-1.5 rounded-2xl border border-white/10 bg-black/25 p-1"
			role="tablist"
			aria-label="Sonic Studio features"
		>
			<button
				type="button"
				role="tab"
				aria-selected={activeTab === 'stations'}
				class="btn btn-xs rounded-xl gap-1.5 {activeTab === 'stations'
					? 'btn-primary'
					: 'btn-ghost text-base-content/75'}"
				onclick={() => setActiveTab('stations')}
			>
				<Radio class="h-3.5 w-3.5" />
				Stations
			</button>
			<button
				type="button"
				role="tab"
				aria-selected={activeTab === 'sage'}
				class="btn btn-xs rounded-xl gap-1.5 {activeTab === 'sage'
					? 'btn-primary'
					: 'btn-ghost text-base-content/75'}"
				onclick={() => setActiveTab('sage')}
			>
				<Wand2 class="h-3.5 w-3.5" />
				Sonic Sage
			</button>
			<button
				type="button"
				role="tab"
				aria-selected={activeTab === 'adventure'}
				class="btn btn-xs rounded-xl gap-1.5 {activeTab === 'adventure'
					? 'btn-primary'
					: 'btn-ghost text-base-content/75'}"
				onclick={() => setActiveTab('adventure')}
			>
				<Route class="h-3.5 w-3.5" />
				Sonic Adventure
			</button>
			<button
				type="button"
				role="tab"
				aria-selected={activeTab === 'mixer'}
				class="btn btn-xs rounded-xl gap-1.5 {activeTab === 'mixer'
					? 'btn-primary'
					: 'btn-ghost text-base-content/75'}"
				onclick={() => setActiveTab('mixer')}
			>
				<Filter class="h-3.5 w-3.5" />
				Mix Builder
			</button>
			<button
				type="button"
				role="tab"
				aria-selected={activeTab === 'smart'}
				class="btn btn-xs rounded-xl gap-1.5 {activeTab === 'smart'
					? 'btn-primary'
					: 'btn-ghost text-base-content/75'}"
				onclick={() => setActiveTab('smart')}
			>
				<Sparkles class="h-3.5 w-3.5" />
				Smart ({smartPlaylists.length})
			</button>
			<button
				type="button"
				role="tab"
				aria-selected={activeTab === 'fixations'}
				class="btn btn-xs rounded-xl gap-1.5 {activeTab === 'fixations'
					? 'btn-primary'
					: 'btn-ghost text-base-content/75'}"
				onclick={() => setActiveTab('fixations')}
			>
				<BarChart3 class="h-3.5 w-3.5" />
				Fixations
			</button>
			<button
				type="button"
				role="tab"
				aria-selected={activeTab === 'offline'}
				class="btn btn-xs rounded-xl gap-1.5 {activeTab === 'offline'
					? 'btn-primary'
					: 'btn-ghost text-base-content/75'}"
				onclick={() => setActiveTab('offline')}
			>
				<CloudDownload class="h-3.5 w-3.5" />
				Offline ({offlineCacheStore.count})
			</button>
		</div>
	</div>

	<!-- TAB 0: PLEXAMP PRO SONIC SAGE (Natural-Language Playlist Generator) -->
	{#if activeTab === 'sage'}
		<div class="space-y-4">
			<p class="text-xs text-base-content/70">
				Describe any mood, activity, genre, artist, or era — Sonic Sage instantly crafts a curated
				playlist from your library (no paid API key required).
			</p>
			<form
				class="flex flex-wrap gap-2"
				onsubmit={(e) => {
					e.preventDefault();
					void runSonicSage(undefined, true);
				}}
			>
				<input
					type="text"
					bind:value={sagePrompt}
					placeholder="e.g. Late night chill electronic 2010s..."
					class="input input-sm flex-1 min-w-56 rounded-full"
				/>
				<select
					class="select select-sm rounded-full"
					bind:value={sageCount}
					aria-label="Playlist length"
				>
					<option value={12}>12 tracks</option>
					<option value={20}>20 tracks</option>
					<option value={35}>35 tracks</option>
				</select>
				<button
					type="submit"
					class="btn btn-sm btn-primary rounded-full gap-1.5"
					disabled={sageBusy || sagePrompt.trim().length < 2}
				>
					{#if sageBusy}
						<span class="loading loading-spinner loading-xs"></span>
					{:else}
						<Wand2 class="h-3.5 w-3.5" />
					{/if}
					Generate &amp; Play
				</button>
			</form>

			<div class="flex flex-wrap gap-1.5">
				{#each SAGE_PRESETS as preset (preset)}
					<button
						type="button"
						disabled={sageBusy}
						class="btn btn-xs rounded-full btn-ghost border border-white/10 bg-white/[0.04] hover:border-primary/40"
						onclick={() => void runSonicSage(preset, true)}
					>
						<Sparkles class="h-3 w-3 text-primary" />
						{preset}
					</button>
				{/each}
			</div>

			{#if sageResult && sageResult.tracks.length > 0}
				<div class="rounded-2xl border border-white/10 bg-black/25 p-3.5 space-y-3">
					<div class="flex flex-wrap items-center justify-between gap-2">
						<div>
							<p class="text-sm font-bold text-white">{sageResult.title}</p>
							<p class="text-xs opacity-65">{sageResult.explanation}</p>
						</div>
						<div class="flex gap-1.5">
							<button
								type="button"
								class="btn btn-xs btn-ghost rounded-full border border-white/15 gap-1"
								onclick={() => openGlobalPlaylistModal(sageResult?.tracks ?? [])}
							>
								<ListPlus class="h-3.5 w-3.5" />
								Save Playlist
							</button>
							<button
								type="button"
								class="btn btn-xs btn-ghost rounded-full border border-white/15 gap-1"
								onclick={() =>
									void offlineCacheStore.downloadTracks(
										sageResult?.tracks ?? [],
										sageResult?.title || 'Sonic Sage'
									)}
							>
								<CloudDownload class="h-3.5 w-3.5" />
								Offline
							</button>
							<button
								type="button"
								class="btn btn-xs btn-primary rounded-full gap-1"
								onclick={() => playerStore.playQueue(sageResult?.tracks ?? [], 0, false)}
							>
								<Play class="h-3 w-3 fill-current" />
								Play
							</button>
						</div>
					</div>
					<div class="max-h-56 overflow-y-auto divide-y divide-white/[0.05]">
						{#each sageResult.tracks as t, idx (t.trackSourceId)}
							<button
								type="button"
								class="flex w-full items-center gap-2.5 py-1.5 px-2 text-left rounded-lg hover:bg-white/[0.06]"
								onclick={() => playerStore.playQueue(sageResult?.tracks ?? [], idx, false)}
							>
								<span class="w-5 text-[11px] opacity-45 tabular-nums">{idx + 1}</span>
								<div class="min-w-0 flex-1">
									<p class="truncate text-xs font-semibold text-white">{t.trackName}</p>
									<p class="truncate text-[11px] opacity-60">{t.artistName} · {t.albumName}</p>
								</div>
							</button>
						{/each}
					</div>
				</div>
			{/if}
		</div>

		<!-- TAB 1: STATIONS (Library, Time Travel, Deep Cuts, Random Album, Top Rated, Decades, Genres) -->
	{:else if activeTab === 'stations'}
		{#if loadingStations && !stations}
			<div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
				{#each Array(6) as _, i (i)}
					<div class="h-24 rounded-2xl bg-white/[0.05] animate-pulse"></div>
				{/each}
			</div>
		{:else if stations}
			<div class="space-y-4">
				<div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
					{#each stations.core as st (st.id)}
						<button
							type="button"
							disabled={busyStationId !== null}
							onclick={() => void handlePlayStation(st.id)}
							class="group relative flex items-center justify-between gap-3 rounded-2xl border border-white/12 bg-gradient-to-br {st.gradient} p-4 text-left transition-all hover:border-primary/40 hover:-translate-y-0.5 active:scale-[0.98]"
						>
							<div class="min-w-0">
								<p class="font-display text-sm font-bold text-white">{st.title}</p>
								<p class="mt-0.5 text-xs text-white/65 line-clamp-2">{st.subtitle}</p>
							</div>
							<span
								class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/15 text-white transition-transform group-hover:scale-105 group-hover:bg-primary group-hover:text-primary-content"
							>
								{#if busyStationId === st.id}
									<span class="loading loading-spinner loading-xs"></span>
								{:else}
									<Play class="h-4 w-4 fill-current ml-0.5" />
								{/if}
							</span>
						</button>
					{/each}
				</div>

				{#if stations.decades.length > 0}
					<div>
						<h3 class="mb-2 text-[11px] font-bold uppercase tracking-[0.14em] text-base-content/55">
							Decade Stations
						</h3>
						<div class="flex flex-wrap gap-2">
							{#each stations.decades as dec (dec.id)}
								<button
									type="button"
									disabled={busyStationId !== null}
									onclick={() => void handlePlayStation(dec.id)}
									class="btn btn-sm rounded-full btn-ghost border border-white/12 bg-white/[0.04] hover:border-primary/40 hover:bg-primary/15 gap-1.5"
								>
									{#if busyStationId === dec.id}
										<span class="loading loading-spinner loading-xs"></span>
									{:else}
										<Clock3 class="h-3.5 w-3.5 text-primary" />
									{/if}
									<span>{dec.title}</span>
									<span class="text-[10px] opacity-55">{dec.album_count}</span>
								</button>
							{/each}
						</div>
					</div>
				{/if}

				{#if stations.genres.length > 0}
					<div>
						<h3 class="mb-2 text-[11px] font-bold uppercase tracking-[0.14em] text-base-content/55">
							Style &amp; Genre Radio
						</h3>
						<div class="flex flex-wrap gap-1.5">
							{#each stations.genres as g (g.id)}
								<button
									type="button"
									disabled={busyStationId !== null}
									onclick={() => void handlePlayStation(g.id)}
									class="btn btn-xs rounded-full btn-ghost border border-white/10 bg-white/[0.04] hover:border-primary/40 hover:bg-primary/15 gap-1"
								>
									<span>{g.genre}</span>
									<span class="text-[10px] opacity-55">{g.album_count}</span>
								</button>
							{/each}
						</div>
					</div>
				{/if}
			</div>
		{/if}

		<!-- TAB 2: SONIC ADVENTURE (Aural Journey connecting 2-5 artists) -->
	{:else if activeTab === 'adventure'}
		<div class="space-y-4">
			<p class="text-xs text-base-content/70">
				Pick 2 to 5 artists from your library. SongArr maps stepping-stone genres and eras to craft
				a seamless sonic journey from start to destination.
			</p>

			<div class="flex flex-wrap items-center gap-2">
				{#each adventureSeeds as seed, idx (seed)}
					<div
						class="inline-flex items-center gap-1.5 rounded-full border border-primary/35 bg-primary/15 px-3 py-1 text-xs font-semibold text-white"
					>
						<span class="opacity-60">{idx + 1}.</span>
						<span>{seed}</span>
						<button
							type="button"
							class="opacity-65 hover:opacity-100"
							onclick={() => removeAdventureSeed(seed)}
							aria-label="Remove {seed}"
						>
							<X class="h-3 w-3" />
						</button>
					</div>
					{#if idx < adventureSeeds.length - 1}
						<span class="text-xs opacity-40">→</span>
					{/if}
				{/each}
			</div>

			<div class="flex flex-wrap gap-2">
				<input
					type="text"
					bind:value={seedInput}
					placeholder="Type an artist in your library..."
					class="input input-sm flex-1 min-w-52 rounded-full"
					onkeydown={(e) => {
						if (e.key === 'Enter' && seedInput.trim()) {
							e.preventDefault();
							addAdventureSeed(seedInput);
						}
					}}
				/>
				<button
					type="button"
					class="btn btn-sm btn-ghost rounded-full border border-white/15"
					disabled={!seedInput.trim() || adventureSeeds.length >= 5}
					onclick={() => addAdventureSeed(seedInput)}
				>
					<Plus class="h-4 w-4" />
					Add Stop
				</button>
				<select
					class="select select-sm rounded-full"
					bind:value={adventureTrackCount}
					aria-label="Adventure length"
				>
					<option value={12}>12 tracks</option>
					<option value={20}>20 tracks</option>
					<option value={30}>30 tracks</option>
				</select>
				<button
					type="button"
					class="btn btn-sm btn-primary rounded-full gap-1.5"
					disabled={adventureSeeds.length < 2 || adventureBusy}
					onclick={() => void runSonicAdventure(true)}
				>
					{#if adventureBusy}
						<span class="loading loading-spinner loading-xs"></span>
					{:else}
						<Compass class="h-4 w-4" />
					{/if}
					Launch Adventure
				</button>
			</div>

			{#if filteredArtistSuggestions.length > 0 && adventureSeeds.length < 5}
				<div class="space-y-1.5">
					<p class="text-[11px] font-semibold uppercase tracking-wider text-base-content/50">
						Quick-pick Library Artists
					</p>
					<div class="flex flex-wrap gap-1.5">
						{#each filteredArtistSuggestions as artist (artist)}
							<button
								type="button"
								class="btn btn-xs rounded-full btn-ghost border border-white/10 bg-white/[0.04] hover:border-primary/40"
								onclick={() => addAdventureSeed(artist)}
							>
								<Plus class="h-3 w-3 opacity-60" />
								{artist}
							</button>
						{/each}
					</div>
				</div>
			{/if}

			{#if adventureResult && adventureResult.tracks.length > 0}
				<div class="rounded-2xl border border-white/10 bg-black/25 p-3.5 space-y-3">
					<div class="flex flex-wrap items-center justify-between gap-2">
						<div class="text-xs">
							<span class="font-bold text-primary">Path: </span>
							<span class="text-white/85">{adventureResult.waypoints.join(' → ')}</span>
						</div>
						<div class="flex gap-1.5">
							<button
								type="button"
								class="btn btn-xs btn-ghost rounded-full border border-white/15 gap-1"
								onclick={() => openGlobalPlaylistModal(adventureResult?.tracks ?? [])}
							>
								<ListPlus class="h-3.5 w-3.5" />
								Save Playlist
							</button>
							<button
								type="button"
								class="btn btn-xs btn-primary rounded-full gap-1"
								onclick={() => playerStore.playQueue(adventureResult?.tracks ?? [], 0, false)}
							>
								<Play class="h-3 w-3 fill-current" />
								Play ({adventureResult.tracks.length})
							</button>
						</div>
					</div>
					<div class="max-h-56 overflow-y-auto divide-y divide-white/[0.05]">
						{#each adventureResult.tracks as t, idx (t.trackSourceId)}
							<button
								type="button"
								class="flex w-full items-center gap-3 py-1.5 px-2 text-left rounded-lg hover:bg-white/[0.06]"
								onclick={() => playerStore.playQueue(adventureResult?.tracks ?? [], idx, false)}
							>
								<span class="w-5 text-[11px] opacity-45 tabular-nums">{idx + 1}</span>
								<div class="min-w-0 flex-1">
									<p class="truncate text-xs font-semibold text-white">{t.trackName}</p>
									<p class="truncate text-[11px] opacity-60">{t.artistName} · {t.albumName}</p>
								</div>
							</button>
						{/each}
					</div>
				</div>
			{/if}
		</div>

		<!-- TAB 3: MIX BUILDER (Multi-Artist + Genre + Decade + Rating + Unplayed + Save Smart Playlist) -->
	{:else if activeTab === 'mixer'}
		<div class="space-y-4">
			<div class="grid gap-4 lg:grid-cols-2">
				<!-- Artists & Options -->
				<div class="space-y-3">
					<div class="flex gap-2">
						<input
							type="text"
							bind:value={mixArtistInput}
							placeholder="Filter by artist (optional)..."
							class="input input-sm flex-1 rounded-full"
							onkeydown={(e) => {
								if (e.key === 'Enter' && mixArtistInput.trim()) {
									e.preventDefault();
									addMixArtist(mixArtistInput);
								}
							}}
						/>
						<button
							type="button"
							class="btn btn-sm btn-ghost rounded-full border border-white/15"
							disabled={!mixArtistInput.trim()}
							onclick={() => addMixArtist(mixArtistInput)}
						>
							<Plus class="h-4 w-4" />
							Add
						</button>
					</div>
					{#if mixArtists.length > 0}
						<div class="flex flex-wrap gap-1.5">
							{#each mixArtists as a (a)}
								<span
									class="inline-flex items-center gap-1 rounded-full bg-primary/20 border border-primary/35 px-2.5 py-0.5 text-xs"
								>
									{a}
									<button
										type="button"
										onclick={() => (mixArtists = mixArtists.filter((x) => x !== a))}
										aria-label="Remove {a}"
									>
										<X class="h-3 w-3" />
									</button>
								</span>
							{/each}
						</div>
					{/if}

					<div class="grid grid-cols-2 gap-2">
						<label class="text-xs space-y-1">
							<span class="opacity-65 font-semibold">Min Star Rating</span>
							<select class="select select-sm w-full rounded-xl" bind:value={mixMinRating}>
								<option value={0}>Any rating</option>
								<option value={3}>3★ and up</option>
								<option value={4}>4★ and up</option>
								<option value={4.5}>4.5★ and up</option>
								<option value={5}>5★ only</option>
							</select>
						</label>
						<label class="text-xs space-y-1">
							<span class="opacity-65 font-semibold">Sort Order</span>
							<select class="select select-sm w-full rounded-xl" bind:value={mixSort}>
								<option value="shuffle">Shuffle</option>
								<option value="chronological">Chronological</option>
								<option value="highest_rated">Highest Rated</option>
								<option value="most_played">Most Played</option>
								<option value="least_played">Least Played</option>
							</select>
						</label>
					</div>

					<div class="flex flex-wrap gap-4 pt-1">
						<label class="flex items-center gap-2 text-xs cursor-pointer">
							<input
								type="checkbox"
								class="toggle toggle-accent toggle-xs"
								bind:checked={mixIncludeSimilar}
							/>
							<span>Include similar artists</span>
						</label>
						<label class="flex items-center gap-2 text-xs cursor-pointer">
							<input
								type="checkbox"
								class="toggle toggle-accent toggle-xs"
								bind:checked={mixUnplayedOnly}
							/>
							<span>Unplayed gems only</span>
						</label>
					</div>
				</div>

				<!-- Decades & Genres Pills -->
				<div class="space-y-3">
					{#if libraryDecades.length > 0}
						<div>
							<p class="mb-1.5 text-[11px] font-semibold uppercase tracking-wider opacity-60">
								Decades
							</p>
							<div class="flex flex-wrap gap-1.5">
								{#each libraryDecades as dec (dec)}
									<button
										type="button"
										class="btn btn-xs rounded-full {mixDecades.includes(dec)
											? 'btn-primary'
											: 'btn-ghost border border-white/10 bg-white/[0.04]'}"
										onclick={() => toggleMixDecade(dec)}
									>
										{dec}s
									</button>
								{/each}
							</div>
						</div>
					{/if}
					{#if libraryGenres.length > 0}
						<div>
							<p class="mb-1.5 text-[11px] font-semibold uppercase tracking-wider opacity-60">
								Genres
							</p>
							<div class="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
								{#each libraryGenres as g (g)}
									<button
										type="button"
										class="btn btn-xs rounded-full {mixGenres.includes(g)
											? 'btn-primary'
											: 'btn-ghost border border-white/10 bg-white/[0.04]'}"
										onclick={() => toggleMixGenre(g)}
									>
										{g}
									</button>
								{/each}
							</div>
						</div>
					{/if}
				</div>
			</div>

			<div class="flex flex-wrap items-center gap-2 border-t border-white/10 pt-3">
				<button
					type="button"
					class="btn btn-sm btn-primary rounded-full gap-1.5"
					disabled={mixBusy}
					onclick={() => void runMixBuilder(true)}
				>
					{#if mixBusy}
						<span class="loading loading-spinner loading-xs"></span>
					{:else}
						<Play class="h-3.5 w-3.5 fill-current" />
					{/if}
					Build &amp; Play Mix
				</button>
				<button
					type="button"
					class="btn btn-sm btn-ghost rounded-full border border-white/15 gap-1.5"
					disabled={mixBusy}
					onclick={() => void runMixBuilder(false)}
				>
					<Shuffle class="h-3.5 w-3.5" />
					Preview
				</button>

				<div class="ml-auto flex items-center gap-1.5">
					<input
						type="text"
						bind:value={smartName}
						placeholder="Save as Smart Playlist..."
						class="input input-xs w-44 rounded-full"
					/>
					<button
						type="button"
						class="btn btn-xs btn-accent rounded-full gap-1"
						disabled={savingSmart || !smartName.trim()}
						onclick={() => void saveCurrentAsSmartPlaylist()}
					>
						<Save class="h-3 w-3" />
						Save
					</button>
				</div>
			</div>

			{#if mixTracks.length > 0}
				<div class="rounded-2xl border border-white/10 bg-black/25 p-3 space-y-2">
					<div class="flex items-center justify-between text-xs">
						<span class="opacity-70">{mixTracks.length} tracks from {mixMatchedAlbums} albums</span>
						<button
							type="button"
							class="btn btn-xs btn-ghost rounded-full gap-1"
							onclick={() => void offlineCacheStore.downloadTracks(mixTracks, 'Custom Mix')}
						>
							<CloudDownload class="h-3.5 w-3.5" />
							Download Offline
						</button>
					</div>
					<div class="max-h-52 overflow-y-auto divide-y divide-white/[0.05]">
						{#each mixTracks as t, idx (t.trackSourceId)}
							<button
								type="button"
								class="flex w-full items-center gap-2.5 py-1.5 px-2 text-left rounded-lg hover:bg-white/[0.06]"
								onclick={() => playerStore.playQueue(mixTracks, idx, false)}
							>
								<span class="w-5 text-[11px] opacity-45 tabular-nums">{idx + 1}</span>
								<div class="min-w-0 flex-1">
									<p class="truncate text-xs font-semibold text-white">{t.trackName}</p>
									<p class="truncate text-[11px] opacity-60">{t.artistName} · {t.albumName}</p>
								</div>
							</button>
						{/each}
					</div>
				</div>
			{/if}
		</div>

		<!-- TAB 4: SMART PLAYLISTS -->
	{:else if activeTab === 'smart'}
		<div class="space-y-3">
			{#if smartPlaylists.length === 0}
				<div class="rounded-2xl border border-dashed border-white/15 py-10 text-center space-y-2">
					<Sparkles class="mx-auto h-8 w-8 opacity-35" />
					<p class="text-sm font-semibold">No Smart Playlists yet</p>
					<p class="text-xs opacity-60">
						Use Mix Builder to combine genres, decades, star ratings, and unplayed filters, then
						save as a dynamic Smart Playlist.
					</p>
					<button
						type="button"
						class="btn btn-xs btn-primary rounded-full mt-2"
						onclick={() => setActiveTab('mixer')}
					>
						Open Mix Builder
					</button>
				</div>
			{:else}
				<div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
					{#each smartPlaylists as sp (sp.id)}
						<div
							class="flex items-center justify-between gap-3 rounded-2xl border border-white/12 bg-white/[0.04] p-3.5"
						>
							<div class="min-w-0">
								<p class="truncate text-sm font-bold text-white">{sp.name}</p>
								<p class="truncate text-[11px] opacity-60 mt-0.5">Dynamic smart filter</p>
							</div>
							<div class="flex items-center gap-1 shrink-0">
								<button
									type="button"
									class="btn btn-xs btn-primary btn-circle"
									disabled={busySmartId === sp.id}
									onclick={() => void playSmartPlaylist(sp.id)}
									aria-label="Play {sp.name}"
								>
									{#if busySmartId === sp.id}
										<span class="loading loading-spinner loading-xs"></span>
									{:else}
										<Play class="h-3 w-3 fill-current ml-0.5" />
									{/if}
								</button>
								<button
									type="button"
									class="btn btn-xs btn-ghost btn-circle text-error/75 hover:text-error"
									onclick={() => void deleteSmartPlaylist(sp.id)}
									aria-label="Delete {sp.name}"
								>
									<Trash2 class="h-3.5 w-3.5" />
								</button>
							</div>
						</div>
					{/each}
				</div>
			{/if}
		</div>

		<!-- TAB 5: AURAL FIXATIONS & LISTENING HISTORY -->
	{:else if activeTab === 'fixations'}
		<div class="space-y-4">
			<div class="flex flex-wrap items-center justify-between gap-2">
				<div class="flex gap-1.5">
					{#each [{ label: '7 Days', days: 7 }, { label: '30 Days', days: 30 }, { label: 'All Time', days: 0 }] as tf (tf.days)}
						<button
							type="button"
							class="btn btn-xs rounded-full {fixationDays === tf.days
								? 'btn-primary'
								: 'btn-ghost border border-white/10'}"
							onclick={() => void loadFixations(tf.days)}
						>
							{tf.label}
						</button>
					{/each}
				</div>
				{#if ratingsStore.count > 0}
					<button
						type="button"
						class="btn btn-xs btn-ghost rounded-full border border-white/15 gap-1"
						onclick={() => {
							const top = ratingsStore.toQueueItems(4);
							if (top.length) playerStore.playQueue(top, 0, true);
							else playbackToast.show('Rate tracks 4★+ to build Top Rated queue', 'info');
						}}
					>
						<Star class="h-3 w-3 fill-current text-primary" />
						Play 4★+ ({ratingsStore.count} rated)
					</button>
				{/if}
			</div>

			{#if loadingFixations && !fixations}
				<div class="h-40 rounded-2xl bg-white/[0.04] animate-pulse"></div>
			{:else if fixations}
				<div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
					<div class="rounded-2xl border border-white/10 bg-white/[0.04] p-3">
						<p class="text-[10px] uppercase tracking-wider opacity-55">Total Plays</p>
						<p class="font-display text-xl font-bold mt-0.5 tabular-nums">
							{fixations.total_plays}
						</p>
					</div>
					<div class="rounded-2xl border border-white/10 bg-white/[0.04] p-3">
						<p class="text-[10px] uppercase tracking-wider opacity-55">Listening Time</p>
						<p class="font-display text-xl font-bold mt-0.5 tabular-nums">
							{fixations.total_minutes}m
						</p>
					</div>
					<div class="rounded-2xl border border-white/10 bg-white/[0.04] p-3">
						<p class="text-[10px] uppercase tracking-wider opacity-55">Unique Tracks</p>
						<p class="font-display text-xl font-bold mt-0.5 tabular-nums">
							{fixations.unique_tracks}
						</p>
					</div>
					<div class="rounded-2xl border border-white/10 bg-white/[0.04] p-3">
						<p class="text-[10px] uppercase tracking-wider opacity-55">Artists Explored</p>
						<p class="font-display text-xl font-bold mt-0.5 tabular-nums">
							{fixations.unique_artists}
						</p>
					</div>
				</div>

				<div class="grid gap-4 lg:grid-cols-2">
					<!-- Most Played Tracks -->
					<div class="rounded-2xl border border-white/10 bg-black/20 p-3.5 space-y-2">
						<h3 class="text-xs font-bold uppercase tracking-wider opacity-65">
							Most Played Tracks
						</h3>
						{#if fixations.top_tracks.length === 0}
							<p class="text-xs opacity-55 py-6 text-center">
								Play tracks in SongArr to build your Aural Fixations.
							</p>
						{:else}
							<div class="divide-y divide-white/[0.05] max-h-60 overflow-y-auto">
								{#each fixations.top_tracks as row (row.track_key)}
									{@const thumb = getCoverUrl(row.cover_url ?? null, row.album_id)}
									<div class="flex items-center gap-2.5 py-2">
										<button
											type="button"
											class="flex min-w-0 flex-1 items-center gap-2.5 text-left hover:text-primary transition-colors"
											onclick={() => playerStore.playQueue([fixationToQueueItem(row)], 0, false)}
										>
											<div class="h-9 w-9 shrink-0 rounded-lg overflow-hidden bg-base-300">
												{#if thumb}
													<img
														src={thumb}
														alt=""
														class="h-full w-full object-cover"
														loading="lazy"
													/>
												{:else}
													<div class="flex h-full w-full items-center justify-center">
														<Disc3 class="h-4 w-4 opacity-30" />
													</div>
												{/if}
											</div>
											<div class="min-w-0 flex-1">
												<p class="truncate text-xs font-semibold">{row.track_name}</p>
												<p class="truncate text-[11px] opacity-60">{row.artist_name}</p>
											</div>
										</button>
										<StarRating
											size="xs"
											value={ratingsStore.getRating(row.source_type, row.track_source_id) ||
												(row.rating ?? 0)}
											onchange={(r) =>
												void ratingsStore.setRatingForTrack(null, fixationToQueueItem(row), r)}
										/>
										<span class="badge badge-xs badge-ghost tabular-nums">{row.play_count}×</span>
									</div>
								{/each}
							</div>
						{/if}
					</div>

					<!-- Cross-Device Play History -->
					<div class="rounded-2xl border border-white/10 bg-black/20 p-3.5 space-y-2">
						<h3
							class="text-xs font-bold uppercase tracking-wider opacity-65 flex items-center gap-1.5"
						>
							<History class="h-3.5 w-3.5 text-primary" />
							Recent Play History
						</h3>
						{#if playHistory.length === 0}
							<p class="text-xs opacity-55 py-6 text-center">No play history recorded yet.</p>
						{:else}
							<div class="divide-y divide-white/[0.05] max-h-60 overflow-y-auto">
								{#each playHistory.slice(0, 20) as row, i (`${row.track_key}-${i}`)}
									<button
										type="button"
										class="flex w-full items-center justify-between gap-2 py-2 text-left hover:text-primary transition-colors"
										onclick={() => playerStore.playQueue([fixationToQueueItem(row)], 0, false)}
									>
										<div class="min-w-0">
											<p class="truncate text-xs font-semibold">{row.track_name}</p>
											<p class="truncate text-[11px] opacity-60">{row.artist_name}</p>
										</div>
										<Play class="h-3.5 w-3.5 shrink-0 opacity-50" />
									</button>
								{/each}
							</div>
						{/if}
					</div>
				</div>
			{/if}
		</div>

		<!-- TAB 6: OFFLINE DOWNLOADS MANAGER -->
	{:else if activeTab === 'offline'}
		<div class="space-y-4">
			<div class="flex flex-wrap items-center justify-between gap-2">
				<div>
					<p class="text-sm font-semibold">
						{offlineCacheStore.count} downloaded {offlineCacheStore.count === 1
							? 'track'
							: 'tracks'}
						<span class="opacity-60 font-normal"
							>· {formatBytes(offlineCacheStore.totalBytes)} cached</span
						>
					</p>
					<p class="text-xs opacity-60">
						Downloaded audio plays instantly from your device cache even without a server
						connection.
					</p>
				</div>
				<div class="flex flex-wrap gap-1.5">
					{#if playerStore.queue.length > 0}
						<button
							type="button"
							class="btn btn-xs btn-ghost rounded-full border border-white/15 gap-1"
							disabled={offlineCacheStore.batchProgress !== null}
							onclick={() =>
								void offlineCacheStore.downloadTracks(playerStore.queue, 'Current Queue')}
						>
							<CloudDownload class="h-3.5 w-3.5 text-primary" />
							Download Current Queue
						</button>
					{/if}
					{#if offlineCacheStore.count > 0}
						<button
							type="button"
							class="btn btn-xs btn-primary rounded-full gap-1"
							onclick={() =>
								playerStore.playQueue(
									offlineCacheStore.list.map((e) => e.item),
									0,
									false
								)}
						>
							<Play class="h-3 w-3 fill-current" />
							Play Offline
						</button>
						<button
							type="button"
							class="btn btn-xs btn-ghost rounded-full text-error hover:bg-error/15 gap-1"
							onclick={() => void offlineCacheStore.clearAll()}
						>
							<Trash2 class="h-3.5 w-3.5" />
							Clear
						</button>
					{/if}
				</div>
			</div>

			<!-- Plexamp Pro Smart Offline Station Download (Flight / Commute Mode) -->
			<div
				class="rounded-2xl border border-white/10 bg-white/[0.04] p-3.5 flex flex-wrap items-center gap-2.5"
			>
				<span class="text-xs font-bold text-white/85">Offline Station Pack:</span>
				<select
					class="select select-xs rounded-full"
					bind:value={offlineStationId}
					aria-label="Choose station to download offline"
				>
					<option value="library_radio">Library Radio</option>
					<option value="time_travel">Time Travel Radio</option>
					<option value="deep_cuts">Deep Cuts Radio</option>
					<option value="top_rated">Top Rated Radio</option>
					<option value="fresh_imports">Fresh Imports Radio</option>
					<option value="random_album">Random Album Radio</option>
				</select>
				<select
					class="select select-xs rounded-full"
					bind:value={offlineTrackLimit}
					aria-label="Number of tracks to cache offline"
				>
					<option value={15}>~1 hr (15 tracks)</option>
					<option value={30}>~2 hrs (30 tracks)</option>
					<option value={60}>~4 hrs (60 tracks)</option>
				</select>
				<button
					type="button"
					class="btn btn-xs btn-primary rounded-full gap-1"
					disabled={offlineCacheStore.batchProgress !== null}
					onclick={() =>
						void offlineCacheStore.downloadStation(
							offlineStationId,
							offlineStationId.replace('_', ' '),
							offlineTrackLimit
						)}
				>
					<CloudDownload class="h-3.5 w-3.5" />
					Download Pack
				</button>
			</div>

			{#if offlineCacheStore.batchProgress}
				<div
					class="rounded-xl border border-primary/30 bg-primary/10 px-3 py-2 text-xs flex items-center justify-between"
				>
					<span>
						Downloading {offlineCacheStore.batchProgress.label} ({offlineCacheStore.batchProgress
							.done}/{offlineCacheStore.batchProgress.total})…
					</span>
					<span class="loading loading-spinner loading-xs text-primary"></span>
				</div>
			{/if}

			{#if offlineCacheStore.list.length === 0}
				<div class="rounded-2xl border border-dashed border-white/15 py-10 text-center space-y-1.5">
					<CloudDownload class="mx-auto h-8 w-8 opacity-35" />
					<p class="text-sm font-semibold">No offline downloads yet</p>
					<p class="text-xs opacity-60">
						Tap the Download icon in Now Playing or download your current queue to listen offline.
					</p>
				</div>
			{:else}
				<div
					class="divide-y divide-white/[0.06] rounded-2xl border border-white/10 bg-black/20 max-h-64 overflow-y-auto"
				>
					{#each offlineCacheStore.list as entry, idx (entry.key)}
						<div class="flex items-center gap-3 px-3 py-2">
							<CheckCircle2 class="h-4 w-4 shrink-0 text-success" />
							<button
								type="button"
								class="min-w-0 flex-1 text-left hover:text-primary"
								onclick={() =>
									playerStore.playQueue(
										offlineCacheStore.list.map((e) => e.item),
										idx,
										false
									)}
							>
								<p class="truncate text-xs font-semibold">{entry.item.trackName}</p>
								<p class="truncate text-[11px] opacity-60">
									{entry.item.artistName} · {formatBytes(entry.bytes)}
								</p>
							</button>
							<button
								type="button"
								class="btn btn-ghost btn-xs btn-circle opacity-60 hover:opacity-100 hover:text-error"
								onclick={() =>
									void offlineCacheStore.removeTrack(
										entry.item.sourceType,
										entry.item.trackSourceId
									)}
								aria-label="Remove offline copy of {entry.item.trackName}"
							>
								<Trash2 class="h-3.5 w-3.5" />
							</button>
						</div>
					{/each}
				</div>
			{/if}
		</div>
	{/if}
</section>

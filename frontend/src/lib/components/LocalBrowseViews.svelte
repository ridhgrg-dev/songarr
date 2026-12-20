<script lang="ts">
	import { onDestroy } from 'svelte';
	import { api } from '$lib/api/client';
	import { API } from '$lib/constants';
	import { playerStore } from '$lib/stores/player.svelte';
	import { buildQueueItemsFromLocal, compareDiscTrack } from '$lib/player/queueHelpers';
	import type {
		LocalArtistSummary,
		LocalArtistsPaginatedResponse,
		LocalSongItem,
		LocalSongsPaginatedResponse,
		LocalTrackInfo
	} from '$lib/types';
	import {
		ArrowDownAZ,
		ArrowUpAZ,
		Disc3,
		ListPlus,
		Mic,
		Music,
		Play,
		Radio,
		Shuffle
	} from 'lucide-svelte';
	import FilterDropdown from '$lib/components/FilterDropdown.svelte';
	import LocalArtistModal from '$lib/components/LocalArtistModal.svelte';
	import LocalSongModal from '$lib/components/LocalSongModal.svelte';

	interface Props {
		mode: 'artists' | 'songs';
		genres?: string[];
		onPlaySong: (song: LocalSongItem, enqueueOnly?: boolean) => Promise<void>;
	}

	let { mode, genres = [], onPlaySong }: Props = $props();

	// Artists state
	let artists = $state<LocalArtistSummary[]>([]);
	let artistsTotal = $state(0);
	let artistsLoading = $state(false);
	let artistsLoadingMore = $state(false);
	let artistsSortBy = $state<'name' | 'album_count' | 'track_count'>('name');
	let artistsSortOrder = $state<'asc' | 'desc'>('asc');
	let artistsGenre = $state('');
	let playingArtist = $state<string | null>(null);
	const ARTISTS_LIMIT = 48;

	// Songs state
	let songs = $state<LocalSongItem[]>([]);
	let songsTotal = $state(0);
	let songsLoading = $state(false);
	let songsLoadingMore = $state(false);
	let songsSortBy = $state<'title' | 'artist' | 'album'>('title');
	let songsSortOrder = $state<'asc' | 'desc'>('asc');
	let songsGenre = $state('');
	const SONGS_LIMIT = 60;

	// Detail modals
	let selectedArtist = $state<LocalArtistSummary | null>(null);
	let artistModalOpen = $state(false);
	let selectedSong = $state<LocalSongItem | null>(null);
	let songModalOpen = $state(false);

	function openArtistDetails(artist: LocalArtistSummary) {
		selectedArtist = artist;
		artistModalOpen = true;
	}

	function openSongDetails(song: LocalSongItem) {
		selectedSong = song;
		songModalOpen = true;
	}

	let fetchAbort: AbortController | null = null;
	onDestroy(() => fetchAbort?.abort());

	async function loadArtists(append = false) {
		fetchAbort?.abort();
		const ac = new AbortController();
		fetchAbort = ac;
		const offset = append ? artists.length : 0;
		if (append) artistsLoadingMore = true;
		else artistsLoading = true;
		try {
			const res = await api.get<LocalArtistsPaginatedResponse>(
				API.local.artists(
					ARTISTS_LIMIT,
					offset,
					artistsSortBy,
					artistsSortOrder,
					artistsGenre || undefined
				),
				{ signal: ac.signal }
			);
			if (ac.signal.aborted) return;
			artists = append ? [...artists, ...res.items] : res.items;
			artistsTotal = res.total;
		} catch {
			// ignore transient/aborted errors
		} finally {
			if (fetchAbort === ac) {
				artistsLoading = false;
				artistsLoadingMore = false;
			}
		}
	}

	async function loadSongs(append = false) {
		fetchAbort?.abort();
		const ac = new AbortController();
		fetchAbort = ac;
		const offset = append ? songs.length : 0;
		if (append) songsLoadingMore = true;
		else songsLoading = true;
		try {
			const res = await api.get<LocalSongsPaginatedResponse>(
				API.local.songs(SONGS_LIMIT, offset, songsSortBy, songsSortOrder, songsGenre || undefined),
				{ signal: ac.signal }
			);
			if (ac.signal.aborted) return;
			songs = append ? [...songs, ...res.items] : res.items;
			songsTotal = res.total;
		} catch {
			// ignore transient/aborted errors
		} finally {
			if (fetchAbort === ac) {
				songsLoading = false;
				songsLoadingMore = false;
			}
		}
	}

	$effect(() => {
		if (mode === 'artists') {
			void artistsSortBy;
			void artistsSortOrder;
			void artistsGenre;
			void loadArtists(false);
		} else {
			void songsSortBy;
			void songsSortOrder;
			void songsGenre;
			void loadSongs(false);
		}
	});

	async function playArtist(artist: LocalArtistSummary, shuffle = true) {
		const albumIds = (artist.album_ids?.length ? artist.album_ids : [artist.first_album_id]).filter(
			Boolean
		);
		if (!albumIds.length) return;
		playingArtist = artist.name;
		try {
			// Load tracks from up to 6 albums for this artist
			const results = await Promise.all(
				albumIds.slice(0, 6).map(async (id) => {
					try {
						const tracks = await api.get<LocalTrackInfo[]>(API.local.albumTracks(id));
						return { id, tracks: [...tracks].sort(compareDiscTrack) };
					} catch {
						return { id, tracks: [] as LocalTrackInfo[] };
					}
				})
			);
			const items = results.flatMap(({ id, tracks }) =>
				buildQueueItemsFromLocal(tracks, {
					albumId: String(id),
					albumName: artist.name,
					artistName: artist.name,
					coverUrl: artist.cover_url ?? null,
					artistId: artist.artist_mbid ?? undefined
				})
			);
			if (items.length) {
				playerStore.playQueue(items, 0, shuffle);
			}
		} finally {
			if (playingArtist === artist.name) playingArtist = null;
		}
	}

	function handleArtistSortChange(value: string) {
		artistsSortBy = value as typeof artistsSortBy;
		artistsSortOrder = value === 'name' ? 'asc' : 'desc';
	}

	function handleSongSortChange(value: string) {
		songsSortBy = value as typeof songsSortBy;
		songsSortOrder = 'asc';
	}

	const artistSortOptions = [
		{ value: 'name', label: 'Name' },
		{ value: 'track_count', label: 'Most Tracks' },
		{ value: 'album_count', label: 'Most Albums' }
	];

	const songSortOptions = [
		{ value: 'title', label: 'Title' },
		{ value: 'artist', label: 'Artist' },
		{ value: 'album', label: 'Album' }
	];

	const genreOptions = $derived([
		{ value: '', label: 'All genres' },
		...genres.map((g) => ({ value: g, label: g }))
	]);
</script>

{#if mode === 'artists'}
	<!-- Artists Filter Bar -->
	<div class="mb-5 flex flex-wrap items-center gap-2.5">
		<FilterDropdown
			label="Sort"
			value={artistsSortBy}
			options={artistSortOptions}
			ariaLabel="Sort artists"
			onchange={handleArtistSortChange}
		/>

		<button
			type="button"
			class="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-slate-900/75 text-slate-100 hover:border-white/30 hover:bg-slate-800/85 transition-all cursor-pointer"
			onclick={() => (artistsSortOrder = artistsSortOrder === 'asc' ? 'desc' : 'asc')}
			aria-label="Toggle sort order"
			title={artistsSortOrder === 'asc' ? 'Ascending' : 'Descending'}
		>
			{#if artistsSortOrder === 'asc'}
				<ArrowUpAZ class="h-4 w-4" />
			{:else}
				<ArrowDownAZ class="h-4 w-4" />
			{/if}
		</button>

		{#if genres.length > 0}
			<FilterDropdown
				label="Genre"
				value={artistsGenre}
				options={genreOptions}
				searchable
				ariaLabel="Filter artists by genre"
				onchange={(v) => (artistsGenre = v)}
			/>
		{/if}

		{#if !artistsLoading}
			<span class="ml-auto text-sm font-medium text-slate-400">
				{artistsTotal.toLocaleString()}
				{artistsTotal === 1 ? 'artist' : 'artists'}
			</span>
		{/if}
	</div>

	{#if artistsLoading}
		<div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
			{#each Array(12) as _, i (i)}
				<div class="card bg-base-200/70 p-4 animate-pulse items-center">
					<div class="w-28 h-28 rounded-full bg-base-300"></div>
					<div class="h-4 w-24 bg-base-300 rounded mt-3"></div>
					<div class="h-3 w-16 bg-base-300 rounded mt-1.5"></div>
				</div>
			{/each}
		</div>
	{:else if artists.length === 0}
		<div class="card bg-base-200 p-8 text-center">
			<Mic class="mx-auto h-10 w-10 opacity-25" />
			<p class="mt-2 text-base opacity-65">No artists found</p>
		</div>
	{:else}
		<div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
			{#each artists as artist (artist.name)}
				<div
					class="card bg-base-100/80 border border-base-content/10 shadow-sm group hover:shadow-lg hover:border-sky-400/30 transition-all p-3 flex flex-col items-center text-center cursor-pointer"
					role="button"
					tabindex="0"
					onclick={() => openArtistDetails(artist)}
					onkeydown={(e) =>
						(e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), openArtistDetails(artist))}
				>
					<div class="relative w-full aspect-square max-w-36 mb-3">
						<div
							class="w-full h-full rounded-full overflow-hidden bg-base-300 flex items-center justify-center ring-1 ring-base-content/10"
						>
							{#if artist.cover_url}
								<img
									src={artist.cover_url}
									alt={artist.name}
									class="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
									loading="lazy"
								/>
							{:else}
								<Mic class="h-10 w-10 opacity-30" />
							{/if}
						</div>

						<div
							class="absolute bottom-1 right-1 flex items-center gap-1 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity"
						>
							<button
								type="button"
								class="btn btn-circle btn-xs btn-ghost bg-black/60 text-white hover:bg-black/80"
								title={`Start ${artist.name} Radio`}
								aria-label={`Start ${artist.name} Radio`}
								onclick={(e) => {
									e.stopPropagation();
									void playerStore.startArtistRadio(artist.name, 'local');
								}}
							>
								<Radio class="h-3 w-3" />
							</button>
							<button
								type="button"
								class="btn btn-circle btn-sm btn-primary shadow-md"
								aria-label={`Play ${artist.name}`}
								onclick={(e) => {
									e.stopPropagation();
									void playArtist(artist, true);
								}}
							>
								{#if playingArtist === artist.name}
									<span class="loading loading-spinner loading-xs"></span>
								{:else}
									<Play class="h-3.5 w-3.5 fill-current ml-0.5" />
								{/if}
							</button>
						</div>
					</div>

					<p
						class="text-sm font-semibold line-clamp-1 w-full group-hover:text-sky-300 transition-colors"
						title={artist.name}
					>
						{artist.name}
					</p>
					<p class="text-xs opacity-60 mt-0.5">
						{artist.album_count}
						{artist.album_count === 1 ? 'album' : 'albums'} · {artist.track_count} tracks
					</p>
					{#if artist.genres.length > 0}
						<span class="badge badge-xs badge-ghost mt-1.5 max-w-full truncate">
							{artist.genres[0]}
						</span>
					{/if}
				</div>
			{/each}
		</div>

		{#if artists.length < artistsTotal}
			<div class="flex justify-center mt-6">
				<button
					type="button"
					class="btn btn-ghost"
					disabled={artistsLoadingMore}
					onclick={() => void loadArtists(true)}
				>
					{#if artistsLoadingMore}
						<span class="loading loading-spinner loading-sm"></span>
					{/if}
					Show more artists ({artists.length} of {artistsTotal})
				</button>
			</div>
		{/if}
	{/if}
{:else}
	<!-- Songs Filter Bar -->
	<div class="mb-5 flex flex-wrap items-center gap-2.5">
		<FilterDropdown
			label="Sort"
			value={songsSortBy}
			options={songSortOptions}
			ariaLabel="Sort songs"
			onchange={handleSongSortChange}
		/>

		<button
			type="button"
			class="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-slate-900/75 text-slate-100 hover:border-white/30 hover:bg-slate-800/85 transition-all cursor-pointer"
			onclick={() => (songsSortOrder = songsSortOrder === 'asc' ? 'desc' : 'asc')}
			aria-label="Toggle sort order"
			title={songsSortOrder === 'asc' ? 'Ascending' : 'Descending'}
		>
			{#if songsSortOrder === 'asc'}
				<ArrowUpAZ class="h-4 w-4" />
			{:else}
				<ArrowDownAZ class="h-4 w-4" />
			{/if}
		</button>

		{#if genres.length > 0}
			<FilterDropdown
				label="Genre"
				value={songsGenre}
				options={genreOptions}
				searchable
				ariaLabel="Filter songs by genre"
				onchange={(v) => (songsGenre = v)}
			/>
		{/if}

		<button
			type="button"
			class="btn btn-sm btn-primary rounded-full gap-1.5"
			disabled={playerStore.autoplayLoading}
			onclick={() => void playerStore.startGenreRadio(songsGenre || null, 'local')}
		>
			<Shuffle class="h-3.5 w-3.5" />
			Shuffle & Play{songsGenre ? ` ${songsGenre}` : ''}
		</button>

		{#if !songsLoading}
			<span class="ml-auto text-sm font-medium text-slate-400">
				{songsTotal.toLocaleString()}
				{songsTotal === 1 ? 'song' : 'songs'}
			</span>
		{/if}
	</div>

	{#if songsLoading}
		<div class="space-y-2">
			{#each Array(10) as _, i (i)}
				<div class="h-14 rounded-xl bg-base-200/70 animate-pulse"></div>
			{/each}
		</div>
	{:else if songs.length === 0}
		<div class="card bg-base-200 p-8 text-center">
			<Music class="mx-auto h-10 w-10 opacity-25" />
			<p class="mt-2 text-base opacity-65">No songs found</p>
		</div>
	{:else}
		<div
			class="divide-y divide-base-content/10 rounded-2xl border border-base-content/10 bg-base-100/70 overflow-hidden"
		>
			{#each songs as song, idx (`${song.lidarr_album_id}-${song.title}-${idx}`)}
				<div
					class="flex items-center gap-3 px-3 py-2.5 transition-colors hover:bg-base-200/70 group"
				>
					<button
						type="button"
						class="btn btn-primary btn-xs btn-circle shrink-0"
						aria-label={`Play ${song.title}`}
						disabled={!song.lidarr_album_id}
						onclick={() => void onPlaySong(song, false)}
					>
						<Play class="h-3 w-3 fill-current ml-0.5" />
					</button>

					{#if song.cover_url}
						<img
							src={song.cover_url}
							alt=""
							class="h-10 w-10 shrink-0 rounded-lg object-cover shadow-xs"
							loading="lazy"
						/>
					{:else}
						<div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-base-300">
							<Disc3 class="h-4 w-4 opacity-40" />
						</div>
					{/if}

					<button
						type="button"
						class="min-w-0 flex-1 text-left cursor-pointer"
						onclick={() => openSongDetails(song)}
					>
						<p class="truncate text-sm font-medium group-hover:text-sky-300 transition-colors">
							{song.title}
						</p>
						<p class="truncate text-xs opacity-60">
							{song.artist_name}{song.album_name ? ` · ${song.album_name}` : ''}
						</p>
					</button>

					{#if song.genres.length > 0}
						<span class="badge badge-xs badge-ghost hidden md:inline-flex">{song.genres[0]}</span>
					{/if}

					{#if song.format}
						<span class="badge badge-xs badge-ghost uppercase">{song.format}</span>
					{/if}

					{#if song.lidarr_album_id}
						<button
							type="button"
							class="btn btn-ghost btn-xs btn-circle opacity-60 hover:opacity-100"
							aria-label={`Add ${song.title} to queue`}
							title="Add to queue"
							onclick={() => void onPlaySong(song, true)}
						>
							<ListPlus class="h-4 w-4" />
						</button>
					{/if}
				</div>
			{/each}
		</div>

		{#if songs.length < songsTotal}
			<div class="flex justify-center mt-6">
				<button
					type="button"
					class="btn btn-ghost"
					disabled={songsLoadingMore}
					onclick={() => void loadSongs(true)}
				>
					{#if songsLoadingMore}
						<span class="loading loading-spinner loading-sm"></span>
					{/if}
					Show more songs ({songs.length} of {songsTotal})
				</button>
			</div>
		{/if}
	{/if}
{/if}

<LocalArtistModal
	bind:open={artistModalOpen}
	artist={selectedArtist}
	onclose={() => (artistModalOpen = false)}
/>

<LocalSongModal
	bind:open={songModalOpen}
	song={selectedSong}
	onclose={() => (songModalOpen = false)}
/>

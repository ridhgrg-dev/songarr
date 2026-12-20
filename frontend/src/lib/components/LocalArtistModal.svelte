<script lang="ts">
	import { fade, scale } from 'svelte/transition';
	import { api } from '$lib/api/client';
	import { API } from '$lib/constants';
	import { playerStore } from '$lib/stores/player.svelte';
	import { buildQueueItemsFromLocal, compareDiscTrack } from '$lib/player/queueHelpers';
	import { openGlobalPlaylistModal } from '$lib/components/AddToPlaylistModal.svelte';
	import type {
		LocalAlbumSummary,
		LocalArtistSummary,
		LocalPaginatedResponse,
		LocalTrackInfo
	} from '$lib/types';
	import type { QueueItem } from '$lib/player/types';
	import {
		Disc3,
		ExternalLink,
		ListMusic,
		ListPlus,
		Mic,
		Play,
		Radio,
		Shuffle,
		X
	} from 'lucide-svelte';

	interface Props {
		open: boolean;
		artist: LocalArtistSummary | null;
		onclose: () => void;
	}

	let { open = $bindable(), artist, onclose }: Props = $props();

	let albums = $state<LocalAlbumSummary[]>([]);
	let tracksByAlbum = $state<Record<number, LocalTrackInfo[]>>({});
	let selectedAlbumId = $state<number | null>(null);
	let loading = $state(false);
	let loadingTracks = $state(false);

	function formatDuration(seconds?: number | null): string {
		if (!seconds || isNaN(seconds)) return '';
		const m = Math.floor(seconds / 60);
		const s = Math.floor(seconds % 60);
		return `${m}:${s.toString().padStart(2, '0')}`;
	}

	function handleClose() {
		open = false;
		onclose();
	}

	function handleKeydown(e: KeyboardEvent) {
		if (open && e.key === 'Escape') handleClose();
	}

	$effect(() => {
		if (!open || !artist) return;
		const currentArtist = artist;
		const albumIdSet = new Set(currentArtist.album_ids ?? []);
		loading = true;
		albums = [];
		tracksByAlbum = {};
		selectedAlbumId = null;

		void (async () => {
			try {
				const res = await api.get<LocalPaginatedResponse>(
					API.local.albums(100, 0, 'year', currentArtist.name, 'desc')
				);
				const matched = res.items.filter(
					(a) =>
						albumIdSet.has(a.lidarr_album_id) ||
						a.artist_name.toLowerCase() === currentArtist.name.toLowerCase()
				);
				albums = matched;
				if (matched.length > 0) {
					await selectAlbum(matched[0]);
				}
			} catch {
				// ignore
			} finally {
				loading = false;
			}
		})();
	});

	async function selectAlbum(album: LocalAlbumSummary) {
		selectedAlbumId = album.lidarr_album_id;
		if (tracksByAlbum[album.lidarr_album_id]) return;
		loadingTracks = true;
		try {
			const tracks = await api.get<LocalTrackInfo[]>(API.local.albumTracks(album.lidarr_album_id));
			tracksByAlbum = {
				...tracksByAlbum,
				[album.lidarr_album_id]: [...tracks].sort(compareDiscTrack)
			};
		} catch {
			// ignore
		} finally {
			loadingTracks = false;
		}
	}

	function buildQueueForAlbum(album: LocalAlbumSummary, tracks: LocalTrackInfo[]): QueueItem[] {
		return buildQueueItemsFromLocal(tracks, {
			albumId: album.musicbrainz_id || String(album.lidarr_album_id),
			albumName: album.name,
			artistName: album.artist_name,
			coverUrl: album.cover_url ?? null,
			artistId: album.artist_mbid ?? undefined
		});
	}

	async function buildAllArtistQueue(): Promise<QueueItem[]> {
		const targetAlbums = albums.slice(0, 8);
		const batches = await Promise.all(
			targetAlbums.map(async (alb) => {
				let trks = tracksByAlbum[alb.lidarr_album_id];
				if (!trks) {
					try {
						const fetched = await api.get<LocalTrackInfo[]>(
							API.local.albumTracks(alb.lidarr_album_id)
						);
						trks = [...fetched].sort(compareDiscTrack);
					} catch {
						trks = [];
					}
				}
				return buildQueueForAlbum(alb, trks);
			})
		);
		return batches.flat();
	}

	async function playAll(shuffle = false) {
		const items = await buildAllArtistQueue();
		if (items.length) playerStore.playQueue(items, 0, shuffle);
	}

	async function queueAll() {
		const items = await buildAllArtistQueue();
		if (items.length) playerStore.addMultipleToQueue(items);
	}

	async function saveAllToPlaylist() {
		const items = await buildAllArtistQueue();
		if (items.length) openGlobalPlaylistModal(items);
	}

	const selectedAlbum = $derived(albums.find((a) => a.lidarr_album_id === selectedAlbumId) ?? null);
	const selectedTracks = $derived(selectedAlbumId ? (tracksByAlbum[selectedAlbumId] ?? []) : []);
</script>

<svelte:window onkeydown={handleKeydown} />

{#if open && artist}
	<div
		class="fixed inset-0 z-[70] flex items-center justify-center bg-black/65 p-4 backdrop-blur-md"
		role="dialog"
		aria-modal="true"
		aria-label={`${artist.name} details`}
		transition:fade={{ duration: 150 }}
	>
		<button
			type="button"
			class="fixed inset-0 -z-10"
			aria-label="Close artist details"
			onclick={handleClose}
		></button>

		<div
			class="relative flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border border-white/15 bg-[#0b1222]/95 shadow-2xl backdrop-blur-2xl"
			transition:scale={{ start: 0.96, duration: 150 }}
		>
			<!-- Header -->
			<div class="flex flex-col gap-4 border-b border-white/10 p-5 sm:flex-row sm:items-center">
				<div
					class="h-24 w-24 shrink-0 overflow-hidden rounded-full bg-slate-800 ring-2 ring-white/15 flex items-center justify-center"
				>
					{#if artist.cover_url}
						<img src={artist.cover_url} alt={artist.name} class="h-full w-full object-cover" />
					{:else}
						<Mic class="h-10 w-10 text-slate-400" />
					{/if}
				</div>

				<div class="min-w-0 flex-1">
					<div class="flex items-start justify-between gap-2">
						<div>
							<p class="text-[11px] font-semibold uppercase tracking-widest text-sky-400">Artist</p>
							<h2 class="text-2xl font-bold text-white leading-tight">{artist.name}</h2>
							<p class="mt-0.5 text-sm text-slate-400">
								{artist.album_count}
								{artist.album_count === 1 ? 'album' : 'albums'} · {artist.track_count} tracks in library
							</p>
						</div>
						<button
							type="button"
							class="btn btn-ghost btn-sm btn-circle text-slate-300 hover:text-white"
							aria-label="Close"
							onclick={handleClose}
						>
							<X class="h-4 w-4" />
						</button>
					</div>

					{#if artist.genres.length > 0}
						<div class="mt-2 flex flex-wrap gap-1.5">
							{#each artist.genres.slice(0, 6) as genre (genre)}
								<span
									class="rounded-full border border-white/10 bg-white/5 px-2.5 py-0.5 text-xs text-slate-300"
								>
									{genre}
								</span>
							{/each}
						</div>
					{/if}

					<div class="mt-3 flex flex-wrap items-center gap-2">
						<button
							type="button"
							class="btn btn-primary btn-sm rounded-full gap-1.5"
							onclick={() => void playAll(false)}
						>
							<Play class="h-3.5 w-3.5 fill-current" /> Play
						</button>
						<button
							type="button"
							class="btn btn-ghost btn-sm rounded-full border border-white/15 gap-1.5 text-slate-100"
							onclick={() => void playAll(true)}
						>
							<Shuffle class="h-3.5 w-3.5" /> Shuffle
						</button>
						<button
							type="button"
							class="btn btn-ghost btn-sm rounded-full border border-white/15 gap-1.5 text-slate-100"
							onclick={() => {
								void playerStore.startArtistRadio(artist.name, 'local');
								handleClose();
							}}
						>
							<Radio class="h-3.5 w-3.5 text-sky-400" /> Artist Radio
						</button>
						<button
							type="button"
							class="btn btn-ghost btn-sm rounded-full gap-1.5 text-slate-300"
							onclick={() => void queueAll()}
						>
							<ListPlus class="h-3.5 w-3.5" /> Queue
						</button>
						<button
							type="button"
							class="btn btn-ghost btn-sm rounded-full gap-1.5 text-slate-300"
							onclick={() => void saveAllToPlaylist()}
						>
							<ListMusic class="h-3.5 w-3.5" /> Playlist
						</button>
						{#if artist.artist_mbid}
							<a
								href="/artist/{artist.artist_mbid}"
								class="btn btn-ghost btn-sm rounded-full gap-1 text-slate-300 ml-auto"
								onclick={handleClose}
							>
								Full page <ExternalLink class="h-3.5 w-3.5" />
							</a>
						{/if}
					</div>
				</div>
			</div>

			<!-- Body: Albums + Selected Album Tracks -->
			<div class="flex-1 overflow-y-auto p-5 space-y-5">
				{#if loading}
					<div class="flex justify-center py-10">
						<span class="loading loading-spinner loading-md text-sky-400"></span>
					</div>
				{:else if albums.length === 0}
					<p class="py-8 text-center text-sm text-slate-400">
						No local albums found for this artist.
					</p>
				{:else}
					<div>
						<h3 class="mb-2.5 text-xs font-semibold uppercase tracking-wider text-slate-400">
							Albums ({albums.length})
						</h3>
						<div class="flex gap-3 overflow-x-auto pb-2">
							{#each albums as album (album.lidarr_album_id)}
								{@const isSel = selectedAlbumId === album.lidarr_album_id}
								<button
									type="button"
									class="w-32 shrink-0 rounded-2xl border p-2 text-left transition-all cursor-pointer
										{isSel ? 'border-sky-400/60 bg-sky-500/15' : 'border-white/10 bg-white/5 hover:bg-white/10'}"
									onclick={() => void selectAlbum(album)}
								>
									<div
										class="aspect-square w-full overflow-hidden rounded-xl bg-slate-800 flex items-center justify-center"
									>
										{#if album.cover_url}
											<img
												src={album.cover_url}
												alt={album.name}
												class="h-full w-full object-cover"
												loading="lazy"
											/>
										{:else}
											<Disc3 class="h-8 w-8 text-slate-500" />
										{/if}
									</div>
									<p class="mt-1.5 truncate text-xs font-semibold text-white">{album.name}</p>
									<p class="text-[11px] text-slate-400">
										{album.year ?? ''} · {album.track_count} tracks
									</p>
								</button>
							{/each}
						</div>
					</div>

					{#if selectedAlbum}
						<div>
							<div class="mb-2 flex items-center justify-between gap-2">
								<h3 class="text-sm font-semibold text-white truncate">
									{selectedAlbum.name}
									{#if selectedAlbum.year}
										<span class="font-normal text-slate-400">({selectedAlbum.year})</span>
									{/if}
								</h3>
								{#if selectedTracks.length > 0}
									<button
										type="button"
										class="btn btn-xs btn-primary rounded-full gap-1"
										onclick={() =>
											playerStore.playQueue(
												buildQueueForAlbum(selectedAlbum, selectedTracks),
												0,
												false
											)}
									>
										<Play class="h-3 w-3 fill-current" /> Play album
									</button>
								{/if}
							</div>

							{#if loadingTracks}
								<div class="flex justify-center py-6">
									<span class="loading loading-spinner loading-sm text-sky-400"></span>
								</div>
							{:else}
								<div
									class="divide-y divide-white/10 rounded-2xl border border-white/10 bg-white/[0.03] overflow-hidden"
								>
									{#each selectedTracks as track, idx (track.track_file_id)}
										<div
											class="flex items-center gap-3 px-3 py-2 hover:bg-white/[0.06] transition-colors"
										>
											<span class="w-6 text-right text-xs tabular-nums text-slate-400">
												{track.track_number}
											</span>
											<button
												type="button"
												class="min-w-0 flex-1 text-left text-sm font-medium text-slate-100 hover:text-sky-300 truncate cursor-pointer"
												onclick={() =>
													playerStore.playQueue(
														buildQueueForAlbum(selectedAlbum, selectedTracks),
														idx,
														false
													)}
											>
												{track.title}
											</button>
											{#if track.format}
												<span class="badge badge-xs badge-ghost uppercase">{track.format}</span>
											{/if}
											{#if track.duration_seconds}
												<span class="text-xs tabular-nums text-slate-400">
													{formatDuration(track.duration_seconds)}
												</span>
											{/if}
											<button
												type="button"
												class="btn btn-ghost btn-xs btn-circle text-slate-300 hover:text-white"
												aria-label={`Add ${track.title} to queue`}
												onclick={() => {
													const items = buildQueueForAlbum(selectedAlbum, selectedTracks);
													if (items[idx]) playerStore.addToQueue(items[idx]);
												}}
											>
												<ListPlus class="h-3.5 w-3.5" />
											</button>
										</div>
									{/each}
								</div>
							{/if}
						</div>
					{/if}
				{/if}
			</div>
		</div>
	</div>
{/if}

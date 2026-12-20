<script lang="ts">
	import { fade, scale } from 'svelte/transition';
	import { api } from '$lib/api/client';
	import { API } from '$lib/constants';
	import { playerStore } from '$lib/stores/player.svelte';
	import { buildQueueItemsFromLocal, compareDiscTrack } from '$lib/player/queueHelpers';
	import { openGlobalPlaylistModal } from '$lib/components/AddToPlaylistModal.svelte';
	import type { LocalSongItem, LocalTrackInfo } from '$lib/types';
	import type { QueueItem } from '$lib/player/types';
	import {
		Disc3,
		Download,
		ExternalLink,
		ListMusic,
		ListPlus,
		ListStart,
		Play,
		Radio,
		X
	} from 'lucide-svelte';

	interface Props {
		open: boolean;
		song: LocalSongItem | null;
		onclose: () => void;
	}

	let { open = $bindable(), song, onclose }: Props = $props();

	let tracks = $state<LocalTrackInfo[]>([]);
	let loading = $state(false);

	function formatDuration(seconds?: number | null): string {
		if (!seconds || isNaN(seconds)) return '';
		const m = Math.floor(seconds / 60);
		const s = Math.floor(seconds % 60);
		return `${m}:${s.toString().padStart(2, '0')}`;
	}

	function formatSize(bytes?: number): string {
		if (!bytes) return '';
		if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
		return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
	}

	function handleClose() {
		open = false;
		onclose();
	}

	function handleKeydown(e: KeyboardEvent) {
		if (open && e.key === 'Escape') handleClose();
	}

	$effect(() => {
		if (!open || !song || !song.lidarr_album_id) {
			tracks = [];
			return;
		}
		const albumId = song.lidarr_album_id;
		loading = true;
		tracks = [];
		void api
			.get<LocalTrackInfo[]>(API.local.albumTracks(albumId))
			.then((res) => {
				tracks = [...res].sort(compareDiscTrack);
			})
			.catch(() => {
				tracks = [];
			})
			.finally(() => {
				loading = false;
			});
	});

	const queueItems = $derived.by<QueueItem[]>(() => {
		if (!song || !tracks.length) return [];
		return buildQueueItemsFromLocal(tracks, {
			albumId: song.musicbrainz_id || String(song.lidarr_album_id),
			albumName: song.album_name,
			artistName: song.artist_name,
			coverUrl: song.cover_url ?? null,
			artistId: song.artist_mbid ?? undefined
		});
	});

	const matchedIndex = $derived.by(() => {
		if (!song || !tracks.length) return 0;
		const want = song.title.toLowerCase();
		const idx = tracks.findIndex(
			(t) => t.title.toLowerCase() === want || t.title.toLowerCase().includes(want)
		);
		return idx >= 0 ? idx : 0;
	});

	const matchedTrack = $derived(tracks[matchedIndex] ?? null);
	const matchedQueueItem = $derived(queueItems[matchedIndex] ?? null);
</script>

<svelte:window onkeydown={handleKeydown} />

{#if open && song}
	<div
		class="fixed inset-0 z-[70] flex items-center justify-center bg-black/65 p-4 backdrop-blur-md"
		role="dialog"
		aria-modal="true"
		aria-label={`${song.title} details`}
		transition:fade={{ duration: 150 }}
	>
		<button
			type="button"
			class="fixed inset-0 -z-10"
			aria-label="Close song details"
			onclick={handleClose}
		></button>

		<div
			class="relative flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-white/15 bg-[#0b1222]/95 shadow-2xl backdrop-blur-2xl"
			transition:scale={{ start: 0.96, duration: 150 }}
		>
			<!-- Header -->
			<div class="flex flex-col gap-4 border-b border-white/10 p-5 sm:flex-row sm:items-center">
				<div
					class="h-28 w-28 shrink-0 overflow-hidden rounded-2xl bg-slate-800 ring-1 ring-white/15 shadow-lg flex items-center justify-center"
				>
					{#if song.cover_url}
						<img src={song.cover_url} alt={song.album_name} class="h-full w-full object-cover" />
					{:else}
						<Disc3 class="h-12 w-12 text-slate-500" />
					{/if}
				</div>

				<div class="min-w-0 flex-1">
					<div class="flex items-start justify-between gap-2">
						<div class="min-w-0">
							<p class="text-[11px] font-semibold uppercase tracking-widest text-sky-400">Song</p>
							<h2 class="text-xl sm:text-2xl font-bold text-white leading-tight truncate">
								{song.title}
							</h2>
							<p class="mt-0.5 text-sm text-slate-300 truncate">
								{song.artist_name}
								{#if song.album_name}
									<span class="text-slate-400"> · {song.album_name}</span>
								{/if}
							</p>
						</div>
						<button
							type="button"
							class="btn btn-ghost btn-sm btn-circle text-slate-300 hover:text-white shrink-0"
							aria-label="Close"
							onclick={handleClose}
						>
							<X class="h-4 w-4" />
						</button>
					</div>

					<!-- Technical & Genre Metadata -->
					<div class="mt-2 flex flex-wrap items-center gap-1.5">
						{#if song.format}
							<span
								class="rounded-full border border-sky-400/30 bg-sky-500/15 px-2.5 py-0.5 text-xs font-semibold uppercase text-sky-300"
							>
								{song.format}
							</span>
						{/if}
						{#if matchedTrack?.duration_seconds}
							<span
								class="rounded-full border border-white/10 bg-white/5 px-2.5 py-0.5 text-xs text-slate-300 tabular-nums"
							>
								{formatDuration(matchedTrack.duration_seconds)}
							</span>
						{/if}
						{#if matchedTrack?.bitrate}
							<span
								class="rounded-full border border-white/10 bg-white/5 px-2.5 py-0.5 text-xs text-slate-300"
							>
								{Math.round(matchedTrack.bitrate)} kbps
							</span>
						{/if}
						{#if matchedTrack?.size_bytes}
							<span
								class="rounded-full border border-white/10 bg-white/5 px-2.5 py-0.5 text-xs text-slate-300"
							>
								{formatSize(matchedTrack.size_bytes)}
							</span>
						{/if}
						{#each song.genres.slice(0, 3) as genre (genre)}
							<span
								class="rounded-full border border-white/10 bg-white/5 px-2.5 py-0.5 text-xs text-slate-300"
							>
								{genre}
							</span>
						{/each}
					</div>

					<!-- Actions -->
					<div class="mt-3 flex flex-wrap items-center gap-2">
						<button
							type="button"
							class="btn btn-primary btn-sm rounded-full gap-1.5"
							disabled={!queueItems.length}
							onclick={() => playerStore.playQueue(queueItems, matchedIndex, false)}
						>
							<Play class="h-3.5 w-3.5 fill-current" /> Play now
						</button>
						<button
							type="button"
							class="btn btn-ghost btn-sm rounded-full border border-white/15 gap-1.5 text-slate-100"
							disabled={!matchedQueueItem}
							onclick={() => matchedQueueItem && playerStore.playNext(matchedQueueItem)}
						>
							<ListStart class="h-3.5 w-3.5" /> Play next
						</button>
						<button
							type="button"
							class="btn btn-ghost btn-sm rounded-full border border-white/15 gap-1.5 text-slate-100"
							disabled={!matchedQueueItem}
							onclick={() => matchedQueueItem && playerStore.addToQueue(matchedQueueItem)}
						>
							<ListPlus class="h-3.5 w-3.5" /> Queue
						</button>
						<button
							type="button"
							class="btn btn-ghost btn-sm rounded-full gap-1.5 text-slate-300"
							disabled={!matchedQueueItem}
							onclick={() => matchedQueueItem && openGlobalPlaylistModal([matchedQueueItem])}
						>
							<ListMusic class="h-3.5 w-3.5" /> Playlist
						</button>
						<button
							type="button"
							class="btn btn-ghost btn-sm rounded-full gap-1.5 text-slate-300"
							onclick={() => {
								void playerStore.startArtistRadio(song.artist_name, 'local');
								handleClose();
							}}
						>
							<Radio class="h-3.5 w-3.5 text-sky-400" /> Radio
						</button>
						{#if matchedTrack}
							<a
								href={API.download.localTrack(matchedTrack.track_file_id)}
								download
								class="btn btn-ghost btn-sm rounded-full gap-1.5 text-slate-300"
							>
								<Download class="h-3.5 w-3.5" /> Download
							</a>
						{/if}
						{#if song.musicbrainz_id}
							<a
								href="/album/{song.musicbrainz_id}"
								class="btn btn-ghost btn-sm rounded-full gap-1 text-slate-300 ml-auto"
								onclick={handleClose}
							>
								Album <ExternalLink class="h-3.5 w-3.5" />
							</a>
						{/if}
					</div>
				</div>
			</div>

			<!-- Album Context Tracklist -->
			<div class="flex-1 overflow-y-auto p-5">
				<h3 class="mb-2.5 text-xs font-semibold uppercase tracking-wider text-slate-400">
					From {song.album_name || 'this album'}
				</h3>
				{#if loading}
					<div class="flex justify-center py-8">
						<span class="loading loading-spinner loading-md text-sky-400"></span>
					</div>
				{:else if tracks.length === 0}
					<p class="py-6 text-center text-sm text-slate-400">Track list unavailable.</p>
				{:else}
					<div
						class="divide-y divide-white/10 rounded-2xl border border-white/10 bg-white/[0.03] overflow-hidden"
					>
						{#each tracks as track, idx (track.track_file_id)}
							{@const isSelected = idx === matchedIndex}
							<div
								class="flex items-center gap-3 px-3 py-2 transition-colors {isSelected
									? 'bg-sky-500/15 border-l-2 border-sky-400'
									: 'hover:bg-white/[0.06]'}"
							>
								<span
									class="w-6 text-right text-xs tabular-nums {isSelected
										? 'text-sky-300 font-semibold'
										: 'text-slate-400'}"
								>
									{track.track_number}
								</span>
								<button
									type="button"
									class="min-w-0 flex-1 text-left text-sm truncate cursor-pointer {isSelected
										? 'font-semibold text-white'
										: 'font-medium text-slate-200 hover:text-sky-300'}"
									onclick={() => playerStore.playQueue(queueItems, idx, false)}
								>
									{track.title}
								</button>
								{#if track.duration_seconds}
									<span class="text-xs tabular-nums text-slate-400">
										{formatDuration(track.duration_seconds)}
									</span>
								{/if}
								<button
									type="button"
									class="btn btn-ghost btn-xs btn-circle text-slate-300 hover:text-white"
									aria-label={`Add ${track.title} to queue`}
									onclick={() => queueItems[idx] && playerStore.addToQueue(queueItems[idx])}
								>
									<ListPlus class="h-3.5 w-3.5" />
								</button>
							</div>
						{/each}
					</div>
				{/if}
			</div>
		</div>
	</div>
{/if}

<script lang="ts">
	import type { LocalAlbumMatch, SongSearchResult } from '$lib/types';
	import { api, ApiError } from '$lib/api/client';
	import { getApiUrl } from '$lib/api/api-utils';
	import { API } from '$lib/constants';
	import { buildQueueItemsFromLocal, compareDiscTrack } from '$lib/player/queueHelpers';
	import type { QueueItem } from '$lib/player/types';
	import { playerStore } from '$lib/stores/player.svelte';
	import { playbackToast } from '$lib/stores/playbackToast.svelte';
	import { Check, Clock, Download, Disc, ListPlus, ListStart, Music, Play } from 'lucide-svelte';
	import { integrationStore } from '$lib/stores/integration';
	import TrackPreviewButton from './TrackPreviewButton.svelte';

	interface Props {
		song: SongSearchResult;
		onrequested?: (message: string) => void;
	}

	let { song, onrequested }: Props = $props();

	let requesting = $state(false);
	let resolvingPlay = $state<'play' | 'next' | 'queue' | null>(null);
	let localRequested = $state(false);
	let localStatus = $state<string | null>(null);
	let errorMsg = $state<string | null>(null);
	let coverError = $state(false);

	function normalizeTitle(text: string): string {
		return text
			.normalize('NFKD')
			.replace(/[\u0300-\u036f]/g, '')
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, ' ')
			.trim();
	}

	async function resolveSongQueue(): Promise<{ items: QueueItem[]; index: number } | null> {
		const mbids = [song.request_mbid, song.album_mbid].filter((id): id is string => Boolean(id));
		for (const mbid of mbids) {
			try {
				const match = await api.get<LocalAlbumMatch>(API.local.albumMatch(mbid));
				if (match.found && match.tracks.length > 0) {
					const sorted = [...match.tracks].sort(compareDiscTrack);
					const items = buildQueueItemsFromLocal(sorted, {
						albumId: mbid,
						albumName: song.album_title || song.request_release_title || song.title,
						artistName: song.artist || 'Unknown Artist',
						coverUrl: coverSrc || null,
						artistId: song.artist_mbid ?? undefined
					});
					const want = normalizeTitle(song.title);
					const idx = items.findIndex((it) => {
						const norm = normalizeTitle(it.trackName);
						return norm === want || norm.includes(want) || want.includes(norm);
					});
					return { items, index: idx >= 0 ? idx : 0 };
				}
			} catch {
				// try next candidate
			}
		}

		// Fallback: search local library by song title (+ artist)
		try {
			const query = song.artist ? `${song.title} ${song.artist}` : song.title;
			const searchRes = await api.get<{
				songs: Array<{
					title: string;
					artist_name: string;
					album_name: string;
					lidarr_album_id: number;
					musicbrainz_id: string;
					artist_mbid?: string | null;
					cover_url?: string | null;
				}>;
			}>(API.local.searchAll(query, 6));
			const hit = searchRes.songs.find((s) => s.lidarr_album_id > 0);
			if (hit) {
				const tracks = await api.get<LocalAlbumMatch['tracks']>(
					API.local.albumTracks(hit.lidarr_album_id)
				);
				if (tracks.length > 0) {
					const sorted = [...tracks].sort(compareDiscTrack);
					const items = buildQueueItemsFromLocal(sorted, {
						albumId: hit.musicbrainz_id || String(hit.lidarr_album_id),
						albumName: hit.album_name,
						artistName: hit.artist_name,
						coverUrl: hit.cover_url ?? (coverSrc || null),
						artistId: hit.artist_mbid ?? song.artist_mbid ?? undefined
					});
					const want = normalizeTitle(song.title);
					const idx = items.findIndex((it) => {
						const norm = normalizeTitle(it.trackName);
						return norm === want || norm.includes(want) || want.includes(norm);
					});
					return { items, index: idx >= 0 ? idx : 0 };
				}
			}
		} catch {
			// ignore fallback failure
		}
		return null;
	}

	async function handleLibraryAction(action: 'play' | 'next' | 'queue') {
		if (resolvingPlay) return;
		resolvingPlay = action;
		try {
			const resolved = await resolveSongQueue();
			if (!resolved || !resolved.items.length) {
				playbackToast.show(`Could not find playable local file for "${song.title}"`, 'warning');
				return;
			}
			const { items, index } = resolved;
			if (action === 'play') {
				playerStore.playQueue(items, index, false);
			} else if (action === 'next') {
				playerStore.playNext(items[index]);
			} else {
				playerStore.addToQueue(items[index]);
			}
		} finally {
			resolvingPlay = null;
		}
	}

	let effectiveRequested = $derived(song.requested || localRequested);
	let coverMbid = $derived(song.request_mbid || song.album_mbid || '');
	let coverSrc = $derived(
		coverMbid
			? getApiUrl(`/api/v1/covers/release-group/${encodeURIComponent(coverMbid)}?size=250`)
			: ''
	);

	function formatDuration(ms?: number | null): string {
		if (!ms || ms <= 0) return '';
		const totalSec = Math.round(ms / 1000);
		const mins = Math.floor(totalSec / 60);
		const secs = totalSec % 60;
		return `${mins}:${secs.toString().padStart(2, '0')}`;
	}

	async function handleRequestSong() {
		if (requesting || song.in_library || effectiveRequested || !song.request_mbid) return;
		requesting = true;
		errorMsg = null;

		try {
			const res = await api.post<{
				success: boolean;
				message: string;
				musicbrainz_id: string;
				status: string;
			}>('/api/v1/requests/song', {
				recording_mbid: song.recording_mbid,
				song_title: song.title,
				artist: song.artist ?? undefined,
				artist_mbid: song.artist_mbid ?? undefined,
				release_group_id: song.request_mbid,
				release_title: song.request_release_title ?? song.album_title ?? song.title,
				release_type: song.request_release_type ?? (song.is_single_release ? 'Single' : 'Album'),
				year: song.year ?? undefined
			});

			localRequested = true;
			localStatus = res.status;
			onrequested?.(
				res.message ||
					(song.is_single_release
						? `Requested "${song.title}" (Single)`
						: `Requested "${song.title}"`)
			);
		} catch (err) {
			errorMsg = err instanceof ApiError ? err.message : 'Failed to request song';
		} finally {
			requesting = false;
		}
	}
</script>

<div
	class="group flex items-center gap-3.5 p-3 rounded-xl bg-base-100/65 hover:bg-base-100 border border-white/[0.05] hover:border-primary/25 transition-all duration-200 hover:shadow-[0_4px_20px_rgba(56,189,248,0.08)]"
>
	<div
		class="w-12 h-12 rounded-lg overflow-hidden bg-base-300/80 ring-1 ring-white/[0.06] shrink-0 flex items-center justify-center"
	>
		{#if coverSrc && !coverError}
			<img
				src={coverSrc}
				alt={song.title}
				loading="lazy"
				class="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
				onerror={() => (coverError = true)}
			/>
		{:else}
			<Music class="w-5 h-5 text-base-content/35" />
		{/if}
	</div>

	<div class="min-w-0 flex-1">
		<div class="flex items-center gap-2 flex-wrap">
			<span class="font-semibold text-sm sm:text-base text-base-content truncate">{song.title}</span
			>
			{#if song.is_single_release}
				<span
					class="badge badge-accent badge-xs font-semibold tracking-wide"
					title="Official single release exists — Lidarr downloads just this track"
				>
					Single
				</span>
			{:else if song.request_release_type}
				<span
					class="badge badge-ghost badge-xs border border-white/10 text-base-content/70"
					title="No standalone single on MusicBrainz — requests via its parent release"
				>
					Via {song.request_release_type}
				</span>
			{/if}
		</div>

		<div class="text-xs text-base-content/65 flex items-center gap-1.5 flex-wrap mt-0.5">
			{#if song.artist}
				{#if song.artist_mbid}
					<a
						href={`/artist/${song.artist_mbid}`}
						class="hover:text-primary hover:underline truncate max-w-[14rem] transition-colors"
					>
						{song.artist}
					</a>
				{:else}
					<span class="truncate max-w-[14rem]">{song.artist}</span>
				{/if}
			{/if}

			{#if song.album_title && song.album_mbid}
				<span class="text-base-content/25">•</span>
				<a
					href={`/album/${song.album_mbid}`}
					class="hover:text-primary hover:underline inline-flex items-center gap-1 truncate max-w-[16rem] transition-colors"
				>
					<Disc class="w-3 h-3 shrink-0 opacity-70" />
					<span class="truncate">{song.album_title}</span>
				</a>
			{/if}

			{#if song.year}
				<span class="text-base-content/25">•</span>
				<span class="tabular-nums">{song.year}</span>
			{/if}

			{#if song.duration_ms}
				<span class="text-base-content/25">•</span>
				<span class="font-mono tabular-nums text-base-content/55"
					>{formatDuration(song.duration_ms)}</span
				>
			{/if}
		</div>

		{#if errorMsg}
			<p class="text-xs text-error mt-1">{errorMsg}</p>
		{/if}
	</div>

	<div class="shrink-0 flex items-center gap-1.5">
		{#if song.in_library}
			<button
				type="button"
				class="btn btn-primary btn-sm sm:btn-xs btn-circle"
				disabled={resolvingPlay !== null}
				aria-label={`Play ${song.title}`}
				title="Play now"
				onclick={() => void handleLibraryAction('play')}
			>
				{#if resolvingPlay === 'play'}
					<span class="loading loading-spinner loading-xs"></span>
				{:else}
					<Play class="w-3.5 h-3.5 sm:w-3 sm:h-3 fill-current ml-0.5" />
				{/if}
			</button>
			<button
				type="button"
				class="btn btn-ghost btn-sm sm:btn-xs btn-circle"
				disabled={resolvingPlay !== null}
				aria-label={`Play ${song.title} next`}
				title="Play next"
				onclick={() => void handleLibraryAction('next')}
			>
				{#if resolvingPlay === 'next'}
					<span class="loading loading-spinner loading-xs"></span>
				{:else}
					<ListStart class="w-4 h-4 sm:w-3.5 sm:h-3.5" />
				{/if}
			</button>
			<button
				type="button"
				class="btn btn-ghost btn-sm sm:btn-xs btn-circle"
				disabled={resolvingPlay !== null}
				aria-label={`Add ${song.title} to queue`}
				title="Add to queue"
				onclick={() => void handleLibraryAction('queue')}
			>
				{#if resolvingPlay === 'queue'}
					<span class="loading loading-spinner loading-xs"></span>
				{:else}
					<ListPlus class="w-4 h-4 sm:w-3.5 sm:h-3.5" />
				{/if}
			</button>
			<span class="badge badge-success badge-sm gap-1 font-medium hidden sm:inline-flex">
				<Check class="w-3.5 h-3.5" />
				In Library
			</span>
		{:else}
			{#if song.artist}
				<TrackPreviewButton
					artist={song.artist}
					track={song.title}
					ytConfigured={$integrationStore.youtube_api}
					size="sm"
					albumId={coverMbid}
					coverUrl={coverSrc || null}
					artistId={song.artist_mbid ?? undefined}
				/>
			{/if}
			{#if effectiveRequested}
				<span class="badge badge-info badge-sm gap-1 font-medium">
					<Clock class="w-3.5 h-3.5" />
					{localStatus === 'awaiting_approval' ? 'Pending Approval' : 'Requested'}
				</span>
			{:else if song.request_mbid}
				<button
					type="button"
					class="btn btn-sm btn-accent rounded-full gap-1.5 px-3.5 font-semibold shadow-sm shadow-accent/15 hover:shadow-accent/30 transition-all"
					disabled={requesting}
					onclick={handleRequestSong}
					title={song.is_single_release
						? `Request single "${song.request_release_title || song.title}"`
						: `Request via ${song.request_release_type || 'release'} "${song.request_release_title || song.album_title || song.title}"`}
				>
					{#if requesting}
						<span class="loading loading-spinner loading-xs"></span>
					{:else}
						<Download class="w-3.5 h-3.5" />
					{/if}
					<span class="text-xs sm:text-sm">Request</span>
				</button>
			{:else}
				<span class="text-xs text-base-content/40">Unavailable</span>
			{/if}
		{/if}
	</div>
</div>

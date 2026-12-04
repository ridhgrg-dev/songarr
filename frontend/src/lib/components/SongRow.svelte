<script lang="ts">
	import type { SongSearchResult } from '$lib/types';
	import { api, ApiError } from '$lib/api/client';
	import { getApiUrl } from '$lib/api/api-utils';
	import { Check, Clock, Download, Disc, Music } from 'lucide-svelte';
	import { integrationStore } from '$lib/stores/integration';
	import TrackPreviewButton from './TrackPreviewButton.svelte';

	interface Props {
		song: SongSearchResult;
		onrequested?: (message: string) => void;
	}

	let { song, onrequested }: Props = $props();

	let requesting = $state(false);
	let localRequested = $state(false);
	let localStatus = $state<string | null>(null);
	let errorMsg = $state<string | null>(null);
	let coverError = $state(false);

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

	<div class="shrink-0 flex items-center gap-2">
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
		{#if song.in_library}
			<span class="badge badge-success badge-sm gap-1 font-medium">
				<Check class="w-3.5 h-3.5" />
				In Library
			</span>
		{:else if effectiveRequested}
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
				<span class="hidden sm:inline">{song.is_single_release ? 'Request Song' : 'Request'}</span>
			</button>
		{:else}
			<span class="text-xs text-base-content/40">Unavailable</span>
		{/if}
	</div>
</div>

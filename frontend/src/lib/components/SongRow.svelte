<script lang="ts">
	import type { SongSearchResult } from '$lib/types';
	import { api, ApiError } from '$lib/api/client';
	import { Check, Clock, Download, Disc, Music } from 'lucide-svelte';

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
	class="flex items-center gap-3 p-3 rounded-lg bg-base-100/70 hover:bg-base-100 border border-base-content/5 transition-colors"
>
	<div
		class="w-12 h-12 rounded-md overflow-hidden bg-base-300 shrink-0 flex items-center justify-center"
	>
		{#if coverMbid && !coverError}
			<img
				src={`/api/v1/covers/album/${encodeURIComponent(coverMbid)}?size=250`}
				alt={song.title}
				loading="lazy"
				class="w-full h-full object-cover"
				onerror={() => (coverError = true)}
			/>
		{:else}
			<Music class="w-5 h-5 text-base-content/40" />
		{/if}
	</div>

	<div class="min-w-0 flex-1">
		<div class="flex items-center gap-2 flex-wrap">
			<span class="font-semibold text-sm sm:text-base truncate">{song.title}</span>
			{#if song.is_single_release}
				<span
					class="badge badge-success badge-xs font-medium"
					title="Official single release exists — Lidarr downloads just this track"
				>
					Single
				</span>
			{:else if song.request_release_type}
				<span
					class="badge badge-ghost badge-xs"
					title="No standalone single on MusicBrainz — requests via its parent release"
				>
					Via {song.request_release_type}
				</span>
			{/if}
		</div>

		<div class="text-xs text-base-content/70 flex items-center gap-1.5 flex-wrap mt-0.5">
			{#if song.artist}
				{#if song.artist_mbid}
					<a
						href={`/artist/${song.artist_mbid}`}
						class="hover:text-primary hover:underline truncate max-w-[14rem]"
					>
						{song.artist}
					</a>
				{:else}
					<span class="truncate max-w-[14rem]">{song.artist}</span>
				{/if}
			{/if}

			{#if song.album_title && song.album_mbid}
				<span class="text-base-content/30">•</span>
				<a
					href={`/album/${song.album_mbid}`}
					class="hover:text-primary hover:underline inline-flex items-center gap-1 truncate max-w-[16rem]"
				>
					<Disc class="w-3 h-3 shrink-0" />
					<span class="truncate">{song.album_title}</span>
				</a>
			{/if}

			{#if song.year}
				<span class="text-base-content/30">•</span>
				<span>{song.year}</span>
			{/if}

			{#if song.duration_ms}
				<span class="text-base-content/30">•</span>
				<span class="font-mono">{formatDuration(song.duration_ms)}</span>
			{/if}
		</div>

		{#if errorMsg}
			<p class="text-xs text-error mt-1">{errorMsg}</p>
		{/if}
	</div>

	<div class="shrink-0">
		{#if song.in_library}
			<span class="badge badge-success badge-sm gap-1">
				<Check class="w-3.5 h-3.5" />
				In Library
			</span>
		{:else if effectiveRequested}
			<span class="badge badge-info badge-sm gap-1">
				<Clock class="w-3.5 h-3.5" />
				{localStatus === 'awaiting_approval' ? 'Pending Approval' : 'Requested'}
			</span>
		{:else if song.monitored}
			<span class="badge badge-warning badge-sm gap-1">
				<Clock class="w-3.5 h-3.5" />
				Monitored
			</span>
		{:else}
			<button
				type="button"
				class="btn btn-primary btn-sm gap-1.5"
				disabled={requesting || !song.request_mbid}
				onclick={handleRequestSong}
			>
				{#if requesting}
					<span class="loading loading-spinner loading-xs"></span>
					<span>Requesting…</span>
				{:else}
					<Download class="w-3.5 h-3.5" />
					<span>Request Song</span>
				{/if}
			</button>
		{/if}
	</div>
</div>

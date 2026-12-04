<script lang="ts">
	import { onDestroy } from 'svelte';
	import { Clock3, ListMusic, ListPlus, Play, Shuffle } from 'lucide-svelte';
	import { api } from '$lib/api/client';
	import { API } from '$lib/constants';
	import { buildQueueItemsFromLocal } from '$lib/player/queueHelpers';
	import type { QueueItem } from '$lib/player/types';
	import { playerStore } from '$lib/stores/player.svelte';
	import type { LocalAlbumSummary, LocalTrackInfo } from '$lib/types';
	import { openGlobalPlaylistModal } from '$lib/components/AddToPlaylistModal.svelte';

	type Mode = 'recent' | 'shuffle';
	const mixes = [
		{
			mode: 'recent',
			label: 'New in your library',
			description: 'A mix from your latest imports',
			icon: Clock3
		},
		{
			mode: 'shuffle',
			label: 'Library shuffle',
			description: 'A fresh selection across your albums',
			icon: Shuffle
		}
	] as const;

	let queue = $state<QueueItem[]>([]);
	let busy = $state<Mode | null>(null);
	let selected = $state<Mode | null>(null);
	let error = $state('');
	let activeRequest: AbortController | null = null;
	onDestroy(() => activeRequest?.abort());

	async function generate(mode: Mode) {
		activeRequest?.abort();
		const req = new AbortController();
		activeRequest = req;
		busy = mode;
		error = '';
		try {
			const result = await api.get<{ album: LocalAlbumSummary; tracks: LocalTrackInfo[] }[]>(
				API.local.mix(mode),
				{
					signal: req.signal
				}
			);
			if (req.signal.aborted) return;
			const built = result.flatMap(({ album, tracks }) =>
				buildQueueItemsFromLocal(tracks, {
					albumId: album.musicbrainz_id || String(album.lidarr_album_id),
					albumName: album.name,
					artistName: album.artist_name,
					coverUrl: album.cover_url ?? null,
					artistId: album.artist_mbid ?? undefined
				})
			);
			const seen = new Set<string>();
			queue = built.filter((item) => {
				const key = `${item.sourceType}:${item.trackSourceId}`;
				if (seen.has(key)) return false;
				seen.add(key);
				return true;
			});
			selected = mode;
			if (queue.length === 0)
				error =
					'No playable tracks yet. Import music into Lidarr and check your Local Files setup.';
		} catch {
			if (!req.signal.aborted)
				error = 'Could not make a mix. Check the library connection and try again.';
		} finally {
			if (activeRequest === req) busy = null;
		}
	}

	function play(index?: number) {
		playerStore.playQueue(queue, index ?? 0, selected === 'shuffle' && index === undefined);
	}
</script>

<section
	class="mb-7 rounded-2xl border border-primary/20 bg-linear-to-br from-primary/12 to-base-200 p-4 sm:p-5"
>
	<div class="mb-3 flex flex-wrap items-center justify-between gap-2">
		<h2 class="text-lg font-semibold">Playlist suggestions</h2>
		<a href="/playlists" class="link link-hover text-sm">Saved playlists</a>
	</div>
	<div class="grid gap-2 sm:grid-cols-2">
		{#each mixes as mix (mix.mode)}
			<button
				type="button"
				class="flex items-center gap-3 rounded-xl bg-base-100/60 p-3 text-left hover:bg-base-100 disabled:opacity-70"
				disabled={busy !== null}
				aria-pressed={selected === mix.mode}
				onclick={() => generate(mix.mode)}
			>
				<mix.icon class="h-5 w-5 shrink-0 text-primary" />
				<span>
					<span class="block text-sm font-semibold"
						>{busy === mix.mode ? 'Building mix…' : mix.label}</span
					>
					<span class="block text-xs text-base-content/65">{mix.description}</span>
				</span>
			</button>
		{/each}
	</div>
	{#if error}<p role="status" class="mt-3 text-sm text-base-content/75">{error}</p>{/if}
	{#if queue.length}
		<div class="mt-4 flex flex-wrap items-center gap-2">
			<button type="button" class="btn btn-primary btn-sm" onclick={() => play()}
				><Play class="h-4 w-4" /> Play mix</button
			>
			{#if playerStore.isPlayerVisible}
				<button
					type="button"
					class="btn btn-ghost btn-sm"
					onclick={() => playerStore.addMultipleToQueue(queue)}
					><ListPlus class="h-4 w-4" /> Add to queue</button
				>
			{/if}
			<button
				type="button"
				class="btn btn-ghost btn-sm"
				onclick={() => openGlobalPlaylistModal(queue)}
				><ListMusic class="h-4 w-4" /> Save to playlist</button
			>
			<span class="text-sm text-base-content/65">{queue.length} tracks</span>
		</div>
		<ol class="mt-3 max-h-52 divide-y divide-base-content/10 overflow-y-auto">
			{#each queue as track, index (index)}
				<li>
					<button
						type="button"
						class="flex w-full items-center gap-3 rounded px-2 py-2 text-left text-sm hover:bg-base-100/60"
						onclick={() => play(index)}
					>
						<Play class="h-3.5 w-3.5 shrink-0" />
						<span class="truncate">{track.trackName}</span>
						<span class="ml-auto truncate text-xs text-base-content/60">{track.artistName}</span>
					</button>
				</li>
			{/each}
		</ol>
	{/if}
</section>

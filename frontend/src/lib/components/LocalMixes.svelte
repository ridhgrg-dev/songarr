<script lang="ts">
	import { onDestroy } from 'svelte';
	import {
		Clock3,
		Disc3,
		ListMusic,
		ListPlus,
		Play,
		Radio,
		Shuffle,
		Sparkles,
		Zap
	} from 'lucide-svelte';
	import { api } from '$lib/api/client';
	import { API } from '$lib/constants';
	import { buildQueueItemsFromLocal } from '$lib/player/queueHelpers';
	import type { QueueItem } from '$lib/player/types';
	import { playerStore } from '$lib/stores/player.svelte';
	import type { LocalAlbumSummary, LocalTrackInfo } from '$lib/types';
	import { openGlobalPlaylistModal } from '$lib/components/AddToPlaylistModal.svelte';

	type Mode = 'recent' | 'shuffle' | 'artist_radio' | 'decade' | 'commute';
	const mixes = [
		{
			mode: 'recent',
			label: 'New Arrivals',
			description: 'Latest imports ready to spin',
			accent: 'from-primary/25 to-secondary/15',
			icon: Clock3
		},
		{
			mode: 'shuffle',
			label: 'Library Shuffle',
			description: 'Fresh picks across your albums',
			accent: 'from-accent/25 to-primary/15',
			icon: Shuffle
		},
		{
			mode: 'artist_radio',
			label: 'Artist Spotlight',
			description: 'Deep dive into a library artist',
			accent: 'from-info/25 to-primary/15',
			icon: Radio
		},
		{
			mode: 'decade',
			label: 'Era Throwback',
			description: 'A cohesive decade from your vault',
			accent: 'from-warning/25 to-secondary/15',
			icon: Disc3
		},
		{
			mode: 'commute',
			label: 'Quick Commute',
			description: 'Compact 5-track instant session',
			accent: 'from-success/25 to-info/15',
			icon: Zap
		}
	] as const;

	let queue = $state<QueueItem[]>([]);
	let busy = $state<Mode | null>(null);
	let selected = $state<Mode | null>(null);
	let error = $state('');
	const controller = new AbortController();
	onDestroy(() => controller.abort());

	const selectedLabel = $derived(mixes.find((m) => m.mode === selected)?.label ?? 'Auto-Mix');

	async function generate(mode: Mode, autoPlay = false) {
		busy = mode;
		error = '';
		try {
			const result = await api.get<{ album: LocalAlbumSummary; tracks: LocalTrackInfo[] }[]>(
				API.local.mix(mode),
				{
					signal: controller.signal
				}
			);
			queue = result.flatMap(({ album, tracks }) =>
				buildQueueItemsFromLocal(tracks, {
					albumId: album.musicbrainz_id || String(album.lidarr_album_id),
					albumName: album.name,
					artistName: album.artist_name,
					coverUrl: album.cover_url ?? null,
					artistId: album.artist_mbid ?? undefined
				})
			);
			selected = mode;
			if (queue.length === 0) {
				error =
					'No playable tracks yet. Import music into Lidarr and check your Local Files setup.';
			} else if (autoPlay) {
				play();
			}
		} catch {
			if (!controller.signal.aborted)
				error = 'Could not make a mix. Check the library connection and try again.';
		} finally {
			busy = null;
		}
	}

	function play(index?: number) {
		playerStore.playQueue(queue, index ?? 0, selected === 'shuffle' && index === undefined);
	}
</script>

<section
	class="mb-7 rounded-2xl border border-primary/20 bg-linear-to-br from-primary/12 via-base-200/90 to-base-200 p-4 shadow-sm sm:p-5"
>
	<div class="mb-3 flex flex-wrap items-center justify-between gap-2">
		<div class="flex items-center gap-2">
			<Sparkles class="h-4 w-4 text-primary" />
			<h2 class="text-lg font-semibold">Auto-Playlist Suggestions</h2>
		</div>
		<a href="/playlists" class="link link-hover text-sm text-primary">Saved playlists →</a>
	</div>
	<div class="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
		{#each mixes as mix (mix.mode)}
			<button
				type="button"
				class="group flex items-center gap-3 rounded-xl border border-white/5 bg-linear-to-br {mix.accent} p-3 text-left transition-all hover:scale-[1.01] hover:border-primary/40 hover:shadow-md disabled:opacity-70 {selected ===
				mix.mode
					? 'ring-2 ring-primary/60'
					: ''}"
				disabled={busy !== null}
				aria-pressed={selected === mix.mode}
				onclick={() => generate(mix.mode)}
			>
				<div
					class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-base-100/70 text-primary transition-transform group-hover:scale-105"
				>
					<mix.icon class="h-4.5 w-4.5" />
				</div>
				<span class="min-w-0">
					<span class="block truncate text-sm font-semibold"
						>{busy === mix.mode ? 'Building…' : mix.label}</span
					>
					<span class="block truncate text-xs text-base-content/65">{mix.description}</span>
				</span>
			</button>
		{/each}
	</div>
	{#if error}<p role="status" class="mt-3 text-sm text-base-content/75">{error}</p>{/if}
	{#if queue.length}
		<div class="mt-4 flex flex-wrap items-center gap-2 border-t border-base-content/10 pt-4">
			<span class="badge badge-primary badge-outline font-medium">{selectedLabel}</span>
			<button type="button" class="btn btn-primary btn-sm gap-1.5" onclick={() => play()}
				><Play class="h-4 w-4" /> Play mix</button
			>
			<button
				type="button"
				class="btn btn-ghost btn-sm gap-1.5"
				onclick={() => playerStore.playQueue(queue, 0, true)}
				><Shuffle class="h-4 w-4" /> Shuffle</button
			>
			{#if playerStore.isPlayerVisible}
				<button
					type="button"
					class="btn btn-ghost btn-sm gap-1.5"
					onclick={() => playerStore.addMultipleToQueue(queue)}
					><ListPlus class="h-4 w-4" /> Add to queue</button
				>
			{/if}
			<button
				type="button"
				class="btn btn-ghost btn-sm gap-1.5"
				onclick={() => openGlobalPlaylistModal(queue)}
				><ListMusic class="h-4 w-4" /> Save as playlist</button
			>
			<span class="ml-auto text-xs font-medium text-base-content/65">{queue.length} tracks</span>
		</div>
		<ol class="mt-3 max-h-60 divide-y divide-base-content/10 overflow-y-auto rounded-xl bg-base-100/50 p-1">
			{#each queue as track, index (index)}
				<li>
					<button
						type="button"
						class="flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left text-sm transition-colors hover:bg-base-100"
						onclick={() => play(index)}
					>
						{#if track.coverUrl}
							<img
								src={track.coverUrl}
								alt=""
								class="h-8 w-8 shrink-0 rounded object-cover"
								loading="lazy"
							/>
						{:else}
							<div class="flex h-8 w-8 shrink-0 items-center justify-center rounded bg-base-300">
								<Play class="h-3.5 w-3.5" />
							</div>
						{/if}
						<span class="min-w-0 flex-1">
							<span class="block truncate font-medium">{track.trackName}</span>
							<span class="block truncate text-xs text-base-content/60">{track.albumName}</span>
						</span>
						<span class="max-w-36 truncate text-xs text-base-content/60">{track.artistName}</span>
					</button>
				</li>
			{/each}
		</ol>
	{/if}
</section>

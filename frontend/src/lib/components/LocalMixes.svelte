<script lang="ts" module>
	type CachedMixOptions = {
		genres: { name: string; count: number }[];
		decades: { decade: number; count: number }[];
	};
	let cachedOptions: CachedMixOptions | null = null;
	let cachedOptionsAt = 0;
	const OPTIONS_CACHE_MS = 5 * 60_000;
</script>

<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import {
		Calendar,
		Clock3,
		Disc3,
		ListMusic,
		ListPlus,
		Moon,
		Play,
		Radio,
		Shuffle,
		Sparkles,
		Sun,
		Sunrise,
		Sunset,
		Tag,
		Zap
	} from 'lucide-svelte';
	import { api } from '$lib/api/client';
	import { API } from '$lib/constants';
	import { buildQueueItemsFromLocal } from '$lib/player/queueHelpers';
	import type { QueueItem } from '$lib/player/types';
	import { playerStore } from '$lib/stores/player.svelte';
	import type { LocalAlbumSummary, LocalTrackInfo } from '$lib/types';
	import { openGlobalPlaylistModal } from '$lib/components/AddToPlaylistModal.svelte';

	type Mode = 'recent' | 'shuffle' | 'artist_radio' | 'decade' | 'commute' | 'genre' | 'time_vibe';
	type Vibe = 'morning' | 'focus' | 'evening' | 'late_night';
	type MixOptions = {
		genres: { name: string; count: number }[];
		decades: { decade: number; count: number }[];
	};

	const mixes = [
		{
			mode: 'recent' as const,
			label: 'New Arrivals',
			description: 'Latest imports ready to spin',
			accent: 'from-primary/25 to-secondary/15',
			icon: Clock3
		},
		{
			mode: 'shuffle' as const,
			label: 'Library Shuffle',
			description: 'Fresh picks across your albums',
			accent: 'from-accent/25 to-primary/15',
			icon: Shuffle
		},
		{
			mode: 'artist_radio' as const,
			label: 'Artist Spotlight',
			description: 'Deep dive into a library artist',
			accent: 'from-info/25 to-primary/15',
			icon: Radio
		},
		{
			mode: 'decade' as const,
			label: 'Era Throwback',
			description: 'A cohesive decade from your vault',
			accent: 'from-warning/25 to-secondary/15',
			icon: Disc3
		},
		{
			mode: 'commute' as const,
			label: 'Quick Commute',
			description: 'Compact 5-track instant session',
			accent: 'from-success/25 to-info/15',
			icon: Zap
		}
	];

	const timeVibes: { id: Vibe; label: string; icon: typeof Sun }[] = [
		{ id: 'morning', label: 'Morning Boost', icon: Sunrise },
		{ id: 'focus', label: 'Deep Focus', icon: Sun },
		{ id: 'evening', label: 'Evening Chill', icon: Sunset },
		{ id: 'late_night', label: 'Late Night', icon: Moon }
	];

	const durations = [15, 30, 60] as const;

	let durationMinutes = $state<number>(30);
	let options = $state<MixOptions>(cachedOptions ?? { genres: [], decades: [] });
	let queue = $state<QueueItem[]>([]);
	let busy = $state<string | null>(null);
	let activeTitle = $state('');
	let selectedKey = $state<string | null>(null);
	let error = $state('');
	const controller = new AbortController();
	onDestroy(() => controller.abort());

	onMount(async () => {
		if (cachedOptions && Date.now() - cachedOptionsAt < OPTIONS_CACHE_MS) {
			options = cachedOptions;
			return;
		}
		try {
			const fresh = await api.get<MixOptions>(API.local.mixOptions(), {
				signal: controller.signal
			});
			cachedOptions = fresh;
			cachedOptionsAt = Date.now();
			options = fresh;
		} catch {
			// Non-critical: genre & decade chips stay hidden if unavailable
		}
	});

	async function generate(
		mode: Mode,
		opts?: {
			genre?: string;
			decade?: number;
			vibe?: Vibe;
			title?: string;
			key?: string;
			autoPlay?: boolean;
		}
	) {
		const key = opts?.key ?? mode;
		busy = key;
		error = '';
		try {
			const result = await api.get<{ album: LocalAlbumSummary; tracks: LocalTrackInfo[] }[]>(
				API.local.mix(mode, {
					genre: opts?.genre,
					decade: opts?.decade,
					vibe: opts?.vibe,
					durationMinutes
				}),
				{ signal: controller.signal }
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
			selectedKey = key;
			activeTitle =
				opts?.title ?? mixes.find((m) => m.mode === mode)?.label ?? 'Auto-Mix';
			if (queue.length === 0) {
				error =
					'No playable tracks yet. Import music into Lidarr and check your Local Files setup.';
			} else if (opts?.autoPlay) {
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
		playerStore.playQueue(queue, index ?? 0, selectedKey === 'shuffle' && index === undefined);
	}
</script>

<section
	class="mb-7 rounded-2xl border border-primary/20 bg-linear-to-br from-primary/12 via-base-200/90 to-base-200 p-4 shadow-sm sm:p-5"
>
	<div class="mb-3 flex flex-wrap items-center justify-between gap-2">
		<div class="flex items-center gap-2">
			<Sparkles class="h-4 w-4 text-primary" />
			<h2 class="text-lg font-semibold">Instant Mixes & Auto-Playlists</h2>
		</div>
		<div class="flex flex-wrap items-center gap-2">
			<div class="join" aria-label="Session length">
				{#each durations as mins (mins)}
					<button
						type="button"
						class="btn btn-xs join-item {durationMinutes === mins
							? 'btn-primary'
							: 'btn-ghost bg-base-100/60'}"
						onclick={() => (durationMinutes = mins)}
					>
						{mins}m
					</button>
				{/each}
			</div>
			<a href="/playlists" class="link link-hover text-xs font-medium text-primary sm:text-sm"
				>Saved playlists →</a
			>
		</div>
	</div>

	<div class="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
		{#each mixes as mix (mix.mode)}
			<button
				type="button"
				class="group flex items-center gap-3 rounded-xl border border-white/5 bg-linear-to-br {mix.accent} p-3 text-left transition-all hover:scale-[1.01] hover:border-primary/40 hover:shadow-md disabled:opacity-70 {selectedKey ===
				mix.mode
					? 'ring-2 ring-primary/60'
					: ''}"
				disabled={busy !== null}
				aria-pressed={selectedKey === mix.mode}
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

	<!-- Time-of-Day Vibes -->
	<div class="mt-3.5 flex flex-wrap items-center gap-1.5">
		<span class="mr-1 inline-flex items-center gap-1 text-xs font-semibold text-base-content/60">
			<Clock3 class="h-3.5 w-3.5" /> Time vibe:
		</span>
		{#each timeVibes as v (v.id)}
			{@const k = `vibe:${v.id}`}
			<button
				type="button"
				class="btn btn-xs rounded-full gap-1 {selectedKey === k
					? 'btn-primary'
					: 'btn-ghost bg-base-100/60 hover:bg-base-100'}"
				disabled={busy !== null}
				onclick={() =>
					generate('time_vibe', {
						vibe: v.id,
						title: `${v.label} (${durationMinutes}m)`,
						key: k,
						autoPlay: true
					})}
			>
				<v.icon class="h-3 w-3" />
				{busy === k ? 'Starting…' : v.label}
			</button>
		{/each}
	</div>

	<!-- Play by Genre -->
	{#if options.genres.length > 0}
		<div class="mt-2.5 flex flex-wrap items-center gap-1.5">
			<span class="mr-1 inline-flex items-center gap-1 text-xs font-semibold text-base-content/60">
				<Tag class="h-3.5 w-3.5" /> Play by genre:
			</span>
			{#each options.genres.slice(0, 12) as g (g.name)}
				{@const k = `genre:${g.name}`}
				<button
					type="button"
					class="btn btn-xs rounded-full {selectedKey === k
						? 'btn-secondary'
						: 'btn-ghost bg-base-100/50 hover:bg-base-100'}"
					disabled={busy !== null}
					onclick={() =>
						generate('genre', {
							genre: g.name,
							title: `${g.name} Mix (${durationMinutes}m)`,
							key: k,
							autoPlay: true
						})}
				>
					{busy === k ? 'Loading…' : g.name}
				</button>
			{/each}
		</div>
	{/if}

	<!-- Play by Era / Decade -->
	{#if options.decades.length > 0}
		<div class="mt-2.5 flex flex-wrap items-center gap-1.5">
			<span class="mr-1 inline-flex items-center gap-1 text-xs font-semibold text-base-content/60">
				<Calendar class="h-3.5 w-3.5" /> Play by era:
			</span>
			{#each options.decades as d (d.decade)}
				{@const k = `decade:${d.decade}`}
				<button
					type="button"
					class="btn btn-xs rounded-full {selectedKey === k
						? 'btn-accent'
						: 'btn-ghost bg-base-100/50 hover:bg-base-100'}"
					disabled={busy !== null}
					onclick={() =>
						generate('decade', {
							decade: d.decade,
							title: `${d.decade}s Mix (${durationMinutes}m)`,
							key: k,
							autoPlay: true
						})}
				>
					{busy === k ? 'Loading…' : `${d.decade}s`}
				</button>
			{/each}
		</div>
	{/if}

	{#if error}<p role="status" class="mt-3 text-sm text-base-content/75">{error}</p>{/if}
	{#if queue.length}
		<div class="mt-4 flex flex-wrap items-center gap-2 border-t border-base-content/10 pt-4">
			<span class="badge badge-primary badge-outline font-medium">{activeTitle}</span>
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
		<ol
			class="mt-3 max-h-60 divide-y divide-base-content/10 overflow-y-auto rounded-xl bg-base-100/50 p-1"
		>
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

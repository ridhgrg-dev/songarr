<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import {
		Calendar,
		Clock3,
		Compass,
		Disc3,
		Infinity as InfinityIcon,
		ListMusic,
		ListPlus,
		Mic,
		Play,
		Radio,
		RefreshCw,
		Shuffle,
		Sparkles
	} from 'lucide-svelte';
	import { api } from '$lib/api/client';
	import { API } from '$lib/constants';
	import { buildQueueItemsFromLocal } from '$lib/player/queueHelpers';
	import type { QueueItem } from '$lib/player/types';
	import { playerStore } from '$lib/stores/player.svelte';
	import type {
		LocalGenreInfo,
		LocalMixAlbum,
		LocalSuggestionCard,
		LocalSuggestionsResponse
	} from '$lib/types';
	import { openGlobalPlaylistModal } from '$lib/components/AddToPlaylistModal.svelte';

	const fallbackCards: LocalSuggestionCard[] = [
		{
			id: 'mix-shuffle',
			title: 'Endless Library Mix',
			subtitle: 'Continuous variety across all your genres',
			kind: 'shuffle',
			cover_urls: [],
			album_count: 0,
			track_count: 0
		},
		{
			id: 'mix-recent',
			title: 'Fresh Imports',
			subtitle: 'Your latest library additions',
			kind: 'recent',
			cover_urls: [],
			album_count: 0,
			track_count: 0
		},
		{
			id: 'mix-deep-cuts',
			title: 'Deep Cuts & Rediscover',
			subtitle: 'Revisit classics buried in your library',
			kind: 'deep_cuts',
			cover_urls: [],
			album_count: 0,
			track_count: 0
		}
	];

	let suggestions = $state<LocalSuggestionsResponse | null>(null);
	let loadingSuggestions = $state(false);
	let queue = $state<QueueItem[]>([]);
	let activeCard = $state<LocalSuggestionCard | null>(null);
	let busyCardId = $state<string | null>(null);
	let busyGenre = $state<string | null>(null);
	let error = $state('');
	let activeRequest: AbortController | null = null;
	let suggestionsAbort: AbortController | null = null;

	const cards = $derived(suggestions?.cards?.length ? suggestions.cards : fallbackCards);
	const genres = $derived<LocalGenreInfo[]>(suggestions?.genres ?? []);

	onMount(() => {
		void loadSuggestions();
	});

	onDestroy(() => {
		activeRequest?.abort();
		suggestionsAbort?.abort();
	});

	async function loadSuggestions() {
		suggestionsAbort?.abort();
		const ac = new AbortController();
		suggestionsAbort = ac;
		loadingSuggestions = true;
		try {
			const res = await api.get<LocalSuggestionsResponse>(API.local.suggestions(), {
				signal: ac.signal
			});
			if (!ac.signal.aborted) suggestions = res;
		} catch {
			// Fallback cards remain usable even if suggestions fail
		} finally {
			if (suggestionsAbort === ac) loadingSuggestions = false;
		}
	}

	function iconForKind(kind: LocalSuggestionCard['kind']) {
		switch (kind) {
			case 'recent':
				return Clock3;
			case 'shuffle':
				return Shuffle;
			case 'deep_cuts':
				return Compass;
			case 'genre':
				return Radio;
			case 'decade':
				return Calendar;
			case 'artist':
				return Mic;
			default:
				return Sparkles;
		}
	}

	async function buildCardMix(card: LocalSuggestionCard, autoPlay = false) {
		activeRequest?.abort();
		const req = new AbortController();
		activeRequest = req;
		busyCardId = card.id;
		error = '';
		try {
			const result = await api.get<LocalMixAlbum[]>(
				API.local.mix(card.kind, {
					genre: card.genre ?? undefined,
					decade: card.decade ?? undefined,
					artist: card.artist_name ?? undefined
				}),
				{ signal: req.signal }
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
			activeCard = card;
			if (queue.length === 0) {
				error =
					'No playable tracks yet for this mix. Import music into Lidarr and check your Local Files setup.';
				return;
			}
			if (autoPlay) {
				playMix();
			}
		} catch {
			if (!req.signal.aborted)
				error = 'Could not make a mix. Check the library connection and try again.';
		} finally {
			if (activeRequest === req) busyCardId = null;
		}
	}

	function playMix(index?: number) {
		if (!queue.length) return;
		const shouldShuffle = activeCard?.kind === 'shuffle' && index === undefined;
		playerStore.playQueue(queue, index ?? 0, shouldShuffle);
		// Align continuous autoplay station with the chosen suggestion card
		if (activeCard?.kind === 'genre' && activeCard.genre) {
			void playerStore.setAutoplayGenre(activeCard.genre);
		} else if (!playerStore.autoplayEnabled) {
			playerStore.setAutoplayEnabled(true);
		}
	}

	async function startRadio(genre: string | null) {
		const key = genre ?? '__all__';
		busyGenre = key;
		error = '';
		try {
			const ok = await playerStore.startGenreRadio(genre, 'local');
			if (!ok) {
				error = genre
					? `No playable tracks found for ${genre}.`
					: 'No playable tracks found in your library.';
			}
		} finally {
			if (busyGenre === key) busyGenre = null;
		}
	}
</script>

<section
	class="mb-7 rounded-2xl border border-primary/20 bg-linear-to-br from-primary/12 via-base-200/90 to-base-200 p-4 sm:p-5 space-y-5"
>
	<!-- Header -->
	<div class="flex flex-wrap items-center justify-between gap-2">
		<div class="flex items-center gap-2">
			<Sparkles class="h-5 w-5 text-primary" />
			<div>
				<h2 class="text-lg font-semibold leading-tight">Library Suggestions & Genre Radio</h2>
				<p class="text-xs text-base-content/65">
					Pick a mix or start continuous radio across any genre in your library
				</p>
			</div>
		</div>
		<div class="flex items-center gap-2">
			<button
				type="button"
				class="btn btn-ghost btn-xs gap-1"
				disabled={loadingSuggestions}
				onclick={() => void loadSuggestions()}
				aria-label="Refresh suggestions"
			>
				<RefreshCw class="h-3.5 w-3.5 {loadingSuggestions ? 'animate-spin' : ''}" />
				Refresh
			</button>
			<a href="/playlists" class="link link-hover text-sm">Saved playlists</a>
		</div>
	</div>

	<!-- Continuous Genre Radio Strip -->
	<div class="space-y-2">
		<div class="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-base-content/60">
			<InfinityIcon class="h-3.5 w-3.5 text-accent" />
			<span>Continuous Radio Stations</span>
		</div>
		<div class="flex flex-wrap gap-2">
			<button
				type="button"
				class="btn btn-sm rounded-full gap-1.5 {playerStore.autoplayEnabled &&
				!playerStore.autoplayGenre &&
				!playerStore.autoplayArtist &&
				playerStore.isPlayerVisible
					? 'btn-accent'
					: 'btn-primary'}"
				disabled={busyGenre !== null}
				onclick={() => void startRadio(null)}
			>
				{#if busyGenre === '__all__'}
					<span class="loading loading-spinner loading-xs"></span>
				{:else}
					<InfinityIcon class="h-4 w-4" />
				{/if}
				Endless All-Genre Radio
			</button>

			{#each genres.slice(0, 14) as genre (genre.name)}
				{@const isActive =
					playerStore.isPlayerVisible &&
					playerStore.autoplayEnabled &&
					playerStore.autoplayGenre?.toLowerCase() === genre.name.toLowerCase()}
				<button
					type="button"
					class="btn btn-sm rounded-full gap-1.5 {isActive
						? 'btn-accent'
						: 'btn-ghost border border-base-content/15 bg-base-100/60 hover:bg-base-100'}"
					disabled={busyGenre !== null}
					onclick={() => void startRadio(genre.name)}
				>
					{#if busyGenre === genre.name}
						<span class="loading loading-spinner loading-xs"></span>
					{:else}
						<Radio class="h-3.5 w-3.5 opacity-75" />
					{/if}
					<span>{genre.name}</span>
					<span class="text-[11px] opacity-55">{genre.track_count}</span>
				</button>
			{/each}
		</div>
	</div>

	<!-- Library Suggestion Cards -->
	<div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
		{#each cards as card (card.id)}
			{@const CardIcon = iconForKind(card.kind)}
			{@const isSelected = activeCard?.id === card.id}
			{@const isBusy = busyCardId === card.id}
			<div
				class="group relative flex items-center gap-3 rounded-xl border p-3 transition-all {isSelected
					? 'border-primary/50 bg-base-100 shadow-sm'
					: 'border-base-content/10 bg-base-100/60 hover:bg-base-100'}"
			>
				<!-- Cover Mosaic or Icon -->
				<button
					type="button"
					class="relative h-14 w-14 shrink-0 overflow-hidden rounded-lg bg-base-300/80 flex items-center justify-center focus:outline-none focus:ring-2 focus:ring-primary"
					disabled={busyCardId !== null}
					onclick={() => void buildCardMix(card, true)}
					aria-label={`Play ${card.title}`}
				>
					{#if card.cover_urls.length >= 4}
						<div class="grid h-full w-full grid-cols-2 grid-rows-2">
							{#each card.cover_urls.slice(0, 4) as url (url)}
								<img src={url} alt="" class="h-full w-full object-cover" loading="lazy" />
							{/each}
						</div>
					{:else if card.cover_urls.length > 0}
						<img src={card.cover_urls[0]} alt="" class="h-full w-full object-cover" loading="lazy" />
					{:else}
						<CardIcon class="h-6 w-6 text-primary" />
					{/if}
					<span
						class="absolute inset-0 flex items-center justify-center bg-black/45 opacity-0 transition-opacity group-hover:opacity-100"
					>
						{#if isBusy}
							<span class="loading loading-spinner loading-xs text-white"></span>
						{:else}
							<Play class="h-5 w-5 fill-white text-white ml-0.5" />
						{/if}
					</span>
				</button>

				<!-- Card Text -->
				<button
					type="button"
					class="min-w-0 flex-1 text-left"
					disabled={busyCardId !== null}
					aria-pressed={isSelected}
					onclick={() => void buildCardMix(card, false)}
				>
					<span class="block truncate text-sm font-semibold">
						{isBusy ? 'Building mix…' : card.title}
					</span>
					<span class="block truncate text-xs text-base-content/65">{card.subtitle}</span>
					{#if card.track_count > 0}
						<span class="mt-0.5 block text-[11px] text-base-content/50">
							{card.album_count} {card.album_count === 1 ? 'album' : 'albums'} · {card.track_count} tracks
						</span>
					{/if}
				</button>

				<!-- Quick Play Button -->
				<button
					type="button"
					class="btn btn-primary btn-xs btn-circle shrink-0 opacity-85 hover:opacity-100"
					disabled={busyCardId !== null}
					aria-label={`Play ${card.title} now`}
					onclick={() => void buildCardMix(card, true)}
				>
					{#if isBusy}
						<span class="loading loading-spinner loading-xs"></span>
					{:else}
						<Play class="h-3 w-3 fill-current ml-0.5" />
					{/if}
				</button>
			</div>
		{/each}
	</div>

	{#if error}
		<p role="status" class="text-sm text-base-content/75">{error}</p>
	{/if}

	<!-- Selected Mix Preview -->
	{#if queue.length}
		<div class="rounded-xl border border-base-content/10 bg-base-100/70 p-3 sm:p-4">
			<div class="flex flex-wrap items-center gap-2">
				{#if activeCard}
					<span class="text-sm font-semibold mr-1">{activeCard.title}</span>
				{/if}
				<button type="button" class="btn btn-primary btn-sm" onclick={() => playMix()}>
					<Play class="h-4 w-4" /> Play mix
				</button>
				{#if playerStore.isPlayerVisible}
					<button
						type="button"
						class="btn btn-ghost btn-sm"
						onclick={() => playerStore.addMultipleToQueue(queue)}
					>
						<ListPlus class="h-4 w-4" /> Add to queue
					</button>
				{/if}
				<button
					type="button"
					class="btn btn-ghost btn-sm"
					onclick={() => openGlobalPlaylistModal(queue)}
				>
					<ListMusic class="h-4 w-4" /> Save to playlist
				</button>
				<span class="ml-auto text-xs text-base-content/65">{queue.length} tracks</span>
			</div>
			<ol class="mt-3 max-h-56 divide-y divide-base-content/10 overflow-y-auto">
				{#each queue as track, index (`${track.trackSourceId}-${index}`)}
					<li>
						<button
							type="button"
							class="flex w-full items-center gap-3 rounded px-2 py-2 text-left text-sm hover:bg-base-200/70"
							onclick={() => playMix(index)}
						>
							<Play class="h-3.5 w-3.5 shrink-0 opacity-70" />
							{#if track.coverUrl}
								<img src={track.coverUrl} alt="" class="h-7 w-7 shrink-0 rounded object-cover" loading="lazy" />
							{:else}
								<Disc3 class="h-4 w-4 shrink-0 opacity-30" />
							{/if}
							<span class="truncate font-medium">{track.trackName}</span>
							<span class="ml-auto truncate text-xs text-base-content/60">{track.artistName}</span>
						</button>
					</li>
				{/each}
			</ol>
		</div>
	{/if}
</section>

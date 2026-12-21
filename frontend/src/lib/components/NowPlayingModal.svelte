<script lang="ts">
	import { fade, scale } from 'svelte/transition';
	import { api } from '$lib/api/client';
	import { API } from '$lib/constants';
	import { playerStore, type GuestDjMode } from '$lib/stores/player.svelte';
	import { eqStore } from '$lib/stores/eq.svelte';
	import { playbackSettings } from '$lib/stores/playbackSettings.svelte';
	import { favoritesStore } from '$lib/stores/favorites.svelte';
	import { ratingsStore } from '$lib/stores/ratings.svelte';
	import { offlineCacheStore } from '$lib/stores/offlineCache.svelte';
	import { isAudioEngineSupported, isIOSDevice, tryGetAudioEngine } from '$lib/player/audioElement';
	import { getCoverUrl } from '$lib/utils/errorHandling';
	import { openGlobalPlaylistModal } from '$lib/components/AddToPlaylistModal.svelte';
	import AudioQualityBadge from '$lib/components/AudioQualityBadge.svelte';
	import WaveformScrubber from '$lib/components/WaveformScrubber.svelte';
	import AudioVisualizer from '$lib/components/AudioVisualizer.svelte';
	import NowPlayingIndicator from '$lib/components/NowPlayingIndicator.svelte';
	import StarRating from '$lib/components/StarRating.svelte';
	import type { LocalGenreInfo, LyricLine } from '$lib/types';
	import type { QueueItem } from '$lib/player/types';
	import {
		Activity,
		ArrowDown,
		ArrowUp,
		Car,
		CheckCircle2,
		ChevronDown,
		CloudDownload,
		Disc3,
		Gauge,
		Heart,
		Infinity as InfinityIcon,
		ListMusic,
		ListPlus,
		Loader2,
		Moon,
		Music2,
		Pause,
		Play,
		Plus,
		Radio,
		Repeat,
		Repeat1,
		RotateCcw,
		RotateCw,
		Route,
		Shuffle,
		SkipBack,
		SkipForward,
		SlidersHorizontal,
		Sparkles,
		Trash2,
		Volume1,
		Volume2,
		VolumeX,
		X
	} from 'lucide-svelte';

	type StageTab = 'player' | 'queue' | 'lyrics' | 'radio';

	interface Props {
		open: boolean;
		initialTab?: StageTab;
		supportsLyrics?: boolean;
		lyricsText?: string;
		lyricsLines?: LyricLine[];
		lyricsSynced?: boolean;
		lyricsLoading?: boolean;
		lyricsError?: boolean;
		onclose: () => void;
		onopenEq: () => void;
	}

	let {
		open = $bindable(),
		initialTab = 'player',
		supportsLyrics = false,
		lyricsText = '',
		lyricsLines = [],
		lyricsSynced = false,
		lyricsLoading = false,
		lyricsError = false,
		onclose,
		onopenEq
	}: Props = $props();

	let activeTab = $state<StageTab>('player');
	let carMode = $state(false);
	let similarTracks = $state<QueueItem[]>([]);
	let loadingSimilar = $state(false);
	let lastSimilarKey = '';
	let genres = $state<LocalGenreInfo[]>([]);
	let genresLoaded = false;
	let coverError = $state(false);
	let lastCoverKey = '';
	let showRemaining = $state(false);
	let sleepMenuOpen = $state(false);
	let signalPathOpen = $state(false);
	let selectedSleepMinutes = $state<number | null>(null);
	let lyricsScrollEl = $state<HTMLDivElement | null>(null);
	let userScrollingLyrics = $state(false);
	let lyricsScrollTimer: ReturnType<typeof setTimeout> | null = null;

	// Touch swipe gestures on artwork (left/right = next/prev, down = minimize)
	let touchStartX = 0;
	let touchStartY = 0;

	const sleepOptions: Array<{ label: string; value: number | 'end-of-track' | null }> = [
		{ label: 'Off', value: null },
		{ label: '15m', value: 15 },
		{ label: '30m', value: 30 },
		{ label: '45m', value: 45 },
		{ label: '60m', value: 60 },
		{ label: 'End of track', value: 'end-of-track' }
	];

	$effect(() => {
		if (open) {
			activeTab = initialTab;
			carMode = false;
			signalPathOpen = false;
			sleepMenuOpen = false;
		}
	});

	$effect(() => {
		const np = playerStore.nowPlaying;
		if (!open || activeTab !== 'radio' || !np || np.sourceType === 'youtube') return;
		const key = `${np.artistName}:${np.albumName}`;
		if (key === lastSimilarKey) return;
		lastSimilarKey = key;
		loadingSimilar = true;
		const qs = [`limit=8`];
		if (np.artistName) qs.push(`artist=${encodeURIComponent(np.artistName)}`);
		if (np.albumName) qs.push(`album=${encodeURIComponent(np.albumName)}`);
		void api
			.get<{ similar_tracks: QueueItem[] }>(`/api/v1/plexamp/similar?${qs.join('&')}`)
			.then((res) => {
				similarTracks = res.similar_tracks ?? [];
			})
			.catch(() => {
				similarTracks = [];
			})
			.finally(() => {
				loadingSimilar = false;
			});
	});

	$effect(() => {
		if (!playerStore.hasSleepTimer || playerStore.sleepAtEndOfTrack) {
			selectedSleepMinutes = null;
		}
	});

	const coverUrl = $derived.by(() => {
		const np = playerStore.nowPlaying;
		if (!np) return null;
		return getCoverUrl(np.coverUrl, np.albumId);
	});

	$effect(() => {
		const np = playerStore.nowPlaying;
		if (!np) return;
		const key = `${np.albumId}:${np.coverUrl ?? ''}`;
		if (key !== lastCoverKey) {
			lastCoverKey = key;
			coverError = false;
		}
	});

	$effect(() => {
		if (open) {
			document.body.classList.add('overflow-hidden');
			if (!genresLoaded) {
				genresLoaded = true;
				void api
					.get<LocalGenreInfo[]>(API.local.genres(24))
					.then((res) => {
						genres = res;
					})
					.catch(() => {
						genresLoaded = false;
					});
			}
		} else {
			document.body.classList.remove('overflow-hidden');
		}
		return () => {
			document.body.classList.remove('overflow-hidden');
		};
	});

	// Queue derivations for inline Up Next tab
	const queue = $derived(playerStore.queue);
	const currentIndex = $derived(playerStore.currentIndex);
	const displayOrder = $derived(
		playerStore.shuffleEnabled ? playerStore.shuffleOrder : queue.map((_, i) => i)
	);
	const currentDisplayPos = $derived.by(() => {
		if (playerStore.shuffleEnabled) {
			const pos = playerStore.shuffleOrder.indexOf(currentIndex);
			return pos >= 0 ? pos : currentIndex;
		}
		return currentIndex;
	});
	const nextUpTrack = $derived.by(() => {
		const nextPos = currentDisplayPos + 1;
		if (nextPos >= displayOrder.length) return null;
		return queue[displayOrder[nextPos]] ?? null;
	});

	// Synced lyrics derivations
	const timedLines = $derived(
		lyricsSynced && lyricsLines.length > 0
			? lyricsLines.filter((l) => l.start_seconds !== null)
			: []
	);
	const activeLyricIndex = $derived.by(() => {
		if (timedLines.length === 0) return -1;
		let idx = -1;
		for (let i = 0; i < timedLines.length; i++) {
			if ((timedLines[i].start_seconds ?? 0) <= playerStore.progress) {
				idx = i;
			} else {
				break;
			}
		}
		return idx;
	});

	$effect(() => {
		if (activeTab !== 'lyrics' || activeLyricIndex < 0 || userScrollingLyrics || !lyricsScrollEl)
			return;
		const el = lyricsScrollEl.querySelector(`[data-stage-lyric="${activeLyricIndex}"]`);
		if (el) {
			el.scrollIntoView({ behavior: 'smooth', block: 'center' });
		}
	});

	const signalInfo = $derived.by(() => {
		const engine = tryGetAudioEngine();
		return engine?.getSignalChainInfo() ?? null;
	});

	function handleLyricsScroll() {
		userScrollingLyrics = true;
		if (lyricsScrollTimer) clearTimeout(lyricsScrollTimer);
		lyricsScrollTimer = setTimeout(() => {
			userScrollingLyrics = false;
		}, 3200);
	}

	function isSleepOptionActive(value: number | 'end-of-track' | null): boolean {
		if (value === null) return !playerStore.hasSleepTimer;
		if (value === 'end-of-track') return playerStore.sleepAtEndOfTrack;
		return (
			playerStore.hasSleepTimer && !playerStore.sleepAtEndOfTrack && selectedSleepMinutes === value
		);
	}

	function selectSleepOption(value: number | 'end-of-track' | null): void {
		selectedSleepMinutes = typeof value === 'number' ? value : null;
		playerStore.setSleepTimer(value);
		sleepMenuOpen = false;
	}

	function handleClose() {
		open = false;
		onclose();
	}

	function handleKeydown(e: KeyboardEvent) {
		if (!open) return;
		if (e.key === 'Escape') {
			if (signalPathOpen) {
				signalPathOpen = false;
			} else if (sleepMenuOpen) {
				sleepMenuOpen = false;
			} else {
				handleClose();
			}
		}
	}

	function handleArtTouchStart(e: TouchEvent) {
		if (e.touches.length !== 1) return;
		touchStartX = e.touches[0].clientX;
		touchStartY = e.touches[0].clientY;
	}

	function handleArtTouchEnd(e: TouchEvent) {
		if (e.changedTouches.length !== 1) return;
		const dx = e.changedTouches[0].clientX - touchStartX;
		const dy = e.changedTouches[0].clientY - touchStartY;
		if (Math.abs(dx) > 65 && Math.abs(dx) > Math.abs(dy) * 1.4) {
			if (dx < 0 && playerStore.hasNext) playerStore.nextTrack();
			else if (dx > 0 && playerStore.hasPrevious) playerStore.previousTrack();
		} else if (dy > 90 && Math.abs(dy) > Math.abs(dx) * 1.5) {
			handleClose();
		}
	}

	function formatTime(seconds: number): string {
		if (!seconds || !Number.isFinite(seconds) || seconds < 0) return '0:00';
		const mins = Math.floor(seconds / 60);
		const secs = Math.floor(seconds % 60);
		return `${mins}:${secs.toString().padStart(2, '0')}`;
	}

	function handleVolume(e: Event): void {
		playerStore.setVolume(Number((e.target as HTMLInputElement).value));
	}

	const sleepBadgeLabel = $derived(
		playerStore.sleepAtEndOfTrack
			? '1t'
			: playerStore.sleepTimerRemaining > 0
				? `${Math.ceil(playerStore.sleepTimerRemaining / 60)}m`
				: ''
	);

	const waveformSeed = $derived.by(() => {
		const np = playerStore.nowPlaying;
		return np
			? `${np.albumId}:${np.trackSourceId ?? ''}:${np.trackName ?? np.albumName}`
			: 'songarr';
	});

	const isCurrentLoved = $derived(
		favoritesStore.isLoved(
			playerStore.nowPlaying?.sourceType,
			playerStore.nowPlaying?.trackSourceId
		)
	);

	const currentRating = $derived(
		ratingsStore.getRating(
			playerStore.nowPlaying?.sourceType,
			playerStore.nowPlaying?.trackSourceId
		)
	);

	const isCurrentCachedOffline = $derived(
		offlineCacheStore.isCached(
			playerStore.nowPlaying?.sourceType,
			playerStore.nowPlaying?.trackSourceId
		)
	);

	const isCurrentDownloading = $derived(
		offlineCacheStore.downloadingKey ===
			`${playerStore.nowPlaying?.sourceType ?? ''}:${playerStore.nowPlaying?.trackSourceId ?? ''}`
	);

	const guestDjChoices: ReadonlyArray<{ id: GuestDjMode; title: string; subtitle: string }> = [
		{ id: 'off', title: 'Off', subtitle: 'Stop at end of queue' },
		{ id: 'stretch', title: 'DJ Stretch', subtitle: 'Genre-bridging sonic variety' },
		{ id: 'freeze', title: 'DJ Freeze', subtitle: 'Lock onto current genre & era' },
		{ id: 'contagious', title: 'DJ Contagious', subtitle: 'Related artists sharing this vibe' },
		{ id: 'twofer', title: 'DJ Twofer', subtitle: 'Double-shots by each artist' },
		{ id: 'groupie', title: 'DJ Groupie', subtitle: 'Extra tracks by current artist' },
		{ id: 'gemini', title: 'DJ Gemini', subtitle: 'Era & style twins across artists' },
		{ id: 'fresh', title: 'DJ Fresh', subtitle: 'Weave in latest library imports' },
		{ id: 'time_machine', title: 'DJ Time Machine', subtitle: 'Unplayed & buried deep cuts' }
	];

	function moveQueueTrack(displayPos: number, delta: -1 | 1): void {
		const targetPos = displayPos + delta;
		if (targetPos <= currentDisplayPos || targetPos >= displayOrder.length) return;
		if (playerStore.shuffleEnabled) {
			playerStore.reorderShuffleOrder(displayPos, targetPos);
		} else {
			playerStore.reorderQueue(displayOrder[displayPos], displayOrder[targetPos]);
		}
	}
</script>

<svelte:window onkeydown={handleKeydown} />

{#if open && playerStore.nowPlaying}
	{@const np = playerStore.nowPlaying}
	<div
		class="plexamp-stage fixed inset-0 z-[58] flex flex-col overflow-hidden text-white"
		style="padding-top: var(--ms-safe-top); padding-bottom: var(--ms-safe-bottom);"
		role="dialog"
		aria-modal="true"
		aria-label="Now Playing"
		transition:fade={{ duration: 200 }}
	>
		<!-- UltraBlur Dynamic Ambient Layer -->
		<div
			class="pointer-events-none fixed inset-0 -z-20 overflow-hidden bg-[#05070e]"
			aria-hidden="true"
		>
			{#if coverUrl && !coverError && playbackSettings.ultraBlurEnabled}
				<img
					src={coverUrl}
					alt=""
					class="h-full w-full scale-125 object-cover opacity-35 blur-[80px] saturate-150 transition-opacity duration-700"
				/>
			{/if}
			{#if playbackSettings.visualizerMode === 'aurora'}
				<div class="pointer-events-none absolute inset-0">
					<AudioVisualizer mode="aurora" isPlaying={playerStore.isPlaying} />
				</div>
			{/if}
			<div
				class="absolute inset-0 transition-all duration-700"
				style="background:
					radial-gradient(ellipse 75% 58% at 22% 18%, rgb(var(--plexamp-accent, 56 189 248) / 0.34), transparent 64%),
					radial-gradient(ellipse 70% 54% at 82% 78%, rgb(var(--plexamp-secondary, 139 92 246) / 0.3), transparent 65%),
					radial-gradient(ellipse 90% 80% at 50% 50%, rgb(var(--plexamp-deep, 8 14 28) / 0.72), rgb(5 7 14 / 0.92));"
			></div>
		</div>

		<!-- Top Bar with Integrated Stage Tabs -->
		<div
			class="mx-auto flex w-full max-w-5xl shrink-0 items-center justify-between gap-2 px-4 pt-3 pb-2 sm:px-6"
		>
			<button
				type="button"
				class="btn btn-ghost btn-sm btn-circle min-h-10 min-w-10 text-white/80 hover:bg-white/10 hover:text-white"
				onclick={handleClose}
				aria-label="Minimize Now Playing"
			>
				<ChevronDown class="h-5 w-5" />
			</button>

			<!-- Plexamp Segmented Stage Switcher -->
			<div
				class="inline-flex items-center rounded-full border border-white/15 bg-black/35 p-1 backdrop-blur-xl"
				role="tablist"
				aria-label="Now Playing views"
			>
				<button
					type="button"
					role="tab"
					aria-selected={activeTab === 'player'}
					class="rounded-full px-3 py-1 text-xs font-semibold transition-all {activeTab === 'player'
						? 'bg-white/18 text-white shadow-sm'
						: 'text-white/65 hover:text-white'}"
					onclick={() => (activeTab = 'player')}
				>
					Player
				</button>
				<button
					type="button"
					role="tab"
					aria-selected={activeTab === 'queue'}
					class="flex items-center gap-1 rounded-full px-3 py-1 text-xs font-semibold transition-all {activeTab ===
					'queue'
						? 'bg-white/18 text-white shadow-sm'
						: 'text-white/65 hover:text-white'}"
					onclick={() => (activeTab = 'queue')}
				>
					<span>Up Next</span>
					{#if playerStore.upcomingQueueLength > 0}
						<span class="rounded-full bg-white/15 px-1.5 text-[10px] tabular-nums"
							>{playerStore.upcomingQueueLength}</span
						>
					{/if}
				</button>
				{#if supportsLyrics || lyricsText.trim()}
					<button
						type="button"
						role="tab"
						aria-selected={activeTab === 'lyrics'}
						class="rounded-full px-3 py-1 text-xs font-semibold transition-all {activeTab ===
						'lyrics'
							? 'bg-white/18 text-white shadow-sm'
							: 'text-white/65 hover:text-white'}"
						onclick={() => (activeTab = 'lyrics')}
					>
						Lyrics
					</button>
				{/if}
				{#if np.sourceType !== 'youtube'}
					<button
						type="button"
						role="tab"
						aria-selected={activeTab === 'radio'}
						class="flex items-center gap-1 rounded-full px-3 py-1 text-xs font-semibold transition-all {activeTab ===
						'radio'
							? 'bg-white/18 text-white shadow-sm'
							: 'text-white/65 hover:text-white'}"
						onclick={() => (activeTab = 'radio')}
					>
						<Radio class="h-3 w-3" />
						<span class="hidden xs:inline">Radio</span>
					</button>
				{/if}
			</div>

			<div class="flex items-center gap-1">
				<button
					type="button"
					class="btn btn-ghost btn-sm btn-circle min-h-10 min-w-10 hover:bg-white/10 {carMode
						? 'bg-white/15 text-primary'
						: 'text-white/80 hover:text-white'}"
					aria-label={carMode ? 'Exit Car Mode' : 'Enter Car Mode'}
					title={carMode ? 'Exit Driving / Car Mode' : 'Driving / Car Mode'}
					onclick={() => {
						carMode = !carMode;
						if (carMode) activeTab = 'player';
					}}
				>
					<Car class="h-4 w-4" />
				</button>
				{#if playerStore.currentQueueItem && np.sourceType !== 'youtube'}
					<button
						type="button"
						class="btn btn-ghost btn-sm btn-circle min-h-10 min-w-10 hover:bg-white/10 {isCurrentCachedOffline
							? 'text-success'
							: 'text-white/80 hover:text-white'}"
						aria-label={isCurrentCachedOffline
							? 'Remove offline download'
							: 'Download track for offline playback'}
						title={isCurrentCachedOffline ? 'Downloaded for offline play' : 'Download offline'}
						disabled={isCurrentDownloading}
						onclick={() => {
							const item = playerStore.currentQueueItem;
							if (!item) return;
							if (isCurrentCachedOffline) {
								void offlineCacheStore.removeTrack(item.sourceType, item.trackSourceId);
							} else {
								void offlineCacheStore.downloadTrack(item);
							}
						}}
					>
						{#if isCurrentDownloading}
							<span class="loading loading-spinner loading-xs"></span>
						{:else if isCurrentCachedOffline}
							<CheckCircle2 class="h-4 w-4" />
						{:else}
							<CloudDownload class="h-4 w-4" />
						{/if}
					</button>
				{/if}
				{#if playerStore.currentQueueItem}
					<button
						type="button"
						class="btn btn-ghost btn-sm btn-circle min-h-10 min-w-10 text-white/80 hover:bg-white/10 hover:text-white"
						aria-label="Save track to playlist"
						title="Add to playlist"
						onclick={() => {
							if (playerStore.currentQueueItem) {
								openGlobalPlaylistModal([playerStore.currentQueueItem]);
							}
						}}
					>
						<ListPlus class="h-4 w-4" />
					</button>
				{/if}
			</div>
		</div>

		<!-- Stage Body -->
		<div
			class="mx-auto flex w-full max-w-5xl flex-1 min-h-0 flex-col overflow-y-auto px-4 py-2 sm:px-6"
		>
			{#if carMode}
				<!-- Plexamp Pro Car / Driving Mode (Oversized High-Contrast Touch HUD) -->
				<div
					class="my-auto mx-auto flex w-full max-w-xl flex-col items-center gap-6 py-4"
					transition:fade={{ duration: 150 }}
				>
					<div
						class="flex w-full items-center gap-4 rounded-3xl border border-white/15 bg-black/35 p-4 backdrop-blur-xl"
					>
						<div
							class="h-20 w-20 shrink-0 overflow-hidden rounded-2xl bg-black/40 ring-1 ring-white/20"
						>
							{#if coverUrl && !coverError}
								<img src={coverUrl} alt={np.albumName} class="h-full w-full object-cover" />
							{:else}
								<div class="flex h-full w-full items-center justify-center">
									<Disc3 class="h-10 w-10 text-white/25" />
								</div>
							{/if}
						</div>
						<div class="min-w-0 flex-1 text-left">
							<p class="text-[11px] font-bold uppercase tracking-[0.16em] text-primary">Car Mode</p>
							<h2 class="font-display text-2xl sm:text-3xl font-extrabold truncate">
								{np.trackName || np.albumName}
							</h2>
							<p class="text-base text-white/75 truncate">{np.artistName}</p>
						</div>
					</div>

					<div class="grid w-full grid-cols-3 gap-4">
						<button
							type="button"
							class="flex h-28 flex-col items-center justify-center gap-1 rounded-3xl border border-white/15 bg-white/10 text-white active:scale-95 disabled:opacity-30"
							disabled={!playerStore.hasPrevious}
							onclick={() => playerStore.previousTrack()}
							aria-label="Previous track"
						>
							<SkipBack class="h-10 w-10 fill-current" />
							<span class="text-xs font-bold uppercase tracking-wider opacity-75">Prev</span>
						</button>
						<button
							type="button"
							class="flex h-28 flex-col items-center justify-center gap-1 rounded-3xl text-slate-950 shadow-2xl active:scale-95"
							style="background: rgb(var(--plexamp-accent, 56 189 248));"
							onclick={() => playerStore.togglePlay()}
							aria-label={playerStore.isPlaying ? 'Pause' : 'Play'}
						>
							{#if playerStore.isPlaying}
								<Pause class="h-12 w-12 fill-current" />
							{:else}
								<Play class="h-12 w-12 ml-1 fill-current" />
							{/if}
						</button>
						<button
							type="button"
							class="flex h-28 flex-col items-center justify-center gap-1 rounded-3xl border border-white/15 bg-white/10 text-white active:scale-95 disabled:opacity-30"
							disabled={!playerStore.hasNext}
							onclick={() => playerStore.nextTrack()}
							aria-label="Next track"
						>
							<SkipForward class="h-10 w-10 fill-current" />
							<span class="text-xs font-bold uppercase tracking-wider opacity-75">Next</span>
						</button>
					</div>

					<div
						class="flex w-full items-center justify-between gap-3 rounded-3xl border border-white/15 bg-black/30 px-5 py-3.5"
					>
						{#if np.sourceType !== 'youtube'}
							<button
								type="button"
								class="btn btn-md btn-ghost rounded-2xl gap-2 {isCurrentLoved
									? 'text-rose-400'
									: 'text-white/80'}"
								onclick={() =>
									favoritesStore.toggleNowPlaying(
										playerStore.nowPlaying,
										playerStore.currentQueueItem
									)}
							>
								<Heart class="h-6 w-6 {isCurrentLoved ? 'fill-current' : ''}" />
								<span class="font-bold">{isCurrentLoved ? 'Loved' : 'Love'}</span>
							</button>
							<StarRating
								value={currentRating}
								size="md"
								onchange={(rating) =>
									void ratingsStore.setRatingForTrack(
										playerStore.nowPlaying,
										playerStore.currentQueueItem,
										rating
									)}
							/>
						{/if}
					</div>
				</div>
			{:else if activeTab === 'player'}
				<div
					class="my-auto flex w-full flex-col items-center justify-center gap-6 py-2 lg:flex-row lg:gap-12"
					transition:scale={{ start: 0.98, duration: 180 }}
				>
					<!-- Hero Artwork with Pulse Visualizer Halo & Swipe Support -->
					<div
						class="relative flex shrink-0 items-center justify-center"
						role="region"
						aria-label="Album artwork"
						ontouchstart={handleArtTouchStart}
						ontouchend={handleArtTouchEnd}
					>
						{#if playbackSettings.visualizerMode === 'pulse' || playbackSettings.visualizerMode === 'radial'}
							<div class="pointer-events-none absolute -inset-14 -z-10">
								<AudioVisualizer
									mode={playbackSettings.visualizerMode}
									isPlaying={playerStore.isPlaying}
								/>
							</div>
						{/if}
						<div
							class="relative h-64 w-64 sm:h-76 sm:w-76 lg:h-[22rem] lg:w-[22rem] overflow-hidden rounded-[1.75rem] bg-black/40 ring-1 ring-white/20 transition-all duration-500 ease-out"
							style="
								transform: {playerStore.isPlaying ? 'scale(1)' : 'scale(0.93)'};
								box-shadow: {playerStore.isPlaying
								? '0 28px 70px rgba(0,0,0,0.65), 0 0 50px rgb(var(--plexamp-glow, 56 189 248) / 0.28)'
								: '0 16px 36px rgba(0,0,0,0.45)'};
							"
						>
							{#if coverUrl && !coverError}
								<img
									src={coverUrl}
									alt={np.albumName}
									class="h-full w-full object-cover"
									onerror={() => (coverError = true)}
								/>
							{:else}
								<div class="flex h-full w-full items-center justify-center">
									<Disc3 class="h-24 w-24 text-white/20" />
								</div>
							{/if}
						</div>
					</div>

					<!-- Right Column: Metadata, Live Visualizer, Waveform Scrubber & Transport -->
					<div class="flex w-full max-w-lg flex-col gap-4">
						<!-- Track Title, Heart & Artist -->
						<div class="text-center lg:text-left">
							<div class="flex items-center justify-center gap-2 lg:justify-between">
								<h2
									class="font-display text-2xl sm:text-3xl font-bold leading-tight tracking-tight truncate"
								>
									{np.trackName || np.albumName}
								</h2>
								{#if np.sourceType !== 'youtube'}
									<button
										type="button"
										class="btn btn-ghost btn-sm btn-circle shrink-0 transition-transform active:scale-90 {isCurrentLoved
											? 'text-rose-400'
											: 'text-white/55 hover:bg-white/10 hover:text-white'}"
										onclick={() =>
											favoritesStore.toggleNowPlaying(
												playerStore.nowPlaying,
												playerStore.currentQueueItem
											)}
										aria-label={isCurrentLoved ? 'Remove from Loved Tracks' : 'Add to Loved Tracks'}
										title="Love track (H)"
									>
										<Heart class="h-5 w-5 {isCurrentLoved ? 'fill-current' : ''}" />
									</button>
								{/if}
							</div>
							<p class="mt-1 text-base text-white/75 truncate">
								{#if np.artistId}
									<a
										href="/artist/{np.artistId}"
										class="hover:text-white hover:underline"
										onclick={handleClose}>{np.artistName}</a
									>
								{:else}
									{np.artistName}
								{/if}
								{#if np.albumName && np.trackName}
									<span class="text-white/45"> · </span>
									<span class="text-white/65">{np.albumName}</span>
								{/if}
							</p>

							<!-- Plexamp 5-Star / Half-Star Rating Row -->
							{#if np.sourceType !== 'youtube'}
								<div class="mt-2 flex items-center justify-center gap-2 lg:justify-start">
									<StarRating
										value={currentRating}
										size="sm"
										onchange={(rating) =>
											void ratingsStore.setRatingForTrack(
												playerStore.nowPlaying,
												playerStore.currentQueueItem,
												rating
											)}
									/>
									{#if currentRating > 0}
										<span class="text-[11px] font-semibold text-white/65 tabular-nums">
											{currentRating.toFixed(1)}★
										</span>
									{/if}
								</div>
							{/if}

							<!-- Badges Row: Signal Path + Radio Status + Next Up -->
							<div class="mt-2.5 flex flex-wrap items-center justify-center gap-2 lg:justify-start">
								{#if np.format || np.sourceType}
									<button
										type="button"
										class="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/8 px-2.5 py-1 text-[11px] font-medium text-white/85 hover:bg-white/15 transition-colors"
										onclick={() => (signalPathOpen = !signalPathOpen)}
										aria-expanded={signalPathOpen}
										title="Inspect audio signal path"
									>
										<Activity
											class="h-3 w-3"
											style="color: rgb(var(--plexamp-accent, 56 189 248));"
										/>
										{#if np.format}
											<AudioQualityBadge codec={np.format} compact />
										{:else}
											<span class="uppercase font-mono">{np.sourceType}</span>
										{/if}
										{#if eqStore.enabled && isAudioEngineSupported() && np.sourceType !== 'youtube'}
											<span class="text-[10px] opacity-75">· EQ</span>
										{/if}
									</button>
								{/if}

								{#if playerStore.autoplayEnabled && np.sourceType !== 'youtube'}
									<button
										type="button"
										class="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/8 px-2.5 py-1 text-[11px] font-medium text-white/80 hover:bg-white/15"
										onclick={() => (activeTab = 'radio')}
									>
										<InfinityIcon
											class="h-3 w-3"
											style="color: rgb(var(--plexamp-accent, 56 189 248));"
										/>
										<span>{playerStore.autoplayLabel}</span>
									</button>
								{/if}

								{#if nextUpTrack}
									<button
										type="button"
										class="hidden sm:inline-flex max-w-[14rem] items-center gap-1 rounded-full border border-white/10 bg-black/25 px-2.5 py-1 text-[11px] text-white/70 hover:bg-white/10"
										onclick={() => (activeTab = 'queue')}
									>
										<span class="opacity-60">Next:</span>
										<span class="truncate font-medium text-white/90">{nextUpTrack.trackName}</span>
									</button>
								{/if}
							</div>

							<!-- Plexamp Signal Path Popover -->
							{#if signalPathOpen}
								<div
									class="mt-3 rounded-2xl border border-white/15 bg-black/55 p-3 text-left text-xs backdrop-blur-xl"
									transition:fade={{ duration: 120 }}
								>
									<div class="mb-2 flex items-center justify-between">
										<span class="font-semibold uppercase tracking-wider text-[10px] text-white/70">
											Audio Signal Path
										</span>
										<button
											type="button"
											class="text-white/55 hover:text-white"
											onclick={() => (signalPathOpen = false)}
											aria-label="Close signal path"
										>
											<X class="h-3.5 w-3.5" />
										</button>
									</div>
									<ol class="space-y-1.5 text-[11px] text-white/85">
										<li class="flex justify-between">
											<span class="text-white/55">Source</span>
											<span class="font-mono uppercase">{np.sourceType}</span>
										</li>
										<li class="flex justify-between">
											<span class="text-white/55">Stream Format</span>
											<span class="font-mono uppercase">{np.format || 'Direct Stream'}</span>
										</li>
										<li class="flex justify-between">
											<span class="text-white/55">DSP Engine</span>
											<span class="font-mono">
												{signalInfo?.sampleRate
													? `${(signalInfo.sampleRate / 1000).toFixed(1)} kHz Web Audio`
													: 'Native Direct Output'}
											</span>
										</li>
										<li class="flex justify-between">
											<span class="text-white/55">EQ / Preamp / Limiter</span>
											<span class="font-mono">
												{eqStore.enabled ? (eqStore.activePreset ?? 'Custom') : 'Bypass'} ·
												{playbackSettings.preampDb >= 0 ? '+' : ''}{playbackSettings.preampDb} dB ·
												{playbackSettings.limiterEnabled ? 'Limiter On' : 'Off'}
											</span>
										</li>
										<li class="flex justify-between">
											<span class="text-white/55">Loudness / Balance / Mono</span>
											<span class="font-mono">
												{playbackSettings.loudnessLeveling ? 'Leveler On' : 'Off'} ·
												{playbackSettings.balance === 0
													? 'Center'
													: playbackSettings.balance < 0
														? `L${Math.round(Math.abs(playbackSettings.balance) * 100)}`
														: `R${Math.round(playbackSettings.balance * 100)}`} ·
												{playbackSettings.monoDownmix ? 'Mono' : 'Stereo'}
											</span>
										</li>
										<li class="flex justify-between">
											<span class="text-white/55">Offline Cache</span>
											<span class="font-mono">
												{isCurrentCachedOffline ? 'Playing from Local Cache' : 'Streaming'}
											</span>
										</li>
										<li class="flex justify-between">
											<span class="text-white/55">Sweet Fades / Speed</span>
											<span class="font-mono">
												{signalInfo?.dualDeckReady
													? playbackSettings.crossfadeSeconds > 0
														? `Dual-Deck ${playbackSettings.crossfadeSeconds}s`
														: 'Dual-Deck Gapless'
													: playbackSettings.crossfadeSeconds > 0
														? `${playbackSettings.crossfadeSeconds}s`
														: 'Standard'} · {playbackSettings.playbackRate}x
											</span>
										</li>
									</ol>
								</div>
							{/if}
						</div>

						<!-- Live Audio Visualizer Strip (Bars / Wave) -->
						{#if playbackSettings.visualizerMode === 'bars' || playbackSettings.visualizerMode === 'wave'}
							<div
								class="h-11 w-full overflow-hidden rounded-xl bg-black/20 px-2 py-1 ring-1 ring-white/5"
							>
								<AudioVisualizer
									mode={playbackSettings.visualizerMode}
									isPlaying={playerStore.isPlaying}
								/>
							</div>
						{/if}

						<!-- Interactive Plexamp Loudness Waveform Scrubber -->
						<div class="space-y-1">
							<WaveformScrubber
								progress={playerStore.progress}
								duration={playerStore.duration}
								seed={waveformSeed}
								seekable={playerStore.isSeekable}
								isPlaying={playerStore.isPlaying}
								onseek={(s) => playerStore.seekTo(s)}
							/>
							<div
								class="flex items-center justify-between text-xs font-medium text-white/65 tabular-nums"
							>
								<span>{formatTime(playerStore.progress)}</span>
								<button
									type="button"
									class="hover:text-white transition-colors"
									onclick={() => (showRemaining = !showRemaining)}
									title="Toggle remaining / total duration"
								>
									{#if showRemaining && playerStore.duration > 0}
										-{formatTime(Math.max(0, playerStore.duration - playerStore.progress))}
									{:else}
										{formatTime(playerStore.duration)}
									{/if}
								</button>
							</div>
						</div>

						<!-- Plexamp Transport Row (Shuffle · Prev · -10s · Play/Pause · +30s · Next · Repeat) -->
						<div class="flex items-center justify-between gap-1">
							<button
								type="button"
								class="btn btn-ghost btn-circle btn-sm min-h-10 min-w-10 hover:bg-white/10"
								style={playerStore.shuffleEnabled
									? 'color: rgb(var(--plexamp-accent, 56 189 248));'
									: 'color: rgb(255 255 255 / 0.55);'}
								onclick={() => playerStore.toggleShuffle()}
								aria-label="Toggle shuffle"
							>
								<Shuffle class="h-4 w-4" />
							</button>

							<button
								type="button"
								class="btn btn-ghost btn-circle btn-sm min-h-10 min-w-10 text-white/75 hover:bg-white/10 hover:text-white hidden xs:inline-flex"
								disabled={!playerStore.isSeekable}
								onclick={() => playerStore.seekRelative(-10)}
								aria-label="Rewind 10 seconds"
								title="-10s"
							>
								<RotateCcw class="h-4 w-4" />
							</button>

							<button
								type="button"
								class="btn btn-ghost btn-circle min-h-11 min-w-11 text-white hover:bg-white/10 disabled:opacity-30"
								disabled={!playerStore.hasPrevious}
								onclick={() => playerStore.previousTrack()}
								aria-label="Previous track"
							>
								<SkipBack class="h-6 w-6 fill-current" />
							</button>

							<button
								type="button"
								class="flex h-16 w-16 items-center justify-center rounded-full text-slate-950 shadow-xl transition-transform active:scale-95 hover:scale-105"
								style="
									background: rgb(var(--plexamp-accent, 56 189 248));
									box-shadow: 0 10px 30px rgb(var(--plexamp-glow, 56 189 248) / 0.45);
								"
								onclick={() => playerStore.togglePlay()}
								aria-label={playerStore.isPlaying ? 'Pause' : 'Play'}
							>
								{#if playerStore.isBuffering}
									<span class="loading loading-spinner loading-md"></span>
								{:else if playerStore.isPlaying}
									<Pause class="h-7 w-7 fill-current" />
								{:else}
									<Play class="h-7 w-7 ml-0.5 fill-current" />
								{/if}
							</button>

							<button
								type="button"
								class="btn btn-ghost btn-circle min-h-11 min-w-11 text-white hover:bg-white/10 disabled:opacity-30"
								disabled={!playerStore.hasNext}
								onclick={() => playerStore.nextTrack()}
								aria-label="Next track"
							>
								<SkipForward class="h-6 w-6 fill-current" />
							</button>

							<button
								type="button"
								class="btn btn-ghost btn-circle btn-sm min-h-10 min-w-10 text-white/75 hover:bg-white/10 hover:text-white hidden xs:inline-flex"
								disabled={!playerStore.isSeekable}
								onclick={() => playerStore.seekRelative(30)}
								aria-label="Forward 30 seconds"
								title="+30s"
							>
								<RotateCw class="h-4 w-4" />
							</button>

							<button
								type="button"
								class="btn btn-ghost btn-circle btn-sm min-h-10 min-w-10 hover:bg-white/10"
								style={playerStore.repeatMode !== 'off'
									? 'color: rgb(var(--plexamp-accent, 56 189 248));'
									: 'color: rgb(255 255 255 / 0.55);'}
								onclick={() => playerStore.cycleRepeatMode()}
								aria-label="Cycle repeat mode"
							>
								{#if playerStore.repeatMode === 'one'}
									<Repeat1 class="h-4 w-4" />
								{:else}
									<Repeat class="h-4 w-4" />
								{/if}
							</button>
						</div>

						<!-- Volume + Plexamp Utility Controls -->
						<div class="flex flex-wrap items-center justify-between gap-2 pt-1">
							{#if !isIOSDevice()}
								<div class="flex min-w-32 flex-1 items-center gap-2">
									<button
										type="button"
										class="btn btn-ghost btn-xs btn-circle text-white/75 hover:bg-white/10 hover:text-white"
										onclick={() => playerStore.toggleMute()}
										aria-label={playerStore.isMuted ? 'Unmute' : 'Mute'}
									>
										{#if playerStore.isMuted}
											<VolumeX class="h-4 w-4 text-error" />
										{:else if playerStore.volume < 50}
											<Volume1 class="h-4 w-4" />
										{:else}
											<Volume2 class="h-4 w-4" />
										{/if}
									</button>
									<input
										type="range"
										class="range range-xs flex-1"
										min="0"
										max="100"
										value={playerStore.volume}
										oninput={handleVolume}
										aria-label="Volume"
									/>
								</div>
							{/if}

							<div class="flex items-center gap-1" class:ml-auto={isIOSDevice()}>
								<!-- Visualizer Mode Cycle -->
								<button
									type="button"
									class="btn btn-ghost btn-xs rounded-full gap-1 text-white/75 hover:bg-white/10 hover:text-white"
									onclick={() => playbackSettings.cycleVisualizerMode()}
									aria-label="Cycle visualizer style"
									title="Visualizer: {playbackSettings.visualizerMode}"
								>
									<Sparkles
										class="h-3.5 w-3.5"
										style={playbackSettings.visualizerMode !== 'off'
											? 'color: rgb(var(--plexamp-accent, 56 189 248));'
											: ''}
									/>
									<span class="hidden sm:inline capitalize text-[11px]"
										>{playbackSettings.visualizerMode}</span
									>
								</button>

								<!-- Playback Speed Cycle -->
								{#if np.sourceType !== 'youtube'}
									<button
										type="button"
										class="btn btn-ghost btn-xs rounded-full gap-1 hover:bg-white/10 font-mono"
										style={playerStore.loopA !== null
											? 'color: rgb(var(--plexamp-accent, 56 189 248));'
											: 'color: rgb(255 255 255 / 0.75);'}
										disabled={!playerStore.isSeekable}
										onclick={() => playerStore.cycleAbLoop()}
										aria-label="A-B section loop"
										title="Set A-B loop points (tap for A, tap for B, tap to clear)"
									>
										<span class="text-[11px] font-bold">
											{playerStore.loopA === null
												? 'A–B'
												: playerStore.loopB === null
													? 'A…'
													: 'A⇄B'}
										</span>
									</button>
									<button
										type="button"
										class="btn btn-ghost btn-xs rounded-full gap-1 text-white/75 hover:bg-white/10 hover:text-white font-mono"
										onclick={() => playbackSettings.cyclePlaybackRate()}
										aria-label="Playback speed {playbackSettings.playbackRate}x"
										title="Cycle playback speed"
									>
										<Gauge class="h-3.5 w-3.5" />
										<span>{playbackSettings.playbackRate}x</span>
									</button>
								{/if}

								<!-- Sleep Timer Popover -->
								<div class="relative">
									<button
										type="button"
										class="btn btn-ghost btn-xs rounded-full gap-1 hover:bg-white/10"
										style={playerStore.hasSleepTimer
											? 'color: rgb(var(--plexamp-accent, 56 189 248));'
											: 'color: rgb(255 255 255 / 0.75);'}
										onclick={() => (sleepMenuOpen = !sleepMenuOpen)}
										aria-label="Sleep timer"
									>
										<Moon class="h-3.5 w-3.5" />
										{#if sleepBadgeLabel}
											<span class="text-[11px] font-semibold">{sleepBadgeLabel}</span>
										{/if}
									</button>
									{#if sleepMenuOpen}
										<div
											class="absolute right-0 bottom-9 z-30 w-40 rounded-2xl border border-white/15 bg-black/85 p-1.5 shadow-2xl backdrop-blur-xl"
											role="menu"
										>
											{#each sleepOptions as opt (opt.label)}
												<button
													type="button"
													role="menuitem"
													class="flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-xs hover:bg-white/10 {isSleepOptionActive(
														opt.value
													)
														? 'font-semibold text-white bg-white/12'
														: 'text-white/75'}"
													onclick={() => selectSleepOption(opt.value)}
												>
													<span>{opt.label}</span>
												</button>
											{/each}
										</div>
									{/if}
								</div>

								<!-- EQ & Audio FX -->
								{#if np.sourceType !== 'youtube'}
									<button
										type="button"
										class="btn btn-ghost btn-xs rounded-full gap-1 hover:bg-white/10"
										style={eqStore.enabled && isAudioEngineSupported()
											? 'color: rgb(var(--plexamp-accent, 56 189 248));'
											: 'color: rgb(255 255 255 / 0.75);'}
										onclick={() => onopenEq()}
										aria-label="Open equalizer and audio settings"
									>
										<SlidersHorizontal class="h-3.5 w-3.5" />
										<span class="hidden sm:inline text-[11px]">EQ</span>
									</button>
								{/if}
							</div>
						</div>
					</div>
				</div>
			{:else if activeTab === 'queue'}
				<!-- Integrated Plexamp Up Next Queue Tab -->
				<div
					class="mx-auto flex w-full max-w-2xl flex-1 min-h-0 flex-col py-2"
					transition:fade={{ duration: 140 }}
				>
					<div class="mb-3 flex flex-wrap items-center justify-between gap-2">
						<div>
							<h3 class="text-lg font-bold">Up Next</h3>
							<p class="text-xs text-white/60">
								{playerStore.upcomingQueueLength} upcoming · {queue.length} total in queue
							</p>
						</div>
						<div class="flex items-center gap-1.5 flex-wrap">
							{#if queue.length > 0}
								<button
									type="button"
									class="btn btn-ghost btn-xs rounded-full border border-white/15 gap-1 text-white/85 hover:bg-white/10"
									onclick={() => playerStore.shuffleUpcoming()}
									title="Shuffle upcoming tracks"
								>
									<Shuffle class="h-3.5 w-3.5" />
									Shuffle Next
								</button>
								<button
									type="button"
									class="btn btn-ghost btn-xs rounded-full border border-white/15 gap-1 text-white/85 hover:bg-white/10"
									onclick={() => void offlineCacheStore.downloadTracks(queue, 'Up Next Queue')}
									title="Cache queue for offline playback"
								>
									<CloudDownload class="h-3.5 w-3.5" />
									Offline
								</button>
								<button
									type="button"
									class="btn btn-ghost btn-xs rounded-full border border-white/15 gap-1 text-white/85 hover:bg-white/10"
									onclick={() => openGlobalPlaylistModal(queue)}
								>
									<ListPlus class="h-3.5 w-3.5" />
									Save
								</button>
								<button
									type="button"
									class="btn btn-ghost btn-xs rounded-full border border-white/15 gap-1 text-error hover:bg-error/15"
									onclick={() => playerStore.clearQueue()}
								>
									<Trash2 class="h-3.5 w-3.5" />
									Clear
								</button>
							{/if}
						</div>
					</div>

					<div
						class="flex-1 overflow-y-auto rounded-2xl border border-white/10 bg-black/25 backdrop-blur-md"
					>
						{#if queue.length === 0}
							<div class="flex flex-col items-center justify-center py-16 text-white/60">
								<ListMusic class="h-10 w-10 opacity-30 mb-2" />
								<p class="text-sm">Your queue is empty</p>
							</div>
						{:else}
							<div class="divide-y divide-white/[0.06]">
								{#each displayOrder as queueIdx, displayPos (queueIdx)}
									{@const item = queue[queueIdx]}
									{@const isCurrent = queueIdx === currentIndex}
									{@const isPlayed = displayPos < currentDisplayPos}
									{@const itemCover = getCoverUrl(item.coverUrl, item.albumId)}
									{#if displayPos === currentDisplayPos + 1}
										<div
											class="bg-white/[0.04] px-4 py-1.5 text-[10px] font-bold uppercase tracking-widest text-white/55"
										>
											Up Next
										</div>
									{/if}
									<div
										class="flex items-center gap-3 px-3 py-2.5 transition-colors hover:bg-white/[0.07] {isCurrent
											? 'bg-white/[0.11]'
											: ''} {isPlayed ? 'opacity-55' : ''}"
									>
										<button
											type="button"
											class="flex min-w-0 flex-1 items-center gap-3 text-left"
											onclick={() => playerStore.jumpToTrack(queueIdx)}
										>
											<div class="h-10 w-10 shrink-0 overflow-hidden rounded-lg bg-black/40">
												{#if itemCover}
													<img
														src={itemCover}
														alt=""
														class="h-full w-full object-cover"
														loading="lazy"
													/>
												{:else}
													<div class="flex h-full w-full items-center justify-center">
														<Disc3 class="h-4 w-4 text-white/25" />
													</div>
												{/if}
											</div>
											<div class="min-w-0 flex-1">
												<div class="flex items-center gap-1.5">
													<p
														class="truncate text-sm font-semibold"
														style={isCurrent
															? 'color: rgb(var(--plexamp-accent, 56 189 248));'
															: ''}
													>
														{item.trackName || item.albumName}
													</p>
													{#if item.queueOrigin === 'autoplay'}
														<span
															class="rounded-full border border-white/20 px-1.5 py-0.5 text-[9px] uppercase tracking-wider text-white/70"
														>
															Radio
														</span>
													{/if}
												</div>
												<p class="truncate text-xs text-white/60">{item.artistName}</p>
											</div>
										</button>
										{#if isCurrent && playerStore.isPlaying}
											<NowPlayingIndicator />
										{:else}
											<div class="flex items-center gap-0.5">
												{#if displayPos > currentDisplayPos}
													<button
														type="button"
														class="btn btn-ghost btn-xs btn-circle text-white/45 hover:bg-white/10 hover:text-white disabled:opacity-20"
														disabled={displayPos <= currentDisplayPos + 1}
														onclick={() => moveQueueTrack(displayPos, -1)}
														aria-label="Move {item.trackName} up"
													>
														<ArrowUp class="h-3 w-3" />
													</button>
													<button
														type="button"
														class="btn btn-ghost btn-xs btn-circle text-white/45 hover:bg-white/10 hover:text-white disabled:opacity-20"
														disabled={displayPos >= displayOrder.length - 1}
														onclick={() => moveQueueTrack(displayPos, 1)}
														aria-label="Move {item.trackName} down"
													>
														<ArrowDown class="h-3 w-3" />
													</button>
												{/if}
												<button
													type="button"
													class="btn btn-ghost btn-xs btn-circle text-white/50 hover:bg-white/10 hover:text-white"
													onclick={() => playerStore.removeFromQueue(queueIdx)}
													aria-label="Remove {item.trackName} from queue"
												>
													<X class="h-3.5 w-3.5" />
												</button>
											</div>
										{/if}
									</div>
								{/each}
							</div>
						{/if}
					</div>

					{#if np.sourceType !== 'youtube'}
						<div
							class="mt-3 flex items-center justify-between rounded-2xl border border-white/10 bg-black/25 px-4 py-2.5 text-xs"
						>
							<label class="flex cursor-pointer items-center gap-2">
								<input
									type="checkbox"
									class="toggle toggle-accent toggle-xs"
									checked={playerStore.autoplayEnabled}
									onchange={() => playerStore.toggleAutoplay()}
								/>
								<span class="font-medium">
									{playerStore.autoplayEnabled ? playerStore.autoplayLabel : 'Continuous Radio Off'}
								</span>
							</label>
							<button
								type="button"
								class="btn btn-ghost btn-xs rounded-full gap-1 text-white/80 hover:bg-white/10"
								disabled={playerStore.autoplayLoading}
								onclick={() => void playerStore.loadMoreAutoplay()}
							>
								{#if playerStore.autoplayLoading}
									<span class="loading loading-spinner loading-xs"></span>
								{:else}
									<Plus class="h-3.5 w-3.5" />
								{/if}
								Queue More
							</button>
						</div>
					{/if}
				</div>
			{:else if activeTab === 'lyrics'}
				<!-- Integrated Large-Type Plexamp Synced Lyrics Tab -->
				<div
					bind:this={lyricsScrollEl}
					onscroll={handleLyricsScroll}
					class="mx-auto flex w-full max-w-2xl flex-1 min-h-0 flex-col overflow-y-auto px-2 py-8"
					transition:fade={{ duration: 160 }}
				>
					{#if lyricsLoading}
						<div class="my-auto flex flex-col items-center gap-3 text-white/70">
							<Loader2 class="h-7 w-7 animate-spin" />
							<p class="text-sm">Loading lyrics…</p>
						</div>
					{:else if lyricsError}
						<div class="my-auto text-center text-white/70">
							<Music2 class="mx-auto mb-2 h-8 w-8 opacity-40" />
							<p class="text-sm">Couldn't load lyrics right now.</p>
						</div>
					{:else if timedLines.length > 0}
						<div class="space-y-5 pb-24">
							{#each timedLines as line, i (i)}
								{@const isActive = i === activeLyricIndex}
								{@const isPast = i < activeLyricIndex}
								<button
									type="button"
									data-stage-lyric={i}
									disabled={!playerStore.isSeekable || line.start_seconds === null}
									onclick={() => {
										if (playerStore.isSeekable && line.start_seconds !== null) {
											playerStore.seekTo(line.start_seconds);
										}
									}}
									class="block w-full text-left font-display transition-all duration-300 leading-snug
										{isActive
										? 'text-2xl sm:text-3xl font-bold text-white scale-[1.01]'
										: isPast
											? 'text-lg sm:text-xl font-semibold text-white/40 hover:text-white/75'
											: 'text-lg sm:text-xl font-semibold text-white/55 hover:text-white/85'}"
									style={isActive
										? `text-shadow: 0 0 24px rgb(var(--plexamp-glow, 56 189 248) / 0.55);`
										: ''}
								>
									{line.text}
								</button>
							{/each}
						</div>
					{:else if lyricsText.trim()}
						<pre
							class="whitespace-pre-wrap font-display text-lg sm:text-xl leading-relaxed text-white/85 pb-16">{lyricsText}</pre>
					{:else}
						<div class="my-auto text-center text-white/60">
							<Music2 class="mx-auto mb-2 h-10 w-10 opacity-30" />
							<p class="text-sm">No lyrics available for this track.</p>
						</div>
					{/if}
				</div>
			{:else if activeTab === 'radio'}
				<!-- Plexamp Guest DJs & Continuous Radio Stations Tab -->
				<div
					class="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-5 py-3"
					transition:fade={{ duration: 150 }}
				>
					<div class="rounded-3xl border border-white/15 bg-black/30 p-5 backdrop-blur-xl">
						<div class="flex flex-wrap items-center justify-between gap-3 mb-4">
							<div>
								<h3 class="text-lg font-bold flex items-center gap-2">
									<Radio class="h-5 w-5" style="color: rgb(var(--plexamp-accent, 56 189 248));" />
									Sonic Radio & Guest DJ
								</h3>
								<p class="text-xs text-white/65">
									Keep the vibe going automatically when your queue finishes
								</p>
							</div>
							<label class="flex cursor-pointer items-center gap-2 text-xs">
								<span class="text-white/75">{playerStore.autoplayEnabled ? 'Active' : 'Off'}</span>
								<input
									type="checkbox"
									class="toggle toggle-accent toggle-sm"
									checked={playerStore.autoplayEnabled}
									onchange={() => playerStore.toggleAutoplay()}
								/>
							</label>
						</div>

						<!-- Plexamp Guest DJ Selector -->
						<div class="grid gap-2 sm:grid-cols-2">
							{#each guestDjChoices as dj (dj.id)}
								{@const activeDj = playerStore.guestDj === dj.id}
								<button
									type="button"
									class="flex items-center gap-3 rounded-2xl border p-3 text-left transition-all {activeDj
										? 'border-white/35 bg-white/16 shadow-lg'
										: 'border-white/10 bg-white/6 hover:bg-white/12'}"
									disabled={playerStore.autoplayLoading}
									onclick={() => void playerStore.setGuestDj(dj.id)}
								>
									<div
										class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl {activeDj
											? 'text-slate-950'
											: 'bg-white/10 text-white/75'}"
										style={activeDj ? 'background: rgb(var(--plexamp-accent, 56 189 248));' : ''}
									>
										{#if dj.id === 'stretch'}
											<InfinityIcon class="h-4 w-4" />
										{:else}
											<Radio class="h-4 w-4" />
										{/if}
									</div>
									<div class="min-w-0">
										<p class="truncate text-sm font-semibold">{dj.title}</p>
										<p class="truncate text-[11px] text-white/60">{dj.subtitle}</p>
									</div>
								</button>
							{/each}
						</div>
					</div>

					<!-- Plexamp Stations Quick Launch + Sonic Studio -->
					<div
						class="rounded-3xl border border-white/15 bg-black/30 p-5 backdrop-blur-xl space-y-3"
					>
						<div class="flex items-center justify-between gap-2">
							<h4 class="text-xs font-bold uppercase tracking-widest text-white/65">
								Plexamp Stations &amp; Sonic Adventure
							</h4>
							<a
								href="/studio"
								onclick={handleClose}
								class="btn btn-xs btn-ghost rounded-full border border-white/15 gap-1 text-white/85 hover:bg-white/10"
							>
								<Route class="h-3 w-3" />
								Open Studio
							</a>
						</div>
						<div class="flex flex-wrap gap-2">
							{#each [{ id: 'time_travel', label: 'Time Travel Radio' }, { id: 'deep_cuts', label: 'Deep Cuts Radio' }, { id: 'random_album', label: 'Random Album Radio' }, { id: 'top_rated', label: 'Top Rated Radio' }, { id: 'library_radio', label: 'Library Radio' }] as st (st.id)}
								<button
									type="button"
									class="btn btn-sm rounded-full btn-ghost border border-white/15 bg-white/5 text-white/85 hover:bg-white/15"
									disabled={playerStore.autoplayLoading}
									onclick={() => void playerStore.playPlexampStation(st.id)}
								>
									<Radio
										class="h-3.5 w-3.5"
										style="color: rgb(var(--plexamp-accent, 56 189 248));"
									/>
									<span>{st.label}</span>
								</button>
							{/each}
						</div>
					</div>

					<!-- Plexamp Pro: Sonically Similar Tracks -->
					<div
						class="rounded-3xl border border-white/15 bg-black/30 p-5 backdrop-blur-xl space-y-3"
					>
						<div class="flex items-center justify-between gap-2">
							<h4 class="text-xs font-bold uppercase tracking-widest text-white/65">
								Sonically Similar Tracks
							</h4>
							{#if loadingSimilar}
								<span class="loading loading-spinner loading-xs text-primary"></span>
							{/if}
						</div>
						{#if similarTracks.length > 0}
							<div class="divide-y divide-white/[0.06] max-h-56 overflow-y-auto">
								{#each similarTracks as sim (sim.trackSourceId)}
									<div class="flex items-center justify-between gap-2 py-2">
										<button
											type="button"
											class="min-w-0 flex-1 text-left hover:text-primary transition-colors"
											onclick={() => playerStore.playQueue([sim], 0, false)}
										>
											<p class="truncate text-xs font-semibold text-white">{sim.trackName}</p>
											<p class="truncate text-[11px] text-white/60">
												{sim.artistName} · {sim.albumName}
											</p>
										</button>
										<button
											type="button"
											class="btn btn-ghost btn-xs rounded-full border border-white/15 text-[10px]"
											onclick={() => playerStore.playNext(sim)}
										>
											Play Next
										</button>
									</div>
								{/each}
							</div>
						{:else if !loadingSimilar}
							<p class="text-xs text-white/55">
								Add more albums with genres to discover sonically similar neighbors.
							</p>
						{/if}
					</div>

					<!-- Genre Radio Stations -->
					{#if genres.length > 0}
						<div class="rounded-3xl border border-white/15 bg-black/30 p-5 backdrop-blur-xl">
							<div class="mb-3 flex items-center justify-between">
								<h4 class="text-xs font-bold uppercase tracking-widest text-white/65">
									Genre Stations
								</h4>
								{#if playerStore.autoplayLoading}
									<span class="loading loading-spinner loading-xs text-accent"></span>
								{/if}
							</div>
							<div class="flex flex-wrap gap-2">
								{#each genres as g (g.name)}
									{@const active =
										playerStore.autoplayEnabled &&
										playerStore.autoplayGenre?.toLowerCase() === g.name.toLowerCase()}
									<button
										type="button"
										class="btn btn-sm rounded-full border transition-all {active
											? 'border-transparent text-slate-950 font-semibold'
											: 'btn-ghost border-white/15 bg-white/5 text-white/85 hover:bg-white/15'}"
										style={active ? `background: rgb(var(--plexamp-accent, 56 189 248));` : ''}
										disabled={playerStore.autoplayLoading}
										onclick={() => void playerStore.setAutoplayGenre(g.name)}
									>
										<span>{g.name}</span>
										<span class="text-[10px] opacity-65">{g.track_count}</span>
									</button>
								{/each}
							</div>
						</div>
					{/if}
				</div>
			{/if}
		</div>

		<!-- Compact Mini-Transport Footer when viewing Queue / Lyrics / Radio tabs -->
		{#if activeTab !== 'player'}
			<div
				class="mx-auto w-full max-w-5xl shrink-0 border-t border-white/10 bg-black/35 px-4 py-2.5 backdrop-blur-xl sm:px-6"
			>
				<div class="flex items-center justify-between gap-3">
					<button
						type="button"
						class="flex min-w-0 flex-1 items-center gap-3 text-left"
						onclick={() => (activeTab = 'player')}
					>
						{#if coverUrl && !coverError}
							<img
								src={coverUrl}
								alt=""
								class="h-10 w-10 shrink-0 rounded-lg object-cover ring-1 ring-white/15"
							/>
						{/if}
						<div class="min-w-0">
							<p class="truncate text-sm font-semibold">{np.trackName || np.albumName}</p>
							<p class="truncate text-xs text-white/60">{np.artistName}</p>
						</div>
					</button>
					<div class="flex items-center gap-1">
						<button
							type="button"
							class="btn btn-ghost btn-sm btn-circle text-white"
							disabled={!playerStore.hasPrevious}
							onclick={() => playerStore.previousTrack()}
							aria-label="Previous track"
						>
							<SkipBack class="h-4 w-4 fill-current" />
						</button>
						<button
							type="button"
							class="flex h-10 w-10 items-center justify-center rounded-full text-slate-950"
							style="background: rgb(var(--plexamp-accent, 56 189 248));"
							onclick={() => playerStore.togglePlay()}
							aria-label={playerStore.isPlaying ? 'Pause' : 'Play'}
						>
							{#if playerStore.isPlaying}
								<Pause class="h-4 w-4 fill-current" />
							{:else}
								<Play class="h-4 w-4 ml-0.5 fill-current" />
							{/if}
						</button>
						<button
							type="button"
							class="btn btn-ghost btn-sm btn-circle text-white"
							disabled={!playerStore.hasNext}
							onclick={() => playerStore.nextTrack()}
							aria-label="Next track"
						>
							<SkipForward class="h-4 w-4 fill-current" />
						</button>
					</div>
				</div>
			</div>
		{/if}
	</div>
{/if}

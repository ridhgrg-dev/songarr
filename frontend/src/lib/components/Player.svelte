<script lang="ts">
	import { playerStore } from '$lib/stores/player.svelte';
	import { eqStore } from '$lib/stores/eq.svelte';
	import { playbackSettings } from '$lib/stores/playbackSettings.svelte';
	import { albumTheme } from '$lib/stores/albumTheme.svelte';
	import { favoritesStore } from '$lib/stores/favorites.svelte';
	import { isAudioEngineSupported } from '$lib/player/audioElement';
	import { scrobbleManager } from '$lib/stores/scrobble.svelte';
	import YouTubePlayer from '$lib/components/YouTubePlayer.svelte';
	import QueueDrawer from '$lib/components/QueueDrawer.svelte';
	import EqPanel from '$lib/components/EqPanel.svelte';
	import LyricsPanel from '$lib/components/LyricsPanel.svelte';
	import NowPlayingModal from '$lib/components/NowPlayingModal.svelte';
	import AudioQualityBadge from '$lib/components/AudioQualityBadge.svelte';
	import WaveformScrubber from '$lib/components/WaveformScrubber.svelte';
	import { getCoverUrl } from '$lib/utils/errorHandling';
	import { getLyricsQuery } from '$lib/queries/lyrics/LyricsQuery.svelte';
	import {
		X,
		Disc3,
		Heart,
		Shuffle,
		SkipBack,
		AlertCircle,
		Pause,
		Play,
		SkipForward,
		Repeat,
		Repeat1,
		Infinity as InfinityIcon,
		Maximize2,
		Volume1,
		Volume2,
		VolumeX,
		ExternalLink,
		Check,
		CircleX,
		ListMusic,
		SlidersHorizontal,
		Music2
	} from 'lucide-svelte';

	let coverImgError = $state(false);
	let lastCoverKey = '';
	let eqPanelOpen = $state(false);
	let queueDrawerOpen = $state(false);
	let nowPlayingOpen = $state(false);
	let nowPlayingInitialTab = $state<'player' | 'queue' | 'lyrics' | 'radio'>('player');
	let lyricsPanelOpen = $state(false);

	const lyricsQuery = getLyricsQuery(() => playerStore.nowPlaying);

	const supportsLyrics = $derived(lyricsQuery.isSuccess && lyricsQuery.data !== null);

	const isCurrentLoved = $derived(
		favoritesStore.isLoved(
			playerStore.nowPlaying?.sourceType,
			playerStore.nowPlaying?.trackSourceId
		)
	);

	$effect(() => {
		void playerStore.nowPlaying;
		lyricsPanelOpen = false;
	});

	function openNowPlaying(tab: 'player' | 'queue' | 'lyrics' | 'radio' = 'player'): void {
		nowPlayingInitialTab = tab;
		nowPlayingOpen = true;
	}

	function toggleLyrics() {
		lyricsPanelOpen = !lyricsPanelOpen;
	}

	function formatTime(seconds: number): string {
		if (!seconds || isNaN(seconds)) return '0:00';
		const mins = Math.floor(seconds / 60);
		const secs = Math.floor(seconds % 60);
		return `${mins}:${secs.toString().padStart(2, '0')}`;
	}

	function handleVolume(e: Event): void {
		const target = e.target as HTMLInputElement;
		playerStore.setVolume(Number(target.value));
	}

	function handlePlayerKeydown(e: KeyboardEvent): void {
		if (!playerStore.isPlayerVisible || !playerStore.nowPlaying) return;
		if (e.metaKey || e.ctrlKey || e.altKey) return;
		const target = e.target as HTMLElement | null;
		const tag = target?.tagName;
		if (
			tag === 'INPUT' ||
			tag === 'TEXTAREA' ||
			tag === 'SELECT' ||
			tag === 'BUTTON' ||
			tag === 'A' ||
			target?.isContentEditable
		) {
			return;
		}
		const lower = e.key.toLowerCase();
		if (e.code === 'Space') {
			e.preventDefault();
			playerStore.togglePlay();
		} else if (e.key === 'ArrowRight' && e.shiftKey) {
			e.preventDefault();
			playerStore.nextTrack();
		} else if (e.key === 'ArrowLeft' && e.shiftKey) {
			e.preventDefault();
			playerStore.previousTrack();
		} else if (e.key === 'ArrowRight' && playerStore.isSeekable) {
			e.preventDefault();
			playerStore.seekRelative(5);
		} else if (e.key === 'ArrowLeft' && playerStore.isSeekable) {
			e.preventDefault();
			playerStore.seekRelative(-5);
		} else if (e.key === 'ArrowUp' && e.shiftKey) {
			e.preventDefault();
			playerStore.setVolume(Math.min(100, playerStore.volume + 5));
		} else if (e.key === 'ArrowDown' && e.shiftKey) {
			e.preventDefault();
			playerStore.setVolume(Math.max(0, playerStore.volume - 5));
		} else if (lower === 'm') {
			e.preventDefault();
			playerStore.toggleMute();
		} else if (lower === 'r') {
			e.preventDefault();
			playerStore.cycleRepeatMode();
		} else if (lower === 's' && playerStore.hasQueue) {
			e.preventDefault();
			playerStore.toggleShuffle();
		} else if (lower === 'h') {
			e.preventDefault();
			favoritesStore.toggleNowPlaying(playerStore.nowPlaying, playerStore.currentQueueItem);
		} else if (lower === 'f') {
			e.preventDefault();
			nowPlayingOpen = !nowPlayingOpen;
			nowPlayingInitialTab = 'player';
		} else if (lower === 'q') {
			e.preventDefault();
			queueDrawerOpen = !queueDrawerOpen;
		} else if (lower === 'l' && supportsLyrics) {
			e.preventDefault();
			toggleLyrics();
		} else if (lower === 'e' && playerStore.nowPlaying?.sourceType !== 'youtube') {
			e.preventDefault();
			eqPanelOpen = !eqPanelOpen;
		}
	}

	const repeatTooltip = $derived(
		playerStore.repeatMode === 'off'
			? 'Repeat: Off'
			: playerStore.repeatMode === 'all'
				? 'Repeat: Queue'
				: 'Repeat: Track'
	);

	const MBID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

	function isAlbumLinkable(id: string | undefined): boolean {
		return !!id && MBID_RE.test(id);
	}

	function openInYouTube(): void {
		const trackSourceId = playerStore.nowPlaying?.trackSourceId;
		if (trackSourceId) {
			window.open(
				`https://www.youtube.com/watch?v=${encodeURIComponent(trackSourceId)}`,
				'_blank',
				'noopener,noreferrer'
			);
		}
	}

	const nowPlayingCoverUrl = $derived.by(() => {
		const np = playerStore.nowPlaying;
		if (!np) return null;
		return getCoverUrl(np.coverUrl, np.albumId);
	});

	const waveformSeed = $derived.by(() => {
		const np = playerStore.nowPlaying;
		return np
			? `${np.albumId}:${np.trackSourceId ?? ''}:${np.trackName ?? np.albumName}`
			: 'songarr';
	});

	$effect(() => {
		const np = playerStore.nowPlaying;
		if (!np) return;
		const key = `${np.albumId}:${np.coverUrl ?? ''}`;
		if (key !== lastCoverKey) {
			lastCoverKey = key;
			coverImgError = false;
		}
	});

	$effect(() => {
		const np = playerStore.nowPlaying;
		const visible = playerStore.isPlayerVisible;
		const enabled = playbackSettings.ultraBlurEnabled;
		if (!visible || !np) {
			albumTheme.reset();
			return;
		}
		const seed = `${np.albumId}:${np.albumName}:${np.artistName}`;
		void albumTheme.updateForTrack(nowPlayingCoverUrl, seed, enabled);
	});
</script>

<svelte:window onkeydown={handlePlayerKeydown} />

{#if playerStore.isPlayerVisible && playerStore.nowPlaying}
	<div
		class="musicseerr-player-bar plexamp-player-bar fixed z-50 transition-transform duration-300"
	>
		<!-- Exact Plexamp v4 edge-to-edge 2px hairline progress bar -->
		<div
			class="pointer-events-none absolute top-0 inset-x-0 h-[2px] overflow-hidden bg-white/10"
			aria-hidden="true"
		>
			<div
				class="h-full transition-[width] duration-200 ease-linear"
				style="
					width: {playerStore.duration > 0
					? Math.min(100, Math.max(0, (playerStore.progress / playerStore.duration) * 100))
					: 0}%;
					background: rgb(var(--plexamp-accent, 229 160 13));
				"
			></div>
		</div>

		<div
			class="musicseerr-player-inner flex items-center gap-2.5 px-3 sm:gap-4 sm:px-5 max-w-screen-2xl mx-auto"
		>
			<!-- Track Art, Title/Artist & Heart (tap opens full-screen Now Playing) -->
			<div class="flex min-w-0 flex-1 items-center gap-2.5 sm:gap-3 lg:w-[28%] lg:flex-none">
				<button
					type="button"
					class="relative group shrink-0 rounded-md focus:outline-none focus:ring-2 focus:ring-primary"
					onclick={() => openNowPlaying('player')}
					aria-label="Expand Now Playing"
				>
					{#if nowPlayingCoverUrl && !coverImgError}
						<img
							src={nowPlayingCoverUrl}
							alt={playerStore.nowPlaying.albumName}
							class="w-10 h-10 sm:w-12 sm:h-12 rounded-md shadow-md ring-1 ring-white/10 object-cover transition-transform duration-200 group-hover:scale-105"
							onerror={() => {
								coverImgError = true;
							}}
						/>
					{:else}
						<div
							class="w-10 h-10 sm:w-12 sm:h-12 rounded-md shadow-md bg-[#1a1a22] flex items-center justify-center ring-1 ring-white/10"
						>
							<Disc3 class="h-5 w-5 text-white/25" />
						</div>
					{/if}
					<span
						class="absolute inset-0 hidden sm:flex items-center justify-center rounded-md bg-black/45 opacity-0 transition-opacity group-hover:opacity-100"
					>
						<Maximize2 class="h-3.5 w-3.5 text-white" />
					</span>
				</button>

				<div class="min-w-0 flex-1">
					<div class="flex items-center gap-1.5">
						<button
							type="button"
							class="min-w-0 truncate text-left text-[13px] sm:text-sm font-semibold text-white hover:underline cursor-pointer"
							onclick={() => openNowPlaying('player')}
							aria-label="Open Now Playing for {playerStore.nowPlaying.trackName ||
								playerStore.nowPlaying.albumName}"
						>
							{playerStore.nowPlaying.trackName || playerStore.nowPlaying.albumName}
						</button>

						{#if playerStore.nowPlaying.sourceType !== 'youtube'}
							<button
								type="button"
								class="hidden sm:inline-flex btn btn-ghost btn-xs btn-circle shrink-0 transition-transform active:scale-90 {isCurrentLoved
									? 'text-rose-400'
									: 'text-white/45 hover:text-white'}"
								onclick={() =>
									favoritesStore.toggleNowPlaying(
										playerStore.nowPlaying,
										playerStore.currentQueueItem
									)}
								aria-label={isCurrentLoved ? 'Remove from Loved Tracks' : 'Add to Loved Tracks'}
								title="Love track (H)"
							>
								<Heart class="h-3.5 w-3.5 {isCurrentLoved ? 'fill-current' : ''}" />
							</button>
						{/if}
					</div>

					<button
						type="button"
						class="block w-full truncate text-left text-xs text-white/60 sm:hidden"
						onclick={() => openNowPlaying('player')}
					>
						{playerStore.nowPlaying.artistName}
					</button>

					<p class="hidden sm:block text-xs text-white/60 truncate">
						{#if playerStore.nowPlaying.artistId}
							<a
								href="/artist/{playerStore.nowPlaying.artistId}"
								class="hover:text-white hover:underline">{playerStore.nowPlaying.artistName}</a
							>
						{:else}
							{playerStore.nowPlaying.artistName}
						{/if}
						{#if playerStore.nowPlaying.albumName && playerStore.nowPlaying.trackName}
							<span class="opacity-45"> · </span>
							{#if isAlbumLinkable(playerStore.nowPlaying.albumId)}
								<a
									href="/album/{playerStore.nowPlaying.albumId}"
									class="hover:text-white hover:underline">{playerStore.nowPlaying.albumName}</a
								>
							{:else}
								{playerStore.nowPlaying.albumName}
							{/if}
						{/if}
					</p>

					<div class="mt-0.5 hidden md:flex items-center gap-1.5">
						{#if playerStore.nowPlaying.format}
							<AudioQualityBadge codec={playerStore.nowPlaying.format} compact />
						{/if}
						{#if playbackSettings.playbackRate !== 1 && playerStore.nowPlaying.sourceType !== 'youtube'}
							<span class="badge badge-xs badge-ghost font-mono text-[10px]">
								{playbackSettings.playbackRate}x
							</span>
						{/if}
						{#if playerStore.playbackState === 'error'}
							<span class="text-xs text-error truncate">Track unavailable</span>
						{/if}
					</div>
				</div>
			</div>

			<!-- Center Transport + 60fps Waveform Scrubber (Mobile: Plexamp Play/Pause + Next) -->
			<div class="flex shrink-0 flex-col items-center justify-center gap-0.5 sm:flex-1">
				<div class="flex items-center gap-0.5 sm:gap-2.5">
					{#if playerStore.hasQueue}
						<button
							type="button"
							class="btn btn-ghost btn-sm btn-circle hidden sm:inline-flex"
							style={playerStore.shuffleEnabled
								? 'color: rgb(var(--plexamp-accent, 229 160 13));'
								: ''}
							class:opacity-50={!playerStore.shuffleEnabled}
							onclick={() => playerStore.toggleShuffle()}
							aria-label="Toggle shuffle"
						>
							<Shuffle class="h-4 w-4" />
						</button>
					{/if}

					<button
						type="button"
						class="hidden sm:inline-flex btn btn-ghost btn-sm btn-circle text-white"
						class:opacity-30={!playerStore.hasPrevious}
						class:cursor-not-allowed={!playerStore.hasPrevious}
						disabled={!playerStore.hasPrevious}
						onclick={() => playerStore.previousTrack()}
						aria-label="Previous"
					>
						<SkipBack class="h-4 w-4 fill-current" />
					</button>

					<!-- Mobile: clean borderless white Play/Pause glyph; Desktop: solid white/accent circle -->
					<button
						type="button"
						class="flex items-center justify-center rounded-full w-10 h-10 sm:w-9 sm:h-9 text-white sm:text-[#0d0d11] sm:bg-white transition-transform active:scale-90 hover:scale-105"
						onclick={() =>
							playerStore.playbackState === 'error' ? playerStore.stop() : playerStore.togglePlay()}
						aria-label={playerStore.playbackState === 'error'
							? 'Close'
							: playerStore.isPlaying
								? 'Pause'
								: 'Play'}
					>
						{#if playerStore.playbackState === 'error'}
							<AlertCircle class="h-5 w-5 text-error" />
						{:else if playerStore.isBuffering}
							<span class="loading loading-spinner loading-sm"></span>
						{:else if playerStore.isPlaying}
							<Pause class="h-5 w-5 sm:h-4 sm:w-4 fill-current" />
						{:else}
							<Play class="h-5 w-5 sm:h-4 sm:w-4 ml-0.5 fill-current" />
						{/if}
					</button>

					<button
						type="button"
						class="btn btn-ghost btn-sm btn-circle min-h-10 min-w-10 sm:min-h-0 sm:min-w-0 text-white"
						class:opacity-30={!playerStore.hasNext}
						class:cursor-not-allowed={!playerStore.hasNext}
						disabled={!playerStore.hasNext}
						onclick={() => playerStore.nextTrack()}
						aria-label="Next"
					>
						<SkipForward class="h-4 w-4 fill-current" />
					</button>

					{#if playerStore.hasQueue}
						<div class="tooltip tooltip-top hidden sm:inline-flex" data-tip={repeatTooltip}>
							<button
								type="button"
								class="btn btn-ghost btn-sm btn-circle"
								style={playerStore.repeatMode !== 'off'
									? 'color: rgb(var(--plexamp-accent, 229 160 13));'
									: ''}
								class:opacity-50={playerStore.repeatMode === 'off'}
								onclick={() => playerStore.cycleRepeatMode()}
								aria-label={repeatTooltip}
							>
								{#if playerStore.repeatMode === 'one'}
									<Repeat1 class="h-4 w-4" />
								{:else}
									<Repeat class="h-4 w-4" />
								{/if}
							</button>
						</div>
					{/if}
				</div>

				<div class="hidden sm:flex items-center gap-2 w-full max-w-lg">
					<span class="text-[11px] text-white/55 w-9 text-right tabular-nums"
						>{formatTime(playerStore.progress)}</span
					>
					<div class="flex-1 min-w-0">
						<WaveformScrubber
							progress={playerStore.progress}
							duration={playerStore.duration}
							seed={waveformSeed}
							seekable={playerStore.isSeekable}
							isPlaying={playerStore.isPlaying}
							compact
							onseek={(s) => playerStore.seekTo(s)}
						/>
					</div>
					<span class="text-[11px] text-white/55 w-9 tabular-nums"
						>{formatTime(playerStore.duration)}</span
					>
				</div>
			</div>

			<!-- Right Utility Controls (Desktop) -->
			<div class="hidden md:flex items-center gap-1 lg:gap-1.5 lg:w-[28%] justify-end">
				{#if playerStore.nowPlaying.sourceType !== 'youtube'}
					<div
						class="tooltip tooltip-left"
						data-tip={playerStore.autoplayEnabled
							? `DJ / Radio: ${playerStore.autoplayLabel}`
							: 'Continuous radio off'}
					>
						<button
							type="button"
							class="btn btn-ghost btn-sm btn-circle"
							style={playerStore.autoplayEnabled
								? 'color: rgb(var(--plexamp-accent, 229 160 13));'
								: ''}
							class:opacity-50={!playerStore.autoplayEnabled}
							onclick={() => playerStore.toggleAutoplay()}
							aria-label="Toggle continuous playback"
						>
							<InfinityIcon class="h-4 w-4" />
						</button>
					</div>
				{/if}

				<div class="tooltip tooltip-left" data-tip="Up Next Queue (Q)">
					<button
						class="btn btn-ghost btn-sm btn-circle relative"
						style={queueDrawerOpen ? 'color: rgb(var(--plexamp-accent, 229 160 13));' : ''}
						onclick={() => (queueDrawerOpen = !queueDrawerOpen)}
						aria-label="Toggle queue"
					>
						<ListMusic class="h-4 w-4" />
						{#if playerStore.upcomingQueueLength > 0}
							<span
								class="inline-flex items-center justify-center min-w-4 h-4 px-1 rounded-full text-[9px] font-bold text-[#0d0d11] absolute -top-0.5 -right-0.5"
								style="background: rgb(var(--plexamp-accent, 229 160 13));"
								>{playerStore.upcomingQueueLength}</span
							>
						{/if}
					</button>
				</div>

				{#if supportsLyrics}
					<div class="tooltip tooltip-left" data-tip="Lyrics (L)">
						<button
							class="btn btn-ghost btn-sm btn-circle"
							style={lyricsPanelOpen ? 'color: rgb(var(--plexamp-accent, 229 160 13));' : ''}
							onclick={toggleLyrics}
							aria-label="Toggle lyrics"
						>
							<Music2 class="h-4 w-4" />
						</button>
					</div>
				{/if}

				<div
					class="tooltip tooltip-left"
					data-tip={!isAudioEngineSupported()
						? 'EQ disabled on iOS for lock-screen playback'
						: playerStore.nowPlaying?.sourceType === 'youtube'
							? 'EQ unavailable for YouTube'
							: 'Equalizer & Audio FX (E)'}
				>
					<button
						class="btn btn-ghost btn-sm btn-circle"
						style={eqStore.enabled &&
						isAudioEngineSupported() &&
						playerStore.nowPlaying?.sourceType !== 'youtube'
							? 'color: rgb(var(--plexamp-accent, 229 160 13));'
							: ''}
						class:opacity-30={!isAudioEngineSupported() ||
							playerStore.nowPlaying?.sourceType === 'youtube'}
						onclick={() => (eqPanelOpen = !eqPanelOpen)}
						aria-label="Toggle equalizer"
					>
						<SlidersHorizontal class="h-4 w-4" />
					</button>
				</div>

				<div class="hidden lg:flex items-center gap-1.5">
					<button
						type="button"
						class="btn btn-ghost btn-xs btn-circle"
						onclick={() => playerStore.toggleMute()}
						aria-label={playerStore.isMuted ? 'Unmute' : 'Mute'}
					>
						{#if playerStore.isMuted}
							<VolumeX class="h-4 w-4 text-error" />
						{:else if playerStore.volume < 50}
							<Volume1 class="h-4 w-4 opacity-70" />
						{:else}
							<Volume2 class="h-4 w-4 opacity-70" />
						{/if}
					</button>
					<input
						type="range"
						class="range range-xs w-20"
						min="0"
						max="100"
						value={playerStore.volume}
						oninput={handleVolume}
						aria-label="Volume"
					/>
				</div>

				{#if scrobbleManager.enabled && scrobbleManager.status !== 'idle'}
					<div class="tooltip tooltip-left" data-tip={scrobbleManager.tooltip}>
						{#if scrobbleManager.status === 'scrobbled'}
							<Check class="h-4 w-4 text-success" />
						{:else if scrobbleManager.status === 'error'}
							<CircleX class="h-4 w-4 text-error" />
						{/if}
					</div>
				{/if}

				{#if playerStore.nowPlaying.sourceType === 'youtube'}
					<div class="tooltip tooltip-left" data-tip="Open in YouTube">
						<button
							class="btn btn-ghost btn-sm btn-circle"
							onclick={openInYouTube}
							aria-label="Open in YouTube"
						>
							<ExternalLink class="h-4 w-4" />
						</button>
					</div>
				{/if}

				<button
					type="button"
					class="btn btn-ghost btn-xs btn-circle opacity-45 hover:opacity-100"
					onclick={() => playerStore.stop()}
					aria-label="Close player"
					title="Stop & close player"
				>
					<X class="h-3.5 w-3.5" />
				</button>
			</div>

			{#if playerStore.nowPlaying.sourceType === 'youtube'}
				<div
					class="fixed -left-[9999px] w-[120px] h-[68px] opacity-0 pointer-events-none md:static md:opacity-100 md:pointer-events-auto shrink-0"
				>
					<YouTubePlayer />
				</div>
			{/if}
		</div>
	</div>

	<QueueDrawer bind:open={queueDrawerOpen} onclose={() => (queueDrawerOpen = false)} />
	<EqPanel bind:open={eqPanelOpen} onclose={() => (eqPanelOpen = false)} />
	<NowPlayingModal
		bind:open={nowPlayingOpen}
		initialTab={nowPlayingInitialTab}
		{supportsLyrics}
		lyricsText={lyricsQuery.data?.text ?? ''}
		lyricsLines={lyricsQuery.data?.lines ?? []}
		lyricsSynced={lyricsQuery.data?.is_synced ?? false}
		lyricsLoading={lyricsQuery.isFetching}
		lyricsError={lyricsQuery.isError}
		onclose={() => (nowPlayingOpen = false)}
		onopenEq={() => (eqPanelOpen = true)}
	/>
	<LyricsPanel
		bind:open={lyricsPanelOpen}
		lyricsText={lyricsQuery.data?.text ?? ''}
		lines={lyricsQuery.data?.lines ?? []}
		isSynced={lyricsQuery.data?.is_synced ?? false}
		isLoading={lyricsQuery.isFetching}
		hasError={lyricsQuery.isError}
		currentTime={playerStore.progress}
		trackName={playerStore.nowPlaying?.trackName ?? ''}
		artistName={playerStore.nowPlaying?.artistName ?? ''}
		onclose={() => (lyricsPanelOpen = false)}
	/>
{/if}

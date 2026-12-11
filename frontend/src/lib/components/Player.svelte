<script lang="ts">
	import { playerStore } from '$lib/stores/player.svelte';
	import { eqStore } from '$lib/stores/eq.svelte';
	import { isAudioEngineSupported } from '$lib/player/audioElement';
	import { scrobbleManager } from '$lib/stores/scrobble.svelte';
	import YouTubePlayer from '$lib/components/YouTubePlayer.svelte';
	import JellyfinIcon from '$lib/components/JellyfinIcon.svelte';
	import NavidromeIcon from '$lib/components/NavidromeIcon.svelte';
	import PlexIcon from '$lib/components/PlexIcon.svelte';
	import QueueDrawer from '$lib/components/QueueDrawer.svelte';
	import EqPanel from '$lib/components/EqPanel.svelte';
	import LyricsPanel from '$lib/components/LyricsPanel.svelte';
	import NowPlayingModal from '$lib/components/NowPlayingModal.svelte';
	import AudioQualityBadge from '$lib/components/AudioQualityBadge.svelte';
	import NowPlayingIndicator from '$lib/components/NowPlayingIndicator.svelte';
	import { getCoverUrl } from '$lib/utils/errorHandling';
	import { getLyricsQuery } from '$lib/queries/lyrics/LyricsQuery.svelte';
	import {
		X,
		Music,
		Disc3,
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
		Moon,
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
	let sleepMenuOpen = $state(false);
	let sleepMenuEl = $state<HTMLDivElement | null>(null);

	$effect(() => {
		if (!sleepMenuOpen) return;
		const onPointerDown = (e: PointerEvent) => {
			if (sleepMenuEl && !sleepMenuEl.contains(e.target as Node)) {
				sleepMenuOpen = false;
			}
		};
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === 'Escape') {
				sleepMenuOpen = false;
			}
		};
		document.addEventListener('pointerdown', onPointerDown);
		document.addEventListener('keydown', onKeyDown);
		return () => {
			document.removeEventListener('pointerdown', onPointerDown);
			document.removeEventListener('keydown', onKeyDown);
		};
	});

	let lyricsPanelOpen = $state(false);

	const lyricsQuery = getLyricsQuery(() => playerStore.nowPlaying);

	const supportsLyrics = $derived(lyricsQuery.isSuccess && lyricsQuery.data !== null);

	$effect(() => {
		void playerStore.nowPlaying;
		lyricsPanelOpen = false;
	});

	function toggleLyrics() {
		lyricsPanelOpen = !lyricsPanelOpen;
	}

	function formatTime(seconds: number): string {
		if (!seconds || isNaN(seconds)) return '0:00';
		const mins = Math.floor(seconds / 60);
		const secs = Math.floor(seconds % 60);
		return `${mins}:${secs.toString().padStart(2, '0')}`;
	}

	function handleSeek(e: Event): void {
		const target = e.target as HTMLInputElement;
		playerStore.seekTo(Number(target.value));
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
			playerStore.seekTo(Math.min(playerStore.duration || 0, playerStore.progress + 5));
		} else if (e.key === 'ArrowLeft' && playerStore.isSeekable) {
			e.preventDefault();
			playerStore.seekTo(Math.max(0, playerStore.progress - 5));
		} else if (e.key.toLowerCase() === 'm') {
			e.preventDefault();
			playerStore.toggleMute();
		} else if (e.key.toLowerCase() === 'r') {
			e.preventDefault();
			playerStore.cycleRepeatMode();
		} else if (e.key.toLowerCase() === 's' && playerStore.hasQueue) {
			e.preventDefault();
			playerStore.toggleShuffle();
		}
	}

	function chooseSleepTimer(option: number | 'end-of-track' | null): void {
		playerStore.setSleepTimer(option);
		sleepMenuOpen = false;
	}

	const repeatTooltip = $derived(
		playerStore.repeatMode === 'off'
			? 'Repeat: Off'
			: playerStore.repeatMode === 'all'
				? 'Repeat: Queue'
				: 'Repeat: Track'
	);

	const sleepBadgeLabel = $derived(
		playerStore.sleepAtEndOfTrack
			? '1t'
			: playerStore.sleepTimerRemaining > 0
				? `${Math.ceil(playerStore.sleepTimerRemaining / 60)}m`
				: ''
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

	$effect(() => {
		const np = playerStore.nowPlaying;
		if (!np) return;
		const key = `${np.albumId}:${np.coverUrl ?? ''}`;
		if (key !== lastCoverKey) {
			lastCoverKey = key;
			coverImgError = false;
		}
	});
</script>

<svelte:window onkeydown={handlePlayerKeydown} />

{#if playerStore.isPlayerVisible && playerStore.nowPlaying}
	<div
		class="musicseerr-player-bar fixed z-50 transition-transform duration-300"
	>
		<div
			class="sm:hidden pointer-events-none absolute top-0 inset-x-4 h-[2px] overflow-hidden rounded-full bg-base-content/10"
			aria-hidden="true"
		>
			<div
				class="h-full bg-accent transition-[width] duration-200 ease-linear"
				style="width: {playerStore.duration > 0
					? Math.min(100, Math.max(0, (playerStore.progress / playerStore.duration) * 100))
					: 0}%"
			></div>
		</div>

		<button
			type="button"
			class="btn btn-ghost btn-xs btn-circle min-h-11 min-w-11 sm:min-h-0 sm:min-w-0 absolute top-0 right-0 sm:top-1.5 sm:right-1.5 opacity-70 hover:opacity-100"
			onclick={() => playerStore.stop()}
			aria-label="Close player"
		>
			<X class="h-3.5 w-3.5" />
		</button>

		<div
			class="musicseerr-player-inner flex items-center gap-2 px-3 pr-11 sm:gap-4 sm:px-4 sm:pr-10 max-w-screen-2xl mx-auto"
		>
			<div class="flex min-w-0 flex-1 items-center gap-2 sm:gap-3 lg:w-1/4 lg:flex-none">
				<button
					type="button"
					class="relative group shrink-0 rounded-lg focus:outline-none focus:ring-2 focus:ring-accent"
					onclick={() => (nowPlayingOpen = true)}
					aria-label="Expand Now Playing"
				>
					{#if nowPlayingCoverUrl && !coverImgError}
						<img
							src={nowPlayingCoverUrl}
							alt={playerStore.nowPlaying.albumName}
							class="w-12 h-12 sm:w-15 sm:h-15 rounded-lg shadow-lg ring-1 ring-base-content/10 object-cover"
							onerror={() => {
								coverImgError = true;
							}}
						/>
					{:else}
						<div
							class="w-12 h-12 sm:w-15 sm:h-15 rounded-lg shadow-lg bg-base-200 flex items-center justify-center"
						>
							<Disc3 class="h-6 w-6 text-base-content/20" />
						</div>
					{/if}
					<span
						class="absolute inset-0 flex items-center justify-center rounded-lg bg-black/45 opacity-0 transition-opacity group-hover:opacity-100"
					>
						<Maximize2 class="h-4 w-4 text-white" />
					</span>
				</button>
				{#if playerStore.isPlaying}
					<div class="hidden sm:block">
						<NowPlayingIndicator size="md" />
					</div>
				{/if}
				<div class="min-w-0 pr-1">
					{#if playerStore.nowPlaying.trackName}
						<button
							type="button"
							class="block max-w-full text-left text-sm font-semibold truncate hover:underline cursor-pointer"
							onclick={() => (nowPlayingOpen = true)}
							aria-label="Open Now Playing for {playerStore.nowPlaying.trackName}"
						>
							{playerStore.nowPlaying.trackName}
						</button>
						<p class="text-xs opacity-70 truncate">
							{#if isAlbumLinkable(playerStore.nowPlaying.albumId)}
								<a href="/album/{playerStore.nowPlaying.albumId}" class="hover:underline"
									>{playerStore.nowPlaying.albumName}</a
								>
							{:else}
								{playerStore.nowPlaying.albumName}
							{/if}
							-
							{#if playerStore.nowPlaying.artistId}
								<a href="/artist/{playerStore.nowPlaying.artistId}" class="hover:underline"
									>{playerStore.nowPlaying.artistName}</a
								>
							{:else}
								{playerStore.nowPlaying.artistName}
							{/if}
						</p>
					{:else}
						<p class="text-sm font-semibold truncate">
							{#if isAlbumLinkable(playerStore.nowPlaying.albumId)}
								<a href="/album/{playerStore.nowPlaying.albumId}" class="hover:underline"
									>{playerStore.nowPlaying.albumName}</a
								>
							{:else}
								{playerStore.nowPlaying.albumName}
							{/if}
						</p>
						<p class="text-xs opacity-70 truncate">
							{#if playerStore.nowPlaying.artistId}
								<a href="/artist/{playerStore.nowPlaying.artistId}" class="hover:underline"
									>{playerStore.nowPlaying.artistName}</a
								>
							{:else}
								{playerStore.nowPlaying.artistName}
							{/if}
						</p>
					{/if}
					{#if playerStore.hasQueue}
						<p class="text-xs opacity-65 truncate">
							Track {playerStore.currentTrackNumber} of {playerStore.queueLength}
						</p>
					{/if}
					{#if playerStore.nowPlaying.format}
						<AudioQualityBadge codec={playerStore.nowPlaying.format} compact />
					{/if}
					{#if playerStore.playbackState === 'error'}
						<p class="text-xs text-error truncate">This track isn't available right now.</p>
					{/if}
				</div>
			</div>

			<div class="flex shrink-0 flex-col items-center justify-center gap-1 sm:flex-1">
				<div class="flex items-center gap-1 sm:gap-3">
					{#if playerStore.hasQueue}
						<button
							type="button"
							class="btn btn-ghost btn-sm btn-circle hidden sm:inline-flex"
							class:text-accent={playerStore.shuffleEnabled}
							class:opacity-65={!playerStore.shuffleEnabled}
							onclick={() => playerStore.toggleShuffle()}
							aria-label="Toggle shuffle"
						>
							<Shuffle class="h-4 w-4" />
						</button>
					{/if}

					<button
						type="button"
						class="btn btn-ghost btn-sm btn-circle min-h-11 min-w-11 sm:min-h-0 sm:min-w-0"
						class:opacity-30={!playerStore.hasPrevious}
						class:cursor-not-allowed={!playerStore.hasPrevious}
						disabled={!playerStore.hasPrevious}
						onclick={() => playerStore.previousTrack()}
						aria-label="Previous"
					>
						<SkipBack class="h-4 w-4 fill-current" />
					</button>

					<button
						type="button"
						class="btn btn-circle btn-accent shadow-md w-11 h-11 sm:w-10 sm:h-10"
						onclick={() =>
							playerStore.playbackState === 'error' ? playerStore.stop() : playerStore.togglePlay()}
						aria-label={playerStore.playbackState === 'error'
							? 'Close'
							: playerStore.isPlaying
								? 'Pause'
								: 'Play'}
					>
						{#if playerStore.playbackState === 'error'}
							<AlertCircle class="h-5 w-5" />
						{:else if playerStore.isBuffering}
							<span class="loading loading-spinner loading-sm"></span>
						{:else if playerStore.isPlaying}
							<Pause class="h-5 w-5 fill-current" />
						{:else}
							<Play class="h-5 w-5 ml-0.5 fill-current" />
						{/if}
					</button>

					<button
						type="button"
						class="btn btn-ghost btn-sm btn-circle min-h-11 min-w-11 sm:min-h-0 sm:min-w-0"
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
								class:text-accent={playerStore.repeatMode !== 'off'}
								class:opacity-65={playerStore.repeatMode === 'off'}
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
					<span class="text-xs opacity-70 w-10 text-right tabular-nums"
						>{formatTime(playerStore.progress)}</span
					>
					<input
						type="range"
						class="range range-xs range-accent flex-1"
						class:opacity-50={!playerStore.isSeekable}
						class:cursor-not-allowed={!playerStore.isSeekable}
						min="0"
						max={playerStore.duration || 1}
						value={playerStore.progress}
						disabled={!playerStore.isSeekable}
						oninput={handleSeek}
						aria-label="Seek track position"
						aria-valuetext="{formatTime(playerStore.progress)} of {formatTime(playerStore.duration)}"
					/>
					<span class="text-xs opacity-70 w-10 tabular-nums"
						>{formatTime(playerStore.duration)}</span
					>
				</div>
				{#if !playerStore.isSeekable}
					<p class="hidden sm:block text-[10px] text-base-content/70">
						This stream doesn't support seeking.
					</p>
				{/if}
			</div>

			<div class="hidden md:flex items-center gap-2 lg:gap-4 lg:w-1/4 justify-end">
				{#if playerStore.nowPlaying.sourceType !== 'youtube'}
					<div
						class="tooltip tooltip-left"
						data-tip={playerStore.autoplayEnabled
							? `Continuous: ${playerStore.autoplayLabel}`
							: 'Continuous playback off'}
					>
						<button
							type="button"
							class="btn btn-ghost btn-sm btn-circle"
							class:text-accent={playerStore.autoplayEnabled}
							class:opacity-65={!playerStore.autoplayEnabled}
							onclick={() => playerStore.toggleAutoplay()}
							aria-label="Toggle continuous playback"
						>
							<InfinityIcon class="h-4 w-4" />
						</button>
					</div>
				{/if}

				<div class="relative" bind:this={sleepMenuEl}>
					<div
						class="tooltip tooltip-left"
						data-tip={playerStore.hasSleepTimer ? `Sleep timer (${sleepBadgeLabel})` : 'Sleep timer'}
					>
						<button
							type="button"
							class="btn btn-ghost btn-sm btn-circle relative"
							class:text-accent={playerStore.hasSleepTimer}
							class:opacity-70={!playerStore.hasSleepTimer}
							onclick={() => (sleepMenuOpen = !sleepMenuOpen)}
							aria-label="Sleep timer"
						>
							<Moon class="h-4 w-4" />
							{#if sleepBadgeLabel}
								<span class="badge badge-xs badge-accent absolute -top-1 -right-1 text-[9px] px-1">
									{sleepBadgeLabel}
								</span>
							{/if}
						</button>
					</div>
					{#if sleepMenuOpen}
						<div
							class="absolute bottom-11 right-0 z-[70] w-40 rounded-xl border border-base-content/10 bg-base-200 p-1.5 shadow-xl"
							role="menu"
						>
							<p class="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider opacity-70">
								Sleep Timer
							</p>
							{#each [
								{ label: 'Off', value: null },
								{ label: '15 minutes', value: 15 },
								{ label: '30 minutes', value: 30 },
								{ label: '45 minutes', value: 45 },
								{ label: '60 minutes', value: 60 },
								{ label: 'End of track', value: 'end-of-track' as const }
							] as opt (opt.label)}
								<button
									type="button"
									role="menuitem"
									class="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-xs hover:bg-base-300"
									onclick={() => chooseSleepTimer(opt.value)}
								>
									<span>{opt.label}</span>
								</button>
							{/each}
						</div>
					{/if}
				</div>

				<div class="tooltip tooltip-left" data-tip="Queue">
					<button
						class="btn btn-ghost btn-sm btn-circle relative"
						class:text-accent={queueDrawerOpen}
						onclick={() => (queueDrawerOpen = !queueDrawerOpen)}
						aria-label="Toggle queue"
					>
						<ListMusic class="h-4 w-4" />
						{#if playerStore.upcomingQueueLength > 0}
							<span class="badge badge-xs badge-accent absolute -top-1 -right-1"
								>{playerStore.upcomingQueueLength}</span
							>
						{/if}
					</button>
				</div>

				{#if supportsLyrics}
					<div class="tooltip tooltip-left" data-tip="Lyrics">
						<button
							class="btn btn-ghost btn-sm btn-circle"
							class:text-accent={lyricsPanelOpen}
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
							: 'Equalizer'}
				>
					<button
						class="btn btn-ghost btn-sm btn-circle"
						class:text-accent={eqStore.enabled &&
							isAudioEngineSupported() &&
							playerStore.nowPlaying?.sourceType !== 'youtube'}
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
						{:else}
							<span class="badge badge-info badge-sm gap-1 font-semibold">
								<span class="status status-md status-info"></span>
								<span class="hidden xl:inline">Tracking</span>
							</span>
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
				{:else if playerStore.nowPlaying.sourceType === 'jellyfin'}
					<div class="hidden md:flex items-center gap-2" style="color: rgb(var(--brand-jellyfin))">
						<JellyfinIcon class="h-5 w-5" />
						<span class="hidden xl:inline text-sm font-medium">Jellyfin</span>
					</div>
				{:else if playerStore.nowPlaying.sourceType === 'navidrome'}
					<div class="hidden md:flex items-center gap-2" style="color: rgb(var(--brand-navidrome))">
						<NavidromeIcon class="h-5 w-5" />
						<span class="hidden xl:inline text-sm font-medium">Navidrome</span>
					</div>
				{:else if playerStore.nowPlaying.sourceType === 'plex'}
					<div class="hidden md:flex items-center gap-2" style="color: rgb(var(--brand-plex))">
						<PlexIcon class="h-5 w-5" />
						<span class="hidden xl:inline text-sm font-medium">Plex</span>
					</div>
				{:else if playerStore.nowPlaying.sourceType === 'local'}
					<div
						class="hidden md:flex items-center gap-2"
						style="color: rgb(var(--brand-localfiles))"
					>
						<Music class="h-5 w-5" />
						<span class="hidden xl:inline text-sm font-medium"
							>Local{#if playerStore.currentQueueItem?.format}<span
									class="badge badge-xs badge-ghost ml-1 uppercase"
									>{playerStore.currentQueueItem.format}</span
								>{/if}</span
						>
					</div>
				{/if}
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
		{supportsLyrics}
		onclose={() => (nowPlayingOpen = false)}
		onopenQueue={() => (queueDrawerOpen = true)}
		onopenEq={() => (eqPanelOpen = true)}
		onopenLyrics={() => (lyricsPanelOpen = true)}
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

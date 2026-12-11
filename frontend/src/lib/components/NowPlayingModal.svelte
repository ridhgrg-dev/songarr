<script lang="ts">
	import { fade, scale } from 'svelte/transition';
	import { api } from '$lib/api/client';
	import { API } from '$lib/constants';
	import { playerStore } from '$lib/stores/player.svelte';
	import { eqStore } from '$lib/stores/eq.svelte';
	import { isAudioEngineSupported, isIOSDevice } from '$lib/player/audioElement';
	import { getCoverUrl } from '$lib/utils/errorHandling';
	import { openGlobalPlaylistModal } from '$lib/components/AddToPlaylistModal.svelte';
	import AudioQualityBadge from '$lib/components/AudioQualityBadge.svelte';
	import type { LocalGenreInfo } from '$lib/types';
	import {
		ChevronDown,
		Disc3,
		Infinity as InfinityIcon,
		ListMusic,
		ListPlus,
		Moon,
		Music2,
		Pause,
		Play,
		Radio,
		Repeat,
		Repeat1,
		Shuffle,
		SkipBack,
		SkipForward,
		SlidersHorizontal,
		Volume1,
		Volume2,
		VolumeX
	} from 'lucide-svelte';

	interface Props {
		open: boolean;
		supportsLyrics?: boolean;
		onclose: () => void;
		onopenQueue: () => void;
		onopenEq: () => void;
		onopenLyrics: () => void;
	}

	let {
		open = $bindable(),
		supportsLyrics = false,
		onclose,
		onopenQueue,
		onopenEq,
		onopenLyrics
	}: Props = $props();

	let genres = $state<LocalGenreInfo[]>([]);
	let genresLoaded = false;
	let coverError = $state(false);
	let lastCoverKey = '';
	let selectedSleepMinutes = $state<number | null>(null);

	const sleepOptions: Array<{ label: string; value: number | 'end-of-track' | null }> = [
		{ label: 'Off', value: null },
		{ label: '15m', value: 15 },
		{ label: '30m', value: 30 },
		{ label: '45m', value: 45 },
		{ label: '60m', value: 60 },
		{ label: 'End of track', value: 'end-of-track' }
	];

	$effect(() => {
		if (!playerStore.hasSleepTimer || playerStore.sleepAtEndOfTrack) {
			selectedSleepMinutes = null;
		}
	});

	function isSleepOptionActive(value: number | 'end-of-track' | null): boolean {
		if (value === null) return !playerStore.hasSleepTimer;
		if (value === 'end-of-track') return playerStore.sleepAtEndOfTrack;
		return (
			playerStore.hasSleepTimer &&
			!playerStore.sleepAtEndOfTrack &&
			selectedSleepMinutes === value
		);
	}

	function selectSleepOption(value: number | 'end-of-track' | null): void {
		selectedSleepMinutes = typeof value === 'number' ? value : null;
		playerStore.setSleepTimer(value);
	}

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
					.get<LocalGenreInfo[]>(API.local.genres(18))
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

	function handleClose() {
		open = false;
		onclose();
	}

	function handleKeydown(e: KeyboardEvent) {
		if (open && e.key === 'Escape') handleClose();
	}

	function formatTime(seconds: number): string {
		if (!seconds || isNaN(seconds)) return '0:00';
		const mins = Math.floor(seconds / 60);
		const secs = Math.floor(seconds % 60);
		return `${mins}:${secs.toString().padStart(2, '0')}`;
	}

	function formatSleepRemaining(seconds: number): string {
		const mins = Math.ceil(seconds / 60);
		return `${mins}m left`;
	}

	function handleSeek(e: Event): void {
		playerStore.seekTo(Number((e.target as HTMLInputElement).value));
	}

	function handleVolume(e: Event): void {
		playerStore.setVolume(Number((e.target as HTMLInputElement).value));
	}
</script>

<svelte:window onkeydown={handleKeydown} />

{#if open && playerStore.nowPlaying}
	{@const np = playerStore.nowPlaying}
	<div
		class="fixed inset-0 z-[58] flex flex-col overflow-y-auto bg-base-300/95 backdrop-blur-2xl"
		style="padding-top: var(--ms-safe-top); padding-bottom: var(--ms-safe-bottom);"
		role="dialog"
		aria-modal="true"
		aria-label="Now Playing"
		transition:fade={{ duration: 180 }}
	>
		{#if coverUrl && !coverError}
			<img
				src={coverUrl}
				alt=""
				aria-hidden="true"
				class="pointer-events-none fixed inset-0 -z-10 h-full w-full object-cover opacity-20 blur-3xl scale-110"
			/>
		{/if}

		<!-- Top bar -->
		<div class="mx-auto flex w-full max-w-4xl items-center justify-between px-5 pt-4 pb-2">
			<button
				type="button"
				class="btn btn-ghost btn-sm min-h-10 gap-1.5"
				onclick={handleClose}
				aria-label="Minimize Now Playing"
			>
				<ChevronDown class="h-5 w-5" />
				<span class="hidden sm:inline">Minimize</span>
			</button>

			<div class="text-center">
				<p class="text-[11px] font-semibold uppercase tracking-widest opacity-70">Now Playing</p>
				{#if playerStore.autoplayEnabled}
					<p class="text-xs text-accent font-medium flex items-center justify-center gap-1">
						<InfinityIcon class="h-3.5 w-3.5" />
						{playerStore.autoplayLabel}
					</p>
				{/if}
			</div>

			<div class="flex items-center gap-1">
				{#if playerStore.currentQueueItem}
					<button
						type="button"
						class="btn btn-ghost btn-sm btn-circle min-h-10 min-w-10"
						aria-label="Save track to playlist"
						onclick={() => {
							if (playerStore.currentQueueItem) {
								openGlobalPlaylistModal([playerStore.currentQueueItem]);
							}
						}}
					>
						<ListPlus class="h-4 w-4" />
					</button>
				{/if}
				<button
					type="button"
					class="btn btn-ghost btn-sm btn-circle min-h-10 min-w-10"
					aria-label="Open queue"
					onclick={() => {
						handleClose();
						onopenQueue();
					}}
				>
					<ListMusic class="h-4 w-4" />
				</button>
			</div>
		</div>

		<!-- Main content -->
		<div
			class="mx-auto flex w-full max-w-4xl flex-1 flex-col items-center justify-center gap-6 px-5 py-4 lg:flex-row lg:gap-10"
			transition:scale={{ start: 0.97, duration: 180 }}
		>
			<!-- Artwork -->
			<div class="w-60 h-60 sm:w-72 sm:h-72 lg:w-80 lg:h-80 shrink-0 rounded-3xl overflow-hidden shadow-2xl ring-1 ring-white/15 bg-base-200 flex items-center justify-center">
				{#if coverUrl && !coverError}
					<img
						src={coverUrl}
						alt={np.albumName}
						class="w-full h-full object-cover"
						onerror={() => (coverError = true)}
					/>
				{:else}
					<Disc3 class="h-24 w-24 text-base-content/20" />
				{/if}
			</div>

			<!-- Metadata & Controls -->
			<div class="flex w-full max-w-md flex-col gap-5">
				<div class="text-center lg:text-left">
					<h2 class="text-2xl sm:text-3xl font-bold leading-tight truncate">
						{np.trackName || np.albumName}
					</h2>
					<p class="mt-1 text-base opacity-75 truncate">
						{#if np.artistId}
							<a href="/artist/{np.artistId}" class="hover:underline" onclick={handleClose}
								>{np.artistName}</a
							>
						{:else}
							{np.artistName}
						{/if}
						{#if np.albumName && np.trackName}
							<span class="opacity-70"> · {np.albumName}</span>
						{/if}
					</p>
					<div class="mt-2 flex flex-wrap items-center justify-center lg:justify-start gap-2">
						{#if np.format}
							<AudioQualityBadge codec={np.format} compact />
						{/if}
						{#if playerStore.hasQueue}
							<span class="badge badge-sm badge-ghost">
								Track {playerStore.currentTrackNumber} of {playerStore.queueLength}
							</span>
						{/if}
						{#if np.artistName && np.sourceType !== 'youtube'}
							<button
								type="button"
								class="btn btn-sm min-h-10 sm:min-h-8 btn-outline rounded-full gap-1"
								disabled={playerStore.autoplayLoading}
								onclick={() => void playerStore.startArtistRadio(np.artistName, np.sourceType)}
							>
								<Radio class="h-3.5 w-3.5" />
								More like {np.artistName}
							</button>
						{/if}
					</div>
				</div>

				<!-- Seek Bar -->
				<div class="space-y-1">
					<input
						type="range"
						class="range range-xs range-accent w-full"
						min="0"
						max={playerStore.duration || 1}
						value={playerStore.progress}
						disabled={!playerStore.isSeekable}
						oninput={handleSeek}
						aria-label="Seek track position"
					/>
					<div class="flex justify-between text-xs opacity-70 tabular-nums">
						<span>{formatTime(playerStore.progress)}</span>
						<span>{formatTime(playerStore.duration)}</span>
					</div>
				</div>

				<!-- Transport Controls -->
				<div class="flex items-center justify-between gap-2">
					<button
						type="button"
						class="btn btn-ghost btn-circle"
						class:text-accent={playerStore.shuffleEnabled}
						class:opacity-65={!playerStore.shuffleEnabled}
						onclick={() => playerStore.toggleShuffle()}
						aria-label="Toggle shuffle"
					>
						<Shuffle class="h-5 w-5" />
					</button>

					<button
						type="button"
						class="btn btn-ghost btn-circle"
						disabled={!playerStore.hasPrevious}
						onclick={() => playerStore.previousTrack()}
						aria-label="Previous track"
					>
						<SkipBack class="h-6 w-6 fill-current" />
					</button>

					<button
						type="button"
						class="btn btn-circle btn-accent w-14 h-14 shadow-lg"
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
						class="btn btn-ghost btn-circle"
						disabled={!playerStore.hasNext}
						onclick={() => playerStore.nextTrack()}
						aria-label="Next track"
					>
						<SkipForward class="h-6 w-6 fill-current" />
					</button>

					<button
						type="button"
						class="btn btn-ghost btn-circle"
						class:text-accent={playerStore.repeatMode !== 'off'}
						class:opacity-65={playerStore.repeatMode === 'off'}
						onclick={() => playerStore.cycleRepeatMode()}
						aria-label="Cycle repeat mode"
					>
						{#if playerStore.repeatMode === 'one'}
							<Repeat1 class="h-5 w-5" />
						{:else}
							<Repeat class="h-5 w-5" />
						{/if}
					</button>
				</div>

				<!-- Volume & Utilities -->
				<div class="flex flex-wrap items-center justify-between gap-3 pt-1">
					{#if !isIOSDevice()}
						<div class="flex items-center gap-2 flex-1 min-w-36">
							<button
								type="button"
								class="btn btn-ghost btn-sm btn-circle min-h-10 min-w-10 sm:btn-xs sm:min-h-0 sm:min-w-0"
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
						{#if supportsLyrics}
							<button
								type="button"
								class="btn btn-ghost btn-sm min-h-10 gap-1.5"
								onclick={() => {
									handleClose();
									onopenLyrics();
								}}
							>
								<Music2 class="h-4 w-4" />
								Lyrics
							</button>
						{/if}
						{#if np.sourceType !== 'youtube'}
							<button
								type="button"
								class="btn btn-ghost btn-sm min-h-10 gap-1.5"
								class:text-accent={eqStore.enabled && isAudioEngineSupported()}
								class:opacity-65={!isAudioEngineSupported()}
								onclick={() => {
									handleClose();
									onopenEq();
								}}
							>
								<SlidersHorizontal class="h-4 w-4" />
								EQ
							</button>
						{/if}
					</div>
				</div>

				<!-- Sleep Timer -->
				<div class="rounded-2xl border border-white/10 bg-base-200/70 p-3">
					<div class="mb-2 flex items-center justify-between">
						<span class="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider opacity-70">
							<Moon class="h-3.5 w-3.5" />
							Sleep Timer
						</span>
						{#if playerStore.sleepAtEndOfTrack}
							<span class="badge badge-xs badge-accent">End of track</span>
						{:else if playerStore.sleepTimerRemaining > 0}
							<span class="badge badge-xs badge-accent">
								{formatSleepRemaining(playerStore.sleepTimerRemaining)}
							</span>
						{/if}
					</div>
					<div class="flex flex-wrap gap-1.5">
						{#each sleepOptions as opt (opt.label)}
							{@const active = isSleepOptionActive(opt.value)}
							<button
								type="button"
								class="btn btn-sm min-h-10 rounded-full {active ? 'btn-accent' : 'btn-ghost'}"
								aria-pressed={active}
								onclick={() => selectSleepOption(opt.value)}
							>
								{opt.label}
							</button>
						{/each}
					</div>
				</div>
			</div>
		</div>

		<!-- Continuous Genre Radio Bar -->
		{#if np.sourceType !== 'youtube'}
			<div class="mx-auto w-full max-w-4xl px-5 pb-6">
				<div class="rounded-2xl border border-white/10 bg-base-200/70 p-4">
					<div class="mb-2.5 flex flex-wrap items-center justify-between gap-2">
						<div class="flex items-center gap-2">
							<InfinityIcon class="h-4 w-4 text-accent" />
							<span class="text-sm font-semibold">Continuous Genre Radio</span>
							{#if playerStore.autoplayLoading}
								<span class="loading loading-spinner loading-xs text-accent"></span>
							{/if}
						</div>
						<label class="flex cursor-pointer items-center gap-2 text-xs">
							<span class="opacity-70">{playerStore.autoplayEnabled ? 'Autoplay On' : 'Autoplay Off'}</span>
							<input
								type="checkbox"
								class="toggle toggle-accent toggle-xs"
								checked={playerStore.autoplayEnabled}
								onchange={() => playerStore.toggleAutoplay()}
							/>
						</label>
					</div>

					<div class="flex flex-wrap gap-1.5">
						<button
							type="button"
							class="btn btn-sm min-h-10 rounded-full {!playerStore.autoplayGenre && !playerStore.autoplayArtist && playerStore.autoplayEnabled
								? 'btn-primary'
								: 'btn-ghost border border-white/10'}"
							disabled={playerStore.autoplayLoading}
							onclick={() => void playerStore.setAutoplayGenre(null)}
						>
							All Genres
						</button>
						{#each genres as g (g.name)}
							<button
								type="button"
								class="btn btn-sm min-h-10 rounded-full {playerStore.autoplayGenre?.toLowerCase() === g.name.toLowerCase()
									? 'btn-primary'
									: 'btn-ghost border border-white/10'}"
								disabled={playerStore.autoplayLoading}
								onclick={() => void playerStore.setAutoplayGenre(g.name)}
							>
								{g.name}
							</button>
						{/each}
					</div>
				</div>
			</div>
		{/if}
	</div>
{/if}

import type {
	PlaybackSource,
	PlaybackState,
	NowPlaying,
	QueueItem,
	RepeatMode,
	SourceType
} from '$lib/player/types';
import { createPlaybackSource } from '$lib/player/createSource';
import { API } from '$lib/constants';
import { api } from '$lib/api/client';
import {
	reportProgress as reportJellyfinProgress,
	reportStop as reportJellyfinStop,
	startSession as startJellyfinSession
} from '$lib/player/jellyfinPlaybackApi';
import {
	reportNavidromeScrobble,
	reportNavidromeNowPlaying,
	reportNavidromeStopped
} from '$lib/player/navidromePlaybackApi';
import {
	reportPlexScrobble,
	reportPlexNowPlaying,
	reportPlexStopped
} from '$lib/player/plexPlaybackApi';
import { playbackToast } from '$lib/stores/playbackToast.svelte';
import {
	getStoredVolume,
	storeVolume,
	storeSessionData,
	getStoredRepeatMode,
	storeRepeatMode,
	getStoredAutoplayEnabled,
	storeAutoplayEnabled,
	stampOrigin,
	stampSingleOrigin,
	showQueueMutationToast,
	type StoredSession
} from './playerUtils';
import { fetchContinuousRadioBatch } from './playerAutoplay';
import { createProgressReporter, createBeforeUnloadHandler } from './playerJellyfinReporting';
import {
	computeNextIndex,
	computePreviousIndex,
	computeUpcomingLength,
	performCleanup
} from './playerQueueOps';
import {
	resolveSourceUrl,
	buildPrefetchUrl,
	buildNowPlayingMetadata
} from './playerSourceResolver';
import {
	getAudioElement,
	getStandbyAudioElement,
	resumeAudioEngine,
	swapAudioDecks,
	tryGetAudioEngine
} from '$lib/player/audioElement';
import { playbackSettings } from '$lib/stores/playbackSettings.svelte';
import { recentPlaysStore } from '$lib/stores/recentPlays.svelte';
import { offlineCacheStore } from '$lib/stores/offlineCache.svelte';
import { buildQueueItemsFromLocal } from '$lib/player/queueHelpers';
import type { LocalMixAlbum } from '$lib/types';

export type GuestDjMode =
	| 'off'
	| 'stretch'
	| 'freeze'
	| 'contagious'
	| 'twofer'
	| 'groupie'
	| 'gemini'
	| 'fresh'
	| 'time_machine';
import {
	persistSession as doPersistSession,
	restoreSessionData,
	buildResumeState
} from './playerSessionManager';
import {
	addItemToQueue,
	addMultipleItems,
	appendAutoplayItems,
	insertPlayNext,
	insertMultipleNext,
	removeAtIndex,
	performReorder,
	performShuffleReorder,
	clearQueueKeepCurrent
} from './playerQueueMethods';
import {
	buildPlayQueueState,
	computeToggleShuffle,
	changeItemSource,
	updateItemByPlaylistTrackId
} from './playerPlaybackMethods';

const MAX_CONSECUTIVE_ERRORS = 3;
const ERROR_SKIP_DELAY_MS = 2000;
const MAX_HISTORY_LENGTH = 3;
const MAX_RECENTLY_PLAYED_IDS = 80;
const AUTOPLAY_LOW_WATERMARK = 2;
const SESSION_PERSIST_INTERVAL_MS = 5000;
const JELLYFIN_REPORT_INTERVAL_MS = 10_000;
const MAX_JELLYFIN_REPORT_FAILURES = 3;

function createPlayerStore() {
	let currentSource = $state<PlaybackSource | null>(null);
	let nowPlaying = $state<NowPlaying | null>(null);
	let playbackState = $state<PlaybackState>('idle');
	let isSeekable = $state(true);
	const initialVolume = getStoredVolume();
	let volume = $state(initialVolume);
	let volumeBeforeMute = initialVolume > 0 ? initialVolume : 75;
	let progress = $state(0);
	let duration = $state(0);
	let isPlayerVisible = $state(false);
	let loadGeneration = 0;
	let queue = $state<QueueItem[]>([]);
	let currentIndex = $state(0);
	let shuffleEnabled = $state(false);
	let shuffleOrder = $state<number[]>([]);
	let repeatMode = $state<RepeatMode>(getStoredRepeatMode());
	let autoplayEnabled = $state<boolean>(getStoredAutoplayEnabled());
	let autoplayGenre = $state<string | null>(null);
	let autoplayArtist = $state<string | null>(null);
	let autoplayLabel = $state<string>('All-Genre Radio');
	let autoplayLoading = $state<boolean>(false);
	let guestDj = $state<GuestDjMode>(getStoredAutoplayEnabled() ? 'stretch' : 'off');
	let recentlyPlayedIds: string[] = [];
	let preloadedNextUrl: string | null = null;
	let outgoingCrossfadeAudio: HTMLAudioElement | null = null;
	let outgoingCrossfadeTimer: ReturnType<typeof setTimeout> | null = null;
	let sleepTimerEndTime = $state<number | null>(null);
	let sleepAtEndOfTrack = $state<boolean>(false);
	let sleepTimerRemaining = $state<number>(0);
	let sleepTimerInterval: ReturnType<typeof setInterval> | null = null;
	let loopA = $state<number | null>(null);
	let loopB = $state<number | null>(null);
	let lastRecordedPlayKey = '';
	let lastRecordedPlayAt = 0;
	let consecutiveErrors = 0;
	let errorSkipTimeout: ReturnType<typeof setTimeout> | null = null;
	let lastPersistTime = 0;
	let beforeUnloadRegistered = false;

	const isPlaying = $derived(playbackState === 'playing');
	const isBuffering = $derived(playbackState === 'buffering' || playbackState === 'loading');
	const isMuted = $derived(volume === 0);
	const hasQueue = $derived(queue.length > 0);
	const hasNext = $derived.by(() => {
		if (queue.length === 0) return false;
		if (repeatMode === 'all') return true;
		if (autoplayEnabled && queue[currentIndex]?.sourceType !== 'youtube') return true;
		if (queue.length <= 1) return false;
		if (shuffleEnabled) {
			const si = shuffleOrder.indexOf(currentIndex);
			return si < shuffleOrder.length - 1;
		}
		return currentIndex < queue.length - 1;
	});
	const hasPrevious = $derived.by(() => {
		if (queue.length === 0) return false;
		if (progress > 3 && isSeekable) return true;
		if (repeatMode === 'all') return true;
		if (queue.length <= 1) return false;
		if (shuffleEnabled) {
			const si = shuffleOrder.indexOf(currentIndex);
			return si > 0;
		}
		return currentIndex > 0;
	});
	const currentQueueItem = $derived(queue.length > 0 ? queue[currentIndex] : null);
	const queueLength = $derived(queue.length);
	const currentTrackNumber = $derived(
		shuffleEnabled && shuffleOrder.length > 0
			? shuffleOrder.indexOf(currentIndex) + 1 || currentIndex + 1
			: currentIndex + 1
	);

	const progressReporter = createProgressReporter(
		reportJellyfinProgress,
		JELLYFIN_REPORT_INTERVAL_MS,
		MAX_JELLYFIN_REPORT_FAILURES
	);
	const handleBeforeUnload = createBeforeUnloadHandler(
		() => ({ jellyfinItem: getJellyfinItem(), currentItem: queue[currentIndex] ?? null, progress }),
		API.stream.jellyfinStop,
		API.stream.navidromeScrobble,
		API.stream.plexScrobble
	);

	function getNextIndex(): number | null {
		return computeNextIndex(currentIndex, queue.length, shuffleEnabled, shuffleOrder, repeatMode);
	}
	function getPreviousIndex(): number | null {
		return computePreviousIndex(
			currentIndex,
			queue.length,
			shuffleEnabled,
			shuffleOrder,
			repeatMode
		);
	}
	function recordPlayedTrack(item: QueueItem | null): void {
		if (!item?.trackSourceId) return;
		recentlyPlayedIds = [
			...recentlyPlayedIds.filter((id) => id !== item.trackSourceId),
			item.trackSourceId
		].slice(-MAX_RECENTLY_PLAYED_IDS);
		recentPlaysStore.record(item);
		if (item.sourceType !== 'youtube' && typeof window !== 'undefined') {
			const playKey = `${item.sourceType}:${item.trackSourceId}`;
			const now = Date.now();
			if (playKey !== lastRecordedPlayKey || now - lastRecordedPlayAt > 30_000) {
				lastRecordedPlayKey = playKey;
				lastRecordedPlayAt = now;
				void api
					.post('/api/v1/plexamp/plays', {
						source_type: item.sourceType,
						track_source_id: item.trackSourceId,
						track_name: item.trackName || item.albumName,
						artist_name: item.artistName || '',
						album_name: item.albumName || '',
						album_id: item.albumId || '',
						cover_url: item.coverUrl ?? null,
						stream_url: item.streamUrl ?? null,
						format: item.format ?? null,
						duration_seconds: item.duration ?? null
					})
					.catch(() => {});
			}
		}
	}
	function clearSleepTimerInternal(): void {
		if (sleepTimerInterval) {
			clearInterval(sleepTimerInterval);
			sleepTimerInterval = null;
		}
		sleepTimerEndTime = null;
		sleepAtEndOfTrack = false;
		sleepTimerRemaining = 0;
	}
	async function topUpAutoplay(force = false): Promise<number> {
		if (autoplayLoading) return 0;
		if (!force && (!autoplayEnabled || repeatMode === 'one')) return 0;
		const currentItem = queue[currentIndex];
		if (!currentItem || currentItem.sourceType === 'youtube') return 0;
		const upcoming = computeUpcomingLength(
			queue.length,
			currentIndex,
			shuffleEnabled,
			shuffleOrder
		);
		if (!force && upcoming > AUTOPLAY_LOW_WATERMARK) return 0;

		autoplayLoading = true;
		const gen = loadGeneration;
		try {
			if (
				guestDj !== 'off' &&
				!autoplayGenre &&
				!autoplayArtist &&
				currentItem.sourceType === 'local'
			) {
				try {
					const queryParts = [`mode=${encodeURIComponent(guestDj)}`, 'count=10'];
					if (currentItem.artistName)
						queryParts.push(`artist=${encodeURIComponent(currentItem.artistName)}`);
					if (recentlyPlayedIds.length > 0)
						queryParts.push(
							`exclude=${encodeURIComponent(recentlyPlayedIds.slice(-30).join(','))}`
						);
					const res = await api.get<{ label: string; tracks: QueueItem[] }>(
						`/api/v1/plexamp/guest-dj?${queryParts.join('&')}`
					);
					if (gen !== loadGeneration) return 0;
					const djItems = (res.tracks ?? []).map((it) => ({
						...it,
						queueOrigin: 'autoplay' as const
					}));
					if (djItems.length > 0) {
						autoplayLabel = res.label || autoplayLabel;
						const r = appendAutoplayItems(queue, djItems, shuffleEnabled, shuffleOrder);
						queue = r.newQueue;
						shuffleOrder = r.newShuffleOrder;
						persist();
						return djItems.length;
					}
				} catch {
					// Fall back to standard continuous radio below
				}
			}
			const result = await fetchContinuousRadioBatch(
				{
					sourceType: currentItem.sourceType,
					genre: autoplayGenre,
					artist: autoplayArtist,
					currentTrackSourceId: currentItem.trackSourceId,
					excludeTrackIds: recentlyPlayedIds,
					count: 10
				},
				queue
			);
			if (gen !== loadGeneration || !result.items.length) return 0;
			autoplayLabel = result.label;
			const r = appendAutoplayItems(queue, result.items, shuffleEnabled, shuffleOrder);
			queue = r.newQueue;
			shuffleOrder = r.newShuffleOrder;
			persist();
			return result.items.length;
		} finally {
			autoplayLoading = false;
		}
	}
	function getJellyfinItem(): QueueItem | null {
		const item = queue[currentIndex];
		return item?.sourceType === 'jellyfin' ? item : null;
	}
	function getCurrentItem(): QueueItem | null {
		return queue[currentIndex] ?? null;
	}
	function persist(): void {
		doPersistSession(nowPlaying, queue, currentIndex, progress, shuffleEnabled, shuffleOrder);
	}

	function registerBeforeUnload(): void {
		if (beforeUnloadRegistered || typeof window === 'undefined') return;
		window.addEventListener('beforeunload', handleBeforeUnload);
		beforeUnloadRegistered = true;
	}
	function unregisterBeforeUnload(): void {
		if (!beforeUnloadRegistered || typeof window === 'undefined') return;
		window.removeEventListener('beforeunload', handleBeforeUnload);
		beforeUnloadRegistered = false;
	}
	async function stopPreviousSession(item: QueueItem | null, posSeconds: number): Promise<void> {
		progressReporter.stop();
		unregisterBeforeUnload();
		if (!item) return;
		if (item.sourceType === 'jellyfin' && item.playSessionId) {
			await reportJellyfinStop(item.trackSourceId, item.playSessionId, posSeconds);
		} else if (item.sourceType === 'navidrome') {
			void reportNavidromeStopped(item.trackSourceId);
		} else if (item.sourceType === 'plex' && item.plexRatingKey) {
			void reportPlexStopped(item.plexRatingKey);
		}
	}

	function stopOutgoingCrossfade(): void {
		if (outgoingCrossfadeTimer) {
			clearTimeout(outgoingCrossfadeTimer);
			outgoingCrossfadeTimer = null;
		}
		if (outgoingCrossfadeAudio) {
			try {
				outgoingCrossfadeAudio.pause();
				outgoingCrossfadeAudio.removeAttribute('src');
				outgoingCrossfadeAudio.load();
			} catch {
				// ignore teardown errors
			}
			tryGetAudioEngine()?.setDeckGain(outgoingCrossfadeAudio, 1, 0);
			outgoingCrossfadeAudio = null;
		}
	}

	function clearStandbyPreload(): void {
		preloadedNextUrl = null;
		const standby = getStandbyAudioElement();
		if (!standby || standby === outgoingCrossfadeAudio) return;
		try {
			standby.pause();
			if (standby.hasAttribute('src')) {
				standby.removeAttribute('src');
				standby.load();
			}
		} catch {
			// ignore
		}
	}

	function preloadStandbyNext(): void {
		const standby = getStandbyAudioElement();
		if (!standby || standby === outgoingCrossfadeAudio) return;
		const nextIdx = getNextIndex();
		if (nextIdx === null) return;
		const nextItem = queue[nextIdx];
		if (!nextItem || nextItem.sourceType === 'youtube') return;
		let url: string | undefined;
		try {
			url = resolveSourceUrl(nextItem);
		} catch {
			return;
		}
		if (!url || preloadedNextUrl === url) return;
		preloadedNextUrl = url;
		try {
			standby.preload = 'auto';
			standby.src = url;
			standby.load();
		} catch {
			preloadedNextUrl = null;
		}
	}

	function applyResetState(): void {
		stopOutgoingCrossfade();
		clearStandbyPreload();
		currentSource?.destroy();
		currentSource = null;
		nowPlaying = null;
		playbackState = 'idle';
		isSeekable = true;
		isPlayerVisible = false;
		progress = 0;
		duration = 0;
		queue = [];
		currentIndex = 0;
		shuffleOrder = [];
		shuffleEnabled = false;
		consecutiveErrors = 0;
		clearSleepTimerInternal();
		loopA = null;
		loopB = null;
		progressReporter.stop();
		unregisterBeforeUnload();
		storeSessionData(null);
	}

	function resolveSourceForItem(item: QueueItem): {
		source: PlaybackSource;
		loadUrl: string | undefined;
	} {
		const url = resolveSourceUrl(item);
		if (item.sourceType === 'youtube') {
			isSeekable = true;
			return { source: createPlaybackSource('youtube'), loadUrl: url };
		}
		if (item.sourceType === 'local') {
			isSeekable = true;
			return { source: createPlaybackSource('local', { url: url!, seekable: true }), loadUrl: url };
		}
		if (item.sourceType === 'navidrome') {
			isSeekable = true;
			void reportNavidromeNowPlaying(item.trackSourceId);
			return {
				source: createPlaybackSource('navidrome', { url: url!, seekable: true }),
				loadUrl: url
			};
		}
		if (item.sourceType === 'plex') {
			isSeekable = true;
			if (item.plexRatingKey) void reportPlexNowPlaying(item.plexRatingKey);
			return {
				source: createPlaybackSource('plex', { url: url!, seekable: true }),
				loadUrl: url
			};
		}
		isSeekable = true;
		return {
			source: createPlaybackSource('jellyfin', { url: url!, seekable: true }),
			loadUrl: url
		};
	}

	async function startJellyfinPlayback(index: number): Promise<void> {
		const item = queue[index];
		if (!item || item.sourceType !== 'jellyfin') return;
		try {
			const playSessionId = await startJellyfinSession(item.trackSourceId, item.playSessionId);
			const uq = [...queue];
			uq[index] = { ...uq[index], playSessionId };
			queue = uq;
			registerBeforeUnload();
		} catch {
			const uq = [...queue];
			uq[index] = { ...uq[index], playSessionId: '' };
			queue = uq;
		}
	}

	async function loadQueueItem(
		index: number,
		opts: { crossfadeMs?: number; usePreloadedDeck?: boolean } = {}
	): Promise<void> {
		const item = queue[index];
		if (!item) return;
		if (errorSkipTimeout) {
			clearTimeout(errorSkipTimeout);
			errorSkipTimeout = null;
		}
		const prevProgress = progress,
			prevItem = currentSource ? (queue[currentIndex] ?? null) : null;
		currentIndex = index;
		playbackState = 'loading';
		progress = 0;
		duration = 0;
		if (prevItem) {
			void stopPreviousSession(prevItem, prevProgress);
		} else {
			progressReporter.stop();
			unregisterBeforeUnload();
		}
		const prevSource = currentSource;
		const isNativeHandoff =
			prevSource !== null && prevSource.type !== 'youtube' && item.sourceType !== 'youtube';
		const engine = tryGetAudioEngine();
		const crossfadeMs = opts.crossfadeMs ?? 0;
		const canDualDeck =
			isNativeHandoff &&
			Boolean(engine?.hasDualDeck()) &&
			Boolean(getStandbyAudioElement()) &&
			(crossfadeMs > 0 || Boolean(opts.usePreloadedDeck));

		let didCrossfade = false;
		if (canDualDeck && crossfadeMs > 0) {
			// True overlapping dual-deck equal-power crossfade (Plexamp Sweet Fades)
			stopOutgoingCrossfade();
			let outgoingAudio: HTMLAudioElement | null = null;
			try {
				outgoingAudio = getAudioElement();
			} catch {
				outgoingAudio = null;
			}
			prevSource?.detach?.();
			if (outgoingAudio && swapAudioDecks()) {
				didCrossfade = true;
				outgoingCrossfadeAudio = outgoingAudio;
				engine?.setDeckGain(outgoingAudio, 0.0001, crossfadeMs);
				outgoingCrossfadeTimer = setTimeout(() => {
					stopOutgoingCrossfade();
				}, crossfadeMs + 160);
				try {
					const incomingAudio = getAudioElement();
					engine?.setDeckGain(incomingAudio, 0.0001, 0);
				} catch {
					// ignore
				}
			}
		} else if (canDualDeck && opts.usePreloadedDeck) {
			// True gapless deck swap to pre-buffered standby <audio>
			stopOutgoingCrossfade();
			prevSource?.destroy();
			if (swapAudioDecks()) {
				try {
					engine?.setDeckGain(getAudioElement(), 1, 0);
				} catch {
					// ignore
				}
			}
		} else {
			stopOutgoingCrossfade();
			if (isNativeHandoff && prevSource.detach) {
				prevSource.detach();
			} else {
				prevSource?.destroy();
			}
			try {
				engine?.setDeckGain(getAudioElement(), 1, 0);
			} catch {
				// ignore
			}
		}
		preloadedNextUrl = null;
		loopA = null;
		loopB = null;
		const gen = ++loadGeneration;
		let source: PlaybackSource,
			resolvedUrl: string | undefined = item.streamUrl;
		try {
			const r = resolveSourceForItem(item);
			source = r.source;
			resolvedUrl = r.loadUrl;
			if (
				resolvedUrl &&
				item.sourceType !== 'youtube' &&
				offlineCacheStore.isCached(item.sourceType, item.trackSourceId)
			) {
				resolvedUrl = await offlineCacheStore.resolvePlayableUrl(
					item.sourceType,
					item.trackSourceId,
					resolvedUrl
				);
				if (gen !== loadGeneration) return;
			}
		} catch {
			if (gen === loadGeneration) handleTrackError(gen);
			return;
		}
		currentSource = source;
		nowPlaying = buildNowPlayingMetadata(queue[index] ?? item);
		persist();
		subscribeToSource(source, gen);
		source.setVolume(volume);
		try {
			const activeItem = queue[index] ?? item;
			const loadPromise = source.load({
				trackSourceId: activeItem.trackSourceId,
				url: resolvedUrl,
				format: activeItem.format
			});
			// Start native playback synchronously before any network await so iOS WebKit
			// preserves the active AVFoundation audio session across lock-screen track changes.
			if (gen === loadGeneration && activeItem.sourceType !== 'youtube') {
				source.play();
				if (didCrossfade) {
					try {
						engine?.setDeckGain(getAudioElement(), 1, crossfadeMs);
					} catch {
						// ignore
					}
				}
			}
			if (activeItem.sourceType === 'jellyfin') {
				void startJellyfinPlayback(index).then(() => {
					if (gen === loadGeneration && playbackState === 'playing' && getJellyfinItem()) {
						progressReporter.start(() => ({
							jellyfinItem: getJellyfinItem(),
							progress,
							isPaused: playbackState !== 'playing'
						}));
					}
				});
			}
			await loadPromise;
			if (gen === loadGeneration && activeItem.sourceType === 'youtube') {
				source.play();
			}
		} catch {
			if (gen === loadGeneration) handleTrackError(gen);
		}
	}

	function handleTrackError(gen: number): void {
		if (gen !== loadGeneration) return;
		consecutiveErrors++;
		playbackState = 'error';
		const trackName = nowPlaying?.trackName ?? 'Unknown track';
		if (consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
			playbackToast.show('Several tracks failed, so playback stopped.', 'error');
			applyResetState();
			return;
		}
		const nextIdx = getNextIndex();
		if (nextIdx !== null) {
			playbackToast.show(`"${trackName}" is unavailable, skipping...`, 'warning');
			errorSkipTimeout = setTimeout(() => {
				errorSkipTimeout = null;
				if (gen === loadGeneration) void loadQueueItem(nextIdx);
			}, ERROR_SKIP_DELAY_MS);
		} else {
			playbackToast.show(`"${trackName}" unavailable`, 'error');
		}
	}

	function prefetchNext(): void {
		const nextIdx = getNextIndex();
		if (nextIdx === null) return;
		const nextItem = queue[nextIdx];
		if (!nextItem) return;
		const url = buildPrefetchUrl(nextItem);
		if (url) void api.global.head(url).catch(() => {});

		// Plexamp Pro: Pre-Cache Ahead (caches next N upcoming tracks for stutter-free playback)
		const ahead = playbackSettings.preCacheAhead;
		if (ahead > 0 && offlineCacheStore.isSupported && !offlineCacheStore.downloadingKey) {
			const order = shuffleEnabled && shuffleOrder.length ? shuffleOrder : queue.map((_, i) => i);
			const curPos = shuffleEnabled ? order.indexOf(currentIndex) : currentIndex;
			if (curPos >= 0) {
				for (let offset = 1; offset <= ahead; offset++) {
					const candIdx = order[curPos + offset];
					const cand = candIdx !== undefined ? queue[candIdx] : undefined;
					if (
						cand &&
						cand.sourceType !== 'youtube' &&
						!offlineCacheStore.isCached(cand.sourceType, cand.trackSourceId)
					) {
						void offlineCacheStore.downloadTrack(cand, true);
						break;
					}
				}
			}
		}
	}

	function subscribeToSource(source: PlaybackSource, gen: number): void {
		let crossfadeFading = false;
		let crossfadeAdvanced = false;
		source.onStateChange((state) => {
			if (gen !== loadGeneration) return;
			playbackState = state;
			if (state === 'playing') {
				consecutiveErrors = 0;
				recordPlayedTrack(getCurrentItem());
				playbackSettings.replayToEngine();
				if (playbackSettings.smoothFades) {
					tryGetAudioEngine()?.rampFadeGain(1, 140);
				}
				if (getJellyfinItem())
					progressReporter.start(() => ({
						jellyfinItem: getJellyfinItem(),
						progress,
						isPaused: playbackState !== 'playing'
					}));
				prefetchNext();
				void topUpAutoplay(false);
			}
			if (state === 'paused') {
				const jf = getJellyfinItem();
				if (jf?.playSessionId)
					void reportJellyfinProgress(jf.trackSourceId, jf.playSessionId, progress, true);
			}
			if (state === 'ended') {
				const endedItem = getCurrentItem();
				recordPlayedTrack(endedItem);
				void stopPreviousSession(endedItem, progress);
				if (endedItem?.sourceType === 'plex' && endedItem.plexRatingKey)
					void reportPlexScrobble(endedItem.plexRatingKey);
				else if (endedItem?.sourceType === 'navidrome')
					void reportNavidromeScrobble(endedItem.trackSourceId);

				if (sleepAtEndOfTrack) {
					clearSleepTimerInternal();
					playbackState = 'paused';
					playbackToast.show('Sleep timer finished', 'info');
					persist();
					return;
				}

				if (repeatMode === 'one') {
					source.seekTo(0);
					progress = 0;
					source.play();
					return;
				}

				const nextIdx = getNextIndex();
				if (nextIdx !== null) {
					const hasPreload = preloadedNextUrl !== null;
					void loadQueueItem(nextIdx, { usePreloadedDeck: hasPreload }).then(() => {
						const c = performCleanup(
							queue,
							currentIndex,
							shuffleEnabled,
							shuffleOrder,
							MAX_HISTORY_LENGTH
						);
						queue = c.newQueue;
						currentIndex = c.newIndex;
						shuffleOrder = c.newShuffleOrder;
						persist();
					});
				} else if (autoplayEnabled && endedItem && endedItem.sourceType !== 'youtube') {
					void topUpAutoplay(true).then((added) => {
						if (gen !== loadGeneration) return;
						if (added > 0) {
							const afterIdx = getNextIndex();
							if (afterIdx !== null) {
								void loadQueueItem(afterIdx);
								return;
							}
						}
						applyResetState();
					});
				} else {
					applyResetState();
				}
			}
		});
		source.onProgress((t, d) => {
			if (gen !== loadGeneration) return;
			progress = t;
			duration = d;
			// Plexamp A-B Section Loop
			if (loopA !== null && loopB !== null && t >= loopB && isSeekable) {
				source.seekTo(loopA);
				progress = loopA;
				return;
			}
			const remaining = d - t;
			// Pre-buffer next track on Deck B ~18s before end for zero-gap transitions & Sweet Fades
			if (
				playbackState === 'playing' &&
				repeatMode !== 'one' &&
				!sleepAtEndOfTrack &&
				d > 20 &&
				remaining <= 18 &&
				remaining > 0.5
			) {
				preloadStandbyNext();
			}
			const xfade = playbackSettings.crossfadeSeconds;
			if (
				xfade > 0 &&
				playbackState === 'playing' &&
				repeatMode !== 'one' &&
				!sleepAtEndOfTrack &&
				d > xfade + 6
			) {
				const nextIdx = getNextIndex();
				const canDual =
					Boolean(tryGetAudioEngine()?.hasDualDeck()) && Boolean(getStandbyAudioElement());
				if (canDual && remaining <= xfade && !crossfadeAdvanced && nextIdx !== null) {
					crossfadeAdvanced = true;
					void loadQueueItem(nextIdx, { crossfadeMs: Math.round(remaining * 1000) }).then(() => {
						const c = performCleanup(
							queue,
							currentIndex,
							shuffleEnabled,
							shuffleOrder,
							MAX_HISTORY_LENGTH
						);
						queue = c.newQueue;
						currentIndex = c.newIndex;
						shuffleOrder = c.newShuffleOrder;
						persist();
					});
					return;
				}
				if (!canDual) {
					if (remaining <= xfade && remaining > 0.45 && !crossfadeFading) {
						crossfadeFading = true;
						tryGetAudioEngine()?.rampFadeGain(0.02, Math.max(400, (remaining - 0.35) * 1000));
					}
					if (remaining <= 0.45 && !crossfadeAdvanced && nextIdx !== null) {
						crossfadeAdvanced = true;
						void loadQueueItem(nextIdx).then(() => {
							const c = performCleanup(
								queue,
								currentIndex,
								shuffleEnabled,
								shuffleOrder,
								MAX_HISTORY_LENGTH
							);
							queue = c.newQueue;
							currentIndex = c.newIndex;
							shuffleOrder = c.newShuffleOrder;
							persist();
						});
						return;
					}
				}
			}
			const now = Date.now();
			if (now - lastPersistTime >= SESSION_PERSIST_INTERVAL_MS) {
				lastPersistTime = now;
				persist();
			}
		});
		source.onError(() => {
			if (gen !== loadGeneration) return;
			handleTrackError(gen);
		});
	}

	return {
		get currentSource() {
			return currentSource;
		},
		get nowPlaying() {
			return nowPlaying;
		},
		get playbackState() {
			return playbackState;
		},
		get isPlaying() {
			return isPlaying;
		},
		get isBuffering() {
			return isBuffering;
		},
		get isSeekable() {
			return isSeekable;
		},
		get volume() {
			return volume;
		},
		get progress() {
			return progress;
		},
		get duration() {
			return duration;
		},
		get isPlayerVisible() {
			return isPlayerVisible;
		},
		get hasQueue() {
			return hasQueue;
		},
		get hasNext() {
			return hasNext;
		},
		get hasPrevious() {
			return hasPrevious;
		},
		get shuffleEnabled() {
			return shuffleEnabled;
		},
		get queue() {
			return queue;
		},
		get currentIndex() {
			return currentIndex;
		},
		get currentQueueItem() {
			return currentQueueItem;
		},
		get queueLength() {
			return queueLength;
		},
		get upcomingQueueLength() {
			return computeUpcomingLength(queue.length, currentIndex, shuffleEnabled, shuffleOrder);
		},
		get currentTrackNumber() {
			return currentTrackNumber;
		},
		get shuffleOrder() {
			return shuffleOrder;
		},
		get repeatMode() {
			return repeatMode;
		},
		get isMuted() {
			return isMuted;
		},
		get autoplayEnabled() {
			return autoplayEnabled;
		},
		get autoplayGenre() {
			return autoplayGenre;
		},
		get autoplayArtist() {
			return autoplayArtist;
		},
		get autoplayLabel() {
			return autoplayLabel;
		},
		get autoplayLoading() {
			return autoplayLoading;
		},
		get guestDj() {
			return guestDj;
		},
		get sleepTimerRemaining() {
			return sleepTimerRemaining;
		},
		get sleepAtEndOfTrack() {
			return sleepAtEndOfTrack;
		},
		get hasSleepTimer() {
			return sleepAtEndOfTrack || sleepTimerEndTime !== null;
		},
		get loopA() {
			return loopA;
		},
		get loopB() {
			return loopB;
		},

		playAlbum(source: PlaybackSource, metadata: NowPlaying): void {
			void resumeAudioEngine();
			void stopPreviousSession(getCurrentItem(), progress);
			currentSource?.destroy();
			const gen = ++loadGeneration;
			currentSource = source;
			nowPlaying = metadata;
			playbackState = 'loading';
			isSeekable = true;
			isPlayerVisible = true;
			queue = [];
			currentIndex = 0;
			shuffleOrder = [];
			consecutiveErrors = 0;
			subscribeToSource(source, gen);
			source.setVolume(volume);
			persist();
		},

		playQueue(items: QueueItem[], startIndex: number = 0, shuffle: boolean = false): void {
			if (items.length === 0) return;
			void resumeAudioEngine();
			const s = buildPlayQueueState(items, startIndex, shuffle);
			queue = s.queue;
			shuffleEnabled = s.shuffleEnabled;
			shuffleOrder = s.shuffleOrder;
			isPlayerVisible = s.isPlayerVisible;
			consecutiveErrors = 0;
			void loadQueueItem(s.startIndex);
		},

		nextTrack(): void {
			const idx = getNextIndex();
			if (idx !== null) {
				void loadQueueItem(idx).then(() => {
					const c = performCleanup(
						queue,
						currentIndex,
						shuffleEnabled,
						shuffleOrder,
						MAX_HISTORY_LENGTH
					);
					queue = c.newQueue;
					currentIndex = c.newIndex;
					shuffleOrder = c.newShuffleOrder;
					persist();
				});
				return;
			}
			if (autoplayEnabled && queue[currentIndex] && queue[currentIndex].sourceType !== 'youtube') {
				const gen = loadGeneration;
				void topUpAutoplay(true).then((added) => {
					if (gen !== loadGeneration || added === 0) return;
					const afterIdx = getNextIndex();
					if (afterIdx !== null) void loadQueueItem(afterIdx);
				});
			}
		},

		previousTrack(): void {
			if (progress > 3 && isSeekable && currentSource) {
				currentSource.seekTo(0);
				progress = 0;
				persist();
				return;
			}
			const idx = getPreviousIndex();
			if (idx !== null) void loadQueueItem(idx);
		},

		cycleRepeatMode(): void {
			const next: RepeatMode = repeatMode === 'off' ? 'all' : repeatMode === 'all' ? 'one' : 'off';
			repeatMode = next;
			storeRepeatMode(next);
			const labels: Record<RepeatMode, string> = {
				off: 'Repeat off',
				all: 'Repeat queue',
				one: 'Repeat current track'
			};
			playbackToast.show(labels[next], 'info');
		},

		setRepeatMode(mode: RepeatMode): void {
			repeatMode = mode;
			storeRepeatMode(mode);
		},

		toggleAutoplay(): void {
			autoplayEnabled = !autoplayEnabled;
			storeAutoplayEnabled(autoplayEnabled);
			playbackToast.show(
				autoplayEnabled ? `Continuous playback on (${autoplayLabel})` : 'Continuous playback off',
				'info'
			);
			if (autoplayEnabled) void topUpAutoplay(false);
		},

		setAutoplayEnabled(enabled: boolean): void {
			autoplayEnabled = enabled;
			storeAutoplayEnabled(enabled);
		},

		async setAutoplayGenre(genre: string | null): Promise<void> {
			autoplayGenre = genre;
			autoplayArtist = null;
			autoplayLabel = genre ? `${genre} Radio` : 'All-Genre Radio';
			if (!autoplayEnabled) {
				autoplayEnabled = true;
				storeAutoplayEnabled(true);
			}
			// Drop upcoming autoplay tracks so the new genre takes effect immediately
			if (queue.length > 0) {
				const kept = queue.filter(
					(item, idx) => idx <= currentIndex || item.queueOrigin !== 'autoplay'
				);
				queue = kept;
				if (shuffleEnabled) {
					shuffleOrder = Array.from({ length: kept.length }, (_, i) => i);
				}
				persist();
				await topUpAutoplay(true);
			}
			playbackToast.show(`Continuous radio set to ${autoplayLabel}`, 'info');
		},

		async startGenreRadio(
			genre: string | null,
			sourceType: SourceType = 'local'
		): Promise<boolean> {
			autoplayGenre = genre;
			autoplayArtist = null;
			autoplayLabel = genre ? `${genre} Radio` : 'All-Genre Radio';
			autoplayEnabled = true;
			storeAutoplayEnabled(true);
			autoplayLoading = true;
			try {
				const result = await fetchContinuousRadioBatch(
					{
						sourceType,
						genre,
						artist: null,
						excludeTrackIds: recentlyPlayedIds,
						count: 14
					},
					[]
				);
				if (!result.items.length) {
					playbackToast.show(
						genre ? `No playable tracks found for ${genre}` : 'No playable tracks found in library',
						'warning'
					);
					return false;
				}
				autoplayLabel = result.label;
				this.playQueue(result.items, 0, false);
				playbackToast.show(`Playing ${result.label}`, 'info');
				return true;
			} finally {
				autoplayLoading = false;
			}
		},

		async startArtistRadio(artistName: string, sourceType: SourceType = 'local'): Promise<boolean> {
			autoplayGenre = null;
			autoplayArtist = artistName;
			autoplayLabel = `${artistName} Radio`;
			autoplayEnabled = true;
			storeAutoplayEnabled(true);
			autoplayLoading = true;
			try {
				const result = await fetchContinuousRadioBatch(
					{
						sourceType,
						genre: null,
						artist: artistName,
						excludeTrackIds: recentlyPlayedIds,
						count: 14
					},
					[]
				);
				if (!result.items.length) {
					playbackToast.show(`No playable tracks found for ${artistName}`, 'warning');
					return false;
				}
				autoplayLabel = result.label;
				this.playQueue(result.items, 0, false);
				playbackToast.show(`Playing ${result.label}`, 'info');
				return true;
			} finally {
				autoplayLoading = false;
			}
		},

		async loadMoreAutoplay(): Promise<number> {
			const added = await topUpAutoplay(true);
			if (added > 0) {
				playbackToast.show(`Added ${added} tracks from ${autoplayLabel}`, 'info');
			}
			return added;
		},

		async setGuestDj(mode: GuestDjMode): Promise<void> {
			guestDj = mode;
			if (mode === 'off') {
				autoplayEnabled = false;
				storeAutoplayEnabled(false);
				playbackToast.show('Guest DJ off', 'info');
				return;
			}
			const djLabels: Record<Exclude<GuestDjMode, 'off'>, string> = {
				stretch: 'DJ Stretch',
				freeze: 'DJ Freeze',
				contagious: 'DJ Contagious',
				twofer: 'DJ Twofer',
				groupie: 'DJ Groupie',
				gemini: 'DJ Gemini',
				fresh: 'DJ Fresh',
				time_machine: 'DJ Time Machine'
			};
			const djTitle = djLabels[mode] ?? 'DJ Stretch';
			autoplayGenre = null;
			autoplayArtist =
				mode === 'contagious' || mode === 'twofer' || mode === 'groupie'
					? (nowPlaying?.artistName ?? null)
					: null;
			autoplayLabel = djTitle;
			autoplayEnabled = true;
			storeAutoplayEnabled(true);
			autoplayLoading = true;
			try {
				const queryParts = [`mode=${encodeURIComponent(mode)}`, 'count=12'];
				if (nowPlaying?.artistName)
					queryParts.push(`artist=${encodeURIComponent(nowPlaying.artistName)}`);
				if (recentlyPlayedIds.length > 0)
					queryParts.push(`exclude=${encodeURIComponent(recentlyPlayedIds.slice(-30).join(','))}`);
				const res = await api.get<{ mode: string; label: string; tracks: QueueItem[] }>(
					`/api/v1/plexamp/guest-dj?${queryParts.join('&')}`
				);
				let freshItems: QueueItem[] = (res.tracks ?? []).map((it) => ({
					...it,
					queueOrigin: 'autoplay' as const
				}));
				if (freshItems.length === 0 && (mode === 'fresh' || mode === 'time_machine')) {
					const fallbackMix = await api.get<LocalMixAlbum[]>(
						API.local.mix(mode === 'fresh' ? 'recent' : 'deep_cuts')
					);
					freshItems = fallbackMix
						.flatMap(({ album, tracks }) =>
							buildQueueItemsFromLocal(tracks, {
								albumId: album.musicbrainz_id || String(album.lidarr_album_id),
								albumName: album.name,
								artistName: album.artist_name,
								coverUrl: album.cover_url ?? null,
								artistId: album.artist_mbid ?? undefined
							})
						)
						.slice(0, 12)
						.map((it) => ({ ...it, queueOrigin: 'autoplay' as const }));
				}
				if (freshItems.length > 0) {
					autoplayLabel = res.label || djTitle;
					const kept = queue.filter(
						(it, idx) => idx <= currentIndex || it.queueOrigin !== 'autoplay'
					);
					const r = appendAutoplayItems(kept, freshItems, shuffleEnabled, shuffleOrder);
					queue = r.newQueue;
					shuffleOrder = r.newShuffleOrder;
					persist();
					playbackToast.show(`${autoplayLabel} queued ${freshItems.length} tracks`, 'info');
				} else {
					await this.setAutoplayGenre(null);
				}
			} catch {
				await this.setAutoplayGenre(null);
			} finally {
				autoplayLoading = false;
			}
		},

		async playPlexampStation(stationId: string): Promise<boolean> {
			autoplayLoading = true;
			try {
				const res = await api.post<{ station_id: string; label: string; tracks: QueueItem[] }>(
					`/api/v1/plexamp/stations/${encodeURIComponent(stationId)}/play`,
					{}
				);
				if (!res.tracks?.length) {
					playbackToast.show('No playable tracks available for this station yet', 'warning');
					return false;
				}
				autoplayLabel = res.label || 'Station';
				autoplayEnabled = true;
				storeAutoplayEnabled(true);
				this.playQueue(res.tracks, 0, false);
				playbackToast.show(`Playing ${autoplayLabel} (${res.tracks.length} tracks)`, 'info');
				return true;
			} catch {
				playbackToast.show('Could not launch station', 'error');
				return false;
			} finally {
				autoplayLoading = false;
			}
		},

		cycleAbLoop(): void {
			if (!isSeekable || duration <= 0) return;
			if (loopA === null) {
				loopA = progress;
				loopB = null;
				playbackToast.show(
					`Loop A set at ${Math.floor(progress / 60)}:${String(Math.floor(progress % 60)).padStart(2, '0')}`,
					'info'
				);
			} else if (loopB === null) {
				if (progress <= loopA + 1) {
					loopA = null;
					playbackToast.show('Loop B must be after Loop A — cleared', 'warning');
					return;
				}
				loopB = progress;
				currentSource?.seekTo(loopA);
				progress = loopA;
				playbackToast.show('A–B Loop active', 'info');
			} else {
				loopA = null;
				loopB = null;
				playbackToast.show('A–B Loop cleared', 'info');
			}
		},

		clearAbLoop(): void {
			loopA = null;
			loopB = null;
		},

		shuffleUpcoming(): void {
			if (queue.length <= currentIndex + 2) return;
			const head = queue.slice(0, currentIndex + 1);
			const tail = queue.slice(currentIndex + 1);
			for (let i = tail.length - 1; i > 0; i--) {
				const j = Math.floor(Math.random() * (i + 1));
				[tail[i], tail[j]] = [tail[j], tail[i]];
			}
			queue = [...head, ...tail];
			if (shuffleEnabled) {
				shuffleOrder = Array.from({ length: queue.length }, (_, i) => i);
			}
			persist();
			playbackToast.show('Shuffled Up Next queue', 'info');
		},

		setSleepTimer(option: number | 'end-of-track' | null): void {
			clearSleepTimerInternal();
			if (option === null) {
				playbackToast.show('Sleep timer off', 'info');
				return;
			}
			if (option === 'end-of-track') {
				sleepAtEndOfTrack = true;
				playbackToast.show('Playback will pause after this track', 'info');
				return;
			}
			const durationMs = Math.max(1, option) * 60 * 1000;
			sleepTimerEndTime = Date.now() + durationMs;
			sleepTimerRemaining = Math.ceil(durationMs / 1000);
			sleepTimerInterval = setInterval(() => {
				if (sleepTimerEndTime === null) {
					clearSleepTimerInternal();
					return;
				}
				const rem = Math.max(0, Math.ceil((sleepTimerEndTime - Date.now()) / 1000));
				sleepTimerRemaining = rem;
				if (rem <= 0) {
					clearSleepTimerInternal();
					currentSource?.pause();
					playbackToast.show('Sleep timer finished — playback paused', 'info');
					persist();
				}
			}, 1000);
			playbackToast.show(`Sleep timer set for ${option} min`, 'info');
		},

		toggleShuffle(): void {
			const r = computeToggleShuffle(queue.length, currentIndex, shuffleEnabled);
			shuffleEnabled = r.shuffleEnabled;
			shuffleOrder = r.shuffleOrder;
		},

		jumpToTrack(index: number): void {
			if (index >= 0 && index < queue.length) void loadQueueItem(index);
		},

		addToQueue(item: QueueItem): void {
			if (queue.length === 0) {
				this.playQueue([stampSingleOrigin(item, 'manual')], 0, false);
				showQueueMutationToast('queue', 1);
				return;
			}
			const r = addItemToQueue(queue, item, shuffleEnabled, shuffleOrder);
			queue = r.newQueue;
			shuffleOrder = r.newShuffleOrder;
			persist();
			showQueueMutationToast('queue', 1);
		},

		addMultipleToQueue(items: QueueItem[]): void {
			if (items.length === 0) return;
			if (queue.length === 0) {
				this.playQueue(stampOrigin(items, 'manual'), 0, false);
				showQueueMutationToast('queue', items.length);
				return;
			}
			const r = addMultipleItems(queue, items, shuffleEnabled, shuffleOrder);
			queue = r.newQueue;
			shuffleOrder = r.newShuffleOrder;
			persist();
			showQueueMutationToast('queue', items.length);
		},

		appendQueueSilent(items: QueueItem[]): void {
			if (items.length === 0) return;
			const r = addMultipleItems(queue, items, shuffleEnabled, shuffleOrder);
			queue = r.newQueue;
			shuffleOrder = r.newShuffleOrder;
			persist();
		},

		regenerateShuffleOrder(): void {
			if (!shuffleEnabled || queue.length === 0) return;

			// Find current position in shuffle order (not raw queue index)
			const currentShufflePos = shuffleOrder.indexOf(currentIndex);

			// Keep everything up to and including current position (played + now playing)
			const kept =
				currentShufflePos >= 0 ? shuffleOrder.slice(0, currentShufflePos + 1) : [currentIndex];
			const keptSet = new Set(kept);

			// Everything else (including newly-appended indices) gets reshuffled
			const remaining = Array.from({ length: queue.length }, (_, i) => i).filter(
				(i) => !keptSet.has(i)
			);
			for (let i = remaining.length - 1; i > 0; i--) {
				const j = Math.floor(Math.random() * (i + 1));
				[remaining[i], remaining[j]] = [remaining[j], remaining[i]];
			}

			shuffleOrder = [...kept, ...remaining];
			persist();
		},

		playNext(item: QueueItem): void {
			if (queue.length === 0) {
				this.playQueue([stampSingleOrigin(item, 'manual')], 0, false);
				showQueueMutationToast('next', 1);
				return;
			}
			const r = insertPlayNext(queue, item, currentIndex, shuffleEnabled, shuffleOrder);
			queue = r.newQueue;
			shuffleOrder = r.newShuffleOrder;
			persist();
			showQueueMutationToast('next', 1);
		},

		playMultipleNext(items: QueueItem[]): void {
			if (items.length === 0) return;
			if (queue.length === 0) {
				this.playQueue(stampOrigin(items, 'manual'), 0, false);
				showQueueMutationToast('next', items.length);
				return;
			}
			const r = insertMultipleNext(queue, items, currentIndex, shuffleEnabled, shuffleOrder);
			queue = r.newQueue;
			shuffleOrder = r.newShuffleOrder;
			persist();
			showQueueMutationToast('next', items.length);
		},

		removeFromQueue(index: number): void {
			if (index < 0 || index >= queue.length) return;
			if (queue.length <= 1) {
				this.stop();
				return;
			}
			const r = removeAtIndex(queue, index, currentIndex, shuffleEnabled, shuffleOrder);
			queue = r.newQueue;
			currentIndex = r.newIndex;
			shuffleOrder = r.newShuffleOrder;
			if (r.wasPlaying) {
				void loadQueueItem(r.newIndex);
			} else {
				persist();
			}
		},

		reorderQueue(fromIndex: number, toIndex: number): void {
			const r = performReorder(queue, fromIndex, toIndex, currentIndex);
			queue = r.newQueue;
			currentIndex = r.newCurrentIndex;
			persist();
		},

		reorderShuffleOrder(fromPos: number, toPos: number): void {
			shuffleOrder = performShuffleReorder(shuffleOrder, fromPos, toPos);
			persist();
		},

		clearQueue(): void {
			if (queue.length === 0 || !queue[currentIndex]) {
				this.stop();
				return;
			}
			const r = clearQueueKeepCurrent(queue, currentIndex);
			queue = r.newQueue;
			currentIndex = r.newIndex;
			shuffleEnabled = false;
			shuffleOrder = [];
			persist();
		},

		changeTrackSource(index: number, newSourceType: SourceType): void {
			if (index < 0 || index >= queue.length) return;
			if (index === currentIndex) {
				playbackToast.show('Cannot change source for the currently playing track', 'warning');
				return;
			}
			const r = changeItemSource(queue, index, newSourceType);
			if (r.error) {
				playbackToast.show(r.error, 'warning');
				return;
			}
			queue = r.newQueue;
			persist();
		},

		updateQueueItemByPlaylistTrackId(
			playlistTrackId: string,
			newSourceType: SourceType,
			newTrackSourceId: string,
			newFormat?: string,
			plexRatingKey?: string
		): void {
			const r = updateItemByPlaylistTrackId(
				queue,
				playlistTrackId,
				currentIndex,
				newSourceType,
				newTrackSourceId,
				newFormat,
				plexRatingKey
			);
			if (r) {
				queue = r;
				persist();
			}
		},

		play(): void {
			void resumeAudioEngine();
			currentSource?.play();
		},

		pause(): void {
			currentSource?.pause();
			const jf = getJellyfinItem();
			if (jf?.playSessionId)
				void reportJellyfinProgress(jf.trackSourceId, jf.playSessionId, progress, true);
			const item = getCurrentItem();
			if (item?.sourceType === 'plex' && item.plexRatingKey)
				void reportPlexStopped(item.plexRatingKey);
			if (item?.sourceType === 'navidrome') void reportNavidromeStopped(item.trackSourceId);
			persist();
		},

		togglePlay(): void {
			if (isPlaying) {
				currentSource?.pause();
				const jf = getJellyfinItem();
				if (jf?.playSessionId)
					void reportJellyfinProgress(jf.trackSourceId, jf.playSessionId, progress, true);
				const item = getCurrentItem();
				if (item?.sourceType === 'plex' && item.plexRatingKey)
					void reportPlexStopped(item.plexRatingKey);
				if (item?.sourceType === 'navidrome') void reportNavidromeStopped(item.trackSourceId);
				persist();
			} else {
				void resumeAudioEngine();
				currentSource?.play();
			}
		},
		seekTo(seconds: number): void {
			currentSource?.seekTo(seconds);
			progress = seconds;
			persist();
		},

		seekRelative(deltaSeconds: number): void {
			if (!isSeekable) return;
			const next = Math.max(0, Math.min(duration || 0, progress + deltaSeconds));
			this.seekTo(next);
		},

		setVolume(level: number): void {
			const clamped = Math.max(0, Math.min(100, level));
			if (clamped > 0) volumeBeforeMute = clamped;
			volume = clamped;
			currentSource?.setVolume(clamped);
			storeVolume(clamped);
		},

		toggleMute(): void {
			if (volume === 0) {
				const restore = volumeBeforeMute > 0 ? volumeBeforeMute : 75;
				volume = restore;
				currentSource?.setVolume(restore);
				storeVolume(restore);
			} else {
				volumeBeforeMute = volume;
				volume = 0;
				currentSource?.setVolume(0);
				storeVolume(0);
			}
		},

		stop(): void {
			void stopPreviousSession(getCurrentItem(), progress);
			if (errorSkipTimeout) {
				clearTimeout(errorSkipTimeout);
				errorSkipTimeout = null;
			}
			loadGeneration++;
			applyResetState();
		},

		restoreSession(): StoredSession | null {
			return restoreSessionData();
		},

		resumeSession(): void {
			const session = restoreSessionData();
			if (!session) return;
			const resume = buildResumeState(session);
			if (!resume) return;

			queue = resume.queue;
			shuffleEnabled = resume.shuffleEnabled;
			shuffleOrder = resume.shuffleOrder;
			isPlayerVisible = true;
			consecutiveErrors = 0;
			void stopPreviousSession(getCurrentItem(), progress);
			currentSource?.destroy();
			currentIndex = resume.currentIndex;
			playbackState = 'loading';
			isSeekable = true;
			progress = 0;
			duration = 0;
			const gen = ++loadGeneration;

			void (async () => {
				try {
					const { source, loadUrl } = resolveSourceForItem(resume.currentItem);
					if (gen !== loadGeneration) return;
					currentSource = source;
					nowPlaying = resume.nowPlaying;
					subscribeToSource(source, gen);
					source.setVolume(volume);
					if (resume.currentItem.sourceType === 'jellyfin') {
						await startJellyfinPlayback(resume.currentIndex);
					}
					await source.load({
						trackSourceId: resume.currentItem.trackSourceId,
						url: loadUrl,
						format: resume.currentItem.format
					});
					if (gen !== loadGeneration) return;
					playbackState = 'paused';
					duration = source.getDuration();
					if (resume.progress > 0) {
						source.seekTo(resume.progress);
						progress = resume.progress;
					}
				} catch {
					if (gen !== loadGeneration) return;
					playbackState = 'error';
					storeSessionData(null);
				}
			})();
		}
	};
}

export const playerStore = createPlayerStore();

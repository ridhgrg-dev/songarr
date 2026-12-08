import { describe, it, expect, vi, beforeEach } from 'vitest';
import { computeNextIndex, computePreviousIndex } from './playerQueueOps';
import type { PlaybackState, QueueItem } from '$lib/player/types';

let capturedStateCallbacks: Array<(s: PlaybackState) => void> = [];
let mockSeekTo = vi.fn();
let mockPlay = vi.fn();
let mockPause = vi.fn();
let mockSetVolume = vi.fn();

vi.mock('$lib/player/createSource', () => ({
	createPlaybackSource: vi.fn(() => {
		capturedStateCallbacks = [];
		mockSeekTo = vi.fn();
		mockPlay = vi.fn();
		mockPause = vi.fn();
		mockSetVolume = vi.fn();
		return {
			type: 'local' as const,
			load: vi.fn().mockResolvedValue(undefined),
			play: mockPlay,
			pause: mockPause,
			seekTo: mockSeekTo,
			setVolume: mockSetVolume,
			getCurrentTime: vi.fn(() => 0),
			getDuration: vi.fn(() => 180),
			isSeekable: vi.fn(() => true),
			destroy: vi.fn(),
			onStateChange: vi.fn((cb: (s: PlaybackState) => void) => {
				capturedStateCallbacks.push(cb);
			}),
			onReady: vi.fn(),
			onError: vi.fn(),
			onProgress: vi.fn()
		};
	})
}));

vi.mock('$lib/player/jellyfinPlaybackApi', () => ({
	startSession: vi.fn(async () => 'mock-session'),
	reportProgress: vi.fn(async () => true),
	reportStop: vi.fn(async () => true)
}));

const mockFetchRadio = vi.fn();
vi.mock('./playerAutoplay', () => ({
	fetchContinuousRadioBatch: (...args: unknown[]) => mockFetchRadio(...args)
}));

const storage = new Map<string, string>();
vi.stubGlobal('localStorage', {
	getItem: vi.fn((key: string) => (storage.has(key) ? storage.get(key)! : null)),
	setItem: vi.fn((key: string, value: string) => {
		storage.set(key, value);
	}),
	removeItem: vi.fn((key: string) => {
		storage.delete(key);
	}),
	clear: vi.fn(() => {
		storage.clear();
	})
});

vi.mock('$lib/stores/playbackToast.svelte', () => ({
	playbackToast: { show: vi.fn(), dismiss: vi.fn() }
}));

vi.mock('$lib/api/client', () => ({
	api: {
		get: vi.fn(),
		global: { get: vi.fn(), head: vi.fn().mockResolvedValue(undefined) }
	}
}));

import { playerStore } from './player.svelte';

function makeTrack(id: string, name: string): QueueItem {
	return {
		trackSourceId: id,
		trackName: name,
		artistName: 'Artist',
		trackNumber: 1,
		albumId: 'alb-1',
		albumName: 'Album',
		coverUrl: null,
		sourceType: 'local',
		streamUrl: `/api/v1/stream/local/${id}`
	};
}

describe('playerQueueOps repeat support', () => {
	it('wraps next index when repeatMode is all', () => {
		expect(computeNextIndex(2, 3, false, [], 'off')).toBeNull();
		expect(computeNextIndex(2, 3, false, [], 'all')).toBe(0);
		expect(computeNextIndex(0, 1, false, [], 'all')).toBe(0);
	});

	it('wraps previous index when repeatMode is all', () => {
		expect(computePreviousIndex(0, 3, false, [], 'off')).toBeNull();
		expect(computePreviousIndex(0, 3, false, [], 'all')).toBe(2);
	});

	it('wraps shuffle order when repeatMode is all', () => {
		const order = [2, 0, 1];
		expect(computeNextIndex(1, 3, true, order, 'all')).toBe(2);
		expect(computePreviousIndex(2, 3, true, order, 'all')).toBe(1);
	});
});

describe('playerStore robust playback features', () => {
	beforeEach(() => {
		localStorage.clear();
		playerStore.stop();
		playerStore.setRepeatMode('off');
		playerStore.setAutoplayEnabled(false);
		vi.clearAllMocks();
	});

	it('cycles repeat modes off -> all -> one -> off', () => {
		expect(playerStore.repeatMode).toBe('off');
		playerStore.cycleRepeatMode();
		expect(playerStore.repeatMode).toBe('all');
		playerStore.cycleRepeatMode();
		expect(playerStore.repeatMode).toBe('one');
		playerStore.cycleRepeatMode();
		expect(playerStore.repeatMode).toBe('off');
	});

	it('replays current track on ended when repeatMode is one', async () => {
		playerStore.playQueue([makeTrack('1', 'Song 1')]);
		await Promise.resolve();
		playerStore.setRepeatMode('one');
		mockSeekTo.mockClear();
		mockPlay.mockClear();
		capturedStateCallbacks.forEach((cb) => cb('ended'));
		expect(mockSeekTo).toHaveBeenCalledWith(0);
		expect(mockPlay).toHaveBeenCalled();
	});

	it('mutes and restores previous volume', () => {
		playerStore.setVolume(65);
		expect(playerStore.isMuted).toBe(false);
		playerStore.toggleMute();
		expect(playerStore.volume).toBe(0);
		expect(playerStore.isMuted).toBe(true);
		playerStore.toggleMute();
		expect(playerStore.volume).toBe(65);
		expect(playerStore.isMuted).toBe(false);
	});

	it('restarts current track on previousTrack when progress > 3s', async () => {
		playerStore.playQueue([makeTrack('1', 'Song 1'), makeTrack('2', 'Song 2')], 1);
		await Promise.resolve();
		playerStore.seekTo(12);
		mockSeekTo.mockClear();
		playerStore.previousTrack();
		expect(mockSeekTo).toHaveBeenCalledWith(0);
		expect(playerStore.currentIndex).toBe(1);
	});

	it('pauses on track end when sleep timer is set to end-of-track', async () => {
		playerStore.playQueue([makeTrack('1', 'Song 1'), makeTrack('2', 'Song 2')]);
		await Promise.resolve();
		playerStore.setSleepTimer('end-of-track');
		expect(playerStore.sleepAtEndOfTrack).toBe(true);
		capturedStateCallbacks.forEach((cb) => cb('ended'));
		expect(playerStore.sleepAtEndOfTrack).toBe(false);
		expect(playerStore.playbackState).toBe('paused');
		expect(playerStore.currentIndex).toBe(0);
	});

	it('starts genre radio and enables continuous playback', async () => {
		mockFetchRadio.mockResolvedValueOnce({
			label: 'Rock Radio',
			items: [makeTrack('10', 'Rock Anthem'), makeTrack('11', 'Guitar Solo')]
		});
		const ok = await playerStore.startGenreRadio('Rock', 'local');
		expect(ok).toBe(true);
		expect(playerStore.autoplayEnabled).toBe(true);
		expect(playerStore.autoplayGenre).toBe('Rock');
		expect(playerStore.autoplayLabel).toBe('Rock Radio');
		expect(playerStore.queue).toHaveLength(2);
	});
});

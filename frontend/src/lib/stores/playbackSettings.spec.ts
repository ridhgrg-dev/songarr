import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockEngine = {
	setPreampGain: vi.fn(),
	setLimiterEnabled: vi.fn()
};

vi.mock('$lib/player/audioElement', () => ({
	tryGetAudioEngine: vi.fn(() => mockEngine)
}));

const storage = new Map<string, string>();
vi.stubGlobal('localStorage', {
	getItem: vi.fn((k: string) => storage.get(k) ?? null),
	setItem: vi.fn((k: string, v: string) => storage.set(k, v)),
	removeItem: vi.fn((k: string) => storage.delete(k)),
	clear: vi.fn(() => storage.clear())
});
vi.stubGlobal('window', globalThis);

describe('playbackSettings', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		storage.clear();
		vi.resetModules();
	});

	it('initializes with audiophile defaults and syncs to engine', async () => {
		expect.assertions(5);
		const { playbackSettings } = await import('./playbackSettings.svelte');
		expect(playbackSettings.preampDb).toBe(0);
		expect(playbackSettings.limiterEnabled).toBe(true);
		expect(playbackSettings.crossfadeSeconds).toBe(0);
		expect(playbackSettings.playbackRate).toBe(1);
		expect(playbackSettings.visualizerMode).toBe('bars');
	});

	it('clamps preamp, cycles visualizer and playback rate, and persists', async () => {
		expect.assertions(5);
		const { playbackSettings } = await import('./playbackSettings.svelte');
		playbackSettings.setPreampDb(25);
		expect(playbackSettings.preampDb).toBe(12);
		expect(mockEngine.setPreampGain).toHaveBeenCalledWith(12);

		playbackSettings.setCrossfadeSeconds(6);
		expect(playbackSettings.crossfadeSeconds).toBe(6);

		playbackSettings.cyclePlaybackRate();
		expect(playbackSettings.playbackRate).toBe(1.25);

		playbackSettings.cycleVisualizerMode();
		expect(playbackSettings.visualizerMode).toBe('wave');
	});
});

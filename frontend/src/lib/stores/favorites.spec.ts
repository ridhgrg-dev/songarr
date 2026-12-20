import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { QueueItem } from '$lib/player/types';

vi.mock('$lib/stores/playbackToast.svelte', () => ({
	playbackToast: { show: vi.fn() }
}));

const storage = new Map<string, string>();
vi.stubGlobal('localStorage', {
	getItem: vi.fn((k: string) => storage.get(k) ?? null),
	setItem: vi.fn((k: string, v: string) => storage.set(k, v)),
	removeItem: vi.fn((k: string) => storage.delete(k)),
	clear: vi.fn(() => storage.clear())
});
vi.stubGlobal('window', globalThis);

function track(id: string): QueueItem {
	return {
		trackSourceId: id,
		trackName: `Song ${id}`,
		artistName: 'Artist',
		trackNumber: 1,
		albumId: 'alb-1',
		albumName: 'Album',
		coverUrl: null,
		sourceType: 'local'
	};
}

describe('favoritesStore', () => {
	beforeEach(() => {
		storage.clear();
		vi.resetModules();
	});

	it('toggles loved state and persists tracks', async () => {
		expect.assertions(5);
		const { favoritesStore } = await import('./favorites.svelte');
		const t1 = track('1');
		expect(favoritesStore.isLoved('local', '1')).toBe(false);

		expect(favoritesStore.toggle(t1)).toBe(true);
		expect(favoritesStore.isLoved('local', '1')).toBe(true);
		expect(favoritesStore.count).toBe(1);

		expect(favoritesStore.toggle(t1)).toBe(false);
	});
});

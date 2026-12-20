import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { QueueItem } from '$lib/player/types';

const storage = new Map<string, string>();
vi.stubGlobal('localStorage', {
	getItem: vi.fn((k: string) => storage.get(k) ?? null),
	setItem: vi.fn((k: string, v: string) => storage.set(k, v)),
	removeItem: vi.fn((k: string) => storage.delete(k)),
	clear: vi.fn(() => storage.clear())
});
vi.stubGlobal('window', globalThis);

function track(id: string, sourceType: QueueItem['sourceType'] = 'local'): QueueItem {
	return {
		trackSourceId: id,
		trackName: `Track ${id}`,
		artistName: 'Artist',
		trackNumber: 1,
		albumId: 'alb-1',
		albumName: 'Album',
		coverUrl: null,
		sourceType
	};
}

describe('recentPlaysStore', () => {
	beforeEach(() => {
		storage.clear();
		vi.resetModules();
	});

	it('records unique tracks in most-recent-first order and skips youtube', async () => {
		expect.assertions(4);
		const { recentPlaysStore } = await import('./recentPlays.svelte');
		recentPlaysStore.record(track('1'));
		recentPlaysStore.record(track('2'));
		recentPlaysStore.record(track('1'));
		recentPlaysStore.record(track('yt1', 'youtube'));

		expect(recentPlaysStore.items).toHaveLength(2);
		expect(recentPlaysStore.items[0].item.trackSourceId).toBe('1');
		expect(recentPlaysStore.items[1].item.trackSourceId).toBe('2');

		recentPlaysStore.clear();
		expect(recentPlaysStore.items).toHaveLength(0);
	});
});

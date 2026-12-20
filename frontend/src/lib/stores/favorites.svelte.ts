import type { NowPlaying, QueueItem } from '$lib/player/types';
import { playbackToast } from '$lib/stores/playbackToast.svelte';

const STORAGE_KEY = 'songarr_loved_tracks_v1';
const MAX_LOVED = 500;

function trackKey(sourceType: string, trackSourceId: string): string {
	return `${sourceType}:${trackSourceId}`;
}

function loadLoved(): QueueItem[] {
	if (typeof window === 'undefined') return [];
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		if (!raw) return [];
		const parsed = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		return parsed
			.filter((it): it is QueueItem => Boolean(it && it.trackSourceId && it.sourceType))
			.slice(0, MAX_LOVED);
	} catch {
		return [];
	}
}

function createFavoritesStore() {
	let items = $state<QueueItem[]>(loadLoved());

	function persist(): void {
		if (typeof window === 'undefined') return;
		try {
			localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
		} catch {
			// ignore storage quota errors
		}
	}

	function isLoved(sourceType?: string | null, trackSourceId?: string | null): boolean {
		if (!sourceType || !trackSourceId) return false;
		const key = trackKey(sourceType, trackSourceId);
		return items.some((it) => trackKey(it.sourceType, it.trackSourceId) === key);
	}

	function toggle(item: QueueItem | null, notify = true): boolean {
		if (!item || !item.trackSourceId) return false;
		const key = trackKey(item.sourceType, item.trackSourceId);
		const exists = items.some((it) => trackKey(it.sourceType, it.trackSourceId) === key);
		if (exists) {
			items = items.filter((it) => trackKey(it.sourceType, it.trackSourceId) !== key);
			persist();
			if (notify) playbackToast.show('Removed from Loved Tracks', 'info');
			return false;
		}
		items = [{ ...item }, ...items].slice(0, MAX_LOVED);
		persist();
		if (notify) playbackToast.show(`Loved "${item.trackName || item.albumName}"`, 'info');
		return true;
	}

	function toggleNowPlaying(np: NowPlaying | null, currentQueueItem: QueueItem | null): boolean {
		if (currentQueueItem) return toggle(currentQueueItem, true);
		if (!np || !np.trackSourceId) return false;
		return toggle(
			{
				trackSourceId: np.trackSourceId,
				trackName: np.trackName || np.albumName,
				artistName: np.artistName,
				trackNumber: 1,
				albumId: np.albumId,
				albumName: np.albumName,
				coverUrl: np.coverUrl,
				sourceType: np.sourceType,
				artistId: np.artistId,
				streamUrl: np.streamUrl,
				format: np.format
			},
			true
		);
	}

	return {
		get items(): readonly QueueItem[] {
			return items;
		},
		get count(): number {
			return items.length;
		},
		isLoved,
		toggle,
		toggleNowPlaying,
		clear(): void {
			items = [];
			persist();
		}
	};
}

export const favoritesStore = createFavoritesStore();

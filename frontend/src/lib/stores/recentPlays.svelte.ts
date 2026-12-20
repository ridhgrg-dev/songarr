import type { QueueItem } from '$lib/player/types';

export interface RecentPlayEntry {
	item: QueueItem;
	playedAt: number;
}

const STORAGE_KEY = 'songarr_recent_plays_v1';
const MAX_RECENT = 24;

function loadRecent(): RecentPlayEntry[] {
	if (typeof window === 'undefined') return [];
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		if (!raw) return [];
		const parsed = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		return parsed
			.filter((entry): entry is RecentPlayEntry =>
				Boolean(
					entry && entry.item && entry.item.trackSourceId && typeof entry.playedAt === 'number'
				)
			)
			.slice(0, MAX_RECENT);
	} catch {
		return [];
	}
}

function createRecentPlaysStore() {
	let items = $state<RecentPlayEntry[]>(loadRecent());

	function persist(): void {
		if (typeof window === 'undefined') return;
		try {
			localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
		} catch {
			// ignore storage quota errors
		}
	}

	return {
		get items(): readonly RecentPlayEntry[] {
			return items;
		},

		record(track: QueueItem | null): void {
			if (!track || !track.trackSourceId || track.sourceType === 'youtube') return;
			const key = `${track.sourceType}:${track.trackSourceId}`;
			const filtered = items.filter((e) => `${e.item.sourceType}:${e.item.trackSourceId}` !== key);
			items = [{ item: { ...track }, playedAt: Date.now() }, ...filtered].slice(0, MAX_RECENT);
			persist();
		},

		clear(): void {
			items = [];
			persist();
		}
	};
}

export const recentPlaysStore = createRecentPlaysStore();

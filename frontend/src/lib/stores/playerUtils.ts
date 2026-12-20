import type { NowPlaying, QueueItem, QueueOrigin, RepeatMode, SourceType } from '$lib/player/types';
import { authStore } from '$lib/stores/authStore.svelte';
import { playbackToast } from '$lib/stores/playbackToast.svelte';

export const VOLUME_STORAGE_KEY = 'musicseerr_player_volume';
export const SESSION_STORAGE_KEY = 'musicseerr_player_session';
export const REPEAT_STORAGE_KEY = 'musicseerr_player_repeat';
export const AUTOPLAY_STORAGE_KEY = 'musicseerr_player_autoplay';

export type StoredSession = {
	nowPlaying: NowPlaying;
	queue: QueueItem[];
	currentIndex: number;
	progress: number;
	shuffleEnabled: boolean;
	shuffleOrder: number[];
};

export function shuffleArray(length: number): number[] {
	const arr = Array.from({ length }, (_, i) => i);
	for (let i = arr.length - 1; i > 0; i--) {
		const j = Math.floor(Math.random() * (i + 1));
		[arr[i], arr[j]] = [arr[j], arr[i]];
	}
	return arr;
}

export function stampOrigin(items: QueueItem[], origin: QueueOrigin): QueueItem[] {
	return items.map((item) => ({ ...item, queueOrigin: origin }));
}

export function stampSingleOrigin(item: QueueItem, origin: QueueOrigin): QueueItem {
	return { ...item, queueOrigin: origin };
}

export function normalizeSourceType(sourceType: SourceType | 'howler'): SourceType {
	return sourceType === 'howler' ? 'local' : sourceType;
}

export function migrateLegacyItem(
	item: QueueItem & { sourceType: SourceType | 'howler' }
): QueueItem {
	const sourceType = normalizeSourceType(item.sourceType);
	const availableSources = item.availableSources?.map((source) =>
		normalizeSourceType(source as SourceType | 'howler')
	);
	return {
		...item,
		sourceType,
		availableSources,
		queueOrigin: item.queueOrigin ?? 'context'
	};
}

export function showQueueMutationToast(action: 'queue' | 'next', count: number): void {
	const label = count === 1 ? 'track' : 'tracks';
	if (action === 'queue') {
		playbackToast.show(
			count === 1 ? 'Added track to queue' : `Added ${count} ${label} to queue`,
			'info'
		);
		return;
	}
	playbackToast.show(
		count === 1 ? 'Queued track to play next' : `Queued ${count} ${label} to play next`,
		'info'
	);
}

export function getStoredVolume(): number {
	try {
		const stored = localStorage.getItem(VOLUME_STORAGE_KEY);
		if (stored !== null) return Math.max(0, Math.min(100, Number(stored)));
	} catch {
		// Ignore errors
	}
	return 75;
}

export function storeVolume(volume: number): void {
	try {
		localStorage.setItem(VOLUME_STORAGE_KEY, String(volume));
	} catch {
		// Ignore errors
	}
}

export function getStoredSession(): StoredSession | null {
	const userId = authStore.user?.id;
	if (!userId) return null;
	try {
		// Legacy saves do not identify the account that created them.
		localStorage.removeItem(SESSION_STORAGE_KEY);
		const stored = localStorage.getItem(`${SESSION_STORAGE_KEY}.${encodeURIComponent(userId)}`);
		if (!stored) return null;
		const parsed = JSON.parse(stored);
		if (parsed && parsed.nowPlaying) return parsed as StoredSession;
	} catch {
		// Ignore errors
	}
	return null;
}

export function storeSessionData(data: StoredSession | null): void {
	const userId = authStore.user?.id;
	if (!userId) return;
	const key = `${SESSION_STORAGE_KEY}.${encodeURIComponent(userId)}`;
	try {
		if (data) {
			localStorage.setItem(key, JSON.stringify(data));
		} else {
			localStorage.removeItem(key);
		}
	} catch {
		// Ignore errors
	}
}

export function getStoredRepeatMode(): RepeatMode {
	try {
		const stored = localStorage.getItem(REPEAT_STORAGE_KEY);
		if (stored === 'off' || stored === 'all' || stored === 'one') return stored;
	} catch {
		// Ignore errors
	}
	return 'off';
}

export function storeRepeatMode(mode: RepeatMode): void {
	try {
		localStorage.setItem(REPEAT_STORAGE_KEY, mode);
	} catch {
		// Ignore errors
	}
}

export function getStoredAutoplayEnabled(): boolean {
	try {
		const stored = localStorage.getItem(AUTOPLAY_STORAGE_KEY);
		if (stored === 'false') return false;
		if (stored === 'true') return true;
	} catch {
		// Ignore errors
	}
	// Continuous playback is enabled by default for a seamless music player experience
	return true;
}

export function storeAutoplayEnabled(enabled: boolean): void {
	try {
		localStorage.setItem(AUTOPLAY_STORAGE_KEY, String(enabled));
	} catch {
		// Ignore errors
	}
}

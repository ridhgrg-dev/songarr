/**
 * Plexamp-style Offline Audio Downloads Cache.
 * Stores full audio streams in the browser Cache API ("songarr-offline-audio-v1") with
 * localStorage metadata so downloaded tracks & albums play instantaneously even offline.
 */
import type { QueueItem } from '$lib/player/types';
import { api } from '$lib/api/client';
import { getApiUrl } from '$lib/api/api-utils';
import { playbackToast } from '$lib/stores/playbackToast.svelte';

const CACHE_NAME = 'songarr-offline-audio-v1';
const META_KEY = 'songarr_offline_downloads_v1';

export interface OfflineEntry {
	key: string;
	item: QueueItem;
	cacheUrl: string;
	bytes: number;
	cachedAt: number;
}

function makeKey(sourceType?: string | null, trackSourceId?: string | null): string {
	if (!sourceType || !trackSourceId) return '';
	return `${sourceType}:${trackSourceId}`;
}

function loadMeta(): Record<string, OfflineEntry> {
	if (typeof window === 'undefined') return {};
	try {
		const raw = localStorage.getItem(META_KEY);
		if (!raw) return {};
		const parsed = JSON.parse(raw);
		return parsed && typeof parsed === 'object' ? (parsed as Record<string, OfflineEntry>) : {};
	} catch {
		return {};
	}
}

function saveMeta(entries: Record<string, OfflineEntry>): void {
	if (typeof window === 'undefined') return;
	try {
		localStorage.setItem(META_KEY, JSON.stringify(entries));
	} catch {
		// ignore quota errors
	}
}

function resolveStreamCacheUrl(item: QueueItem): string | null {
	if (item.sourceType === 'youtube') return null;
	if (item.streamUrl) {
		return item.streamUrl.startsWith('http') ? item.streamUrl : getApiUrl(item.streamUrl);
	}
	if (item.sourceType === 'local' && item.trackSourceId) {
		return getApiUrl(`/api/v1/stream/local/${encodeURIComponent(item.trackSourceId)}`);
	}
	return null;
}

function createOfflineCacheStore() {
	let entries = $state<Record<string, OfflineEntry>>(loadMeta());
	let downloadingKey = $state<string | null>(null);
	let batchProgress = $state<{ label: string; done: number; total: number } | null>(null);
	const blobUrls: Record<string, string> = Object.create(null);

	const isSupported = typeof window !== 'undefined' && 'caches' in window;

	return {
		get isSupported(): boolean {
			return isSupported;
		},
		get list(): OfflineEntry[] {
			return Object.values(entries).sort((a, b) => b.cachedAt - a.cachedAt);
		},
		get count(): number {
			return Object.keys(entries).length;
		},
		get totalBytes(): number {
			return Object.values(entries).reduce((sum, e) => sum + (e.bytes || 0), 0);
		},
		get downloadingKey(): string | null {
			return downloadingKey;
		},
		get batchProgress(): { label: string; done: number; total: number } | null {
			return batchProgress;
		},

		isCached(sourceType?: string | null, trackSourceId?: string | null): boolean {
			const k = makeKey(sourceType, trackSourceId);
			return Boolean(k && entries[k]);
		},

		async downloadTrack(item: QueueItem, silent = false): Promise<boolean> {
			if (!isSupported) {
				if (!silent) playbackToast.show('Offline downloads require HTTPS or localhost', 'warning');
				return false;
			}
			const url = resolveStreamCacheUrl(item);
			const key = makeKey(item.sourceType, item.trackSourceId);
			if (!url || !key) return false;
			if (entries[key]) return true;

			downloadingKey = key;
			try {
				const resp = await fetch(url, { credentials: 'include' });
				if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
				const clone = resp.clone();
				const blob = await resp.blob();
				const cache = await caches.open(CACHE_NAME);
				await cache.put(url, clone);

				const next = {
					...entries,
					[key]: {
						key,
						item: { ...item, streamUrl: item.streamUrl ?? url },
						cacheUrl: url,
						bytes: blob.size,
						cachedAt: Date.now()
					}
				};
				entries = next;
				saveMeta(next);
				if (!silent)
					playbackToast.show(`Downloaded "${item.trackName}" for offline playback`, 'info');
				return true;
			} catch {
				if (!silent) playbackToast.show(`Failed to download "${item.trackName}"`, 'error');
				return false;
			} finally {
				if (downloadingKey === key) downloadingKey = null;
			}
		},

		async downloadTracks(items: QueueItem[], label = 'Tracks'): Promise<number> {
			if (!isSupported || items.length === 0) return 0;
			let ok = 0;
			batchProgress = { label, done: 0, total: items.length };
			try {
				for (const item of items) {
					const success = await this.downloadTrack(item, true);
					if (success) ok++;
					batchProgress = { label, done: batchProgress.done + 1, total: items.length };
				}
				playbackToast.show(
					`Downloaded ${ok}/${items.length} tracks from ${label} for offline play`,
					'info'
				);
				return ok;
			} finally {
				batchProgress = null;
			}
		},

		async downloadStation(stationId: string, label: string, limit = 24): Promise<number> {
			if (!isSupported) {
				playbackToast.show('Offline downloads require HTTPS or localhost', 'warning');
				return 0;
			}
			try {
				const res = await api.post<{ label: string; tracks: QueueItem[] }>(
					`/api/v1/plexamp/stations/${encodeURIComponent(stationId)}/play?limit=${limit}`,
					{}
				);
				if (!res.tracks?.length) {
					playbackToast.show(`No tracks found for ${label}`, 'warning');
					return 0;
				}
				return await this.downloadTracks(res.tracks, res.label || label);
			} catch {
				playbackToast.show(`Could not download ${label}`, 'error');
				return 0;
			}
		},

		async resolvePlayableUrl(
			sourceType: string,
			trackSourceId: string,
			fallbackUrl: string
		): Promise<string> {
			if (!isSupported) return fallbackUrl;
			const key = makeKey(sourceType, trackSourceId);
			const entry = entries[key];
			if (!entry) return fallbackUrl;
			const existingBlob = blobUrls[key];
			if (existingBlob) return existingBlob;
			try {
				const cache = await caches.open(CACHE_NAME);
				const match = await cache.match(entry.cacheUrl);
				if (!match) return fallbackUrl;
				const blob = await match.blob();
				const objUrl = URL.createObjectURL(blob);
				blobUrls[key] = objUrl;
				return objUrl;
			} catch {
				return fallbackUrl;
			}
		},

		async removeTrack(sourceType: string, trackSourceId: string): Promise<void> {
			const key = makeKey(sourceType, trackSourceId);
			const entry = entries[key];
			if (!entry) return;
			const existingBlob = blobUrls[key];
			if (existingBlob) {
				URL.revokeObjectURL(existingBlob);
				delete blobUrls[key];
			}
			if (isSupported) {
				try {
					const cache = await caches.open(CACHE_NAME);
					await cache.delete(entry.cacheUrl);
				} catch {
					// ignore cache deletion errors
				}
			}
			const next = { ...entries };
			delete next[key];
			entries = next;
			saveMeta(next);
		},

		async clearAll(): Promise<void> {
			for (const key of Object.keys(blobUrls)) {
				URL.revokeObjectURL(blobUrls[key]);
				delete blobUrls[key];
			}
			if (isSupported) {
				try {
					await caches.delete(CACHE_NAME);
				} catch {
					// ignore
				}
			}
			entries = {};
			saveMeta({});
			playbackToast.show('Cleared offline downloads cache', 'info');
		}
	};
}

export const offlineCacheStore = createOfflineCacheStore();

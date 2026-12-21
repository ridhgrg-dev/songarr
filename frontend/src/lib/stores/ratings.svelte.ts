/**
 * Plexamp-style 5-star / half-star Track Ratings Store.
 * Persists immediately to localStorage and syncs transparently with /api/v1/plexamp/ratings.
 */
import { api } from '$lib/api/client';
import { API } from '$lib/constants';
import type { NowPlaying, QueueItem } from '$lib/player/types';
import { playbackToast } from '$lib/stores/playbackToast.svelte';

const STORAGE_KEY = 'songarr_plexamp_ratings_v1';

export interface RatedTrackRecord {
	track_key: string;
	source_type: string;
	track_source_id: string;
	rating: number;
	track_name: string;
	artist_name: string;
	album_name: string;
	album_id: string;
	cover_url?: string | null;
	stream_url?: string | null;
	format?: string | null;
	duration_seconds?: number | null;
	updated_at: number;
}

function makeKey(sourceType?: string | null, trackSourceId?: string | null): string {
	if (!sourceType || !trackSourceId) return '';
	return `${sourceType.toLowerCase()}:${trackSourceId}`;
}

function loadLocal(): Record<string, RatedTrackRecord> {
	if (typeof window === 'undefined') return {};
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		if (!raw) return {};
		const parsed = JSON.parse(raw);
		return parsed && typeof parsed === 'object' ? (parsed as Record<string, RatedTrackRecord>) : {};
	} catch {
		return {};
	}
}

function saveLocal(map: Record<string, RatedTrackRecord>): void {
	if (typeof window === 'undefined') return;
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
	} catch {
		// ignore quota errors
	}
}

function createRatingsStore() {
	let map = $state<Record<string, RatedTrackRecord>>(loadLocal());
	let loadedFromServer = false;

	return {
		get all(): RatedTrackRecord[] {
			return Object.values(map).sort((a, b) => b.rating - a.rating || b.updated_at - a.updated_at);
		},

		get count(): number {
			return Object.keys(map).length;
		},

		getRating(sourceType?: string | null, trackSourceId?: string | null): number {
			const k = makeKey(sourceType, trackSourceId);
			return k ? (map[k]?.rating ?? 0) : 0;
		},

		async syncFromServer(): Promise<void> {
			if (loadedFromServer) return;
			loadedFromServer = true;
			try {
				const rows = await api.get<RatedTrackRecord[]>('/api/v1/plexamp/ratings');
				const next: Record<string, RatedTrackRecord> = { ...map };
				for (const r of rows) {
					if (r.track_key && r.rating > 0) {
						next[r.track_key] = r;
					}
				}
				map = next;
				saveLocal(next);
			} catch {
				loadedFromServer = false;
			}
		},

		async setRatingForTrack(
			np: NowPlaying | null,
			queueItem: QueueItem | null,
			rating: number
		): Promise<void> {
			const sourceType = queueItem?.sourceType ?? np?.sourceType;
			const trackSourceId = queueItem?.trackSourceId ?? np?.trackSourceId;
			if (!sourceType || !trackSourceId) return;

			const clamped = Math.round(Math.max(0, Math.min(5, rating)) * 2) / 2;
			const key = makeKey(sourceType, trackSourceId);
			const current = map[key]?.rating ?? 0;
			const finalRating = current === clamped ? 0 : clamped;

			const next = { ...map };
			if (finalRating <= 0) {
				delete next[key];
			} else {
				next[key] = {
					track_key: key,
					source_type: sourceType,
					track_source_id: trackSourceId,
					rating: finalRating,
					track_name: queueItem?.trackName ?? np?.trackName ?? np?.albumName ?? 'Track',
					artist_name: queueItem?.artistName ?? np?.artistName ?? '',
					album_name: queueItem?.albumName ?? np?.albumName ?? '',
					album_id: queueItem?.albumId ?? np?.albumId ?? trackSourceId,
					cover_url: queueItem?.coverUrl ?? np?.coverUrl ?? null,
					stream_url: queueItem?.streamUrl ?? null,
					format: queueItem?.format ?? np?.format ?? null,
					duration_seconds: queueItem?.duration ?? null,
					updated_at: Date.now() / 1000
				};
			}
			map = next;
			saveLocal(next);

			if (finalRating > 0) {
				playbackToast.show(`Rated ${finalRating}★`, 'info');
			} else {
				playbackToast.show('Cleared track rating', 'info');
			}

			try {
				await api.put('/api/v1/plexamp/ratings', {
					source_type: sourceType,
					track_source_id: trackSourceId,
					rating: finalRating,
					track_name: queueItem?.trackName ?? np?.trackName ?? np?.albumName ?? '',
					artist_name: queueItem?.artistName ?? np?.artistName ?? '',
					album_name: queueItem?.albumName ?? np?.albumName ?? '',
					album_id: queueItem?.albumId ?? np?.albumId ?? '',
					cover_url: queueItem?.coverUrl ?? np?.coverUrl ?? null,
					stream_url: queueItem?.streamUrl ?? null,
					format: queueItem?.format ?? np?.format ?? null,
					duration_seconds: queueItem?.duration ?? null
				});
			} catch {
				// Local rating stays saved even when offline
			}
		},

		toQueueItems(minRating = 3.5): QueueItem[] {
			return Object.values(map)
				.filter((r) => r.rating >= minRating && (r.stream_url || r.source_type === 'local'))
				.sort((a, b) => b.rating - a.rating || b.updated_at - a.updated_at)
				.map((r) => {
					const src = (r.source_type || 'local') as QueueItem['sourceType'];
					return {
						trackSourceId: r.track_source_id,
						trackName: r.track_name,
						artistName: r.artist_name,
						trackNumber: 1,
						albumId: r.album_id || r.track_source_id,
						albumName: r.album_name,
						coverUrl: r.cover_url ?? null,
						sourceType: src,
						availableSources: [src],
						streamUrl:
							r.stream_url ?? (src === 'local' ? API.stream.local(r.track_source_id) : undefined),
						format: r.format ?? undefined,
						duration: r.duration_seconds ?? undefined
					};
				});
		}
	};
}

export const ratingsStore = createRatingsStore();

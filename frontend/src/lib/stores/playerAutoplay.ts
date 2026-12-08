import { api } from '$lib/api/client';
import { API } from '$lib/constants';
import { buildQueueItemsFromLocal } from '$lib/player/queueHelpers';
import type { QueueItem, SourceType } from '$lib/player/types';
import type { LocalRadioResponse } from '$lib/types';

export interface AutoplayFetchParams {
	sourceType: SourceType;
	genre?: string | null;
	artist?: string | null;
	currentTrackSourceId?: string | null;
	excludeTrackIds: string[];
	count?: number;
}

export interface AutoplayFetchResult {
	items: QueueItem[];
	label: string;
}

interface NavidromeSongPayload {
	id: string;
	title: string;
	artist?: string;
	album?: string;
	album_id?: string;
	track?: number;
	disc_number?: number;
	duration?: number;
	suffix?: string;
	cover_url?: string | null;
}

interface JellyfinTrackPayload {
	id: string;
	name: string;
	artists?: string[];
	album_artist?: string;
	album?: string;
	album_id?: string;
	index_number?: number;
	parent_index_number?: number;
	duration_seconds?: number;
	cover_url?: string | null;
}

function dedupeAndStamp(items: QueueItem[], excludeKeys: Set<string>): QueueItem[] {
	const seen = new Set<string>(excludeKeys);
	const result: QueueItem[] = [];
	for (const item of items) {
		const key = `${item.sourceType}:${item.trackSourceId}`;
		if (seen.has(key)) continue;
		seen.add(key);
		result.push({ ...item, queueOrigin: 'autoplay' });
	}
	return result;
}

async function fetchLocalRadio(
	params: AutoplayFetchParams,
	excludeKeys: Set<string>
): Promise<AutoplayFetchResult> {
	const url = API.local.radio({
		genre: params.genre ?? undefined,
		artist: params.artist ?? undefined,
		exclude: params.excludeTrackIds,
		count: params.count ?? 12
	});
	const res = await api.get<LocalRadioResponse>(url);
	const built = (res.items ?? []).flatMap(({ album, tracks }) =>
		buildQueueItemsFromLocal(tracks, {
			albumId: album.musicbrainz_id || String(album.lidarr_album_id),
			albumName: album.name,
			artistName: album.artist_name,
			coverUrl: album.cover_url ?? null,
			artistId: album.artist_mbid ?? undefined
		})
	);
	const fresh = dedupeAndStamp(built, excludeKeys);
	return {
		items: fresh.length > 0 ? fresh : built.map((item) => ({ ...item, queueOrigin: 'autoplay' })),
		label: res.label || (params.genre ? `${params.genre} Radio` : 'All-Genre Radio')
	};
}

async function fetchNavidromeRadio(
	params: AutoplayFetchParams,
	excludeKeys: Set<string>
): Promise<AutoplayFetchResult> {
	const count = params.count ?? 12;
	const url = API.navidromeLibrary.random(count, params.genre ?? undefined);
	const data = await api.get<{ songs?: NavidromeSongPayload[] } | NavidromeSongPayload[]>(url);
	const songs = Array.isArray(data) ? data : (data.songs ?? []);
	const built: QueueItem[] = songs.map((s, idx) => ({
		trackSourceId: s.id,
		trackName: s.title,
		artistName: s.artist || 'Unknown Artist',
		trackNumber: s.track ?? idx + 1,
		discNumber: s.disc_number ?? 1,
		albumId: s.album_id || s.id,
		albumName: s.album || 'Unknown Album',
		coverUrl: s.cover_url ?? null,
		sourceType: 'navidrome',
		streamUrl: API.stream.navidrome(s.id),
		format: s.suffix,
		duration: s.duration,
		queueOrigin: 'autoplay'
	}));
	const fresh = dedupeAndStamp(built, excludeKeys);
	return {
		items: fresh.length > 0 ? fresh : built,
		label: params.genre ? `${params.genre} Radio` : 'Navidrome Radio'
	};
}

async function fetchJellyfinRadio(
	params: AutoplayFetchParams,
	excludeKeys: Set<string>
): Promise<AutoplayFetchResult> {
	const count = params.count ?? 12;
	let url: string | null = null;
	if (params.genre) {
		url = API.jellyfinLibrary.instantMixByGenre(params.genre, count);
	} else if (params.currentTrackSourceId) {
		url = API.jellyfinLibrary.instantMix(params.currentTrackSourceId, count);
	}
	if (!url) return { items: [], label: 'Jellyfin Radio' };
	const data = await api.get<{ items?: JellyfinTrackPayload[] } | JellyfinTrackPayload[]>(url);
	const tracks = Array.isArray(data) ? data : (data.items ?? []);
	const built: QueueItem[] = tracks.map((t, idx) => ({
		trackSourceId: t.id,
		trackName: t.name,
		artistName: t.artists?.[0] || t.album_artist || 'Unknown Artist',
		trackNumber: t.index_number ?? idx + 1,
		discNumber: t.parent_index_number ?? 1,
		albumId: t.album_id || t.id,
		albumName: t.album || 'Unknown Album',
		coverUrl: t.cover_url ?? null,
		sourceType: 'jellyfin',
		streamUrl: API.stream.jellyfin(t.id),
		duration: t.duration_seconds,
		queueOrigin: 'autoplay'
	}));
	const fresh = dedupeAndStamp(built, excludeKeys);
	return {
		items: fresh.length > 0 ? fresh : built,
		label: params.genre ? `${params.genre} Radio` : 'Jellyfin Radio'
	};
}

export async function fetchContinuousRadioBatch(
	params: AutoplayFetchParams,
	existingQueue: QueueItem[]
): Promise<AutoplayFetchResult> {
	const excludeKeys = new Set<string>(
		existingQueue.map((item) => `${item.sourceType}:${item.trackSourceId}`)
	);
	try {
		if (params.sourceType === 'local') {
			return await fetchLocalRadio(params, excludeKeys);
		}
		if (params.sourceType === 'navidrome') {
			return await fetchNavidromeRadio(params, excludeKeys);
		}
		if (params.sourceType === 'jellyfin') {
			return await fetchJellyfinRadio(params, excludeKeys);
		}
		// Fallback to local radio if available for other sources (e.g., plex/youtube)
		return await fetchLocalRadio(params, excludeKeys);
	} catch {
		return {
			items: [],
			label: params.genre ? `${params.genre} Radio` : 'Library Radio'
		};
	}
}

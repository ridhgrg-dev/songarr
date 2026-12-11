<script lang="ts">
	import { getCoverUrl } from '$lib/utils/errorHandling';
	import { playerStore } from '$lib/stores/player.svelte';

	const track = $derived(playerStore.nowPlaying);
	const active = $derived(playerStore.isPlayerVisible && !!track && track.sourceType !== 'youtube');

	function resolveArtworkUrl(coverUrl: string | null, albumId: string): string | null {
		const raw = getCoverUrl(coverUrl, albumId);
		if (!raw) return null;
		const sized = raw.includes('size=250') ? raw.replace('size=250', 'size=500') : raw;
		try {
			return new URL(sized, window.location.origin).href;
		} catch {
			return sized;
		}
	}

	$effect(() => {
		if (!active || !('mediaSession' in navigator)) return;

		const media = navigator.mediaSession;
		const handlers: Array<[MediaSessionAction, MediaSessionActionHandler]> = [
			['play', () => playerStore.play()],
			['pause', () => playerStore.pause()],
			['nexttrack', () => playerStore.nextTrack()],
			['previoustrack', () => playerStore.previousTrack()],
			[
				'seekto',
				({ seekTime }) => {
					if (seekTime !== undefined && playerStore.isSeekable) playerStore.seekTo(seekTime);
				}
			]
		];

		const registered = handlers.filter(([action, handler]) => {
			try {
				media.setActionHandler(action, handler);
				return true;
			} catch {
				// Browser support varies by action.
				return false;
			}
		});
		return () => {
			for (const [action] of registered) media.setActionHandler(action, null);
			media.metadata = null;
			media.playbackState = 'none';
			try {
				media.setPositionState?.();
			} catch {
				// ignore
			}
		};
	});

	$effect(() => {
		if (!active || !track || !('mediaSession' in navigator) || typeof MediaMetadata === 'undefined')
			return;
		const artworkSrc = resolveArtworkUrl(track.coverUrl, track.albumId);
		navigator.mediaSession.metadata = new MediaMetadata({
			title: track.trackName || track.albumName,
			artist: track.artistName,
			album: track.albumName,
			artwork: artworkSrc ? [{ src: artworkSrc, sizes: '500x500' }] : []
		});
	});

	$effect(() => {
		if (!active || !('mediaSession' in navigator)) return;
		const state = playerStore.playbackState;
		// Keep 'playing' during loading/buffering track transitions so iOS Now Playing
		// does not treat a track switch as a user pause.
		navigator.mediaSession.playbackState =
			state === 'playing' || state === 'loading' || state === 'buffering' ? 'playing' : 'paused';
	});

	$effect(() => {
		if (!active || !('mediaSession' in navigator) || !navigator.mediaSession.setPositionState)
			return;
		if (playerStore.playbackState === 'loading') return;
		const duration = playerStore.duration;
		const position = playerStore.progress;
		try {
			if (
				!playerStore.isSeekable ||
				!Number.isFinite(duration) ||
				duration <= 0 ||
				!Number.isFinite(position)
			) {
				navigator.mediaSession.setPositionState();
				return;
			}
			navigator.mediaSession.setPositionState({
				duration,
				position: Math.max(0, Math.min(position, duration))
			});
		} catch {
			// Safari can reject setPositionState during track transitions.
		}
	});
</script>

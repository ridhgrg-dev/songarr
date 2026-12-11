<script lang="ts">
	import { getApiUrl } from '$lib/api/api-utils';
	import { playerStore } from '$lib/stores/player.svelte';

	const track = $derived(playerStore.nowPlaying);
	const active = $derived(playerStore.isPlayerVisible && !!track && track.sourceType !== 'youtube');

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
			media.setPositionState?.();
		};
	});

	$effect(() => {
		if (!active || !track || !('mediaSession' in navigator) || typeof MediaMetadata === 'undefined')
			return;
		navigator.mediaSession.metadata = new MediaMetadata({
			title: track.trackName || track.albumName,
			artist: track.artistName,
			album: track.albumName,
			artwork: track.coverUrl ? [{ src: getApiUrl(track.coverUrl) }] : []
		});
	});

	$effect(() => {
		if (!active || !('mediaSession' in navigator)) return;
		navigator.mediaSession.playbackState = playerStore.isPlaying ? 'playing' : 'paused';
	});

	$effect(() => {
		if (!active || !('mediaSession' in navigator) || !navigator.mediaSession.setPositionState)
			return;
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

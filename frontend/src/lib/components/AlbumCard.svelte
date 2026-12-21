<script lang="ts">
	import type { Album, EnrichmentSource } from '$lib/types';
	import { colors } from '$lib/colors';
	import { albumHref } from '$lib/utils/entityRoutes';
	import { libraryStore } from '$lib/stores/library';
	import { integrationStore } from '$lib/stores/integration';
	import { requestAlbum } from '$lib/utils/albumRequest';
	import { toggleAlbumMonitored } from '$lib/utils/monitorAlbum';
	import { toastStore } from '$lib/stores/toast';
	import { formatListenCount } from '$lib/utils/formatting';
	import { getListenTitle } from '$lib/utils/enrichment';
	import { Download, Music2 } from 'lucide-svelte';
	import AlbumImage from './AlbumImage.svelte';
	import LibraryBadge from './LibraryBadge.svelte';
	import AlbumCardOverlay from './AlbumCardOverlay.svelte';

	interface Props {
		album: Album;
		enrichmentSource?: EnrichmentSource;
		onadded?: (() => void) | undefined;
		onremoved?: (() => void) | undefined;
	}

	let {
		album = $bindable(),
		enrichmentSource = 'none',
		onadded = undefined,
		onremoved = undefined
	}: Props = $props();

	let listenTitle = $derived(getListenTitle(enrichmentSource, 'album'));

	let requesting = $state(false);
	let monitoredLoading = $state(false);

	let inLibrary = $derived(
		libraryStore.isInLibrary(album.musicbrainz_id) || album.in_library || false
	);
	let isRequested = $derived(
		!inLibrary &&
			!album.in_library &&
			(album.requested || libraryStore.isRequested(album.musicbrainz_id))
	);
	let isMonitored = $derived(
		!inLibrary &&
			!isRequested &&
			(album.monitored || libraryStore.isMonitored(album.musicbrainz_id))
	);

	async function handleRequest(e: Event) {
		e.preventDefault();
		e.stopPropagation();
		requesting = true;
		try {
			const result = await requestAlbum(album.musicbrainz_id, {
				artist: album.artist ?? undefined,
				album: album.title,
				year: album.year ?? undefined
			});
			if (result.success) {
				onadded?.();
			}
		} finally {
			requesting = false;
		}
	}

	async function handleToggleMonitored() {
		monitoredLoading = true;
		try {
			await toggleAlbumMonitored(album.musicbrainz_id, false);
			album.monitored = false;
			album = album;
		} catch {
			toastStore.show({ message: 'Failed to update monitoring status', type: 'error' });
		} finally {
			monitoredLoading = false;
		}
	}

	function handleDeleted() {
		album.in_library = false;
		album.requested = false;
		album.monitored = false;
		album = album;
		onremoved?.();
	}

	function getTypeBadgeClass(type: string): string {
		const lower = type.toLowerCase();
		if (lower.includes('ep')) return 'badge-warning';
		if (lower.includes('single')) return 'badge-info';
		if (lower.includes('compilation')) return 'badge-secondary';
		if (lower.includes('live')) return 'badge-error';
		return 'badge-ghost';
	}
</script>

<div class="w-full shrink-0 group relative">
	<a
		href={albumHref(album.musicbrainz_id)}
		class="block h-full relative z-0 transition-transform active:scale-[0.97]"
		aria-label="Open {album.title}"
	>
		<figure
			class="aspect-square overflow-hidden relative rounded-lg bg-[#1a1a22] shadow-md ring-1 ring-white/[0.06] transition-shadow duration-200 group-hover:shadow-xl group-hover:ring-white/15"
		>
			<AlbumImage
				mbid={album.musicbrainz_id}
				customUrl={album.cover_url}
				remoteUrl={album.album_thumb_url ?? null}
				alt={album.title}
				size="full"
				rounded="none"
				className="w-full h-full transition-transform duration-300 group-hover:scale-[1.03]"
			/>
			{#if inLibrary}
				<AlbumCardOverlay
					mbid={album.musicbrainz_id}
					albumName={album.title}
					artistName={album.artist || 'Unknown'}
					coverUrl={album.cover_url ?? album.album_thumb_url ?? null}
				/>
			{:else if $integrationStore.lidarr && !isRequested}
				<button
					type="button"
					class="absolute bottom-2 right-2 z-20 flex h-9 w-9 items-center justify-center rounded-full [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 group-focus-within:opacity-100 transition-all duration-200 border-none shadow-lg hover:scale-105 active:scale-95"
					style="background-color: {colors.primary}; color: {colors.secondary};"
					onclick={handleRequest}
					disabled={requesting}
					aria-label="Request {album.title}"
				>
					{#if requesting}
						<span class="loading loading-spinner loading-xs" style="color: {colors.secondary};"
						></span>
					{:else}
						<Download class="h-4 w-4" color={colors.secondary} strokeWidth={2.5} />
					{/if}
				</button>
			{/if}
		</figure>

		<div class="pt-2 px-0.5">
			<h2 class="text-[13px] font-semibold leading-snug text-white line-clamp-1">
				{album.title}
			</h2>
			<p class="text-xs text-white/55 line-clamp-1 mt-0.5">
				{#if album.artist}
					{album.artist}
				{:else if album.year}
					{album.year}
				{:else}
					Album
				{/if}
				{#if album.artist && album.year}
					<span class="opacity-50 mx-1">·</span>
					{album.year}
				{/if}
			</p>

			{#if album.listen_count != null}
				<div class="flex items-center gap-1 mt-1">
					{#if enrichmentSource === 'lastfm'}
						<span class="text-[10px] font-medium text-white/45" title={listenTitle}>
							{formatListenCount(album.listen_count, true)} plays
						</span>
					{:else if enrichmentSource === 'listenbrainz'}
						<span class="text-[10px] font-medium text-white/45" title={listenTitle}>
							{formatListenCount(album.listen_count, true)} listens
						</span>
					{:else}
						<span
							class="text-[10px] font-medium text-white/45 inline-flex items-center gap-1"
							title={listenTitle}
						>
							<Music2 class="inline h-2.5 w-2.5" />
							{formatListenCount(album.listen_count, true)}
						</span>
					{/if}
				</div>
			{/if}
		</div>
	</a>

	<div class="absolute top-1.5 left-1.5 z-20 flex flex-col items-start gap-1">
		{#if album.type_info && album.type_info !== 'Album'}
			<span class="badge badge-xs {getTypeBadgeClass(album.type_info)} backdrop-blur-md"
				>{album.type_info}</span
			>
		{/if}
		{#if $integrationStore.lidarr}
			{#if inLibrary}
				<LibraryBadge
					status="library"
					musicbrainzId={album.musicbrainz_id}
					albumTitle={album.title}
					artistName={album.artist || 'Unknown'}
					ondeleted={handleDeleted}
				/>
			{:else if isRequested}
				<LibraryBadge
					status="requested"
					musicbrainzId={album.musicbrainz_id}
					albumTitle={album.title}
					artistName={album.artist || 'Unknown'}
					ondeleted={handleDeleted}
				/>
			{:else if isMonitored}
				<LibraryBadge
					status="monitored"
					musicbrainzId={album.musicbrainz_id}
					albumTitle={album.title}
					artistName={album.artist || 'Unknown'}
					ontogglemonitored={handleToggleMonitored}
					{monitoredLoading}
				/>
			{/if}
		{/if}
	</div>
</div>

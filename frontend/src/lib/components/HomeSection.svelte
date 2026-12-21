<script lang="ts">
	import type {
		HomeSection as HomeSectionType,
		HomeArtist,
		HomeAlbum,
		HomeTrack,
		HomeGenre
	} from '$lib/types';
	import type { Snippet } from 'svelte';
	import {
		ArrowRight,
		X,
		Check,
		Bookmark,
		Disc3,
		Music2,
		Tv,
		Sparkles,
		Search
	} from 'lucide-svelte';
	import { goto } from '$app/navigation';
	import { albumHrefOrNull, artistHrefOrNull } from '$lib/utils/entityRoutes';
	import { formatListenCount, formatListenedAt } from '$lib/utils/formatting';
	import { integrationStore } from '$lib/stores/integration';
	import { libraryStore } from '$lib/stores/library';
	import ArtistImage from './ArtistImage.svelte';
	import AlbumImage from './AlbumImage.svelte';
	import AlbumCardOverlay from './AlbumCardOverlay.svelte';
	import AlbumRequestButton from './AlbumRequestButton.svelte';
	import HorizontalCarousel from './HorizontalCarousel.svelte';
	import SourceBadge from './SourceBadge.svelte';
	import TrackPreviewButton from './TrackPreviewButton.svelte';

	interface Props {
		section: HomeSectionType;
		showConnectCard?: boolean;
		headerLink?: string | null;
		headerActions?: Snippet;
		hideHeader?: boolean;
		showPreview?: boolean;
	}

	let {
		section,
		showConnectCard = true,
		headerLink = null,
		headerActions,
		hideHeader = false,
		showPreview = true
	}: Props = $props();

	function getGenreHref(genre: HomeGenre): string {
		return `/genre?name=${encodeURIComponent(genre.name)}`;
	}

	function handleAlbumSearch(album: HomeAlbum) {
		const query = [album.artist_name, album.name].filter(Boolean).join(' ').trim();
		if (query) {
			goto(`/search/albums?q=${encodeURIComponent(query)}`);
		}
	}

	function handleTrackAlbumSearch(track: HomeTrack) {
		const query = [track.artist_name, track.album_name || track.name]
			.filter(Boolean)
			.join(' ')
			.trim();
		if (query) {
			goto(`/search/albums?q=${encodeURIComponent(query)}`);
		}
	}

	function isArtist(item: HomeArtist | HomeAlbum | HomeTrack | HomeGenre): item is HomeArtist {
		return section.type === 'artists';
	}

	function isAlbum(item: HomeArtist | HomeAlbum | HomeTrack | HomeGenre): item is HomeAlbum {
		return section.type === 'albums';
	}

	function isTrack(item: HomeArtist | HomeAlbum | HomeTrack | HomeGenre): item is HomeTrack {
		return section.type === 'tracks';
	}

	function isGenre(item: HomeArtist | HomeAlbum | HomeTrack | HomeGenre): item is HomeGenre {
		return section.type === 'genres';
	}
</script>

<section class="mb-6 sm:mb-8">
	{#if !hideHeader}
		<div class="flex items-center justify-between mb-3">
			<div class="flex items-center gap-2">
				{#if headerLink}
					<a href={headerLink} class="plexamp-section-title hover:opacity-85 transition-opacity">
						{section.title}
					</a>
				{:else}
					<h2 class="plexamp-section-title">{section.title}</h2>
				{/if}
				<SourceBadge source={section.source ?? undefined} />
			</div>
			{#if headerActions}
				{@render headerActions()}
			{/if}
			{#if headerLink}
				<a
					href={headerLink}
					class="text-xs font-semibold text-white/45 hover:text-white transition-colors flex items-center gap-0.5"
				>
					See all
					<ArrowRight class="w-3.5 h-3.5" />
				</a>
			{/if}
		</div>
	{/if}

	{#if section.items.length === 0 && section.fallback_message && showConnectCard}
		<div class="card bg-base-200 border border-dashed border-base-300">
			<div class="card-body items-center text-center py-6 sm:py-8">
				<div class="text-3xl sm:text-4xl mb-2">
					{#if section.connect_service === 'listenbrainz'}
						<Music2 class="h-5 w-5" />
					{:else if section.connect_service === 'jellyfin'}
						<Tv class="h-5 w-5" />
					{:else if section.connect_service === 'lastfm'}
						<Music2 class="h-5 w-5" />
					{:else}
						<Sparkles class="h-5 w-5" />
					{/if}
				</div>
				<p class="text-base-content/70 text-sm">{section.fallback_message}</p>
				{#if section.connect_service}
					<a href="/settings" class="btn btn-primary btn-sm mt-2">
						Connect {section.connect_service === 'listenbrainz'
							? 'ListenBrainz'
							: section.connect_service === 'lastfm'
								? 'Last.fm'
								: section.connect_service === 'jellyfin'
									? 'Jellyfin'
									: section.connect_service}
					</a>
				{/if}
			</div>
		</div>
	{:else if section.type === 'genres'}
		<div class="flex flex-wrap gap-2">
			{#each section.items as item, i (`${item.name}-${i}`)}
				{#if isGenre(item)}
					<a href={getGenreHref(item)} class="btn btn-sm btn-outline">
						{item.name}
						{#if item.listen_count}
							<span class="badge badge-ghost badge-xs ml-1"
								>{formatListenCount(item.listen_count)}</span
							>
						{/if}
					</a>
				{/if}
			{/each}
		</div>
	{:else}
		<HorizontalCarousel class="-mx-4 px-4 sm:mx-0 sm:px-0 pb-2">
			{#each section.items as item, i (`${item.name}-${i}`)}
				{#if isArtist(item)}
					{@const artistHref = artistHrefOrNull(item.mbid)}
					<div class="w-32 sm:w-36 md:w-40 shrink-0">
						<svelte:element
							this={artistHref ? 'a' : 'div'}
							href={artistHref ?? undefined}
							data-sveltekit-preload-data={artistHref ? 'hover' : undefined}
							class="group block w-full text-center transition-transform {artistHref
								? 'cursor-pointer active:scale-[0.97]'
								: 'cursor-default opacity-80'}"
						>
							<figure class="flex justify-center relative">
								<ArtistImage mbid={item.mbid ?? ''} alt={item.name} size="md" lazy={true} />
								{#if !item.mbid}
									<div
										class="absolute top-1 left-1 badge badge-ghost badge-xs"
										title="Not linked to MusicBrainz"
									>
										<X class="w-3 h-3" />
									</div>
								{/if}
								{#if item.in_library}
									<div class="absolute bottom-1 right-2 badge badge-success badge-xs">
										<Check class="w-3 h-3" />
									</div>
								{/if}
							</figure>
							<div class="pt-2 px-1">
								<h3 class="text-[13px] font-semibold text-white line-clamp-1">{item.name}</h3>
								{#if item.listen_count}
									<p class="text-[11px] text-white/45 mt-0.5">
										{formatListenCount(item.listen_count)}
									</p>
								{/if}
							</div>
						</svelte:element>
					</div>
				{:else if isAlbum(item)}
					{@const albumHref = albumHrefOrNull(item.mbid)}
					{@const isItemRequested = item.requested || libraryStore.isRequested(item.mbid)}
					<div class="w-34 sm:w-38 md:w-42 shrink-0">
						<svelte:element
							this={albumHref ? 'a' : 'div'}
							href={albumHref ?? undefined}
							class="block w-full group transition-transform {albumHref
								? 'cursor-pointer active:scale-[0.97]'
								: 'cursor-default opacity-90'}"
						>
							<figure
								class="aspect-square overflow-hidden relative rounded-lg bg-[#1a1a22] shadow-md ring-1 ring-white/[0.06] group-hover:ring-white/15 transition-all"
							>
								<AlbumImage
									mbid={item.mbid || ''}
									alt={item.name}
									size="md"
									rounded="none"
									className="w-full h-full transition-transform duration-300 group-hover:scale-[1.03]"
									customUrl={item.image_url || null}
								/>
								{#if item.in_library}
									<div class="absolute top-1.5 left-1.5 z-20 badge badge-success badge-xs">
										<Check class="w-3 h-3" />
									</div>
								{:else if item.monitored && !item.requested}
									<div class="absolute top-1.5 left-1.5 z-20 badge badge-neutral badge-xs">
										<Bookmark class="w-3 h-3" />
									</div>
								{/if}
								{#if item.mbid && item.in_library}
									<AlbumCardOverlay
										mbid={item.mbid}
										albumName={item.name}
										artistName={item.artist_name || 'Unknown'}
										coverUrl={item.image_url || null}
										size="sm"
									/>
								{/if}
								{#if !item.mbid}
									<button
										type="button"
										class="btn btn-ghost btn-xs btn-circle absolute bottom-1.5 right-1.5 bg-black/50"
										title="Search album"
										onclick={(e) => {
											e.stopPropagation();
											handleAlbumSearch(item);
										}}
									>
										<Search class="w-3 h-3" />
									</button>
								{/if}
							</figure>
							<div class="pt-2 px-0.5">
								<h3 class="text-[13px] font-semibold text-white line-clamp-1">{item.name}</h3>
								{#if item.artist_name}
									<p class="text-xs text-white/55 line-clamp-1 mt-0.5">{item.artist_name}</p>
								{/if}
							</div>
						</svelte:element>
						{#if item.mbid && (($integrationStore.lidarr && !item.in_library && !isItemRequested) || showPreview)}
							<div class="flex items-center gap-1 mt-1.5 pb-1">
								{#if $integrationStore.lidarr && !item.in_library && !isItemRequested}
									<AlbumRequestButton
										mbid={item.mbid}
										artistName={item.artist_name ?? ''}
										albumName={item.name}
										artistMbid={item.artist_mbid ?? undefined}
									/>
								{/if}
								{#if showPreview}
									<TrackPreviewButton
										artist={item.artist_name ?? ''}
										track={item.name}
										ytConfigured={$integrationStore.youtube_api}
										size="sm"
										albumId={item.mbid}
										coverUrl={item.image_url}
										artistId={item.artist_mbid ?? undefined}
									/>
								{/if}
							</div>
						{/if}
					</div>
				{:else if isTrack(item)}
					{@const trackArtistHref = artistHrefOrNull(item.artist_mbid)}
					<div class="w-56 sm:w-64 md:w-72 shrink-0">
						<svelte:element
							this={trackArtistHref ? 'a' : 'div'}
							href={trackArtistHref ?? undefined}
							class="flex items-center gap-3 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] overflow-hidden pr-2.5 w-full transition-colors {trackArtistHref
								? 'cursor-pointer active:scale-[0.98]'
								: 'cursor-default opacity-90'}"
						>
							<figure class="w-14 h-14 shrink-0 bg-[#1a1a22]">
								{#if item.image_url}
									<img
										src={item.image_url}
										alt={item.album_name || item.name}
										class="w-full h-full object-cover"
									/>
								{:else}
									<div class="w-full h-full flex items-center justify-center">
										<Disc3 class="h-5 w-5 text-white/20" />
									</div>
								{/if}
							</figure>
							<div class="min-w-0 flex-1 py-1.5">
								<h3 class="text-[13px] font-semibold text-white line-clamp-1">{item.name}</h3>
								{#if item.artist_name}
									<p class="text-xs text-white/55 line-clamp-1">{item.artist_name}</p>
								{/if}
								{#if item.listened_at}
									<p class="text-[10px] text-white/40">{formatListenedAt(item.listened_at)}</p>
								{/if}
							</div>
							{#if !item.artist_mbid}
								<button
									type="button"
									class="btn btn-ghost btn-xs btn-circle shrink-0"
									title="Search album"
									onclick={(e) => {
										e.stopPropagation();
										handleTrackAlbumSearch(item);
									}}
								>
									<Search class="w-3.5 h-3.5" />
								</button>
							{/if}
						</svelte:element>
					</div>
				{/if}
			{/each}
		</HorizontalCarousel>
	{/if}
</section>

<script lang="ts">
	import {
		Shield,
		Music,
		CircleAlert,
		Clock3,
		Disc3,
		Heart,
		Play,
		Radio,
		RefreshCw,
		Shuffle,
		Sparkles,
		Compass,
		ChevronRight
	} from 'lucide-svelte';
	import HomeSection from '$lib/components/HomeSection.svelte';
	import WeeklyExploration from '$lib/components/WeeklyExploration.svelte';
	import GenreGrid from '$lib/components/GenreGrid.svelte';
	import type {
		HomeSection as HomeSectionType,
		WeeklyExplorationSection as WeeklyExplorationSectionType
	} from '$lib/types';
	import { type MusicSource, isMusicSource } from '$lib/stores/musicSource';
	import CarouselSkeleton from '$lib/components/CarouselSkeleton.svelte';
	import { removeQueueCachedData } from '$lib/utils/discoverQueueCache';
	import HomeSectionNowPlaying from '$lib/components/HomeSectionNowPlaying.svelte';
	import { getHomeQuery } from '$lib/queries/HomeQuery.svelte';
	import type { PageProps } from './$types';
	import { PersistedState } from 'runed';
	import { PAGE_SOURCE_KEYS } from '$lib/constants';
	import SimpleSourceSwitcher from '$lib/components/SimpleSourceSwitcher.svelte';
	import { recentPlaysStore } from '$lib/stores/recentPlays.svelte';
	import { favoritesStore } from '$lib/stores/favorites.svelte';
	import { playerStore } from '$lib/stores/player.svelte';
	import { getCoverUrl } from '$lib/utils/errorHandling';

	const { data }: PageProps = $props();

	// svelte-ignore state_referenced_locally
	let activeSource = new PersistedState<MusicSource>(PAGE_SOURCE_KEYS['home'], data.primarySource);

	let validSource = $derived(
		isMusicSource(activeSource.current) ? activeSource.current : data.primarySource
	);

	const homeQuery = getHomeQuery(() => validSource);
	const homeData = $derived(homeQuery.data);
	const loading = $derived(homeQuery.isLoading);
	const isUpdating = $derived(homeQuery.isRefetching);

	let startingStation = $state<string | null>(null);

	function handleSourceChange(source: MusicSource) {
		activeSource.current = source;
		removeQueueCachedData();
	}

	async function startPlexampStation(kind: 'library' | 'fresh' | 'deep_cuts' | 'loved') {
		if (kind === 'loved') {
			const tracks = [...favoritesStore.items];
			if (tracks.length > 0) {
				playerStore.playQueue(tracks, 0, true);
			}
			return;
		}
		startingStation = kind;
		try {
			if (kind === 'library') {
				await playerStore.startGenreRadio(null, 'local');
			} else if (kind === 'fresh') {
				await playerStore.setGuestDj('fresh');
				await playerStore.startGenreRadio(null, 'local');
			} else if (kind === 'deep_cuts') {
				await playerStore.setGuestDj('deep_cuts');
				await playerStore.startGenreRadio(null, 'local');
			}
		} finally {
			startingStation = null;
		}
	}

	type HomeShelfBlock =
		| {
				key: string;
				kind: 'section';
				section: HomeSectionType;
				link?: string;
				showPreview?: boolean;
		  }
		| { key: 'weekly_exploration'; kind: 'weekly'; section: WeeklyExplorationSectionType };

	// Plexamp v4 Home order: Recently Played & Recently Added first, then Your Top / Library, then Discover picks
	function getPrimaryShelves(): HomeShelfBlock[] {
		if (!homeData) return [];
		const blocks: HomeShelfBlock[] = [];
		if (homeData.recently_played && homeData.recently_played.items.length > 0) {
			blocks.push({
				key: 'recently_played',
				kind: 'section',
				section: homeData.recently_played
			});
		}
		if (homeData.recently_added && homeData.recently_added.items.length > 0) {
			blocks.push({
				key: 'recently_added',
				kind: 'section',
				section: homeData.recently_added,
				link: '/library/albums',
				showPreview: false
			});
		}
		if (homeData.your_top_albums && homeData.your_top_albums.items.length > 0) {
			blocks.push({
				key: 'your_top_albums',
				kind: 'section',
				section: homeData.your_top_albums,
				link: '/your-top',
				showPreview: false
			});
		}
		if (homeData.favorite_artists && homeData.favorite_artists.items.length > 0) {
			blocks.push({
				key: 'favorite_artists',
				kind: 'section',
				section: homeData.favorite_artists
			});
		}
		return blocks;
	}

	function getDiscoverShelves(): HomeShelfBlock[] {
		if (!homeData) return [];
		const blocks: HomeShelfBlock[] = [];
		if (homeData.popular_albums && homeData.popular_albums.items.length > 0) {
			blocks.push({
				key: 'popular_albums',
				kind: 'section',
				section: homeData.popular_albums,
				link: '/popular'
			});
		}
		if (homeData.trending_artists && homeData.trending_artists.items.length > 0) {
			blocks.push({
				key: 'trending_artists',
				kind: 'section',
				section: homeData.trending_artists,
				link: '/trending'
			});
		}
		if (
			validSource === 'listenbrainz' &&
			homeData.weekly_exploration &&
			homeData.weekly_exploration.tracks.length > 0
		) {
			blocks.push({
				key: 'weekly_exploration',
				kind: 'weekly',
				section: homeData.weekly_exploration
			});
		}
		return blocks;
	}

	function getLibraryShelves(): { key: string; section: HomeSectionType; link?: string }[] {
		if (!homeData) return [];
		const sections: { key: string; section: HomeSectionType; link?: string }[] = [];
		if (homeData.library_artists && homeData.library_artists.items.length > 0) {
			sections.push({
				key: 'library_artists',
				section: homeData.library_artists,
				link: '/library/artists'
			});
		}
		if (homeData.library_albums && homeData.library_albums.items.length > 0) {
			sections.push({
				key: 'library_albums',
				section: homeData.library_albums,
				link: '/library/albums'
			});
		}
		return sections;
	}

	let primaryShelves = $derived(homeData ? getPrimaryShelves() : []);
	let discoverShelves = $derived(homeData ? getDiscoverShelves() : []);
	let libraryShelves = $derived(homeData ? getLibraryShelves() : []);
	let hasContent = $derived(
		primaryShelves.length > 0 ||
			discoverShelves.length > 0 ||
			libraryShelves.length > 0 ||
			recentPlaysStore.items.length > 0 ||
			(homeData?.genre_list?.items?.length ?? 0) > 0
	);
	let servicePrompts = $derived(homeData?.service_prompts || []);
	let lidarrConfigured = $derived(homeData?.integration_status?.lidarr ?? true);
	let lidarrPrompt = $derived(servicePrompts.find((p) => p.service === 'lidarr-connection'));
	let localFilesEnabled = $derived(homeData?.integration_status?.localfiles ?? false);
</script>

<svelte:head>
	<title>Home - SongArr</title>
</svelte:head>

<div class="min-h-[calc(100vh-160px)] px-4 pt-4 pb-8 sm:px-6 lg:px-8 max-w-screen-2xl mx-auto">
	<!-- Exact Plexamp v4 Clean Top Header -->
	<div class="mb-6 flex flex-wrap items-center justify-between gap-3">
		<div class="flex items-center gap-3">
			<h1 class="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
				Home
			</h1>
			<SimpleSourceSwitcher currentSource={validSource} onSourceChange={handleSourceChange} />
		</div>
		<div class="flex items-center gap-2">
			<a
				href="/discover"
				class="inline-flex items-center gap-1.5 rounded-full bg-white/[0.07] hover:bg-white/[0.12] px-3 py-1.5 text-xs font-semibold text-white/85 transition-colors"
			>
				<Compass class="h-3.5 w-3.5" style="color: rgb(var(--plexamp-accent));" />
				<span>Discover</span>
			</a>
			<button
				type="button"
				class="btn btn-ghost btn-circle btn-sm text-white/60 hover:text-white hover:bg-white/[0.08]"
				onclick={() => homeQuery.refetch()}
				disabled={loading || isUpdating}
				aria-label="Refresh Home"
				title="Refresh"
			>
				<RefreshCw class="h-4 w-4 {isUpdating ? 'animate-spin' : ''}" />
			</button>
		</div>
	</div>

	{#if homeQuery.error && !homeData}
		<div class="mt-16 flex flex-col items-center justify-center px-4">
			<CircleAlert class="mb-4 h-10 w-10 text-white/45" />
			<p class="text-white/65">{homeQuery.error.message ?? 'Failed to load Home data'}</p>
			<button
				class="btn btn-primary btn-sm rounded-full mt-4 px-5"
				onclick={() => homeQuery.refetch()}>Try Again</button
			>
		</div>
	{:else}
		<div class="space-y-8">
			{#if !lidarrConfigured && lidarrPrompt}
				<div class="rounded-2xl border border-white/10 bg-[#17171f] p-6 sm:p-8 text-center">
					<Music class="mx-auto h-10 w-10 mb-3" style="color: rgb(var(--plexamp-accent));" />
					<h2 class="text-xl sm:text-2xl font-bold mb-1.5 text-white">
						Connect your music library
					</h2>
					<p class="text-white/60 text-sm max-w-md mx-auto mb-5">
						Link Lidarr or Local Files in Settings to stream your music and request new releases.
					</p>
					<a
						href="/settings?tab=lidarr-connection"
						class="btn btn-primary btn-sm rounded-full px-5 gap-2"
					>
						<Shield class="h-4 w-4" />
						Connect Lidarr
					</a>
				</div>
			{/if}

			<!-- Plexamp v4 Compact "Recent Plays" Quick-Resume Grid -->
			{#if recentPlaysStore.items.length > 0}
				<section>
					<div class="plexamp-section-header">
						<h2 class="plexamp-section-title">Recent Plays</h2>
						<button
							type="button"
							class="text-xs font-medium text-white/45 hover:text-white/80 transition-colors"
							onclick={() => recentPlaysStore.clear()}
						>
							Clear
						</button>
					</div>
					<div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
						{#each recentPlaysStore.items.slice(0, 8) as entry (`${entry.item.sourceType}:${entry.item.trackSourceId}`)}
							{@const thumb = getCoverUrl(entry.item.coverUrl, entry.item.albumId)}
							<button
								type="button"
								class="group flex items-center gap-2.5 overflow-hidden rounded-lg bg-white/[0.06] hover:bg-white/[0.11] pr-2.5 text-left transition-colors active:scale-[0.98]"
								onclick={() => playerStore.playQueue([entry.item], 0, false)}
							>
								<div class="h-13 w-13 shrink-0 bg-[#1a1a22] relative overflow-hidden">
									{#if thumb}
										<img
											src={thumb}
											alt={entry.item.albumName}
											class="h-full w-full object-cover"
											loading="lazy"
										/>
									{:else}
										<div class="flex h-full w-full items-center justify-center">
											<Disc3 class="h-5 w-5 text-white/25" />
										</div>
									{/if}
									<span
										class="absolute inset-0 flex items-center justify-center bg-black/45 opacity-0 group-hover:opacity-100 transition-opacity"
									>
										<Play class="h-4 w-4 fill-current text-white" />
									</span>
								</div>
								<div class="min-w-0 flex-1 py-1">
									<p class="truncate text-xs font-semibold text-white leading-tight">
										{entry.item.trackName || entry.item.albumName}
									</p>
									<p class="truncate text-[11px] text-white/55 mt-0.5">
										{entry.item.artistName}
									</p>
								</div>
							</button>
						{/each}
					</div>
				</section>
			{/if}

			<!-- Plexamp v4 Signature Stations & Mixes Shelf -->
			{#if localFilesEnabled || favoritesStore.count > 0}
				<section>
					<div class="plexamp-section-header">
						<h2 class="plexamp-section-title">Stations</h2>
						<a
							href="/library"
							class="inline-flex items-center gap-0.5 text-xs font-medium text-white/50 hover:text-white transition-colors"
						>
							Library <ChevronRight class="h-3.5 w-3.5" />
						</a>
					</div>
					<div class="flex gap-3 overflow-x-auto pb-1 scrollbar-hide -mx-4 px-4 sm:mx-0 sm:px-0">
						{#if localFilesEnabled}
							<button
								type="button"
								disabled={startingStation !== null}
								onclick={() => void startPlexampStation('library')}
								class="group relative flex h-28 w-44 shrink-0 flex-col justify-between overflow-hidden rounded-xl p-3.5 text-left transition-transform active:scale-95"
								style="background: linear-gradient(135deg, #c27803 0%, #78350f 55%, #1c1917 100%);"
							>
								<Radio class="h-5 w-5 text-white/90" />
								<div>
									<p class="text-sm font-bold text-white leading-tight">Library Radio</p>
									<p class="text-[11px] text-white/70 mt-0.5">
										{startingStation === 'library' ? 'Tuning…' : 'Continuous mix'}
									</p>
								</div>
							</button>

							<button
								type="button"
								disabled={startingStation !== null}
								onclick={() => void startPlexampStation('fresh')}
								class="group relative flex h-28 w-44 shrink-0 flex-col justify-between overflow-hidden rounded-xl p-3.5 text-left transition-transform active:scale-95"
								style="background: linear-gradient(135deg, #0f766e 0%, #115e59 55%, #111827 100%);"
							>
								<Clock3 class="h-5 w-5 text-white/90" />
								<div>
									<p class="text-sm font-bold text-white leading-tight">Fresh Imports</p>
									<p class="text-[11px] text-white/70 mt-0.5">
										{startingStation === 'fresh' ? 'Tuning…' : 'Latest additions'}
									</p>
								</div>
							</button>

							<button
								type="button"
								disabled={startingStation !== null}
								onclick={() => void startPlexampStation('deep_cuts')}
								class="group relative flex h-28 w-44 shrink-0 flex-col justify-between overflow-hidden rounded-xl p-3.5 text-left transition-transform active:scale-95"
								style="background: linear-gradient(135deg, #6d28d9 0%, #4c1d95 55%, #18181b 100%);"
							>
								<Sparkles class="h-5 w-5 text-white/90" />
								<div>
									<p class="text-sm font-bold text-white leading-tight">Time Travel</p>
									<p class="text-[11px] text-white/70 mt-0.5">
										{startingStation === 'deep_cuts' ? 'Tuning…' : 'Deep cuts & gems'}
									</p>
								</div>
							</button>
						{/if}

						{#if favoritesStore.count > 0}
							<button
								type="button"
								onclick={() => void startPlexampStation('loved')}
								class="group relative flex h-28 w-44 shrink-0 flex-col justify-between overflow-hidden rounded-xl p-3.5 text-left transition-transform active:scale-95"
								style="background: linear-gradient(135deg, #be123c 0%, #881337 55%, #18181b 100%);"
							>
								<Heart class="h-5 w-5 fill-current text-white/95" />
								<div>
									<p class="text-sm font-bold text-white leading-tight">Loved Tracks</p>
									<p class="text-[11px] text-white/70 mt-0.5">
										{favoritesStore.count}
										{favoritesStore.count === 1 ? 'track' : 'tracks'}
									</p>
								</div>
							</button>
						{/if}

						<a
							href="/library"
							class="group relative flex h-28 w-44 shrink-0 flex-col justify-between overflow-hidden rounded-xl border border-white/10 bg-white/[0.05] hover:bg-white/[0.09] p-3.5 text-left transition-colors"
						>
							<Shuffle class="h-5 w-5" style="color: rgb(var(--plexamp-accent));" />
							<div>
								<p class="text-sm font-bold text-white leading-tight">Mix Builder</p>
								<p class="text-[11px] text-white/60 mt-0.5">Genres & stations</p>
							</div>
						</a>
					</div>
				</section>
			{/if}

			<HomeSectionNowPlaying />

			{#if loading && !homeData}
				{#each Array(3) as _, i (`home-skeleton-${i}`)}
					<section>
						<div class="skeleton skeleton-shimmer mb-3 h-5 w-36 rounded"></div>
						<CarouselSkeleton />
					</section>
				{/each}
			{:else}
				{#if primaryShelves.length > 0}
					<div class="space-y-6">
						{#each primaryShelves as block (block.key)}
							{#if block.kind === 'section'}
								<HomeSection
									section={block.section}
									headerLink={block.link}
									showPreview={block.showPreview}
								/>
							{/if}
						{/each}
					</div>
				{/if}

				{#if discoverShelves.length > 0}
					<div class="space-y-6">
						{#each discoverShelves as block (block.key)}
							{#if block.kind === 'section'}
								<HomeSection
									section={block.section}
									headerLink={block.link}
									showPreview={block.showPreview}
								/>
							{:else}
								<WeeklyExploration
									section={block.section}
									ytConfigured={homeData?.integration_status?.youtube ?? false}
								/>
							{/if}
						{/each}
					</div>
				{/if}

				{#if homeData?.genre_list && homeData.genre_list.items.length > 0}
					<GenreGrid
						title={homeData.genre_list.title}
						genres={homeData.genre_list.items}
						genreArtists={homeData.genre_artists}
						genreArtistImages={homeData.genre_artist_images}
					/>
				{/if}

				{#if libraryShelves.length > 0}
					<div class="space-y-6">
						{#each libraryShelves as { key, section, link } (key)}
							<HomeSection {section} headerLink={link} />
						{/each}
					</div>
				{/if}
			{/if}

			{#if !loading && !hasContent && servicePrompts.length === 0}
				<div class="flex flex-col items-center justify-center py-16 text-center">
					<Music class="h-12 w-12 mb-4 text-white/35" />
					<h2 class="mb-2 text-2xl font-bold text-white">Your music starts here</h2>
					<p class="mb-6 max-w-md text-sm text-white/60">
						Add albums in Lidarr or configure a music source in Settings to fill your Plexamp-style
						home screen.
					</p>
					<a href="/settings" class="btn btn-primary btn-sm rounded-full px-6">Open Settings</a>
				</div>
			{/if}
		</div>
	{/if}
</div>

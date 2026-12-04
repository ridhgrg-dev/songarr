<script lang="ts">
	import {
		Shield,
		Music,
		CircleAlert,
		TrendingUp,
		Sparkles,
		Library,
		Search,
		Compass,
		Download
	} from 'lucide-svelte';
	import { goto } from '$app/navigation';
	import { requestCountStore } from '$lib/stores/requestCountStore.svelte';
	import { recentSearches } from '$lib/stores/recentSearches.svelte';
	import HomeSection from '$lib/components/HomeSection.svelte';
	import WeeklyExploration from '$lib/components/WeeklyExploration.svelte';
	import ServicePromptCard from '$lib/components/ServicePromptCard.svelte';
	import GenreGrid from '$lib/components/GenreGrid.svelte';
	import SectionDivider from '$lib/components/SectionDivider.svelte';
	import type {
		HomeSection as HomeSectionType,
		WeeklyExplorationSection as WeeklyExplorationSectionType
	} from '$lib/types';
	import { type MusicSource, isMusicSource } from '$lib/stores/musicSource';
	import CarouselSkeleton from '$lib/components/CarouselSkeleton.svelte';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import { getGreeting } from '$lib/utils/homeCache';
	import { removeQueueCachedData } from '$lib/utils/discoverQueueCache';
	import { isDismissed } from '$lib/utils/dismissedPrompts';
	import HomeSectionNowPlaying from '$lib/components/HomeSectionNowPlaying.svelte';
	import { getHomeQuery } from '$lib/queries/HomeQuery.svelte';
	import type { PageProps } from './$types';
	import { PersistedState } from 'runed';
	import { PAGE_SOURCE_KEYS } from '$lib/constants';
	import SimpleSourceSwitcher from '$lib/components/SimpleSourceSwitcher.svelte';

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
	const lastUpdated = $derived(homeQuery.dataUpdatedAt ? new Date(homeQuery.dataUpdatedAt) : null);

	let quickQuery = $state('');

	function handleQuickSearch(mode: 'songs' | 'all') {
		const trimmed = quickQuery.trim();
		if (!trimmed) {
			goto(mode === 'songs' ? '/search/songs' : '/search');
			return;
		}
		recentSearches.add(trimmed);
		goto(
			mode === 'songs'
				? `/search/songs?q=${encodeURIComponent(trimmed)}`
				: `/search?q=${encodeURIComponent(trimmed)}`
		);
	}

	function handleSourceChange(source: MusicSource) {
		activeSource.current = source;
		removeQueueCachedData();
	}

	type PreGenreBlock =
		| {
				key: string;
				kind: 'section';
				section: HomeSectionType;
				link?: string;
				showPreview?: boolean;
		  }
		| { key: 'weekly_exploration'; kind: 'weekly'; section: WeeklyExplorationSectionType };

	function getPreGenreBlocks(): PreGenreBlock[] {
		if (!homeData) return [];
		const blocks: PreGenreBlock[] = [];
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
		if (homeData.your_top_albums && homeData.your_top_albums.items.length > 0) {
			blocks.push({
				key: 'your_top_albums',
				kind: 'section',
				section: homeData.your_top_albums,
				link: '/your-top',
				showPreview: false
			});
		}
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
		return blocks;
	}

	function getPostGenreSections(): { key: string; section: HomeSectionType; link?: string }[] {
		if (!homeData) return [];
		const sections: { key: string; section: HomeSectionType; link?: string }[] = [];
		if (homeData.favorite_artists && homeData.favorite_artists.items.length > 0) {
			sections.push({
				key: 'favorite_artists',
				section: homeData.favorite_artists
			});
		}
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
	let preGenreBlocks = $derived(homeData ? getPreGenreBlocks() : []);
	let postGenreSections = $derived(homeData ? getPostGenreSections() : []);

	const whatsHotKeys = new Set(['popular_albums', 'trending_artists']);
	let whatsHotBlocks = $derived(preGenreBlocks.filter((b) => whatsHotKeys.has(b.key)));
	let forYouBlocks = $derived(preGenreBlocks.filter((b) => !whatsHotKeys.has(b.key)));
	let hasContent = $derived(
		preGenreBlocks.length > 0 ||
			postGenreSections.length > 0 ||
			(homeData?.genre_list?.items?.length ?? 0) > 0
	);
	let servicePrompts = $derived(homeData?.service_prompts || []);
	let lidarrConfigured = $derived(homeData?.integration_status?.lidarr ?? true);
	let lidarrPrompt = $derived(servicePrompts.find((p) => p.service === 'lidarr-connection'));

	const getOtherPrompts = () => {
		return servicePrompts.filter(
			(p) => p.service !== 'lidarr-connection' && !isDismissed(p.service)
		);
	};
	let otherPrompts = $derived(getOtherPrompts());

	function handlePromptDismiss(_service: string) {
		otherPrompts = getOtherPrompts();
	}
</script>

<svelte:head>
	<title>Home - SongArr</title>
</svelte:head>

<div class="min-h-[calc(100vh-200px)]">
	<PageHeader
		subtitle="Discover music, explore your library, and find new favorites."
		{loading}
		refreshing={isUpdating}
		{isUpdating}
		{lastUpdated}
		onRefresh={() => homeQuery.refetch()}
	>
		{#snippet title()}
			<Music class="inline h-8 w-8 sm:h-10 sm:w-10 lg:h-12 lg:w-12 mr-2 align-text-bottom" />
			{getGreeting()}
		{/snippet}
	</PageHeader>

	<div class="px-4 -mt-2 mb-8 sm:px-6 lg:px-8">
		<div
			class="rounded-2xl bg-base-200/80 backdrop-blur-md border border-white/[0.07] p-3 sm:p-4 shadow-lg"
		>
			<div class="flex flex-col lg:flex-row lg:items-center gap-3">
				<form
					class="flex flex-1 items-center gap-2"
					onsubmit={(e) => {
						e.preventDefault();
						handleQuickSearch('songs');
					}}
				>
					<label
						class="input input-bordered flex-1 flex items-center gap-2.5 rounded-xl bg-base-100/80 border-white/10 focus-within:border-accent/55 focus-within:ring-2 focus-within:ring-accent/15 transition-all"
					>
						<Search class="h-4 w-4 text-accent shrink-0" />
						<input
							type="search"
							bind:value={quickQuery}
							placeholder="Quick request a song, album, or artist..."
							class="grow text-sm bg-transparent"
						/>
					</label>
					<button
						type="submit"
						class="btn btn-accent btn-sm sm:btn-md rounded-xl gap-1.5 font-semibold shadow-sm shadow-accent/20 shrink-0"
						title="Search and request individual songs"
					>
						<Music class="h-4 w-4" />
						<span class="hidden xs:inline">Find Song</span>
					</button>
					<button
						type="button"
						onclick={() => handleQuickSearch('all')}
						class="btn btn-ghost btn-sm sm:btn-md rounded-xl border border-white/10 hover:border-primary/40 hover:bg-base-300/60 shrink-0"
						title="Search artists, albums, and songs"
					>
						All
					</button>
				</form>

				<div class="flex items-center justify-between lg:justify-end gap-2 flex-wrap">
					<div class="flex items-center gap-1.5 flex-wrap">
						<a
							href="/discover"
							class="btn btn-ghost btn-xs sm:btn-sm rounded-full border border-white/[0.07] hover:border-secondary/40 hover:bg-secondary/10 gap-1.5"
						>
							<Compass class="h-3.5 w-3.5 text-secondary" />
							<span>Discover</span>
						</a>
						<a
							href="/requests"
							class="btn btn-ghost btn-xs sm:btn-sm rounded-full border border-white/[0.07] hover:border-primary/40 hover:bg-primary/10 gap-1.5"
						>
							<Download class="h-3.5 w-3.5 text-primary" />
							<span>Requests</span>
							{#if requestCountStore.count > 0}
								<span
									class="inline-flex items-center justify-center min-w-4 h-4 px-1 rounded-full bg-primary/20 text-primary text-[10px] font-bold tabular-nums"
								>
									{requestCountStore.count}
								</span>
							{/if}
						</a>
						<a
							href="/library"
							class="btn btn-ghost btn-xs sm:btn-sm rounded-full border border-white/[0.07] hover:border-accent/40 hover:bg-accent/10 gap-1.5"
						>
							<Library class="h-3.5 w-3.5 text-accent" />
							<span>Library</span>
						</a>
					</div>
					<SimpleSourceSwitcher currentSource={validSource} onSourceChange={handleSourceChange} />
				</div>
			</div>
		</div>
	</div>

	{#if homeQuery.error && !homeData}
		<div class="mt-16 flex flex-col items-center justify-center px-4">
			<CircleAlert class="mb-4 h-10 w-10 text-base-content/50" />
			<p class="text-base-content/70">{homeQuery.error.message ?? 'Failed to load Home data'}</p>
			<button class="btn btn-primary mt-4" onclick={() => homeQuery.refetch()}>Try Again</button>
		</div>
	{:else}
		<div class="space-y-10 px-4 sm:space-y-12 sm:px-6 lg:px-8">
			{#if !lidarrConfigured && lidarrPrompt}
				<div
					class="card bg-linear-to-br from-accent/20 via-accent/10 to-base-200 border-2 border-accent/40 shadow-xl relative overflow-hidden"
				>
					<div class="card-body items-center text-center py-12 stagger-fade-in">
						<Music class="h-16 w-16 mb-4 animate-float text-accent" />
						<h2 class="card-title text-3xl sm:text-4xl lg:text-5xl font-bold mb-2">
							Welcome to <span class="text-primary">SongArr</span>!
						</h2>
						<p class="text-base-content/70 max-w-lg mb-6">
							Get started by connecting your Lidarr server. You need it to manage your library,
							request albums, and keep track of your collection.
						</p>
						<div class="flex flex-wrap justify-center gap-2 mb-6">
							{#each lidarrPrompt.features as feature (feature)}
								<span class="badge badge-accent badge-lg">{feature}</span>
							{/each}
						</div>
						<a href="/settings?tab=lidarr-connection" class="btn btn-accent btn-lg gap-2">
							<Shield class="h-5 w-5" />
							Connect Lidarr
						</a>
					</div>
				</div>
			{/if}

			{#if otherPrompts.length > 0 && lidarrConfigured}
				<div class="space-y-3">
					{#each otherPrompts as prompt, i (`prompt-${i}`)}
						<ServicePromptCard {prompt} ondismiss={handlePromptDismiss} />
					{/each}
				</div>
			{/if}

			<HomeSectionNowPlaying />

			{#if loading && !homeData}
				<section>
					<div class="skeleton skeleton-shimmer mb-4 h-6 w-40"></div>
					<CarouselSkeleton />
				</section>
			{:else}
				{#if whatsHotBlocks.length > 0}
					<div>
						<SectionDivider label="What's Hot">
							{#snippet icon()}<TrendingUp class="w-3.5 h-3.5" />{/snippet}
						</SectionDivider>
						<div class="discover-section-enter space-y-2">
							{#each whatsHotBlocks as block (block.key)}
								<div>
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
								</div>
							{/each}
						</div>
					</div>
				{/if}

				{#if forYouBlocks.length > 0}
					<div>
						<SectionDivider label="For You">
							{#snippet icon()}<Sparkles class="w-3.5 h-3.5" />{/snippet}
						</SectionDivider>
						<div class="discover-section-enter space-y-2">
							{#each forYouBlocks as block (block.key)}
								<div>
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
								</div>
							{/each}
						</div>
					</div>
				{/if}
			{/if}

			{#if loading && !homeData}
				<section>
					<div class="skeleton skeleton-shimmer mb-4 h-6 w-36"></div>
					<div class="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3 md:grid-cols-4 lg:grid-cols-5">
						{#each Array(10) as _, i (`genre-skeleton-${i}`)}
							<div class="skeleton skeleton-shimmer h-20 rounded-lg sm:h-24"></div>
						{/each}
					</div>
				</section>
			{:else if homeData?.genre_list && homeData.genre_list.items.length > 0}
				<div class="mt-10 mb-10">
					<GenreGrid
						title={homeData.genre_list.title}
						genres={homeData.genre_list.items}
						genreArtists={homeData.genre_artists}
						genreArtistImages={homeData.genre_artist_images}
					/>
				</div>
			{/if}

			{#if loading && !homeData}
				{#each Array(4) as _, i (`post-genre-skeleton-${i}`)}
					<section>
						<div class="skeleton skeleton-shimmer mb-4 h-6 w-32"></div>
						<CarouselSkeleton showSubtitle={false} />
					</section>
				{/each}
			{:else if postGenreSections.length > 0}
				<div>
					<SectionDivider label="Your Library">
						{#snippet icon()}<Library class="w-3.5 h-3.5" />{/snippet}
					</SectionDivider>
					<div class="discover-section-enter space-y-2">
						{#each postGenreSections as { key, section, link } (key)}
							<div>
								<HomeSection {section} headerLink={link} />
							</div>
						{/each}
					</div>
				</div>
			{/if}

			{#if !loading && !hasContent && servicePrompts.length === 0}
				<div class="flex flex-col items-center justify-center py-12 sm:py-16">
					<Music class="h-12 w-12 sm:h-16 sm:w-16 mb-4 sm:mb-6" />
					<h2 class="mb-2 text-center text-3xl font-bold sm:text-4xl lg:text-5xl">
						Welcome to <span class="text-primary">SongArr</span>
					</h2>
					<p class="mb-6 max-w-md px-4 text-center text-sm text-base-content/70 sm:text-base">
						Your library looks empty. Add a few albums in Lidarr to get started, or connect more
						services for recommendations.
					</p>
					<a href="/settings" class="btn btn-primary">Open settings</a>
				</div>
			{/if}
		</div>
	{/if}
</div>

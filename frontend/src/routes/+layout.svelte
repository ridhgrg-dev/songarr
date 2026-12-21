<script lang="ts">
	import '../app.css';
	import { browser } from '$app/environment';
	import { goto, beforeNavigate, afterNavigate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { AUTH_FREE_PATHS } from '$lib/constants';
	import { clientMode, playerEntry, saveClientMode } from '$lib/utils/playerClient';
	import { authStore } from '$lib/stores/authStore.svelte';
	import { migratePageSourceKeys } from '$lib/stores/musicSource';
	import { errorModal } from '$lib/stores/errorModal';
	import { signOut } from '$lib/stores/signOut.svelte';
	import { libraryStore } from '$lib/stores/library';
	import { integrationStore } from '$lib/stores/integration';
	import { initCacheTTLs } from '$lib/stores/cacheTtl';
	import { playerStore } from '$lib/stores/player.svelte';
	import { launchYouTubePlayback } from '$lib/player/launchYouTubePlayback';
	import { playbackToast } from '$lib/stores/playbackToast.svelte';
	import { scrobbleManager } from '$lib/stores/scrobble.svelte';
	import { imageSettingsStore } from '$lib/stores/imageSettings';
	import { serviceStatusStore } from '$lib/stores/serviceStatus';
	import {
		resumeAudioEngine,
		setAudioElement,
		setStandbyAudioElement
	} from '$lib/player/audioElement';
	import { eqStore } from '$lib/stores/eq.svelte';
	import { playbackSettings } from '$lib/stores/playbackSettings.svelte';
	import { ratingsStore } from '$lib/stores/ratings.svelte';
	import Player from '$lib/components/Player.svelte';
	import PlayerSignIn from '$lib/components/PlayerSignIn.svelte';
	import BrowserMediaSession from '$lib/components/BrowserMediaSession.svelte';
	import CacheSyncIndicator from '$lib/components/CacheSyncIndicator.svelte';
	import AddToPlaylistModal, {
		registerPlaylistModal,
		unregisterPlaylistModal
	} from '$lib/components/AddToPlaylistModal.svelte';
	import DiscographyDownloadModal from '$lib/components/DiscographyDownloadModal.svelte';
	import BatchDownloadIndicator from '$lib/components/BatchDownloadIndicator.svelte';
	import { syncStatus } from '$lib/stores/syncStatus.svelte';
	import { recentSearches } from '$lib/stores/recentSearches.svelte';
	import YouTubeIcon from '$lib/components/YouTubeIcon.svelte';
	import NavidromeIcon from '$lib/components/NavidromeIcon.svelte';
	import JellyfinIcon from '$lib/components/JellyfinIcon.svelte';
	import PlexIcon from '$lib/components/PlexIcon.svelte';
	import DegradedBanner from '$lib/components/DegradedBanner.svelte';
	import VersionOverlays from '$lib/components/VersionOverlays.svelte';
	import SearchSuggestions from '$lib/components/SearchSuggestions.svelte';
	import type { SuggestResult } from '$lib/types';
	import { onMount, onDestroy } from 'svelte';
	import { cancelPendingImages } from '$lib/utils/lazyImage';
	import { abortAllPageRequests } from '$lib/utils/navigationAbort';
	import { requestCountStore } from '$lib/stores/requestCountStore.svelte';
	import { pendingApprovalCountStore } from '$lib/stores/pendingApprovalCountStore.svelte';
	import { nowPlayingMerged } from '$lib/stores/nowPlayingMerged.svelte';
	import { nowPlayingStore } from '$lib/stores/nowPlayingSessions.svelte';
	import { createNavigationProgressController } from '$lib/utils/navigationProgress';
	import { fromStore } from 'svelte/store';
	import {
		Settings,
		House,
		Compass,
		Menu,
		Headphones,
		Download,
		PanelLeft,
		TriangleAlert,
		Info,
		X,
		UserRound,
		ListMusic,
		ArrowUpCircle,
		LogOut,
		ShieldCheck,
		Sparkles
	} from 'lucide-svelte';
	import type { Snippet } from 'svelte';
	import QueryProvider from '$lib/queries/QueryProvider.svelte';

	migratePageSourceKeys();

	let { children }: { children: Snippet } = $props();

	let query = $state('');
	let audioElement = $state<HTMLAudioElement | undefined>(undefined);
	let standbyAudioElement = $state<HTMLAudioElement | undefined>(undefined);
	let playlistModalRef: AddToPlaylistModal | undefined = $state(undefined);
	let modalQuery = $state('');
	let showNavigationProgress = $state(false);
	let currentPath = $state('/');
	let versionUpdateAvailable = $state(false);

	const NAV_PROGRESS_DELAY_MS = 120;
	const NAV_PROGRESS_MIN_VISIBLE_MS = 220;
	const navigationProgress = createNavigationProgressController({
		delayMs: NAV_PROGRESS_DELAY_MS,
		minVisibleMs: NAV_PROGRESS_MIN_VISIBLE_MS,
		onVisibleChange: (visible) => {
			showNavigationProgress = visible;
		}
	});

	beforeNavigate((navigation) => {
		const fromPath = navigation.from?.url.pathname;
		const toPath = navigation.to?.url.pathname;
		if (fromPath !== toPath) {
			abortAllPageRequests();
			serviceStatusStore.clear();
		}
		navigationProgress.start();
		cancelPendingImages();
	});

	afterNavigate(() => {
		if (browser) {
			currentPath = window.location.pathname;
			saveClientMode(page.url);
			const drawerToggle = document.getElementById('main-drawer') as HTMLInputElement | null;
			if (drawerToggle && window.innerWidth < 768) {
				drawerToggle.checked = false;
			}
		}
		navigationProgress.finish();
		if (authStore.isAuthenticated) libraryStore.refreshIfStale(60_000);
	});

	let cleanupResumeListeners: (() => void) | null = null;

	onMount(() => {
		if (audioElement) {
			setAudioElement(audioElement);
			if (standbyAudioElement) setStandbyAudioElement(standbyAudioElement);
			eqStore.replayToEngine();
			playbackSettings.replayToEngine();
		}

		const resumeAudioContext = () => {
			void resumeAudioEngine();
			cleanupResumeListeners?.();
			cleanupResumeListeners = null;
		};
		document.addEventListener('click', resumeAudioContext, { once: true });
		document.addEventListener('keydown', resumeAudioContext, { once: true });
		cleanupResumeListeners = () => {
			document.removeEventListener('click', resumeAudioContext);
			document.removeEventListener('keydown', resumeAudioContext);
		};

		if (browser) {
			currentPath = window.location.pathname;
		}
		document.addEventListener('keydown', handleGlobalKeydown);
		if (playlistModalRef) registerPlaylistModal(playlistModalRef);
	});

	$effect(() => {
		if (!authStore.isAuthenticated) return;
		const isAdmin = authStore.isAdmin;
		let active = true;
		const init = () => {
			initCacheTTLs();
			libraryStore.initialize();
			void imageSettingsStore.load();
			void restorePlayerSession();
			void ratingsStore.syncFromServer();
			void scrobbleManager.init();
			requestCountStore.startPolling();
			if (isAdmin) pendingApprovalCountStore.startPolling();
			syncStatus.connect();
		};

		const supportsIdle = 'requestIdleCallback' in window;
		const task = supportsIdle
			? window.requestIdleCallback(init, { timeout: 2000 })
			: setTimeout(init, 100);
		void integrationStore.ensureLoaded().then(() => {
			if (active) nowPlayingStore.start();
		});

		return () => {
			active = false;
			if (supportsIdle) window.cancelIdleCallback(Number(task));
			else clearTimeout(task);
			requestCountStore.stopPolling();
			pendingApprovalCountStore.stopPolling();
			syncStatus.disconnect();
			nowPlayingStore.stop();
		};
	});

	onDestroy(() => {
		navigationProgress.cleanup();
		cleanupResumeListeners?.();
		cleanupResumeListeners = null;
		if (browser) {
			document.removeEventListener('keydown', handleGlobalKeydown);
		}
		unregisterPlaylistModal();
	});

	function handleGlobalKeydown(e: KeyboardEvent): void {
		const target = e.target as HTMLElement | null;
		const tag = target?.tagName;
		const isTyping =
			tag === 'INPUT' ||
			tag === 'TEXTAREA' ||
			tag === 'SELECT' ||
			Boolean(target?.isContentEditable);

		if (showAppShell && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
			e.preventDefault();
			const input = document.querySelector<HTMLInputElement>(
				'[aria-controls="navbar-suggest-listbox"], [aria-controls="player-suggest-listbox"]'
			);
			if (input && input.offsetParent !== null) {
				input.focus();
				input.select();
			} else {
				(document.getElementById('search_modal') as HTMLDialogElement)?.showModal();
			}
			return;
		}

		if (showAppShell && e.key === '/' && !isTyping && !e.metaKey && !e.ctrlKey && !e.altKey) {
			e.preventDefault();
			const input = document.querySelector<HTMLInputElement>(
				'[aria-controls="navbar-suggest-listbox"], [aria-controls="player-suggest-listbox"]'
			);
			if (input && input.offsetParent !== null) {
				input.focus();
			} else {
				(document.getElementById('search_modal') as HTMLDialogElement)?.showModal();
			}
			return;
		}
	}

	async function restorePlayerSession(): Promise<void> {
		const session = playerStore.restoreSession();
		if (!session) return;

		try {
			if (session.nowPlaying.sourceType === 'youtube') {
				if (!session.nowPlaying.trackSourceId) return;
				await launchYouTubePlayback({
					albumId: session.nowPlaying.albumId,
					albumName: session.nowPlaying.albumName,
					artistName: session.nowPlaying.artistName,
					coverUrl: session.nowPlaying.coverUrl,
					videoId: session.nowPlaying.trackSourceId,
					embedUrl: session.nowPlaying.embedUrl
				});
			} else {
				playerStore.resumeSession();
			}
		} catch {
			return;
		}
	}

	function handleSearch() {
		const trimmed = query.trim();
		if (trimmed) {
			recentSearches.add(trimmed);
			goto(`/search?q=${encodeURIComponent(trimmed)}`);
		}
	}

	function handleSearchSongs() {
		const trimmed = query.trim();
		if (trimmed) {
			recentSearches.add(trimmed);
			goto(`/search/songs?q=${encodeURIComponent(trimmed)}`);
		}
	}

	function handleModalSearch() {
		const trimmed = modalQuery.trim();
		if (trimmed) {
			recentSearches.add(trimmed);
			goto(`/search?q=${encodeURIComponent(trimmed)}`);
			const modal = document.getElementById('search_modal') as HTMLDialogElement;
			if (modal) modal.close();
			modalQuery = '';
		}
	}

	function handleModalSearchSongs() {
		const trimmed = modalQuery.trim();
		if (trimmed) {
			recentSearches.add(trimmed);
			goto(`/search/songs?q=${encodeURIComponent(trimmed)}`);
			const modal = document.getElementById('search_modal') as HTMLDialogElement;
			if (modal) modal.close();
			modalQuery = '';
		}
	}

	const userInitial = $derived.by(() => {
		const name = authStore.user?.display_name || authStore.user?.email || '';
		return name.trim().charAt(0).toUpperCase() || '';
	});

	function handleSuggestionSelect(result: SuggestResult) {
		const routeId = result.type === 'artist' ? '/artist/[id]' : '/album/[id]';
		goto(resolve(routeId, { id: result.musicbrainz_id }));
	}

	function handleModalSuggestionSelect(result: SuggestResult) {
		(document.getElementById('search_modal') as HTMLDialogElement)?.close();
		const routeId = result.type === 'artist' ? '/artist/[id]' : '/album/[id]';
		goto(resolve(routeId, { id: result.musicbrainz_id }));
	}

	function isNavActive(path: string): boolean {
		const activePath = page.url.pathname || currentPath;
		if (path === '/') return activePath === '/';
		if (path === '/library') {
			return (
				activePath === '/library' ||
				activePath.startsWith('/library/local') ||
				activePath.startsWith('/library/albums') ||
				activePath.startsWith('/library/artists')
			);
		}
		if (path === '/requests') {
			return activePath === '/requests' && page.url.searchParams.get('tab') !== 'approvals';
		}
		if (path === '/requests?tab=approvals') {
			return activePath === '/requests' && page.url.searchParams.get('tab') === 'approvals';
		}
		return activePath === path || activePath.startsWith(`${path}/`);
	}

	const integrations = fromStore(integrationStore);
	const lidarrConfigured = $derived(integrations.current.lidarr || !integrations.current.loaded);
	// Lidarr-backed nav (Library, Playlists, Requests) shows greyed + non-clickable until Lidarr is connected.
	const lidarrDisabled = $derived(!lidarrConfigured);
	const mode = $derived(clientMode(page.url));
	const showAppShell = $derived(
		page.url.pathname !== '/auth/link' &&
			!AUTH_FREE_PATHS.some((p) => page.url.pathname.startsWith(p))
	);
</script>

<QueryProvider>
	<div
		data-theme="dark"
		class="musicseerr-app-shell"
		class:musicseerr-no-bottom-nav={mode !== 'web'}
	>
		{#if showNavigationProgress}
			<div class="fixed top-0 left-0 right-0 z-120 pointer-events-none">
				<progress class="progress progress-primary w-full h-1"></progress>
			</div>
		{/if}

		{#if showAppShell}
			<a
				href="#main-content"
				class="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[130] btn btn-primary btn-sm"
			>
				Skip to content
			</a>
		{/if}

		{#if showAppShell && mode !== 'web'}
			<header class="player-client-header sticky top-0 z-50">
				<div class="mx-auto flex max-w-6xl flex-wrap items-center gap-3 px-4 py-3 sm:px-6">
					<a class="flex shrink-0 items-center gap-2 font-semibold" href={playerEntry(mode)}>
						<img src="/logo_icon.svg?v=9" alt="" class="size-8" /> SongArr
					</a>
					<nav class="ml-auto flex items-center gap-1" aria-label="Player navigation">
						<a
							class="btn btn-sm rounded-full {isNavActive('/listen')
								? 'bg-white/12 text-white border border-white/20 shadow-[inset_0_1px_0_rgba(255,255,255,0.28)]'
								: 'btn-ghost'}"
							href={playerEntry(mode)}
							aria-current={isNavActive('/listen') ? 'page' : undefined}
						>
							<Headphones class="size-4" /> Library
						</a>
						{#if !lidarrDisabled}
							<a
								class="btn btn-sm rounded-full {isNavActive('/playlists')
									? 'bg-white/12 text-white border border-white/20 shadow-[inset_0_1px_0_rgba(255,255,255,0.28)]'
									: 'btn-ghost'}"
								href="/playlists"
								aria-current={isNavActive('/playlists') ? 'page' : undefined}
							>
								<ListMusic class="size-4" /> Playlists
							</a>
						{/if}
						<a
							class="btn btn-sm rounded-full {isNavActive('/requests')
								? 'bg-white/12 text-white border border-white/20 shadow-[inset_0_1px_0_rgba(255,255,255,0.28)]'
								: 'btn-ghost'}"
							href="/requests"
							aria-current={isNavActive('/requests') ? 'page' : undefined}
						>
							<Download class="size-4" /> Requests
						</a>
						<button
							type="button"
							class="btn btn-sm btn-ghost btn-square rounded-full"
							aria-label="Sign out"
							disabled={signOut.pending}
							onclick={() => void signOut.run(page.url)}
						>
							<LogOut class="size-4" />
						</button>
					</nav>
					{#if !lidarrDisabled}
						<div class="w-full sm:order-1">
							<SearchSuggestions
								bind:query
								onSearch={handleSearchSongs}
								onSearchSongs={handleSearchSongs}
								onSelect={handleSuggestionSelect}
								placeholder="Search songs to request"
								showShortcut={true}
								id="player-suggest"
							/>
						</div>
					{/if}
				</div>
			</header>
			<main id="main-content" class="w-full px-3 pt-4 pb-44 sm:px-6 overflow-x-clip">
				{@render children()}
			</main>
		{:else if showAppShell}
			<DegradedBanner />
			<VersionOverlays bind:updateAvailable={versionUpdateAvailable} />

			<div class="drawer md:drawer-open">
				<input id="main-drawer" type="checkbox" class="drawer-toggle" />

				<div class="drawer-content flex min-w-0 flex-col">
					<header class="musicseerr-topbar navbar sticky top-0 z-50">
						<div class="navbar-start w-auto gap-0.5">
							<label
								for="main-drawer"
								class="btn btn-ghost btn-square btn-md relative md:hidden"
								aria-label={authStore.isAdmin && versionUpdateAvailable
									? 'Open menu - update available'
									: 'Open menu'}
							>
								<Menu class="h-5 w-5" />
								{#if authStore.isAdmin && versionUpdateAvailable}
									<span
										class="absolute top-2 right-2 h-2.5 w-2.5 rounded-full bg-accent ring-2 ring-base-200"
										aria-hidden="true"
									></span>
								{/if}
							</label>
							<a href="/" class="btn btn-ghost px-1.5 sm:px-3" aria-label="Home">
								<img src="/logo_wide.svg?v=9" alt="SongArr" class="h-8 hidden sm:block" />
								<img src="/logo_icon.svg?v=9" alt="SongArr" class="h-8 block sm:hidden" />
							</a>
						</div>
						<div class="navbar-center min-w-0 grow justify-center px-1 sm:px-4">
							<div class="w-full max-w-2xl">
								<SearchSuggestions
									bind:query
									onSearch={handleSearch}
									onSearchSongs={handleSearchSongs}
									onSelect={handleSuggestionSelect}
									placeholder="Search songs, albums, or artists..."
									showShortcut={true}
									id="navbar-suggest"
								/>
							</div>
						</div>
						<div class="navbar-end w-auto gap-1.5 pr-1 sm:pr-3">
							{#if !lidarrDisabled}
								<a
									href="/requests"
									class="btn btn-ghost btn-sm rounded-full gap-1.5 hidden sm:inline-flex border border-white/[0.07] hover:border-primary/35 hover:bg-base-200/80 transition-all"
									aria-label="Active requests"
									title="View requests queue"
								>
									<Download class="h-4 w-4 text-primary" />
									<span class="text-xs font-semibold hidden lg:inline">Requests</span>
									{#if requestCountStore.count > 0}
										<span
											class="inline-flex items-center justify-center min-w-5 h-5 px-1.5 rounded-full bg-primary/20 text-primary text-[11px] font-bold tabular-nums"
										>
											{requestCountStore.count}
										</span>
									{/if}
								</a>
							{/if}
							<a
								href="/profile"
								class="btn btn-ghost btn-circle btn-md hover:bg-base-200/80"
								aria-label="Profile"
								title={authStore.user?.display_name || 'Profile'}
							>
								{#if userInitial}
									<span
										class="flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-accent/25 via-primary/25 to-secondary/25 border border-white/15 text-xs font-bold text-base-content"
									>
										{userInitial}
									</span>
								{:else}
									<UserRound class="h-5 w-5" />
								{/if}
							</a>
						</div>
					</header>

					<main
						id="main-content"
						class="musicseerr-main-content flex-1"
						class:musicseerr-player-visible={playerStore.isPlayerVisible}
					>
						{@render children()}
					</main>
				</div>

				<div class="drawer-side songarr-sidebar z-[80] md:z-auto is-drawer-close:overflow-visible">
					<label for="main-drawer" aria-label="close sidebar" class="drawer-overlay"></label>
					<div
						class="w-64 md:is-drawer-close:w-16 md:is-drawer-open:w-64 flex flex-col items-start min-h-full bg-base-200/95 md:bg-transparent backdrop-blur-2xl md:backdrop-blur-none"
						style="padding-top: var(--ms-safe-top); padding-bottom: var(--ms-safe-bottom);"
					>
						<nav class="w-full grow" aria-label="Sidebar navigation">
							<ul class="menu w-full p-2 [&_li>*]:py-3">
								<li
									class="menu-title px-3 pt-1 pb-0.5 text-[10px] font-bold uppercase tracking-[0.14em] text-base-content/60 is-drawer-close:hidden"
								>
									Browse
								</li>

								<li>
									<a
										href="/"
										class="is-drawer-close:tooltip is-drawer-close:tooltip-right"
										class:menu-active={isNavActive('/')}
										aria-current={isNavActive('/') ? 'page' : undefined}
										data-tip="Home"
									>
										<House class="h-6 w-6" />
										<span class="is-drawer-close:hidden">Home</span>
									</a>
								</li>

								<li>
									<a
										href="/discover"
										class="is-drawer-close:tooltip is-drawer-close:tooltip-right"
										class:menu-active={isNavActive('/discover')}
										aria-current={isNavActive('/discover') ? 'page' : undefined}
										data-tip="Discover"
									>
										<Compass class="h-6 w-6" />
										<span class="is-drawer-close:hidden">Discover</span>
									</a>
								</li>

								<li>
									<a
										href="/studio"
										class="is-drawer-close:tooltip is-drawer-close:tooltip-right"
										class:menu-active={isNavActive('/studio')}
										aria-current={isNavActive('/studio') ? 'page' : undefined}
										data-tip="Sonic Studio"
									>
										<Sparkles class="h-6 w-6" />
										<span class="is-drawer-close:hidden">Sonic Studio</span>
									</a>
								</li>

								<li>
									<a
										href={lidarrDisabled ? undefined : '/library'}
										aria-disabled={lidarrDisabled ? 'true' : undefined}
										class="is-drawer-close:tooltip is-drawer-close:tooltip-right"
										class:tooltip={lidarrDisabled}
										class:tooltip-right={lidarrDisabled}
										class:opacity-40={lidarrDisabled}
										class:cursor-not-allowed={lidarrDisabled}
										class:menu-active={!lidarrDisabled && isNavActive('/library')}
										aria-current={!lidarrDisabled && isNavActive('/library') ? 'page' : undefined}
										data-tip={lidarrDisabled ? 'Connect Lidarr in Settings to enable' : 'Library'}
									>
										<div class="relative">
											<Headphones class="h-6 w-6" />
											{#if syncStatus.isActive}
												<span
													class="absolute -top-1 -right-1 badge badge-primary badge-xs w-2.5 h-2.5 p-0 animate-pulse"
													aria-label="Library sync in progress"
												></span>
											{/if}
										</div>
										<span class="is-drawer-close:hidden">Library</span>
									</a>
								</li>

								<li>
									<a
										href={lidarrDisabled ? undefined : '/playlists'}
										aria-disabled={lidarrDisabled ? 'true' : undefined}
										class="is-drawer-close:tooltip is-drawer-close:tooltip-right"
										class:tooltip={lidarrDisabled}
										class:tooltip-right={lidarrDisabled}
										class:opacity-40={lidarrDisabled}
										class:cursor-not-allowed={lidarrDisabled}
										class:menu-active={!lidarrDisabled && isNavActive('/playlists')}
										aria-current={!lidarrDisabled && isNavActive('/playlists') ? 'page' : undefined}
										data-tip={lidarrDisabled ? 'Connect Lidarr in Settings to enable' : 'Playlists'}
									>
										<ListMusic class="h-6 w-6" />
										<span class="is-drawer-close:hidden">Playlists</span>
									</a>
								</li>

								{#if integrations.current.youtube || integrations.current.jellyfin || integrations.current.navidrome || integrations.current.plex}
									<div class="divider my-1 opacity-40"></div>
									<li
										class="menu-title px-3 pt-1 pb-0.5 text-[10px] font-bold uppercase tracking-[0.14em] text-base-content/60 is-drawer-close:hidden"
									>
										Sources
									</li>
								{/if}

								{#if integrations.current.youtube}
									<li>
										<a
											href="/library/youtube"
											class="is-drawer-close:tooltip is-drawer-close:tooltip-right"
											class:menu-active={isNavActive('/library/youtube')}
											aria-current={isNavActive('/library/youtube') ? 'page' : undefined}
											data-tip="YouTube"
										>
											<YouTubeIcon class="h-6 w-6 text-error" />
											<span class="is-drawer-close:hidden">YouTube</span>
										</a>
									</li>
								{/if}

								{#if integrations.current.jellyfin}
									<li>
										<a
											href="/library/jellyfin"
											class="is-drawer-close:tooltip is-drawer-close:tooltip-right"
											class:menu-active={isNavActive('/library/jellyfin')}
											aria-current={isNavActive('/library/jellyfin') ? 'page' : undefined}
											data-tip="Jellyfin"
										>
											<div class="relative inline-flex">
												<JellyfinIcon class="h-6 w-6 text-info" />
												{#if nowPlayingMerged.isSourcePlaying('jellyfin')}
													<span
														class="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-primary animate-pulse"
													></span>
												{/if}
											</div>
											<span class="is-drawer-close:hidden">Jellyfin</span>
											{#if nowPlayingMerged.isSourcePlaying('jellyfin')}
												<div
													class="now-playing-bars now-playing-bars--sm ml-auto is-drawer-close:hidden"
												>
													<span></span><span></span><span></span>
												</div>
											{/if}
										</a>
									</li>
								{/if}

								{#if integrations.current.navidrome}
									<li>
										<a
											href="/library/navidrome"
											class="is-drawer-close:tooltip is-drawer-close:tooltip-right"
											class:menu-active={isNavActive('/library/navidrome')}
											aria-current={isNavActive('/library/navidrome') ? 'page' : undefined}
											data-tip="Navidrome"
										>
											<div class="relative inline-flex">
												<NavidromeIcon class="h-6 w-6 text-primary" />
												{#if nowPlayingMerged.isSourcePlaying('navidrome')}
													<span
														class="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-primary animate-pulse"
													></span>
												{/if}
											</div>
											<span class="is-drawer-close:hidden">Navidrome</span>
											{#if nowPlayingMerged.isSourcePlaying('navidrome')}
												<div
													class="now-playing-bars now-playing-bars--sm ml-auto is-drawer-close:hidden"
												>
													<span></span><span></span><span></span>
												</div>
											{/if}
										</a>
									</li>
								{/if}

								{#if integrations.current.plex}
									<li>
										<a
											href="/library/plex"
											class="is-drawer-close:tooltip is-drawer-close:tooltip-right"
											class:menu-active={isNavActive('/library/plex')}
											aria-current={isNavActive('/library/plex') ? 'page' : undefined}
											data-tip="Plex"
										>
											<div class="relative inline-flex">
												<PlexIcon class="h-6 w-6" style="color: rgb(var(--brand-plex))" />
												{#if nowPlayingMerged.isSourcePlaying('plex')}
													<span
														class="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-primary animate-pulse"
													></span>
												{/if}
											</div>
											<span class="is-drawer-close:hidden">Plex</span>
											{#if nowPlayingMerged.isSourcePlaying('plex')}
												<div
													class="now-playing-bars now-playing-bars--sm ml-auto is-drawer-close:hidden"
												>
													<span></span><span></span><span></span>
												</div>
											{/if}
										</a>
									</li>
								{/if}

								<div class="divider my-1 opacity-40"></div>
								<li
									class="menu-title px-3 pt-1 pb-0.5 text-[10px] font-bold uppercase tracking-[0.14em] text-base-content/60 is-drawer-close:hidden"
								>
									Queue
								</li>
								<li>
									<a
										href={lidarrDisabled ? undefined : '/requests'}
										aria-disabled={lidarrDisabled ? 'true' : undefined}
										class="is-drawer-close:tooltip is-drawer-close:tooltip-right"
										class:tooltip={lidarrDisabled}
										class:tooltip-right={lidarrDisabled}
										class:opacity-40={lidarrDisabled}
										class:cursor-not-allowed={lidarrDisabled}
										class:menu-active={!lidarrDisabled && isNavActive('/requests')}
										aria-current={!lidarrDisabled && isNavActive('/requests') ? 'page' : undefined}
										data-tip={lidarrDisabled ? 'Connect Lidarr in Settings to enable' : 'Requests'}
									>
										<div class="relative">
											<Download class="h-6 w-6" />
											{#if requestCountStore.count > 0}
												<span
													class="absolute -top-2 -right-2 badge badge-info badge-xs w-4 h-4 p-0 text-[10px] font-bold"
													>{requestCountStore.count}</span
												>
											{/if}
										</div>
										<span class="is-drawer-close:hidden">Requests</span>
									</a>
								</li>

								{#if authStore.isAdmin}
									<li>
										<a
											href="/requests?tab=approvals"
											class="is-drawer-close:tooltip is-drawer-close:tooltip-right"
											class:menu-active={isNavActive('/requests?tab=approvals')}
											aria-current={isNavActive('/requests?tab=approvals') ? 'page' : undefined}
											data-tip="Approvals"
										>
											<div class="relative">
												<ShieldCheck class="h-6 w-6" />
												{#if pendingApprovalCountStore.count > 0}
													<span
														class="absolute -top-2 -right-2 badge badge-warning badge-xs w-4 h-4 p-0 text-[10px] font-bold"
														>{pendingApprovalCountStore.count}</span
													>
												{/if}
											</div>
											<span class="is-drawer-close:hidden">Approvals</span>
										</a>
									</li>
								{/if}
							</ul>
						</nav>
						<div class="w-full p-2 flex flex-col gap-1" class:pb-24={playerStore.isPlayerVisible}>
							{#if authStore.isAdmin}
								<div
									class="w-full is-drawer-close:tooltip is-drawer-close:tooltip-right"
									data-tip={versionUpdateAvailable ? 'Settings - update available' : 'Settings'}
								>
									<a
										href={versionUpdateAvailable ? '/settings?tab=about' : '/settings'}
										class="btn btn-ghost w-full justify-start gap-3 px-3 font-normal is-drawer-close:btn-circle is-drawer-close:justify-center is-drawer-close:px-0"
										aria-label={versionUpdateAvailable ? 'Settings - update available' : 'Settings'}
									>
										<div class="relative shrink-0">
											<Settings class="h-6 w-6" />
											{#if versionUpdateAvailable}
												<span
													class="absolute -top-1.5 -right-1.5 flex h-4.5 w-4.5 items-center justify-center rounded-full bg-accent text-accent-content shadow-sm shadow-accent/30"
												>
													<ArrowUpCircle class="h-3 w-3" />
												</span>
											{/if}
										</div>
										<span class="is-drawer-close:hidden">Settings</span>
									</a>
								</div>
							{/if}
							<div
								class="w-full is-drawer-close:tooltip is-drawer-close:tooltip-right"
								data-tip="Log out"
							>
								<button
									onclick={() => void signOut.run(page.url)}
									disabled={signOut.pending}
									class="btn btn-ghost w-full justify-start gap-3 px-3 font-normal is-drawer-close:btn-circle is-drawer-close:justify-center is-drawer-close:px-0"
									aria-label="Log out"
								>
									<LogOut class="h-6 w-6 shrink-0" />
									<span class="is-drawer-close:hidden">Log out</span>
								</button>
							</div>
							<div
								class="w-full is-drawer-close:tooltip is-drawer-close:tooltip-right"
								data-tip="Toggle sidebar"
							>
								<label
									for="main-drawer"
									aria-label="Toggle sidebar"
									class="btn btn-ghost w-full justify-start gap-3 px-3 font-normal drawer-button is-drawer-close:btn-circle is-drawer-close:justify-center is-drawer-close:px-0"
								>
									<PanelLeft class="h-6 w-6 shrink-0 is-drawer-open:rotate-y-180" />
									<span class="is-drawer-close:hidden">Collapse</span>
								</label>
							</div>
						</div>
					</div>
				</div>
			</div>
			<nav class="musicseerr-bottom-nav md:hidden" aria-label="Primary navigation">
				<a
					href="/"
					class="musicseerr-bottom-nav__item"
					class:active={isNavActive('/')}
					aria-current={isNavActive('/') ? 'page' : undefined}
				>
					<House />
					<span>Home</span>
				</a>
				<a
					href="/discover"
					class="musicseerr-bottom-nav__item"
					class:active={isNavActive('/discover')}
					aria-current={isNavActive('/discover') ? 'page' : undefined}
				>
					<Compass />
					<span>Discover</span>
				</a>
				<a
					href={lidarrDisabled ? undefined : '/requests'}
					aria-disabled={lidarrDisabled ? 'true' : undefined}
					class="musicseerr-bottom-nav__item"
					class:active={!lidarrDisabled && isNavActive('/requests')}
					class:opacity-40={lidarrDisabled}
					class:pointer-events-none={lidarrDisabled}
					aria-current={!lidarrDisabled && isNavActive('/requests') ? 'page' : undefined}
				>
					<Download />
					<span>Requests</span>
					{#if requestCountStore.count > 0}
						<span
							class="musicseerr-bottom-nav__badge"
							aria-label="{requestCountStore.count} active requests"
						>
							{requestCountStore.count}
						</span>
					{/if}
				</a>
				<a
					href={lidarrDisabled ? undefined : '/library'}
					aria-disabled={lidarrDisabled ? 'true' : undefined}
					class="musicseerr-bottom-nav__item"
					class:active={!lidarrDisabled && isNavActive('/library')}
					class:opacity-40={lidarrDisabled}
					class:pointer-events-none={lidarrDisabled}
					aria-current={!lidarrDisabled && isNavActive('/library') ? 'page' : undefined}
				>
					<Headphones />
					<span>Library</span>
					{#if syncStatus.isActive}
						<span class="musicseerr-bottom-nav__badge" aria-label="Library sync in progress"></span>
					{/if}
				</a>
				{#if !lidarrDisabled}
					<a
						href="/playlists"
						class="musicseerr-bottom-nav__item"
						class:active={isNavActive('/playlists')}
						aria-current={isNavActive('/playlists') ? 'page' : undefined}
					>
						<ListMusic />
						<span>Playlists</span>
					</a>
				{:else if authStore.isAdmin}
					<a
						href={versionUpdateAvailable ? '/settings?tab=about' : '/settings'}
						class="musicseerr-bottom-nav__item"
						class:active={isNavActive('/settings')}
						aria-current={isNavActive('/settings') ? 'page' : undefined}
					>
						<Settings />
						<span>Settings</span>
						{#if versionUpdateAvailable}
							<span class="musicseerr-bottom-nav__badge" aria-label="Update available">
								<ArrowUpCircle class="h-3 w-3" />
							</span>
						{/if}
					</a>
				{:else}
					<a
						href="/profile"
						class="musicseerr-bottom-nav__item"
						class:active={isNavActive('/profile')}
						aria-current={isNavActive('/profile') ? 'page' : undefined}
					>
						<UserRound />
						<span>Profile</span>
					</a>
				{/if}
			</nav>
		{:else if mode === 'embedded' && page.url.pathname === '/login'}
			<PlayerSignIn />
		{:else}
			{@render children()}
		{/if}

		<dialog id="search_modal" class="modal">
			<div class="modal-box overflow-visible">
				<form method="dialog">
					<button class="btn btn-sm btn-circle btn-ghost absolute right-2 top-2" aria-label="Close"
						><X class="h-4 w-4" /></button
					>
				</form>
				<h3 class="font-bold text-lg mb-4">Search</h3>
				<SearchSuggestions
					bind:query={modalQuery}
					onSearch={handleModalSearch}
					onSearchSongs={handleModalSearchSongs}
					onSelect={handleModalSuggestionSelect}
					placeholder="Search songs, albums, or artists..."
					autofocus={true}
					id="modal-suggest"
				/>
			</div>
			<form method="dialog" class="modal-backdrop">
				<button aria-label="Close modal">close</button>
			</form>
		</dialog>

		{#if $errorModal.show}
			<dialog class="modal modal-open">
				<div class="modal-box max-w-md">
					<button
						class="btn btn-sm btn-circle btn-ghost absolute right-3 top-3 opacity-60 hover:opacity-100"
						onclick={() => errorModal.hide()}
						aria-label="Close"
					>
						<X class="h-4 w-4" />
					</button>

					<div class="flex flex-col items-center text-center pt-2 pb-1">
						<div class="bg-error/10 rounded-full p-3 mb-4">
							<TriangleAlert class="h-8 w-8 text-error" />
						</div>

						<h3 class="text-lg font-bold text-base-content mb-2">
							{$errorModal.title}
						</h3>

						<p class="text-sm text-base-content/70 leading-relaxed">
							{$errorModal.message}
						</p>
					</div>

					{#if $errorModal.details}
						<div class="mt-4 rounded-box bg-base-300/60 border border-base-300 p-4">
							<div class="flex gap-3 items-start">
								<Info class="h-5 w-5 text-info shrink-0 mt-0.5" />
								<p class="text-sm text-base-content/80 leading-relaxed text-left">
									{$errorModal.details}
								</p>
							</div>
						</div>
					{/if}

					<div class="modal-action justify-center mt-5">
						<button class="btn btn-accent btn-sm px-6" onclick={() => errorModal.hide()}>
							Dismiss
						</button>
					</div>
				</div>
				<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
				<!-- svelte-ignore a11y_click_events_have_key_events -->
				<form method="dialog" class="modal-backdrop" onclick={() => errorModal.hide()}>
					<button>close</button>
				</form>
			</dialog>
		{/if}

		{#if playbackToast.visible}
			<div
				class="musicseerr-playback-toast fixed z-[75] left-1/2 -translate-x-1/2 transition-all duration-300"
				class:musicseerr-playback-toast--player={playerStore.isPlayerVisible}
				role={playbackToast.type === 'error' ? 'alert' : 'status'}
				aria-live={playbackToast.type === 'error' ? 'assertive' : 'polite'}
			>
				<div
					class="alert {playbackToast.type === 'error'
						? 'alert-error'
						: playbackToast.type === 'warning'
							? 'alert-warning'
							: 'alert-info'} shadow-lg px-4 py-2 min-w-64 max-w-md"
				>
					{#if playbackToast.type === 'error'}
						<X class="h-5 w-5 shrink-0" />
					{:else if playbackToast.type === 'warning'}
						<TriangleAlert class="h-5 w-5 shrink-0" />
					{:else}
						<Info class="h-5 w-5 shrink-0" />
					{/if}
					<span class="text-sm">{playbackToast.message}</span>
					<button
						class="btn btn-ghost btn-xs btn-circle"
						onclick={() => playbackToast.dismiss()}
						aria-label="Dismiss"
					>
						<X class="h-3.5 w-3.5" />
					</button>
				</div>
			</div>
		{/if}

		{#if browser}
			<audio bind:this={audioElement} playsinline preload="auto"></audio>
			<audio bind:this={standbyAudioElement} playsinline preload="auto"></audio>
		{/if}

		<Player />
		<BrowserMediaSession />
		{#if mode === 'web' && showAppShell}<CacheSyncIndicator />{/if}
		<BatchDownloadIndicator />
		<DiscographyDownloadModal />
		<AddToPlaylistModal bind:this={playlistModalRef} />
	</div>
</QueryProvider>

<script lang="ts">
	import { page } from '$app/state';
	import { replaceState } from '$app/navigation';
	import { onMount } from 'svelte';
	import { fromStore } from 'svelte/store';
	import { integrationStore } from '$lib/stores/integration';
	import SettingsPreferences from '$lib/components/settings/SettingsPreferences.svelte';
	import SettingsCache from '$lib/components/settings/SettingsCache.svelte';
	import SettingsLidarrConnection from '$lib/components/settings/SettingsLidarrConnection.svelte';
	import SettingsLibrarySync from '$lib/components/settings/SettingsLibrarySync.svelte';
	import SettingsJellyfin from '$lib/components/settings/SettingsJellyfin.svelte';
	import SettingsNavidrome from '$lib/components/settings/SettingsNavidrome.svelte';
	import SettingsPlex from '$lib/components/settings/SettingsPlex.svelte';
	import SettingsListenBrainz from '$lib/components/settings/SettingsListenBrainz.svelte';
	import SettingsYouTube from '$lib/components/settings/SettingsYouTube.svelte';
	import SettingsLocalFiles from '$lib/components/settings/SettingsLocalFiles.svelte';
	import SettingsLastFm from '$lib/components/settings/SettingsLastFm.svelte';
	import SettingsScrobbling from '$lib/components/settings/SettingsScrobbling.svelte';
	import SettingsMusicSource from '$lib/components/settings/SettingsMusicSource.svelte';
	import SettingsAdvanced from '$lib/components/settings/SettingsAdvanced.svelte';
	import SettingsMusicBrainz from '$lib/components/settings/SettingsMusicBrainz.svelte';
	import SettingsAbout from '$lib/components/settings/SettingsAbout.svelte';
	import SettingsHome from '$lib/components/settings/SettingsHome.svelte';
	import SettingsDiscover from '$lib/components/settings/SettingsDiscover.svelte';
	import SettingsUsers from '$lib/components/settings/SettingsUsers.svelte';
	import SettingsSecurity from '$lib/components/settings/SettingsSecurity.svelte';
	import { authStore } from '$lib/stores/authStore.svelte';
	import { playbackSettings } from '$lib/stores/playbackSettings.svelte';
	import { getUpdateCheckQuery } from '$lib/queries/VersionQuery.svelte';
	import {
		Settings2,
		Music,
		Shield,
		Youtube,
		Headphones,
		Database,
		Settings,
		Radio,
		Activity,
		BarChart3,
		Info,
		ArrowUpCircle,
		Globe,
		Home,
		Compass,
		Users,
		ShieldCheck,
		Search,
		X
	} from 'lucide-svelte';
	import JellyfinIcon from '$lib/components/JellyfinIcon.svelte';
	import NavidromeIcon from '$lib/components/NavidromeIcon.svelte';
	import PlexIcon from '$lib/components/PlexIcon.svelte';

	const integration = fromStore(integrationStore);
	const updateCheckQuery = getUpdateCheckQuery();
	const updateAvailable = $derived(updateCheckQuery.data?.update_available ?? false);

	const connectionMap: Record<
		string,
		| 'lastfm'
		| 'listenbrainz'
		| 'jellyfin'
		| 'navidrome'
		| 'plex'
		| 'youtube'
		| 'localfiles'
		| 'lidarr'
	> = {
		lastfm: 'lastfm',
		listenbrainz: 'listenbrainz',
		jellyfin: 'jellyfin',
		navidrome: 'navidrome',
		plex: 'plex',
		youtube: 'youtube',
		'local-files': 'localfiles',
		'lidarr-connection': 'lidarr'
	};

	type GroupId = 'General' | 'Library' | 'Media & Tracking' | 'System';

	let activeTab = $state('settings');
	let settingsSearch = $state('');

	const tabs = [
		{ id: 'settings', label: 'Release Preferences', group: 'General' as GroupId, icon: Settings2 },
		{ id: 'home', label: 'Home', group: 'General' as GroupId, icon: Home },
		{ id: 'discover', label: 'Discover', group: 'General' as GroupId, icon: Compass },

		{
			id: 'lidarr-connection',
			label: 'Lidarr Connection',
			group: 'Library' as GroupId,
			icon: Shield
		},
		{ id: 'lidarr', label: 'Library Sync', group: 'Library' as GroupId, icon: Music },
		{ id: 'local-files', label: 'Local Files', group: 'Library' as GroupId, icon: Headphones },
		{ id: 'youtube', label: 'YouTube', group: 'Library' as GroupId, icon: Youtube },

		{ id: 'plex', label: 'Plex', group: 'Media & Tracking' as GroupId, icon: PlexIcon },
		{ id: 'jellyfin', label: 'Jellyfin', group: 'Media & Tracking' as GroupId, icon: JellyfinIcon },
		{
			id: 'navidrome',
			label: 'Navidrome',
			group: 'Media & Tracking' as GroupId,
			icon: NavidromeIcon
		},
		{ id: 'lastfm', label: 'Last.fm', group: 'Media & Tracking' as GroupId, icon: Radio },
		{
			id: 'listenbrainz',
			label: 'ListenBrainz',
			group: 'Media & Tracking' as GroupId,
			icon: Music
		},
		{ id: 'scrobbling', label: 'Scrobbling', group: 'Media & Tracking' as GroupId, icon: Activity },
		{
			id: 'music-source',
			label: 'Music Source',
			group: 'Media & Tracking' as GroupId,
			icon: BarChart3
		},

		...(authStore.isAdmin
			? [
					{ id: 'users', label: 'Users', group: 'System' as GroupId, icon: Users },
					{ id: 'security', label: 'Security', group: 'System' as GroupId, icon: ShieldCheck }
				]
			: []),
		{ id: 'cache', label: 'Cache', group: 'System' as GroupId, icon: Database },
		{ id: 'musicbrainz', label: 'MusicBrainz', group: 'System' as GroupId, icon: Globe },
		{ id: 'advanced', label: 'Advanced', group: 'System' as GroupId, icon: Settings },
		{ id: 'about', label: 'About', group: 'System' as GroupId, icon: Info }
	];

	const groups: GroupId[] = ['General', 'Library', 'Media & Tracking', 'System'];

	const isSearching = $derived(settingsSearch.trim().length > 0);

	const groupedTabs = $derived.by(() => {
		const q = settingsSearch.trim().toLowerCase();
		const filtered = q
			? tabs.filter((tab) => (tab.label + ' ' + tab.group).toLowerCase().includes(q))
			: tabs;
		return groups
			.map((group) => ({
				group,
				items: filtered.filter((tab) => tab.group === group)
			}))
			.filter((section) => section.items.length > 0);
	});

	const activeTabMeta = $derived(tabs.find((t) => t.id === activeTab) ?? tabs[0]);

	function selectTab(id: string) {
		activeTab = id;
		const url = new URL(page.url);
		url.searchParams.set('tab', id);
		replaceState(url, {});
	}

	onMount(() => {
		integrationStore.ensureLoaded();
	});

	$effect(() => {
		const tabParam = page.url.searchParams.get('tab');
		if (tabParam) {
			const match = tabs.find((t) => t.id === tabParam);
			if (match) {
				activeTab = match.id;
			}
		}
	});
</script>

<div class="w-full px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
	<!-- Page Header -->
	<header class="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
		<div>
			<h1 class="text-3xl font-bold tracking-tight">Settings</h1>
			<p class="mt-1 text-sm text-base-content/60">
				Playback preferences, library connections, media servers, and system controls.
			</p>
		</div>
	</header>

	<!-- Mobile Navigation (< lg): Clean Liquid Glass Picker + Search -->
	<div class="mb-5 flex flex-col gap-3 lg:hidden">
		<div class="liquid-glass flex flex-col gap-2.5 rounded-2xl p-3">
			<label class="input input-sm w-full rounded-xl">
				<Search class="h-4 w-4 text-base-content/50" />
				<input
					type="search"
					bind:value={settingsSearch}
					placeholder="Search settings…"
					aria-label="Find a setting"
				/>
				{#if isSearching}
					<button
						type="button"
						class="btn btn-ghost btn-xs btn-circle"
						aria-label="Clear search"
						onclick={() => (settingsSearch = '')}
					>
						<X class="h-3.5 w-3.5" />
					</button>
				{/if}
			</label>

			{#if isSearching}
				{#if groupedTabs.length === 0}
					<p class="px-2 py-2 text-sm text-base-content/60">No matching settings.</p>
				{:else}
					<div class="flex flex-wrap gap-1.5">
						{#each groupedTabs as section (section.group)}
							{#each section.items as tab (tab.id)}
								{@const Icon = tab.icon}
								<button
									type="button"
									class="btn btn-xs rounded-full gap-1.5 {activeTab === tab.id
										? 'btn-primary'
										: 'btn-ghost bg-white/5 border border-white/10'}"
									onclick={() => selectTab(tab.id)}
								>
									<Icon class="h-3.5 w-3.5" />
									{tab.label}
								</button>
							{/each}
						{/each}
					</div>
				{/if}
			{:else}
				<select
					class="select select-sm w-full rounded-xl font-medium"
					aria-label="Choose settings section"
					value={activeTab}
					onchange={(e) => selectTab((e.currentTarget as HTMLSelectElement).value)}
				>
					{#each groupedTabs as section (section.group)}
						<optgroup label={section.group}>
							{#each section.items as tab (tab.id)}
								<option value={tab.id}>{tab.label}</option>
							{/each}
						</optgroup>
					{/each}
				</select>
			{/if}
		</div>
	</div>

	<!-- Desktop Layout (lg+): Full-Width Unified Liquid Glass Sidebar + Content -->
	<div class="flex flex-col gap-6 lg:flex-row lg:items-start lg:gap-8">
		<aside
			class="hidden lg:flex lg:w-72 lg:shrink-0 lg:sticky lg:top-20 lg:flex-col liquid-glass rounded-3xl p-3.5 max-h-[calc(100dvh-6.5rem)]"
		>
			<label class="input input-sm mb-3 w-full rounded-xl shrink-0">
				<Search class="h-3.5 w-3.5 text-base-content/50" />
				<input
					type="search"
					bind:value={settingsSearch}
					placeholder="Search settings…"
					aria-label="Find a setting"
				/>
				{#if isSearching}
					<button
						type="button"
						class="btn btn-ghost btn-xs btn-circle"
						aria-label="Clear search"
						onclick={() => (settingsSearch = '')}
					>
						<X class="h-3.5 w-3.5" />
					</button>
				{/if}
			</label>

			<nav class="overflow-y-auto pr-0.5 space-y-4" aria-label="Settings sections">
				{#if groupedTabs.length === 0}
					<p class="px-3 py-4 text-sm text-base-content/60">No matching settings.</p>
				{:else}
					{#each groupedTabs as section (section.group)}
						<div>
							<p
								class="px-3 pb-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-base-content/45"
							>
								{section.group}
							</p>
							<ul class="space-y-0.5">
								{#each section.items as tab (tab.id)}
									{@const Icon = tab.icon}
									<li>
										<button
											type="button"
											class="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-medium transition-all {activeTab ===
											tab.id
												? 'bg-primary/15 text-primary font-semibold'
												: 'text-base-content/70 hover:bg-white/[0.06] hover:text-base-content'}"
											aria-current={activeTab === tab.id ? 'page' : undefined}
											onclick={() => selectTab(tab.id)}
										>
											<Icon class="h-4 w-4 shrink-0 opacity-85" />
											<span class="truncate">{tab.label}</span>
											{#if tab.id in connectionMap}
												{@const storeKey = connectionMap[tab.id]}
												{@const connected = integration.current[storeKey]}
												<span
													class="ml-auto h-2 w-2 shrink-0 rounded-full {connected
														? 'bg-success shadow-[0_0_8px_rgba(52,211,153,0.65)]'
														: 'bg-base-content/20'}"
												>
													<span class="sr-only">{connected ? 'Connected' : 'Not connected'}</span>
												</span>
											{/if}
											{#if tab.id === 'about' && updateAvailable}
												<span
													class="ml-auto flex items-center gap-1 rounded-full bg-accent/20 px-2 py-0.5 text-[10px] font-semibold text-accent"
												>
													<ArrowUpCircle class="h-3 w-3" />
													Update
												</span>
											{/if}
										</button>
									</li>
								{/each}
							</ul>
						</div>
					{/each}
				{/if}
			</nav>
		</aside>

		<main class="min-w-0 flex-1">
			<!-- Plexamp v4 Appearance & Playback Quick Strip -->
			<section class="mb-6 rounded-2xl border border-white/[0.08] bg-[#15151b] p-4 sm:p-5">
				<div class="mb-3 flex items-center justify-between gap-2">
					<div>
						<h2 class="text-sm font-bold text-white">Appearance &amp; Playback</h2>
						<p class="text-xs text-white/55">UltraBlur theming, Sweet Fades, and DSP</p>
					</div>
				</div>
				<div class="grid gap-3 sm:grid-cols-3">
					<label
						class="flex cursor-pointer items-center justify-between rounded-xl bg-white/[0.04] px-3.5 py-2.5"
					>
						<span class="text-xs font-semibold text-white/85">UltraBlur Artwork</span>
						<input
							type="checkbox"
							class="toggle toggle-primary toggle-sm"
							checked={playbackSettings.ultraBlurEnabled}
							onchange={(e) =>
								playbackSettings.setUltraBlurEnabled((e.currentTarget as HTMLInputElement).checked)}
						/>
					</label>
					<label
						class="flex cursor-pointer items-center justify-between rounded-xl bg-white/[0.04] px-3.5 py-2.5"
					>
						<span class="text-xs font-semibold text-white/85">Limiter</span>
						<input
							type="checkbox"
							class="toggle toggle-primary toggle-sm"
							checked={playbackSettings.limiterEnabled}
							onchange={(e) =>
								playbackSettings.setLimiterEnabled((e.currentTarget as HTMLInputElement).checked)}
						/>
					</label>
					<div class="flex items-center justify-between rounded-xl bg-white/[0.04] px-3.5 py-2">
						<span class="text-xs font-semibold text-white/85">Sweet Fades</span>
						<select
							class="select select-xs bg-transparent border-white/10 text-xs font-semibold"
							aria-label="Crossfade duration"
							value={playbackSettings.crossfadeSeconds}
							onchange={(e) =>
								playbackSettings.setCrossfadeSeconds(
									Number((e.currentTarget as HTMLSelectElement).value)
								)}
						>
							<option value={0}>Gapless</option>
							<option value={2}>2s</option>
							<option value={4}>4s</option>
							<option value={6}>6s</option>
							<option value={8}>8s</option>
							<option value={12}>12s</option>
						</select>
					</div>
				</div>
			</section>

			{#if activeTabMeta}
				<div class="mb-4 flex items-center gap-2 text-xs font-medium text-base-content/50">
					<span>{activeTabMeta.group}</span>
					<span>/</span>
					<span class="text-base-content/85">{activeTabMeta.label}</span>
				</div>
			{/if}

			{#if activeTab === 'settings'}
				<SettingsPreferences />
			{:else if activeTab === 'home'}
				<SettingsHome />
			{:else if activeTab === 'discover'}
				<SettingsDiscover />
			{:else if activeTab === 'music-source'}
				<SettingsMusicSource />
			{:else if activeTab === 'cache'}
				<SettingsCache />
			{:else if activeTab === 'lidarr-connection'}
				<SettingsLidarrConnection />
			{:else if activeTab === 'lidarr'}
				<SettingsLibrarySync />
			{:else if activeTab === 'jellyfin'}
				<SettingsJellyfin />
			{:else if activeTab === 'navidrome'}
				<SettingsNavidrome />
			{:else if activeTab === 'plex'}
				<SettingsPlex />
			{:else if activeTab === 'listenbrainz'}
				<SettingsListenBrainz />
			{:else if activeTab === 'youtube'}
				<SettingsYouTube />
			{:else if activeTab === 'local-files'}
				<SettingsLocalFiles />
			{:else if activeTab === 'lastfm'}
				<SettingsLastFm />
			{:else if activeTab === 'scrobbling'}
				<SettingsScrobbling />
			{:else if activeTab === 'musicbrainz'}
				<SettingsMusicBrainz />
			{:else if activeTab === 'advanced'}
				<SettingsAdvanced />
			{:else if activeTab === 'about'}
				<SettingsAbout />
			{:else if activeTab === 'security' && authStore.isAdmin}
				<SettingsSecurity />
			{:else if activeTab === 'users' && authStore.isAdmin}
				<SettingsUsers />
			{/if}
		</main>
	</div>
</div>

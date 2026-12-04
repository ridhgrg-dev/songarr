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
	let activeGroup = $state<GroupId>('General');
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
		{ id: 'listenbrainz', label: 'ListenBrainz', group: 'Media & Tracking' as GroupId, icon: Music },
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

	const visibleTabs = $derived.by(() => {
		const q = settingsSearch.trim().toLowerCase();
		if (q) {
			return tabs.filter((tab) => (tab.label + ' ' + tab.group).toLowerCase().includes(q));
		}
		return tabs.filter((tab) => tab.group === activeGroup);
	});

	function selectGroup(group: GroupId) {
		activeGroup = group;
		settingsSearch = '';
		const first = tabs.find((t) => t.group === group);
		if (first && tabs.find((t) => t.id === activeTab)?.group !== group) {
			selectTab(first.id);
		}
	}

	function selectTab(id: string) {
		activeTab = id;
		const match = tabs.find((t) => t.id === id);
		if (match) activeGroup = match.group;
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
				activeGroup = match.group;
			}
		}
	});
</script>

<div class="min-h-screen bg-base-100">
	<div class="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
		<!-- Clean Header + Search -->
		<header class="mb-6 flex flex-col gap-4 border-b border-base-content/10 pb-5 sm:flex-row sm:items-end sm:justify-between">
			<div>
				<h1 class="text-3xl font-bold tracking-tight">Settings</h1>
				<p class="mt-1 text-sm text-base-content/60">
					Manage playback preferences, library connections, and server security.
				</p>
			</div>
			<label class="input input-sm w-full sm:w-64 rounded-xl bg-base-200/70">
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
		</header>

		<!-- Calm Top Category Bar (replaces 5 stacked boxes) -->
		{#if !isSearching}
			<nav
				class="mb-6 flex flex-wrap items-center gap-1.5"
				aria-label="Settings categories"
			>
				{#each groups as group (group)}
					<button
						type="button"
						class="btn btn-sm rounded-full px-4 transition-all {activeGroup === group
							? 'btn-primary shadow-sm'
							: 'btn-ghost text-base-content/70 hover:bg-base-200'}"
						aria-current={activeGroup === group ? 'true' : undefined}
						onclick={() => selectGroup(group)}
					>
						{group}
					</button>
				{/each}
			</nav>
		{/if}

		<!-- Airy Two-Column Layout -->
		<div class="flex flex-col gap-6 lg:flex-row lg:gap-10">
			<aside class="lg:w-56 lg:shrink-0 lg:border-r lg:border-base-content/10 lg:pr-6">
				{#if visibleTabs.length === 0}
					<p class="px-2 py-4 text-sm text-base-content/60">No matching settings.</p>
				{:else}
					<ul class="flex flex-row gap-1.5 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible lg:pb-0">
						{#each visibleTabs as tab (tab.id)}
							{@const Icon = tab.icon}
							<li class="shrink-0">
								<button
									type="button"
									class="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-medium transition-colors {activeTab ===
									tab.id
										? 'bg-primary/15 text-primary'
										: 'text-base-content/75 hover:bg-base-200/80 hover:text-base-content'}"
									aria-current={activeTab === tab.id ? 'page' : undefined}
									onclick={() => selectTab(tab.id)}
								>
									<Icon class="h-4 w-4 shrink-0" />
									<span class="truncate">{tab.label}</span>
									{#if tab.id in connectionMap}
										{@const storeKey = connectionMap[tab.id]}
										{@const connected = integration.current[storeKey]}
										<span
											class="ml-auto h-2 w-2 shrink-0 rounded-full {connected
												? 'bg-success'
												: 'bg-base-content/20'}"
										>
											<span class="sr-only">{connected ? 'Connected' : 'Not connected'}</span>
										</span>
									{/if}
									{#if tab.id === 'about' && updateAvailable}
										<span
											class="ml-auto flex items-center gap-1 rounded-full bg-accent/15 px-2 py-0.5 text-[11px] font-semibold text-accent"
										>
											<ArrowUpCircle class="h-3 w-3" />
											Update
										</span>
									{/if}
								</button>
							</li>
						{/each}
					</ul>
				{/if}
			</aside>

			<main class="min-w-0 flex-1">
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
</div>

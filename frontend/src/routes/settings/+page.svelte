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
		Search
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

	let activeTab = $state('lidarr-connection');
	let settingsSearch = $state('');
	let showAllSettings = $state(false);

	const essentialTabIds = new Set([
		'lidarr-connection',
		'local-files',
		'lidarr',
		'settings',
		'users',
		'security',
		'about'
	]);

	const tabs = [
		{ id: 'settings', label: 'Release Preferences', group: 'Preferences', icon: Settings2 },
		{ id: 'home', label: 'Home', group: 'Preferences', icon: Home },
		{ id: 'discover', label: 'Discover', group: 'Preferences', icon: Compass },
		{ id: 'lastfm', label: 'Last.fm', group: 'Music Tracking', icon: Radio },
		{ id: 'listenbrainz', label: 'ListenBrainz', group: 'Music Tracking', icon: Music },
		{ id: 'scrobbling', label: 'Scrobbling', group: 'Music Tracking', icon: Activity },
		{ id: 'music-source', label: 'Music Source', group: 'Music Tracking', icon: BarChart3 },
		{ id: 'jellyfin', label: 'Jellyfin', group: 'Media Servers', icon: JellyfinIcon },
		{ id: 'navidrome', label: 'Navidrome', group: 'Media Servers', icon: NavidromeIcon },
		{ id: 'plex', label: 'Plex', group: 'Media Servers', icon: PlexIcon },
		{
			id: 'lidarr-connection',
			label: 'Lidarr Connection',
			group: 'Library & Sources',
			icon: Shield
		},
		{ id: 'lidarr', label: 'Library Sync', group: 'Library & Sources', icon: Music },
		{ id: 'youtube', label: 'YouTube', group: 'Library & Sources', icon: Youtube },
		{ id: 'local-files', label: 'Local Files', group: 'Library & Sources', icon: Headphones },
		{ id: 'cache', label: 'Cache', group: 'System', icon: Database },
		{ id: 'musicbrainz', label: 'MusicBrainz', group: 'System', icon: Globe },
		...(authStore.isAdmin
			? [
					{ id: 'users', label: 'Users', group: 'System', icon: Users },
					{ id: 'security', label: 'Security', group: 'System', icon: ShieldCheck }
				]
			: []),
		{ id: 'advanced', label: 'Advanced', group: 'System', icon: Settings },
		{ id: 'about', label: 'About', group: 'System', icon: Info }
	];

	const groups = [...new Set(tabs.map((t) => t.group))];

	const visibleTabs = $derived.by(() => {
		const q = settingsSearch.trim().toLowerCase();
		if (q) {
			return tabs.filter((tab) => (tab.label + ' ' + tab.group).toLowerCase().includes(q));
		}
		if (showAllSettings) return tabs;
		return tabs.filter((tab) => {
			if (essentialTabIds.has(tab.id) || tab.id === activeTab) return true;
			if (tab.id in connectionMap) {
				return Boolean(integration.current[connectionMap[tab.id]]);
			}
			return false;
		});
	});
	const hiddenCount = $derived(
		settingsSearch.trim() ? 0 : Math.max(0, tabs.length - visibleTabs.length)
	);

	function getTabsByGroup(group: string) {
		return visibleTabs.filter((tab) => tab.group === group);
	}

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
		if (tabParam && tabs.some((t) => t.id === tabParam)) {
			activeTab = tabParam;
		}
	});
</script>

<div class="min-h-screen bg-base-100">
	<div class="container mx-auto p-4 max-w-7xl">
		<div class="mb-6 flex flex-wrap items-end justify-between gap-3">
			<div>
				<h1 class="text-3xl font-bold">Settings</h1>
				<p class="mt-1 text-sm text-base-content/65">
					Configure your core server connections here. Desktop and mobile apps stay clutter-free.
				</p>
			</div>
			{#if hiddenCount > 0 || showAllSettings}
				<button
					type="button"
					class="btn btn-ghost btn-sm rounded-full border border-white/10"
					onclick={() => (showAllSettings = !showAllSettings)}
				>
					{showAllSettings ? 'Hide optional integrations' : `Show all settings (+${hiddenCount})`}
				</button>
			{/if}
		</div>

		<label class="mb-5 block lg:hidden">
			<span class="mb-1.5 block text-sm font-medium">Settings section</span>
			<select
				class="select w-full"
				value={activeTab}
				onchange={(event) => selectTab(event.currentTarget.value)}
			>
				{#each groups as group (group)}
					<optgroup label={group}>
						{#each tabs.filter((tab) => tab.group === group) as tab (tab.id)}
							<option value={tab.id}>{tab.label}</option>
						{/each}
					</optgroup>
				{/each}
			</select>
		</label>

		<div class="flex flex-col gap-6 lg:flex-row">
			<aside
				class="hidden space-y-3 lg:sticky lg:top-20 lg:block lg:max-h-[calc(100vh-6rem)] lg:w-64 lg:shrink-0 lg:self-start lg:overflow-y-auto"
			>
				<label class="input input-sm w-full">
					<Search class="h-4 w-4 text-base-content/55" />
					<input
						type="search"
						bind:value={settingsSearch}
						placeholder="Find a setting"
						aria-label="Find a setting"
					/>
				</label>
				{#if visibleTabs.length === 0}
					<p class="px-2 text-sm text-base-content/70">No matching settings.</p>
				{/if}
				{#each groups.filter((group) => getTabsByGroup(group).length) as group (group)}
					<div class="bg-base-200 rounded-box p-2">
						<div class="px-4 py-2">
							<h3 class="text-xs font-semibold text-base-content/50 uppercase tracking-wider">
								{group}
							</h3>
						</div>
						<ul class="menu p-0">
							{#each getTabsByGroup(group) as tab (tab.id)}
								{@const Icon = tab.icon}
								<li>
									<button
										class="justify-start text-sm"
										class:menu-active={activeTab === tab.id}
										aria-current={activeTab === tab.id ? 'page' : undefined}
										onclick={() => selectTab(tab.id)}
									>
										<Icon class="w-5 h-5" />
										<span>{tab.label}</span>
										{#if tab.id in connectionMap}
											{@const storeKey = connectionMap[tab.id]}
											{@const connected = integration.current[storeKey]}
											<span
												class="w-2 h-2 rounded-full ml-auto {connected
													? 'bg-success'
													: 'bg-base-content/20'}"
											>
												<span class="sr-only">{connected ? 'Connected' : 'Not connected'}</span>
											</span>
										{/if}
										{#if tab.id === 'about' && updateAvailable}
											<span
												class="ml-auto flex items-center gap-1 rounded-full bg-accent/15 px-2 py-0.5 text-xs font-semibold text-accent"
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
			</aside>

			<main class="flex-1 min-w-0">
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

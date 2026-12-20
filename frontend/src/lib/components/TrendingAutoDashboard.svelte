<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import { api } from '$lib/api/client';
	import { authStore } from '$lib/stores/authStore.svelte';
	import {
		Sparkles,
		Play,
		Square,
		RefreshCw,
		CheckCircle2,
		XCircle,
		Clock,
		Radio,
		Disc3,
		Trash2,
		Search,
		CalendarClock,
		SlidersHorizontal
	} from 'lucide-svelte';

	type TrendingSettings = {
		enabled: boolean;
		run_hour: number;
		max_albums_per_run: number;
		sync_lidarr_lists_first: boolean;
	};

	type TrendingLive = {
		running: boolean;
		phase: string;
		trigger: string | null;
		started_at: string | null;
		current_index: number;
		total_targets: number;
		current_artist: string | null;
		current_album: string | null;
		imported_count: number;
		skipped_count: number;
		error_count: number;
		last_error: string | null;
	};

	type TrendingRunSummary = {
		started_at: string;
		finished_at: string;
		trigger: string;
		total_targets: number;
		imported: number;
		no_match: number;
		errors: number;
		cancelled: boolean;
		error: string | null;
	};

	type TrendingItem = {
		id: string;
		lidarr_album_id: number;
		album_mbid: string;
		artist_name: string;
		album_title: string;
		release_date: string;
		cover_url: string | null;
		status: 'imported' | 'no_match' | 'in_queue' | 'error';
		source: string;
		quality: string;
		timestamp: string;
		duration_seconds: number;
		error: string | null;
	};

	type StatusResponse = {
		settings: TrendingSettings;
		slskd_configured: boolean;
		slskd_online: boolean;
		live: TrendingLive;
		next_run_at: string | null;
		last_run: TrendingRunSummary | null;
		total_imported_all_time: number;
		recent_items_count: number;
	};

	type HistoryResponse = {
		items: TrendingItem[];
		runs: TrendingRunSummary[];
		total_imported_all_time: number;
	};

	let { onRunningChange }: { onRunningChange?: (running: boolean) => void } = $props();

	let status = $state<StatusResponse | null>(null);
	let items = $state<TrendingItem[]>([]);
	let runs = $state<TrendingRunSummary[]>([]);
	let loading = $state(true);
	let busyAction = $state(false);
	let savingSettings = $state(false);
	let feedback = $state('');
	let statusFilter = $state<'all' | 'imported' | 'skipped'>('all');
	let searchQuery = $state('');

	// Local editable copies of settings
	let editEnabled = $state(true);
	let editRunHour = $state(4);
	let editMaxAlbums = $state(40);
	let editSyncFirst = $state(true);
	let settingsInitialized = false;

	let pollTimer: ReturnType<typeof setTimeout> | null = null;
	let destroyed = false;

	const filteredItems = $derived.by(() => {
		const q = searchQuery.trim().toLowerCase();
		return items.filter((item) => {
			if (statusFilter === 'imported' && item.status !== 'imported') return false;
			if (statusFilter === 'skipped' && item.status === 'imported') return false;
			if (q) {
				const hay = `${item.artist_name} ${item.album_title} ${item.release_date}`.toLowerCase();
				if (!hay.includes(q)) return false;
			}
			return true;
		});
	});

	const progressPct = $derived.by(() => {
		const live = status?.live;
		if (!live || !live.running || !live.total_targets) return 0;
		return Math.min(100, Math.round((live.current_index / live.total_targets) * 100));
	});

	function formatHour(h: number): string {
		if (h === 0) return '12:00 AM';
		if (h < 12) return `${h}:00 AM`;
		if (h === 12) return '12:00 PM';
		return `${h - 12}:00 PM`;
	}

	function formatRelative(iso: string | null | undefined): string {
		if (!iso) return '—';
		const d = new Date(iso);
		if (isNaN(d.getTime())) return '—';
		const diffSec = Math.round((Date.now() - d.getTime()) / 1000);
		if (Math.abs(diffSec) < 60) return diffSec >= 0 ? 'just now' : 'in < 1m';
		const diffMin = Math.round(diffSec / 60);
		if (Math.abs(diffMin) < 60) return diffMin > 0 ? `${diffMin}m ago` : `in ${-diffMin}m`;
		const diffHr = Math.round(diffMin / 60);
		if (Math.abs(diffHr) < 24) return diffHr > 0 ? `${diffHr}h ago` : `in ${-diffHr}h`;
		return d.toLocaleString(undefined, {
			month: 'short',
			day: 'numeric',
			hour: 'numeric',
			minute: '2-digit'
		});
	}

	function phaseLabel(phase: string): string {
		switch (phase) {
			case 'checking':
				return 'Checking Soulseek & Lidarr…';
			case 'syncing_lists':
				return 'Syncing Spotify & Lidarr trending playlists…';
			case 'loading_missing':
				return 'Finding newest missing hits…';
			case 'downloading':
				return 'Downloading MP3-320 via Soulseek…';
			case 'syncing_library':
				return 'Syncing SongArr library…';
			case 'stopping':
				return 'Stopping after current track…';
			default:
				return 'Idle';
		}
	}

	async function loadAll(silent = false) {
		if (!silent) loading = true;
		try {
			const [st, hist] = await Promise.all([
				api.get<StatusResponse>('/api/v1/trending-auto/status'),
				api.get<HistoryResponse>('/api/v1/trending-auto/history?limit=150')
			]);
			status = st;
			items = hist.items;
			runs = hist.runs;
			onRunningChange?.(st.live.running);
			if (!settingsInitialized) {
				editEnabled = st.settings.enabled;
				editRunHour = st.settings.run_hour;
				editMaxAlbums = st.settings.max_albums_per_run;
				editSyncFirst = st.settings.sync_lidarr_lists_first;
				settingsInitialized = true;
			}
		} catch {
			// keep last known state on transient failure
		} finally {
			loading = false;
			scheduleNextPoll();
		}
	}

	function scheduleNextPoll() {
		if (destroyed) return;
		if (pollTimer) clearTimeout(pollTimer);
		const delay = status?.live.running ? 3500 : 25000;
		pollTimer = setTimeout(() => {
			void loadAll(true);
		}, delay);
	}

	function flash(msg: string) {
		feedback = msg;
		setTimeout(() => {
			if (feedback === msg) feedback = '';
		}, 4000);
	}

	async function handleRunNow() {
		busyAction = true;
		try {
			await api.post('/api/v1/trending-auto/run', { max_albums: editMaxAlbums });
			flash('Started Soulseek MP3-320 trending sweep');
			await loadAll(true);
		} catch {
			flash('Could not start sweep');
		} finally {
			busyAction = false;
		}
	}

	async function handleStop() {
		busyAction = true;
		try {
			await api.post('/api/v1/trending-auto/stop', {});
			flash('Stopping sweep…');
			await loadAll(true);
		} catch {
			flash('Could not stop sweep');
		} finally {
			busyAction = false;
		}
	}

	async function handleSaveSettings() {
		savingSettings = true;
		try {
			await api.put('/api/v1/trending-auto/settings', {
				enabled: editEnabled,
				run_hour: editRunHour,
				max_albums_per_run: editMaxAlbums,
				sync_lidarr_lists_first: editSyncFirst
			});
			flash('Schedule saved');
			await loadAll(true);
		} catch {
			flash('Failed to save settings');
		} finally {
			savingSettings = false;
		}
	}

	async function handleClearHistory() {
		try {
			await api.delete('/api/v1/trending-auto/history');
			items = [];
			flash('Activity log cleared');
		} catch {
			flash('Failed to clear log');
		}
	}

	onMount(() => {
		void loadAll(false);
	});

	onDestroy(() => {
		destroyed = true;
		if (pollTimer) clearTimeout(pollTimer);
	});
</script>

<div class="space-y-6">
	<!-- Liquid Glass Hero & Live Status -->
	<section class="liquid-glass rounded-3xl p-5 sm:p-6">
		<div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
			<div class="space-y-1">
				<div class="flex flex-wrap items-center gap-2">
					<Sparkles class="h-5 w-5 text-primary" />
					<h2 class="text-xl font-bold tracking-tight">Trending Auto-Downloader</h2>
					<span
						class="inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/15 px-2.5 py-0.5 text-[11px] font-semibold text-primary"
					>
						Soulseek · MP3-320
					</span>
					{#if status}
						<span
							class="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold {status.slskd_online
								? 'border-accent/30 bg-accent/10 text-accent'
								: 'border-error/30 bg-error/10 text-error'}"
						>
							<span
								class="h-1.5 w-1.5 rounded-full {status.slskd_online
									? 'bg-accent animate-pulse'
									: 'bg-error'}"
							></span>
							<Radio class="h-3 w-3" />
							{status.slskd_online ? 'Online' : 'Offline'}
						</span>
					{/if}
				</div>
				<p class="text-sm text-base-content/65">
					Automatically syncs your multi-genre trending playlists every day and grabs missing hits
					in MP3-320 via Soulseek.
				</p>
			</div>

			<div class="flex flex-wrap items-center gap-2">
				{#if feedback}
					<span class="text-xs font-medium text-accent">{feedback}</span>
				{/if}
				<button
					type="button"
					class="btn btn-ghost btn-sm rounded-full border border-white/10"
					onclick={() => void loadAll(true)}
					aria-label="Refresh status"
				>
					<RefreshCw class="h-3.5 w-3.5 {loading ? 'animate-spin' : ''}" />
				</button>
				{#if authStore.isAdmin}
					{#if status?.live.running}
						<button
							type="button"
							class="btn btn-error btn-sm rounded-full gap-1.5 px-4"
							disabled={busyAction}
							onclick={handleStop}
						>
							<Square class="h-3.5 w-3.5" />
							Stop Sweep
						</button>
					{:else}
						<button
							type="button"
							class="btn btn-primary btn-sm rounded-full gap-1.5 px-4"
							disabled={busyAction || !status?.slskd_online}
							onclick={handleRunNow}
						>
							<Play class="h-3.5 w-3.5" />
							Run Now
						</button>
					{/if}
				{/if}
			</div>
		</div>

		<!-- Live Active Progress Bar -->
		{#if status?.live.running}
			<div class="mt-5 rounded-2xl border border-primary/25 bg-primary/10 p-4">
				<div class="mb-2 flex flex-wrap items-center justify-between gap-2 text-sm">
					<div class="flex items-center gap-2 font-semibold text-primary">
						<span class="loading loading-spinner loading-xs"></span>
						<span>{phaseLabel(status.live.phase)}</span>
					</div>
					<div class="flex items-center gap-3 text-xs font-semibold tabular-nums">
						<span class="text-accent">+{status.live.imported_count} imported</span>
						<span class="text-base-content/60">{status.live.skipped_count} skipped</span>
						{#if status.live.total_targets > 0}
							<span>{status.live.current_index} / {status.live.total_targets}</span>
						{/if}
					</div>
				</div>
				<progress class="progress progress-primary w-full h-2" value={progressPct} max="100"
				></progress>
				{#if status.live.current_album}
					<p class="mt-2 truncate text-xs text-base-content/75">
						Searching Soulseek: <span class="font-semibold text-base-content"
							>{status.live.current_artist}</span
						>
						— {status.live.current_album}
					</p>
				{/if}
			</div>
		{:else if status?.live.last_error}
			<div
				class="mt-4 rounded-xl border border-error/30 bg-error/10 px-3.5 py-2.5 text-xs text-error"
			>
				Last run error: {status.live.last_error}
			</div>
		{/if}

		<!-- 4 KPI Tiles -->
		<div class="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
			<div class="liquid-glass-subtle rounded-2xl p-3.5">
				<p class="text-[11px] font-semibold uppercase tracking-wider text-base-content/50">
					Total Imported
				</p>
				<p class="mt-1 text-2xl font-bold tabular-nums text-accent">
					{status?.total_imported_all_time ?? 0}
				</p>
				<p class="text-xs text-base-content/55">MP3-320 albums &amp; singles</p>
			</div>

			<div class="liquid-glass-subtle rounded-2xl p-3.5">
				<p class="text-[11px] font-semibold uppercase tracking-wider text-base-content/50">
					Last Run
				</p>
				<p class="mt-1 text-2xl font-bold tabular-nums">
					{status?.last_run ? `+${status.last_run.imported}` : '—'}
				</p>
				<p class="text-xs text-base-content/55">
					{status?.last_run ? formatRelative(status.last_run.finished_at) : 'No runs yet'}
				</p>
			</div>

			<div class="liquid-glass-subtle rounded-2xl p-3.5">
				<p class="text-[11px] font-semibold uppercase tracking-wider text-base-content/50">
					Next Daily Run
				</p>
				<p class="mt-1 text-lg font-bold truncate">
					{#if status?.settings.enabled}
						{formatHour(status.settings.run_hour)}
					{:else}
						Paused
					{/if}
				</p>
				<p class="text-xs text-base-content/55">
					{status?.next_run_at ? formatRelative(status.next_run_at) : 'Auto-schedule off'}
				</p>
			</div>

			<div class="liquid-glass-subtle rounded-2xl p-3.5">
				<p class="text-[11px] font-semibold uppercase tracking-wider text-base-content/50">
					Daily Cap
				</p>
				<p class="mt-1 text-2xl font-bold tabular-nums">
					{status?.settings.max_albums_per_run ?? 40}
				</p>
				<p class="text-xs text-base-content/55">newest hits per sweep</p>
			</div>
		</div>
	</section>

	<!-- Admin Schedule Controls -->
	{#if authStore.isAdmin}
		<section class="liquid-glass-subtle rounded-2xl p-4 sm:p-5">
			<div
				class="mb-3 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-base-content/60"
			>
				<SlidersHorizontal class="h-3.5 w-3.5" />
				Schedule &amp; Controls
			</div>
			<div class="flex flex-wrap items-end gap-4">
				<label class="flex cursor-pointer items-center gap-2.5 py-1.5">
					<input
						type="checkbox"
						class="toggle toggle-primary toggle-sm"
						bind:checked={editEnabled}
					/>
					<span class="text-sm font-medium">Daily Auto-Download</span>
				</label>

				<label class="flex flex-col gap-1">
					<span class="text-[11px] font-semibold text-base-content/55">Run Hour</span>
					<select class="select select-sm rounded-xl" bind:value={editRunHour}>
						{#each Array.from({ length: 24 }, (_, i) => i) as h (h)}
							<option value={h}>{formatHour(h)}</option>
						{/each}
					</select>
				</label>

				<label class="flex flex-col gap-1">
					<span class="text-[11px] font-semibold text-base-content/55">Max / Run</span>
					<select class="select select-sm rounded-xl" bind:value={editMaxAlbums}>
						{#each [10, 20, 40, 60, 100] as n (n)}
							<option value={n}>{n} albums</option>
						{/each}
					</select>
				</label>

				<label class="flex cursor-pointer items-center gap-2 py-1.5">
					<input
						type="checkbox"
						class="checkbox checkbox-primary checkbox-sm"
						bind:checked={editSyncFirst}
					/>
					<span class="text-xs font-medium text-base-content/80">Sync Lidarr playlists first</span>
				</label>

				<button
					type="button"
					class="btn btn-primary btn-sm rounded-xl ml-auto"
					disabled={savingSettings}
					onclick={handleSaveSettings}
				>
					{savingSettings ? 'Saving…' : 'Save Schedule'}
				</button>
			</div>
		</section>
	{/if}

	<!-- Recent Runs Strip -->
	{#if runs.length > 0}
		<section class="space-y-2">
			<h3
				class="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-base-content/55"
			>
				<CalendarClock class="h-3.5 w-3.5" />
				Recent Sweeps
			</h3>
			<div class="flex gap-2.5 overflow-x-auto pb-1">
				{#each runs.slice(0, 6) as r, idx (`${r.started_at}-${idx}`)}
					<div class="liquid-glass-subtle shrink-0 rounded-2xl px-3.5 py-2.5 text-xs min-w-44">
						<div class="flex items-center justify-between gap-2">
							<span class="font-semibold capitalize">{r.trigger}</span>
							<span class="text-base-content/50">{formatRelative(r.finished_at)}</span>
						</div>
						<div class="mt-1 flex items-center gap-2 font-medium tabular-nums">
							<span class="text-accent">+{r.imported} imported</span>
							<span class="text-base-content/45">· {r.no_match} skipped</span>
						</div>
					</div>
				{/each}
			</div>
		</section>
	{/if}

	<!-- Downloaded & Activity Feed -->
	<section class="space-y-3">
		<div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
			<div class="liquid-glass-subtle inline-flex items-center gap-1 rounded-full p-1 self-start">
				{#each [{ id: 'all', label: `All (${items.length})` }, { id: 'imported', label: `Imported (${items.filter((i) => i.status === 'imported').length})` }, { id: 'skipped', label: `No Match (${items.filter((i) => i.status !== 'imported').length})` }] as tab (tab.id)}
					<button
						type="button"
						class="px-3 py-1 rounded-full text-xs font-semibold transition-all cursor-pointer {statusFilter ===
						tab.id
							? 'bg-primary text-primary-content shadow-sm'
							: 'text-base-content/65 hover:text-base-content'}"
						onclick={() => (statusFilter = tab.id as typeof statusFilter)}
					>
						{tab.label}
					</button>
				{/each}
			</div>

			<div class="flex items-center gap-2">
				<label class="input input-sm rounded-xl w-full sm:w-64">
					<Search class="h-3.5 w-3.5 text-base-content/50" />
					<input
						type="search"
						bind:value={searchQuery}
						placeholder="Filter downloaded hits…"
						aria-label="Filter trending downloads"
					/>
				</label>
				{#if authStore.isAdmin && items.length > 0}
					<button
						type="button"
						class="btn btn-ghost btn-sm btn-square rounded-xl text-base-content/60 hover:text-error"
						title="Clear activity log"
						aria-label="Clear activity log"
						onclick={handleClearHistory}
					>
						<Trash2 class="h-4 w-4" />
					</button>
				{/if}
			</div>
		</div>

		{#if loading && items.length === 0}
			<div class="space-y-2.5">
				{#each Array(4) as _, i (i)}
					<div class="liquid-glass-subtle h-16 rounded-2xl animate-pulse"></div>
				{/each}
			</div>
		{:else if filteredItems.length === 0}
			<div class="liquid-glass-subtle rounded-3xl py-14 text-center px-4">
				<Sparkles class="mx-auto h-9 w-9 text-primary/40 mb-3" />
				<p class="font-semibold text-base-content/80">No trending download activity yet</p>
				<p class="mt-1 text-sm text-base-content/55">
					Click <strong>Run Now</strong> above or wait for the next scheduled daily sweep to see every
					MP3-320 hit downloaded here.
				</p>
			</div>
		{:else}
			<div class="liquid-glass rounded-3xl divide-y divide-white/[0.07] overflow-hidden">
				{#each filteredItems as item (item.id)}
					<div class="flex items-center gap-3.5 px-4 py-3 transition-colors hover:bg-white/[0.04]">
						{#if item.cover_url}
							<img
								src={item.cover_url}
								alt=""
								class="h-11 w-11 shrink-0 rounded-xl object-cover ring-1 ring-white/10"
								loading="lazy"
							/>
						{:else}
							<div
								class="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/[0.06] ring-1 ring-white/10"
							>
								<Disc3 class="h-5 w-5 text-base-content/40" />
							</div>
						{/if}

						<div class="min-w-0 flex-1">
							{#if item.album_mbid}
								<a
									href="/album/{item.album_mbid}"
									class="block truncate text-sm font-semibold hover:text-primary transition-colors"
								>
									{item.album_title}
								</a>
							{:else}
								<p class="truncate text-sm font-semibold">{item.album_title}</p>
							{/if}
							<p class="truncate text-xs text-base-content/60">
								{item.artist_name}{item.release_date ? ` · ${item.release_date}` : ''}
							</p>
						</div>

						<div class="hidden sm:flex items-center gap-1.5 shrink-0">
							<span class="badge badge-xs badge-ghost uppercase">{item.quality}</span>
							<span class="text-[11px] text-base-content/45 tabular-nums">
								{item.duration_seconds}s
							</span>
						</div>

						<div class="flex flex-col items-end gap-1 shrink-0">
							{#if item.status === 'imported'}
								<span
									class="inline-flex items-center gap-1 rounded-full bg-accent/15 border border-accent/30 px-2.5 py-0.5 text-[11px] font-semibold text-accent"
								>
									<CheckCircle2 class="h-3 w-3" />
									Imported
								</span>
							{:else if item.status === 'error'}
								<span
									class="inline-flex items-center gap-1 rounded-full bg-error/15 border border-error/30 px-2.5 py-0.5 text-[11px] font-semibold text-error"
									title={item.error ?? 'Error'}
								>
									<XCircle class="h-3 w-3" />
									Error
								</span>
							{:else}
								<span
									class="inline-flex items-center gap-1 rounded-full bg-white/[0.06] border border-white/10 px-2.5 py-0.5 text-[11px] font-medium text-base-content/60"
								>
									<Clock class="h-3 w-3" />
									No Match
								</span>
							{/if}
							<span class="text-[11px] text-base-content/45">{formatRelative(item.timestamp)}</span>
						</div>
					</div>
				{/each}
			</div>
		{/if}
	</section>
</div>

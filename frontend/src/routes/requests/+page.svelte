<script lang="ts">
	import { onMount, onDestroy, untrack } from 'svelte';
	import { page } from '$app/state';
	import { fade, fly } from 'svelte/transition';
	import RequestCard from '$lib/components/RequestCard.svelte';
	import BulkTracklistModal from '$lib/components/BulkTracklistModal.svelte';
	import TrendingAutoDashboard from '$lib/components/TrendingAutoDashboard.svelte';
	import { api, ApiError } from '$lib/api/client';
	import Pagination from '$lib/components/Pagination.svelte';
	import Toast from '$lib/components/Toast.svelte';
	import EmptyState from '$lib/components/EmptyState.svelte';
	import AlbumImage from '$lib/components/AlbumImage.svelte';
	import type { ActiveRequestItem, RequestHistoryItem } from '$lib/types';
	import {
		TriangleAlert,
		CheckCircle,
		Clock,
		Download,
		History,
		Search,
		ShieldCheck,
		Check,
		X,
		ListPlus,
		Radio,
		Sparkles
	} from 'lucide-svelte';
	import {
		fetchActiveRequests,
		fetchRequestHistory,
		cancelRequest,
		retryRequest,
		clearHistoryItem,
		notifyRequestCountChanged,
		fetchPendingApprovals,
		approveRequest,
		rejectRequest,
		notifyPendingApprovalCountChanged
	} from '$lib/utils/requestsApi';
	import { requestCountStore } from '$lib/stores/requestCountStore.svelte';
	import { isAbortError } from '$lib/utils/errorHandling';
	import { libraryStore } from '$lib/stores/library';
	import { authStore } from '$lib/stores/authStore.svelte';

	let activeTab = $state<'active' | 'history' | 'trending' | 'approvals'>('active');
	let trendingRunning = $state(false);

	let activeItems = $state<ActiveRequestItem[]>([]);
	let activeCount = $state(0);
	let prevActiveCount = 0;
	let activeLoading = $state(true);
	let activeError = $state<string | null>(null);

	let historyItems = $state<RequestHistoryItem[]>([]);
	let historyTotal = $state(0);
	let historyPage = $state(1);
	const historyPageSize = 20;
	let historyTotalPages = $state(1);
	let historyLoading = $state(true);
	let historyError = $state<string | null>(null);
	let historyFilter = $state<string | undefined>(undefined);
	let historySort = $state<string | undefined>(undefined);

	let pollInterval: ReturnType<typeof setInterval> | null = null;
	let activeAbortController: AbortController | null = null;
	let historyAbortController: AbortController | null = null;
	let activeRequestId = 0;
	let historyRequestId = 0;
	let toastShow = $state(false);
	let toastMessage = $state('');
	let toastType = $state<'success' | 'error' | 'info'>('success');
	let isPolling = $state(false);

	// Approvals tab (admin only)
	let approvalItems = $state<ActiveRequestItem[]>([]);
	let approvalCount = $state(0);
	let approvalLoading = $state(true);
	let approvalError = $state<string | null>(null);
	let approvalAbortController: AbortController | null = null;

	let typeFilter = $state<'all' | 'song' | 'album'>('all');
	let bulkOpen = $state(false);
	let requestSearch = $state('');
	let searchTimer: ReturnType<typeof setTimeout> | undefined;
	let slskdStatus = $state<{
		configured: boolean;
		online: boolean;
		active_downloads: number;
		downloads: Array<{
			username: string;
			filename: string;
			state: string;
			percent: number;
			speed_bps: number;
		}>;
	}>({ configured: false, online: false, active_downloads: 0, downloads: [] });

	async function loadSlskdStatus() {
		try {
			slskdStatus = await api.get('/api/v1/requests/slskd/status');
		} catch {
			// ignore status poll errors
		}
	}

	async function handleSlskdRetry(mbid: string) {
		try {
			const res = await api.post<{ success: boolean; message: string }>(
				`/api/v1/requests/${encodeURIComponent(mbid)}/slskd-retry`,
				{}
			);
			showToast(res.message || 'Triggered Soulseek search', 'success');
			void loadSlskdStatus();
			void loadActive();
		} catch (e) {
			showToast(e instanceof ApiError ? e.message : 'Could not trigger Soulseek retry', 'error');
		}
	}

	const downloadingCount = $derived(activeItems.filter((i) => i.status === 'downloading').length);
	const pendingCount = $derived(
		activeItems.filter((i) => i.status === 'pending' || i.status === 'queued').length
	);
	const filteredActiveItems = $derived(
		activeItems.filter((item) => {
			const matchesType = typeFilter === 'all' || (item.request_type ?? 'album') === typeFilter;
			const search = requestSearch.trim().toLowerCase();
			return (
				matchesType &&
				[item.artist_name, item.album_title, item.song_title].some((part) =>
					part?.toLowerCase().includes(search)
				)
			);
		})
	);

	function filterRequests() {
		clearTimeout(searchTimer);
		if (activeTab !== 'history') return;
		historyPage = 1;
		searchTimer = setTimeout(() => void loadHistory(), 250);
	}

	function clearActiveFilters() {
		clearTimeout(searchTimer);
		requestSearch = '';
		typeFilter = 'all';
	}

	function clearHistoryFilters() {
		clearTimeout(searchTimer);
		requestSearch = '';
		typeFilter = 'all';
		historyFilter = undefined;
		historyPage = 1;
		void loadHistory();
	}

	function abortActiveLoad() {
		if (activeAbortController) {
			activeAbortController.abort();
			activeAbortController = null;
		}
	}

	function abortHistoryLoad() {
		if (historyAbortController) {
			historyAbortController.abort();
			historyAbortController = null;
		}
	}

	function showToast(message: string, type: 'success' | 'error' | 'info' = 'success') {
		toastMessage = message;
		toastType = type;
		toastShow = true;
	}

	async function loadActive() {
		const requestId = ++activeRequestId;
		abortActiveLoad();
		const controller = new AbortController();
		activeAbortController = controller;
		isPolling = true;
		try {
			const data = await fetchActiveRequests(controller.signal);
			if (controller.signal.aborted || requestId !== activeRequestId) {
				return;
			}
			activeItems = data.items;
			activeCount = data.count;
			notifyRequestCountChanged(activeCount);
			if (prevActiveCount > 0 && data.count < prevActiveCount) {
				libraryStore.refresh();
			}
			prevActiveCount = data.count;
			activeError = null;
			void loadSlskdStatus();
		} catch (e) {
			if (isAbortError(e)) {
				return;
			}
			activeError = "Couldn't load active requests";
		} finally {
			if (!controller.signal.aborted && requestId === activeRequestId) {
				activeLoading = false;
			}
			if (activeAbortController === controller) {
				activeAbortController = null;
			}
			if (requestId === activeRequestId) isPolling = false;
		}
	}

	async function loadHistory() {
		const requestId = ++historyRequestId;
		abortHistoryLoad();
		const controller = new AbortController();
		historyAbortController = controller;
		historyLoading = true;
		try {
			const data = await fetchRequestHistory(
				historyPage,
				historyPageSize,
				historyFilter,
				controller.signal,
				historySort,
				{ requestType: typeFilter === 'all' ? undefined : typeFilter, search: requestSearch.trim() }
			);
			if (controller.signal.aborted || requestId !== historyRequestId) {
				return;
			}
			historyItems = data.items;
			historyTotal = data.total;
			historyTotalPages = data.total_pages;
			historyError = null;
		} catch (e) {
			if (isAbortError(e)) {
				return;
			}
			historyError = "Couldn't load request history";
		} finally {
			if (!controller.signal.aborted && requestId === historyRequestId) {
				historyLoading = false;
			}
			if (historyAbortController === controller) {
				historyAbortController = null;
			}
		}
	}

	function startPolling() {
		stopPolling();
		void loadActive();
		pollInterval = setInterval(() => {
			if (!activeAbortController) void loadActive();
		}, 2500);
	}

	function stopPolling() {
		if (pollInterval) {
			clearInterval(pollInterval);
			pollInterval = null;
		}
		abortActiveLoad();
		isPolling = false;
	}

	function handleVisibility() {
		if (document.hidden) {
			stopPolling();
		} else if (activeTab === 'active') {
			startPolling();
		}
	}

	function abortApprovalsLoad() {
		if (approvalAbortController) {
			approvalAbortController.abort();
			approvalAbortController = null;
		}
	}

	async function loadApprovals() {
		abortApprovalsLoad();
		const controller = new AbortController();
		approvalAbortController = controller;
		approvalLoading = true;
		try {
			const data = await fetchPendingApprovals(controller.signal);
			if (controller.signal.aborted) return;
			approvalItems = data.items;
			approvalCount = data.count;
			notifyPendingApprovalCountChanged(approvalCount);
			approvalError = null;
		} catch (e) {
			if (isAbortError(e)) return;
			approvalError = "Couldn't load pending approvals";
		} finally {
			if (!controller.signal.aborted) approvalLoading = false;
			if (approvalAbortController === controller) approvalAbortController = null;
		}
	}

	async function handleApprove(mbid: string) {
		try {
			const result = await approveRequest(mbid);
			if (result.success) {
				showToast(result.message);
				approvalItems = approvalItems.filter((i) => i.musicbrainz_id !== mbid);
				approvalCount = approvalItems.length;
				notifyRequestCountChanged();
				notifyPendingApprovalCountChanged(approvalCount);
			} else {
				showToast(result.message, 'error');
			}
		} catch {
			showToast('Could not approve that request', 'error');
		}
	}

	async function handleReject(mbid: string) {
		try {
			const result = await rejectRequest(mbid);
			if (result.success) {
				showToast(result.message, 'info');
				approvalItems = approvalItems.filter((i) => i.musicbrainz_id !== mbid);
				approvalCount = approvalItems.length;
				notifyPendingApprovalCountChanged(approvalCount);
			} else {
				showToast(result.message, 'error');
			}
		} catch {
			showToast('Could not reject that request', 'error');
		}
	}

	function switchTab(tab: 'active' | 'history' | 'trending' | 'approvals') {
		clearTimeout(searchTimer);
		activeTab = tab;
		if (tab === 'active') {
			abortHistoryLoad();
			abortApprovalsLoad();
			startPolling();
		} else if (tab === 'history') {
			stopPolling();
			abortApprovalsLoad();
			void loadHistory();
		} else if (tab === 'trending') {
			stopPolling();
			abortHistoryLoad();
			abortApprovalsLoad();
		} else {
			stopPolling();
			abortHistoryLoad();
			void loadApprovals();
		}
	}

	async function handleCancel(mbid: string) {
		try {
			const result = await cancelRequest(mbid);
			if (result.success) {
				showToast(result.message);
				activeItems = activeItems.filter((i) => i.musicbrainz_id !== mbid);
				activeCount = activeItems.length;
				notifyRequestCountChanged(activeCount);
			} else {
				showToast(result.message, 'error');
			}
		} catch {
			showToast("Couldn't cancel that request", 'error');
		}
	}

	async function handleRetry(mbid: string) {
		try {
			const result = await retryRequest(mbid);
			if (result.success) {
				showToast(result.message);
				await Promise.all([loadHistory(), loadActive()]);
			} else {
				showToast(result.message, 'error');
			}
		} catch {
			showToast("Couldn't retry that request", 'error');
		}
	}

	async function handleClear(mbid: string) {
		try {
			const result = await clearHistoryItem(mbid);
			if (result.success) {
				showToast('Removed from history');
				historyItems = historyItems.filter((i) => i.musicbrainz_id !== mbid);
				historyTotal = Math.max(0, historyTotal - 1);
			} else {
				showToast("Couldn't remove that item", 'error');
			}
		} catch {
			showToast("Couldn't remove that item from history", 'error');
		}
	}

	function handleRemoved() {
		void loadHistory();
	}

	function handleHistoryPageChange(page: number) {
		historyPage = page;
		void loadHistory();
	}

	function handleFilterChange(e: Event) {
		const value = (e.target as HTMLSelectElement).value;
		historyFilter = value || undefined;
		historyPage = 1;
		void loadHistory();
	}

	function handleSortChange(e: Event) {
		const value = (e.target as HTMLSelectElement).value;
		historySort = value || undefined;
		historyPage = 1;
		void loadHistory();
	}

	onMount(() => {
		document.addEventListener('visibilitychange', handleVisibility);
		requestCountStore.setPageActive(true);
		const tabParam = page.url.searchParams.get('tab');
		if (tabParam === 'approvals' && authStore.isAdmin) {
			switchTab('approvals');
		} else if (tabParam === 'history') {
			switchTab('history');
		} else {
			startPolling();
			if (authStore.isAdmin) void loadApprovals();
		}
	});

	// Keep the active tab in sync with the URL. The sidebar's Requests (/requests) and
	// Approvals (/requests?tab=approvals) links navigate without remounting this page, so
	// onMount alone can't switch tabs on those clicks. Skip the first run (onMount sets the
	// initial tab) and untrack `activeTab` so in-page tab buttons (which don't touch the URL)
	// aren't overridden.
	let tabSyncReady = false;
	$effect(() => {
		const tabParam = page.url.searchParams.get('tab');
		if (!tabSyncReady) {
			tabSyncReady = true;
			return;
		}
		const target: 'active' | 'history' | 'approvals' =
			tabParam === 'approvals' && authStore.isAdmin
				? 'approvals'
				: tabParam === 'history'
					? 'history'
					: 'active';
		if (untrack(() => activeTab) !== target) {
			switchTab(target);
		}
	});

	onDestroy(() => {
		clearTimeout(searchTimer);
		stopPolling();
		abortActiveLoad();
		abortHistoryLoad();
		abortApprovalsLoad();
		document.removeEventListener('visibilitychange', handleVisibility);
		requestCountStore.setPageActive(false);
	});
</script>

<div class="w-full px-4 py-4 sm:px-6 sm:py-6 lg:px-8 max-w-screen-2xl mx-auto">
	<div class="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-5">
		<div>
			<h1 class="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
				Downloads
			</h1>
			{#if activeTab === 'active' && !activeLoading && activeItems.length}
				<p class="mt-0.5 text-xs sm:text-sm text-white/55">
					{downloadingCount} downloading · {pendingCount} searching or queued
				</p>
			{:else}
				<p class="mt-0.5 text-xs sm:text-sm text-white/50">
					Song & album requests · Lidarr & Soulseek queue
				</p>
			{/if}
		</div>
		<div class="flex items-center gap-2 flex-wrap">
			{#if slskdStatus.configured}
				<span
					class="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold border {slskdStatus.online
						? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-400'
						: 'bg-error/10 border-error/25 text-error'}"
					title="On-demand Soulseek (slskd) engine behind VPN"
				>
					<span
						class="h-2 w-2 rounded-full {slskdStatus.online
							? 'bg-emerald-400 animate-pulse'
							: 'bg-error'}"
					></span>
					<Radio class="h-3.5 w-3.5" />
					<span>
						Soulseek {slskdStatus.online ? 'Online' : 'Offline'}
						{#if slskdStatus.active_downloads > 0}
							· {slskdStatus.active_downloads} active
						{/if}
					</span>
				</span>
			{/if}
			<button
				type="button"
				class="btn btn-ghost btn-sm rounded-full border border-white/10 hover:border-white/25 hover:bg-white/[0.08] gap-1.5 text-white/85"
				onclick={() => (bulkOpen = true)}
			>
				<ListPlus class="h-3.5 w-3.5" style="color: rgb(var(--plexamp-accent));" />
				<span>Import Tracklist</span>
			</button>
			<a
				href="/search/songs"
				class="btn btn-primary btn-sm rounded-full gap-1.5 px-4 font-semibold"
			>
				<Search class="h-3.5 w-3.5" />
				Request Music
			</a>
		</div>
	</div>

	<div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6">
		<div
			class="liquid-glass-subtle inline-flex items-center gap-1 rounded-2xl p-1 self-start max-w-full overflow-x-auto scrollbar-hide"
			role="tablist"
		>
			<button
				type="button"
				role="tab"
				class="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-sm font-medium transition-all cursor-pointer shrink-0 whitespace-nowrap {activeTab ===
				'active'
					? 'bg-primary text-primary-content font-semibold shadow-sm'
					: 'text-base-content/65 hover:text-base-content hover:bg-base-300/60'}"
				aria-selected={activeTab === 'active'}
				onclick={() => switchTab('active')}
			>
				<Download class="h-4 w-4" />
				Active
				{#if activeCount > 0}
					<span
						class="inline-flex items-center justify-center min-w-5 h-5 px-1.5 rounded-full text-xs font-bold tabular-nums {activeTab ===
						'active'
							? 'bg-primary-content/20 text-primary-content'
							: 'bg-info/15 text-info'}"
					>
						{activeCount}
					</span>
				{/if}
				{#if isPolling && activeTab === 'active'}
					<span class="polling-dot" aria-hidden="true"></span>
				{/if}
			</button>
			<button
				type="button"
				role="tab"
				class="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-sm font-medium transition-all cursor-pointer shrink-0 whitespace-nowrap {activeTab ===
				'history'
					? 'bg-primary text-primary-content font-semibold shadow-sm'
					: 'text-base-content/65 hover:text-base-content hover:bg-base-300/60'}"
				aria-selected={activeTab === 'history'}
				onclick={() => switchTab('history')}
			>
				<History class="h-4 w-4" />
				History
				{#if historyTotal > 0}
					<span
						class="inline-flex items-center justify-center min-w-5 h-5 px-1.5 rounded-full text-xs font-bold tabular-nums {activeTab ===
						'history'
							? 'bg-primary-content/20 text-primary-content'
							: 'bg-base-content/10 text-base-content/60'}"
					>
						{historyTotal}
					</span>
				{/if}
			</button>
			<button
				type="button"
				role="tab"
				class="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-sm font-medium transition-all cursor-pointer shrink-0 whitespace-nowrap {activeTab ===
				'trending'
					? 'bg-primary text-primary-content font-semibold shadow-sm'
					: 'text-base-content/65 hover:text-base-content hover:bg-base-300/60'}"
				aria-selected={activeTab === 'trending'}
				onclick={() => switchTab('trending')}
			>
				<Sparkles class="h-4 w-4" />
				Trending Auto
				{#if trendingRunning}
					<span class="h-2 w-2 rounded-full bg-accent animate-pulse"></span>
				{/if}
			</button>
			{#if authStore.isAdmin}
				<button
					type="button"
					role="tab"
					class="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-sm font-medium transition-all cursor-pointer shrink-0 whitespace-nowrap {activeTab ===
					'approvals'
						? 'bg-primary text-primary-content font-semibold shadow-sm'
						: 'text-base-content/65 hover:text-base-content hover:bg-base-300/60'}"
					aria-selected={activeTab === 'approvals'}
					onclick={() => switchTab('approvals')}
				>
					<ShieldCheck class="h-4 w-4" />
					Approvals
					{#if approvalCount > 0}
						<span
							class="inline-flex items-center justify-center min-w-5 h-5 px-1.5 rounded-full text-xs font-bold tabular-nums {activeTab ===
							'approvals'
								? 'bg-primary-content/20 text-primary-content'
								: 'bg-warning/15 text-warning'}"
						>
							{approvalCount}
						</span>
					{/if}
				</button>
			{/if}
		</div>

		{#if activeTab !== 'approvals' && activeTab !== 'trending'}
			<div
				class="liquid-glass-subtle inline-flex items-center gap-1 rounded-full p-1 self-start sm:self-auto"
				aria-label="Filter request type"
			>
				{#each [['all', 'All'], ['song', 'Songs'], ['album', 'Albums']] as [val, label] (val)}
					<button
						type="button"
						class="px-3 py-1 rounded-full text-xs font-semibold transition-all cursor-pointer {typeFilter ===
						val
							? 'bg-base-300 text-base-content shadow-sm'
							: 'text-base-content/55 hover:text-base-content'}"
						aria-pressed={typeFilter === val}
						onclick={() => {
							typeFilter = val as 'all' | 'song' | 'album';
							filterRequests();
						}}
					>
						{label}
					</button>
				{/each}
			</div>
		{/if}
	</div>

	{#if activeTab !== 'approvals' && activeTab !== 'trending'}
		<label class="input mb-4 w-full sm:max-w-xs">
			<Search class="h-4 w-4 text-base-content/60" />
			<input
				type="search"
				bind:value={requestSearch}
				oninput={filterRequests}
				aria-label="Find a request"
				placeholder="Find a song, artist, or album"
				maxlength="120"
			/>
		</label>
	{/if}

	{#if slskdStatus.downloads.length > 0}
		<div
			class="mb-5 rounded-2xl bg-accent/8 border border-accent/25 p-3.5 space-y-2"
			aria-live="polite"
		>
			<div class="flex items-center justify-between text-xs font-semibold text-accent">
				<span class="inline-flex items-center gap-1.5">
					<Radio class="h-3.5 w-3.5 animate-pulse" />
					Soulseek VPN Active Transfers ({slskdStatus.downloads.length})
				</span>
			</div>
			{#each slskdStatus.downloads as dl (dl.username + dl.filename)}
				<div class="flex items-center gap-3 text-xs">
					<span class="truncate flex-1 font-medium text-base-content/90">{dl.filename}</span>
					<span class="text-base-content/55 tabular-nums shrink-0">
						{dl.percent.toFixed(0)}%
						{#if dl.speed_bps > 0}
							· {(dl.speed_bps / (1024 * 1024)).toFixed(1)} MB/s
						{/if}
					</span>
				</div>
				<progress class="progress progress-accent w-full h-1.5" value={dl.percent} max="100"
				></progress>
			{/each}
		</div>
	{/if}

	{#if activeTab === 'active'}
		<div in:fade={{ duration: 150 }} aria-live="polite">
			{#if activeError}
				<div class="alert alert-warning mb-4">
					<TriangleAlert class="h-5 w-5" />
					<span>{activeError}</span>
					<button class="btn btn-sm" onclick={loadActive}>Retry</button>
				</div>
			{/if}

			{#if activeLoading && activeItems.length === 0}
				<div class="flex flex-col gap-2.5">
					{#each Array(3) as _, i (`active-loading-${i}`)}
						<div
							class="flex items-center gap-3 sm:gap-4 p-3 sm:p-4 bg-base-200 rounded-box animate-pulse"
							style="animation-delay: {i * 100}ms"
						>
							<div class="w-14 h-14 sm:w-18 sm:h-18 bg-base-300 rounded-lg"></div>
							<div class="flex-1">
								<div class="h-4 bg-base-300 rounded w-44 mb-2"></div>
								<div class="h-3 bg-base-300 rounded w-28 mb-1"></div>
								<div class="h-2.5 bg-base-300 rounded w-20"></div>
							</div>
							<div class="flex flex-col items-end gap-2">
								<div class="h-5 bg-base-300 rounded-full w-24"></div>
								<div class="h-1.5 bg-base-300 rounded w-36"></div>
							</div>
						</div>
					{/each}
				</div>
			{:else if filteredActiveItems.length === 0 && activeItems.length > 0}
				<EmptyState
					icon={Search}
					title="No matching active requests"
					description="No active requests match these filters."
					ctaLabel="Clear Filters"
					onCtaClick={clearActiveFilters}
				/>
			{:else if filteredActiveItems.length === 0}
				<div class="flex flex-col items-center justify-center min-h-60 text-center py-16">
					<div class="w-16 h-16 rounded-full bg-success/5 flex items-center justify-center mb-4">
						<CheckCircle class="h-8 w-8 text-success/30" />
					</div>
					<h2 class="text-lg font-semibold mb-1.5 text-base-content/50">All clear</h2>
					<p class="text-base-content/50 text-sm max-w-xs mb-5">
						No active {typeFilter === 'song' ? 'song' : typeFilter === 'album' ? 'album' : ''} downloads
						right now. Search for a song or album to queue it.
					</p>
					<a href="/search" class="btn btn-primary btn-sm rounded-full px-5 gap-1.5">
						<Search class="h-3.5 w-3.5" />
						Search Music
					</a>
				</div>
			{:else}
				<div class="flex flex-col gap-2.5">
					{#each filteredActiveItems as item (item.musicbrainz_id)}
						<div>
							<RequestCard
								{item}
								mode="active"
								onslskdretry={slskdStatus.configured ? handleSlskdRetry : undefined}
								oncancel={authStore.isAdmin || item.user_id === authStore.user?.id
									? handleCancel
									: undefined}
							/>
						</div>
					{/each}
				</div>
			{/if}
		</div>
	{:else if activeTab === 'history'}
		<div in:fade={{ duration: 150 }}>
			<div class="flex flex-wrap items-center gap-2 mb-4">
				<select
					class="select select-bordered select-sm text-xs"
					aria-label="Filter by status"
					value={historyFilter ?? ''}
					onchange={handleFilterChange}
				>
					<option value="">All statuses</option>
					<option value="imported">Imported</option>
					<option value="incomplete">Incomplete</option>
					<option value="failed">Failed</option>
					<option value="importFailed">Import Failed</option>
					<option value="importBlocked">Import Blocked</option>
					<option value="cancelled">Cancelled</option>
				</select>

				<select
					class="select select-bordered select-sm text-xs"
					aria-label="Sort order"
					onchange={handleSortChange}
				>
					<option value="">Newest first</option>
					<option value="oldest">Oldest first</option>
					<option value="status">By status</option>
				</select>

				<div class="flex-1"></div>

				{#if historyTotalPages > 1}
					<Pagination
						current={historyPage}
						total={historyTotalPages}
						onchange={handleHistoryPageChange}
					/>
				{/if}
			</div>

			{#if historyError}
				<div class="alert alert-error mb-4">
					<span>{historyError}</span>
					<button class="btn btn-sm" onclick={loadHistory}>Retry</button>
				</div>
			{/if}

			{#if historyLoading && historyItems.length === 0}
				<div class="flex flex-col gap-2.5">
					{#each Array(5) as _, i (`history-loading-${i}`)}
						<div
							class="flex items-center gap-3 sm:gap-4 p-3 sm:p-4 bg-base-200 rounded-box animate-pulse"
							style="animation-delay: {i * 80}ms"
						>
							<div class="w-14 h-14 sm:w-18 sm:h-18 bg-base-300 rounded-lg"></div>
							<div class="flex-1">
								<div class="h-4 bg-base-300 rounded w-44 mb-2"></div>
								<div class="h-3 bg-base-300 rounded w-28"></div>
							</div>
							<div class="flex flex-col items-end gap-2">
								<div class="h-5 bg-base-300 rounded-full w-20"></div>
								<div class="h-3 bg-base-300 rounded w-28"></div>
							</div>
						</div>
					{/each}
				</div>
			{:else if historyItems.length === 0 && (requestSearch.trim() || typeFilter !== 'all' || historyFilter)}
				<EmptyState
					icon={Search}
					title="No matching history"
					description="No history matches these filters."
					ctaLabel="Clear Filters"
					onCtaClick={clearHistoryFilters}
				/>
			{:else if historyItems.length === 0}
				<div class="flex flex-col items-center justify-center min-h-60 text-center py-16">
					<div
						class="w-16 h-16 rounded-full bg-base-content/3 flex items-center justify-center mb-4"
					>
						<Clock class="h-8 w-8 text-base-content/15" />
					</div>
					<h2 class="text-lg font-semibold mb-1.5 text-base-content/50">No history yet</h2>
					<p class="text-base-content/30 text-sm max-w-xs">
						Completed and failed requests will appear here.
					</p>
				</div>
			{:else}
				<div class="flex flex-col gap-2.5">
					{#each historyItems as item (item.musicbrainz_id)}
						<RequestCard
							{item}
							mode="history"
							onretry={authStore.isAdmin || item.user_id === authStore.user?.id
								? handleRetry
								: undefined}
							onslskdretry={slskdStatus.configured && item.status !== 'imported'
								? handleSlskdRetry
								: undefined}
							onclear={handleClear}
							onremoved={handleRemoved}
						/>
					{/each}
				</div>

				{#if historyTotalPages > 1}
					<div class="flex justify-center mt-6">
						<Pagination
							current={historyPage}
							total={historyTotalPages}
							onchange={handleHistoryPageChange}
						/>
					</div>
				{/if}
			{/if}
		</div>
	{:else if activeTab === 'trending'}
		<div in:fade={{ duration: 150 }}>
			<TrendingAutoDashboard onRunningChange={(r) => (trendingRunning = r)} />
		</div>
	{:else if activeTab === 'approvals' && authStore.isAdmin}
		<div in:fade={{ duration: 150 }}>
			{#if approvalError}
				<div class="alert alert-warning mb-4">
					<TriangleAlert class="h-5 w-5" />
					<span>{approvalError}</span>
					<button class="btn btn-sm" onclick={loadApprovals}>Retry</button>
				</div>
			{/if}

			{#if approvalLoading && approvalItems.length === 0}
				<div class="flex flex-col gap-2.5">
					{#each Array(3) as _, i (`approval-loading-${i}`)}
						<div
							class="flex items-center gap-3 sm:gap-4 p-3 sm:p-4 bg-base-200 rounded-box animate-pulse"
							style="animation-delay: {i * 100}ms"
						>
							<div class="w-14 h-14 sm:w-18 sm:h-18 bg-base-300 rounded-lg"></div>
							<div class="flex-1">
								<div class="h-4 bg-base-300 rounded w-44 mb-2"></div>
								<div class="h-3 bg-base-300 rounded w-28"></div>
							</div>
							<div class="flex gap-2">
								<div class="h-8 bg-base-300 rounded-btn w-20"></div>
								<div class="h-8 bg-base-300 rounded-btn w-20"></div>
							</div>
						</div>
					{/each}
				</div>
			{:else if approvalItems.length === 0}
				<div class="flex flex-col items-center justify-center min-h-60 text-center py-16">
					<div class="w-16 h-16 rounded-full bg-success/5 flex items-center justify-center mb-4">
						<CheckCircle class="h-8 w-8 text-success/30" />
					</div>
					<h2 class="text-lg font-semibold mb-1.5 text-base-content/50">No pending approvals</h2>
					<p class="text-base-content/30 text-sm max-w-xs">
						Requests from regular users will appear here for your review.
					</p>
				</div>
			{:else}
				<div class="flex flex-col gap-2.5">
					{#each approvalItems as item, i (item.musicbrainz_id)}
						<div
							in:fly={{ y: 12, duration: 200, delay: i * 30 }}
							class="flex items-center gap-3 sm:gap-4 p-3 sm:p-4 bg-base-200 rounded-box"
						>
							<div
								class="w-14 h-14 sm:w-16 sm:h-16 shrink-0 rounded-lg overflow-hidden bg-base-300"
							>
								<AlbumImage
									mbid={item.musicbrainz_id}
									customUrl={item.cover_url ?? null}
									alt={item.album_title}
									size="sm"
									rounded="lg"
									className="w-full h-full"
								/>
							</div>
							<div class="flex-1 min-w-0">
								<p class="font-semibold text-sm truncate">{item.album_title}</p>
								<p class="text-base-content/60 text-xs truncate">{item.artist_name}</p>
								<div class="flex items-center gap-1.5 flex-wrap">
									{#if item.year}
										<p class="text-base-content/40 text-xs">{item.year}</p>
									{/if}
									{#if item.requested_by_name}
										{#if item.year}<span class="text-base-content/20 text-xs">•</span>{/if}
										<p class="text-base-content/40 text-xs">
											Requested by {item.requested_by_name}
										</p>
									{/if}
								</div>
							</div>
							<div class="flex gap-2 shrink-0">
								<button
									class="btn btn-success btn-sm gap-1"
									onclick={() => void handleApprove(item.musicbrainz_id)}
								>
									<Check class="h-3.5 w-3.5" />
									Approve
								</button>
								<button
									class="btn btn-error btn-sm btn-outline gap-1"
									onclick={() => void handleReject(item.musicbrainz_id)}
								>
									<X class="h-3.5 w-3.5" />
									Reject
								</button>
							</div>
						</div>
					{/each}
				</div>
			{/if}
		</div>
	{/if}
</div>

<Toast bind:show={toastShow} message={toastMessage} type={toastType} />

<BulkTracklistModal
	bind:open={bulkOpen}
	onclose={() => (bulkOpen = false)}
	oncomplete={(count) => {
		showToast(`Queued ${count} song${count === 1 ? '' : 's'} for download`, 'success');
		void loadActive();
	}}
/>

<style>
	.polling-dot {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: oklch(from var(--color-info) l c h / 0.7);
		animation: pulse-dot 1.5s ease-in-out infinite;
	}

	@keyframes pulse-dot {
		0%,
		100% {
			opacity: 0.3;
			transform: scale(0.8);
		}
		50% {
			opacity: 1;
			transform: scale(1.2);
		}
	}
</style>

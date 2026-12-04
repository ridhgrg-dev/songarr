<script lang="ts">
	import { run } from 'svelte/legacy';

	import { onDestroy, onMount } from 'svelte';
	import { browser } from '$app/environment';
	import { goto } from '$app/navigation';
	import SongRow from '$lib/components/SongRow.svelte';
	import BulkTracklistModal from '$lib/components/BulkTracklistModal.svelte';
	import type { SongSearchResult } from '$lib/types';
	import { searchStore } from '$lib/stores/search';
	import { isAbortError } from '$lib/utils/errorHandling';
	import { api } from '$lib/api/client';
	import { Check, Clock, ListPlus, Music, X } from 'lucide-svelte';
	import { recentSearches } from '$lib/stores/recentSearches.svelte';

	interface Props {
		data: { query: string };
	}

	let { data }: Props = $props();

	let songs: SongSearchResult[] = $state([]);
	let loading = $state(false);
	let hasMore = $state(true);
	let offset = 0;
	const limit = 25;
	let sentinel = $state<HTMLElement>();
	let toastMessage = $state<string | null>(null);
	let bulkOpen = $state(false);
	let abortController: AbortController | null = null;
	let observer: IntersectionObserver | null = $state(null);

	function navigateBack() {
		if (data.query) {
			goto(`/search?q=${encodeURIComponent(data.query)}`);
		}
	}

	function navigateToBucket(bucket: 'artists' | 'albums') {
		if (data.query) {
			goto(`/search/${bucket}?q=${encodeURIComponent(data.query)}`);
		}
	}

	function handleSongRequested(msg: string) {
		toastMessage = msg;
		setTimeout(() => {
			toastMessage = null;
		}, 3500);
	}

	async function loadMore() {
		if (loading || !hasMore || !data.query) return;

		loading = true;
		if (abortController) {
			abortController.abort();
		}
		abortController = new AbortController();

		try {
			const responseData = await api.get<{ results?: SongSearchResult[] }>(
				`/api/v1/search/songs?q=${encodeURIComponent(data.query)}&limit=${limit}&offset=${offset}`,
				{ signal: abortController.signal }
			);

			const newSongs: SongSearchResult[] = responseData.results || [];
			if (newSongs.length < limit) {
				hasMore = false;
			}

			const existingIds = new Set(songs.map((s) => s.recording_mbid));
			const uniqueNew = newSongs.filter((s) => !existingIds.has(s.recording_mbid));
			songs = [...songs, ...uniqueNew];
			offset += newSongs.length;
			searchStore.updateSongs(songs);
		} catch (error) {
			if (isAbortError(error)) {
				return;
			}
			hasMore = false;
		} finally {
			loading = false;
		}
	}

	function resetAndLoad() {
		if (abortController) {
			abortController.abort();
			abortController = null;
		}
		if (observer) {
			observer.disconnect();
			observer = null;
		}

		const cache = searchStore.getCache(data.query, { allowStale: true });
		if (cache && cache.songs && cache.songs.length > 0) {
			songs = cache.songs;
			offset = cache.songs.length;
			hasMore = cache.songs.length >= limit;
			loading = false;
		} else {
			songs = [];
			offset = 0;
			hasMore = true;
			loading = false;
			if (data.query) {
				loadMore();
			}
		}

		if (browser && sentinel) {
			observer = new IntersectionObserver(
				(entries) => {
					if (entries[0].isIntersecting && !loading && hasMore) {
						loadMore();
					}
				},
				{ rootMargin: '200px' }
			);
			observer.observe(sentinel);
		}
	}

	let lastQuery = $state('');

	run(() => {
		if (browser && data.query && data.query !== lastQuery) {
			lastQuery = data.query;
			resetAndLoad();
		} else if (browser && !data.query) {
			songs = [];
			offset = 0;
			hasMore = false;
			lastQuery = '';
		}
	});

	onMount(() => {
		if (browser && sentinel && !observer) {
			observer = new IntersectionObserver(
				(entries) => {
					if (entries[0].isIntersecting && !loading && hasMore) {
						loadMore();
					}
				},
				{ rootMargin: '200px' }
			);
			observer.observe(sentinel);
		}
	});

	onDestroy(() => {
		if (observer) {
			observer.disconnect();
			observer = null;
		}
		if (abortController) {
			abortController.abort();
			abortController = null;
		}
	});
</script>

<svelte:head>
	<title>{data.query ? `Songs: ${data.query}` : 'Search Songs'} - SongArr</title>
</svelte:head>

<div class="px-4 sm:px-6 lg:px-8 pt-5 pb-2 flex items-center justify-between gap-3 flex-wrap">
	<div
		class="inline-flex items-center gap-1 rounded-xl bg-base-200/90 p-1 border border-white/[0.06] flex-wrap"
		role="tablist"
		aria-label="Search categories"
	>
		<button
			type="button"
			role="tab"
			aria-selected="false"
			class="px-3.5 py-1.5 rounded-lg text-sm font-medium text-base-content/70 hover:text-base-content hover:bg-base-300/70 cursor-pointer transition-all"
			onclick={navigateBack}
		>
			All
		</button>
		<button
			type="button"
			role="tab"
			aria-selected="false"
			class="px-3.5 py-1.5 rounded-lg text-sm font-medium text-base-content/70 hover:text-base-content hover:bg-base-300/70 cursor-pointer transition-all"
			onclick={() => navigateToBucket('artists')}
		>
			Artists
		</button>
		<button
			type="button"
			role="tab"
			aria-selected="false"
			class="px-3.5 py-1.5 rounded-lg text-sm font-medium text-base-content/70 hover:text-base-content hover:bg-base-300/70 cursor-pointer transition-all"
			onclick={() => navigateToBucket('albums')}
		>
			Albums
		</button>
		<button
			type="button"
			role="tab"
			aria-selected="true"
			class="px-3.5 py-1.5 rounded-lg text-sm font-semibold bg-primary text-primary-content shadow-sm cursor-pointer transition-all"
		>
			Songs
		</button>
	</div>
	<button
		type="button"
		class="btn btn-sm btn-ghost rounded-full border border-white/10 hover:border-accent/40 hover:bg-accent/10 gap-1.5"
		onclick={() => (bulkOpen = true)}
	>
		<ListPlus class="h-4 w-4 text-accent" />
		<span>Import Tracklist</span>
	</button>
</div>

<section class="px-4 sm:px-6 lg:px-8 py-4">
	{#if data.query}
		<div class="mb-4 flex items-center justify-between flex-wrap gap-2">
			<div>
				<p class="text-[11px] font-bold uppercase tracking-[0.16em] text-accent mb-0.5">
					Single-Song Request
				</p>
				<h1 class="text-2xl sm:text-3xl font-extrabold tracking-tight">
					Songs for &ldquo;{data.query}&rdquo;
				</h1>
			</div>
			{#if songs.length > 0}
				<span class="badge badge-ghost border border-white/10 font-mono text-xs tabular-nums">
					{songs.length} loaded
				</span>
			{/if}
		</div>
	{/if}
	{#if !data.query}
		<div class="mx-auto max-w-xl py-16 text-center">
			<div
				class="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-accent/15 border border-accent/25 shadow-lg"
			>
				<Music class="h-7 w-7 text-accent" />
			</div>
			<h1 class="text-2xl font-extrabold tracking-tight mb-2">Search Individual Songs</h1>
			<p class="text-sm text-base-content/60 mb-6">
				Type any track name in the search bar to find official singles and request individual songs.
			</p>
			{#if recentSearches.items.length > 0}
				<div class="flex flex-wrap justify-center gap-2">
					{#each recentSearches.items as term (term)}
						<div
							class="inline-flex items-center gap-1 rounded-full bg-base-200 border border-white/[0.08] hover:border-accent/40 pl-3 pr-1.5 py-1.5 text-sm transition-colors"
						>
							<button
								type="button"
								class="inline-flex items-center gap-1.5 text-base-content/85 hover:text-accent cursor-pointer"
								onclick={() => goto(`/search/songs?q=${encodeURIComponent(term)}`)}
							>
								<Clock class="h-3.5 w-3.5 opacity-50" />
								<span>{term}</span>
							</button>
							<button
								type="button"
								class="p-0.5 rounded-full opacity-45 hover:opacity-100 cursor-pointer"
								onclick={() => recentSearches.remove(term)}
								aria-label="Remove {term}"
							>
								<X class="h-3.5 w-3.5" />
							</button>
						</div>
					{/each}
				</div>
			{/if}
		</div>
	{:else if loading && songs.length === 0}
		<div class="bg-base-200/75 border border-white/[0.06] rounded-2xl p-4 space-y-2.5">
			{#each Array(8) as _, i (`loading-song-${i}`)}
				<div class="h-16 rounded-lg bg-base-100/50 animate-pulse"></div>
			{/each}
		</div>
	{:else if songs.length === 0 && !loading}
		<div
			class="p-8 bg-base-200/75 border border-white/[0.06] rounded-2xl text-center text-base-content/50"
		>
			No songs found
		</div>
	{:else}
		<div class="bg-base-200/75 border border-white/[0.06] rounded-2xl p-4 space-y-2.5">
			{#each songs as song (song.recording_mbid)}
				<SongRow {song} onrequested={handleSongRequested} />
			{/each}
		</div>

		<div bind:this={sentinel} class="h-20 flex items-center justify-center">
			{#if loading}
				<span class="loading loading-spinner loading-md text-primary"></span>
			{:else if !hasMore}
				<p class="text-gray-400 text-sm">No more results</p>
			{/if}
		</div>
	{/if}
</section>

{#if toastMessage}
	<div class="toast toast-end toast-bottom z-50">
		<div class="alert alert-success">
			<Check class="h-5 w-5" />
			<span>{toastMessage}</span>
		</div>
	</div>
{/if}

<BulkTracklistModal
	bind:open={bulkOpen}
	onclose={() => (bulkOpen = false)}
	oncomplete={(count) =>
		handleSongRequested(`Queued ${count} song${count === 1 ? '' : 's'} for download`)}
/>

<script lang="ts">
	import { run } from 'svelte/legacy';

	import { onDestroy, onMount } from 'svelte';
	import { browser } from '$app/environment';
	import { goto } from '$app/navigation';
	import SongRow from '$lib/components/SongRow.svelte';
	import type { SongSearchResult } from '$lib/types';
	import { colors } from '$lib/colors';
	import { searchStore } from '$lib/stores/search';
	import { isAbortError } from '$lib/utils/errorHandling';
	import { api } from '$lib/api/client';
	import { Check } from 'lucide-svelte';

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
	<title>{data.query ? `Songs: ${data.query}` : 'Search Songs'} - Songarr</title>
</svelte:head>

<div class="px-8 pt-4 pb-2">
	<div class="flex gap-2 flex-wrap">
		<button
			class="badge badge-lg cursor-pointer transition-colors"
			style="background-color: {colors.secondary}; color: {colors.primary};"
			onclick={navigateBack}
		>
			All
		</button>
		<button
			class="badge badge-lg cursor-pointer transition-colors"
			style="background-color: {colors.secondary}; color: {colors.primary};"
			onclick={() => navigateToBucket('artists')}
		>
			Artists
		</button>
		<button
			class="badge badge-lg cursor-pointer transition-colors"
			style="background-color: {colors.secondary}; color: {colors.primary};"
			onclick={() => navigateToBucket('albums')}
		>
			Albums
		</button>
		<button
			class="badge badge-lg cursor-pointer"
			style="background-color: {colors.primary}; color: {colors.secondary};"
		>
			Songs
		</button>
	</div>
</div>

<section class="px-8 py-4">
	{#if !data.query}
		<p class="text-center mt-32 text-gray-400">Enter a song name or artist to search.</p>
	{:else if loading && songs.length === 0}
		<div class="bg-base-200 rounded-box p-4 space-y-2">
			{#each Array(8) as _, i (`loading-song-${i}`)}
				<div class="h-16 rounded-lg bg-base-100/50 animate-pulse"></div>
			{/each}
		</div>
	{:else if songs.length === 0 && !loading}
		<div class="p-8 bg-base-200 rounded-box text-center text-gray-500">No songs found</div>
	{:else}
		<div class="bg-base-200 rounded-box p-4 space-y-2">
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

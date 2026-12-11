<script lang="ts">
	import { getApiUrl } from '$lib/api/api-utils';
	import { Clock, Disc3, Music, Search, X } from 'lucide-svelte';
	import type { SuggestResult } from '$lib/types';
	import { API } from '$lib/constants';
	import { isAbortError } from '$lib/utils/errorHandling';
	import { api } from '$lib/api/client';
	import { recentSearches } from '$lib/stores/recentSearches.svelte';

	interface Props {
		query: string;
		onSearch: () => void;
		onSearchSongs?: () => void;
		onSelect: (result: SuggestResult) => void;
		placeholder?: string;
		inputClass?: string;
		autofocus?: boolean;
		showShortcut?: boolean;
		id?: string;
	}

	let {
		query = $bindable(),
		onSearch,
		onSearchSongs,
		onSelect,
		placeholder = 'Search...',
		inputClass = '',
		autofocus = false,
		showShortcut = false,
		id = 'suggest'
	}: Props = $props();

	const listboxId = $derived(`${id}-listbox`);

	let suggestions = $state<SuggestResult[]>([]);
	let imageErrors = $state<Record<string, boolean>>({});
	let loading = $state(false);
	let showDropdown = $state(false);
	let showRecent = $state(false);
	let activeIndex = $state(-1);
	let debounceTimeout: ReturnType<typeof setTimeout>;
	let abortController: AbortController | null = null;
	let rootRef: HTMLDivElement;
	let fetchGeneration = 0;

	const activeDescendant = $derived(
		activeIndex >= 0 && activeIndex < suggestions.length ? `${id}-option-${activeIndex}` : undefined
	);

	function coverUrl(result: SuggestResult): string {
		return result.type === 'artist'
			? getApiUrl(`/api/v1/covers/artist/${result.musicbrainz_id}?size=250`)
			: getApiUrl(`/api/v1/covers/release-group/${result.musicbrainz_id}?size=250`);
	}

	function handleFocus() {
		if (query.trim().length < 2 && recentSearches.items.length > 0) {
			showRecent = true;
		} else if (query.trim().length >= 2) {
			showDropdown = true;
		}
	}

	function handleInput() {
		clearTimeout(debounceTimeout);
		abortController?.abort();
		abortController = null;
		activeIndex = -1;

		if (query.trim().length < 2) {
			suggestions = [];
			showDropdown = false;
			loading = false;
			showRecent = recentSearches.items.length > 0;
			return;
		}

		showRecent = false;
		loading = true;
		showDropdown = true;

		debounceTimeout = setTimeout(async () => {
			abortController = new AbortController();
			const generation = ++fetchGeneration;

			try {
				const data = await api.get<{ results?: SuggestResult[] }>(
					API.search.suggest(query.trim(), 5),
					{
						signal: abortController.signal
					}
				);
				if (generation !== fetchGeneration) return;
				suggestions = data.results ?? [];
				showDropdown = query.trim().length >= 2;
			} catch (e) {
				if (isAbortError(e)) return;
				if (generation !== fetchGeneration) return;
				suggestions = [];
				showDropdown = query.trim().length >= 2;
			} finally {
				if (generation === fetchGeneration) {
					loading = false;
				}
			}
		}, 250);
	}

	function handleSubmit(e: SubmitEvent) {
		e.preventDefault();
		showDropdown = false;
		showRecent = false;
		suggestions = [];
		onSearch();
	}

	function handleSelect(result: SuggestResult) {
		showDropdown = false;
		showRecent = false;
		suggestions = [];
		activeIndex = -1;
		onSelect(result);
	}

	function handleViewAll() {
		showDropdown = false;
		showRecent = false;
		suggestions = [];
		onSearch();
	}

	function handleJumpSongs() {
		showDropdown = false;
		showRecent = false;
		suggestions = [];
		if (onSearchSongs) {
			onSearchSongs();
		} else {
			onSearch();
		}
	}

	function handlePickRecent(term: string) {
		query = term;
		showRecent = false;
		showDropdown = false;
		onSearch();
	}

	function handleClear() {
		query = '';
		suggestions = [];
		showDropdown = false;
		loading = false;
		showRecent = recentSearches.items.length > 0;
	}

	function handleKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			showDropdown = false;
			showRecent = false;
			activeIndex = -1;
			return;
		}

		if (!showDropdown || suggestions.length === 0) return;

		switch (e.key) {
			case 'ArrowDown':
				e.preventDefault();
				activeIndex = activeIndex < suggestions.length - 1 ? activeIndex + 1 : 0;
				break;
			case 'ArrowUp':
				e.preventDefault();
				activeIndex = activeIndex > 0 ? activeIndex - 1 : suggestions.length - 1;
				break;
			case 'Home':
				if (activeIndex >= 0) {
					e.preventDefault();
					activeIndex = 0;
				}
				break;
			case 'End':
				if (activeIndex >= 0) {
					e.preventDefault();
					activeIndex = suggestions.length - 1;
				}
				break;
			case 'Enter':
				if (activeIndex >= 0 && activeIndex < suggestions.length) {
					e.preventDefault();
					handleSelect(suggestions[activeIndex]);
				}
				break;
		}
	}

	function handleFocusOut(e: FocusEvent) {
		if (rootRef && !rootRef.contains(e.relatedTarget as Node)) {
			showDropdown = false;
			showRecent = false;
		}
	}

	$effect(() => {
		if (!showDropdown && !showRecent) return;
		const handlePointerDown = (e: PointerEvent) => {
			if (rootRef && !rootRef.contains(e.target as Node)) {
				showDropdown = false;
				showRecent = false;
			}
		};
		document.addEventListener('pointerdown', handlePointerDown);
		return () => document.removeEventListener('pointerdown', handlePointerDown);
	});

	$effect(() => {
		return () => {
			clearTimeout(debounceTimeout);
			abortController?.abort();
		};
	});
</script>

<div
	bind:this={rootRef}
	class="relative w-full"
	role="combobox"
	aria-expanded={showDropdown}
	aria-haspopup="listbox"
	aria-controls={listboxId}
	onfocusout={handleFocusOut}
>
	<form onsubmit={handleSubmit}>
		<label
			class="input input-bordered flex items-center gap-2.5 w-full rounded-full bg-base-200/80 border-white/10 focus-within:border-primary/50 focus-within:ring-2 focus-within:ring-primary/15 transition-all {inputClass}"
		>
			<Search class="h-[1em] opacity-60 shrink-0" strokeWidth={2.5} />
			<!-- svelte-ignore a11y_autofocus -->
			<input
				type="search"
				{placeholder}
				bind:value={query}
				onfocus={handleFocus}
				oninput={handleInput}
				onkeydown={handleKeydown}
				class="grow min-w-0 w-full bg-transparent"
				autocomplete="off"
				aria-autocomplete="list"
				aria-controls={listboxId}
				aria-activedescendant={activeDescendant}
				{autofocus}
			/>
			{#if loading}
				<span class="loading loading-spinner loading-sm text-primary"></span>
			{:else if query.length > 0}
				<button
					type="button"
					onclick={handleClear}
					class="btn btn-ghost btn-xs btn-circle opacity-60 hover:opacity-100"
					aria-label="Clear search"
				>
					<X class="h-3.5 w-3.5" />
				</button>
			{:else if showShortcut}
				<kbd
					class="hidden sm:inline-flex items-center gap-0.5 rounded-md border border-white/10 bg-base-300/70 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-base-content/60"
				>
					⌘K
				</kbd>
			{/if}
		</label>
	</form>

	{#if showRecent && !showDropdown && recentSearches.items.length > 0}
		<div
			class="fixed left-2 right-2 top-[calc(4rem+var(--ms-safe-top)+0.25rem)] sm:absolute sm:left-0 sm:right-0 sm:top-full z-60 sm:mt-2 rounded-2xl bg-base-200/95 backdrop-blur-xl border border-white/10 shadow-2xl p-3"
		>
			<div class="flex items-center justify-between px-1 mb-2">
				<span class="text-[11px] font-semibold uppercase tracking-wider text-base-content/60">
					Recent Searches
				</span>
				<button
					type="button"
					class="text-[11px] text-base-content/60 hover:text-base-content transition-colors cursor-pointer"
					onclick={() => recentSearches.clear()}
				>
					Clear
				</button>
			</div>
			<div class="flex flex-wrap gap-1.5">
				{#each recentSearches.items as term (term)}
					<div
						class="inline-flex items-center gap-1 rounded-full bg-base-300/70 border border-white/[0.06] hover:border-primary/35 pl-2.5 pr-1.5 py-1 text-xs transition-colors"
					>
						<button
							type="button"
							class="inline-flex items-center gap-1.5 text-base-content/80 hover:text-primary cursor-pointer"
							onclick={() => handlePickRecent(term)}
						>
							<Clock class="h-3 w-3 opacity-60" />
							<span>{term}</span>
						</button>
						<button
							type="button"
							class="p-0.5 rounded-full opacity-60 hover:opacity-100 hover:bg-base-100/60 cursor-pointer"
							onclick={() => recentSearches.remove(term)}
							aria-label="Remove {term}"
						>
							<X class="h-3 w-3" />
						</button>
					</div>
				{/each}
			</div>
		</div>
	{/if}

	{#if showDropdown && (query.trim().length >= 2 || suggestions.length > 0 || loading)}
		<ul
			role="listbox"
			id={listboxId}
			class="fixed left-2 right-2 top-[calc(4rem+var(--ms-safe-top)+0.25rem)] sm:absolute sm:left-0 sm:right-0 sm:top-full z-60 sm:mt-2 rounded-2xl bg-base-200/95 backdrop-blur-xl border border-white/10 shadow-2xl overflow-hidden"
		>
			{#each suggestions as result, i (result.musicbrainz_id)}
				<li
					role="option"
					id="{id}-option-{i}"
					aria-selected={i === activeIndex}
					class="flex items-center gap-3 p-3 cursor-pointer hover:bg-base-300/70 transition-colors {i ===
					activeIndex
						? 'bg-base-300/80'
						: ''}"
					onclick={() => handleSelect(result)}
					onkeydown={(e) => {
						if (e.key === 'Enter' || e.key === ' ') handleSelect(result);
					}}
					tabindex="-1"
				>
					<div class="avatar avatar-placeholder">
						<div
							class="w-10 h-10 rounded-lg bg-base-300/80 ring-1 ring-white/[0.06] flex items-center justify-center overflow-hidden"
						>
							{#if imageErrors[result.musicbrainz_id]}
								<Disc3 class="h-5 w-5 text-base-content/25" />
							{:else}
								<img
									src={coverUrl(result)}
									alt={result.title}
									class="w-full h-full object-cover"
									onerror={() => {
										imageErrors[result.musicbrainz_id] = true;
									}}
								/>
							{/if}
						</div>
					</div>
					<div class="flex-1 min-w-0">
						<div class="font-semibold text-sm truncate">{result.title}</div>
						<div class="text-xs opacity-65 truncate">
							{#if result.type === 'album' && result.artist}
								{result.artist}
							{:else if result.type === 'artist'}
								Artist
							{/if}
							{#if result.year}
								&middot; {result.year}
							{/if}
							{#if result.disambiguation}
								({result.disambiguation})
							{/if}
						</div>
					</div>
					<div class="flex gap-1 shrink-0">
						<span class="badge badge-sm badge-ghost border border-white/[0.06]">
							{result.type === 'artist' ? 'Artist' : 'Album'}
						</span>
						{#if result.in_library}
							<span class="badge badge-sm badge-success">In Library</span>
						{/if}
						{#if result.requested}
							<span class="badge badge-sm badge-warning">Requested</span>
						{/if}
						{#if result.monitored && !result.in_library && !result.requested}
							<span class="badge badge-sm badge-neutral">Monitored</span>
						{/if}
					</div>
				</li>
			{/each}

			{#if !loading && suggestions.length === 0 && query.trim().length >= 2}
				<li class="px-3 py-2.5 text-xs text-base-content/60">
					No instant matches for &ldquo;{query.trim()}&rdquo;
				</li>
			{/if}

			{#if !loading && query.trim().length >= 2}
				<li
					class="p-2.5 px-3 border-t border-white/[0.06] bg-base-300/35 flex items-center justify-between gap-2 flex-wrap"
				>
					{#if onSearchSongs}
						<button
							type="button"
							class="inline-flex items-center gap-1.5 text-xs font-semibold text-accent hover:underline cursor-pointer"
							onclick={handleJumpSongs}
						>
							<Music class="h-3.5 w-3.5" />
							Search songs for &ldquo;{query.trim()}&rdquo;
						</button>
					{/if}
					<button
						type="button"
						class="text-xs font-medium text-primary hover:underline cursor-pointer ml-auto"
						onclick={handleViewAll}
					>
						Search all for &ldquo;{query.trim()}&rdquo;
					</button>
				</li>
			{/if}

			{#if loading && suggestions.length === 0}
				<li class="p-4 flex justify-center">
					<span class="loading loading-spinner loading-md text-primary"></span>
				</li>
			{/if}
		</ul>
	{/if}
</div>

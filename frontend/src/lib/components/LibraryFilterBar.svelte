<script lang="ts">
	import { Search, X, ArrowDown } from 'lucide-svelte';
	import FilterDropdown from '$lib/components/FilterDropdown.svelte';

	interface Props {
		searchQuery: string;
		onSearchInput?: () => void;
		placeholder?: string;
		ariaLabel?: string;
		sortOptions?: { value: string; label: string }[];
		sortBy?: string;
		onSortChange?: (value: string) => void;
		sortOrder?: string;
		onToggleSortOrder?: () => void;
		ascValue?: string;
		genres?: string[];
		selectedGenre?: string;
		onGenreChange?: (value: string) => void;
		moods?: string[];
		selectedMood?: string;
		onMoodChange?: (value: string) => void;
		moodLabel?: string;
		decades?: string[];
		selectedDecade?: string;
		onDecadeChange?: (value: string) => void;
		tags?: string[];
		selectedTag?: string;
		onTagChange?: (value: string) => void;
		resultCount?: number | null;
		loading?: boolean;
		hideSearch?: boolean;
	}

	let {
		searchQuery = $bindable(),
		onSearchInput,
		placeholder = 'Search albums',
		ariaLabel = 'Search albums',
		sortOptions,
		sortBy,
		onSortChange,
		sortOrder,
		onToggleSortOrder,
		ascValue = 'asc',
		genres,
		selectedGenre,
		onGenreChange,
		moods,
		selectedMood,
		onMoodChange,
		moodLabel = 'Mood',
		decades,
		selectedDecade,
		onDecadeChange,
		tags,
		selectedTag,
		onTagChange,
		resultCount,
		loading = false,
		hideSearch = false
	}: Props = $props();

	let isSearching = $derived(searchQuery.trim().length > 0);
	let hasSortControls = $derived(sortOptions && sortOptions.length > 0);
	let hasGenreFilter = $derived(genres && genres.length > 0);
	let hasMoodFilter = $derived(moods && moods.length > 0);
	let hasDecadeChips = $derived(decades && decades.length > 0);
	let hasTagChips = $derived(tags && tags.length > 0);
	let hasSecondRow = $derived(
		hasSortControls || hasGenreFilter || hasMoodFilter || resultCount != null
	);
	let isAscending = $derived(sortOrder === ascValue);
	let genreOptions = $derived([
		{ value: '', label: 'All genres' },
		...(genres ?? []).map((g) => ({ value: g, label: g }))
	]);
	let moodOptions = $derived([
		{ value: '', label: `All ${moodLabel.toLowerCase()}s` },
		...(moods ?? []).map((m) => ({ value: m, label: m }))
	]);

	function clearSearch(): void {
		searchQuery = '';
		onSearchInput?.();
	}
</script>

<div class="mb-6">
	{#if !hideSearch}
		<div class="relative group">
			<Search
				class="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-base-content/40
				group-focus-within:text-primary transition-colors duration-200 pointer-events-none"
			/>
			<input
				type="text"
				{placeholder}
				class="input input-md w-full rounded-full pl-11 pr-12
					bg-base-200/50 border-base-content/10
					focus:border-primary focus:bg-base-200/80
					transition-all duration-200
					placeholder:text-base-content/30"
				bind:value={searchQuery}
				oninput={() => onSearchInput?.()}
				aria-label={ariaLabel}
			/>
			{#if isSearching}
				<button
					type="button"
					class="absolute right-3 top-1/2 -translate-y-1/2 btn btn-sm btn-ghost btn-circle"
					onclick={clearSearch}
					aria-label="Clear search"
				>
					<X class="h-4 w-4" />
				</button>
			{/if}
		</div>
	{/if}

	{#if hasSecondRow}
		<div class="flex flex-wrap items-center gap-2.5 mt-3">
			{#if hasSortControls}
				<FilterDropdown
					label="Sort"
					value={sortBy ?? sortOptions![0].value}
					options={sortOptions!}
					ariaLabel="Sort by"
					onchange={(v) => onSortChange?.(v)}
				/>
				<button
					type="button"
					class="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-slate-900/75 text-slate-100 hover:border-white/30 hover:bg-slate-800/85 transition-all cursor-pointer"
					onclick={() => onToggleSortOrder?.()}
					aria-label={isAscending ? 'Switch to descending sort' : 'Switch to ascending sort'}
					title={isAscending ? 'Ascending' : 'Descending'}
				>
					<ArrowDown class="h-4 w-4 transition-transform {isAscending ? '' : 'rotate-180'}" />
				</button>
			{/if}

			{#if hasGenreFilter}
				<FilterDropdown
					label="Genre"
					value={selectedGenre ?? ''}
					options={genreOptions}
					searchable
					ariaLabel="Filter by genre"
					onchange={(v) => onGenreChange?.(v)}
				/>
			{/if}

			{#if hasMoodFilter}
				<FilterDropdown
					label={moodLabel}
					value={selectedMood ?? ''}
					options={moodOptions}
					searchable
					ariaLabel="Filter by {moodLabel.toLowerCase()}"
					onchange={(v) => onMoodChange?.(v)}
				/>
			{/if}

			{#if resultCount != null && !loading}
				<span class="ml-auto text-sm font-medium text-slate-400">
					{resultCount.toLocaleString()}
					{resultCount === 1 ? 'result' : 'results'}
				</span>
			{/if}
		</div>
	{/if}

	{#if hasDecadeChips}
		<div class="flex flex-wrap gap-2 mt-3" role="group" aria-label="Filter by decade">
			<button
				type="button"
				class="btn btn-xs rounded-full {selectedDecade === ''
					? 'btn-primary'
					: 'btn-ghost bg-base-200/50'}"
				onclick={() => onDecadeChange?.('')}
			>
				All
			</button>
			{#each decades! as decade (decade)}
				<button
					type="button"
					class="btn btn-xs rounded-full {selectedDecade === decade
						? 'btn-primary'
						: 'btn-ghost bg-base-200/50'}"
					onclick={() => onDecadeChange?.(decade)}
				>
					{decade}
				</button>
			{/each}
		</div>
	{/if}

	{#if hasTagChips}
		<div class="flex flex-wrap gap-2 mt-3" role="group" aria-label="Filter by tag">
			<button
				type="button"
				class="btn btn-xs rounded-full {selectedTag === ''
					? 'btn-primary'
					: 'btn-ghost bg-base-200/50'}"
				onclick={() => onTagChange?.('')}
			>
				All tags
			</button>
			{#each tags! as tag (tag)}
				<button
					type="button"
					class="btn btn-xs rounded-full {selectedTag === tag
						? 'btn-primary'
						: 'btn-ghost bg-base-200/50'}"
					onclick={() => onTagChange?.(tag)}
				>
					{tag}
				</button>
			{/each}
		</div>
	{/if}
</div>

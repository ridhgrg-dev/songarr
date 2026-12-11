<script lang="ts">
	import { Check, ChevronDown, Search, X } from 'lucide-svelte';

	export interface DropdownOption {
		value: string;
		label: string;
	}

	interface Props {
		label?: string;
		value: string;
		options: DropdownOption[];
		placeholder?: string;
		searchable?: boolean;
		ariaLabel?: string;
		onchange: (value: string) => void;
	}

	let {
		label,
		value,
		options,
		placeholder = 'Select',
		searchable = false,
		ariaLabel,
		onchange
	}: Props = $props();

	let open = $state(false);
	let alignRight = $state(false);
	let filterText = $state('');
	let rootEl: HTMLDivElement | undefined = $state(undefined);

	function toggleOpen() {
		if (!open && rootEl) {
			const rect = rootEl.getBoundingClientRect();
			alignRight = rect.left + 224 > window.innerWidth - 8;
		}
		open = !open;
	}

	const selectedOption = $derived(options.find((o) => o.value === value));
	const displayText = $derived(selectedOption?.label ?? placeholder);
	const isActive = $derived(value !== '' && options[0]?.value === '');

	const filteredOptions = $derived.by(() => {
		const q = filterText.trim().toLowerCase();
		if (!q) return options;
		return options.filter((o) => o.label.toLowerCase().includes(q));
	});

	function select(nextVal: string) {
		onchange(nextVal);
		open = false;
		filterText = '';
	}

	function handleWindowClick(e: MouseEvent) {
		if (!open || !rootEl) return;
		if (!rootEl.contains(e.target as Node)) {
			open = false;
			filterText = '';
		}
	}

	function handleWindowKeydown(e: KeyboardEvent) {
		if (open && e.key === 'Escape') {
			open = false;
			filterText = '';
		}
	}
</script>

<svelte:window onclick={handleWindowClick} onkeydown={handleWindowKeydown} />

<div class="relative inline-block" bind:this={rootEl}>
	<button
		type="button"
		class="inline-flex h-9 items-center gap-2 rounded-full border px-3.5 text-sm font-medium transition-all duration-150 cursor-pointer
			{isActive
			? 'border-sky-400/50 bg-sky-500/20 text-white shadow-[0_0_16px_rgba(56,189,248,0.2)]'
			: 'border-white/15 bg-slate-900/75 text-slate-100 hover:border-white/30 hover:bg-slate-800/85'}"
		aria-haspopup="listbox"
		aria-expanded={open}
		aria-label={ariaLabel ?? label ?? placeholder}
		onclick={toggleOpen}
	>
		{#if label}
			<span class="text-xs font-normal text-slate-400">{label}:</span>
		{/if}
		<span class="max-w-36 truncate text-slate-50">{displayText}</span>
		<ChevronDown
			class="h-3.5 w-3.5 shrink-0 text-slate-300 transition-transform duration-150 {open
				? 'rotate-180'
				: ''}"
		/>
	</button>

	{#if open}
		<div
			class="absolute {alignRight
				? 'right-0'
				: 'left-0'} top-full z-40 mt-2 w-56 max-w-[calc(100vw-1rem)] overflow-hidden rounded-2xl border border-white/15 bg-[#0b1222]/95 p-1.5 shadow-[0_20px_50px_rgba(0,0,0,0.65)] backdrop-blur-2xl"
			role="listbox"
			aria-label={ariaLabel ?? label ?? placeholder}
		>
			{#if searchable && options.length > 7}
				<div class="relative mb-1.5 px-1 pt-0.5">
					<Search
						class="pointer-events-none absolute left-3.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
					/>
					<input
						type="text"
						class="w-full rounded-xl border border-white/15 bg-slate-900/90 py-1.5 pl-8 pr-7 text-xs text-slate-100 placeholder:text-slate-400 focus:border-sky-400/60 focus:outline-none"
						placeholder="Filter..."
						bind:value={filterText}
					/>
					{#if filterText}
						<button
							type="button"
							class="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
							aria-label="Clear filter"
							onclick={() => (filterText = '')}
						>
							<X class="h-3 w-3" />
						</button>
					{/if}
				</div>
			{/if}

			<div class="max-h-64 overflow-y-auto space-y-0.5">
				{#each filteredOptions as opt (opt.value)}
					{@const isSelected = opt.value === value}
					<button
						type="button"
						role="option"
						aria-selected={isSelected}
						class="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-sm transition-colors cursor-pointer
							{isSelected
							? 'bg-sky-500/20 font-semibold text-white'
							: 'text-slate-200 hover:bg-white/10 hover:text-white'}"
						onclick={() => select(opt.value)}
					>
						<span class="truncate">{opt.label}</span>
						{#if isSelected}
							<Check class="h-4 w-4 shrink-0 text-sky-400" />
						{/if}
					</button>
				{:else}
					<p class="px-3 py-3 text-center text-xs text-slate-400">No matches</p>
				{/each}
			</div>
		</div>
	{/if}
</div>

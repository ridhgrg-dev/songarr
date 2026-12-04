<script lang="ts">
	import type { Snippet } from 'svelte';
	import { ChevronLeft, ChevronRight } from 'lucide-svelte';

	interface Props {
		children: Snippet;
		class?: string;
		onNearEnd?: () => void;
	}

	let { children, class: className = '', onNearEnd }: Props = $props();

	let container: HTMLDivElement | undefined = $state();
	let showLeftArrow = $state(false);
	let showRightArrow = $state(true);

	function updateArrows() {
		if (!container) return;
		const { scrollLeft, scrollWidth, clientWidth } = container;
		showLeftArrow = scrollLeft > 10;
		showRightArrow = scrollLeft < scrollWidth - clientWidth - 10;

		if (onNearEnd) {
			const scrollPercentage = (scrollLeft + clientWidth) / scrollWidth;
			if (scrollPercentage > 0.8) onNearEnd();
		}
	}

	function scrollLeft() {
		container?.scrollBy({ left: -container.clientWidth * 0.8, behavior: 'smooth' });
	}

	function scrollRight() {
		container?.scrollBy({ left: container.clientWidth * 0.8, behavior: 'smooth' });
	}

	$effect(() => {
		if (!container) return;

		const observer = new ResizeObserver(() => {
			updateArrows();
		});
		observer.observe(container);

		updateArrows();

		return () => {
			observer.disconnect();
		};
	});
</script>

<div class="relative group/carousel">
	{#if showLeftArrow}
		<div
			class="pointer-events-none absolute inset-y-0 left-0 z-10 w-10 bg-gradient-to-r from-base-100/90 to-transparent hidden sm:block"
		></div>
		<button
			class="absolute left-1.5 top-1/2 -translate-y-1/2 z-20 btn btn-circle btn-sm bg-base-200/90 backdrop-blur-md border border-white/12 hover:border-primary/45 hover:bg-base-300 shadow-xl hidden sm:flex opacity-0 group-hover/carousel:opacity-100 transition-all duration-200"
			onclick={scrollLeft}
			aria-label="Scroll left"
		>
			<ChevronLeft class="w-4 h-4" />
		</button>
	{/if}

	<div
		bind:this={container}
		onscroll={updateArrows}
		class="flex gap-4 overflow-x-auto overflow-y-hidden pt-1 pb-8 -mb-8 scrollbar-hide snap-x snap-mandatory scroll-pl-4 [&>*]:snap-start {className}"
	>
		{@render children()}
	</div>

	{#if showRightArrow}
		<div
			class="pointer-events-none absolute inset-y-0 right-0 z-10 w-12 bg-gradient-to-l from-base-100/90 to-transparent hidden sm:block"
		></div>
		<button
			class="absolute right-1.5 top-1/2 -translate-y-1/2 z-20 btn btn-circle btn-sm bg-base-200/90 backdrop-blur-md border border-white/12 hover:border-primary/45 hover:bg-base-300 shadow-xl hidden sm:flex opacity-0 group-hover/carousel:opacity-100 transition-all duration-200"
			onclick={scrollRight}
			aria-label="Scroll right"
		>
			<ChevronRight class="w-4 h-4" />
		</button>
	{/if}
</div>

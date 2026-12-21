<script lang="ts">
	import { Star } from 'lucide-svelte';

	interface Props {
		value: number;
		size?: 'xs' | 'sm' | 'md';
		readonly?: boolean;
		onchange?: (rating: number) => void;
	}

	let { value = 0, size = 'sm', readonly = false, onchange }: Props = $props();
	let hoverValue = $state<number | null>(null);

	const effective = $derived(hoverValue ?? value);
	const iconClass = $derived(size === 'xs' ? 'h-3 w-3' : size === 'md' ? 'h-5 w-5' : 'h-4 w-4');

	function handleStarClick(starIndex: number, e: MouseEvent): void {
		if (readonly || !onchange) return;
		const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
		const isLeftHalf = e.clientX - rect.left < rect.width / 2;
		const chosen = isLeftHalf ? starIndex - 0.5 : starIndex;
		onchange(chosen);
	}

	function handleStarMove(starIndex: number, e: MouseEvent): void {
		if (readonly) return;
		const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
		const isLeftHalf = e.clientX - rect.left < rect.width / 2;
		hoverValue = isLeftHalf ? starIndex - 0.5 : starIndex;
	}
</script>

<div
	class="inline-flex items-center gap-0.5 select-none"
	role="group"
	aria-label="Track rating ({value} out of 5 stars)"
	onmouseleave={() => (hoverValue = null)}
>
	{#each [1, 2, 3, 4, 5] as star (star)}
		{@const fillRatio = Math.max(0, Math.min(1, effective - (star - 1)))}
		<button
			type="button"
			disabled={readonly}
			class="relative p-0.5 transition-transform {readonly
				? 'cursor-default'
				: 'cursor-pointer hover:scale-115 active:scale-95'}"
			onclick={(e) => handleStarClick(star, e)}
			onmousemove={(e) => handleStarMove(star, e)}
			aria-label="Rate {star} stars"
			title="{star} stars (click left half for {star - 0.5}★)"
		>
			<Star class="{iconClass} text-white/25" />
			{#if fillRatio > 0}
				<span
					class="pointer-events-none absolute inset-0.5 overflow-hidden"
					style="width: calc({fillRatio * 100}% - {fillRatio < 1 ? '0px' : '4px'});"
				>
					<Star
						class="{iconClass} fill-current"
						style="color: rgb(var(--plexamp-accent, 56 189 248));"
					/>
				</span>
			{/if}
		</button>
	{/each}
</div>

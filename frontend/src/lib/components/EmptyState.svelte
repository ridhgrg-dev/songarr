<script lang="ts">
	import type { ComponentType } from 'svelte';

	interface Props {
		icon: ComponentType;
		title: string;
		description?: string;
		ctaLabel?: string;
		ctaHref?: string;
		onCtaClick?: () => void;
		secondaryCtaText?: string;
		secondaryCtaHref?: string;
		onSecondaryCtaClick?: () => void;
	}

	let {
		icon,
		title,
		description,
		ctaLabel,
		ctaHref,
		onCtaClick,
		secondaryCtaText,
		secondaryCtaHref,
		onSecondaryCtaClick
	}: Props = $props();

	const SvelteComponent = $derived(icon);
	const hasPrimaryCta = $derived(Boolean(ctaLabel && (ctaHref || onCtaClick)));
	const hasSecondaryCta = $derived(
		Boolean(secondaryCtaText && (secondaryCtaHref || onSecondaryCtaClick))
	);
</script>

<div class="flex flex-col items-center justify-center py-16 text-center">
	<SvelteComponent class="h-12 w-12 text-base-content/40 mb-4" strokeWidth={1.5} />
	<h3 class="text-xl font-bold mb-1">{title}</h3>
	{#if description}
		<p class="text-sm text-base-content/60 max-w-md">{description}</p>
	{/if}
	{#if hasPrimaryCta || hasSecondaryCta}
		<div class="mt-4 flex flex-wrap items-center justify-center gap-2">
			{#if ctaLabel && ctaHref}
				<a href={ctaHref} class="btn btn-primary btn-sm">{ctaLabel}</a>
			{:else if ctaLabel && onCtaClick}
				<button type="button" class="btn btn-primary btn-sm" onclick={onCtaClick}>{ctaLabel}</button
				>
			{/if}
			{#if secondaryCtaText && secondaryCtaHref}
				<a href={secondaryCtaHref} class="btn btn-ghost btn-sm border border-base-content/15"
					>{secondaryCtaText}</a
				>
			{:else if secondaryCtaText && onSecondaryCtaClick}
				<button
					type="button"
					class="btn btn-ghost btn-sm border border-base-content/15"
					onclick={onSecondaryCtaClick}>{secondaryCtaText}</button
				>
			{/if}
		</div>
	{/if}
</div>

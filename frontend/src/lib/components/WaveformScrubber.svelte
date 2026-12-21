<script lang="ts">
	import { onDestroy } from 'svelte';
	import { tryGetAudioEngine } from '$lib/player/audioElement';
	import { playbackSettings } from '$lib/stores/playbackSettings.svelte';

	interface Props {
		progress: number;
		duration: number;
		seed?: string;
		seekable?: boolean;
		compact?: boolean;
		isPlaying?: boolean;
		onseek: (seconds: number) => void;
	}

	let {
		progress,
		duration,
		seed = 'track',
		seekable = true,
		compact = false,
		isPlaying = false,
		onseek
	}: Props = $props();

	let containerEl = $state<HTMLDivElement | null>(null);
	let hoverRatio = $state<number | null>(null);
	let isDragging = $state(false);
	let dragRatio = $state<number | null>(null);

	// True 60fps interpolated playhead + beat-reactive energy between 4Hz HTMLAudio timeupdate ticks
	let smoothProgress = $state(0);
	let liveBeatBoost = $state(0);
	let anchorProgress = 0;
	let anchorPerfTime = 0;
	let rafId: number | null = null;

	function stopRaf(): void {
		if (rafId !== null) {
			cancelAnimationFrame(rafId);
			rafId = null;
		}
	}

	$effect(() => {
		anchorProgress = progress;
		anchorPerfTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
		smoothProgress = progress;
	});

	$effect(() => {
		stopRaf();
		if (!isPlaying || isDragging || !duration || duration <= 0) {
			liveBeatBoost = 0;
			return;
		}
		if (typeof requestAnimationFrame === 'undefined') return;
		const tick = () => {
			const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
			const elapsedSec = Math.max(0, (now - anchorPerfTime) / 1000);
			// Clamp lookahead to 0.45s so playhead never runs away if audio buffers
			const predicted = anchorProgress + Math.min(0.45, elapsedSec * playbackSettings.playbackRate);
			smoothProgress = Math.min(duration, predicted);
			const energy = tryGetAudioEngine()?.getLiveEnergy() ?? 0;
			liveBeatBoost = energy;
			rafId = requestAnimationFrame(tick);
		};
		rafId = requestAnimationFrame(tick);
		return () => stopRaf();
	});

	onDestroy(stopRaf);

	const barCount = $derived(compact ? 48 : 72);

	function generateWaveform(key: string, count: number): number[] {
		let h = 2166136261;
		for (let i = 0; i < key.length; i++) {
			h ^= key.charCodeAt(i);
			h = Math.imul(h, 16777619);
		}
		const rand = () => {
			h ^= h << 13;
			h ^= h >>> 17;
			h ^= h << 5;
			return ((h >>> 0) % 1000) / 1000;
		};

		const raw: number[] = [];
		for (let i = 0; i < count; i++) {
			const t = i / Math.max(1, count - 1);
			const introFade = Math.min(1, t * 7.5 + 0.25);
			const outroFade = Math.min(1, (1 - t) * 7.5 + 0.22);
			const macroWave =
				0.52 +
				0.26 * Math.sin(t * Math.PI * 4.2 + rand() * 0.4) +
				0.14 * Math.cos(t * Math.PI * 9.5);
			const detail = 0.28 + rand() * 0.72;
			const amp = Math.max(0.14, Math.min(1, macroWave * detail * introFade * outroFade));
			raw.push(amp);
		}
		return raw.map((v, i) => {
			const prev = raw[Math.max(0, i - 1)];
			const next = raw[Math.min(raw.length - 1, i + 1)];
			return Number((prev * 0.2 + v * 0.6 + next * 0.2).toFixed(3));
		});
	}

	const bars = $derived(generateWaveform(seed || 'songarr', barCount));

	const activeRatio = $derived.by(() => {
		if (dragRatio !== null) return dragRatio;
		if (!duration || duration <= 0) return 0;
		return Math.max(0, Math.min(1, smoothProgress / duration));
	});

	function formatTime(seconds: number): string {
		if (!seconds || !Number.isFinite(seconds) || seconds < 0) return '0:00';
		const mins = Math.floor(seconds / 60);
		const secs = Math.floor(seconds % 60);
		return `${mins}:${secs.toString().padStart(2, '0')}`;
	}

	function ratioFromEvent(e: PointerEvent): number {
		if (!containerEl) return 0;
		const rect = containerEl.getBoundingClientRect();
		if (rect.width <= 0) return 0;
		return Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
	}

	function handlePointerDown(e: PointerEvent): void {
		if (!seekable || !duration) return;
		e.preventDefault();
		isDragging = true;
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
		const r = ratioFromEvent(e);
		dragRatio = r;
		hoverRatio = r;
	}

	function handlePointerMove(e: PointerEvent): void {
		if (!seekable || !duration) return;
		const r = ratioFromEvent(e);
		hoverRatio = r;
		if (isDragging) {
			dragRatio = r;
		}
	}

	function handlePointerUp(e: PointerEvent): void {
		if (!isDragging) return;
		isDragging = false;
		const r = dragRatio ?? ratioFromEvent(e);
		dragRatio = null;
		const target = r * duration;
		smoothProgress = target;
		onseek(target);
	}

	function handlePointerLeave(): void {
		if (!isDragging) hoverRatio = null;
	}

	function handleKeydown(e: KeyboardEvent): void {
		if (!seekable || !duration) return;
		let next: number | null = null;
		if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
			next = Math.min(duration, progress + 5);
		} else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
			next = Math.max(0, progress - 5);
		} else if (e.key === 'Home') {
			next = 0;
		} else if (e.key === 'End') {
			next = duration;
		} else {
			return;
		}
		e.preventDefault();
		e.stopPropagation();
		onseek(next);
	}
</script>

<div class="relative w-full select-none">
	{#if hoverRatio !== null && seekable && duration > 0}
		<div
			class="pointer-events-none absolute -top-7 z-10 -translate-x-1/2 rounded-full border border-white/15 bg-black/80 px-2 py-0.5 text-[10px] font-semibold tabular-nums text-white shadow-lg backdrop-blur-md"
			style="left: {Math.max(8, Math.min(92, hoverRatio * 100))}%;"
		>
			{formatTime(hoverRatio * duration)}
		</div>
	{/if}

	<div
		bind:this={containerEl}
		class="group relative flex w-full items-center gap-[2px] rounded-lg px-0.5 transition-opacity
			{compact ? 'h-7' : 'h-12'}
			{seekable ? 'cursor-pointer touch-none' : 'cursor-not-allowed opacity-50'}"
		role="slider"
		tabindex={seekable ? 0 : -1}
		aria-label="Seek track position"
		aria-valuemin={0}
		aria-valuemax={Math.round(duration || 0)}
		aria-valuenow={Math.round(activeRatio * (duration || 0))}
		aria-valuetext="{formatTime(activeRatio * (duration || 0))} of {formatTime(duration)}"
		onpointerdown={handlePointerDown}
		onpointermove={handlePointerMove}
		onpointerup={handlePointerUp}
		onpointercancel={handlePointerUp}
		onpointerleave={handlePointerLeave}
		onkeydown={handleKeydown}
	>
		<!-- Silky 60fps hairline playhead cursor -->
		{#if duration > 0 && seekable}
			<div
				class="pointer-events-none absolute top-0.5 bottom-0.5 z-10 w-[2px] -translate-x-1/2 rounded-full bg-white shadow-[0_0_8px_rgba(255,255,255,0.9)]"
				style="left: {activeRatio * 100}%;"
				aria-hidden="true"
			></div>
		{/if}

		{#each bars as amp, idx (idx)}
			{@const barPos = (idx + 0.5) / bars.length}
			{@const played = barPos <= activeRatio}
			{@const inHover = hoverRatio !== null && barPos <= hoverRatio}
			{@const isHead =
				Math.abs(barPos - activeRatio) < 1.5 / bars.length && duration > 0 && isPlaying}
			<div
				class="flex-1 rounded-full transition-[background-color] duration-100"
				style="
					height: {Math.max(16, Math.round(amp * 100))}%;
					background-color: {played
					? 'rgb(var(--plexamp-accent, 229 160 13))'
					: inHover
						? 'rgb(var(--plexamp-accent, 229 160 13) / 0.45)'
						: 'rgb(255 255 255 / 0.18)'};
					box-shadow: {isHead ? '0 0 12px rgb(var(--plexamp-glow, 229 160 13) / 0.9)' : 'none'};
					transform: {isHead ? `scaleY(${(1.06 + liveBeatBoost * 0.28).toFixed(2)})` : 'scaleY(1)'};
				"
			></div>
		{/each}
	</div>
</div>

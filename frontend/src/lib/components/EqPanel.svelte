<script lang="ts">
	import { eqStore } from '$lib/stores/eq.svelte';
	import {
		playbackSettings,
		CROSSFADE_OPTIONS,
		PLAYBACK_RATES,
		PRECACHE_OPTIONS,
		VISUALIZER_MODES
	} from '$lib/stores/playbackSettings.svelte';
	import { isAudioEngineSupported } from '$lib/player/audioElement';
	import { playerStore } from '$lib/stores/player.svelte';
	import {
		EQ_FREQUENCY_LABELS,
		EQ_BAND_COUNT,
		EQ_MIN_GAIN,
		EQ_MAX_GAIN,
		EQ_PRESET_NAMES,
		type EqPresetName
	} from '$lib/stores/eqPresets';
	import { X, RotateCcw, SlidersHorizontal, Sparkles } from 'lucide-svelte';
	import { fly } from 'svelte/transition';

	let { open = $bindable(), onclose }: { open: boolean; onclose: () => void } = $props();

	let activeTab = $state<'eq' | 'fx'>('eq');

	const isYouTube = $derived(playerStore.nowPlaying?.sourceType === 'youtube');
	const isEqUnsupported = !isAudioEngineSupported();
	const isEqDisabled = $derived(isYouTube || isEqUnsupported);

	const TRACK_HEIGHT = 156;
	const GAIN_RANGE = EQ_MAX_GAIN - EQ_MIN_GAIN;
	const DB_TICKS = [12, 6, 0, -6, -12];

	let draggingIndex = $state<number | null>(null);
	let trackRefs: HTMLDivElement[] = [];

	function gainToY(gain: number): number {
		return ((EQ_MAX_GAIN - gain) / GAIN_RANGE) * TRACK_HEIGHT;
	}

	function yToGain(y: number): number {
		const clamped = Math.max(0, Math.min(TRACK_HEIGHT, y));
		const raw = EQ_MAX_GAIN - (clamped / TRACK_HEIGHT) * GAIN_RANGE;
		return Math.round(raw * 2) / 2;
	}

	function barStyle(gain: number): { top: string; height: string } {
		const center = gainToY(0);
		const pos = gainToY(gain);
		if (gain >= 0) {
			return { top: `${pos}px`, height: `${center - pos}px` };
		}
		return { top: `${center}px`, height: `${pos - center}px` };
	}

	/** Smooth cubic spline path across all 10 EQ band nodes (Plexamp-style graphic curve). */
	const eqCurvePath = $derived.by(() => {
		const pts = eqStore.gains.map((g, i) => ({
			x: ((i + 0.5) / EQ_BAND_COUNT) * 100,
			y: (gainToY(g) / TRACK_HEIGHT) * 100
		}));
		if (pts.length < 2) return '';
		let d = `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`;
		for (let i = 0; i < pts.length - 1; i++) {
			const p0 = pts[Math.max(0, i - 1)];
			const p1 = pts[i];
			const p2 = pts[i + 1];
			const p3 = pts[Math.min(pts.length - 1, i + 2)];
			const cp1x = p1.x + (p2.x - p0.x) / 6;
			const cp1y = p1.y + (p2.y - p0.y) / 6;
			const cp2x = p2.x - (p3.x - p1.x) / 6;
			const cp2y = p2.y - (p3.y - p1.y) / 6;
			d += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
		}
		return d;
	});

	function handlePointerDown(index: number, e: PointerEvent): void {
		if (isEqDisabled || !eqStore.enabled) return;
		e.preventDefault();
		draggingIndex = index;
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
		updateGainFromPointer(index, e);
	}

	function handlePointerMove(index: number, e: PointerEvent): void {
		if (draggingIndex !== index) return;
		updateGainFromPointer(index, e);
	}

	function handlePointerUp(): void {
		draggingIndex = null;
	}

	function updateGainFromPointer(index: number, e: PointerEvent): void {
		const track = trackRefs[index];
		if (!track) return;
		const rect = track.getBoundingClientRect();
		const y = e.clientY - rect.top;
		eqStore.setBandGain(index, yToGain(y));
	}

	function handlePresetChange(e: Event): void {
		const value = (e.target as HTMLSelectElement).value;
		if (value) {
			eqStore.applyPreset(value as EqPresetName);
		}
	}

	function handleClose(): void {
		open = false;
		onclose();
	}

	function handleKeydown(e: KeyboardEvent): void {
		if (open && e.key === 'Escape') {
			handleClose();
		}
	}

	function handleSliderKeydown(index: number, e: KeyboardEvent): void {
		if (isEqDisabled || !eqStore.enabled) return;
		const current = eqStore.gains[index];
		let next: number | null = null;
		switch (e.key) {
			case 'ArrowUp':
			case 'ArrowRight':
				next = Math.min(EQ_MAX_GAIN, current + 0.5);
				break;
			case 'ArrowDown':
			case 'ArrowLeft':
				next = Math.max(EQ_MIN_GAIN, current - 0.5);
				break;
			case 'PageUp':
				next = Math.min(EQ_MAX_GAIN, current + 2);
				break;
			case 'PageDown':
				next = Math.max(EQ_MIN_GAIN, current - 2);
				break;
			case 'Home':
				next = EQ_MAX_GAIN;
				break;
			case 'End':
				next = EQ_MIN_GAIN;
				break;
			case '0':
				next = 0;
				break;
			default:
				return;
		}
		e.preventDefault();
		e.stopPropagation();
		eqStore.setBandGain(index, Math.round(next * 2) / 2);
	}
</script>

<svelte:window onkeydown={handleKeydown} />

{#if open}
	<button
		type="button"
		class="fixed inset-0 z-[65] bg-black/25 backdrop-blur-[2px]"
		onclick={handleClose}
		aria-label="Close equalizer"
		tabindex="-1"
	></button>

	<div
		class="fixed right-4 z-[70] w-[30rem] max-w-[calc(100vw-2rem)] max-h-[calc(100dvh-9rem)] overflow-y-auto
			   rounded-3xl border border-white/15 bg-base-200/95 shadow-[0_-12px_48px_rgba(0,0,0,0.6)] backdrop-blur-2xl"
		style="bottom: calc(var(--ms-bottom-nav-offset) + var(--ms-player-height) + 0.75rem);"
		role="dialog"
		aria-modal="true"
		aria-label="Equalizer and Audio Settings"
		transition:fly={{ y: 20, duration: 200 }}
	>
		<!-- Header & Tabs -->
		<div class="flex items-center justify-between border-b border-white/10 px-4 pt-3 pb-2.5">
			<div class="inline-flex rounded-full border border-white/10 bg-black/30 p-0.5" role="tablist">
				<button
					type="button"
					role="tab"
					aria-selected={activeTab === 'eq'}
					class="flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold transition-all {activeTab ===
					'eq'
						? 'bg-white/15 text-white shadow-sm'
						: 'text-white/60 hover:text-white'}"
					onclick={() => (activeTab = 'eq')}
				>
					<SlidersHorizontal class="h-3.5 w-3.5" />
					Equalizer
				</button>
				<button
					type="button"
					role="tab"
					aria-selected={activeTab === 'fx'}
					class="flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold transition-all {activeTab ===
					'fx'
						? 'bg-white/15 text-white shadow-sm'
						: 'text-white/60 hover:text-white'}"
					onclick={() => (activeTab = 'fx')}
				>
					<Sparkles class="h-3.5 w-3.5" />
					Audio FX
				</button>
			</div>

			<div class="flex items-center gap-2">
				{#if activeTab === 'eq'}
					<input
						type="checkbox"
						class="toggle toggle-accent toggle-sm"
						checked={eqStore.enabled && !isEqUnsupported}
						disabled={isEqDisabled}
						onchange={() => eqStore.toggleEq()}
						aria-label="Toggle equalizer"
					/>
				{/if}
				<button
					class="btn btn-ghost btn-xs btn-circle opacity-65 hover:opacity-100"
					onclick={handleClose}
					aria-label="Close equalizer"
				>
					<X class="h-3.5 w-3.5" />
				</button>
			</div>
		</div>

		{#if activeTab === 'eq'}
			{#if isEqUnsupported}
				<div class="mx-4 mt-3 rounded-xl bg-info/10 border border-info/20 px-3 py-2">
					<p class="text-xs text-info">
						EQ is disabled on iOS so audio keeps playing when your phone is locked
					</p>
				</div>
			{:else if isYouTube}
				<div class="mx-4 mt-3 rounded-xl bg-warning/10 border border-warning/20 px-3 py-2">
					<p class="text-xs text-warning">EQ is not available during YouTube playback</p>
				</div>
			{/if}

			<div class="flex items-center gap-2 px-4 pt-3 pb-2">
				<select
					class="select select-sm select-bordered flex-1 rounded-full text-xs bg-black/25 border-white/15"
					value={eqStore.activePreset ?? ''}
					onchange={handlePresetChange}
					disabled={isEqDisabled || !eqStore.enabled}
				>
					{#if eqStore.activePreset === null}
						<option value="" disabled>Custom</option>
					{/if}
					{#each EQ_PRESET_NAMES as name (name)}
						<option value={name}>{name}</option>
					{/each}
				</select>
				<div class="tooltip tooltip-left" data-tip="Reset to flat">
					<button
						class="btn btn-ghost btn-sm btn-circle"
						onclick={() => eqStore.resetToFlat()}
						disabled={isEqDisabled || !eqStore.enabled}
						aria-label="Reset equalizer to flat"
					>
						<RotateCcw class="h-3.5 w-3.5" />
					</button>
				</div>
			</div>

			<div
				class="px-4 pb-3 pt-1 transition-opacity duration-200"
				class:opacity-30={isEqDisabled || !eqStore.enabled}
				class:pointer-events-none={isEqDisabled || !eqStore.enabled}
			>
				<div class="flex">
					<div
						class="flex flex-col justify-between pr-2 select-none"
						style="height: {TRACK_HEIGHT}px;"
					>
						{#each DB_TICKS as tick (tick)}
							<span class="text-[9px] tabular-nums opacity-65 leading-none text-right w-5">
								{tick > 0 ? '+' : ''}{tick}
							</span>
						{/each}
					</div>

					<div class="relative flex flex-1 gap-0">
						<!-- Smooth Plexamp EQ curve overlay -->
						<svg
							class="pointer-events-none absolute inset-x-0 top-[18px] w-full overflow-visible"
							style="height: {TRACK_HEIGHT}px;"
							viewBox="0 0 100 100"
							preserveAspectRatio="none"
							aria-hidden="true"
						>
							<path
								d={eqCurvePath}
								fill="none"
								stroke="rgb(var(--plexamp-accent, 56 189 248) / 0.55)"
								stroke-width="1.6"
								vector-effect="non-scaling-stroke"
							/>
						</svg>

						{#each { length: EQ_BAND_COUNT } as _, i (i)}
							<div class="flex flex-col items-center flex-1 min-w-6">
								<span
									class="text-[10px] tabular-nums font-semibold mb-1.5 select-none h-3 leading-none"
									style="color: rgb(var(--plexamp-accent, 56 189 248) / {Math.min(
										1,
										0.55 + (Math.abs(eqStore.gains[i]) / EQ_MAX_GAIN) * 0.45
									)})"
								>
									{eqStore.gains[i] > 0 ? '+' : ''}{eqStore.gains[i].toFixed(
										eqStore.gains[i] % 1 === 0 ? 0 : 1
									)}
								</span>

								<div
									class="relative w-full cursor-pointer touch-none rounded"
									style="height: {TRACK_HEIGHT}px;"
									bind:this={trackRefs[i]}
									onpointerdown={(e) => handlePointerDown(i, e)}
									onpointermove={(e) => handlePointerMove(i, e)}
									onpointerup={handlePointerUp}
									onpointercancel={handlePointerUp}
									onkeydown={(e) => handleSliderKeydown(i, e)}
									role="slider"
									tabindex={isEqDisabled || !eqStore.enabled ? -1 : 0}
									aria-label="{EQ_FREQUENCY_LABELS[i]} Hz"
									aria-valuemin={EQ_MIN_GAIN}
									aria-valuemax={EQ_MAX_GAIN}
									aria-valuenow={eqStore.gains[i]}
									aria-valuetext="{eqStore.gains[i]} dB"
								>
									<div
										class="absolute left-1/2 -translate-x-1/2 w-0.75 h-full rounded-full bg-white/10"
									></div>

									<div
										class="absolute left-0 right-0 h-px bg-white/15"
										style="top: {gainToY(0)}px;"
									></div>

									<div
										class="absolute left-1/2 -translate-x-1/2 w-1.75 rounded-full transition-[height,top] duration-75"
										style="top: {barStyle(eqStore.gains[i]).top}; height: {barStyle(
											eqStore.gains[i]
										).height}; background: rgb(var(--plexamp-accent, 56 189 248) / 0.72);"
									></div>

									<div
										class="absolute left-1/2 -translate-x-1/2 w-3.5 h-3.5 rounded-full
											   border-2 transition-transform duration-75
											   {draggingIndex === i ? 'scale-125' : 'hover:scale-110'}"
										style="top: {gainToY(eqStore.gains[i]) - 7}px;
											   background: rgb(var(--plexamp-accent, 56 189 248));
											   border-color: rgb(255 255 255 / 0.6);
											   box-shadow: 0 0 10px rgb(var(--plexamp-glow, 56 189 248) / 0.55);"
									></div>
								</div>

								<span class="text-[9px] opacity-65 mt-1.5 select-none"
									>{EQ_FREQUENCY_LABELS[i]}</span
								>
							</div>
						{/each}
					</div>
				</div>
			</div>

			<!-- Preamp + Limiter row (classic Plexamp audiophile controls) -->
			<div class="border-t border-white/10 px-4 py-3 space-y-2.5">
				<div class="flex items-center gap-3">
					<span class="w-16 text-[11px] font-semibold uppercase tracking-wider opacity-70"
						>Preamp</span
					>
					<input
						type="range"
						class="range range-xs flex-1"
						min="-12"
						max="12"
						step="0.5"
						disabled={isEqDisabled}
						value={playbackSettings.preampDb}
						oninput={(e) =>
							playbackSettings.setPreampDb(Number((e.target as HTMLInputElement).value))}
						aria-label="Preamp gain"
					/>
					<span class="w-12 text-right text-xs font-mono tabular-nums opacity-80">
						{playbackSettings.preampDb > 0 ? '+' : ''}{playbackSettings.preampDb.toFixed(1)} dB
					</span>
				</div>
				<label class="flex cursor-pointer items-center justify-between text-xs">
					<div>
						<span class="font-medium">Soft Limiter</span>
						<span class="ml-1.5 text-[11px] opacity-60">Prevents clipping when boosting EQ</span>
					</div>
					<input
						type="checkbox"
						class="toggle toggle-accent toggle-xs"
						disabled={isEqDisabled}
						checked={playbackSettings.limiterEnabled}
						onchange={(e) =>
							playbackSettings.setLimiterEnabled((e.target as HTMLInputElement).checked)}
					/>
				</label>
			</div>
		{:else}
			<!-- Plexamp Audio FX & Experience Settings -->
			<div class="space-y-4 p-4">
				<!-- Sweet Fades / Crossfade -->
				<div class="space-y-2">
					<div class="flex items-center justify-between">
						<span class="text-xs font-semibold uppercase tracking-wider opacity-75">
							Sweet Fades / Crossfade
						</span>
						<span class="text-xs font-mono opacity-70">
							{playbackSettings.crossfadeSeconds === 0
								? 'Off'
								: `${playbackSettings.crossfadeSeconds}s`}
						</span>
					</div>
					<div class="flex flex-wrap gap-1.5">
						{#each CROSSFADE_OPTIONS as sec (sec)}
							<button
								type="button"
								class="btn btn-xs rounded-full {playbackSettings.crossfadeSeconds === sec
									? 'btn-accent'
									: 'btn-ghost border border-white/10'}"
								onclick={() => playbackSettings.setCrossfadeSeconds(sec)}
							>
								{sec === 0 ? 'Off' : `${sec}s`}
							</button>
						{/each}
					</div>
				</div>

				<!-- Playback Speed -->
				<div class="space-y-2">
					<div class="flex items-center justify-between">
						<span class="text-xs font-semibold uppercase tracking-wider opacity-75">
							Playback Speed
						</span>
						<span class="text-xs font-mono opacity-70">{playbackSettings.playbackRate}x</span>
					</div>
					<div class="flex flex-wrap gap-1.5">
						{#each PLAYBACK_RATES as rate (rate)}
							<button
								type="button"
								class="btn btn-xs rounded-full {playbackSettings.playbackRate === rate
									? 'btn-accent'
									: 'btn-ghost border border-white/10'}"
								onclick={() => playbackSettings.setPlaybackRate(rate)}
							>
								{rate}x
							</button>
						{/each}
					</div>
				</div>

				<!-- Pre-Cache Ahead (Plexamp Pro Cellular/WiFi Caching) -->
				<div class="space-y-2">
					<div class="flex items-center justify-between">
						<span class="text-xs font-semibold uppercase tracking-wider opacity-75">
							Pre-Cache Ahead
						</span>
						<span class="text-xs font-mono opacity-70">
							{playbackSettings.preCacheAhead === 0
								? 'Off'
								: `Next ${playbackSettings.preCacheAhead} tracks`}
						</span>
					</div>
					<div class="flex flex-wrap gap-1.5">
						{#each PRECACHE_OPTIONS as count (count)}
							<button
								type="button"
								class="btn btn-xs rounded-full {playbackSettings.preCacheAhead === count
									? 'btn-accent'
									: 'btn-ghost border border-white/10'}"
								onclick={() => playbackSettings.setPreCacheAhead(count)}
							>
								{count === 0 ? 'Off' : `${count} tracks`}
							</button>
						{/each}
					</div>
				</div>

				<!-- Visualizer Mode -->
				<div class="space-y-2">
					<span class="text-xs font-semibold uppercase tracking-wider opacity-75">
						Visualizer
					</span>
					<div class="flex flex-wrap gap-1.5">
						{#each VISUALIZER_MODES as viz (viz.id)}
							<button
								type="button"
								class="btn btn-xs rounded-full {playbackSettings.visualizerMode === viz.id
									? 'btn-accent'
									: 'btn-ghost border border-white/10'}"
								onclick={() => playbackSettings.setVisualizerMode(viz.id)}
							>
								{viz.label}
							</button>
						{/each}
					</div>
				</div>

				<!-- Toggles -->
				<div class="space-y-2.5 border-t border-white/10 pt-3">
					<label class="flex cursor-pointer items-center justify-between text-xs">
						<div>
							<span class="font-medium">Loudness Leveling</span>
							<p class="text-[11px] opacity-60">
								Match perceived volume across quiet &amp; loud tracks
							</p>
						</div>
						<input
							type="checkbox"
							class="toggle toggle-accent toggle-xs"
							disabled={isEqDisabled}
							checked={playbackSettings.loudnessLeveling}
							onchange={(e) =>
								playbackSettings.setLoudnessLeveling((e.target as HTMLInputElement).checked)}
						/>
					</label>

					<label class="flex cursor-pointer items-center justify-between text-xs">
						<div>
							<span class="font-medium">Mono Downmix</span>
							<p class="text-[11px] opacity-60">Sum L+R channels for single-earbud listening</p>
						</div>
						<input
							type="checkbox"
							class="toggle toggle-accent toggle-xs"
							disabled={isEqDisabled}
							checked={playbackSettings.monoDownmix}
							onchange={(e) =>
								playbackSettings.setMonoDownmix((e.target as HTMLInputElement).checked)}
						/>
					</label>

					<div class="flex items-center gap-3 pt-0.5">
						<span class="w-16 text-[11px] font-semibold uppercase tracking-wider opacity-70"
							>Balance</span
						>
						<span class="text-[10px] opacity-55">L</span>
						<input
							type="range"
							class="range range-xs flex-1"
							min="-1"
							max="1"
							step="0.05"
							disabled={isEqDisabled}
							value={playbackSettings.balance}
							oninput={(e) =>
								playbackSettings.setBalance(Number((e.target as HTMLInputElement).value))}
							aria-label="Stereo balance"
						/>
						<span class="text-[10px] opacity-55">R</span>
						<button
							type="button"
							class="w-10 text-right text-[11px] font-mono tabular-nums opacity-75 hover:opacity-100"
							onclick={() => playbackSettings.setBalance(0)}
							title="Center balance"
						>
							{playbackSettings.balance === 0
								? 'C'
								: playbackSettings.balance < 0
									? `L${Math.round(Math.abs(playbackSettings.balance) * 100)}`
									: `R${Math.round(playbackSettings.balance * 100)}`}
						</button>
					</div>

					<label class="flex cursor-pointer items-center justify-between text-xs">
						<div>
							<span class="font-medium">Preserve Pitch</span>
							<p class="text-[11px] opacity-60">Keep musical pitch when changing playback speed</p>
						</div>
						<input
							type="checkbox"
							class="toggle toggle-accent toggle-xs"
							checked={playbackSettings.preservePitch}
							onchange={(e) =>
								playbackSettings.setPreservePitch((e.target as HTMLInputElement).checked)}
						/>
					</label>

					<label class="flex cursor-pointer items-center justify-between text-xs">
						<div>
							<span class="font-medium">UltraBlur Album Theming</span>
							<p class="text-[11px] opacity-60">Tint player and ambient glow from album artwork</p>
						</div>
						<input
							type="checkbox"
							class="toggle toggle-accent toggle-xs"
							checked={playbackSettings.ultraBlurEnabled}
							onchange={(e) =>
								playbackSettings.setUltraBlurEnabled((e.target as HTMLInputElement).checked)}
						/>
					</label>

					<label class="flex cursor-pointer items-center justify-between text-xs">
						<div>
							<span class="font-medium">Smooth Play/Pause Ramps</span>
							<p class="text-[11px] opacity-60">Gentle micro-fades to eliminate audio clicks</p>
						</div>
						<input
							type="checkbox"
							class="toggle toggle-accent toggle-xs"
							checked={playbackSettings.smoothFades}
							onchange={(e) =>
								playbackSettings.setSmoothFades((e.target as HTMLInputElement).checked)}
						/>
					</label>
				</div>
			</div>
		{/if}
	</div>
{/if}

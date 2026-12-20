<script lang="ts">
	import { onDestroy } from 'svelte';
	import { tryGetAudioEngine } from '$lib/player/audioElement';
	import { albumTheme } from '$lib/stores/albumTheme.svelte';
	import type { VisualizerMode } from '$lib/stores/playbackSettings.svelte';

	interface Props {
		mode: VisualizerMode;
		isPlaying: boolean;
		class?: string;
	}

	let { mode, isPlaying, class: className = '' }: Props = $props();

	let canvasEl = $state<HTMLCanvasElement | null>(null);
	let rafId: number | null = null;
	let phase = 0;

	function stopLoop(): void {
		if (rafId !== null) {
			cancelAnimationFrame(rafId);
			rafId = null;
		}
	}

	$effect(() => {
		stopLoop();
		const canvas = canvasEl;
		if (!canvas || mode === 'off') return;
		if (
			typeof window !== 'undefined' &&
			window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
		) {
			return;
		}

		const ctx = canvas.getContext('2d');
		if (!ctx) return;

		const freqBuf = new Uint8Array(new ArrayBuffer(128));
		const waveBuf = new Uint8Array(new ArrayBuffer(128));

		const draw = () => {
			const dpr = Math.min(window.devicePixelRatio || 1, 2);
			const rect = canvas.getBoundingClientRect();
			const w = Math.max(1, Math.floor(rect.width));
			const h = Math.max(1, Math.floor(rect.height));
			if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
				canvas.width = Math.floor(w * dpr);
				canvas.height = Math.floor(h * dpr);
			}
			ctx.save();
			ctx.scale(dpr, dpr);
			ctx.clearRect(0, 0, w, h);

			const engine = tryGetAudioEngine();
			const hasRealFreq = isPlaying && engine ? engine.getFrequencyData(freqBuf) : false;
			const hasRealWave = isPlaying && engine ? engine.getWaveformData(waveBuf) : false;

			// Detect if analyser returned all zeros (e.g., CORS/idle/iOS) so we gracefully animate gently when playing
			let maxFreq = 0;
			if (hasRealFreq) {
				for (let i = 0; i < 64; i++) if (freqBuf[i] > maxFreq) maxFreq = freqBuf[i];
			}
			const useReal = hasRealFreq && maxFreq > 2;
			phase += isPlaying ? 0.055 : 0.012;

			const accentHex = albumTheme.palette.accentHex;
			const secondaryHex = albumTheme.palette.secondaryHex;

			if (mode === 'bars') {
				const barCount = Math.min(48, Math.max(20, Math.floor(w / 9)));
				const gap = 3;
				const barW = Math.max(2, (w - gap * (barCount - 1)) / barCount);
				const grad = ctx.createLinearGradient(0, h, 0, 0);
				grad.addColorStop(0, secondaryHex);
				grad.addColorStop(1, accentHex);
				ctx.fillStyle = grad;

				for (let i = 0; i < barCount; i++) {
					let norm: number;
					if (useReal) {
						const bin = Math.min(freqBuf.length - 1, Math.floor((i / barCount) * 72));
						norm = freqBuf[bin] / 255;
					} else if (isPlaying) {
						const sym = Math.abs(i - barCount / 2) / (barCount / 2);
						norm =
							(0.22 +
								0.42 * Math.abs(Math.sin(phase * 1.4 + i * 0.34)) +
								0.22 * Math.abs(Math.cos(phase * 0.9 - i * 0.21))) *
							(1 - sym * 0.45);
					} else {
						norm = 0.08;
					}
					const bh = Math.max(3, norm * h * 0.92);
					const x = i * (barW + gap);
					const y = h - bh;
					ctx.globalAlpha = isPlaying ? 0.82 : 0.25;
					ctx.beginPath();
					ctx.roundRect(x, y, barW, bh, 999);
					ctx.fill();
				}
			} else if (mode === 'wave') {
				const grad = ctx.createLinearGradient(0, 0, w, 0);
				grad.addColorStop(0, secondaryHex);
				grad.addColorStop(0.5, accentHex);
				grad.addColorStop(1, secondaryHex);
				ctx.strokeStyle = grad;
				ctx.lineWidth = 2.5;
				ctx.globalAlpha = isPlaying ? 0.9 : 0.3;
				ctx.beginPath();

				const samples = 64;
				for (let i = 0; i < samples; i++) {
					const x = (i / (samples - 1)) * w;
					let offset = 0;
					if (useReal && hasRealWave) {
						const idx = Math.floor((i / samples) * waveBuf.length);
						offset = ((waveBuf[idx] - 128) / 128) * (h * 0.44);
					} else if (isPlaying) {
						const env = Math.sin((i / (samples - 1)) * Math.PI);
						offset =
							(Math.sin(phase * 2.1 + i * 0.28) * 0.6 + Math.sin(phase * 1.3 - i * 0.47) * 0.4) *
							(h * 0.36) *
							env;
					}
					const y = h / 2 + offset;
					if (i === 0) ctx.moveTo(x, y);
					else ctx.lineTo(x, y);
				}
				ctx.stroke();
			} else if (mode === 'pulse') {
				let energy = 0.12;
				if (useReal) {
					let sum = 0;
					for (let i = 0; i < 16; i++) sum += freqBuf[i];
					energy = sum / (16 * 255);
				} else if (isPlaying) {
					energy = 0.35 + 0.25 * Math.sin(phase * 1.8) + 0.15 * Math.cos(phase * 3.1);
				}
				const cx = w / 2;
				const cy = h / 2;
				const baseR = Math.min(w, h) * (0.24 + energy * 0.22);
				const grad = ctx.createRadialGradient(cx, cy, baseR * 0.1, cx, cy, baseR);
				grad.addColorStop(0, accentHex);
				grad.addColorStop(0.55, secondaryHex);
				grad.addColorStop(1, 'transparent');
				ctx.globalAlpha = isPlaying ? 0.55 : 0.18;
				ctx.fillStyle = grad;
				ctx.beginPath();
				ctx.arc(cx, cy, baseR, 0, Math.PI * 2);
				ctx.fill();
			}

			ctx.restore();
			rafId = requestAnimationFrame(draw);
		};

		rafId = requestAnimationFrame(draw);
		return () => stopLoop();
	});

	onDestroy(stopLoop);
</script>

{#if mode !== 'off'}
	<canvas
		bind:this={canvasEl}
		class="pointer-events-none block w-full h-full {className}"
		aria-hidden="true"
	></canvas>
{/if}

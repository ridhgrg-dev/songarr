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
			} else if (mode === 'radial') {
				// Plexamp Pro Circular Halo Spectrum
				const cx = w / 2;
				const cy = h / 2;
				const innerR = Math.min(w, h) * 0.33;
				const maxLen = Math.min(w, h) * 0.15;
				const spokes = 64;
				ctx.lineCap = 'round';
				ctx.lineWidth = 2.5;
				for (let i = 0; i < spokes; i++) {
					const angle = (i / spokes) * Math.PI * 2 - Math.PI / 2;
					let norm: number;
					if (useReal) {
						const bin = Math.min(freqBuf.length - 1, Math.floor((i / spokes) * 72));
						norm = freqBuf[bin] / 255;
					} else if (isPlaying) {
						norm =
							0.25 +
							0.45 * Math.abs(Math.sin(phase * 1.5 + i * 0.24)) +
							0.25 * Math.abs(Math.cos(phase * 0.9 - i * 0.37));
					} else {
						norm = 0.08;
					}
					const len = Math.max(4, norm * maxLen);
					ctx.strokeStyle = i % 2 === 0 ? accentHex : secondaryHex;
					ctx.globalAlpha = isPlaying ? 0.45 + norm * 0.5 : 0.2;
					ctx.beginPath();
					ctx.moveTo(cx + Math.cos(angle) * innerR, cy + Math.sin(angle) * innerR);
					ctx.lineTo(cx + Math.cos(angle) * (innerR + len), cy + Math.sin(angle) * (innerR + len));
					ctx.stroke();
				}
			} else if (mode === 'aurora') {
				// Plexamp Pro Beat-Reactive Liquid Aurora
				let bass = 0.18;
				let treble = 0.15;
				if (useReal) {
					let bSum = 0;
					let tSum = 0;
					for (let i = 0; i < 12; i++) bSum += freqBuf[i];
					for (let i = 32; i < 64; i++) tSum += freqBuf[i];
					bass = bSum / (12 * 255);
					treble = tSum / (32 * 255);
				} else if (isPlaying) {
					bass = 0.38 + 0.28 * Math.sin(phase * 1.4);
					treble = 0.32 + 0.24 * Math.cos(phase * 2.1);
				}
				const ribbons = 3;
				for (let r = 0; r < ribbons; r++) {
					ctx.beginPath();
					const baseY = h * (0.35 + r * 0.18);
					for (let x = 0; x <= w; x += Math.max(8, Math.floor(w / 48))) {
						const t = x / w;
						const y =
							baseY +
							Math.sin(t * Math.PI * (2.5 + r) + phase * (1.2 + r * 0.3)) *
								(h * (0.14 + bass * 0.2)) +
							Math.cos(t * Math.PI * 5 - phase * 1.6) * (h * (0.05 + treble * 0.1));
						if (x === 0) ctx.moveTo(x, y);
						else ctx.lineTo(x, y);
					}
					ctx.lineTo(w, h);
					ctx.lineTo(0, h);
					ctx.closePath();
					const grad = ctx.createLinearGradient(0, baseY - h * 0.2, 0, h);
					grad.addColorStop(0, r % 2 === 0 ? accentHex : secondaryHex);
					grad.addColorStop(1, 'transparent');
					ctx.globalAlpha = isPlaying ? 0.22 + bass * 0.22 : 0.08;
					ctx.fillStyle = grad;
					ctx.fill();
				}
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

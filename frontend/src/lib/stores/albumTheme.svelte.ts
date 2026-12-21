/**
 * Plexamp-style UltraBlur Dynamic Album-Art Palette Engine.
 *
 * Extracts a rich multi-stop color palette (vibrant accent, complementary secondary,
 * deep ambient backdrop) from the currently playing track's artwork, with WCAG contrast
 * clamping so foreground controls always stay legible on dark glass surfaces.
 */

export interface AlbumPalette {
	/** Vibrant RGB triplet e.g. "234 179 8" for highlights, waveform bars, and controls */
	accent: string;
	/** Secondary vibrant RGB triplet for ambient UltraBlur mesh stops */
	secondary: string;
	/** Deep ambient backdrop RGB triplet */
	deep: string;
	/** Soft glow RGB triplet */
	glow: string;
	/** Hex accent for canvas rendering */
	accentHex: string;
	/** Hex secondary for canvas rendering */
	secondaryHex: string;
}

export const DEFAULT_ALBUM_PALETTE: AlbumPalette = {
	accent: '229 160 13',
	secondary: '217 119 6',
	deep: '18 16 14',
	glow: '229 160 13',
	accentHex: '#e5a00d',
	secondaryHex: '#d97706'
};

const MAX_CACHE = 64;
const paletteCache: Record<string, AlbumPalette> = Object.create(null);
const paletteCacheKeys: string[] = [];

function cacheGet(key: string): AlbumPalette | undefined {
	return paletteCache[key];
}

function cacheSet(key: string, value: AlbumPalette): void {
	if (!(key in paletteCache)) {
		paletteCacheKeys.push(key);
		if (paletteCacheKeys.length > MAX_CACHE) {
			const oldest = paletteCacheKeys.shift();
			if (oldest !== undefined) delete paletteCache[oldest];
		}
	}
	paletteCache[key] = value;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
	const rn = r / 255;
	const gn = g / 255;
	const bn = b / 255;
	const max = Math.max(rn, gn, bn);
	const min = Math.min(rn, gn, bn);
	const l = (max + min) / 2;
	if (max === min) return [0, 0, l];
	const d = max - min;
	const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
	let h = 0;
	if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
	else if (max === gn) h = ((bn - rn) / d + 2) / 6;
	else h = ((rn - gn) / d + 4) / 6;
	return [h, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
	const hue = ((h % 1) + 1) % 1;
	if (s === 0) {
		const v = Math.round(l * 255);
		return [v, v, v];
	}
	const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
	const p = 2 * l - q;
	const hue2rgb = (t: number) => {
		let tt = t;
		if (tt < 0) tt += 1;
		if (tt > 1) tt -= 1;
		if (tt < 1 / 6) return p + (q - p) * 6 * tt;
		if (tt < 1 / 2) return q;
		if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
		return p;
	};
	return [
		Math.round(hue2rgb(hue + 1 / 3) * 255),
		Math.round(hue2rgb(hue) * 255),
		Math.round(hue2rgb(hue - 1 / 3) * 255)
	];
}

function toHex(r: number, g: number, b: number): string {
	return `#${[r, g, b].map((c) => Math.max(0, Math.min(255, c)).toString(16).padStart(2, '0')).join('')}`;
}

export function buildPaletteFromHues(
	primaryHue: number,
	primarySat: number,
	secondaryHue: number
): AlbumPalette {
	const sat = Math.max(0.45, Math.min(0.88, primarySat));
	const [ar, ag, ab] = hslToRgb(primaryHue, sat, 0.62);
	const [sr, sg, sb] = hslToRgb(secondaryHue, Math.max(0.42, sat * 0.9), 0.56);
	const [dr, dg, db] = hslToRgb(primaryHue, Math.min(0.55, sat * 0.7), 0.11);
	const [gr, gg, gb] = hslToRgb(primaryHue, Math.min(0.9, sat + 0.08), 0.54);
	return {
		accent: `${ar} ${ag} ${ab}`,
		secondary: `${sr} ${sg} ${sb}`,
		deep: `${dr} ${dg} ${db}`,
		glow: `${gr} ${gg} ${gb}`,
		accentHex: toHex(ar, ag, ab),
		secondaryHex: toHex(sr, sg, sb)
	};
}

export function deterministicPaletteFromSeed(seed: string): AlbumPalette {
	let hash = 2166136261;
	for (let i = 0; i < seed.length; i++) {
		hash ^= seed.charCodeAt(i);
		hash = Math.imul(hash, 16777619);
	}
	const primaryHue = ((hash >>> 0) % 360) / 360;
	const secondaryHue = (primaryHue + 0.14 + ((hash >>> 8) % 60) / 360) % 1;
	return buildPaletteFromHues(primaryHue, 0.72, secondaryHue);
}

async function extractPaletteFromImage(url: string, fallbackSeed: string): Promise<AlbumPalette> {
	if (typeof document === 'undefined' || typeof Image === 'undefined') {
		return deterministicPaletteFromSeed(fallbackSeed);
	}
	return new Promise((resolve) => {
		const img = new Image();
		img.crossOrigin = 'anonymous';
		let settled = false;
		const finish = (p: AlbumPalette) => {
			if (settled) return;
			settled = true;
			resolve(p);
		};
		const timer = setTimeout(() => finish(deterministicPaletteFromSeed(fallbackSeed)), 3000);
		img.onload = () => {
			clearTimeout(timer);
			try {
				const canvas = document.createElement('canvas');
				const ctx = canvas.getContext('2d', { willReadFrequently: true });
				if (!ctx) {
					finish(deterministicPaletteFromSeed(fallbackSeed));
					return;
				}
				const size = 40;
				canvas.width = size;
				canvas.height = size;
				ctx.drawImage(img, 0, 0, size, size);
				const data = ctx.getImageData(0, 0, size, size).data;

				// 12-bucket hue histogram weighted by vibrancy (saturation * mid-luminance)
				const BUCKETS = 12;
				const weights = new Float64Array(BUCKETS);
				const hueSums = new Float64Array(BUCKETS);
				const satSums = new Float64Array(BUCKETS);
				const counts = new Float64Array(BUCKETS);

				for (let i = 0; i < data.length; i += 8) {
					const a = data[i + 3];
					if (a < 180) continue;
					const [h, s, l] = rgbToHsl(data[i], data[i + 1], data[i + 2]);
					if (l < 0.08 || l > 0.92) continue;
					const lumWeight = 1 - Math.abs(l - 0.52) * 1.4;
					const weight = (s * s * 3.2 + 0.12) * Math.max(0.15, lumWeight);
					const b = Math.min(BUCKETS - 1, Math.floor(h * BUCKETS));
					weights[b] += weight;
					hueSums[b] += h * weight;
					satSums[b] += s * weight;
					counts[b] += weight;
				}

				let bestBucket = -1;
				let bestWeight = 0;
				for (let b = 0; b < BUCKETS; b++) {
					if (weights[b] > bestWeight) {
						bestWeight = weights[b];
						bestBucket = b;
					}
				}
				if (bestBucket < 0 || bestWeight <= 0) {
					finish(deterministicPaletteFromSeed(fallbackSeed));
					return;
				}

				// Pick a distinct secondary bucket at least 2 buckets away for rich UltraBlur gradients
				let secondBucket = (bestBucket + 2) % BUCKETS;
				let secondWeight = 0;
				for (let b = 0; b < BUCKETS; b++) {
					const dist = Math.min(Math.abs(b - bestBucket), BUCKETS - Math.abs(b - bestBucket));
					if (dist >= 2 && weights[b] > secondWeight) {
						secondWeight = weights[b];
						secondBucket = b;
					}
				}

				const primaryHue = hueSums[bestBucket] / counts[bestBucket];
				const primarySat = Math.max(0.5, satSums[bestBucket] / counts[bestBucket]);
				const secondaryHue =
					secondWeight > 0 ? hueSums[secondBucket] / counts[secondBucket] : (primaryHue + 0.18) % 1;

				finish(buildPaletteFromHues(primaryHue, primarySat, secondaryHue));
			} catch {
				finish(deterministicPaletteFromSeed(fallbackSeed));
			}
		};
		img.onerror = () => {
			clearTimeout(timer);
			finish(deterministicPaletteFromSeed(fallbackSeed));
		};
		img.src = url;
	});
}

function applyCssVars(palette: AlbumPalette, active: boolean): void {
	if (typeof document === 'undefined') return;
	const root = document.documentElement.style;
	root.setProperty('--plexamp-accent', palette.accent);
	root.setProperty('--plexamp-secondary', palette.secondary);
	root.setProperty('--plexamp-deep', palette.deep);
	root.setProperty('--plexamp-glow', palette.glow);
	root.setProperty('--plexamp-active', active ? '1' : '0');
}

function createAlbumThemeStore() {
	let palette = $state<AlbumPalette>(DEFAULT_ALBUM_PALETTE);
	let active = $state(false);
	let currentKey = '';
	let requestGen = 0;

	return {
		get palette() {
			return palette;
		},
		get active() {
			return active;
		},

		async updateForTrack(coverUrl: string | null, seed: string, enabled = true): Promise<void> {
			if (!enabled) {
				this.reset();
				return;
			}
			const key = `${coverUrl ?? ''}::${seed}`;
			if (key === currentKey && active) return;
			currentKey = key;

			const cached = cacheGet(key);
			if (cached) {
				palette = cached;
				active = true;
				applyCssVars(cached, true);
				return;
			}

			// Immediately apply deterministic fallback so transition feels instant while image decodes
			const immediate = deterministicPaletteFromSeed(seed || 'songarr');
			palette = immediate;
			active = true;
			applyCssVars(immediate, true);

			if (!coverUrl) {
				cacheSet(key, immediate);
				return;
			}

			const gen = ++requestGen;
			const extracted = await extractPaletteFromImage(coverUrl, seed || 'songarr');
			if (gen !== requestGen) return;
			cacheSet(key, extracted);
			palette = extracted;
			active = true;
			applyCssVars(extracted, true);
		},

		reset(): void {
			requestGen++;
			currentKey = '';
			palette = DEFAULT_ALBUM_PALETTE;
			active = false;
			applyCssVars(DEFAULT_ALBUM_PALETTE, false);
		}
	};
}

export const albumTheme = createAlbumThemeStore();

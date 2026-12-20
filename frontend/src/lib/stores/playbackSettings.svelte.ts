import { tryGetAudioEngine } from '$lib/player/audioElement';

export type VisualizerMode = 'off' | 'bars' | 'wave' | 'pulse';

export const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;
export const CROSSFADE_OPTIONS = [0, 2, 4, 6, 8, 12] as const;
export const VISUALIZER_MODES: readonly { id: VisualizerMode; label: string }[] = [
	{ id: 'off', label: 'Off' },
	{ id: 'bars', label: 'Spectrum' },
	{ id: 'wave', label: 'Wave' },
	{ id: 'pulse', label: 'Orb' }
];

const STORAGE_KEY = 'songarr_playback_settings_v1';

interface StoredPlaybackSettings {
	preampDb: number;
	limiterEnabled: boolean;
	crossfadeSeconds: number;
	smoothFades: boolean;
	playbackRate: number;
	visualizerMode: VisualizerMode;
	ultraBlurEnabled: boolean;
}

const DEFAULTS: StoredPlaybackSettings = {
	preampDb: 0,
	limiterEnabled: true,
	crossfadeSeconds: 0,
	smoothFades: true,
	playbackRate: 1,
	visualizerMode: 'bars',
	ultraBlurEnabled: true
};

function clampPreamp(v: number): number {
	return Math.max(-12, Math.min(12, Math.round(v * 2) / 2));
}

function loadSettings(): StoredPlaybackSettings {
	if (typeof window === 'undefined') return { ...DEFAULTS };
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		if (!raw) return { ...DEFAULTS };
		const parsed = JSON.parse(raw) as Partial<StoredPlaybackSettings>;
		const viz = parsed.visualizerMode;
		const validViz: VisualizerMode =
			viz === 'off' || viz === 'bars' || viz === 'wave' || viz === 'pulse'
				? viz
				: DEFAULTS.visualizerMode;
		const rate =
			typeof parsed.playbackRate === 'number' &&
			(PLAYBACK_RATES as readonly number[]).includes(parsed.playbackRate)
				? parsed.playbackRate
				: DEFAULTS.playbackRate;
		const xfade =
			typeof parsed.crossfadeSeconds === 'number' &&
			(CROSSFADE_OPTIONS as readonly number[]).includes(parsed.crossfadeSeconds)
				? parsed.crossfadeSeconds
				: DEFAULTS.crossfadeSeconds;
		return {
			preampDb:
				typeof parsed.preampDb === 'number' && Number.isFinite(parsed.preampDb)
					? clampPreamp(parsed.preampDb)
					: DEFAULTS.preampDb,
			limiterEnabled:
				typeof parsed.limiterEnabled === 'boolean'
					? parsed.limiterEnabled
					: DEFAULTS.limiterEnabled,
			crossfadeSeconds: xfade,
			smoothFades:
				typeof parsed.smoothFades === 'boolean' ? parsed.smoothFades : DEFAULTS.smoothFades,
			playbackRate: rate,
			visualizerMode: validViz,
			ultraBlurEnabled:
				typeof parsed.ultraBlurEnabled === 'boolean'
					? parsed.ultraBlurEnabled
					: DEFAULTS.ultraBlurEnabled
		};
	} catch {
		return { ...DEFAULTS };
	}
}

function createPlaybackSettingsStore() {
	const initial = loadSettings();
	let preampDb = $state(initial.preampDb);
	let limiterEnabled = $state(initial.limiterEnabled);
	let crossfadeSeconds = $state(initial.crossfadeSeconds);
	let smoothFades = $state(initial.smoothFades);
	let playbackRate = $state(initial.playbackRate);
	let visualizerMode = $state<VisualizerMode>(initial.visualizerMode);
	let ultraBlurEnabled = $state(initial.ultraBlurEnabled);

	function persist(): void {
		if (typeof window === 'undefined') return;
		try {
			const payload: StoredPlaybackSettings = {
				preampDb,
				limiterEnabled,
				crossfadeSeconds,
				smoothFades,
				playbackRate,
				visualizerMode,
				ultraBlurEnabled
			};
			localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
		} catch {
			// ignore storage quota errors
		}
	}

	function syncToEngine(): void {
		const engine = tryGetAudioEngine();
		if (!engine) return;
		engine.setPreampGain(preampDb);
		engine.setLimiterEnabled(limiterEnabled);
	}

	function applyRateToAudioElement(rate: number): void {
		if (typeof document === 'undefined') return;
		const audio = document.querySelector<HTMLAudioElement>('audio');
		if (audio) {
			audio.playbackRate = rate;
			if ('preservesPitch' in audio) {
				(audio as HTMLAudioElement & { preservesPitch: boolean }).preservesPitch = true;
			}
		}
	}

	syncToEngine();

	return {
		get preampDb() {
			return preampDb;
		},
		get limiterEnabled() {
			return limiterEnabled;
		},
		get crossfadeSeconds() {
			return crossfadeSeconds;
		},
		get smoothFades() {
			return smoothFades;
		},
		get playbackRate() {
			return playbackRate;
		},
		get visualizerMode() {
			return visualizerMode;
		},
		get ultraBlurEnabled() {
			return ultraBlurEnabled;
		},

		setPreampDb(dB: number): void {
			preampDb = clampPreamp(dB);
			syncToEngine();
			persist();
		},

		setLimiterEnabled(enabled: boolean): void {
			limiterEnabled = enabled;
			syncToEngine();
			persist();
		},

		setCrossfadeSeconds(seconds: number): void {
			crossfadeSeconds = Math.max(0, Math.min(12, Math.round(seconds)));
			persist();
		},

		setSmoothFades(enabled: boolean): void {
			smoothFades = enabled;
			persist();
		},

		setPlaybackRate(rate: number): void {
			const clamped = Math.max(0.5, Math.min(2, rate));
			playbackRate = clamped;
			applyRateToAudioElement(clamped);
			persist();
		},

		cyclePlaybackRate(): void {
			const idx = (PLAYBACK_RATES as readonly number[]).indexOf(playbackRate);
			const next = PLAYBACK_RATES[(idx + 1) % PLAYBACK_RATES.length];
			this.setPlaybackRate(next);
		},

		setVisualizerMode(mode: VisualizerMode): void {
			visualizerMode = mode;
			persist();
		},

		cycleVisualizerMode(): void {
			const order: VisualizerMode[] = ['off', 'bars', 'wave', 'pulse'];
			const idx = order.indexOf(visualizerMode);
			visualizerMode = order[(idx + 1) % order.length];
			persist();
		},

		setUltraBlurEnabled(enabled: boolean): void {
			ultraBlurEnabled = enabled;
			persist();
		},

		replayToEngine(): void {
			syncToEngine();
			applyRateToAudioElement(playbackRate);
		}
	};
}

export const playbackSettings = createPlaybackSettingsStore();

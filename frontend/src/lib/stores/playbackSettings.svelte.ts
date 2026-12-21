import { tryGetAudioEngine } from '$lib/player/audioElement';

export type VisualizerMode = 'off' | 'bars' | 'wave' | 'pulse' | 'radial' | 'aurora';

export const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;
export const CROSSFADE_OPTIONS = [0, 2, 4, 6, 8, 12] as const;
export const PRECACHE_OPTIONS = [0, 2, 5, 10] as const;
export const VISUALIZER_MODES: readonly { id: VisualizerMode; label: string }[] = [
	{ id: 'off', label: 'Off' },
	{ id: 'bars', label: 'Spectrum' },
	{ id: 'wave', label: 'Wave' },
	{ id: 'pulse', label: 'Orb' },
	{ id: 'radial', label: 'Halo' },
	{ id: 'aurora', label: 'Aurora' }
];

const STORAGE_KEY = 'songarr_playback_settings_v1';

interface StoredPlaybackSettings {
	preampDb: number;
	limiterEnabled: boolean;
	loudnessLeveling: boolean;
	balance: number;
	monoDownmix: boolean;
	crossfadeSeconds: number;
	smoothFades: boolean;
	playbackRate: number;
	preservePitch: boolean;
	visualizerMode: VisualizerMode;
	ultraBlurEnabled: boolean;
	preCacheAhead: number;
}

const DEFAULTS: StoredPlaybackSettings = {
	preampDb: 0,
	limiterEnabled: true,
	loudnessLeveling: false,
	balance: 0,
	monoDownmix: false,
	crossfadeSeconds: 0,
	smoothFades: true,
	playbackRate: 1,
	preservePitch: true,
	visualizerMode: 'bars',
	ultraBlurEnabled: true,
	preCacheAhead: 0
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
			viz === 'off' ||
			viz === 'bars' ||
			viz === 'wave' ||
			viz === 'pulse' ||
			viz === 'radial' ||
			viz === 'aurora'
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
			loudnessLeveling:
				typeof parsed.loudnessLeveling === 'boolean'
					? parsed.loudnessLeveling
					: DEFAULTS.loudnessLeveling,
			balance:
				typeof parsed.balance === 'number' && Number.isFinite(parsed.balance)
					? Math.max(-1, Math.min(1, parsed.balance))
					: DEFAULTS.balance,
			monoDownmix:
				typeof parsed.monoDownmix === 'boolean' ? parsed.monoDownmix : DEFAULTS.monoDownmix,
			crossfadeSeconds: xfade,
			smoothFades:
				typeof parsed.smoothFades === 'boolean' ? parsed.smoothFades : DEFAULTS.smoothFades,
			playbackRate: rate,
			preservePitch:
				typeof parsed.preservePitch === 'boolean' ? parsed.preservePitch : DEFAULTS.preservePitch,
			visualizerMode: validViz,
			ultraBlurEnabled:
				typeof parsed.ultraBlurEnabled === 'boolean'
					? parsed.ultraBlurEnabled
					: DEFAULTS.ultraBlurEnabled,
			preCacheAhead:
				typeof parsed.preCacheAhead === 'number' &&
				(PRECACHE_OPTIONS as readonly number[]).includes(parsed.preCacheAhead)
					? parsed.preCacheAhead
					: DEFAULTS.preCacheAhead
		};
	} catch {
		return { ...DEFAULTS };
	}
}

function createPlaybackSettingsStore() {
	const initial = loadSettings();
	let preampDb = $state(initial.preampDb);
	let limiterEnabled = $state(initial.limiterEnabled);
	let loudnessLeveling = $state(initial.loudnessLeveling);
	let balance = $state(initial.balance);
	let monoDownmix = $state(initial.monoDownmix);
	let crossfadeSeconds = $state(initial.crossfadeSeconds);
	let smoothFades = $state(initial.smoothFades);
	let playbackRate = $state(initial.playbackRate);
	let preservePitch = $state(initial.preservePitch);
	let visualizerMode = $state<VisualizerMode>(initial.visualizerMode);
	let ultraBlurEnabled = $state(initial.ultraBlurEnabled);
	let preCacheAhead = $state(initial.preCacheAhead);

	function persist(): void {
		if (typeof window === 'undefined') return;
		try {
			const payload: StoredPlaybackSettings = {
				preampDb,
				limiterEnabled,
				loudnessLeveling,
				balance,
				monoDownmix,
				crossfadeSeconds,
				smoothFades,
				playbackRate,
				preservePitch,
				visualizerMode,
				ultraBlurEnabled,
				preCacheAhead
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
		engine.setLoudnessLeveling?.(loudnessLeveling);
		engine.setBalance?.(balance);
		engine.setMonoDownmix?.(monoDownmix);
	}

	function applyRateToAudioElement(rate: number): void {
		if (typeof document === 'undefined') return;
		const audios = document.querySelectorAll<HTMLAudioElement>('audio');
		for (const audio of audios) {
			audio.playbackRate = rate;
			if ('preservesPitch' in audio) {
				(audio as HTMLAudioElement & { preservesPitch: boolean }).preservesPitch = preservePitch;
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
		get loudnessLeveling() {
			return loudnessLeveling;
		},
		get balance() {
			return balance;
		},
		get monoDownmix() {
			return monoDownmix;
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
		get preservePitch() {
			return preservePitch;
		},
		get visualizerMode() {
			return visualizerMode;
		},
		get ultraBlurEnabled() {
			return ultraBlurEnabled;
		},
		get preCacheAhead() {
			return preCacheAhead;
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

		setLoudnessLeveling(enabled: boolean): void {
			loudnessLeveling = enabled;
			syncToEngine();
			persist();
		},

		setBalance(pan: number): void {
			balance = Math.max(-1, Math.min(1, Math.round(pan * 20) / 20));
			syncToEngine();
			persist();
		},

		setMonoDownmix(enabled: boolean): void {
			monoDownmix = enabled;
			syncToEngine();
			persist();
		},

		setPreservePitch(enabled: boolean): void {
			preservePitch = enabled;
			applyRateToAudioElement(playbackRate);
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
			const order: VisualizerMode[] = ['off', 'bars', 'wave', 'pulse', 'radial', 'aurora'];
			const idx = order.indexOf(visualizerMode);
			visualizerMode = order[(idx + 1) % order.length];
			persist();
		},

		setPreCacheAhead(count: number): void {
			preCacheAhead = Math.max(0, Math.min(10, Math.round(count)));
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

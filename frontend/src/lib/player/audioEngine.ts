import { EQ_FREQUENCIES, EQ_BAND_COUNT, EQ_MIN_GAIN, EQ_MAX_GAIN } from '../stores/eqPresets';

const DEFAULT_Q = 1.4;
const PREAMP_MIN_DB = -12;
const PREAMP_MAX_DB = 12;

export interface SignalChainInfo {
	sampleRate: number | null;
	preampDb: number;
	limiterEnabled: boolean;
	loudnessLeveling: boolean;
	balance: number;
	monoDownmix: boolean;
	eqActive: boolean;
	analyserConnected: boolean;
	dualDeckReady: boolean;
}

export class AudioEngine {
	private context: AudioContext | null = null;
	private source: MediaElementAudioSourceNode | null = null;
	private primaryDeckGain: GainNode | null = null;
	private secondarySource: MediaElementAudioSourceNode | null = null;
	private secondaryDeckGain: GainNode | null = null;
	private secondaryElement: HTMLAudioElement | null = null;
	private filters: BiquadFilterNode[] = [];
	private preampNode: GainNode | null = null;
	private levelerNode: DynamicsCompressorNode | null = null;
	private levelerMakeupNode: GainNode | null = null;
	private pannerNode: StereoPannerNode | null = null;
	private limiterNode: DynamicsCompressorNode | null = null;
	private fadeNode: GainNode | null = null;
	private analyserNode: AnalyserNode | null = null;
	private energyBuf: Uint8Array<ArrayBuffer> | null = null;
	private connectedElement: HTMLAudioElement | null = null;
	private preampDb = 0;
	private limiterEnabled = true;
	private loudnessLeveling = false;
	private balance = 0;
	private monoDownmix = false;

	connect(audio: HTMLAudioElement): void {
		if (this.connectedElement === audio) return;
		if (this.connectedElement) {
			this.destroy();
		}

		this.context = new AudioContext();
		this.source = this.context.createMediaElementSource(audio);

		this.filters = EQ_FREQUENCIES.map((freq) => {
			const filter = this.context!.createBiquadFilter();
			filter.type = 'peaking';
			filter.frequency.value = freq;
			filter.Q.value = DEFAULT_Q;
			filter.gain.value = 0;
			return filter;
		});

		const hasGain = typeof this.context.createGain === 'function';
		let prev: AudioNode = this.source;
		if (hasGain) {
			this.primaryDeckGain = this.context.createGain();
			this.primaryDeckGain.gain.value = 1;
			prev.connect(this.primaryDeckGain);
			prev = this.primaryDeckGain;
		}
		for (const filter of this.filters) {
			prev.connect(filter);
			prev = filter;
		}

		// Optional Plexamp-style audiophile stage: Preamp -> Loudness Leveling -> Balance/Mono -> Soft Limiter -> Smooth Fade -> Analyser.
		// Gracefully skipped when running under minimal mocked AudioContext environments.
		if (hasGain) {
			this.preampNode = this.context.createGain();
			this.preampNode.gain.value = Math.pow(10, this.preampDb / 20);
			prev.connect(this.preampNode);
			prev = this.preampNode;
		}

		if (typeof this.context.createDynamicsCompressor === 'function' && hasGain) {
			this.levelerNode = this.context.createDynamicsCompressor();
			this.levelerMakeupNode = this.context.createGain();
			this.applyLevelerSettings();
			prev.connect(this.levelerNode);
			this.levelerNode.connect(this.levelerMakeupNode);
			prev = this.levelerMakeupNode;
		}

		if (typeof this.context.createStereoPanner === 'function') {
			this.pannerNode = this.context.createStereoPanner();
			this.pannerNode.pan.value = this.balance;
			prev.connect(this.pannerNode);
			prev = this.pannerNode;
		}

		if (typeof this.context.createDynamicsCompressor === 'function') {
			this.limiterNode = this.context.createDynamicsCompressor();
			this.applyLimiterSettings();
			prev.connect(this.limiterNode);
			prev = this.limiterNode;
		}

		if (hasGain) {
			this.fadeNode = this.context.createGain();
			this.fadeNode.gain.value = 1;
			this.applyMonoSettings();
			prev.connect(this.fadeNode);
			prev = this.fadeNode;
		}

		if (typeof this.context.createAnalyser === 'function') {
			this.analyserNode = this.context.createAnalyser();
			this.analyserNode.fftSize = 256;
			this.analyserNode.smoothingTimeConstant = 0.82;
			this.energyBuf = new Uint8Array(new ArrayBuffer(128));
			prev.connect(this.analyserNode);
			prev = this.analyserNode;
		}

		prev.connect(this.context.destination);

		this.connectedElement = audio;
	}

	/** Attach a second <audio> element (Deck B) into the shared EQ/Preamp/Limiter chain for true dual-deck gapless & crossfade mixing. */
	connectSecondary(audio: HTMLAudioElement): void {
		if (!this.context || !this.filters[0] || typeof this.context.createGain !== 'function') return;
		if (this.secondaryElement === audio || this.connectedElement === audio) return;
		try {
			this.secondaryDeckGain?.disconnect();
			this.secondarySource?.disconnect();
			this.secondarySource = this.context.createMediaElementSource(audio);
			this.secondaryDeckGain = this.context.createGain();
			this.secondaryDeckGain.gain.value = 1;
			this.secondarySource.connect(this.secondaryDeckGain);
			this.secondaryDeckGain.connect(this.filters[0]);
			this.secondaryElement = audio;
		} catch {
			// Browser may reject if element was already attached to another context.
			this.secondarySource = null;
			this.secondaryDeckGain = null;
			this.secondaryElement = null;
		}
	}

	/** Smoothly ramp an individual deck's gain (Deck A or Deck B) for equal-power Sweet Fades crossfading. */
	setDeckGain(audio: HTMLAudioElement, target: number, rampMs = 0): void {
		const node =
			audio === this.connectedElement
				? this.primaryDeckGain
				: audio === this.secondaryElement
					? this.secondaryDeckGain
					: null;
		if (!node || !this.context) return;
		const clamped = Math.max(0.0001, Math.min(1, target));
		const now = this.context.currentTime ?? 0;
		const param = node.gain;
		if (
			rampMs > 0 &&
			typeof param.cancelScheduledValues === 'function' &&
			typeof param.setValueAtTime === 'function' &&
			typeof param.linearRampToValueAtTime === 'function'
		) {
			param.cancelScheduledValues(now);
			param.setValueAtTime(param.value, now);
			param.linearRampToValueAtTime(clamped, now + rampMs / 1000);
		} else {
			if (typeof param.cancelScheduledValues === 'function') param.cancelScheduledValues(now);
			param.value = clamped;
		}
	}

	hasDualDeck(): boolean {
		return this.secondaryDeckGain !== null && this.primaryDeckGain !== null;
	}

	private applyLimiterSettings(): void {
		if (!this.limiterNode) return;
		if (this.limiterEnabled) {
			this.limiterNode.threshold.value = -1.5;
			this.limiterNode.knee.value = 6;
			this.limiterNode.ratio.value = 12;
			this.limiterNode.attack.value = 0.003;
			this.limiterNode.release.value = 0.15;
		} else {
			this.limiterNode.threshold.value = 0;
			this.limiterNode.knee.value = 0;
			this.limiterNode.ratio.value = 1;
			this.limiterNode.attack.value = 0.003;
			this.limiterNode.release.value = 0.1;
		}
	}

	setBandGain(index: number, dB: number): void {
		if (index < 0 || index >= EQ_BAND_COUNT || !this.filters[index]) return;
		this.filters[index].gain.value = Math.max(EQ_MIN_GAIN, Math.min(EQ_MAX_GAIN, dB));
	}

	setAllGains(gains: readonly number[]): void {
		for (let i = 0; i < EQ_BAND_COUNT; i++) {
			if (this.filters[i]) {
				this.filters[i].gain.value = Math.max(EQ_MIN_GAIN, Math.min(EQ_MAX_GAIN, gains[i] ?? 0));
			}
		}
	}

	setEnabled(enabled: boolean, storedGains: readonly number[]): void {
		if (enabled) {
			this.setAllGains(storedGains);
		} else {
			for (const filter of this.filters) {
				filter.gain.value = 0;
			}
		}
	}

	setPreampGain(dB: number): void {
		const clamped = Math.max(PREAMP_MIN_DB, Math.min(PREAMP_MAX_DB, dB));
		this.preampDb = clamped;
		if (this.preampNode) {
			this.preampNode.gain.value = Math.pow(10, clamped / 20);
		}
	}

	private applyLevelerSettings(): void {
		if (!this.levelerNode || !this.levelerMakeupNode) return;
		if (this.loudnessLeveling) {
			this.levelerNode.threshold.value = -20;
			this.levelerNode.knee.value = 14;
			this.levelerNode.ratio.value = 3.2;
			this.levelerNode.attack.value = 0.02;
			this.levelerNode.release.value = 0.25;
			this.levelerMakeupNode.gain.value = 1.28;
		} else {
			this.levelerNode.threshold.value = 0;
			this.levelerNode.knee.value = 0;
			this.levelerNode.ratio.value = 1;
			this.levelerNode.attack.value = 0.003;
			this.levelerNode.release.value = 0.1;
			this.levelerMakeupNode.gain.value = 1;
		}
	}

	private applyMonoSettings(): void {
		if (!this.fadeNode) return;
		try {
			this.fadeNode.channelCountMode = this.monoDownmix ? 'explicit' : 'max';
			this.fadeNode.channelCount = this.monoDownmix ? 1 : 2;
		} catch {
			// Ignore on environments that restrict channelCount mutation.
		}
	}

	setLoudnessLeveling(enabled: boolean): void {
		this.loudnessLeveling = enabled;
		this.applyLevelerSettings();
	}

	setBalance(pan: number): void {
		const clamped = Math.max(-1, Math.min(1, pan));
		this.balance = clamped;
		if (this.pannerNode) {
			this.pannerNode.pan.value = clamped;
		}
	}

	setMonoDownmix(enabled: boolean): void {
		this.monoDownmix = enabled;
		this.applyMonoSettings();
	}

	setLimiterEnabled(enabled: boolean): void {
		this.limiterEnabled = enabled;
		this.applyLimiterSettings();
	}

	rampFadeGain(target: number, durationMs = 120): void {
		if (!this.fadeNode || !this.context) return;
		const clamped = Math.max(0.0001, Math.min(1, target));
		const now = this.context.currentTime ?? 0;
		const param = this.fadeNode.gain;
		if (
			typeof param.cancelScheduledValues === 'function' &&
			typeof param.setValueAtTime === 'function' &&
			typeof param.linearRampToValueAtTime === 'function'
		) {
			param.cancelScheduledValues(now);
			param.setValueAtTime(param.value, now);
			param.linearRampToValueAtTime(clamped, now + Math.max(0.01, durationMs / 1000));
		} else {
			param.value = clamped;
		}
	}

	getFrequencyData(target: Uint8Array<ArrayBuffer>): boolean {
		if (!this.analyserNode) return false;
		this.analyserNode.getByteFrequencyData(target);
		return true;
	}

	getWaveformData(target: Uint8Array<ArrayBuffer>): boolean {
		if (!this.analyserNode) return false;
		this.analyserNode.getByteTimeDomainData(target);
		return true;
	}

	/** Live normalized bass/low-mid energy (0..1) for beat-reactive playhead pulse. */
	getLiveEnergy(): number {
		if (!this.analyserNode || !this.energyBuf) return 0;
		this.analyserNode.getByteFrequencyData(this.energyBuf);
		let sum = 0;
		for (let i = 0; i < 16; i++) sum += this.energyBuf[i];
		return sum / (16 * 255);
	}

	getSignalChainInfo(): SignalChainInfo {
		const eqActive = this.filters.some((f) => Math.abs(f.gain.value) > 0.01);
		return {
			sampleRate: this.context?.sampleRate ?? null,
			preampDb: this.preampDb,
			limiterEnabled: this.limiterEnabled,
			loudnessLeveling: this.loudnessLeveling,
			balance: this.balance,
			monoDownmix: this.monoDownmix,
			eqActive,
			analyserConnected: this.analyserNode !== null,
			dualDeckReady: this.hasDualDeck()
		};
	}

	getFrequencies(): readonly number[] {
		return EQ_FREQUENCIES;
	}

	isConnected(): boolean {
		return this.connectedElement !== null;
	}

	async resume(): Promise<void> {
		if (this.context && this.context.state === 'suspended') {
			await this.context.resume();
		}
	}

	destroy(): void {
		for (const filter of this.filters) {
			filter.disconnect();
		}
		this.primaryDeckGain?.disconnect();
		this.secondaryDeckGain?.disconnect();
		this.secondarySource?.disconnect();
		this.preampNode?.disconnect();
		this.levelerNode?.disconnect();
		this.levelerMakeupNode?.disconnect();
		this.pannerNode?.disconnect();
		this.limiterNode?.disconnect();
		this.fadeNode?.disconnect();
		this.analyserNode?.disconnect();
		this.source?.disconnect();
		if (this.context && this.context.state !== 'closed') {
			void this.context.close();
		}
		this.filters = [];
		this.primaryDeckGain = null;
		this.secondaryDeckGain = null;
		this.secondarySource = null;
		this.secondaryElement = null;
		this.preampNode = null;
		this.levelerNode = null;
		this.levelerMakeupNode = null;
		this.pannerNode = null;
		this.limiterNode = null;
		this.fadeNode = null;
		this.analyserNode = null;
		this.energyBuf = null;
		this.source = null;
		this.context = null;
		this.connectedElement = null;
	}
}

import { EQ_FREQUENCIES, EQ_BAND_COUNT, EQ_MIN_GAIN, EQ_MAX_GAIN } from '../stores/eqPresets';

const DEFAULT_Q = 1.4;
const PREAMP_MIN_DB = -12;
const PREAMP_MAX_DB = 12;

export interface SignalChainInfo {
	sampleRate: number | null;
	preampDb: number;
	limiterEnabled: boolean;
	eqActive: boolean;
	analyserConnected: boolean;
}

export class AudioEngine {
	private context: AudioContext | null = null;
	private source: MediaElementAudioSourceNode | null = null;
	private filters: BiquadFilterNode[] = [];
	private preampNode: GainNode | null = null;
	private limiterNode: DynamicsCompressorNode | null = null;
	private fadeNode: GainNode | null = null;
	private analyserNode: AnalyserNode | null = null;
	private connectedElement: HTMLAudioElement | null = null;
	private preampDb = 0;
	private limiterEnabled = true;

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

		let prev: AudioNode = this.source;
		for (const filter of this.filters) {
			prev.connect(filter);
			prev = filter;
		}

		// Optional Plexamp-style audiophile stage: Preamp -> Soft Limiter -> Smooth Fade -> Analyser.
		// Gracefully skipped when running under minimal mocked AudioContext environments.
		if (typeof this.context.createGain === 'function') {
			this.preampNode = this.context.createGain();
			this.preampNode.gain.value = Math.pow(10, this.preampDb / 20);
			prev.connect(this.preampNode);
			prev = this.preampNode;
		}

		if (typeof this.context.createDynamicsCompressor === 'function') {
			this.limiterNode = this.context.createDynamicsCompressor();
			this.applyLimiterSettings();
			prev.connect(this.limiterNode);
			prev = this.limiterNode;
		}

		if (typeof this.context.createGain === 'function') {
			this.fadeNode = this.context.createGain();
			this.fadeNode.gain.value = 1;
			prev.connect(this.fadeNode);
			prev = this.fadeNode;
		}

		if (typeof this.context.createAnalyser === 'function') {
			this.analyserNode = this.context.createAnalyser();
			this.analyserNode.fftSize = 256;
			this.analyserNode.smoothingTimeConstant = 0.82;
			prev.connect(this.analyserNode);
			prev = this.analyserNode;
		}

		prev.connect(this.context.destination);

		this.connectedElement = audio;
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

	getSignalChainInfo(): SignalChainInfo {
		const eqActive = this.filters.some((f) => Math.abs(f.gain.value) > 0.01);
		return {
			sampleRate: this.context?.sampleRate ?? null,
			preampDb: this.preampDb,
			limiterEnabled: this.limiterEnabled,
			eqActive,
			analyserConnected: this.analyserNode !== null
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
		this.preampNode?.disconnect();
		this.limiterNode?.disconnect();
		this.fadeNode?.disconnect();
		this.analyserNode?.disconnect();
		this.source?.disconnect();
		if (this.context && this.context.state !== 'closed') {
			void this.context.close();
		}
		this.filters = [];
		this.preampNode = null;
		this.limiterNode = null;
		this.fadeNode = null;
		this.analyserNode = null;
		this.source = null;
		this.context = null;
		this.connectedElement = null;
	}
}

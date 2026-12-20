import type { PlaybackSource, PlaybackState } from './types';
import { getAudioElement, resumeAudioEngine, tryGetAudioEngine } from './audioElement';

const LOAD_TIMEOUT_MS = 15_000;
const STALL_RECOVERY_MS = 7_500;
const STALL_TIMEOUT_MS = 15_000;

type NativeSourceType = 'jellyfin' | 'local' | 'navidrome' | 'plex';

export class NativeAudioSource implements PlaybackSource {
	readonly type: NativeSourceType;

	private readonly audio: HTMLAudioElement;
	private readonly url: string;
	private readonly seekable: boolean;

	private stateCallbacks: ((state: PlaybackState) => void)[] = [];
	private readyCallbacks: (() => void)[] = [];
	private errorCallbacks: ((error: { code: string; message: string }) => void)[] = [];
	private progressCallbacks: ((currentTime: number, duration: number) => void)[] = [];

	private listeners: Array<{ event: string; handler: EventListener }> = [];
	private loadTimeoutHandle: ReturnType<typeof setTimeout> | null = null;
	private cancelPendingLoad: (() => void) | null = null;
	private stallTimeoutHandle: ReturnType<typeof setTimeout> | null = null;
	private pendingVolume = 75;
	private destroyed = false;
	private stallRecoveryAttempted = false;
	private currentState: PlaybackState = 'idle';

	constructor(type: NativeSourceType, opts: { url: string; seekable: boolean }) {
		this.type = type;
		this.url = opts.url;
		this.seekable = opts.seekable;
		this.audio = getAudioElement();
	}

	async load(_info?: unknown): Promise<void> {
		this.destroyed = false;
		this.clearLoadTimeout();
		this.cancelPendingLoad?.();
		this.cancelPendingLoad = null;
		this.cleanupListeners();
		this.clearStallTimeout();
		this.emitStateChange('loading');

		await new Promise<void>((resolve, reject) => {
			let settled = false;

			const finalize = (action: () => void): void => {
				if (settled || this.destroyed) return;
				settled = true;
				this.clearLoadTimeout();
				this.cancelPendingLoad = null;
				action();
			};

			this.cancelPendingLoad = () => {
				if (settled) return;
				settled = true;
				this.clearLoadTimeout();
				this.cancelPendingLoad = null;
				resolve();
			};

			const emitProgress = () => {
				const currentTime = this.getCurrentTime();
				const duration = this.getDuration();
				this.progressCallbacks.forEach((cb) => cb(currentTime, duration));
			};

			const onReady = () => {
				finalize(() => {
					emitProgress();
					this.readyCallbacks.forEach((cb) => cb());
					resolve();
				});
			};

			const onPlay = () => {
				this.clearStallTimeout();
				this.stallRecoveryAttempted = false;
				this.emitStateChange('playing');
			};

			const onPlaying = () => {
				this.clearStallTimeout();
				this.stallRecoveryAttempted = false;
				if (this.currentState !== 'playing') {
					this.emitStateChange('playing');
				}
			};

			const onPause = () => {
				this.clearStallTimeout();
				if (this.audio.ended) return;
				this.emitStateChange('paused');
			};

			const onEnded = () => {
				this.clearStallTimeout();
				this.emitStateChange('ended');
			};

			const onWaiting = () => {
				if (this.audio.paused || this.audio.ended) return;
				this.emitStateChange('buffering');
				this.startStallTimeout();
			};

			const onTimeUpdate = () => {
				this.clearStallTimeout();
				if (this.currentState === 'buffering') {
					this.emitStateChange('playing');
				}
				emitProgress();
			};

			const onError = () => {
				this.clearStallTimeout();
				const code = this.audio.error?.code ?? 0;
				const message = this.getMediaErrorMessage(code);
				this.emitStateChange('error');
				this.emitError('LOAD_ERROR', message);
				finalize(() => reject(new Error(message)));
			};

			const onStalled = () => {
				// Ignore benign stalled events when paused, ended, or already buffered
				if (this.audio.paused || this.audio.ended || this.audio.readyState >= 3) return;
				this.startStallTimeout();
			};

			this.loadTimeoutHandle = setTimeout(() => {
				this.loadTimeoutHandle = null;
				if (settled || this.destroyed) return;
				settled = true;
				this.cancelPendingLoad = null;
				const message = `Native audio source load timed out after ${LOAD_TIMEOUT_MS}ms`;
				this.audio.src = '';
				this.cleanupListeners();
				this.clearStallTimeout();
				this.emitError('LOAD_TIMEOUT', message);
				reject(new Error(message));
			}, LOAD_TIMEOUT_MS);

			const readyEvents = ['canplay', 'loadedmetadata', 'loadeddata'];
			const handleReady = () => {
				this.clearLoadTimeout();
				// Single-shot: detach all ready listeners on first fire so the other
				// two events can never re-enter onReady.
				for (const event of readyEvents) {
					this.unregisterListener(event, handleReady);
				}
				onReady();
			};
			for (const event of readyEvents) {
				this.registerListener(event, handleReady);
			}
			this.registerListener('durationchange', emitProgress);
			this.registerListener('play', onPlay);
			this.registerListener('playing', onPlaying);
			this.registerListener('pause', onPause);
			this.registerListener('ended', onEnded);
			this.registerListener('waiting', onWaiting);
			this.registerListener('timeupdate', onTimeUpdate);
			this.registerListener('error', () => {
				this.clearLoadTimeout();
				onError();
			});
			this.registerListener('stalled', onStalled);

			// True gapless handoff: if this deck already preloaded the exact target URL
			// and buffered metadata/audio, skip resetting src & calling load()!
			const alreadyBuffered =
				this.audio.readyState >= 2 &&
				Boolean(this.audio.src) &&
				(this.audio.src === this.url || this.audio.src.endsWith(this.url));

			this.audio.volume = this.pendingVolume / 100;
			if (alreadyBuffered) {
				this.audio.currentTime = 0;
				handleReady();
			} else {
				this.audio.src = this.url;
				this.audio.load();
			}
		});
	}

	play(): void {
		if (!tryGetAudioEngine()) {
			void this.playAudioElement();
			return;
		}
		void this.playWithEngineResume();
	}

	pause(): void {
		this.audio.pause();
	}

	seekTo(seconds: number): void {
		if (!this.seekable) {
			return;
		}
		const clamped = Math.max(0, seconds);
		const dur = this.getDuration();
		this.audio.currentTime = dur > 0 ? Math.min(clamped, dur) : clamped;
	}

	setVolume(level: number): void {
		const clamped = Math.max(0, Math.min(100, level));
		this.pendingVolume = clamped;
		if (this.audio.src) {
			this.audio.volume = clamped / 100;
		}
	}

	getCurrentTime(): number {
		const current = this.audio.currentTime;
		return Number.isFinite(current) ? current : 0;
	}

	getDuration(): number {
		const total = this.audio.duration;
		return Number.isFinite(total) ? total : 0;
	}

	detach(): void {
		this.destroyed = true;
		this.clearLoadTimeout();
		this.cancelPendingLoad?.();
		this.cancelPendingLoad = null;
		this.clearStallTimeout();
		this.cleanupListeners();
		this.stateCallbacks = [];
		this.readyCallbacks = [];
		this.errorCallbacks = [];
		this.progressCallbacks = [];
	}

	destroy(): void {
		this.detach();
		try {
			this.audio.pause();
		} catch {
			// ignore pause error on teardown
		}
		if (typeof this.audio.removeAttribute === 'function') {
			this.audio.removeAttribute('src');
		} else {
			this.audio.src = '';
		}
		this.audio.load();
	}

	onStateChange(callback: (state: PlaybackState) => void): void {
		this.stateCallbacks.push(callback);
	}

	onReady(callback: () => void): void {
		this.readyCallbacks.push(callback);
	}

	onError(callback: (error: { code: string; message: string }) => void): void {
		this.errorCallbacks.push(callback);
	}

	onProgress(callback: (currentTime: number, duration: number) => void): void {
		this.progressCallbacks.push(callback);
	}

	isSeekable(): boolean {
		return this.seekable;
	}

	private registerListener(event: string, handler: EventListener): void {
		this.audio.addEventListener(event, handler);
		this.listeners.push({ event, handler });
	}

	private unregisterListener(event: string, handler: EventListener): void {
		this.audio.removeEventListener(event, handler);
		this.listeners = this.listeners.filter((l) => !(l.event === event && l.handler === handler));
	}

	private cleanupListeners(): void {
		for (const { event, handler } of this.listeners) {
			this.audio.removeEventListener(event, handler);
		}
		this.listeners = [];
	}

	private startStallTimeout(): void {
		this.clearStallTimeout();
		const delay =
			!this.stallRecoveryAttempted && this.seekable
				? STALL_RECOVERY_MS
				: STALL_TIMEOUT_MS - STALL_RECOVERY_MS;
		this.stallTimeoutHandle = setTimeout(() => {
			if (this.destroyed || this.audio.paused || this.audio.ended) return;
			if (!this.stallRecoveryAttempted && this.seekable && this.audio.src) {
				this.stallRecoveryAttempted = true;
				const resumeAt = this.getCurrentTime();
				try {
					this.audio.load();
					if (resumeAt > 0) this.audio.currentTime = resumeAt;
					void this.audio.play().catch(() => {});
					this.startStallTimeout();
					return;
				} catch {
					// fall through to error emission
				}
			}
			this.emitError('NETWORK_STALL', `Playback stalled for ${STALL_TIMEOUT_MS}ms`);
			this.emitStateChange('error');
		}, delay);
	}

	private clearLoadTimeout(): void {
		if (!this.loadTimeoutHandle) return;
		clearTimeout(this.loadTimeoutHandle);
		this.loadTimeoutHandle = null;
	}

	private clearStallTimeout(): void {
		if (!this.stallTimeoutHandle) return;
		clearTimeout(this.stallTimeoutHandle);
		this.stallTimeoutHandle = null;
	}

	private async playAudioElement(): Promise<void> {
		try {
			await this.audio.play();
		} catch (err) {
			if (this.destroyed) return;
			if (err instanceof DOMException && err.name === 'AbortError') {
				// Expected when switching tracks rapidly; do not surface as playback error.
				return;
			}
			this.emitError('AUTOPLAY_BLOCKED', 'Playback failed. Browser may be blocking autoplay.');
			this.emitStateChange('error');
		}
	}

	private async playWithEngineResume(): Promise<void> {
		try {
			await resumeAudioEngine();
		} catch {
			// Keep native playback attempt alive even if Web Audio resume fails.
		}
		await this.playAudioElement();
	}

	private emitStateChange(state: PlaybackState): void {
		this.currentState = state;
		this.stateCallbacks.forEach((cb) => cb(state));
	}

	private emitError(code: string, message: string): void {
		this.errorCallbacks.forEach((cb) => cb({ code, message }));
	}

	private getMediaErrorMessage(code: number): string {
		switch (code) {
			case 1:
				return 'MEDIA_ERR_ABORTED: Playback was aborted';
			case 2:
				return 'MEDIA_ERR_NETWORK: A network error occurred';
			case 3:
				return 'MEDIA_ERR_DECODE: Decoding failed due to corruption or unsupported features';
			case 4:
				return 'MEDIA_ERR_SRC_NOT_SUPPORTED: Audio source is not supported';
			default:
				return 'Unknown media error';
		}
	}
}

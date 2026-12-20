import { AudioEngine } from './audioEngine';

let audioElement: HTMLAudioElement | null = null;
let standbyAudioElement: HTMLAudioElement | null = null;
let engine: AudioEngine | null = null;

/**
 * On iOS / iPadOS WebKit, attaching an HTMLAudioElement to a Web Audio
 * AudioContext via createMediaElementSource() hijacks its output into Web Audio.
 * iOS suspends AudioContext when the screen locks, which pauses/silences music.
 * Leaving the element detached preserves native AVFoundation lock-screen playback.
 */
export function isIOSDevice(): boolean {
	if (typeof navigator === 'undefined') return false;
	const ua = navigator.userAgent ?? '';
	if (/iPhone|iPad|iPod/i.test(ua)) return true;
	return navigator.platform === 'MacIntel' && (navigator.maxTouchPoints ?? 0) > 1;
}

export function isFireTVDevice(): boolean {
	if (typeof navigator === 'undefined') return false;
	return /SongArrFireTV|AFT[A-Z0-9]+/i.test(navigator.userAgent ?? '');
}

export function isAudioEngineSupported(): boolean {
	return !isIOSDevice() && !isFireTVDevice();
}

export function setAudioElement(el: HTMLAudioElement): void {
	if (audioElement === el && (engine || !isAudioEngineSupported())) return;
	if (engine) {
		engine.destroy();
		engine = null;
	}
	audioElement = el;
	if (!isAudioEngineSupported()) return;
	try {
		const newEngine = new AudioEngine();
		newEngine.connect(el);
		engine = newEngine;
		if (standbyAudioElement && standbyAudioElement !== el) {
			engine.connectSecondary(standbyAudioElement);
		}
	} catch {
		// connect() can throw (InvalidStateError, SecurityError).
		// Audio element is still usable without EQ — engine stays null.
	}
}

/** Register Deck B for dual-deck gapless preloading and overlapping Sweet Fades crossfades. */
export function setStandbyAudioElement(el: HTMLAudioElement): void {
	if (!isAudioEngineSupported()) return;
	if (el === audioElement) return;
	standbyAudioElement = el;
	engine?.connectSecondary(el);
}

export function getAudioElement(): HTMLAudioElement {
	if (!audioElement) {
		throw new Error('Audio element not mounted — setAudioElement() must be called before playback');
	}
	return audioElement;
}

export function getStandbyAudioElement(): HTMLAudioElement | null {
	return isAudioEngineSupported() ? standbyAudioElement : null;
}

/** Swap active and standby <audio> decks so the preloaded deck becomes the active deck seamlessly. */
export function swapAudioDecks(): boolean {
	if (!audioElement || !standbyAudioElement || !isAudioEngineSupported()) return false;
	const prev = audioElement;
	audioElement = standbyAudioElement;
	standbyAudioElement = prev;
	return true;
}

export function getAudioEngine(): AudioEngine {
	if (!engine) {
		throw new Error('Audio engine not initialized — setAudioElement() must be called first');
	}
	return engine;
}

export function tryGetAudioEngine(): AudioEngine | null {
	return engine;
}

export async function resumeAudioEngine(): Promise<void> {
	try {
		await engine?.resume();
	} catch {
		// Browsers can reject resume() outside a user activation. Native audio
		// playback should still continue; the next user gesture can retry.
	}
}

export function _resetAudioElement(): void {
	engine?.destroy();
	engine = null;
	audioElement = null;
	standbyAudioElement = null;
}

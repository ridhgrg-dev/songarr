import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$app/environment', () => ({ browser: true }));

import { clientMode, playerEntry, saveClientMode } from './playerClient';

const storage = new Map<string, string>();
const mockSessionStorage = {
	getItem: vi.fn((key: string) => storage.get(key) ?? null),
	setItem: vi.fn((key: string, value: string) => storage.set(key, value)),
	removeItem: vi.fn((key: string) => storage.delete(key)),
	clear: vi.fn(() => storage.clear())
};

vi.stubGlobal('sessionStorage', mockSessionStorage);

describe('playerClient', () => {
	beforeEach(() => {
		storage.clear();
		vi.clearAllMocks();
	});

	it('keeps home and bare /listen in web mode', () => {
		expect(clientMode(new URL('https://songarr.example/'))).toBe('web');
		expect(clientMode(new URL('https://songarr.example/listen'))).toBe('web');
	});

	it('activates player and embedded modes only when ?client= is provided', () => {
		expect(clientMode(new URL('https://songarr.example/listen?client=player'))).toBe('player');
		expect(clientMode(new URL('https://songarr.example/listen?client=embedded'))).toBe('embedded');
	});

	it('does not persist player mode for bare /listen', () => {
		saveClientMode(new URL('https://songarr.example/listen'));
		expect(storage.size).toBe(0);
	});

	it('persists embedded mode when ?client=embedded is provided', () => {
		saveClientMode(new URL('https://songarr.example/listen?client=embedded'));
		expect(clientMode(new URL('https://songarr.example/requests'))).toBe('embedded');
	});

	it('returns explicit client query params for playerEntry', () => {
		expect(playerEntry('embedded')).toBe('/listen?client=embedded');
		expect(playerEntry('player')).toBe('/listen?client=player');
	});
});

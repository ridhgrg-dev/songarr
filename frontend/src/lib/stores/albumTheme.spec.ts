import { describe, it, expect } from 'vitest';
import {
	buildPaletteFromHues,
	deterministicPaletteFromSeed,
	DEFAULT_ALBUM_PALETTE,
	albumTheme
} from './albumTheme.svelte';

describe('albumTheme (UltraBlur palette engine)', () => {
	it('builds valid RGB triplets and hex colors from hues', () => {
		expect.assertions(4);
		const p = buildPaletteFromHues(0.12, 0.8, 0.55);
		expect(p.accent).toMatch(/^\d+ \d+ \d+$/);
		expect(p.secondary).toMatch(/^\d+ \d+ \d+$/);
		expect(p.accentHex).toMatch(/^#[0-9a-f]{6}$/);
		expect(p.secondaryHex).toMatch(/^#[0-9a-f]{6}$/);
	});

	it('produces deterministic palettes for the same track seed', () => {
		expect.assertions(2);
		const a = deterministicPaletteFromSeed('Radiohead:OK Computer');
		const b = deterministicPaletteFromSeed('Radiohead:OK Computer');
		const c = deterministicPaletteFromSeed('Daft Punk:Discovery');
		expect(a).toEqual(b);
		expect(a.accentHex).not.toBe(c.accentHex);
	});

	it('updates and resets cleanly when UltraBlur is toggled', async () => {
		expect.assertions(3);
		await albumTheme.updateForTrack(null, 'Pink Floyd:Animals', true);
		expect(albumTheme.active).toBe(true);
		expect(albumTheme.palette.accentHex).toMatch(/^#[0-9a-f]{6}$/);

		albumTheme.reset();
		expect(albumTheme.palette).toEqual(DEFAULT_ALBUM_PALETTE);
	});
});

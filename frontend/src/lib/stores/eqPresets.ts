export const EQ_FREQUENCIES = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const;

export const EQ_BAND_COUNT = EQ_FREQUENCIES.length;

export const EQ_MIN_GAIN = -12;
export const EQ_MAX_GAIN = 12;

export const EQ_FREQUENCY_LABELS: readonly string[] = [
	'31',
	'62',
	'125',
	'250',
	'500',
	'1k',
	'2k',
	'4k',
	'8k',
	'16k'
];

export const EQ_PRESETS = {
	Flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
	Rock: [5, 4, 3, 1, -1, 1, 3, 4, 5, 5],
	Pop: [-1, 1, 3, 4, 3, 0, -1, -1, 2, 3],
	Jazz: [3, 2, 1, 2, -1, -1, 0, 1, 3, 4],
	Classical: [4, 3, 2, 1, -1, -1, 0, 2, 3, 4],
	'Bass Boost': [8, 6, 4, 2, 0, 0, 0, 0, 0, 0],
	'Treble Boost': [0, 0, 0, 0, 0, 0, 2, 4, 6, 8],
	Vocal: [-2, -1, 0, 2, 4, 4, 3, 1, 0, -1],
	Electronic: [5, 4, 2, 0, -2, 1, 3, 4, 5, 4],
	Acoustic: [3, 2, 1, 1, 0, 0, 1, 2, 3, 2],
	Headphones: [3, 4, 2, 0, -1, 0, 2, 3, 4, 3],
	'Late Night': [-3, -2, 0, 2, 3, 3, 2, 0, -2, -3],
	Car: [4, 3, 1, -1, -2, 0, 2, 3, 4, 2],
	Loudness: [6, 4, 1, 0, -1, 0, 1, 3, 5, 6],
	// Plexamp AutoEQ Headphone Profiles
	'AutoEQ: AirPods Pro 2': [1.5, 0.5, -1.5, -1, 0.5, 1, 0, 1.5, 2, 1],
	'AutoEQ: AirPods Max': [2, 1, -1, -0.5, 0, 1, 2.5, 3, 1.5, 0.5],
	'AutoEQ: Sony WH-1000XM5': [-1.5, -3.5, -4, -1.5, 1, 2, 2.5, 1.5, 2, 1],
	'AutoEQ: Bose QC Ultra': [-1, -2.5, -2.5, -1, 0.5, 1.5, 2, 1, 1.5, 1],
	'AutoEQ: Sennheiser HD 650': [5, 3.5, 1, -1.5, -0.5, 0, 0.5, 1.5, 2.5, 2],
	'AutoEQ: Audio-Technica M50x': [1.5, -1, -2, 0.5, 1, 0.5, -1, 1.5, -1.5, 1],
	'AutoEQ: Beyerdynamic DT 770': [2.5, 1, -1.5, 1, 0.5, 0, 1.5, -2, -3.5, -1],
	'AutoEQ: Harman Target': [4.5, 3, 1, -0.5, 0, 0.5, 2, 2.5, 1.5, 0]
} as const satisfies Record<string, readonly number[]>;

export type EqPresetName = keyof typeof EQ_PRESETS;

export const EQ_PRESET_NAMES = Object.keys(EQ_PRESETS) as EqPresetName[];

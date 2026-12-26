/**
 * Music theory primitives for Lilt. Everything here is pure and deterministic
 * so the same rules drive the audio engine, the UI read-outs and the tests.
 */

export type ScaleId = "aeolian" | "dorian" | "lydian" | "mixolydian" | "pentatonic";

export interface Scale {
  readonly id: ScaleId;
  readonly name: string;
  readonly blurb: string;
  readonly intervals: readonly number[];
}

export const SCALES: readonly Scale[] = [
  { id: "aeolian", name: "Aeolian", blurb: "Deep, wistful minor.", intervals: [0, 2, 3, 5, 7, 8, 10] },
  { id: "dorian", name: "Dorian", blurb: "Cool minor with a lift.", intervals: [0, 2, 3, 5, 7, 9, 10] },
  { id: "lydian", name: "Lydian", blurb: "Bright, floating, dreamlike.", intervals: [0, 2, 4, 6, 7, 9, 11] },
  { id: "mixolydian", name: "Mixolydian", blurb: "Warm, mellow, grounded.", intervals: [0, 2, 4, 5, 7, 9, 10] },
  { id: "pentatonic", name: "Pentatonic", blurb: "Open, glassy, no wrong notes.", intervals: [0, 2, 4, 7, 9] },
];

const SCALE_IDS = new Set<string>(SCALES.map((scale) => scale.id));

export function isScaleId(value: unknown): value is ScaleId {
  return typeof value === "string" && SCALE_IDS.has(value);
}

export function getScale(id: ScaleId): Scale {
  return SCALES.find((scale) => scale.id === id) ?? SCALES[0];
}

/** Display names for the twelve chromatic roots. */
export const KEY_NAMES: readonly string[] = [
  "C",
  "D♭",
  "D",
  "E♭",
  "E",
  "F",
  "G♭",
  "G",
  "A♭",
  "A",
  "B♭",
  "B",
];

function mod(n: number, m: number): number {
  return ((n % m) + m) % m;
}

/** Equal-tempered frequency in Hz for a MIDI note (A4 = 69 = 440 Hz). */
export function midiToFreq(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}

/**
 * Map a (possibly negative or > one octave) scale degree onto a MIDI note.
 * degree 0 is the root, degree `intervals.length` is the root one octave up.
 */
export function degreeToMidi(rootMidi: number, scale: Scale, degree: number): number {
  const size = scale.intervals.length;
  const octave = Math.floor(degree / size);
  const index = mod(degree, size);
  return rootMidi + octave * 12 + scale.intervals[index];
}

/** Pad voicing: stacked diatonic thirds (root, 3rd, 5th, 7th) as MIDI notes. */
export function voiceChord(rootMidi: number, scale: Scale, degree: number, voices = 4): number[] {
  const notes: number[] = [];
  for (let i = 0; i < voices; i++) {
    notes.push(degreeToMidi(rootMidi, scale, degree + i * 2));
  }
  return notes;
}

/** MIDI root for a key index (0 = C) at octave 3 (C3 = 48). */
export function padRootMidi(key: number): number {
  return 48 + mod(Math.round(key), 12);
}

/** MIDI root for the bass register, one octave below the pad root. */
export function bassRootMidi(key: number): number {
  return padRootMidi(key) - 12;
}

/** Length of one bar in seconds. */
export function barSeconds(bpm: number, beatsPerBar = 4): number {
  return (60 / bpm) * beatsPerBar;
}

/** Length of one eighth-note step in seconds (Lilt's phrase grid is 16 eighths). */
export function stepSeconds(bpm: number): number {
  return 60 / bpm / 2;
}

/** Seconds for `bars` bars at the given tempo. */
export function phraseSeconds(bpm: number, bars: number): number {
  return barSeconds(bpm) * bars;
}

/**
 * Readable chord symbol for the chord built on `degree`, e.g. "Am7" or
 * "Cmaj7". Intended for display only; unknown shapes fall back gracefully.
 */
export function chordLabel(key: number, scale: Scale, degree: number): string {
  const raw = voiceChord(0, scale, degree, 4);
  const rootPc = mod(key + raw[0], 12);
  const third = mod(raw[1] - raw[0], 12);
  const fifth = mod(raw[2] - raw[0], 12);
  const seventh = mod(raw[3] - raw[0], 12);

  const base = third === 3 ? "m" : third === 2 ? "sus2" : third === 5 ? "sus4" : "";
  let suffix: string;

  if (third === 4 && fifth === 9 && seventh === 2) {
    suffix = "6/9";
  } else if (fifth === 6 && seventh === 10) {
    suffix = third === 3 ? "m7♭5" : "7♭5";
  } else if (fifth === 8) {
    suffix = `${base || ""}♯5`;
  } else if (seventh === 11) {
    suffix = third === 3 ? "m(maj7)" : "maj7";
  } else if (seventh === 10) {
    suffix = third === 3 ? "m7" : base ? `${base}7` : "7";
  } else if (seventh === 9) {
    suffix = third === 3 ? "m6" : base ? `${base}6` : "6";
  } else if (seventh === 2) {
    suffix = `${base}add9`;
  } else {
    suffix = base;
  }

  return `${KEY_NAMES[rootPc]}${suffix}`;
}

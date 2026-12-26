/**
 * Mix settings, presets and persistence. The same sanitizer guards preset
 * application, localStorage reads and user edits.
 */
import { isScaleId, type ScaleId } from "./theory";

export interface Mixer {
  pad: number;
  pluck: number;
  bass: number;
  air: number;
  space: number;
  echo: number;
}

export const LAYER_IDS = ["pad", "pluck", "bass", "air"] as const;
export const FX_IDS = ["space", "echo"] as const;
export type LayerId = (typeof LAYER_IDS)[number];
export type FxId = (typeof FX_IDS)[number];
export type MixerId = keyof Mixer;

export interface MixSettings {
  presetId: string;
  key: number;
  scaleId: ScaleId;
  bpm: number;
  seed: number;
  master: number;
  mixer: Mixer;
}

export interface Preset extends MixSettings {
  id: string;
  name: string;
  blurb: string;
  /** Chord roots as scale degrees, one chord per bar. */
  progression: readonly number[];
}

export const BPM_MIN = 48;
export const BPM_MAX = 104;
export const MIX_KEY = "lilt.mix.v1";

export const PRESETS: readonly Preset[] = [
  {
    id: "dawn",
    name: "Dawn",
    blurb: "Soft light, slow bloom",
    presetId: "dawn",
    key: 0,
    scaleId: "lydian",
    bpm: 68,
    seed: 4821,
    master: 0.8,
    mixer: { pad: 0.74, pluck: 0.56, bass: 0.52, air: 0.34, space: 0.56, echo: 0.36 },
    progression: [0, 3, 4, 3],
  },
  {
    id: "tide",
    name: "Tide",
    blurb: "Low, patient, rolling",
    presetId: "tide",
    key: 2,
    scaleId: "dorian",
    bpm: 58,
    seed: 7302,
    master: 0.8,
    mixer: { pad: 0.7, pluck: 0.48, bass: 0.66, air: 0.5, space: 0.7, echo: 0.42 },
    progression: [0, 3, 6, 4],
  },
  {
    id: "dusk",
    name: "Dusk",
    blurb: "Warm, hazy, unhurried",
    presetId: "dusk",
    key: 7,
    scaleId: "mixolydian",
    bpm: 76,
    seed: 9154,
    master: 0.8,
    mixer: { pad: 0.66, pluck: 0.68, bass: 0.56, air: 0.28, space: 0.5, echo: 0.52 },
    progression: [0, 6, 3, 4],
  },
  {
    id: "nebula",
    name: "Nebula",
    blurb: "High, glassy, weightless",
    presetId: "nebula",
    key: 9,
    scaleId: "pentatonic",
    bpm: 82,
    seed: 1260,
    master: 0.78,
    mixer: { pad: 0.6, pluck: 0.68, bass: 0.38, air: 0.6, space: 0.8, echo: 0.6 },
    progression: [0, 3, 1, 4],
  },
];

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

export function getPreset(id: string): Preset {
  return PRESETS.find((preset) => preset.id === id) ?? PRESETS[0];
}

export function getProgression(presetId: string): readonly number[] {
  return getPreset(presetId).progression;
}

/** Fresh MixSettings copied from a preset (safe to mutate). */
export function mixFromPreset(preset: Preset): MixSettings {
  return {
    presetId: preset.presetId,
    key: preset.key,
    scaleId: preset.scaleId,
    bpm: preset.bpm,
    seed: preset.seed,
    master: preset.master,
    mixer: {
      pad: preset.mixer.pad,
      pluck: preset.mixer.pluck,
      bass: preset.mixer.bass,
      air: preset.mixer.air,
      space: preset.mixer.space,
      echo: preset.mixer.echo,
    },
  };
}

export const DEFAULT_MIX: MixSettings = mixFromPreset(PRESETS[0]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readNumber(value: unknown, fallback: number, min: number, max: number, digits = 3): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  const factor = 10 ** digits;
  return Math.round(clamp(value, min, max) * factor) / factor;
}

function readInteger(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.round(clamp(value, min, max));
}

/** Turn any untrusted value into a complete, in-range MixSettings object. */
export function sanitizeMix(raw: unknown): MixSettings {
  const fallback = mixFromPreset(PRESETS[0]);
  if (!isRecord(raw)) return fallback;

  const presetId =
    typeof raw.presetId === "string" && PRESETS.some((preset) => preset.id === raw.presetId)
      ? raw.presetId
      : fallback.presetId;

  const rawMixer = isRecord(raw.mixer) ? raw.mixer : {};

  let seed = fallback.seed;
  if (typeof raw.seed === "number" && Number.isFinite(raw.seed) && raw.seed >= 0) {
    seed = Math.floor(raw.seed) >>> 0;
  }

  return {
    presetId,
    key: readInteger(raw.key, fallback.key, 0, 11),
    scaleId: isScaleId(raw.scaleId) ? raw.scaleId : fallback.scaleId,
    bpm: readInteger(raw.bpm, fallback.bpm, BPM_MIN, BPM_MAX),
    seed,
    master: readNumber(raw.master, fallback.master, 0, 1),
    mixer: {
      pad: readNumber(rawMixer.pad, fallback.mixer.pad, 0, 1),
      pluck: readNumber(rawMixer.pluck, fallback.mixer.pluck, 0, 1),
      bass: readNumber(rawMixer.bass, fallback.mixer.bass, 0, 1),
      air: readNumber(rawMixer.air, fallback.mixer.air, 0, 1),
      space: readNumber(rawMixer.space, fallback.mixer.space, 0, 1),
      echo: readNumber(rawMixer.echo, fallback.mixer.echo, 0, 1),
    },
  };
}

/** True when the current settings are exactly what the preset would load. */
export function matchesPreset(mix: MixSettings, preset: Preset): boolean {
  if (mix.key !== preset.key || mix.scaleId !== preset.scaleId) return false;
  if (mix.bpm !== preset.bpm || mix.seed !== preset.seed || mix.master !== preset.master) return false;
  return (Object.keys(preset.mixer) as MixerId[]).every((id) => mix.mixer[id] === preset.mixer[id]);
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

function resolveStorage(storage: StorageLike | null | undefined): StorageLike | null {
  if (storage === undefined) return defaultStorage();
  return storage;
}

export function loadMix(storage?: StorageLike | null): MixSettings {
  try {
    const store = resolveStorage(storage);
    if (!store) return mixFromPreset(PRESETS[0]);
    const raw = store.getItem(MIX_KEY);
    if (!raw) return mixFromPreset(PRESETS[0]);
    return sanitizeMix(JSON.parse(raw));
  } catch {
    return mixFromPreset(PRESETS[0]);
  }
}

export function saveMix(mix: MixSettings, storage?: StorageLike | null): void {
  try {
    const store = resolveStorage(storage);
    if (!store) return;
    store.setItem(MIX_KEY, JSON.stringify(sanitizeMix(mix)));
  } catch {
    // Storage is a convenience; private mode or a full quota must not break play.
  }
}

/** A fresh, human-sized seed for the "New pattern" button. */
export function randomSeed(): number {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
      const buffer = new Uint32Array(1);
      crypto.getRandomValues(buffer);
      return (buffer[0] % 900000) + 1000;
    }
  } catch {
    // fall through to Math.random
  }
  return Math.floor(Math.random() * 900000) + 1000;
}

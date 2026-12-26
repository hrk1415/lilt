import { describe, expect, it } from "vitest";
import {
  BPM_MAX,
  BPM_MIN,
  DEFAULT_MIX,
  PRESETS,
  getPreset,
  getProgression,
  matchesPreset,
  mixFromPreset,
  randomSeed,
  sanitizeMix,
} from "../src/music/mix";
import { loadMix, MIX_KEY, saveMix, type StorageLike } from "../src/music/mix";

class MemoryStorage implements StorageLike {
  readonly data = new Map<string, string>();
  getItem(key: string): string | null {
    return this.data.has(key) ? (this.data.get(key) as string) : null;
  }
  setItem(key: string, value: string): void {
    this.data.set(key, value);
  }
}

class ThrowingStorage implements StorageLike {
  getItem(): string | null {
    throw new Error("blocked");
  }
  setItem(): void {
    throw new Error("quota exceeded");
  }
}

describe("presets", () => {
  it("ships four distinct, valid presets", () => {
    expect(PRESETS).toHaveLength(4);
    expect(new Set(PRESETS.map((preset) => preset.id)).size).toBe(4);
    for (const preset of PRESETS) {
      expect(preset.presetId).toBe(preset.id);
      expect(preset.name.length).toBeGreaterThan(2);
      expect(preset.blurb.length).toBeGreaterThan(4);
      expect(preset.bpm).toBeGreaterThanOrEqual(BPM_MIN);
      expect(preset.bpm).toBeLessThanOrEqual(BPM_MAX);
      expect(preset.progression).toHaveLength(4);
      for (const degree of preset.progression) {
        expect(Number.isInteger(degree)).toBe(true);
        expect(degree).toBeGreaterThanOrEqual(0);
        expect(degree).toBeLessThanOrEqual(6);
      }
      expect(sanitizeMix(preset)).toEqual(mixFromPreset(preset));
    }
  });

  it("returns fresh copies so presets cannot be mutated through a mix", () => {
    const mix = mixFromPreset(PRESETS[0]);
    const originalPad = DEFAULT_MIX.mixer.pad;
    mix.mixer.pad = 0;
    mix.key = 11;
    expect(DEFAULT_MIX.mixer.pad).toBe(originalPad);
    expect(mixFromPreset(PRESETS[0]).mixer.pad).toBe(originalPad);
    expect(DEFAULT_MIX.key).toBe(PRESETS[0].key);
  });

  it("recognises a mix that matches a preset", () => {
    for (const preset of PRESETS) {
      const mix = mixFromPreset(preset);
      expect(matchesPreset(mix, preset)).toBe(true);
      const other = PRESETS.find((p) => p.id !== preset.id)!;
      expect(matchesPreset(mix, other)).toBe(false);
      expect(matchesPreset({ ...mix, bpm: mix.bpm + 1 }, preset)).toBe(false);
      expect(matchesPreset({ ...mix, mixer: { ...mix.mixer, pad: mix.mixer.pad - 0.05 } }, preset)).toBe(false);
    }
  });

  it("resolves presets and progressions with a safe fallback", () => {
    expect(getPreset("tide").name).toBe("Tide");
    expect(getPreset("missing").id).toBe(PRESETS[0].id);
    expect(getProgression("dusk")).toEqual(getPreset("dusk").progression);
    expect(getProgression("missing")).toEqual(PRESETS[0].progression);
  });
});

describe("sanitizeMix", () => {
  it("returns defaults for anything that is not an object", () => {
    for (const raw of [null, undefined, "dawn", 42, true, [], [1, 2, 3]]) {
      expect(sanitizeMix(raw)).toEqual(DEFAULT_MIX);
    }
    expect(sanitizeMix(null)).not.toBe(DEFAULT_MIX);
  });

  it("clamps out-of-range values into safe bounds", () => {
    const clean = sanitizeMix({
      presetId: "tide",
      key: 15,
      scaleId: "lydian",
      bpm: 300,
      seed: 12.9,
      master: 2,
      mixer: { pad: -1, pluck: 5, bass: 0.45678, space: 0.25 },
    });
    expect(clean.presetId).toBe("tide");
    expect(clean.key).toBe(11);
    expect(clean.scaleId).toBe("lydian");
    expect(clean.bpm).toBe(BPM_MAX);
    expect(clean.seed).toBe(12);
    expect(clean.master).toBe(1);
    expect(clean.mixer).toEqual({
      pad: 0,
      pluck: 1,
      bass: 0.457,
      air: DEFAULT_MIX.mixer.air,
      space: 0.25,
      echo: DEFAULT_MIX.mixer.echo,
    });
  });

  it("clamps upward at the lower bounds too", () => {
    const clean = sanitizeMix({ key: -4, bpm: 10, master: -1, mixer: { air: -0.4, echo: 0.33333 } });
    expect(clean.key).toBe(0);
    expect(clean.bpm).toBe(BPM_MIN);
    expect(clean.master).toBe(0);
    expect(clean.mixer.air).toBe(0);
    expect(clean.mixer.echo).toBe(0.333);
  });

  it("falls back field by field on bad types", () => {
    const clean = sanitizeMix({
      presetId: 7,
      key: "4",
      scaleId: "blues",
      bpm: Number.NaN,
      seed: -12,
      master: Number.POSITIVE_INFINITY,
      mixer: { pad: "loud", pluck: null },
      extra: "ignored",
    });
    expect(clean).toEqual(DEFAULT_MIX);
    expect("extra" in clean).toBe(false);
  });

  it("replaces a non-object mixer wholesale", () => {
    expect(sanitizeMix({ bpm: 90, mixer: "loud" })).toEqual({ ...DEFAULT_MIX, bpm: 90 });
  });

  it("keeps full uint32 seeds and floors fractions", () => {
    expect(sanitizeMix({ seed: 4294967295 }).seed).toBe(4294967295);
    expect(sanitizeMix({ seed: 0 }).seed).toBe(0);
    expect(sanitizeMix({ seed: 88.99 }).seed).toBe(88);
  });

  it("rounds tempo to a whole and mixer values to thousandths", () => {
    const clean = sanitizeMix({ bpm: 71.6, master: 0.12345, mixer: { pad: 0.12345 } });
    expect(clean.bpm).toBe(72);
    expect(clean.master).toBe(0.123);
    expect(clean.mixer.pad).toBe(0.123);
  });
});

describe("persistence", () => {
  it("saves and reloads a mix through the versioned key", () => {
    const storage = new MemoryStorage();
    const mix = {
      ...DEFAULT_MIX,
      presetId: "nebula",
      key: 5,
      bpm: 77,
      seed: 424242,
      master: 0.66,
      mixer: { ...DEFAULT_MIX.mixer, air: 0.81, space: 0.1234 },
    };
    saveMix(mix, storage);
    expect(storage.data.has(MIX_KEY)).toBe(true);
    expect(MIX_KEY).toBe("lilt.mix.v1");
    const loaded = loadMix(storage);
    expect(loaded).toEqual(sanitizeMix(mix));
    expect(loaded.bpm).toBe(77);
    expect(loaded.mixer.air).toBe(0.81);
    expect(loaded.mixer.space).toBe(0.123);
  });

  it("returns defaults when nothing is stored", () => {
    expect(loadMix(new MemoryStorage())).toEqual(DEFAULT_MIX);
    expect(loadMix(null)).toEqual(DEFAULT_MIX);
    expect(loadMix(undefined)).toEqual(DEFAULT_MIX);
  });

  it("recovers from corrupt JSON and cleans partially valid data", () => {
    const storage = new MemoryStorage();
    storage.setItem(MIX_KEY, "{not json");
    expect(loadMix(storage)).toEqual(DEFAULT_MIX);

    storage.setItem(MIX_KEY, JSON.stringify({ bpm: 999, unknown: true }));
    const loaded = loadMix(storage);
    expect(loaded).toEqual({ ...DEFAULT_MIX, bpm: BPM_MAX });
  });

  it("never throws when storage is blocked or missing", () => {
    const blocked = new ThrowingStorage();
    expect(loadMix(blocked)).toEqual(DEFAULT_MIX);
    expect(() => saveMix(DEFAULT_MIX, blocked)).not.toThrow();
    expect(() => saveMix(DEFAULT_MIX, null)).not.toThrow();
  });
});

describe("randomSeed", () => {
  it("returns human-sized integer seeds", () => {
    const seeds = new Set<number>();
    for (let i = 0; i < 30; i++) {
      const seed = randomSeed();
      expect(Number.isInteger(seed)).toBe(true);
      expect(seed).toBeGreaterThanOrEqual(1000);
      expect(seed).toBeLessThan(901000);
      seeds.add(seed);
    }
    expect(seeds.size).toBeGreaterThan(15);
  });
});

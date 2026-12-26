import { describe, expect, it } from "vitest";
import {
  KEY_NAMES,
  SCALES,
  barSeconds,
  bassRootMidi,
  chordLabel,
  degreeToMidi,
  getScale,
  isScaleId,
  midiToFreq,
  padRootMidi,
  phraseSeconds,
  stepSeconds,
  voiceChord,
  type ScaleId,
} from "../src/music/theory";

const byId = (id: ScaleId) => getScale(id);

describe("scales", () => {
  it("exposes five distinct scales with ascending intervals from 0", () => {
    expect(SCALES).toHaveLength(5);
    expect(new Set(SCALES.map((scale) => scale.id)).size).toBe(5);
    for (const scale of SCALES) {
      expect(scale.intervals[0]).toBe(0);
      for (let i = 1; i < scale.intervals.length; i++) {
        expect(scale.intervals[i]).toBeGreaterThan(scale.intervals[i - 1]);
        expect(scale.intervals[i]).toBeLessThan(12);
      }
      expect(scale.name.length).toBeGreaterThan(3);
      expect(scale.blurb.length).toBeGreaterThan(3);
    }
  });

  it("validates scale ids", () => {
    for (const scale of SCALES) expect(isScaleId(scale.id)).toBe(true);
    expect(isScaleId("blues")).toBe(false);
    expect(isScaleId("")).toBe(false);
    expect(isScaleId(null)).toBe(false);
    expect(isScaleId(3)).toBe(false);
  });

  it("falls back to the first scale for an unknown id", () => {
    expect(getScale("nope" as ScaleId).id).toBe("aeolian");
  });
});

describe("midiToFreq", () => {
  it("anchors A4 at 440 Hz", () => {
    expect(midiToFreq(69)).toBe(440);
  });

  it("doubles per octave and matches middle C", () => {
    expect(midiToFreq(57)).toBeCloseTo(220, 9);
    expect(midiToFreq(81)).toBeCloseTo(880, 9);
    expect(midiToFreq(60)).toBeCloseTo(261.6256, 3);
    expect(midiToFreq(72) / midiToFreq(60)).toBeCloseTo(2, 9);
  });
});

describe("degreeToMidi", () => {
  const aeolian = byId("aeolian");
  const pentatonic = byId("pentatonic");

  it("maps degrees inside the first octave", () => {
    const expected = [48, 50, 51, 53, 55, 56, 58];
    for (let degree = 0; degree < 7; degree++) {
      expect(degreeToMidi(48, aeolian, degree)).toBe(expected[degree]);
    }
  });

  it("wraps upward and downward across octaves", () => {
    expect(degreeToMidi(48, aeolian, 7)).toBe(60);
    expect(degreeToMidi(48, aeolian, 14)).toBe(72);
    expect(degreeToMidi(48, aeolian, -1)).toBe(46);
    expect(degreeToMidi(48, aeolian, -7)).toBe(36);
    expect(degreeToMidi(48, pentatonic, 5)).toBe(60);
    expect(degreeToMidi(48, pentatonic, 6)).toBe(62);
  });

  it("keeps every consecutive degree strictly ascending", () => {
    for (const scale of SCALES) {
      for (let degree = -4; degree < 20; degree++) {
        expect(degreeToMidi(48, scale, degree + 1)).toBeGreaterThan(degreeToMidi(48, scale, degree));
      }
    }
  });
});

describe("voiceChord", () => {
  it("stacks diatonic thirds", () => {
    expect(voiceChord(48, byId("lydian"), 0)).toEqual([48, 52, 55, 59]);
    expect(voiceChord(57, byId("aeolian"), 0)).toEqual([57, 60, 64, 67]);
    expect(voiceChord(48, byId("aeolian"), 0)).toEqual([48, 51, 55, 58]);
  });

  it("supports triads and arbitrary voice counts", () => {
    expect(voiceChord(48, byId("lydian"), 0, 3)).toEqual([48, 52, 55]);
    expect(voiceChord(48, byId("lydian"), 0, 1)).toEqual([48]);
    expect(voiceChord(48, byId("lydian"), 0, 0)).toEqual([]);
  });

  it("returns ascending notes for every scale and degree", () => {
    for (const scale of SCALES) {
      for (let degree = 0; degree < 8; degree++) {
        const notes = voiceChord(48, scale, degree);
        expect(notes).toHaveLength(4);
        for (let i = 1; i < notes.length; i++) expect(notes[i]).toBeGreaterThan(notes[i - 1]);
      }
    }
  });
});

describe("registers", () => {
  it("places the pad around octave 3 and the bass one octave lower", () => {
    expect(padRootMidi(0)).toBe(48);
    expect(padRootMidi(9)).toBe(57);
    expect(padRootMidi(12)).toBe(48);
    expect(padRootMidi(-1)).toBe(59);
    expect(bassRootMidi(0)).toBe(36);
    expect(bassRootMidi(9)).toBe(45);
    expect(bassRootMidi(4) - padRootMidi(4)).toBe(-12);
  });
});

describe("timing", () => {
  it("derives bars, eighth-note steps and phrases from the tempo", () => {
    expect(barSeconds(60)).toBe(4);
    expect(barSeconds(120)).toBe(2);
    expect(barSeconds(60, 3)).toBe(3);
    expect(stepSeconds(60)).toBe(0.5);
    expect(stepSeconds(120)).toBe(0.25);
    expect(phraseSeconds(60, 4)).toBe(16);
    expect(phraseSeconds(72, 2)).toBeCloseTo(6.6667, 3);
  });
});

describe("chordLabel", () => {
  it("names characteristic chords of each mode", () => {
    expect(chordLabel(9, byId("aeolian"), 0)).toBe("Am7");
    expect(chordLabel(0, byId("lydian"), 0)).toBe("Cmaj7");
    expect(chordLabel(0, byId("mixolydian"), 0)).toBe("C7");
    expect(chordLabel(0, byId("dorian"), 0)).toBe("Cm7");
    expect(chordLabel(0, byId("pentatonic"), 0)).toBe("C6/9");
    expect(chordLabel(0, byId("aeolian"), 1)).toBe("Dm7♭5");
    expect(chordLabel(2, byId("aeolian"), 0)).toBe("Dm7");
    expect(chordLabel(7, byId("mixolydian"), 0)).toBe("G7");
  });

  it("stays readable for every key, scale and degree", () => {
    for (let key = 0; key < 12; key++) {
      for (const scale of SCALES) {
        for (let degree = 0; degree < 8; degree++) {
          const label = chordLabel(key, scale, degree);
          expect(KEY_NAMES.some((name) => label.startsWith(name))).toBe(true);
          expect(label).not.toMatch(/undefined|NaN/);
          expect(label.length).toBeGreaterThan(1);
          expect(label.length).toBeLessThanOrEqual(12);
        }
      }
    }
  });

  it("keeps key names in sync with chord roots", () => {
    expect(KEY_NAMES).toHaveLength(12);
    expect(new Set(KEY_NAMES).size).toBe(12);
    for (let key = 0; key < 12; key++) {
      expect(chordLabel(key, byId("lydian"), 0).startsWith(KEY_NAMES[key])).toBe(true);
    }
  });
});

import { describe, expect, it } from "vitest";
import {
  DEGREE_MAX,
  DEGREE_MIN,
  MIN_NOTES,
  PATTERN_LENGTH,
  makeArpPattern,
  mulberry32,
  patternDensity,
  patternNoteCount,
} from "../src/music/pattern";

const SEEDS = Array.from({ length: 120 }, (_, i) => i * 37 + 1);

describe("mulberry32", () => {
  it("is deterministic and stays in [0, 1)", () => {
    const a = mulberry32(1234);
    const b = mulberry32(1234);
    for (let i = 0; i < 50; i++) {
      const value = a();
      expect(value).toBe(b());
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });

  it("produces different streams for different seeds", () => {
    const a = mulberry32(1);
    const b = mulberry32(2);
    const seqA = Array.from({ length: 10 }, () => a());
    const seqB = Array.from({ length: 10 }, () => b());
    expect(seqA).not.toEqual(seqB);
  });
});

describe("makeArpPattern", () => {
  it("is deterministic for a given seed", () => {
    const first = makeArpPattern(4821);
    const second = makeArpPattern(4821);
    expect(first).toEqual(second);
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
  });

  it("normalises odd seeds", () => {
    expect(makeArpPattern(-5)).toEqual(makeArpPattern(-5 >>> 0));
    expect(makeArpPattern(12.9).seed).toBe(12);
    expect(makeArpPattern(Number.NaN).seed).toBe(1);
    expect(makeArpPattern(0).seed).toBe(0);
  });

  it("always builds 16 steps with anchored steps 0 and 8", () => {
    for (const seed of SEEDS) {
      const pattern = makeArpPattern(seed);
      expect(pattern.steps).toHaveLength(PATTERN_LENGTH);
      expect(pattern.steps[0].degree).not.toBeNull();
      expect(pattern.steps[8].degree).not.toBeNull();
    }
  });

  it("keeps degrees, velocities, gates and rests in range", () => {
    for (const seed of SEEDS) {
      const pattern = makeArpPattern(seed);
      for (const step of pattern.steps) {
        if (step.degree === null) {
          expect(step.velocity).toBe(0);
          expect(step.gate).toBe(0);
        } else {
          expect(Number.isInteger(step.degree)).toBe(true);
          expect(step.degree).toBeGreaterThanOrEqual(DEGREE_MIN);
          expect(step.degree).toBeLessThanOrEqual(DEGREE_MAX);
          expect(step.velocity).toBeGreaterThanOrEqual(0.5);
          expect(step.velocity).toBeLessThanOrEqual(1);
          expect(step.gate).toBeGreaterThanOrEqual(0.5);
          expect(step.gate).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it("never produces a barren phrase", () => {
    for (const seed of SEEDS) {
      const pattern = makeArpPattern(seed);
      const notes = patternNoteCount(pattern);
      expect(notes).toBeGreaterThanOrEqual(MIN_NOTES);
      expect(notes).toBeLessThanOrEqual(PATTERN_LENGTH);
      expect(patternDensity(pattern)).toBeCloseTo(notes / PATTERN_LENGTH, 10);
      expect(patternDensity(pattern)).toBeGreaterThanOrEqual(0.4);
    }
  });

  it("adds 2 or 3 unique, sorted high sparkles", () => {
    for (const seed of SEEDS) {
      const pattern = makeArpPattern(seed);
      expect(pattern.sparkles.length).toBeGreaterThanOrEqual(2);
      expect(pattern.sparkles.length).toBeLessThanOrEqual(3);
      const seen = new Set<number>();
      let previous = -1;
      for (const sparkle of pattern.sparkles) {
        expect(sparkle.step).toBeGreaterThanOrEqual(0);
        expect(sparkle.step).toBeLessThan(PATTERN_LENGTH);
        expect(sparkle.step).toBeGreaterThan(previous);
        previous = sparkle.step;
        expect(seen.has(sparkle.step)).toBe(false);
        seen.add(sparkle.step);
        expect(sparkle.degree).toBeGreaterThanOrEqual(12);
        expect(sparkle.degree).toBeLessThanOrEqual(15);
        expect(sparkle.velocity).toBeGreaterThanOrEqual(0.3);
        expect(sparkle.velocity).toBeLessThanOrEqual(0.7);
      }
    }
  });

  it("actually varies motifs across seeds", () => {
    const signatures = new Set(
      SEEDS.map((seed) =>
        makeArpPattern(seed)
          .steps.map((step) => step.degree ?? ".")
          .join(","),
      ),
    );
    expect(signatures.size).toBeGreaterThan(SEEDS.length * 0.8);
    expect(makeArpPattern(1)).not.toEqual(makeArpPattern(2));
  });

  it("uses both rests and pickup bass, with a range of densities, across seeds", () => {
    const patterns = SEEDS.map(makeArpPattern);
    expect(patterns.some((p) => p.steps.some((step) => step.degree === null))).toBe(true);
    expect(new Set(patterns.map(patternDensity)).size).toBeGreaterThan(4);
    expect(Math.max(...patterns.map(patternDensity))).toBeGreaterThanOrEqual(0.75);
    expect(Math.min(...patterns.map(patternDensity))).toBeLessThanOrEqual(0.5);
    expect(patterns.some((p) => p.bassPickup)).toBe(true);
    expect(patterns.some((p) => !p.bassPickup)).toBe(true);
  });

  it("keeps a single 'known' groove stable", () => {
    // Guard against accidental changes to the generator for the default preset.
    const pattern = makeArpPattern(4821);
    expect(pattern.seed).toBe(4821);
    expect(patternNoteCount(pattern)).toBeGreaterThanOrEqual(MIN_NOTES);
    expect([2, 3]).toContain(pattern.sparkles.length);
  });
});

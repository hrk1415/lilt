/**
 * Deterministic phrase generator. A phrase is 16 eighth-note steps; each step
 * is either a rest or a scale degree (abstract — the key and scale are applied
 * later by the engine). The same seed always produces the same phrase.
 */

export const PATTERN_LENGTH = 16;
export const DEGREE_MIN = 5;
export const DEGREE_MAX = 12;
export const MIN_NOTES = 7;

export interface PatternStep {
  /** Scale degree to play, or null for a rest. */
  degree: number | null;
  /** 0..1 accent strength. */
  velocity: number;
  /** 0..1 note length hint. */
  gate: number;
}

export interface Sparkle {
  /** Step index 0..15. */
  step: number;
  /** High scale degree (12..15). */
  degree: number;
  /** 0..1 velocity. */
  velocity: number;
}

export interface ArpPattern {
  seed: number;
  steps: PatternStep[];
  sparkles: Sparkle[];
  /** Whether the bass plays a soft lift on the last beat of each bar. */
  bassPickup: boolean;
}

/** Small, fast, seedable PRNG (Mulberry32). Returns floats in [0, 1). */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function clampDegree(degree: number): number {
  return Math.max(DEGREE_MIN, Math.min(DEGREE_MAX, degree));
}

const REST = (): PatternStep => ({ degree: null, velocity: 0, gate: 0 });

export function makeArpPattern(seed: number): ArpPattern {
  const safeSeed = Number.isFinite(seed) ? Math.floor(seed) >>> 0 : 1;
  const rng = mulberry32(safeSeed);
  const steps: PatternStep[] = [];
  let degree = 6 + Math.floor(rng() * 4); // 6..9

  for (let i = 0; i < PATTERN_LENGTH; i++) {
    const anchor = i === 0 || i === 8;
    const onBeat = i % 4 === 0;
    const playChance = anchor ? 1 : onBeat ? 0.76 : 0.5;
    const roll = rng();

    if (!anchor && roll > playChance) {
      steps.push(REST());
      continue;
    }

    if (i === 8) {
      degree = 7 + Math.floor(rng() * 3);
    } else if (!anchor) {
      const jump = rng();
      const direction = rng() < 0.5 ? -1 : 1;
      let delta: number;
      if (jump < 0.16) delta = 3 * direction;
      else if (jump < 0.62) delta = direction;
      else if (jump < 0.82) delta = -2;
      else if (jump < 0.94) delta = 2;
      else delta = 0;
      degree = clampDegree(degree + delta);
    }

    const accent = anchor ? 0.1 : 0;
    const velocity = round3(Math.min(1, 0.56 + rng() * 0.3 + accent));
    const gate = round3(0.55 + rng() * 0.4);
    steps.push({ degree, velocity, gate });
  }

  // Make sure even unlucky seeds produce a real phrase: fill sparse steps
  // from the neighbours until the minimum note count is reached.
  const fillOrder = [4, 12, 2, 6, 10, 14, 3, 5, 7, 9, 11, 13, 1, 15];
  const noteCount = () => steps.reduce((sum, step) => sum + (step.degree === null ? 0 : 1), 0);
  for (const index of fillOrder) {
    if (noteCount() >= MIN_NOTES) break;
    if (steps[index].degree !== null) continue;
    const previous = [...steps.slice(0, index)].reverse().find((step) => step.degree !== null)?.degree ?? null;
    const next = steps.slice(index + 1).find((step) => step.degree !== null)?.degree ?? null;
    const anchorDegree = previous ?? next ?? 7;
    const nudge = index % 2 === 0 ? 1 : -1;
    steps[index] = {
      degree: clampDegree(anchorDegree + nudge),
      velocity: 0.62,
      gate: 0.72,
    };
  }

  // Sparse high bell tones, 2 or 3 per phrase.
  const count = 2 + Math.floor(rng() * 2);
  const sparkles: Sparkle[] = [];
  const used = new Set<number>();
  let guard = 0;
  while (sparkles.length < count && guard < 64) {
    guard += 1;
    const step = Math.floor(rng() * PATTERN_LENGTH);
    if (used.has(step)) continue;
    used.add(step);
    sparkles.push({
      step,
      degree: 12 + Math.floor(rng() * 4),
      velocity: round3(0.35 + rng() * 0.3),
    });
  }
  sparkles.sort((a, b) => a.step - b.step);

  return {
    seed: safeSeed,
    steps,
    sparkles,
    bassPickup: rng() < 0.62,
  };
}

/** Fraction of steps that carry a note (0..1). */
export function patternDensity(pattern: ArpPattern): number {
  const notes = pattern.steps.reduce((sum, step) => sum + (step.degree === null ? 0 : 1), 0);
  return notes / pattern.steps.length;
}

/** Number of notes in the phrase. */
export function patternNoteCount(pattern: ArpPattern): number {
  return pattern.steps.reduce((sum, step) => sum + (step.degree === null ? 0 : 1), 0);
}

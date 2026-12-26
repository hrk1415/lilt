/**
 * Lilt's generative audio engine. Four synthesized voices (pad, pluck, bass,
 * air) are scheduled with a small look-ahead clock and routed through a
 * generated reverb, a tempo-synced feedback delay and a compressor. No audio
 * files are loaded; everything is built from Web Audio primitives.
 */
import { getProgression, type MixSettings } from "../music/mix";
import { PATTERN_LENGTH, makeArpPattern, type ArpPattern } from "../music/pattern";
import {
  degreeToMidi,
  getScale,
  midiToFreq,
  padRootMidi,
  stepSeconds,
  voiceChord,
} from "../music/theory";

export interface StepInfo {
  /** Position inside the 16-step phrase (0..15). */
  step: number;
  /** Scale degree of the chord currently sounding. */
  chordDegree: number;
  /** Index into the progression (0..3). */
  chordSlot: number;
}

export interface EngineEvents {
  onStep?: (info: StepInfo) => void;
}

interface Graph {
  master: GainNode;
  compressor: DynamicsCompressorNode;
  analyser: AnalyserNode;
  streamDest: MediaStreamAudioDestinationNode;
  busPad: GainNode;
  busPluck: GainNode;
  busBass: GainNode;
  busAir: GainNode;
  reverbWet: GainNode;
  delay: DelayNode;
  delayWet: GainNode;
  persistent: AudioScheduledSourceNode[];
}

const TICK_MS = 25;
const LOOKAHEAD = 0.15;
const STOP_FADE_MS = 230;

function disconnectAll(nodes: AudioNode[]): void {
  for (const node of nodes) {
    try {
      node.disconnect();
    } catch {
      // Node was already torn down with its context.
    }
  }
}

/** Procedural stereo reverb impulse: darkened noise with an exponential tail. */
function createImpulse(ctx: BaseAudioContext, seconds = 3.2, decay = 2.6): AudioBuffer {
  const rate = ctx.sampleRate;
  const length = Math.max(1, Math.floor(rate * seconds));
  const impulse = ctx.createBuffer(2, length, rate);
  const fadeIn = Math.max(1, Math.floor(rate * 0.012));
  for (let channel = 0; channel < 2; channel++) {
    const data = impulse.getChannelData(channel);
    let lowpassed = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      lowpassed += 0.38 * (white - lowpassed);
      const progress = i / length;
      const envelope = Math.pow(1 - progress, decay) * (i < fadeIn ? i / fadeIn : 1);
      data[i] = lowpassed * envelope;
    }
  }
  return impulse;
}

/** Seamless-ish loop of soft brown noise used for the "air" layer. */
function createAirBuffer(ctx: BaseAudioContext, seconds = 6): AudioBuffer {
  const rate = ctx.sampleRate;
  const length = Math.max(1, Math.floor(rate * seconds));
  const buffer = ctx.createBuffer(1, length, rate);
  const data = buffer.getChannelData(0);
  let last = 0;
  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1;
    last = (last + 0.02 * white) / 1.02;
    data[i] = last * 3.2;
  }
  // Cross-fade the loop seam so the air layer never clicks.
  const fade = Math.min(Math.floor(rate * 0.2), Math.floor(length / 4));
  for (let i = 0; i < fade; i++) {
    const t = i / fade;
    data[length - fade + i] = data[length - fade + i] * (1 - t) + data[i] * t;
  }
  return buffer;
}

export class LiltEngine {
  private ctx: AudioContext | null = null;
  private graph: Graph | null = null;
  private timer: number | null = null;
  private stepIndex = 0;
  private nextStepTime = 0;
  private running = false;
  private starting = false;
  private startToken = 0;
  private pattern: ArpPattern | null = null;
  private patternSeed = -1;
  private config: MixSettings;
  private events: EngineEvents;
  private uiTimers = new Set<number>();
  /** Pending delayed-teardown callbacks, keyed by timeout id. */
  private finishing = new Map<number, () => void>();

  constructor(config: MixSettings, events: EngineEvents = {}) {
    this.config = config;
    this.events = events;
  }

  get isRunning(): boolean {
    return this.running;
  }

  getAnalyser(): AnalyserNode | null {
    return this.graph?.analyser ?? null;
  }

  getStream(): MediaStream | null {
    return this.graph?.streamDest.stream ?? null;
  }

  /** Apply new settings live. Mixer/fx change immediately; notes pick up the rest on the next step. */
  update(next: MixSettings): void {
    this.config = next;
    if (this.ctx && this.graph) this.applyMix(this.graph, this.ctx.currentTime, false);
  }

  async start(): Promise<boolean> {
    if (this.running || this.starting) return this.running;
    const Ctor =
      typeof window !== "undefined"
        ? window.AudioContext ??
          (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        : undefined;
    if (!Ctor) return false;

    const token = ++this.startToken;
    this.starting = true;
    let ctx: AudioContext | null = null;
    try {
      ctx = new Ctor();
      await ctx.resume();
      if (token !== this.startToken || !this.starting) {
        // stop() or dispose() raced with resume().
        const stale = ctx;
        try {
          void stale.close().catch(() => undefined);
        } catch {
          // already closed
        }
        return false;
      }
      this.starting = false;
      this.ctx = ctx;
      this.stepIndex = 0;
      this.patternSeed = -1;
      this.ensurePattern();
      this.graph = this.buildGraph(ctx);
      this.running = true;
      this.nextStepTime = ctx.currentTime + 0.12;
      this.timer = window.setInterval(() => this.tick(), TICK_MS);
      this.tick();
      return true;
    } catch (error) {
      console.error("Lilt: audio could not start", error);
      if (ctx) {
        try {
          void ctx.close().catch(() => undefined);
        } catch {
          // ignore
        }
      }
      if (token === this.startToken) {
        this.starting = false;
        this.running = false;
        this.ctx = null;
        this.graph = null;
      }
      return false;
    }
  }

  stop(): void {
    this.starting = false;
    this.startToken += 1;
    this.running = false;
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
    this.clearUiTimers();

    const ctx = this.ctx;
    const graph = this.graph;
    this.ctx = null;
    this.graph = null;
    if (!ctx) return;

    if (ctx.state === "closed") return;

    try {
      const now = ctx.currentTime;
      graph?.master.gain.cancelScheduledValues(now);
      if (graph) {
        graph.master.gain.setValueAtTime(Math.max(0.0001, graph.master.gain.value), now);
        graph.master.gain.linearRampToValueAtTime(0.0001, now + 0.16);
      }
    } catch {
      // Fall through to closing the context.
    }

    let id = 0;
    const finish = () => {
      if (id) this.finishing.delete(id);
      if (graph) {
        for (const source of graph.persistent) {
          try {
            source.stop();
          } catch {
            // already stopped
          }
        }
      }
      try {
        void ctx.close().catch(() => undefined);
      } catch {
        // already closed
      }
    };
    id = window.setTimeout(finish, STOP_FADE_MS);
    this.finishing.set(id, () => {
      window.clearTimeout(id);
      finish();
    });
  }

  /** Tear everything down immediately (component unmount). */
  dispose(): void {
    this.stop();
    for (const cancel of [...this.finishing.values()]) cancel();
    this.finishing.clear();
  }

  // ---------------------------------------------------------------- mixing

  private setParam(param: AudioParam, value: number, now: number, immediate: boolean): void {
    if (immediate) {
      param.cancelScheduledValues(now);
      param.value = value;
      return;
    }
    try {
      param.setTargetAtTime(value, now, 0.06);
    } catch {
      param.value = value;
    }
  }

  private applyMix(graph: Graph, now: number, immediate: boolean): void {
    const mix = this.config.mixer;
    this.setParam(graph.master.gain, 0.9 * this.config.master, now, immediate);
    this.setParam(graph.busPad.gain, 0.8 * mix.pad, now, immediate);
    this.setParam(graph.busPluck.gain, 0.62 * mix.pluck, now, immediate);
    this.setParam(graph.busBass.gain, 0.5 * mix.bass, now, immediate);
    this.setParam(graph.busAir.gain, 0.24 * mix.air, now, immediate);
    this.setParam(graph.reverbWet.gain, 0.95 * mix.space, now, immediate);
    this.setParam(graph.delayWet.gain, 0.85 * mix.echo, now, immediate);
    const delayTime = Math.min(1.4, stepSeconds(this.config.bpm) * 1.5);
    this.setParam(graph.delay.delayTime, delayTime, now, immediate);
  }

  private buildGraph(ctx: AudioContext): Graph {
    const master = ctx.createGain();
    master.gain.value = 0.0001;

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -18;
    compressor.knee.value = 24;
    compressor.ratio.value = 3.2;
    compressor.attack.value = 0.008;
    compressor.release.value = 0.28;

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.82;
    analyser.minDecibels = -92;
    analyser.maxDecibels = -18;

    const streamDest = ctx.createMediaStreamDestination();

    master.connect(compressor);
    compressor.connect(ctx.destination);
    compressor.connect(streamDest);
    compressor.connect(analyser);

    const makeBus = () => {
      const gain = ctx.createGain();
      gain.gain.value = 0.0001;
      return gain;
    };
    const busPad = makeBus();
    const busPluck = makeBus();
    const busBass = makeBus();
    const busAir = makeBus();

    // Pad tone: gentle low-pass with a very slow sweep.
    const padTone = ctx.createBiquadFilter();
    padTone.type = "lowpass";
    padTone.frequency.value = 1080;
    padTone.Q.value = 0.6;
    const padLfo = ctx.createOscillator();
    padLfo.frequency.value = 0.055;
    const padLfoDepth = ctx.createGain();
    padLfoDepth.gain.value = 300;
    padLfo.connect(padLfoDepth);
    padLfoDepth.connect(padTone.frequency);
    padLfo.start();
    busPad.connect(padTone);

    // Shared reverb.
    const reverbSend = ctx.createGain();
    reverbSend.gain.value = 1;
    const convolver = ctx.createConvolver();
    convolver.buffer = createImpulse(ctx);
    const reverbWet = ctx.createGain();
    reverbWet.gain.value = 0.0001;
    reverbSend.connect(convolver);
    convolver.connect(reverbWet);
    reverbWet.connect(master);

    const padToVerb = ctx.createGain();
    padToVerb.gain.value = 0.34;
    padTone.connect(padToVerb);
    padToVerb.connect(reverbSend);

    const pluckToVerb = ctx.createGain();
    pluckToVerb.gain.value = 0.42;
    busPluck.connect(pluckToVerb);
    pluckToVerb.connect(reverbSend);

    const airToVerb = ctx.createGain();
    airToVerb.gain.value = 0.5;
    busAir.connect(airToVerb);
    airToVerb.connect(reverbSend);

    // Tempo-synced feedback delay fed by the pluck bus.
    const delay = ctx.createDelay(2);
    delay.delayTime.value = 0.42;
    const pluckToDelay = ctx.createGain();
    pluckToDelay.gain.value = 0.34;
    const delayFeedback = ctx.createGain();
    delayFeedback.gain.value = 0.36;
    const delayWet = ctx.createGain();
    delayWet.gain.value = 0.0001;
    busPluck.connect(pluckToDelay);
    pluckToDelay.connect(delay);
    delay.connect(delayFeedback);
    delayFeedback.connect(delay);
    delay.connect(delayWet);
    delayWet.connect(master);

    // Dry paths.
    padTone.connect(master);
    busPluck.connect(master);
    busBass.connect(master);
    busAir.connect(master);

    // Air: looping brown noise through a drifting band-pass with a slow swell.
    const noise = ctx.createBufferSource();
    noise.buffer = createAirBuffer(ctx);
    noise.loop = true;
    const airBand = ctx.createBiquadFilter();
    airBand.type = "bandpass";
    airBand.frequency.value = 640;
    airBand.Q.value = 0.45;
    const airSwell = ctx.createGain();
    airSwell.gain.value = 0.55;
    const airFreqLfo = ctx.createOscillator();
    airFreqLfo.frequency.value = 0.043;
    const airFreqDepth = ctx.createGain();
    airFreqDepth.gain.value = 230;
    airFreqLfo.connect(airFreqDepth);
    airFreqDepth.connect(airBand.frequency);
    airFreqLfo.start();
    const airAmpLfo = ctx.createOscillator();
    airAmpLfo.frequency.value = 0.071;
    const airAmpDepth = ctx.createGain();
    airAmpDepth.gain.value = 0.22;
    airAmpLfo.connect(airAmpDepth);
    airAmpDepth.connect(airSwell.gain);
    airAmpLfo.start();
    noise.connect(airBand);
    airBand.connect(airSwell);
    airSwell.connect(busAir);
    noise.start();

    const graph: Graph = {
      master,
      compressor,
      analyser,
      streamDest,
      busPad,
      busPluck,
      busBass,
      busAir,
      reverbWet,
      delay,
      delayWet,
      persistent: [padLfo, noise, airFreqLfo, airAmpLfo],
    };
    this.applyMix(graph, ctx.currentTime, true);
    return graph;
  }

  // -------------------------------------------------------------- scheduling

  private ensurePattern(): ArpPattern {
    if (!this.pattern || this.patternSeed !== this.config.seed) {
      this.pattern = makeArpPattern(this.config.seed);
      this.patternSeed = this.config.seed;
    }
    return this.pattern;
  }

  private clearUiTimers(): void {
    for (const id of this.uiTimers) window.clearTimeout(id);
    this.uiTimers.clear();
  }

  private tick(): void {
    const ctx = this.ctx;
    if (!ctx || !this.graph || !this.running || ctx.state === "closed") return;
    const now = ctx.currentTime;
    if (this.nextStepTime < now - 0.25) this.nextStepTime = now + 0.06;
    let guard = 0;
    while (this.nextStepTime < now + LOOKAHEAD && guard < 8) {
      guard += 1;
      this.scheduleStep(this.nextStepTime);
      this.nextStepTime += stepSeconds(this.config.bpm);
    }
  }

  private scheduleStep(time: number): void {
    const ctx = this.ctx;
    const graph = this.graph;
    if (!ctx || !graph) return;

    const config = this.config;
    const scale = getScale(config.scaleId);
    const rootMidi = padRootMidi(config.key);
    const pattern = this.ensurePattern();
    const stepDur = stepSeconds(config.bpm);
    const barDur = stepDur * 8;

    const step = ((this.stepIndex % PATTERN_LENGTH) + PATTERN_LENGTH) % PATTERN_LENGTH;
    const barNumber = Math.floor(this.stepIndex / 8);
    const progression = getProgression(config.presetId);
    const chordSlot = ((barNumber % progression.length) + progression.length) % progression.length;
    const chordDegree = progression[chordSlot];

    if (this.stepIndex % 8 === 0) {
      this.schedulePad(graph, time, barDur, scale, rootMidi, chordDegree);
      this.scheduleBass(graph, time, barDur * 0.97, scale, rootMidi - 12, chordDegree, false);
    } else if (this.stepIndex % 8 === 6 && pattern.bassPickup) {
      this.scheduleBass(graph, time, barDur * 0.3, scale, rootMidi - 12, chordDegree + 4, true);
    }

    const note = pattern.steps[step];
    if (note && note.degree !== null) {
      this.schedulePluck(graph, time, scale, rootMidi, note.degree, note.velocity, note.gate);
    }
    for (const sparkle of pattern.sparkles) {
      if (sparkle.step === step) {
        this.scheduleSparkle(graph, time, scale, rootMidi, sparkle.degree, sparkle.velocity);
      }
    }

    const info: StepInfo = { step, chordDegree, chordSlot };
    const delayMs = Math.max(0, (time - ctx.currentTime) * 1000);
    const id = window.setTimeout(() => {
      this.uiTimers.delete(id);
      if (this.running) this.events.onStep?.(info);
    }, delayMs);
    this.uiTimers.add(id);

    this.stepIndex += 1;
  }

  private schedulePad(
    graph: Graph,
    time: number,
    barDur: number,
    scale: ReturnType<typeof getScale>,
    rootMidi: number,
    chordDegree: number,
  ): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const chordGain = ctx.createGain();
    const attack = Math.min(1.5, barDur * 0.42);
    const holdEnd = time + barDur * 0.96;
    const end = time + barDur + 2.3;
    const gain = chordGain.gain;
    gain.setValueAtTime(0.0001, time);
    gain.linearRampToValueAtTime(1, time + attack);
    gain.setValueAtTime(1, holdEnd);
    gain.exponentialRampToValueAtTime(0.0001, end);
    chordGain.connect(graph.busPad);

    const frequencies = voiceChord(rootMidi, scale, chordDegree).map(midiToFreq);
    const nodes: AudioNode[] = [chordGain];
    const oscillators: OscillatorNode[] = [];
    const voices: Array<[OscillatorType, number, number]> = [
      ["triangle", -6, 0.13],
      ["sawtooth", 7, 0.065],
    ];

    for (const freq of frequencies) {
      for (const [type, detune, level] of voices) {
        const osc = ctx.createOscillator();
        osc.type = type;
        osc.frequency.value = freq;
        osc.detune.value = detune;
        const levelGain = ctx.createGain();
        levelGain.gain.value = level;
        osc.connect(levelGain);
        levelGain.connect(chordGain);
        osc.start(time);
        osc.stop(end + 0.05);
        oscillators.push(osc);
        nodes.push(osc, levelGain);
      }
    }

    const last = oscillators[oscillators.length - 1];
    if (last) last.onended = () => disconnectAll(nodes);
  }

  private scheduleBass(
    graph: Graph,
    time: number,
    duration: number,
    scale: ReturnType<typeof getScale>,
    bassRoot: number,
    degree: number,
    pickup: boolean,
  ): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const freq = midiToFreq(degreeToMidi(bassRoot, scale, degree));
    const end = time + Math.max(0.3, duration);
    const peak = pickup ? 0.26 : 0.55;

    const env = ctx.createGain();
    const gain = env.gain;
    gain.setValueAtTime(0.0001, time);
    gain.linearRampToValueAtTime(peak, time + (pickup ? 0.03 : 0.09));
    if (pickup) {
      gain.exponentialRampToValueAtTime(0.0001, end);
    } else {
      gain.exponentialRampToValueAtTime(peak * 0.6, time + Math.max(0.12, duration * 0.55));
      gain.exponentialRampToValueAtTime(0.0001, end);
    }
    env.connect(graph.busBass);

    const sine = ctx.createOscillator();
    sine.type = "sine";
    sine.frequency.value = freq;
    const triangle = ctx.createOscillator();
    triangle.type = "triangle";
    triangle.frequency.value = freq;
    const blend = ctx.createGain();
    blend.gain.value = 0.22;
    sine.connect(env);
    triangle.connect(blend);
    blend.connect(env);

    const stopAt = end + 0.05;
    sine.start(time);
    triangle.start(time);
    sine.stop(stopAt);
    triangle.stop(stopAt);
    sine.onended = () => disconnectAll([sine, triangle, blend, env]);
  }

  private schedulePluck(
    graph: Graph,
    time: number,
    scale: ReturnType<typeof getScale>,
    rootMidi: number,
    degree: number,
    velocity: number,
    gate: number,
  ): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const freq = midiToFreq(degreeToMidi(rootMidi, scale, degree));
    const decay = 0.85 + gate * 1.1;
    const stopAt = time + decay + 0.06;

    const carrier = ctx.createOscillator();
    carrier.type = "sine";
    carrier.frequency.value = freq;

    // Light two-op FM for a glassy, mallet-like attack.
    const modulator = ctx.createOscillator();
    modulator.type = "sine";
    modulator.frequency.value = freq * 2;
    const modDepth = ctx.createGain();
    modDepth.gain.setValueAtTime(freq * 1.35 * (0.5 + velocity * 0.5), time);
    modDepth.gain.exponentialRampToValueAtTime(Math.max(1, freq * 0.06), time + 0.24);
    modulator.connect(modDepth);
    modDepth.connect(carrier.frequency);

    const shimmer = ctx.createOscillator();
    shimmer.type = "triangle";
    shimmer.frequency.value = freq * 2;
    const shimmerGain = ctx.createGain();
    shimmerGain.gain.value = 0.1;
    shimmer.connect(shimmerGain);

    const amp = ctx.createGain();
    const peak = Math.max(0.0002, velocity * 0.5);
    amp.gain.setValueAtTime(0.0001, time);
    amp.gain.linearRampToValueAtTime(peak, time + 0.007);
    amp.gain.exponentialRampToValueAtTime(0.0001, time + decay);
    carrier.connect(amp);
    shimmerGain.connect(amp);
    amp.connect(graph.busPluck);

    carrier.start(time);
    modulator.start(time);
    shimmer.start(time);
    carrier.stop(stopAt);
    modulator.stop(stopAt);
    shimmer.stop(stopAt);
    carrier.onended = () => disconnectAll([carrier, modulator, modDepth, shimmer, shimmerGain, amp]);
  }

  private scheduleSparkle(
    graph: Graph,
    time: number,
    scale: ReturnType<typeof getScale>,
    rootMidi: number,
    degree: number,
    velocity: number,
  ): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const freq = midiToFreq(degreeToMidi(rootMidi, scale, degree));
    const decay = 2.4;
    const stopAt = time + decay + 0.05;

    const amp = ctx.createGain();
    const peak = Math.max(0.0002, velocity * 0.3);
    amp.gain.setValueAtTime(0.0001, time);
    amp.gain.linearRampToValueAtTime(peak, time + 0.015);
    amp.gain.exponentialRampToValueAtTime(0.0001, time + decay);
    amp.connect(graph.busPluck);

    const fundamental = ctx.createOscillator();
    fundamental.type = "sine";
    fundamental.frequency.value = freq;
    const overtone = ctx.createOscillator();
    overtone.type = "sine";
    overtone.frequency.value = freq * 2.004;
    const overtoneGain = ctx.createGain();
    overtoneGain.gain.value = 0.24;
    fundamental.connect(amp);
    overtone.connect(overtoneGain);
    overtoneGain.connect(amp);

    fundamental.start(time);
    overtone.start(time);
    fundamental.stop(stopAt);
    overtone.stop(stopAt);
    fundamental.onended = () => disconnectAll([fundamental, overtone, overtoneGain, amp]);
  }
}

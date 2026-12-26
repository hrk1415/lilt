import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  AudioLines,
  Circle,
  Disc3,
  Download,
  Pause,
  Play,
  Shuffle,
  SlidersHorizontal,
  Square,
  Waves,
} from "lucide-react";
import { LiltEngine, type StepInfo } from "./audio/engine";
import {
  extensionForMime,
  formatBytes,
  formatDuration,
  pickRecordingMime,
  recordingFilename,
} from "./audio/format";
import { Fader } from "./components/Fader";
import { BeaconCard } from "./components/BeaconCard";
import { Visualizer } from "./components/Visualizer";
import {
  BPM_MAX,
  BPM_MIN,
  PRESETS,
  getProgression,
  loadMix,
  matchesPreset,
  mixFromPreset,
  randomSeed,
  saveMix,
  type FxId,
  type LayerId,
  type MixSettings,
  type Preset,
} from "./music/mix";
import { makeArpPattern, patternDensity, patternNoteCount } from "./music/pattern";
import { KEY_NAMES, SCALES, chordLabel, getScale } from "./music/theory";

interface Take {
  url: string;
  name: string;
  bytes: number;
  seconds: number;
  mime: string;
}

interface SoundLayer {
  id: LayerId;
  label: string;
  accent: string;
}

interface SoundFx {
  id: FxId;
  label: string;
  accent: string;
}

const LAYERS: readonly SoundLayer[] = [
  { id: "pad", label: "Pad", accent: "#b79cff" },
  { id: "pluck", label: "Pluck", accent: "#ff8f6b" },
  { id: "bass", label: "Bass", accent: "#ffd27a" },
  { id: "air", label: "Air", accent: "#72e9ca" },
];

const FX: readonly SoundFx[] = [
  { id: "space", label: "Space", accent: "#9cb8ff" },
  { id: "echo", label: "Echo", accent: "#ff9ccf" },
];

function detectRecordSupport(): boolean {
  if (typeof window === "undefined" || typeof MediaRecorder === "undefined") return false;
  try {
    return pickRecordingMime((mime) => MediaRecorder.isTypeSupported(mime)) !== null;
  } catch {
    return false;
  }
}

export default function App() {
  const [mix, setMix] = useState<MixSettings>(() => loadMix());
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);
  const [step, setStep] = useState<StepInfo | null>(null);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [take, setTake] = useState<Take | null>(null);
  const [recError, setRecError] = useState<string | null>(null);
  const [recordSupported] = useState(detectRecordSupport);

  const mixRef = useRef(mix);
  const engineRef = useRef<LiltEngine | null>(null);
  const playingRef = useRef(false);
  const recordingRef = useRef(false);
  const startingRef = useRef(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const recordStartRef = useRef(0);
  const recordTimerRef = useRef<number | null>(null);
  const discardRef = useRef(false);
  const takeUrlRef = useRef<string | null>(null);

  // Create one engine for the lifetime of the page and wire its step clock to
  // the phrase strip. A ref callback avoids stale closures inside the engine.
  useEffect(() => {
    const engine = new LiltEngine(mixRef.current, {
      onStep: (info) => setStep(info),
    });
    engineRef.current = engine;
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  // Push every settings change straight into the engine and localStorage.
  useEffect(() => {
    mixRef.current = mix;
    engineRef.current?.update(mix);
    saveMix(mix);
  }, [mix]);

  // Release recorder resources and blob URLs if the page unmounts mid-take.
  useEffect(() => {
    return () => {
      if (recordTimerRef.current !== null) {
        window.clearInterval(recordTimerRef.current);
        recordTimerRef.current = null;
      }
      const recorder = recorderRef.current;
      if (recorder && recorder.state !== "inactive") {
        discardRef.current = true;
        try {
          recorder.stop();
        } catch {
          // ignore
        }
      }
      if (takeUrlRef.current) URL.revokeObjectURL(takeUrlRef.current);
      takeUrlRef.current = null;
    };
  }, []);

  const scale = getScale(mix.scaleId);
  const pattern = useMemo(() => makeArpPattern(mix.seed), [mix.seed]);
  const progression = getProgression(mix.presetId);
  const chordDegree = step ? step.chordDegree : progression[0];
  const chordNow = chordLabel(mix.key, scale, chordDegree);
  const noteCount = patternNoteCount(pattern);
  const densityPct = Math.round(patternDensity(pattern) * 100);
  const activeStep = playing && step ? step.step : -1;
  const activeSlot = playing && step ? step.chordSlot : 0;
  const tempoFill = `${(((mix.bpm - BPM_MIN) / (BPM_MAX - BPM_MIN)) * 100).toFixed(1)}%`;

  function setLayer(id: LayerId | FxId, value: number): void {
    setMix((prev) => ({ ...prev, mixer: { ...prev.mixer, [id]: value } }));
  }

  function applyPreset(preset: Preset): void {
    setMix(mixFromPreset(preset));
  }

  function remixPhrase(): void {
    setMix((prev) => ({ ...prev, seed: randomSeed() }));
  }

  function stopRecording(discard = false): void {
    discardRef.current = discard;
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      try {
        recorder.stop();
      } catch {
        // ignore
      }
    }
    if (recordTimerRef.current !== null) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    recordingRef.current = false;
    setRecording(false);
  }

  function startRecording(): void {
    const engine = engineRef.current;
    if (!engine || !engine.isRunning || recordingRef.current) return;
    const stream = engine.getStream();
    if (!stream) return;
    const mime = pickRecordingMime((candidate) => MediaRecorder.isTypeSupported(candidate));
    if (!mime) {
      setRecError("This browser cannot encode audio recordings.");
      return;
    }
    try {
      const recorder = new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 128000 });
      chunksRef.current = [];
      discardRef.current = false;

      recorder.ondataavailable = (event: BlobEvent) => {
        if (event.data && event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onerror = () => {
        if (recordTimerRef.current !== null) {
          window.clearInterval(recordTimerRef.current);
          recordTimerRef.current = null;
        }
        recordingRef.current = false;
        recorderRef.current = null;
        setRecording(false);
        setRecError("Recording failed — the take was discarded.");
      };
      recorder.onstop = () => {
        if (recordTimerRef.current !== null) {
          window.clearInterval(recordTimerRef.current);
          recordTimerRef.current = null;
        }
        recordingRef.current = false;
        recorderRef.current = null;
        setRecording(false);

        const seconds = Math.max(0.1, (performance.now() - recordStartRef.current) / 1000);
        const chunks = chunksRef.current;
        chunksRef.current = [];
        const effectiveMime = recorder.mimeType || mime;
        if (discardRef.current) return;
        if (chunks.length === 0) {
          setRecError("The take came back empty — try recording a little longer.");
          return;
        }
        const blob = new Blob(chunks, { type: effectiveMime });
        const url = URL.createObjectURL(blob);
        if (takeUrlRef.current) URL.revokeObjectURL(takeUrlRef.current);
        takeUrlRef.current = url;
        setTake({
          url,
          name: recordingFilename(mixRef.current.presetId, effectiveMime),
          bytes: blob.size,
          seconds,
          mime: effectiveMime,
        });
        setRecError(null);
      };

      recorder.start(250);
      recorderRef.current = recorder;
      recordStartRef.current = performance.now();
      recordingRef.current = true;
      setRecording(true);
      setRecordSeconds(0);
      setRecError(null);
      recordTimerRef.current = window.setInterval(() => {
        setRecordSeconds(Math.floor((performance.now() - recordStartRef.current) / 1000));
      }, 250);
    } catch (error) {
      console.error("Lilt: recording could not start", error);
      setRecError("Recording could not start in this browser.");
    }
  }

  async function handleTogglePlay(): Promise<void> {
    const engine = engineRef.current;
    if (!engine || startingRef.current) return;

    if (playingRef.current) {
      if (recordingRef.current) stopRecording(false);
      engine.stop();
      playingRef.current = false;
      setPlaying(false);
      setAnalyser(null);
      setStep(null);
      return;
    }

    startingRef.current = true;
    setBusy(true);
    try {
      const ok = await engine.start();
      if (ok) {
        playingRef.current = true;
        setPlaying(true);
        setAnalyser(engine.getAnalyser());
        setAudioError(null);
      } else {
        setAudioError(
          "Audio could not start here. Check that this browser allows Web Audio, then try again.",
        );
      }
    } finally {
      startingRef.current = false;
      setBusy(false);
    }
  }

  // Space toggles playback unless focus is on a control that uses Space itself.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== "Space" || event.repeat || event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.closest("button, input, select, textarea, a, audio, [contenteditable='true']") ||
          target.isContentEditable)
      ) {
        return;
      }
      event.preventDefault();
      void handleTogglePlay();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  return (
    <div className="app" data-preset={mix.presetId}>
      <div className="backdrop" aria-hidden="true" />

      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            <svg viewBox="0 0 40 40" fill="none">
              <rect width="40" height="40" rx="12" fill="url(#lilt-mark)" />
              <circle cx="27.5" cy="13.5" r="4.4" fill="#fff3df" />
              <path
                d="M5 25.5c5.5-5.5 9 2.5 14.5-.8s9.5 4 15.5-3.2"
                stroke="#1a1033"
                strokeWidth="2.6"
                strokeLinecap="round"
              />
              <path
                d="M6.5 31c4.5-4.2 7.5 2 12.5-.6s8 3.2 14.5-2.4"
                stroke="#1a1033"
                strokeWidth="2.2"
                strokeLinecap="round"
                opacity="0.72"
              />
              <defs>
                <linearGradient id="lilt-mark" x1="4" y1="4" x2="36" y2="36">
                  <stop stopColor="#ffe2b8" />
                  <stop offset="1" stopColor="#ff8a6b" />
                </linearGradient>
              </defs>
            </svg>
          </span>
          <div className="brand-copy">
            <h1 className="brand-name">Lilt</h1>
            <p className="brand-tag">Endless ambient, grown live in your browser.</p>
          </div>
        </div>
        <div className={`top-chip${playing ? " is-live" : ""}`} aria-live="polite">
          <span className="status-dot" aria-hidden="true" />
          <span className="top-chip-state">{playing ? "Live" : "Idle"}</span>
          <span className="chip-divider" aria-hidden="true">
            /
          </span>
          <span className="chip-mono">
            {KEY_NAMES[mix.key]} {scale.name} · {mix.bpm} BPM
          </span>
        </div>
      </header>

      <main className="shell">
        <section className="stage" aria-label="Visualizer and transport">
          <Visualizer analyser={analyser} playing={playing} seed={mix.seed} />
          <div className="stage-shade" aria-hidden="true" />

          <div className="stage-top">
            <span className="stage-tag">
              <Waves size={13} aria-hidden="true" />
              {noteCount} notes · {pattern.sparkles.length} sparkles · seed #{String(mix.seed).padStart(4, "0")}
            </span>
            <span className="stage-chord" aria-live="polite">
              {chordNow}
              {step ? ` · step ${String(step.step + 1).padStart(2, "0")}/16` : ""}
            </span>
          </div>

          <div className="stage-bottom">
            <div className="transport">
              <button
                type="button"
                className={`play-btn${playing ? " is-playing" : ""}`}
                onClick={() => void handleTogglePlay()}
                disabled={busy}
                aria-label={playing ? "Pause music" : "Play music"}
                title={playing ? "Pause (Space)" : "Play (Space)"}
              >
                {playing ? (
                  <Pause size={24} fill="currentColor" aria-hidden="true" />
                ) : (
                  <Play size={24} fill="currentColor" aria-hidden="true" />
                )}
              </button>
              <div className="transport-copy">
                <span className="transport-title">
                  {busy ? "Waking the room…" : playing ? "Now blooming" : "Ready when you are"}
                </span>
                <span className="transport-sub">
                  {playing
                    ? `${noteCount}-note phrase over ${progression.length} chords · press Space to pause`
                    : "Press play to grow a chord progression from nothing."}
                </span>
              </div>
            </div>

            <div className="stage-actions">
              <button
                type="button"
                className="stage-btn"
                onClick={remixPhrase}
                title="Generate a new phrase from a fresh seed"
              >
                <Shuffle size={15} aria-hidden="true" />
                Remix phrase
              </button>
              <button
                type="button"
                className={`stage-btn rec-btn${recording ? " is-recording" : ""}`}
                onClick={() => (recording ? stopRecording(false) : startRecording())}
                disabled={!playing || !recordSupported}
                aria-pressed={recording}
                title={
                  !recordSupported
                    ? "Recording is not supported in this browser"
                    : recording
                      ? "Stop and keep this take"
                      : "Record the live mix"
                }
              >
                {recording ? (
                  <Square size={13} fill="currentColor" aria-hidden="true" />
                ) : (
                  <Circle size={13} fill="currentColor" aria-hidden="true" />
                )}
                {recording ? `Stop · ${formatDuration(recordSeconds)}` : "Record"}
              </button>
            </div>
          </div>
        </section>

        {audioError && (
          <p className="alert" role="alert">
            {audioError}
          </p>
        )}

        <div className="lower-grid">
          <div className="col">
            <section className="card sound-card" aria-labelledby="sound-heading">
              <div className="card-head">
                <div>
                  <p className="eyebrow">Room</p>
                  <h2 id="sound-heading" className="card-title">
                    Set the atmosphere
                  </h2>
                </div>
                <AudioLines size={18} className="card-icon" aria-hidden="true" />
              </div>

              <div className="preset-grid" role="group" aria-label="Presets">
                {PRESETS.map((preset) => {
                  const active = matchesPreset(mix, preset);
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      className={`preset-card${active ? " active" : ""}`}
                      data-accent={preset.id}
                      aria-pressed={active}
                      onClick={() => applyPreset(preset)}
                    >
                      <span className="preset-swatch" aria-hidden="true" />
                      <span className="preset-name">{preset.name}</span>
                      <span className="preset-blurb">{preset.blurb}</span>
                    </button>
                  );
                })}
              </div>

              <div className="field-row">
                <label className="field key-field">
                  <span className="field-label">Key</span>
                  <select
                    className="select"
                    value={mix.key}
                    onChange={(event) =>
                      setMix((prev) => ({ ...prev, key: Number(event.target.value) }))
                    }
                  >
                    {KEY_NAMES.map((name, index) => (
                      <option key={name} value={index}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="field grow">
                  <div className="field-head">
                    <label className="field-label" htmlFor="tempo-range">
                      Tempo
                    </label>
                    <output htmlFor="tempo-range" className="field-value">
                      {mix.bpm} BPM
                    </output>
                  </div>
                  <input
                    id="tempo-range"
                    className="range"
                    type="range"
                    min={BPM_MIN}
                    max={BPM_MAX}
                    step={1}
                    value={mix.bpm}
                    style={{ "--fill": tempoFill, "--accent": "#ff8f6b" } as CSSProperties}
                    onChange={(event) =>
                      setMix((prev) => ({ ...prev, bpm: Number(event.target.value) }))
                    }
                  />
                </div>
              </div>

              <div className="scale-block">
                <div className="field-head">
                  <span className="field-label" id="scale-label">
                    Scale
                  </span>
                  <span className="field-note">{scale.blurb}</span>
                </div>
                <div className="scale-row" role="group" aria-labelledby="scale-label">
                  {SCALES.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className={`scale-chip${mix.scaleId === item.id ? " active" : ""}`}
                      aria-pressed={mix.scaleId === item.id}
                      title={item.blurb}
                      onClick={() => setMix((prev) => ({ ...prev, scaleId: item.id }))}
                    >
                      {item.name}
                    </button>
                  ))}
                </div>
              </div>
            </section>

            <section className="card phrase-card" aria-labelledby="phrase-heading">
              <div className="card-head">
                <div>
                  <p className="eyebrow">Phrase</p>
                  <h2 id="phrase-heading" className="card-title">
                    Sixteen steps, never the same twice
                  </h2>
                </div>
                <span className="seed-badge">#{String(mix.seed).padStart(4, "0")}</span>
              </div>

              <div className="step-strip" aria-hidden="true">
                {pattern.steps.map((item, index) => {
                  const sparkles = pattern.sparkles.filter((sparkle) => sparkle.step === index);
                  const position =
                    item.degree === null ? 0 : Math.max(0, Math.min(1, (item.degree - 5) / 7));
                  return (
                    <div
                      key={index}
                      className={`step${index === activeStep ? " active" : ""}${
                        index === 0 || index === 8 ? " anchor" : ""
                      }${item.degree === null ? " rest" : ""}`}
                    >
                      {sparkles.map((sparkle) => (
                        <span
                          key={sparkle.degree}
                          className="step-sparkle"
                          style={{
                            left: `${18 + ((sparkle.degree * 23 + index * 11) % 58)}%`,
                            opacity: 0.45 + sparkle.velocity * 0.6,
                          }}
                        />
                      ))}
                      {item.degree === null ? (
                        <span className="step-rest" />
                      ) : (
                        <span
                          className="step-note"
                          style={{
                            bottom: `calc(10px + ${position.toFixed(3)} * 40px)`,
                            opacity: 0.55 + item.velocity * 0.45,
                          }}
                        />
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="phrase-meta" aria-hidden="true">
                <span>
                  {noteCount} notes · {densityPct}% density
                </span>
                <span className="phrase-legend">
                  <i className="legend-dot" /> note <i className="legend-star" /> sparkle
                </span>
              </div>
              <p className="sr-only">
                Sixteen-step phrase with {noteCount} notes and {pattern.sparkles.length} high
                sparkles. Chord progression:{" "}
                {progression.map((degree) => chordLabel(mix.key, scale, degree)).join(", ")}.
              </p>

              <div className="progression" aria-label="Chord progression, one chord per bar">
                {progression.map((degree, index) => (
                  <div
                    key={index}
                    className={`prog-chip${index === activeSlot ? " active" : ""}`}
                    aria-current={index === activeSlot ? "true" : undefined}
                  >
                    <span className="prog-bar">Bar {index + 1}</span>
                    <span className="prog-name">{chordLabel(mix.key, scale, degree)}</span>
                  </div>
                ))}
              </div>
            </section>
          </div>

          <div className="col">
            <section className="card mixer-card" aria-labelledby="mixer-heading">
              <div className="card-head">
                <div>
                  <p className="eyebrow">Mixer</p>
                  <h2 id="mixer-heading" className="card-title">
                    Balance the four voices
                  </h2>
                </div>
                <SlidersHorizontal size={18} className="card-icon" aria-hidden="true" />
              </div>

              <div className="fader-grid">
                {LAYERS.map((layer) => (
                  <Fader
                    key={layer.id}
                    id={`fader-${layer.id}`}
                    label={layer.label}
                    value={mix.mixer[layer.id]}
                    accent={layer.accent}
                    onChange={(value) => setLayer(layer.id, value)}
                  />
                ))}
              </div>

              <div className="card-divider" />

              <div className="fader-grid">
                {FX.map((fx) => (
                  <Fader
                    key={fx.id}
                    id={`fader-${fx.id}`}
                    label={fx.label}
                    value={mix.mixer[fx.id]}
                    accent={fx.accent}
                    onChange={(value) => setLayer(fx.id, value)}
                  />
                ))}
              </div>

              <div className="card-divider" />

              <Fader
                id="fader-master"
                label="Master volume"
                value={mix.master}
                accent="#fff1dc"
                onChange={(value) => setMix((prev) => ({ ...prev, master: value }))}
              />
            </section>

            <BeaconCard
              onApplySeed={(seed) => setMix((prev) => ({ ...prev, seed }))}
            />

            <section className="card take-card" aria-labelledby="take-heading">
              <div className="card-head">
                <div>
                  <p className="eyebrow">Takes</p>
                  <h2 id="take-heading" className="card-title">
                    Keep a moment of it
                  </h2>
                </div>
                <Disc3 size={18} className="card-icon" aria-hidden="true" />
              </div>

              {take ? (
                <div className="take-body">
                  <audio
                    className="take-audio"
                    controls
                    src={take.url}
                    preload="metadata"
                    aria-label={`Last recording: ${take.name}`}
                  />
                  <div className="take-meta">
                    <span className="take-name" title={take.name}>
                      {take.name}
                    </span>
                    <span className="take-stats">
                      {formatDuration(take.seconds)} · {formatBytes(take.bytes)} ·{" "}
                      {extensionForMime(take.mime).toUpperCase()}
                    </span>
                  </div>
                  <a className="download-btn" href={take.url} download={take.name}>
                    <Download size={16} aria-hidden="true" />
                    Download take
                  </a>
                  <p className="card-note">
                    Only the latest take is kept in this tab. Press Record again for a new one.
                  </p>
                </div>
              ) : (
                <div className="take-empty">
                  <span className="take-orb" aria-hidden="true">
                    <Circle size={13} fill="currentColor" />
                  </span>
                  <p className="take-empty-title">
                    {recording ? `Recording — ${formatDuration(recordSeconds)}` : "No take yet"}
                  </p>
                  <p className="card-note">
                    {recordSupported
                      ? "Press Record while the music plays and Lilt captures the live mix as a file you can download. Nothing leaves this tab."
                      : "MediaRecorder isn't available in this browser, so takes can't be captured here. The synth still plays live."}
                  </p>
                </div>
              )}

              {recording && take && (
                <p className="recording-line" role="status">
                  <span className="rec-dot" aria-hidden="true" />
                  Recording — {formatDuration(recordSeconds)}
                </p>
              )}
              {recError && (
                <p className="alert alert-small" role="alert">
                  {recError}
                </p>
              )}
            </section>
          </div>
        </div>
      </main>

      <footer className="footer">
        <span>Lilt — four synthesized voices, one reverb, one delay, zero samples.</span>
        <span className="footer-keys">
          Developer: <strong>Hasinur</strong> · X:{" "}
          <a href="https://x.com/hasinur1995" target="_blank" rel="noreferrer noopener">
            @hasinur1995
          </a>{" "}
          · GitHub:{" "}
          <a href="https://github.com/hrk1415" target="_blank" rel="noreferrer noopener">
            github.com/hrk1415
          </a>
        </span>
      </footer>
    </div>
  );
}

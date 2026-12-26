# Lilt

A generative ambient music mixer that runs entirely in your browser. Press play and a small Web Audio band starts playing: a warm pad, a glassy plucked phrase, a patient bass and a bed of swinging "air", glued together by a procedurally generated reverb and a tempo-synced echo. Nothing is sampled or streamed — every sound is synthesized live, and you can re-balance, remix and record it as a file, right there in the tab.

No audio files, accounts or API keys. The synth itself stays fully client-side; a bundled Node server (mounted by Vite in dev, `npm start` in production) adds the optional **Primus zkTLS Beacon remix** card — if the API is unreachable, the card says so and the mixer keeps working.

## Run it

```bash
npm install
npm run dev        # http://localhost:5182
```

```bash
npm test           # 56 unit tests (theory, phrase generator, presets/persistence, recording format)
npm run build      # type-check + production bundle in dist/
npm run preview    # serve the production build on :5182
npm start          # tsx server/serve.ts: dist + Primus API on :5182 (override with PORT)
```

## How it works

### The band

Every sound is built from Web Audio primitives and cleaned up after itself:

- **Pad** — a four-note diatonic 7th chord (triangle + detuned saw per voice) through a slowly drifting low-pass, one chord per bar. New chords swell in and fade out over the previous tail.
- **Pluck** — a two-operator FM mallet with a soft octave triangle layer, playing the 16-step phrase; longer gates give longer decays.
- **Bass** — a sine + triangle root one octave under the pad, held for the bar, with an optional pickup at step 7 (`stepIndex % 8 === 6`) on patterns that ask for one.
- **Sparkles** — two or three high sine bells with a slightly detuned overtone, scattered above the phrase.
- **Air** — looping band-limited brown noise that drifts in filter centre and level, for movement without melody.
- **Space & Echo** — a stereo reverb with a generated impulse (darkened decaying noise) and a tempo-synced dotted-eighth feedback delay fed from the pluck bus.

Buses → master gain → compressor → speakers, an `AnalyserNode` (for the visuals) and a `MediaStreamAudioDestinationNode` (for recording). The scheduler wakes every 25 ms with ~150 ms of look-ahead and schedules notes on the audio clock, so timing doesn't depend on React renders. Pressing play creates a fresh `AudioContext`; pausing fades the master in 160 ms and closes the context.

### The phrase

The 16-step phrase is two bars of eighth notes (`stepSeconds = 30 / bpm`). A seed deterministically grows the pattern with `mulberry32`:

- steps 1 and 9 always carry a note, other steps wander between scale degrees 5–12 with seeded rests;
- a top-up pass guarantees at least 7 notes, so no seed is ever sparse;
- 2–3 sparkle steps are chosen from degrees 12–15;
- each seed also decides whether the bass plays a pickup at the end of each bar.

Same seed, same phrase; press **Remix phrase** for a fresh seed. Changing key or scale re-harmonizes the phrase on the next step.

### Presets

Each preset pins a key, scale, tempo, seed, mixer balance and a four-chord progression (chord roots as scale degrees, one bar each):

| Preset | Key & scale | Tempo | Seed | Progression (degrees) | Mood |
| --- | --- | --- | --- | --- | --- |
| Dawn | C Lydian | 68 BPM | 4821 | 0 – 3 – 4 – 3 | Soft light, slow bloom |
| Tide | D Dorian | 58 BPM | 7302 | 0 – 3 – 6 – 4 | Low, patient, rolling |
| Dusk | G Mixolydian | 76 BPM | 9154 | 0 – 6 – 3 – 4 | Warm, hazy, unhurried |
| Nebula | A Pentatonic | 82 BPM | 1260 | 0 – 3 – 1 – 4 | High, glassy, weightless |

Touching any control detaches the mix from the preset (no preset card stays highlighted) until its settings match again. Selecting **Key** (12 roots), **Scale** (Aeolian, Dorian, Lydian, Mixolydian, Pentatonic) or **Tempo** (48–104 BPM) updates the next scheduled step; mixer and FX faders apply live with a short smoothing time constant.

### Visualizer

A full-width canvas: a low pulsing sun, four ribbons (one per bus) whose amplitude and glow follow that bus's frequency band from the analyser, plus drifting dust motes seeded from the phrase seed. When paused it keeps a calm idle drift; `prefers-reduced-motion` freezes the motion. Device pixel ratio is capped at 2 and the canvas is resized through a `ResizeObserver`.

### Recording

With the mix playing, press **Record** to capture the live output via `MediaRecorder` (prefers `audio/webm;codecs=opus`, falls back through `audio/ogg;codecs=opus`, `audio/webm`, `audio/mp4`). Recording stops when you press **Stop** or pause; the take appears as a playable `<audio>` element with a **Download take** link, named like `lilt-dawn-20261224-130501.webm`. Only the latest take is kept, in memory for that tab — nothing is uploaded. If `MediaRecorder` isn't available, the button is disabled and the synth still plays.

### Controls

| Input | Action |
| --- | --- |
| `Space` | Play / pause (ignored while a button, link, select, slider or audio control has focus) |
| Play button | Start / stop the synth |
| Remix phrase | New seed → new phrase, sparkles and bass pickup |
| Record / Stop | Capture the live mix, then audition or download the take |
| Presets, Key, Scale, Tempo | Change musical settings (picked up on the next step / live) |
| Mixer faders | Pad, Pluck, Bass, Air, Space, Echo, Master volume |

The mix (preset id, key, scale, BPM, seed, master and all six faders) is saved to `localStorage` under `lilt.mix.v1` and sanitized on load, so a corrupt or blocked store never stops playback. Recorded takes are intentionally not persisted.

## Project layout

```
src/
  music/
    theory.ts      scales, MIDI/frequency maths, chord voicings, chord labels, timing
    pattern.ts     deterministic seeded 16-step phrase + sparkle generator, density stats
    mix.ts         presets, mix sanitizer, localStorage load/save, random seeds
  audio/
    engine.ts      LiltEngine: graph build, look-ahead scheduler, synth voices, teardown
    format.ts      recording MIME negotiation, extension, duration/byte formatting, filenames
  components/
    Visualizer.tsx canvas sun / ribbons / dust driven by the analyser
    Fader.tsx      labelled range fader with filled track and value output
  App.tsx          transport, presets, controls, phrase strip, mixer, takes
  styles.css       aubergine ink with coral, lilac, mint and cream
tests/
  theory.test.ts   scale invariants, degree/octave wrapping, chord voicings and labels
  pattern.test.ts  determinism, anchors, ranges, note floor, sparkles, variety
  mix.test.ts      presets, sanitizer clamps/fallbacks, storage safety, matching
  format.test.ts   MIME fallback order, extensions, duration/bytes, filenames
```

## Primus zkTLS — Beacon remix

The sidebar/running column includes a **Beacon remix** card backed by a local server-side Primus zkTLS attestor:

- **Endpoints**: `GET /api/primus/status` (attestor mode/config) and `GET /api/primus/beacon` (today's attested beacon).
- **Attestation**: the attestor fetches `https://api.drand.sh/public/latest` with a real HTTPS request, extracts `round` and `randomness` (condition `round != ""`), and derives the phrase seed `0..8999` from the randomness (`BigInt("0x" + randomness) % 9000`).
- **UI** (`src/components/BeaconCard.tsx`): shows the drand round, derived seed (`#0000`), attestor address, verified-by badge and signing mode. **Apply beacon seed #…** calls `onApplySeed(seed)` in `App.tsx`, replacing the current mix seed so the phrase, sparkles and bass pickup are regenerated from that attested randomness. The button stays disabled until the server reports `verification.valid === true`.
- **Modes**: local demo attestor by default (no keys); real Primus Network when `PRIMUS_APP_ID` + `PRIMUS_APP_SECRET` are set. `PRIMUS_STRICT=1` disables the local fallback; optional `PRIMUS_ALGO_MODE` (`wasm`/`native`/`auto`), `PRIMUS_TIMEOUT_MS`, `PRIMUS_LOCAL_PRIVATE_KEY`. The card labels which attestor signed.
- **Failure**: if the API cannot be reached the card shows “Beacon unavailable right now. The rest of Lilt still works offline.”

## Browser support

Works in current Chromium, Firefox and Safari with Web Audio. Recording relies on `MediaRecorder` and a supported audio container (WebM/Opus in Chromium and Firefox, MP4/AAC in Safari); where it is missing, the interface says so and keeps the synth fully usable.

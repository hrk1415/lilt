import { useEffect, useRef } from "react";
import { mulberry32 } from "../music/pattern";

interface VisualizerProps {
  analyser: AnalyserNode | null;
  playing: boolean;
  seed: number;
}

interface Particle {
  x: number;
  y: number;
  r: number;
  vx: number;
  vy: number;
  twinkle: number;
  phase: number;
  warm: boolean;
}

interface RibbonSpec {
  color: [number, number, number];
  offset: number;
  amp: number;
  freq: number;
  speed: number;
  band: number;
  width: number;
}

const RIBBON_STYLES: readonly RibbonSpec[] = [
  { color: [111, 231, 202], offset: -0.07, amp: 44, freq: 0.011, speed: 0.42, band: 2, width: 2.1 },
  { color: [190, 164, 255], offset: 0.0, amp: 60, freq: 0.0085, speed: -0.33, band: 1, width: 2.8 },
  { color: [255, 146, 115], offset: 0.06, amp: 52, freq: 0.0125, speed: 0.27, band: 0, width: 2.5 },
  { color: [255, 224, 180], offset: 0.11, amp: 34, freq: 0.017, speed: -0.2, band: 3, width: 1.6 },
];

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function makeParticles(seed: number): Particle[] {
  const rng = mulberry32((seed ^ 0x9e3779b9) >>> 0);
  const particles: Particle[] = [];
  for (let i = 0; i < 46; i++) {
    particles.push({
      x: rng(),
      y: rng(),
      r: 0.6 + rng() * 1.8,
      vx: (rng() - 0.5) * 0.016,
      vy: 0.006 + rng() * 0.022,
      twinkle: 0.6 + rng() * 2.2,
      phase: rng() * Math.PI * 2,
      warm: rng() > 0.45,
    });
  }
  return particles;
}

/**
 * Canvas visualizer: a low sun, four drifting ribbons that swell with the
 * four synth layers' frequency bands, and slow dust motes. Falls back to a
 * calm idle animation when paused and to a still image when reduced motion
 * is requested.
 */
export function Visualizer({ analyser, playing, seed }: VisualizerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const liveRef = useRef({ analyser, playing });
  liveRef.current = { analyser, playing };
  const particlesRef = useRef<Particle[]>([]);

  useEffect(() => {
    particlesRef.current = makeParticles(seed);
  }, [seed]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext("2d");
    if (!context) return;

    let width = 1;
    let height = 1;
    let dpr = 1;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) return;
      dpr = Math.min(2, window.devicePixelRatio || 1);
      width = rect.width;
      height = rect.height;
      canvas.width = Math.max(1, Math.round(width * dpr));
      canvas.height = Math.max(1, Math.round(height * dpr));
    };
    resize();

    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null;
    observer?.observe(canvas);
    window.addEventListener("resize", resize);

    const reduced =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let frequencyData = new Uint8Array(512);
    const energy = [0.1, 0.09, 0.08, 0.06];
    let raf = 0;
    let previous = performance.now();
    let time = 0;

    const bandAverage = (data: Uint8Array, low: number, high: number): number => {
      const from = Math.max(0, Math.min(data.length - 1, low));
      const to = Math.max(from + 1, Math.min(data.length, high));
      let sum = 0;
      for (let i = from; i < to; i++) sum += data[i];
      return sum / ((to - from) * 255);
    };

    const draw = (now: number) => {
      const dt = Math.min(0.05, Math.max(0, (now - previous) / 1000));
      previous = now;
      if (!reduced) time += dt;

      const live = liveRef.current;
      const targets = [0.1, 0.09, 0.08, 0.06];
      const activeAnalyser = live.analyser;

      if (live.playing && activeAnalyser) {
        if (frequencyData.length !== activeAnalyser.frequencyBinCount) {
          frequencyData = new Uint8Array(activeAnalyser.frequencyBinCount);
        }
        activeAnalyser.getByteFrequencyData(frequencyData);
        targets[0] = clamp01(bandAverage(frequencyData, 1, 6) * 1.6);
        targets[1] = clamp01(bandAverage(frequencyData, 6, 20) * 2.4);
        targets[2] = clamp01(bandAverage(frequencyData, 20, 80) * 3.2);
        targets[3] = clamp01(bandAverage(frequencyData, 80, 240) * 4.6);
      } else {
        targets[0] = 0.17 + 0.05 * Math.sin(time * 0.5);
        targets[1] = 0.14 + 0.05 * Math.sin(time * 0.37 + 1.2);
        targets[2] = 0.11 + 0.05 * Math.sin(time * 0.29 + 2.4);
        targets[3] = 0.08 + 0.04 * Math.sin(time * 0.23 + 3.1);
      }

      for (let i = 0; i < 4; i++) {
        energy[i] += (targets[i] - energy[i]) * (reduced ? 1 : 0.075);
      }

      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      context.clearRect(0, 0, width, height);

      const unit = height / 320;

      // Low sun and its halo.
      const sunX = width * 0.72;
      const sunY = height * 0.34;
      const pulse = 1 + (energy[0] + energy[1]) * 0.32 + (reduced ? 0 : Math.sin(time * 0.55) * 0.03);
      const haloRadius = Math.max(width, height) * 0.36 * pulse;
      const halo = context.createRadialGradient(sunX, sunY, 0, sunX, sunY, haloRadius);
      halo.addColorStop(0, "rgba(255, 222, 185, 0.95)");
      halo.addColorStop(0.16, "rgba(255, 170, 126, 0.7)");
      halo.addColorStop(0.42, "rgba(206, 122, 172, 0.3)");
      halo.addColorStop(0.72, "rgba(118, 88, 190, 0.12)");
      halo.addColorStop(1, "rgba(30, 16, 60, 0)");
      context.fillStyle = halo;
      context.fillRect(0, 0, width, height);

      const discRadius = height * 0.102 * (1 + energy[0] * 0.22) * pulse;
      const disc = context.createLinearGradient(sunX, sunY - discRadius, sunX, sunY + discRadius);
      disc.addColorStop(0, "rgba(255, 247, 231, 0.96)");
      disc.addColorStop(1, "rgba(255, 150, 116, 0.72)");
      context.beginPath();
      context.arc(sunX, sunY, discRadius, 0, Math.PI * 2);
      context.fillStyle = disc;
      context.fill();

      context.beginPath();
      context.arc(sunX, sunY, discRadius * 1.55, 0, Math.PI * 2);
      context.strokeStyle = `rgba(255, 224, 196, ${0.2 + energy[0] * 0.25})`;
      context.lineWidth = 1.2;
      context.stroke();

      // Ribbons — one per synth layer, swelling with that layer's band.
      const baseY = height * 0.63;
      const samples = 72;

      for (let layer = 0; layer < RIBBON_STYLES.length; layer++) {
        const spec = RIBBON_STYLES[layer];
        const level = energy[spec.band];
        const amp = spec.amp * (0.3 + level * 1.45) * unit;
        const yBase =
          baseY + spec.offset * height + (reduced ? 0 : Math.sin(time * 0.23 + layer * 1.7) * 8 * unit);
        const [r, g, b] = spec.color;

        const points: Array<[number, number]> = [];
        for (let i = 0; i <= samples; i++) {
          const u = i / samples;
          const x = u * width;
          const envelope = Math.pow(Math.sin(Math.PI * u), 0.8);
          const phase = x * spec.freq + time * spec.speed + layer * 1.9;
          const y =
            yBase +
            Math.sin(phase) * amp * envelope * 0.72 +
            Math.sin(phase * 2.13 + 1.1) * amp * 0.28 * envelope * (0.6 + level) +
            Math.sin(phase * 0.5 - time * 0.17 + layer) * amp * 0.4 * envelope;
          points.push([x, y]);
        }

        const gradient = context.createLinearGradient(0, 0, width, 0);
        gradient.addColorStop(0, `rgba(${r},${g},${b},0)`);
        gradient.addColorStop(0.18, `rgba(${r},${g},${b},${0.55 + level * 0.35})`);
        gradient.addColorStop(0.55, `rgba(${r},${g},${b},0.85)`);
        gradient.addColorStop(0.86, `rgba(${r},${g},${b},${0.45 + level * 0.3})`);
        gradient.addColorStop(1, `rgba(${r},${g},${b},0)`);

        // Soft body of the ribbon.
        const thickness = (height * 0.032 + level * height * 0.13) * unit;
        context.beginPath();
        for (let i = 0; i < points.length; i++) {
          const [x, y] = points[i];
          if (i === 0) context.moveTo(x, y);
          else context.lineTo(x, y);
        }
        for (let i = points.length - 1; i >= 0; i--) {
          const u = i / samples;
          const taper = Math.pow(Math.sin(Math.PI * u), 0.8);
          context.lineTo(points[i][0], points[i][1] + thickness * taper);
        }
        context.closePath();
        context.globalAlpha = 0.14 + level * 0.2;
        context.fillStyle = gradient;
        context.fill();

        // Bright leading edge.
        context.globalAlpha = 1;
        context.beginPath();
        for (let i = 0; i < points.length; i++) {
          const [x, y] = points[i];
          if (i === 0) context.moveTo(x, y);
          else context.lineTo(x, y);
        }
        context.strokeStyle = gradient;
        context.lineWidth = spec.width + level * 1.4;
        context.lineCap = "round";
        context.lineJoin = "round";
        context.shadowColor = `rgba(${r},${g},${b},0.8)`;
        context.shadowBlur = 12 + level * 24;
        context.stroke();
        context.shadowBlur = 0;
      }

      // Dust motes.
      const particles = particlesRef.current;
      const dustEnergy = 0.3 + energy[3] * 0.7;
      for (const particle of particles) {
        const rawY = particle.y - time * particle.vy;
        const yFraction = ((rawY % 1) + 1) % 1;
        const xFraction = (((particle.x + time * particle.vx) % 1) + 1) % 1;
        const edgeFade = Math.min(1, yFraction * 9, (1 - yFraction) * 9, xFraction * 12, (1 - xFraction) * 12);
        const twinkle = reduced ? 0.65 : 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(time * particle.twinkle + particle.phase));
        const alpha = dustEnergy * twinkle * edgeFade * 0.85;
        if (alpha <= 0.01) continue;
        context.beginPath();
        context.arc(xFraction * width, yFraction * height, particle.r * (0.8 + energy[3] * 0.4), 0, Math.PI * 2);
        context.fillStyle = particle.warm
          ? `rgba(255, 226, 184, ${alpha})`
          : `rgba(214, 198, 255, ${alpha})`;
        context.fill();
      }

      raf = requestAnimationFrame(draw);
    };

    raf = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(raf);
      observer?.disconnect();
      window.removeEventListener("resize", resize);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className="visualizer"
      role="img"
      aria-label="Audio visualizer: a low glowing sun, drifting dust and four ribbons of light that swell with the pad, pluck, bass and air layers."
    />
  );
}

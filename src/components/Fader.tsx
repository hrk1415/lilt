import type { CSSProperties } from "react";

interface FaderProps {
  id: string;
  label: string;
  value: number;
  accent: string;
  onChange: (value: number) => void;
}

/** Accessible horizontal fader (native range input, 0..1) with a filled track. */
export function Fader({ id, label, value, accent, onChange }: FaderProps) {
  const clamped = Math.min(1, Math.max(0, value));
  const percent = Math.round(clamped * 100);
  const style = { "--fill": `${percent}%`, "--accent": accent } as CSSProperties;

  return (
    <div className="fader">
      <div className="fader-head">
        <label htmlFor={id} className="fader-label">
          <span className="fader-dot" aria-hidden="true" />
          {label}
        </label>
        <output htmlFor={id} className="fader-value">
          {percent}
        </output>
      </div>
      <input
        id={id}
        className="range"
        type="range"
        min={0}
        max={1}
        step={0.01}
        value={clamped}
        style={style}
        aria-valuetext={`${percent} percent`}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </div>
  );
}

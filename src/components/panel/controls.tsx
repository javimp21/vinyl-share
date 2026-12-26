import React, { useEffect, useId, useRef } from 'react';
import { Loader2 } from 'lucide-react';
import type { VinylConfig } from '../../types';
import { drawProceduralVinylAlbedoSync } from '../../lib/vinylTexture';

export const Spinner: React.FC<{ size?: number }> = ({ size = 16 }) => (
  <Loader2 size={size} className="spin" aria-hidden="true" />
);

interface SegmentedProps<T extends string> {
  label: string;
  value: T;
  options: Array<[T, string]>;
  onChange: (value: T) => void;
  hint?: string;
}

export function Segmented<T extends string>({ label, value, options, onChange, hint }: SegmentedProps<T>) {
  const id = useId();
  return (
    <div className="field">
      <span className="field-label" id={id}>
        {label}
        {hint && <small>{hint}</small>}
      </span>
      <div className="segmented" role="radiogroup" aria-labelledby={id}>
        {options.map(([val, text]) => (
          <button
            key={val}
            type="button"
            role="radio"
            aria-checked={value === val}
            onClick={() => onChange(val)}
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

interface SwitchProps {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

export const Switch: React.FC<SwitchProps> = ({ label, checked, onChange }) => (
  <button type="button" role="switch" aria-checked={checked} className="switch" onClick={() => onChange(!checked)}>
    <span>{label}</span>
    <i aria-hidden="true" />
  </button>
);

interface SliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  display: string;
  onChange: (value: number) => void;
}

export const Slider: React.FC<SliderProps> = ({ label, value, min, max, display, onChange }) => {
  const id = useId();
  const pct = max > min ? ((value - min) / (max - min)) * 100 : 0;
  return (
    <div className="field">
      <label className="field-label" htmlFor={id}>
        {label}
        <output htmlFor={id}>{display}</output>
      </label>
      <input
        id={id}
        type="range"
        className="range"
        min={min}
        max={max}
        step={1}
        value={value}
        disabled={max <= min}
        style={{ '--p': `${pct}%` } as React.CSSProperties}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </div>
  );
};

type DiscLook = Pick<
  VinylConfig,
  'pattern' | 'primaryColor' | 'secondaryColor' | 'accentColor' | 'translucent' | 'seed'
>;

interface DiscButtonProps {
  look: DiscLook;
  photoUrl?: string;
  labelUrl?: string;
  name: string;
  detail?: string;
  selected?: boolean;
  busy?: boolean;
  onClick: () => void;
}

/** A tiny record painted with the same code as the 3D one: what you see is what gets pressed. */
export const DiscButton: React.FC<DiscButtonProps> = React.memo(
  ({ look, photoUrl, labelUrl, name, detail, selected, busy, onClick }) => {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const { pattern, primaryColor, secondaryColor, accentColor, translucent, seed } = look;
    const isBlack = pattern === 'black';
    const effPrimary = isBlack ? '#151618' : primaryColor;
    const effSecondary = isBlack ? '#23262b' : secondaryColor;
    const effAccent = isBlack ? '#0d0e10' : accentColor;

    useEffect(() => {
      if (!canvasRef.current || photoUrl) return;
      drawProceduralVinylAlbedoSync(canvasRef.current, {
        pattern,
        primaryColor: effPrimary,
        secondaryColor: effSecondary,
        accentColor: effAccent,
        translucent,
        seed,
        source: 'cover',
      });
    }, [photoUrl, pattern, effPrimary, effSecondary, effAccent, translucent, seed]);

    return (
      <button
        type="button"
        className="disc"
        aria-pressed={selected}
        aria-busy={busy}
        onClick={onClick}
        title={detail ? `${name}, ${detail}` : name}
      >
        <span className="disc-face">
          {photoUrl ? (
            <img src={photoUrl} alt="" loading="lazy" />
          ) : (
            <>
              <canvas
                ref={canvasRef}
                width={144}
                height={144}
                aria-hidden="true"
                style={pattern === 'translucent' ? { opacity: 0.72 } : undefined}
              />
              <span
                className="disc-label"
                style={labelUrl ? { backgroundImage: `url("${labelUrl}")` } : undefined}
              />
            </>
          )}
          {busy && (
            <span className="disc-busy">
              <Spinner size={20} />
            </span>
          )}
        </span>
        <span className="disc-name">{name}</span>
        {detail && <span className="disc-detail">{detail}</span>}
      </button>
    );
  },
);

DiscButton.displayName = 'DiscButton';

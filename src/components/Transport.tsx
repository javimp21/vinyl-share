import React from 'react';
import { Pause, Play, Volume2, VolumeX } from 'lucide-react';
import type { RigState, TimelineMarkers } from '../types';
import { formatClock } from './panel/VideoTab';

const PHASE_LABELS: Record<RigState['phase'], string> = {
  entering: 'Llega el disco',
  placing: 'Al plato',
  pressing: 'Pulsa START',
  starting: 'Baja la aguja',
  playing: 'Sonando',
  returning: 'Vuelve el brazo',
  stopped: 'Fin',
};

interface TransportProps {
  time: number;
  phase: RigState['phase'];
  markers: TimelineMarkers;
  isPlaying: boolean;
  muted: boolean;
  disabled: boolean;
  onTogglePlay: () => void;
  onScrub: (time: number) => void;
  onToggleMuted: () => void;
}

export const Transport: React.FC<TransportProps> = ({
  time,
  phase,
  markers,
  isPlaying,
  muted,
  disabled,
  onTogglePlay,
  onScrub,
  onToggleMuted,
}) => {
  const total = markers.totalDuration;
  const pct = (t: number) => `${(t / total) * 100}%`;
  return (
    <div className="transport">
      <button
        type="button"
        className="play"
        onClick={onTogglePlay}
        disabled={disabled}
        aria-label={isPlaying ? 'Pausar' : 'Reproducir'}
      >
        {isPlaying ? <Pause size={20} fill="currentColor" strokeWidth={0} /> : <Play size={20} fill="currentColor" strokeWidth={0} />}
      </button>
      <div className="scrub">
        <div className="scrub-track">
          <input
            type="range"
            className="range"
            min={0}
            max={total}
            step={0.05}
            value={time}
            disabled={disabled}
            style={{ '--p': pct(time) } as React.CSSProperties}
            onChange={(e) => onScrub(Number(e.target.value))}
            aria-label="Momento del vídeo"
            aria-valuetext={`${formatClock(time)}, ${PHASE_LABELS[phase]}`}
          />
          {/* Where the music starts and ends */}
          <span className="scrub-tick" style={{ left: pct(markers.needleDropTime) }} />
          <span className="scrub-tick" style={{ left: pct(markers.needleLiftTime) }} />
        </div>
        <div className="scrub-info">
          <span>{PHASE_LABELS[phase]}</span>
          <span>
            {formatClock(time)} / {formatClock(total)}
          </span>
        </div>
      </div>
      <button type="button" className="icon-btn" onClick={onToggleMuted} aria-label={muted ? 'Activar el sonido' : 'Silenciar'}>
        {muted ? <VolumeX size={20} /> : <Volume2 size={20} />}
      </button>
    </div>
  );
};

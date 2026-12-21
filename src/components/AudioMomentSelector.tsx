import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Disc3, Pause, Play } from 'lucide-react';

interface AudioMomentSelectorProps {
  audioUrl: string;
  durationSec: number;
  startOffset: number;
  maxStartOffset: number;
  playDuration: number;
  isTurntablePlaying: boolean;
  onStartOffsetChange: (sec: number) => void;
  onPauseTurntable: () => void;
  onPreviewOnTurntable: () => void;
}

function formatMmSs(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export const AudioMomentSelector: React.FC<AudioMomentSelectorProps> = ({
  audioUrl,
  durationSec,
  startOffset,
  maxStartOffset,
  playDuration,
  isTurntablePlaying,
  onStartOffsetChange,
  onPauseTurntable,
  onPreviewOnTurntable,
}) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const [auditioning, setAuditioning] = useState(false);
  const [currentTime, setCurrentTime] = useState(startOffset);

  const safeDur = Math.max(1, durationSec);
  const clipEnd = Math.min(safeDur, startOffset + playDuration);

  // Recreate audition audio element when audioUrl changes
  useEffect(() => {
    const proxied =
      audioUrl.startsWith('/') || audioUrl.startsWith('data:')
        ? audioUrl
        : `/api/audio?url=${encodeURIComponent(audioUrl)}`;
    const el = new Audio(proxied);
    el.preload = 'auto';
    audioRef.current = el;
    setAuditioning(false);
    setCurrentTime(0);

    const onEnded = () => setAuditioning(false);
    const onPause = () => setAuditioning(false);
    const onPlay = () => setAuditioning(true);
    el.addEventListener('ended', onEnded);
    el.addEventListener('pause', onPause);
    el.addEventListener('play', onPlay);

    return () => {
      el.pause();
      el.removeEventListener('ended', onEnded);
      el.removeEventListener('pause', onPause);
      el.removeEventListener('play', onPlay);
      audioRef.current = null;
    };
  }, [audioUrl]);

  // Stop auditioning if the main turntable starts playing
  useEffect(() => {
    if (isTurntablePlaying && audioRef.current && !audioRef.current.paused) {
      audioRef.current.pause();
    }
  }, [isTurntablePlaying]);

  // Keep playhead synced while auditioning, and stop cleanly at clipEnd
  useEffect(() => {
    if (!auditioning) return;
    let rafId = 0;
    const tick = () => {
      const el = audioRef.current;
      if (!el || el.paused) return;
      const t = el.currentTime;
      setCurrentTime(t);
      if (t >= clipEnd) {
        el.pause();
        el.currentTime = startOffset;
        setCurrentTime(startOffset);
        return;
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [auditioning, clipEnd, startOffset]);

  // Reflect startOffset changes when paused
  useEffect(() => {
    if (!auditioning) {
      setCurrentTime(startOffset);
    }
  }, [startOffset, auditioning]);

  const playFrom = useCallback(
    (sec: number) => {
      const el = audioRef.current;
      if (!el) return;
      onPauseTurntable();
      const clamped = Math.max(0, Math.min(safeDur - 0.5, sec));
      el.currentTime = clamped;
      setCurrentTime(clamped);
      void el.play().catch(() => {});
    },
    [onPauseTurntable, safeDur],
  );

  const toggleAudition = () => {
    const el = audioRef.current;
    if (!el) return;
    if (!el.paused) {
      el.pause();
      return;
    }
    playFrom(startOffset);
  };

  const pickOffsetFromClientX = useCallback(
    (clientX: number, autoPlay: boolean) => {
      const bar = trackRef.current;
      if (!bar) return;
      const rect = bar.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const rawSec = Math.round(ratio * safeDur);
      const nextOffset = Math.max(0, Math.min(maxStartOffset, rawSec));
      onStartOffsetChange(nextOffset);
      if (autoPlay) {
        playFrom(nextOffset);
      } else {
        setCurrentTime(nextOffset);
      }
    },
    [safeDur, maxStartOffset, onStartOffsetChange, playFrom],
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (maxStartOffset <= 0) return;
    draggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    pickOffsetFromClientX(e.clientX, false);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    pickOffsetFromClientX(e.clientX, false);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    pickOffsetFromClientX(e.clientX, true);
  };

  const nudge = (deltaSec: number) => {
    const next = Math.max(0, Math.min(maxStartOffset, startOffset + deltaSec));
    onStartOffsetChange(next);
    playFrom(next);
  };

  const windowLeftPct = Math.min(100, (startOffset / safeDur) * 100);
  const windowWidthPct = Math.min(100 - windowLeftPct, (Math.min(playDuration, safeDur) / safeDur) * 100);
  const playheadPct = Math.max(0, Math.min(100, (currentTime / safeDur) * 100));

  return (
    <div className="moment-box">
      <div className="moment-header">
        <span className="moment-title">Probar momento del audio</span>
        <span className="moment-range">
          {formatMmSs(startOffset)} → {formatMmSs(clipEnd)}
        </span>
      </div>

      <div
        ref={trackRef}
        className={`moment-track ${maxStartOffset <= 0 ? 'disabled' : ''}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        role="slider"
        aria-label="Seleccionar momento inicial del audio"
        aria-valuemin={0}
        aria-valuemax={maxStartOffset}
        aria-valuenow={startOffset}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft') {
            e.preventDefault();
            nudge(-5);
          } else if (e.key === 'ArrowRight') {
            e.preventDefault();
            nudge(5);
          }
        }}
        title="Haz clic o arrastra para probar cualquier punto de la canción"
      >
        <div
          className="moment-window"
          style={{ left: `${windowLeftPct}%`, width: `${Math.max(2, windowWidthPct)}%` }}
        />
        <div className="moment-playhead" style={{ left: `${playheadPct}%` }} />
      </div>

      <div className="moment-scale">
        <span>00:00</span>
        <span className="moment-live">{formatMmSs(currentTime)}</span>
        <span>{formatMmSs(safeDur)}</span>
      </div>

      <div className="moment-controls">
        <button
          type="button"
          className={`btn btn-sm ${auditioning ? 'btn-primary' : ''}`}
          onClick={toggleAudition}
          title={auditioning ? 'Pausar escucha rápida' : 'Escuchar este tramo al instante'}
        >
          {auditioning ? <Pause size={12} /> : <Play size={12} />}
          {auditioning ? 'Pausar' : 'Escuchar'}
        </button>

        <div className="moment-nudges">
          {[-15, -5, 5, 15].map((delta) => (
            <button
              key={delta}
              type="button"
              className="quick-chip moment-nudge-btn"
              disabled={maxStartOffset <= 0}
              onClick={() => nudge(delta)}
            >
              {delta > 0 ? `+${delta}s` : `${delta}s`}
            </button>
          ))}
        </div>

        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            audioRef.current?.pause();
            onPreviewOnTurntable();
          }}
          title="Saltar directo a la aguja en el vinilo 3D"
        >
          <Disc3 size={12} /> Vinilo
        </button>
      </div>
    </div>
  );
};

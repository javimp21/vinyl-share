import React, { useCallback, useEffect, useRef, useState } from 'react';

interface WaveformPickerProps {
  audioUrl: string;
  durationSec: number;
  playDuration: number;
  startOffset: number;
  maxStartOffset: number;
  onStartOffsetChange: (sec: number) => void;
}

const BAR_COUNT = 96;
const peaksCache = new Map<string, number[]>();

function resolveAudioUrl(url: string): string {
  if (url.startsWith('/') || url.startsWith('blob:') || url.startsWith('data:')) return url;
  return `/api/audio?url=${encodeURIComponent(url)}`;
}

async function computePeaks(audioUrl: string, signal: AbortSignal): Promise<number[] | null> {
  const cached = peaksCache.get(audioUrl);
  if (cached) return cached;

  const res = await fetch(resolveAudioUrl(audioUrl), { signal });
  if (!res.ok) return null;
  const arrayBuf = await res.arrayBuffer();
  if (signal.aborted) return null;

  const AC =
    window.OfflineAudioContext ||
    (window as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext })
      .webkitOfflineAudioContext;
  const ctx = new AC(1, 1, 44100);
  const decoded = await ctx.decodeAudioData(arrayBuf);
  const ch0 = decoded.getChannelData(0);
  const ch1 = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : null;
  const blockSize = Math.max(1, Math.floor(ch0.length / BAR_COUNT));
  const raw: number[] = [];
  let maxVal = 0.001;
  for (let i = 0; i < BAR_COUNT; i++) {
    const start = i * blockSize;
    const end = Math.min(ch0.length, start + blockSize);
    let peak = 0;
    const step = Math.max(1, Math.floor((end - start) / 256));
    for (let j = start; j < end; j += step) {
      const sample = ch1 ? (Math.abs(ch0[j]) + Math.abs(ch1[j])) * 0.5 : Math.abs(ch0[j]);
      if (sample > peak) peak = sample;
    }
    raw.push(peak);
    if (peak > maxVal) maxVal = peak;
  }
  const normalized = raw.map((v) => Math.max(0.08, v / maxVal));
  if (peaksCache.size > 40) {
    const firstKey = peaksCache.keys().next().value;
    if (firstKey !== undefined) peaksCache.delete(firstKey);
  }
  peaksCache.set(audioUrl, normalized);
  return normalized;
}

export const WaveformPicker: React.FC<WaveformPickerProps> = ({
  audioUrl,
  durationSec,
  playDuration,
  startOffset,
  maxStartOffset,
  onStartOffsetChange,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [peaks, setPeaks] = useState<number[] | null>(() => peaksCache.get(audioUrl) ?? null);
  const draggingRef = useRef(false);

  useEffect(() => {
    const cached = peaksCache.get(audioUrl);
    if (cached) {
      setPeaks(cached);
      return;
    }
    setPeaks(null);
    const ac = new AbortController();
    void computePeaks(audioUrl, ac.signal)
      .then((result) => {
        if (!ac.signal.aborted && result) setPeaks(result);
      })
      .catch(() => {});
    return () => ac.abort();
  }, [audioUrl]);

  const paint = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !peaks) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = canvas.clientWidth || 300;
    const h = canvas.clientHeight || 44;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const styles = getComputedStyle(canvas);
    const ink = styles.getPropertyValue('--ink').trim() || '#17130a';
    const track = styles.getPropertyValue('--track').trim() || 'rgba(0,0,0,0.24)';

    const dur = Math.max(1, durationSec);
    const selStart = startOffset / dur;
    const selEnd = Math.min(1, (startOffset + playDuration) / dur);

    const slotW = w / peaks.length;
    const barW = Math.max(1.5, slotW * 0.6);
    const gap = (slotW - barW) * 0.5;
    for (let i = 0; i < peaks.length; i++) {
      const pos = (i + 0.5) / peaks.length;
      const inWindow = pos >= selStart && pos <= selEnd;
      const barH = Math.max(3, peaks[i] * (h - 6));
      const x = i * slotW + gap;
      const y = (h - barH) * 0.5;
      ctx.fillStyle = inWindow ? ink : track;
      ctx.beginPath();
      ctx.roundRect(x, y, barW, barH, barW * 0.5);
      ctx.fill();
    }
  }, [peaks, durationSec, playDuration, startOffset]);

  useEffect(() => {
    paint();
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ro = new ResizeObserver(paint);
    ro.observe(canvas);
    const mo = new MutationObserver(paint);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
    return () => {
      ro.disconnect();
      mo.disconnect();
    };
  }, [paint]);

  const updateFromClientX = (clientX: number) => {
    const canvas = canvasRef.current;
    if (!canvas || maxStartOffset <= 0) return;
    const rect = canvas.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const targetCenter = ratio * durationSec;
    const next = Math.round(
      Math.max(0, Math.min(maxStartOffset, targetCenter - playDuration * 0.5)),
    );
    onStartOffsetChange(next);
  };

  if (!peaks) return null;

  return (
    <canvas
      ref={canvasRef}
      className="waveform"
      aria-label="Onda de audio: arrastra para elegir el fragmento"
      onPointerDown={(e) => {
        if (maxStartOffset <= 0) return;
        draggingRef.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        updateFromClientX(e.clientX);
      }}
      onPointerMove={(e) => {
        if (!draggingRef.current) return;
        updateFromClientX(e.clientX);
      }}
      onPointerUp={(e) => {
        draggingRef.current = false;
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      }}
      onPointerCancel={() => {
        draggingRef.current = false;
      }}
    />
  );
};

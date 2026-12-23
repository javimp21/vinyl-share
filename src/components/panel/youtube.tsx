import React, { useEffect, useState } from 'react';
import { ExternalLink, Youtube } from 'lucide-react';
import type { YoutubeVideoResult } from '../../types';
import { proxiedImageUrl } from '../../lib/palette';
import { formatClock } from '../../lib/clock';
import { Spinner } from './controls';

export interface YoutubeFetchOptions {
  url?: string;
  query?: string;
  startSec?: number;
  endSec?: number;
  /** Swap only the audio and keep the record that is already on the deck. */
  keepSelectedTrack?: boolean;
}

/**
 * download: the local server fetches the audio with yt-dlp.
 * capture: the browser records it while the video plays. Works on the web with nothing installed.
 * none: this browser cannot record the sound of a tab.
 */
export type YoutubeMode = 'download' | 'capture' | 'none';

export interface YoutubeProps {
  mode: YoutubeMode;
  /** Key of the running download: the video URL, or 'form'. */
  busy: string | null;
  error: string | null;
  loadedUrl?: string;
  onFetch: (key: string, opts: YoutubeFetchOptions) => void;
}

const UNAVAILABLE = 'Para usar el audio de YouTube abre esta página en Chrome o Edge desde un ordenador.';

export function isYoutubeUrl(value: string): boolean {
  return /^(https?:\/\/)?([a-z0-9-]+\.)?(youtube\.com|youtu\.be)\//i.test(value.trim());
}

const withProtocol = (url: string) => (/^https?:\/\//i.test(url) ? url : `https://${url}`);

// Accepts "1:23", "01:02:03" or plain seconds. Empty -> undefined, invalid -> NaN.
function parseTimeInput(raw: string): number | undefined {
  const v = raw.trim().replace(',', '.');
  if (!v) return undefined;
  if (/^\d+(\.\d+)?$/.test(v)) return Number(v);
  if (!/^\d+(:\d{1,2}){1,2}(\.\d+)?$/.test(v)) return NaN;
  return v.split(':').reduce((acc, part) => acc * 60 + Number(part), 0);
}

function useYoutubeSearch(query: string, limit: number, enabled: boolean) {
  const [state, setState] = useState<{ videos: YoutubeVideoResult[]; loading: boolean; error: string | null }>({
    videos: [],
    loading: false,
    error: null,
  });
  const q = query.trim();
  useEffect(() => {
    if (!enabled || q.length < 2) {
      setState({ videos: [], loading: false, error: null });
      return;
    }
    const controller = new AbortController();
    setState({ videos: [], loading: true, error: null });
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(`/api/youtube-search?q=${encodeURIComponent(q)}&limit=${limit}`, {
          signal: controller.signal,
        });
        const data = (await res.json().catch(() => ({}))) as { results?: YoutubeVideoResult[]; error?: string };
        if (controller.signal.aborted) return;
        setState({
          videos: data.results ?? [],
          loading: false,
          error: res.ok ? null : data.error || 'No se pudo buscar en YouTube.',
        });
      } catch {
        if (controller.signal.aborted) return;
        setState({ videos: [], loading: false, error: 'No se pudo buscar en YouTube.' });
      }
    }, 450);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [q, limit, enabled]);
  return state;
}

const VideoRow: React.FC<{
  video: YoutubeVideoResult;
  yt: YoutubeProps;
  onClick: () => void;
}> = ({ video, yt, onClick }) => {
  const busy = yt.busy === video.url;
  return (
    <div className="yt-row">
      <button
        type="button"
        className="row"
        aria-current={yt.loadedUrl === video.url || undefined}
        aria-busy={busy}
        disabled={yt.busy !== null}
        onClick={onClick}
      >
        <img className="yt-thumb" src={proxiedImageUrl(video.thumbnailUrl)} alt="" loading="lazy" />
        <span className="row-text">
          <b>{video.title}</b>
          <small>
            {busy
              ? 'Descargando el audio'
              : [video.durationSec && formatClock(video.durationSec), video.channel].filter(Boolean).join(' · ')}
          </small>
        </span>
        {busy && <Spinner size={18} />}
      </button>
      <a className="icon-btn" href={video.url} target="_blank" rel="noreferrer" aria-label={`Ver «${video.title}» en YouTube`}>
        <ExternalLink size={16} />
      </a>
    </div>
  );
};

/** Videos for a search, or the pasted link itself. */
export const YoutubeResults: React.FC<{
  query: string;
  limit: number;
  yt: YoutubeProps;
  keepSelectedTrack?: boolean;
}> = ({ query, limit, yt, keepSelectedTrack }) => {
  const isUrl = isYoutubeUrl(query);
  const { videos, loading, error } = useYoutubeSearch(query, limit, yt.mode !== 'none' && !isUrl);

  if (yt.mode === 'none') return <p className="note">{UNAVAILABLE}</p>;
  if (isUrl) {
    const url = withProtocol(query.trim());
    return (
      <button
        type="button"
        className="btn"
        disabled={yt.busy !== null}
        onClick={() => yt.onFetch(url, { url, keepSelectedTrack })}
      >
        {yt.busy === url ? <Spinner size={18} /> : <Youtube size={18} aria-hidden="true" />}
        {yt.busy === url ? 'Descargando el audio' : 'Usar el audio de este enlace'}
      </button>
    );
  }
  if (loading) {
    return (
      <p className="empty">
        <Spinner /> Buscando vídeos
      </p>
    );
  }
  if (error) return <p className="error">{error}</p>;
  if (videos.length === 0) return <p className="empty">No hay vídeos para esta búsqueda.</p>;
  return (
    <div className="rows">
      {videos.map((v) => (
        <VideoRow key={v.id} video={v} yt={yt} onClick={() => yt.onFetch(v.url, { url: v.url, keepSelectedTrack })} />
      ))}
    </div>
  );
};

/** Finds another video. Where it starts and ends is chosen while recording. */
export const YoutubeFinder: React.FC<{ yt: YoutubeProps }> = ({ yt }) => {
  const [input, setInput] = useState('');
  return (
    <div className="field">
      <div className="inline-form">
        <input
          type="text"
          aria-label="Enlace o búsqueda de YouTube"
          placeholder="Enlace o búsqueda de YouTube"
          autoComplete="off"
          value={input}
          onChange={(e) => setInput(e.target.value)}
        />
      </div>
      {input.trim().length > 1 && <YoutubeResults query={input} limit={4} yt={yt} />}
    </div>
  );
};

/** A link or search of your own, optionally trimmed so only that part is downloaded. */
export const YoutubeForm: React.FC<{ yt: YoutubeProps }> = ({ yt }) => {
  const [input, setInput] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [invalid, setInvalid] = useState<string | null>(null);
  const busy = yt.busy === 'form';

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const value = input.trim();
    if (!value || yt.busy) return;
    const startSec = parseTimeInput(start);
    const endSec = parseTimeInput(end);
    if (Number.isNaN(startSec) || Number.isNaN(endSec)) {
      setInvalid('Escribe los tiempos como 1:30 o en segundos.');
      return;
    }
    if (endSec !== undefined && endSec <= (startSec ?? 0)) {
      setInvalid('El final debe ir después del inicio.');
      return;
    }
    setInvalid(null);
    yt.onFetch('form', {
      ...(isYoutubeUrl(value) ? { url: withProtocol(value) } : { query: value }),
      startSec: startSec || undefined,
      endSec,
    });
  };

  return (
    <form className="inline-form yt-form" onSubmit={submit}>
      <input
        type="text"
        className="yt-query"
        aria-label="Enlace o búsqueda de YouTube"
        placeholder="Enlace o búsqueda de YouTube"
        autoComplete="off"
        value={input}
        onChange={(e) => setInput(e.target.value)}
      />
      <input type="text" aria-label="Desde" placeholder="Desde 0:00" value={start} onChange={(e) => setStart(e.target.value)} />
      <input type="text" aria-label="Hasta" placeholder="Hasta el final" value={end} onChange={(e) => setEnd(e.target.value)} />
      <button type="submit" className="btn" disabled={yt.busy !== null || !input.trim()}>
        {busy ? <Spinner /> : 'Usar'}
      </button>
      {invalid && <p className="error">{invalid}</p>}
    </form>
  );
};

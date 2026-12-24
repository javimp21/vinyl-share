import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ListVideo, Loader2, Pause, Play, Search, X, Youtube } from 'lucide-react';
import type { LiveDeck } from '../lib/liveDeck';
import { useAwake, useScreenOn } from '../lib/useAwake';
import {
  BUFFERING,
  loadYoutube,
  PAUSED,
  pickSongVideo,
  playerUrl,
  PLAYING,
  searchSongVideos,
  searchUrl,
  thumbnailUrl,
  videoIdFrom,
  type SongVideo,
  type YoutubePlayer,
} from '../lib/youtube';
import { formatClock } from './panel/VideoTab';

interface Playback {
  playing: boolean;
  positionSec: number;
  durationSec: number;
}

interface FullSongProps {
  title: string;
  artist: string;
  deck: LiveDeck;
  /** The part of the screen left for the turntable */
  deckAreaRef: React.Ref<HTMLDivElement>;
  onExit: () => void;
}

/** The whole song from YouTube. Once it plays, only the turntable stays on the screen. */
export const FullSong: React.FC<FullSongProps> = ({ title, artist, deck, deckAreaRef, onExit }) => {
  const song = `${artist} ${title}`.trim();
  const [query, setQuery] = useState(song);
  const [videos, setVideos] = useState<SongVideo[]>([]);
  const [searching, setSearching] = useState(true);
  const [videoId, setVideoId] = useState('');
  /** Looking for a video. The one that is playing goes on meanwhile */
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState('');
  const [playback, setPlayback] = useState<Playback | null>(null);
  const [showVideo, setShowVideo] = useState(true);
  const player = useRef<YoutubePlayer | null>(null);
  const { awake, wake } = useAwake();
  useScreenOn();
  const clean = Boolean(videoId) && !asking && !showVideo;

  const lastSearch = useRef(0);
  const search = useCallback(async (text: string) => {
    const id = ++lastSearch.current;
    setSearching(true);
    setError('');
    // null: there is no key, or the searches of the day have run out
    const found = await searchSongVideos(text).catch(() => null);
    if (id !== lastSearch.current) return [];
    setSearching(false);
    setVideos(found ?? []);
    if (!found) setError('Ahora mismo no puedo buscar en YouTube. Pega arriba el enlace del vídeo.');
    else if (!found.length) setError('No he encontrado vídeos. Prueba con otras palabras.');
    return found ?? [];
  }, []);

  const watch = (id: string) => {
    lastSearch.current++;
    setSearching(false);
    setError('');
    setAsking(false);
    if (id === videoId) return;
    setVideoId(id);
    setShowVideo(true);
  };

  // The song plays right away if it is there. If not, the results stay on the screen
  useEffect(() => {
    void search(song).then((found) => setVideoId(pickSongVideo(found, title, artist)?.id ?? ''));
    return () => {
      lastSearch.current++;
    };
  }, [search, song, title, artist]);

  const onPlayback = useCallback(
    (next: Playback | null) => {
      deck.setPlayback(next);
      setPlayback(next);
    },
    [deck],
  );

  const togglePlay = () => {
    if (playback?.playing) player.current?.pauseVideo();
    else player.current?.playVideo();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const onControl = ['BUTTON', 'INPUT', 'A'].includes((e.target as HTMLElement | null)?.tagName ?? '');
      if (e.key === 'Escape') onExit();
      else if (e.key === ' ' && !onControl) {
        e.preventDefault();
        togglePlay();
      } else wake();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const onError = (message: string) => {
    const at = videos.findIndex((v) => v.id === videoId);
    if (at >= 0 && at + 1 < videos.length) {
      watch(videos[at + 1].id);
      return;
    }
    setVideoId('');
    setError(message);
  };

  const onQuery = (text: string) => {
    setQuery(text);
    const id = videoIdFrom(text);
    if (id) watch(id);
  };

  const another = (
    <button type="button" className="btn" onClick={() => setAsking((a) => !a)}>
      <ListVideo size={18} aria-hidden="true" /> {asking ? 'Volver' : 'Otro vídeo'}
    </button>
  );
  const exit = (
    <button type="button" className="btn" onClick={onExit}>
      <X size={18} aria-hidden="true" /> Salir
    </button>
  );

  return (
    <div className="full" data-clean={clean || undefined} data-awake={awake || !playback?.playing || undefined}>
      <div className="full-deck" ref={deckAreaRef} />
      <div className="full-side">
        {!clean && (
          <div className="full-song">
            <h1>{title}</h1>
            <p>{artist}</p>
          </div>
        )}
        {(asking || !videoId) && (
          <div className="full-search">
            <form
              role="search"
              onSubmit={(e) => {
                e.preventDefault();
                (document.activeElement as HTMLElement | null)?.blur();
                if (query.trim()) void search(query.trim());
              }}
            >
              <label className="search-field">
                {searching ? (
                  <Loader2 size={20} className="spin" aria-hidden="true" />
                ) : (
                  <Search size={20} aria-hidden="true" />
                )}
                <input
                  type="search"
                  enterKeyHint="search"
                  autoComplete="off"
                  placeholder="Busca en YouTube"
                  aria-label="Busca en YouTube o pega un enlace"
                  value={query}
                  onChange={(e) => onQuery(e.target.value)}
                />
              </label>
            </form>
            {error && (
              <p className="error" role="alert">
                {error}{' '}
                <a href={searchUrl(query)} target="_blank" rel="noopener">
                  Abrir YouTube
                </a>
              </p>
            )}
            {videos.length > 0 && (
              <div className="rows" aria-busy={searching}>
                {videos.map((video) => (
                  <button
                    key={video.id}
                    type="button"
                    className="row"
                    aria-current={video.id === videoId || undefined}
                    onClick={() => watch(video.id)}
                  >
                    <img src={thumbnailUrl(video.id)} alt="" loading="lazy" />
                    <span className="row-text">
                      <b>{video.title}</b>
                      <small>{video.channel}</small>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        {videoId && (
          <Player
            key={videoId}
            videoId={videoId}
            hidden={clean || asking}
            playerRef={player}
            onPlayback={onPlayback}
            onStart={() => setShowVideo(false)}
            onError={onError}
          />
        )}
        {!clean && (
          <>
            <div className="full-controls">
              {playback && !asking && (
                <button type="button" className="btn btn-solid" onClick={() => setShowVideo(false)}>
                  Solo el tocadiscos
                </button>
              )}
              {videoId && another}
              {exit}
            </div>
            <small>
              Suena en YouTube, con sus{' '}
              <a href="https://www.youtube.com/t/terms" target="_blank" rel="noopener">
                condiciones de uso
              </a>
              .
            </small>
          </>
        )}
      </div>
      {clean && (
        <>
          <div className="tv-song">
            <h1>{title}</h1>
            <p>{artist}</p>
            <small>Suena en YouTube</small>
          </div>
          <div className="tv-controls full-bar">
            <button type="button" className="btn" aria-label={playback?.playing ? 'Pausar' : 'Reproducir'} onClick={togglePlay}>
              {playback?.playing ? (
                <Pause size={18} fill="currentColor" strokeWidth={0} aria-hidden="true" />
              ) : (
                <Play size={18} fill="currentColor" strokeWidth={0} aria-hidden="true" />
              )}
            </button>
            {playback && playback.durationSec > 0 && (
              <Seek
                playback={playback}
                onSeek={(sec) => {
                  wake();
                  player.current?.seekTo(sec, true);
                  onPlayback({ ...playback, positionSec: sec });
                }}
              />
            )}
            <button type="button" className="btn" onClick={() => setShowVideo(true)}>
              <Youtube size={18} aria-hidden="true" /> Ver vídeo
            </button>
            {exit}
          </div>
        </>
      )}
    </div>
  );
};

const Seek: React.FC<{ playback: Playback; onSeek: (sec: number) => void }> = ({ playback, onSeek }) => {
  const { positionSec, durationSec } = playback;
  return (
    <>
      <output>{formatClock(positionSec)}</output>
      <input
        type="range"
        className="range"
        min={0}
        max={Math.floor(durationSec)}
        step={1}
        value={Math.floor(positionSec)}
        style={{ '--p': `${(positionSec / durationSec) * 100}%` } as React.CSSProperties}
        onChange={(e) => onSeek(Number(e.target.value))}
        aria-label="Momento de la canción"
        aria-valuetext={formatClock(positionSec)}
      />
      <output>{formatClock(durationSec)}</output>
    </>
  );
};

interface PlayerProps {
  videoId: string;
  hidden: boolean;
  playerRef: React.MutableRefObject<YoutubePlayer | null>;
  onPlayback: (playback: Playback | null) => void;
  /** The song has just begun to sound */
  onStart: () => void;
  onError: (message: string) => void;
}

const Player: React.FC<PlayerProps> = ({ videoId, hidden, playerRef, onPlayback, onStart, onError }) => {
  const iframe = useRef<HTMLIFrameElement>(null);
  const events = useRef({ onStart, onError });
  events.current = { onStart, onError };

  useEffect(() => {
    let alive = true;
    let poll = 0;
    let started = false;
    loadYoutube().then(
      (YT) => {
        if (!alive || !iframe.current) return;
        const player: YoutubePlayer = new YT.Player(iframe.current, {
          events: {
            onReady: () => {
              if (!alive) return;
              playerRef.current = player;
              // The needle follows the player, wherever the user moves it
              poll = window.setInterval(() => {
                const state = player.getPlayerState();
                const playing = state === PLAYING;
                const positionSec = player.getCurrentTime();
                onPlayback(
                  playing || state === PAUSED || state === BUFFERING
                    ? { playing, positionSec, durationSec: player.getDuration() }
                    : null,
                );
                if (playing && positionSec > 0.5 && !started) {
                  started = true;
                  events.current.onStart();
                }
              }, 400);
            },
            onError: () =>
              alive && events.current.onError('Ese vídeo no se puede ver fuera de YouTube. Elige otro.'),
          },
        });
      },
      () => alive && events.current.onError('No se ha podido abrir YouTube. Comprueba la conexión.'),
    );
    return () => {
      alive = false;
      window.clearInterval(poll);
      playerRef.current = null;
      onPlayback(null);
    };
  }, [onPlayback, playerRef]);

  return (
    <iframe
      ref={iframe}
      className="full-player"
      src={playerUrl(videoId)}
      title="Reproductor de YouTube"
      allow="autoplay; encrypted-media"
      referrerPolicy="strict-origin-when-cross-origin"
      data-hidden={hidden || undefined}
      tabIndex={hidden ? -1 : undefined}
      aria-hidden={hidden || undefined}
    />
  );
};

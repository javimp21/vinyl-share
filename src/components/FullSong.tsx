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

/** The whole song from YouTube, with only the turntable on the screen. */
export const FullSong: React.FC<FullSongProps> = ({ title, artist, deck, deckAreaRef, onExit }) => {
  const song = `${artist} ${title}`.trim();
  const [query, setQuery] = useState(song);
  const [videos, setVideos] = useState<SongVideo[]>([]);
  const [searching, setSearching] = useState(true);
  const [videoId, setVideoId] = useState('');
  /** Videos that YouTube has refused to play here */
  const blocked = useRef(new Set<string>());
  /** Looking for a video. The one that is playing goes on meanwhile */
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState('');
  const [playback, setPlayback] = useState<Playback | null>(null);
  /** The browser wants a tap before it lets the song sound */
  const [needsTap, setNeedsTap] = useState(false);
  const [showVideo, setShowVideo] = useState(false);
  const player = useRef<YoutubePlayer | null>(null);
  const { awake, wake } = useAwake();
  useScreenOn();
  const clean = !asking && !showVideo;

  const lastSearch = useRef(0);
  const search = useCallback(async (text: string) => {
    const id = ++lastSearch.current;
    setSearching(true);
    setError('');
    // null: there is no key, or the searches of the day have run out
    const found = await searchSongVideos(text).catch(() => null);
    if (id !== lastSearch.current) return null;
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
    setVideoId(id);
  };

  // The song plays right away if it is there. If not, the results stay on the screen
  useEffect(() => {
    void search(song).then((found) => {
      if (!found) return; // another search took over
      const pick = pickSongVideo(found, title, artist);
      if (pick) setVideoId(pick.id);
      else setAsking(true);
    });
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
    blocked.current.add(videoId);
    const next = pickSongVideo(videos.filter((v) => !blocked.current.has(v.id)), title, artist);
    if (next) {
      watch(next.id);
      return;
    }
    setVideoId('');
    setShowVideo(false);
    setAsking(true);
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
        {asking && (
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
        {!clean && (
          <>
            <div className="full-controls">
              {showVideo && !asking && (
                <button type="button" className="btn btn-solid" onClick={() => setShowVideo(false)}>
                  Solo el tocadiscos
                </button>
              )}
              {videoId && another}
              {videoId && asking && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    setAsking(false);
                    setShowVideo(true);
                  }}
                >
                  <Youtube size={18} aria-hidden="true" /> Ver vídeo
                </button>
              )}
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
      {videoId && (
        <Player
          videoId={videoId}
          state={showVideo && !asking ? 'shown' : needsTap && clean ? 'tap' : 'hidden'}
          playerRef={player}
          onPlayback={onPlayback}
          onNeedsTap={setNeedsTap}
          onError={onError}
        />
      )}
      {clean && (
        <>
          {!playback && (
            <div className="full-start" role="status">
              {needsTap ? (
                <Play size={26} fill="currentColor" strokeWidth={0} aria-hidden="true" />
              ) : (
                <Loader2 size={26} className="spin" aria-hidden="true" />
              )}
              <span>{needsTap ? 'Toca para que suene' : 'Poniendo la canción…'}</span>
            </div>
          )}
          <div className="tv-song">
            <h1>{title}</h1>
            <p>{artist}</p>
            <small>Suena en YouTube</small>
          </div>
          <div className="tv-controls full-bar">
            {playback && (
              <button type="button" className="btn" aria-label={playback.playing ? 'Pausar' : 'Reproducir'} onClick={togglePlay}>
                {playback.playing ? (
                  <Pause size={18} fill="currentColor" strokeWidth={0} aria-hidden="true" />
                ) : (
                  <Play size={18} fill="currentColor" strokeWidth={0} aria-hidden="true" />
                )}
              </button>
            )}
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
            {another}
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
  /** tap: out of the picture, but the next tap on the play button goes to it */
  state: 'shown' | 'tap' | 'hidden';
  playerRef: React.MutableRefObject<YoutubePlayer | null>;
  onPlayback: (playback: Playback | null) => void;
  onNeedsTap: (needsTap: boolean) => void;
  onError: (message: string) => void;
}

/** Without news from the browser, how long to wait before asking for a tap */
const TAP_AFTER_MS = 4000;

const Player: React.FC<PlayerProps> = ({ videoId, state, playerRef, onPlayback, onNeedsTap, onError }) => {
  const iframe = useRef<HTMLIFrameElement>(null);
  const events = useRef({ onError });
  events.current = { onError };
  /** One player for all the videos: the first tap is good for the next ones too */
  const [firstId] = useState(videoId);
  const loadedId = useRef(videoId);
  const wantedId = useRef(videoId);
  const waitingSince = useRef(0);

  const load = useCallback(() => {
    const player = playerRef.current;
    if (!player || loadedId.current === wantedId.current) return;
    loadedId.current = wantedId.current;
    waitingSince.current = performance.now();
    player.loadVideoById(wantedId.current);
  }, [playerRef]);

  useEffect(() => {
    wantedId.current = videoId;
    load();
  }, [videoId, load]);

  useEffect(() => {
    let alive = true;
    let poll = 0;
    loadYoutube().then(
      (YT) => {
        if (!alive || !iframe.current) return;
        const player: YoutubePlayer = new YT.Player(iframe.current, {
          events: {
            onReady: () => {
              if (!alive) return;
              playerRef.current = player;
              waitingSince.current = performance.now();
              load();
              // The needle follows the player, wherever the user moves it
              poll = window.setInterval(() => {
                const now = player.getPlayerState();
                const positionSec = player.getCurrentTime();
                const started = now === PLAYING || (positionSec > 0 && (now === PAUSED || now === BUFFERING));
                onPlayback(started ? { playing: now === PLAYING, positionSec, durationSec: player.getDuration() } : null);
                if (started || now === BUFFERING) {
                  waitingSince.current = Infinity;
                  onNeedsTap(false);
                } else if (performance.now() - waitingSince.current > TAP_AFTER_MS) {
                  waitingSince.current = Infinity;
                  onNeedsTap(true);
                }
              }, 400);
            },
            onAutoplayBlocked: () => alive && onNeedsTap(true),
            onError: () =>
              alive && events.current.onError('Ese vídeo no se puede ver fuera de YouTube. Elige otro.'),
          },
        });
      },
      () => alive && events.current.onError('No se ha podido abrir YouTube. Comprueba la conexión.'),
    );
    // The tap has gone to the player. A second one could land on an ad, but the first has to finish:
    // focus moves when the finger goes down, before the click
    let tapped = 0;
    const onBlur = () => {
      if (document.activeElement === iframe.current) tapped = window.setTimeout(() => onNeedsTap(false), 500);
    };
    window.addEventListener('blur', onBlur);
    return () => {
      alive = false;
      window.clearInterval(poll);
      window.clearTimeout(tapped);
      window.removeEventListener('blur', onBlur);
      playerRef.current = null;
      onPlayback(null);
      onNeedsTap(false);
    };
  }, [onPlayback, onNeedsTap, playerRef, load]);

  return (
    <iframe
      ref={iframe}
      className="full-player"
      src={playerUrl(firstId)}
      title="Reproductor de YouTube"
      allow="autoplay; encrypted-media"
      referrerPolicy="strict-origin-when-cross-origin"
      data-state={state}
      tabIndex={state === 'hidden' ? -1 : undefined}
      aria-hidden={state === 'hidden' || undefined}
    />
  );
};

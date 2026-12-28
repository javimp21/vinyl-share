import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Compass,
  Disc3,
  Film,
  Link2,
  ListVideo,
  Loader2,
  Maximize,
  Minimize,
  Palette,
  Pause,
  Play,
  RotateCcw,
  Search,
  SkipBack,
  SkipForward,
  X,
  Youtube,
} from 'lucide-react';
import type { LiveDeck } from '../lib/liveDeck';
import { turntableFoley } from '../lib/turntableFoley';
import { useAwake, useScreenOn } from '../lib/useAwake';
import type { TrackResult } from '../types';
import { VideoRows } from './VideoRows';
import {
  BUFFERING,
  ENDED,
  loadYoutube,
  PAUSED,
  pickSongVideo,
  playerUrl,
  PLAYING,
  searchSongVideos,
  searchUrl,
  videoIdFrom,
  type SongVideo,
  type YoutubePlayer,
} from '../lib/youtube';
import { formatClock } from './panel/VideoTab';

interface Playback {
  playing: boolean;
  ended?: boolean;
  positionSec: number;
  durationSec: number;
}

interface FullSongProps {
  trackId?: string;
  title: string;
  artist: string;
  albumName?: string;
  /** Already chosen on YouTube: nothing to search */
  chosenId?: string;
  onVideoIdResolved?: (trackId: string, videoId: string) => void;
  queue?: TrackResult[];
  trackIndex?: number;
  trackCount?: number;
  showSleeve: boolean;
  onToggleSleeve: () => void;
  onPrevTrack?: () => void;
  onNextTrack?: () => void;
  onChangeTrack: () => void;
  onCopyLink: () => Promise<boolean>;
  discPanel?: React.ReactNode;
  orbitActive?: boolean;
  onResetOrbit?: () => void;
  onAwaitingStartChange?: (awaiting: boolean) => void;
  deck: LiveDeck;
  /** The part of the screen left for the turntable */
  deckAreaRef: React.Ref<HTMLDivElement>;
  /** Leaves FullSong to customize the record and export the video */
  onExit: () => void;
}

/** The whole song or album from YouTube, with only the turntable on the screen. */
const normalizeSongKey = (text: string) =>
  text
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/\s+/g, ' ');

type FullscreenDoc = Document & {
  webkitFullscreenEnabled?: boolean;
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
};

type FullscreenEl = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

const isNativeFullscreen = () => {
  if (typeof document === 'undefined') return false;
  const doc = document as FullscreenDoc;
  return Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);
};

export const FullSong: React.FC<FullSongProps> = ({
  trackId,
  title,
  artist,
  albumName,
  chosenId,
  onVideoIdResolved,
  queue,
  trackIndex = 0,
  trackCount = 0,
  showSleeve,
  onToggleSleeve,
  onPrevTrack,
  onNextTrack,
  onChangeTrack,
  onCopyLink,
  discPanel,
  orbitActive = false,
  onResetOrbit,
  onAwaitingStartChange,
  deck,
  deckAreaRef,
  onExit,
}) => {
  const song = `${artist} ${title}`.trim();
  const [query, setQuery] = useState(song);
  const [videos, setVideos] = useState<SongVideo[]>([]);
  const [searching, setSearching] = useState(!chosenId);
  const [videoId, setVideoId] = useState(chosenId ?? '');
  /** Videos that YouTube has refused to play here */
  const blocked = useRef(new Set<string>());
  /** Looking for a video. The one that is playing goes on meanwhile */
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState('');
  const [playback, setPlayback] = useState<Playback | null>(null);
  /** The browser wants a tap before it lets the song sound */
  const [needsTap, setNeedsTap] = useState(false);
  const [pressed, setPressed] = useState(false);
  const [introActive, setIntroActive] = useState(false);
  const pressedTimerRef = useRef(0);
  const introWatchdogRef = useRef(0);
  const introSeekTimerRef = useRef(0);
  const introUnmuteTimerRef = useRef(0);
  const introDoneRef = useRef(false);
  const introHoldRef = useRef(false);
  const unlockedRef = useRef(false);
  const [hasStarted, setHasStarted] = useState(false);
  const videoCacheRef = useRef(new Map<string, SongVideo[]>());
  const prefetchInFlightRef = useRef(new Set<string>());
  const [showVideo, setShowVideo] = useState(false);
  const [editingDisc, setEditingDisc] = useState(false);
  const [copied, setCopied] = useState(false);
  const [nativeFs, setNativeFs] = useState(isNativeFullscreen);
  const [immersive, setImmersive] = useState(false);
  const player = useRef<YoutubePlayer | null>(null);
  const ytSearchInputRef = useRef<HTMLInputElement>(null);
  const seekLockUntilRef = useRef(0);
  const advancedRef = useRef(false);
  const { awake, wake } = useAwake();
  useScreenOn();
  const hasAlbum = trackCount > 1;
  const hasNext = hasAlbum && trackIndex < trackCount - 1 && Boolean(onNextTrack);
  const hasPrev = hasAlbum && trackIndex > 0 && Boolean(onPrevTrack);
  const albumPosRef = useRef({ hasAlbum, trackIndex, trackCount });
  albumPosRef.current = { hasAlbum, trackIndex, trackCount };
  const trackIdRef = useRef(trackId);
  trackIdRef.current = trackId;
  const onVideoIdResolvedRef = useRef(onVideoIdResolved);
  onVideoIdResolvedRef.current = onVideoIdResolved;

  useEffect(() => {
    if (videoId && trackIdRef.current) {
      onVideoIdResolvedRef.current?.(trackIdRef.current, videoId);
    }
  }, [videoId]);

  useEffect(() => {
    deck.setTrackContext(hasAlbum ? trackIndex : undefined, hasAlbum ? trackCount : undefined);
  }, [deck, hasAlbum, trackIndex, trackCount]);
  const clean = !asking && !showVideo && !editingDisc;
  const showingVideo = showVideo && !asking && !editingDisc;
  const awaitingStartTap = clean && needsTap && !playback && !introActive;
  const fullscreenActive = nativeFs || immersive;

  useEffect(() => {
    deck.focusStart = awaitingStartTap;
    onAwaitingStartChange?.(awaitingStartTap);
    return () => {
      deck.focusStart = false;
      onAwaitingStartChange?.(false);
    };
  }, [deck, awaitingStartTap, onAwaitingStartChange]);

  const clearIntroTimers = useCallback(() => {
    window.clearTimeout(introWatchdogRef.current);
    window.clearTimeout(introSeekTimerRef.current);
    window.clearTimeout(introUnmuteTimerRef.current);
  }, []);

  const finishIntro = useCallback(() => {
    clearIntroTimers();
    if (!introHoldRef.current) return;
    introHoldRef.current = false;
    setIntroActive(false);
    const p = player.current;
    if (p) {
      try {
        p.unMute();
        if (p.getPlayerState() !== PLAYING) p.playVideo();
      } catch {
        // ignore
      }
      const durationSec = (() => {
        try {
          return p.getDuration() || 0;
        } catch {
          return 0;
        }
      })();
      const pos = albumPosRef.current;
      setPlayback({ playing: true, ended: false, positionSec: 0, durationSec });
      deck.setPlayback({
        playing: true,
        positionSec: 0,
        durationSec,
        trackIndex: pos.hasAlbum ? pos.trackIndex : undefined,
        trackCount: pos.hasAlbum ? pos.trackCount : undefined,
      });
    }
  }, [clearIntroTimers, deck]);

  const startFirstTrackSequence = useCallback(() => {
    turntableFoley.unlock();
    turntableFoley.playButtonClick();
    if (introDoneRef.current) {
      deck.pressStart();
      return;
    }
    introDoneRef.current = true;
    unlockedRef.current = true;
    setHasStarted(true);
    introHoldRef.current = true;
    setIntroActive(true);
    try {
      player.current?.mute();
    } catch {
      // ignore
    }
    const pos = albumPosRef.current;
    deck.beginStart(pos.hasAlbum ? pos.trackIndex : undefined, pos.hasAlbum ? pos.trackCount : undefined);
    clearIntroTimers();
    introWatchdogRef.current = window.setTimeout(() => finishIntro(), 9500);
  }, [clearIntroTimers, deck, finishIntro]);

  useEffect(() => {
    deck.onNeedleLift = () => turntableFoley.playNeedleLift();
    deck.onNeedleDrop = (initial) => {
      turntableFoley.playNeedleDrop(initial);
      if (introHoldRef.current) {
        clearIntroTimers();
        introSeekTimerRef.current = window.setTimeout(() => {
          try {
            player.current?.seekTo(0, true);
          } catch {
            // ignore
          }
        }, 1080);
        introUnmuteTimerRef.current = window.setTimeout(() => finishIntro(), 1250);
      }
    };
    return () => {
      deck.onNeedleDrop = undefined;
      deck.onNeedleLift = undefined;
      clearIntroTimers();
      window.clearTimeout(pressedTimerRef.current);
    };
  }, [clearIntroTimers, deck, finishIntro]);

  useEffect(() => {
    const onFsChange = () => setNativeFs(isNativeFullscreen());
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('webkitfullscreenchange', onFsChange);
    };
  }, []);

  const toggleFullscreen = useCallback(() => {
    const doc = document as FullscreenDoc;
    const el = document.documentElement as FullscreenEl;
    if (isNativeFullscreen()) {
      if (doc.exitFullscreen) void doc.exitFullscreen().catch(() => {});
      else if (doc.webkitExitFullscreen) void doc.webkitExitFullscreen();
      return;
    }
    if (doc.fullscreenEnabled || doc.webkitFullscreenEnabled) {
      if (el.requestFullscreen) {
        void el.requestFullscreen().catch(() => setImmersive((v) => !v));
        return;
      }
      if (el.webkitRequestFullscreen) {
        try {
          void el.webkitRequestFullscreen();
          return;
        } catch {
          // fall through to immersive fallback
        }
      }
    }
    setImmersive((prev) => {
      const next = !prev;
      if (next) window.scrollTo(0, 1);
      return next;
    });
  }, []);

  useEffect(() => {
    if (playback) {
      window.clearTimeout(pressedTimerRef.current);
      setPressed(false);
    }
  }, [playback]);

  const handleTapStart = useCallback(() => {
    startFirstTrackSequence();
    setPressed(true);
    window.clearTimeout(pressedTimerRef.current);
    pressedTimerRef.current = window.setTimeout(() => setPressed(false), 1400);
  }, [startFirstTrackSequence]);

  const handleAutoStart = useCallback(() => {
    startFirstTrackSequence();
  }, [startFirstTrackSequence]);

  const handleNeedsTap = useCallback((next: boolean) => {
    setNeedsTap(next);
    if (next) {
      window.clearTimeout(pressedTimerRef.current);
      setPressed(false);
    }
  }, []);

  // Quietly prefetch neighbouring album tracks so transitions stay seamless
  useEffect(() => {
    if (!queue || queue.length <= 1) return;
    const indices = [trackIndex + 1, trackIndex + 2, trackIndex - 1];
    for (const idx of indices) {
      const item = queue[idx];
      if (!item || item.videoId) continue;
      const key = normalizeSongKey(`${item.artist} ${item.title}`);
      if (!key || videoCacheRef.current.has(key) || prefetchInFlightRef.current.has(key)) continue;
      prefetchInFlightRef.current.add(key);
      void searchSongVideos(`${item.artist} ${item.title}`.trim())
        .then((found) => {
          if (found?.length) videoCacheRef.current.set(key, found);
        })
        .catch(() => {})
        .finally(() => {
          prefetchInFlightRef.current.delete(key);
        });
    }
  }, [queue, trackIndex]);

  const lastSearch = useRef(0);
  const search = useCallback(async (text: string) => {
    const id = ++lastSearch.current;
    setSearching(true);
    setError('');
    // null: there is no key, or the searches of the day have run out
    const found = await searchSongVideos(text).catch(() => null);
    if (id !== lastSearch.current) return null;
    setSearching(false);
    if (found?.length) videoCacheRef.current.set(normalizeSongKey(text), found);
    setVideos(found ?? []);
    if (!found) setError('Ahora mismo no puedo buscar en YouTube. Pega arriba el enlace del vídeo.');
    else if (!found.length) setError('No he encontrado vídeos. Prueba con otras palabras.');
    return found ?? [];
  }, []);

  const watch = (id: string) => {
    lastSearch.current++;
    advancedRef.current = false;
    setSearching(false);
    setError('');
    setAsking(false);
    setEditingDisc(false);
    setVideoId(id);
  };

  // Switch tracks cleanly: keep Player mounted and platter spinning once unlocked
  useEffect(() => {
    blocked.current.clear();
    advancedRef.current = false;
    window.clearTimeout(pressedTimerRef.current);
    setPressed(false);
    setQuery(song);
    setError('');
    setAsking(false);
    setNeedsTap(false);

    const pos = albumPosRef.current;
    const key = normalizeSongKey(song);
    const cached = videoCacheRef.current.get(key);
    const cachedPick = cached ? pickSongVideo(cached, title, artist) : undefined;

    if (unlockedRef.current) {
      // Ignore lagging ticks from the previous video while switching tracks
      seekLockUntilRef.current = performance.now() + 900;
      // Keep the record spinning smoothly and never unmount the unlocked YouTube iframe
      setPlayback({ playing: true, ended: false, positionSec: 0, durationSec: 0 });
      deck.setPlayback({
        playing: true,
        positionSec: 0,
        durationSec: 180,
        trackIndex: pos.hasAlbum ? pos.trackIndex : undefined,
        trackCount: pos.hasAlbum ? pos.trackCount : undefined,
      });
      if (chosenId) {
        setSearching(false);
        setVideos([]);
        setVideoId(chosenId);
        return;
      }
      if (cachedPick && cached) {
        lastSearch.current++;
        setSearching(false);
        setVideos(cached);
        setVideoId(cachedPick.id);
        return;
      }
      try {
        player.current?.pauseVideo();
      } catch {
        // ignore
      }
      setVideos([]);
      void search(song).then((found) => {
        if (!found) return;
        const pick = pickSongVideo(found, title, artist);
        if (pick) setVideoId(pick.id);
        else setAsking(true);
      });
      return () => {
        lastSearch.current++;
      };
    }

    setPlayback(null);
    if (chosenId) {
      setVideos([]);
      setSearching(false);
      setVideoId(chosenId);
      return;
    }
    if (cachedPick && cached) {
      setVideos(cached);
      setSearching(false);
      setVideoId(cachedPick.id);
      return;
    }
    setVideos([]);
    setVideoId('');
    setSearching(true);
    void search(song).then((found) => {
      if (!found) return; // another search took over
      const pick = pickSongVideo(found, title, artist);
      if (pick) setVideoId(pick.id);
      else setAsking(true);
    });
    return () => {
      lastSearch.current++;
    };
  }, [search, song, title, artist, chosenId, deck]);

  const onPlayback = useCallback(
    (next: Playback | null) => {
      if (next && performance.now() < seekLockUntilRef.current) return;
      if (next?.playing && !next.ended) {
        unlockedRef.current = true;
        setHasStarted(true);
      }
      deck.setPlayback(
        next && !next.ended
          ? {
              playing: next.playing,
              positionSec: next.positionSec,
              durationSec: next.durationSec,
              trackIndex: hasAlbum ? trackIndex : undefined,
              trackCount: hasAlbum ? trackCount : undefined,
            }
          : next?.ended
            ? {
                playing: false,
                positionSec: next.durationSec,
                durationSec: next.durationSec,
                trackIndex: hasAlbum ? trackIndex : undefined,
                trackCount: hasAlbum ? trackCount : undefined,
              }
            : null,
      );
      setPlayback(next);
    },
    [deck, hasAlbum, trackIndex, trackCount],
  );

  // Auto-advance to the next track when an album song finishes
  useEffect(() => {
    if (!playback?.ended || !hasNext || advancedRef.current) return;
    advancedRef.current = true;
    onNextTrack?.();
  }, [playback?.ended, hasNext, onNextTrack]);

  // If the user opened "Otro vídeo" from a track that already had a chosen videoId, fetch options once
  useEffect(() => {
    if (asking && videos.length === 0 && !searching && !error && query.trim()) {
      void search(query.trim());
    }
  }, [asking, videos.length, searching, error, query, search]);

  const replay = useCallback(() => {
    advancedRef.current = false;
    seekLockUntilRef.current = performance.now() + 700;
    turntableFoley.unlock();
    turntableFoley.playButtonClick();
    if (introHoldRef.current) finishIntro();
    deck.pressStart();
    try {
      player.current?.unMute();
    } catch {
      // ignore
    }
    player.current?.seekTo(0, true);
    player.current?.playVideo();
    if (playback) {
      setPlayback({ ...playback, playing: true, ended: false, positionSec: 0 });
      deck.setPlayback({
        playing: true,
        positionSec: 0,
        durationSec: playback.durationSec,
        trackIndex: hasAlbum ? trackIndex : undefined,
        trackCount: hasAlbum ? trackCount : undefined,
      });
    }
  }, [deck, finishIntro, hasAlbum, playback, trackCount, trackIndex]);

  const togglePlay = useCallback(() => {
    if (playback?.ended) {
      replay();
      return;
    }
    if (introHoldRef.current) {
      finishIntro();
      player.current?.pauseVideo();
      return;
    }
    if (playback?.playing) player.current?.pauseVideo();
    else player.current?.playVideo();
  }, [finishIntro, playback?.ended, playback?.playing, replay]);

  const keyStateRef = useRef({
    clean,
    immersive,
    onExit,
    togglePlay,
    toggleFullscreen,
    wake,
    hasPrev,
    hasNext,
    onPrevTrack,
    onNextTrack,
  });
  keyStateRef.current = {
    clean,
    immersive,
    onExit,
    togglePlay,
    toggleFullscreen,
    wake,
    hasPrev,
    hasNext,
    onPrevTrack,
    onNextTrack,
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = keyStateRef.current;
      const onControl = ['BUTTON', 'INPUT', 'A'].includes((e.target as HTMLElement | null)?.tagName ?? '');
      if (e.key === 'Escape') {
        if (s.immersive) {
          setImmersive(false);
        } else if (!s.clean) {
          setEditingDisc(false);
          setAsking(false);
          setShowVideo(false);
        } else {
          s.onExit();
        }
      } else if ((e.key === 'f' || e.key === 'F') && !onControl && s.clean) {
        e.preventDefault();
        s.toggleFullscreen();
      } else if (e.key === 'ArrowRight' && !onControl && s.hasNext) s.onNextTrack?.();
      else if (e.key === 'ArrowLeft' && !onControl && s.hasPrev) s.onPrevTrack?.();
      else if (e.key === ' ' && !onControl) {
        e.preventDefault();
        s.togglePlay();
      } else {
        s.wake();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const onError = (message: string) => {
    if (introHoldRef.current) finishIntro();
    blocked.current.add(videoId);
    const next = pickSongVideo(
      videos.filter((v) => !blocked.current.has(v.id)),
      title,
      artist,
    );
    if (next) {
      watch(next.id);
      return;
    }
    setVideoId('');
    setShowVideo(false);
    setEditingDisc(false);
    setAsking(true);
    setError(message);
  };

  const onQuery = (text: string) => {
    setQuery(text);
    const id = videoIdFrom(text);
    if (id) watch(id);
  };

  const handleCopy = async () => {
    const ok = await onCopyLink();
    if (!ok) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  const another = (
    <button
      type="button"
      className="btn"
      onClick={() => {
        if (introHoldRef.current) finishIntro();
        setEditingDisc(false);
        setAsking((a) => !a);
      }}
    >
      <ListVideo size={18} aria-hidden="true" /> {asking ? 'Volver' : 'Otro vídeo'}
    </button>
  );
  const copyBtn = (
    <button type="button" className="btn" aria-label="Copiar enlace" onClick={() => void handleCopy()}>
      {copied ? <Check size={18} aria-hidden="true" /> : <Link2 size={18} aria-hidden="true" />}
      {copied ? 'Copiado' : 'Enlace'}
    </button>
  );
  const changeBtn = (
    <button type="button" className="btn" onClick={onChangeTrack}>
      <Search size={18} aria-hidden="true" /> Cambiar
    </button>
  );
  const editVideoBtn = (
    <button type="button" className="btn btn-solid" onClick={onExit}>
      <Film size={18} aria-hidden="true" /> Crear vídeo
    </button>
  );

  const sourceNote = hasAlbum
    ? `Reproduciendo álbum${albumName ? ` · ${albumName}` : ''} · ${trackIndex + 1} / ${trackCount} · Suena en YouTube`
    : 'Reproduciendo canción · Suena en YouTube';

  return (
    <div
      className="full"
      data-clean={clean || undefined}
      data-video={showingVideo || undefined}
      data-disc={editingDisc || undefined}
      data-immersive={immersive || undefined}
      data-awake={awake || !playback?.playing || playback?.ended || undefined}
    >
      <div className="full-deck" ref={deckAreaRef}>
        {!clean && orbitActive && onResetOrbit && (
          <button type="button" className="btn orbit-reset" onClick={onResetOrbit}>
            <Compass size={16} aria-hidden="true" /> Centrar
          </button>
        )}
      </div>
      <div className="full-side">
        {editingDisc ? (
          <div className="full-disc-head">
            <div className="full-song">
              <h1>{title}</h1>
              <p>{artist}</p>
            </div>
            <div className="full-disc-actions">
              {playback && (
                <button
                  type="button"
                  className="btn full-disc-play"
                  aria-label={playback.playing ? 'Pausar' : 'Reproducir'}
                  onClick={togglePlay}
                >
                  {playback.playing ? (
                    <Pause size={18} fill="currentColor" strokeWidth={0} aria-hidden="true" />
                  ) : (
                    <Play size={18} fill="currentColor" strokeWidth={0} aria-hidden="true" />
                  )}
                </button>
              )}
              <button type="button" className="btn btn-solid" onClick={() => setEditingDisc(false)}>
                Listo
              </button>
            </div>
          </div>
        ) : (
          !clean && (
            <div className="full-song">
              <h1>{title}</h1>
              <p>{artist}</p>
            </div>
          )
        )}
        {videoId && (
          <Player
            videoId={videoId}
            state={showingVideo ? 'shown' : needsTap && clean ? 'tap' : 'hidden'}
            unlockedRef={unlockedRef}
            introHoldRef={introHoldRef}
            playerRef={player}
            onPlayback={onPlayback}
            onNeedsTap={handleNeedsTap}
            onTapStart={handleTapStart}
            onAutoStart={handleAutoStart}
            onError={onError}
          />
        )}
        {editingDisc && discPanel && <div className="full-disc">{discPanel}</div>}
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
              <div
                className="search-field"
                onClick={(e) => {
                  if ((e.target as HTMLElement).closest('button')) return;
                  ytSearchInputRef.current?.focus();
                }}
              >
                {searching ? (
                  <Loader2 size={20} className="spin" aria-hidden="true" />
                ) : (
                  <Search size={20} aria-hidden="true" />
                )}
                <input
                  ref={ytSearchInputRef}
                  type="search"
                  enterKeyHint="search"
                  autoComplete="off"
                  placeholder="Busca en YouTube"
                  aria-label="Busca en YouTube o pega un enlace"
                  value={query}
                  onChange={(e) => onQuery(e.target.value)}
                />
                {query.length > 0 && (
                  <button
                    type="button"
                    className="search-clear"
                    aria-label="Borrar búsqueda"
                    onClick={() => {
                      setQuery('');
                      setError('');
                      ytSearchInputRef.current?.focus();
                    }}
                  >
                    <X size={16} aria-hidden="true" />
                  </button>
                )}
              </div>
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
              <VideoRows videos={videos} currentId={videoId} busy={searching} onPick={(video) => watch(video.id)} />
            )}
          </div>
        )}
        {editingDisc ? (
          <div className="full-controls">
            <button type="button" className="btn" aria-pressed={showSleeve} onClick={onToggleSleeve}>
              <Disc3 size={18} aria-hidden="true" /> Funda
            </button>
            {copyBtn}
            {editVideoBtn}
          </div>
        ) : (
          !clean && (
            <>
              <div className="full-controls">
                {showingVideo && (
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
                {changeBtn}
                {editVideoBtn}
              </div>
              <small>
                Suena en YouTube, con sus{' '}
                <a href="https://www.youtube.com/t/terms" target="_blank" rel="noopener">
                  condiciones de uso
                </a>
                .
              </small>
            </>
          )
        )}
      </div>
      {clean && (
        <>
          {!playback && needsTap && (
            <div className="start-target" data-pressed={pressed || undefined} role="status">
              <span className="start-ring" aria-hidden="true" />
              <div className="start-hint">
                <Play size={16} fill="currentColor" strokeWidth={0} aria-hidden="true" />
                <span>Toca para que suene</span>
              </div>
            </div>
          )}
          {!playback && !needsTap && !pressed && !introActive && !hasStarted && (
            <div className="full-start" role="status">
              <Loader2 size={26} className="spin" aria-hidden="true" />
              <span>{hasAlbum ? 'Reproduciendo álbum…' : 'Reproduciendo canción…'}</span>
            </div>
          )}
          {playback?.ended && !hasNext && (
            <button type="button" className="full-start full-replay" onClick={replay}>
              <RotateCcw size={24} aria-hidden="true" />
              <span>Volver a poner</span>
            </button>
          )}
          <div className="tv-song">
            <h1>{title}</h1>
            <p>{artist}</p>
            <small>{sourceNote}</small>
          </div>
          <div className="tv-controls full-bar">
            {hasAlbum && (
              <div className="tv-player">
                <button
                  type="button"
                  className="btn"
                  aria-label="Canción anterior"
                  disabled={!hasPrev}
                  onClick={onPrevTrack}
                >
                  <SkipBack size={18} fill="currentColor" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="btn"
                  aria-label={playback?.playing ? 'Pausar' : 'Reproducir'}
                  onClick={togglePlay}
                >
                  {playback?.playing ? (
                    <Pause size={18} fill="currentColor" strokeWidth={0} aria-hidden="true" />
                  ) : (
                    <Play size={18} fill="currentColor" strokeWidth={0} aria-hidden="true" />
                  )}
                </button>
                <button
                  type="button"
                  className="btn"
                  aria-label="Canción siguiente"
                  disabled={!hasNext}
                  onClick={onNextTrack}
                >
                  <SkipForward size={18} fill="currentColor" aria-hidden="true" />
                </button>
              </div>
            )}
            {!hasAlbum && playback && (
              <button
                type="button"
                className="btn"
                aria-label={playback.playing ? 'Pausar' : 'Reproducir'}
                onClick={togglePlay}
              >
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
                  if (introHoldRef.current) finishIntro();
                  advancedRef.current = false;
                  seekLockUntilRef.current = performance.now() + 700;
                  player.current?.seekTo(sec, true);
                  const next = { ...playback, ended: false, positionSec: sec };
                  setPlayback(next);
                  deck.setPlayback({
                    playing: next.playing,
                    positionSec: sec,
                    durationSec: next.durationSec,
                    trackIndex: hasAlbum ? trackIndex : undefined,
                    trackCount: hasAlbum ? trackCount : undefined,
                  });
                }}
              />
            )}
            <button type="button" className="btn" aria-pressed={showSleeve} onClick={onToggleSleeve}>
              <Disc3 size={18} aria-hidden="true" /> Funda
            </button>
            {discPanel && (
              <button
                type="button"
                className="btn"
                aria-pressed={editingDisc}
                onClick={() => {
                  setAsking(false);
                  setShowVideo(false);
                  setEditingDisc(true);
                }}
              >
                <Palette size={18} aria-hidden="true" /> Vinilo
              </button>
            )}
            {orbitActive && onResetOrbit && (
              <button type="button" className="btn" onClick={onResetOrbit}>
                <Compass size={18} aria-hidden="true" /> Centrar
              </button>
            )}
            <button type="button" className="btn" aria-pressed={fullscreenActive} onClick={toggleFullscreen}>
              {fullscreenActive ? <Minimize size={18} aria-hidden="true" /> : <Maximize size={18} aria-hidden="true" />}
              {fullscreenActive ? 'Ventana' : 'Pantalla completa'}
            </button>
            {another}
            {copyBtn}
            {changeBtn}
            {editVideoBtn}
          </div>
          {immersive && (
            <button
              type="button"
              className="btn immersive-exit"
              aria-label="Salir de pantalla completa"
              onClick={() => setImmersive(false)}
            >
              <Minimize size={18} aria-hidden="true" />
            </button>
          )}
        </>
      )}
    </div>
  );
};

const Seek: React.FC<{ playback: Playback; onSeek: (sec: number) => void }> = ({ playback, onSeek }) => {
  const { positionSec, durationSec } = playback;
  const [draft, setDraft] = useState<number | null>(null);
  const draggingRef = useRef(false);
  const shown = draft ?? positionSec;

  return (
    <>
      <output>{formatClock(shown)}</output>
      <input
        type="range"
        className="range"
        min={0}
        max={Math.floor(durationSec)}
        step={1}
        value={Math.floor(shown)}
        style={{ '--p': `${(shown / Math.max(1, durationSec)) * 100}%` } as React.CSSProperties}
        onPointerDown={() => {
          draggingRef.current = true;
        }}
        onPointerUp={(e) => {
          draggingRef.current = false;
          const next = Number((e.target as HTMLInputElement).value);
          setDraft(null);
          onSeek(next);
        }}
        onPointerCancel={() => {
          draggingRef.current = false;
          setDraft(null);
        }}
        onChange={(e) => {
          const next = Number(e.target.value);
          if (draggingRef.current) {
            setDraft(next);
          } else {
            onSeek(next);
          }
        }}
        aria-label="Momento de la canción"
        aria-valuetext={formatClock(shown)}
      />
      <output>{formatClock(durationSec)}</output>
    </>
  );
};

interface PlayerProps {
  videoId: string;
  /** tap: out of the picture, but the next tap on the START button goes to it */
  state: 'shown' | 'tap' | 'hidden';
  unlockedRef: React.MutableRefObject<boolean>;
  introHoldRef: React.MutableRefObject<boolean>;
  playerRef: React.MutableRefObject<YoutubePlayer | null>;
  onPlayback: (playback: Playback | null) => void;
  onNeedsTap: (needsTap: boolean) => void;
  onTapStart: () => void;
  onAutoStart: () => void;
  onError: (message: string) => void;
}

/** Without news from the browser, how long to wait before zooming onto START for a tap */
const TAP_AFTER_MS =
  typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches ? 1600 : 3500;

const Player: React.FC<PlayerProps> = ({
  videoId,
  state,
  unlockedRef,
  introHoldRef,
  playerRef,
  onPlayback,
  onNeedsTap,
  onTapStart,
  onAutoStart,
  onError,
}) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef(state);
  const prevStateRef = useRef(state);
  const tapFiredRef = useRef(false);
  if (state === 'tap' && prevStateRef.current !== 'tap') {
    tapFiredRef.current = false;
  }
  prevStateRef.current = state;
  stateRef.current = state;
  const events = useRef({ onError, onPlayback, onNeedsTap, onTapStart, onAutoStart });
  events.current = { onError, onPlayback, onNeedsTap, onTapStart, onAutoStart };
  /** One player for all the videos: the first tap is good for the next ones too */
  const loadedId = useRef('');
  const wantedId = useRef(videoId);
  const waitingSince = useRef(0);
  const switchedAtRef = useRef(0);
  const ignoreEndedUntilRef = useRef(0);
  const autoRetryTimerRef = useRef(0);

  const load = useCallback(() => {
    const player = playerRef.current;
    if (!player || loadedId.current === wantedId.current) return;
    const isSwitch = Boolean(loadedId.current);
    loadedId.current = wantedId.current;
    waitingSince.current = performance.now();
    window.clearTimeout(autoRetryTimerRef.current);
    if (isSwitch) {
      switchedAtRef.current = waitingSince.current;
      ignoreEndedUntilRef.current = waitingSince.current + 3000;
      if (unlockedRef.current) {
        autoRetryTimerRef.current = window.setTimeout(() => {
          const p = playerRef.current;
          if (!p) return;
          try {
            const st = p.getPlayerState();
            if (st !== PLAYING && st !== BUFFERING) p.playVideo();
          } catch {
            // ignore
          }
        }, 1800);
      }
    }
    player.loadVideoById(wantedId.current);
  }, [playerRef, unlockedRef]);

  useEffect(() => {
    wantedId.current = videoId;
    load();
  }, [videoId, load]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const iframe = document.createElement('iframe');
    iframe.src = playerUrl(wantedId.current);
    iframe.title = 'Reproductor de YouTube';
    iframe.allow = 'autoplay; encrypted-media';
    iframe.referrerPolicy = 'strict-origin-when-cross-origin';
    loadedId.current = wantedId.current;
    host.replaceChildren(iframe);

    let alive = true;
    let poll = 0;
    let ytPlayer: YoutubePlayer | null = null;
    const fireTapStartOnce = () => {
      if (tapFiredRef.current) return;
      tapFiredRef.current = true;
      events.current.onTapStart();
    };
    loadYoutube().then(
      (YT) => {
        if (!alive) return;
        ytPlayer = new YT.Player(iframe, {
          events: {
            onReady: () => {
              if (!alive || !ytPlayer) return;
              playerRef.current = ytPlayer;
              waitingSince.current = performance.now();
              load();
              // The needle follows the player, wherever the user moves it
              poll = window.setInterval(() => {
                if (!ytPlayer) return;
                const now = ytPlayer.getPlayerState();
                const positionSec = ytPlayer.getCurrentTime();
                const durationSec = ytPlayer.getDuration();
                if (introHoldRef.current) {
                  if (now === PLAYING || now === BUFFERING) {
                    try {
                      ytPlayer.mute();
                    } catch {
                      // ignore
                    }
                    waitingSince.current = Infinity;
                    events.current.onNeedsTap(false);
                  }
                  return;
                }
                if (now === ENDED) {
                  if (performance.now() < ignoreEndedUntilRef.current) return;
                  waitingSince.current = Infinity;
                  events.current.onNeedsTap(false);
                  events.current.onPlayback({
                    playing: false,
                    ended: true,
                    positionSec: durationSec || positionSec,
                    durationSec,
                  });
                  return;
                }
                const started =
                  now === PLAYING || (positionSec > 0 && (now === PAUSED || now === BUFFERING));
                if (started && (positionSec < 3 || performance.now() > switchedAtRef.current + 350)) {
                  ignoreEndedUntilRef.current = 0;
                }
                if (started && !unlockedRef.current && now === PLAYING) {
                  try {
                    ytPlayer.mute();
                  } catch {
                    // ignore
                  }
                  waitingSince.current = Infinity;
                  events.current.onNeedsTap(false);
                  events.current.onAutoStart();
                  return;
                }
                if (started) {
                  events.current.onPlayback({ playing: now === PLAYING, ended: false, positionSec, durationSec });
                } else if (!unlockedRef.current) {
                  events.current.onPlayback(null);
                }
                const tapWait = unlockedRef.current ? 5500 : TAP_AFTER_MS;
                if (started || now === BUFFERING) {
                  waitingSince.current = Infinity;
                  events.current.onNeedsTap(false);
                } else if (performance.now() - waitingSince.current > tapWait) {
                  waitingSince.current = Infinity;
                  events.current.onNeedsTap(true);
                }
              }, 400);
            },
            onStateChange: (ev) => {
              if (!alive || !ytPlayer) return;
              if (ev.data === PLAYING || ev.data === BUFFERING) {
                try {
                  if (ytPlayer.getCurrentTime() < 3 || performance.now() > switchedAtRef.current + 350) {
                    ignoreEndedUntilRef.current = 0;
                  }
                } catch {
                  // ignore
                }
                if (introHoldRef.current) {
                  try {
                    ytPlayer.mute();
                  } catch {
                    // ignore
                  }
                  waitingSince.current = Infinity;
                  events.current.onNeedsTap(false);
                  return;
                }
                if (stateRef.current === 'tap') {
                  fireTapStartOnce();
                  waitingSince.current = Infinity;
                  events.current.onNeedsTap(false);
                  return;
                }
                if (ev.data === PLAYING && !unlockedRef.current) {
                  try {
                    ytPlayer.mute();
                  } catch {
                    // ignore
                  }
                  waitingSince.current = Infinity;
                  events.current.onNeedsTap(false);
                  events.current.onAutoStart();
                }
              }
            },
            onAutoplayBlocked: () => {
              if (!alive) return;
              if (unlockedRef.current) {
                waitingSince.current = performance.now();
                return;
              }
              events.current.onNeedsTap(true);
            },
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
      if (stateRef.current === 'tap' && host.contains(document.activeElement)) {
        fireTapStartOnce();
        waitingSince.current = performance.now();
        tapped = window.setTimeout(() => events.current.onNeedsTap(false), 500);
      }
    };
    window.addEventListener('blur', onBlur);
    return () => {
      alive = false;
      window.clearInterval(poll);
      window.clearTimeout(tapped);
      window.clearTimeout(autoRetryTimerRef.current);
      window.removeEventListener('blur', onBlur);
      try {
        ytPlayer?.destroy();
      } catch {
        // ignore
      }
      host.replaceChildren();
      playerRef.current = null;
      events.current.onPlayback(null);
      events.current.onNeedsTap(false);
    };
  }, [playerRef, load, introHoldRef, unlockedRef]);

  useEffect(() => {
    const iframe = hostRef.current?.querySelector('iframe');
    if (!iframe) return;
    if (state === 'hidden') iframe.tabIndex = -1;
    else iframe.removeAttribute('tabindex');
  }, [state]);

  return (
    <div
      ref={hostRef}
      className="full-player"
      data-state={state}
      aria-hidden={state === 'hidden' || undefined}
    />
  );
};

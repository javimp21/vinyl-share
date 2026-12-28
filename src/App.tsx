import React, { lazy, memo, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Compass, ListMusic, Search, Tv } from 'lucide-react';
import { TurntableStage, type FrameRect } from './components/TurntableStage';
import { Transport } from './components/Transport';
import { FullSong } from './components/FullSong';
import { ExportDock } from './components/ExportDock';
import { SearchPanel, type QuickPick } from './components/panel/SearchPanel';
import { DiscTab, type KeyFormProps, type SaveResult } from './components/panel/DiscTab';
import { SceneTab } from './components/panel/SceneTab';
import { VideoTab } from './components/panel/VideoTab';
import { LiveAudioController } from './lib/audioPreview';
import { turntableFoley } from './lib/turntableFoley';
import { probeBrowserAudioDuration, readBasicId3Tags } from './lib/id3Reader';
import { buildVinylFromPalette, extractCoverPalette, type CoverPalette } from './lib/palette';
import { deriveRoomTheme } from './lib/roomTheme';
import { cleanTitle } from './lib/caption';
import {
  computeRigState,
  DEFAULT_PLAY_DURATION,
  getTimelineMarkers,
  MAX_PLAY_DURATION,
  nonMusicDuration,
} from './lib/timeline';
import type { StageCaptureController } from './lib/exporterClient';
import { LiveDeck } from './lib/liveDeck';
import { beginLogin, completeLogin, isTvOffered, readTokens, SPOTIFY_CLIENT_ID } from './lib/spotify';
import { useTvSession } from './lib/useTvSession';
import { pickSongVideo, searchSongVideos, trackFromVideo } from './lib/youtube';
import { buildShareUrl, parseShareUrl } from './lib/shareUrl';
import { fetchVinylSuggestion, seedFor, vinylFromSuggestion } from './lib/vinylLook';
import type {
  AlbumResult,
  ArtistResult,
  DiscPhotoKind,
  ExportProgress,
  SceneConfig,
  SearchBrowseView,
  TrackResult,
  VinylConfig,
  VinylSuggestion,
  VinylVariant,
} from './types';

const TvMode = lazy(() => import('./components/TvMode').then((m) => ({ default: m.TvMode })));

const INITIAL_VINYL: VinylConfig = {
  pattern: 'splatter',
  primaryColor: '#f4b41a',
  secondaryColor: '#17171a',
  accentColor: '#f7f2e6',
  translucent: false,
  seed: 2026,
  source: 'cover',
};
const INITIAL_ROOM = ['#f4b41a'];
// Opens on the record already spinning, with the room lit
const INITIAL_TIME = 10.4;

type EditTab = 'disc' | 'scene' | 'video';
const TABS: Array<[EditTab, string]> = [
  ['disc', 'Disco'],
  ['scene', 'Escena'],
  ['video', 'Vídeo'],
];

const IDLE_EXPORT: ExportProgress = { status: 'idle', message: '', frame: 0, totalFrames: 0 };

// Rendering the canvas host again mid-export would reset its size, so it only follows its own props
const Stage = memo(TurntableStage);

export default function App() {
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [results, setResults] = useState<TrackResult[]>([]);
  const [artists, setArtists] = useState<ArtistResult[]>([]);
  const [albums, setAlbums] = useState<AlbumResult[]>([]);
  const [browseView, setBrowseView] = useState<SearchBrowseView>({ kind: 'search' });
  const [selectedTrack, setSelectedTrack] = useState<TrackResult | null>(null);
  const [loadingVinylInfo, setLoadingVinylInfo] = useState(false);
  const [vinylConfig, setVinylConfig] = useState<VinylConfig>(INITIAL_VINYL);
  const [detectedVariants, setDetectedVariants] = useState<VinylVariant[]>([]);
  const [discogsConfigured, setDiscogsConfigured] = useState(false);
  const [canEditDiscogsToken, setCanEditDiscogsToken] = useState(false);
  const [tavilyConfigured, setTavilyConfigured] = useState(false);
  const [canEditTavilyToken, setCanEditTavilyToken] = useState(false);
  const [localExportAvailable, setLocalExportAvailable] = useState(false);
  const [youtubeAudioAvailable, setYoutubeAudioAvailable] = useState(false);
  const [ytAudio, setYtAudio] = useState<{ videoId: string; url: string; durationSec: number } | null>(null);
  const [ytAudioStatus, setYtAudioStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [ytAudioError, setYtAudioError] = useState<string | null>(null);
  const [ytRetryNonce, setYtRetryNonce] = useState(0);
  const [activeFullVideoId, setActiveFullVideoId] = useState('');

  const [sceneConfig, setSceneConfig] = useState<SceneConfig>({
    handStyle: 'natural',
    environment: 'color',
    dustCoverOpen: false,
    cameraMode: 'dynamic',
    aspect: 'square',
    quality: 'high',
    showCaption: true,
    showSleeve: true,
    centerLabelMode: 'real',
    fastIntro: false,
  });

  const [playDuration, setPlayDuration] = useState(DEFAULT_PLAY_DURATION);
  const [previewDuration, setPreviewDuration] = useState(29.5);
  const [localAudio, setLocalAudio] = useState<{ url: string; name: string; durationSec: number } | null>(null);
  const [audioStartOffset, setAudioStartOffset] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [displayTime, setDisplayTime] = useState(INITIAL_TIME);
  const [exportProgress, setExportProgress] = useState<ExportProgress>(IDLE_EXPORT);

  // Room color follows the cover until the user picks another one
  const [roomColors, setRoomColors] = useState<string[]>(INITIAL_ROOM);
  const [roomPick, setRoomPick] = useState<string | null>(null);

  const [searchOpen, setSearchOpen] = useState(true);
  const [searchFocused, setSearchFocused] = useState(false);
  const [tab, setTab] = useState<EditTab>('disc');
  const [busyPick, setBusyPick] = useState<string | null>(null);
  const [pickError, setPickError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const stageRef = useRef<StageCaptureController | null>(null);
  const timeRef = useRef(INITIAL_TIME);
  const audioRef = useRef<LiveAudioController | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);
  const searchReqIdRef = useRef(0);
  const browseReqIdRef = useRef(0);
  const selectReqIdRef = useRef(0);
  const frameElRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<FrameRect | null>(null);
  const artistReleasesCacheRef = useRef<Map<string, { albums: AlbumResult[]; singles: AlbumResult[] }>>(
    new Map(),
  );
  const lastPaletteRef = useRef<CoverPalette | null>(null);
  const localBlobUrlRef = useRef<string | null>(null);
  const localCoverBlobUrlRef = useRef<string | null>(null);
  const exportBlobUrlRef = useRef<string | null>(null);
  const shareHydratedRef = useRef(false);
  const resolvedVideoIdsRef = useRef<Map<string, string>>(new Map());
  const ytPrepareCacheRef = useRef<
    Map<string, { url: string; durationSec: number; expiresAt: number }>
  >(new Map());
  const ytPrepareInFlightRef = useRef<
    Map<string, Promise<{ url: string; durationSec: number }>>
  >(new Map());
  const lastYtRetryRef = useRef(0);
  const selectedTrackIdRef = useRef<string | undefined>(undefined);
  selectedTrackIdRef.current = selectedTrack?.id;
  const ytAudioRef = useRef(ytAudio);
  ytAudioRef.current = ytAudio;
  const ytAudioStatusRef = useRef(ytAudioStatus);
  ytAudioStatusRef.current = ytAudioStatus;

  const revokeLocalBlobUrl = useCallback(() => {
    if (localBlobUrlRef.current) {
      URL.revokeObjectURL(localBlobUrlRef.current);
      localBlobUrlRef.current = null;
    }
    if (localCoverBlobUrlRef.current) {
      URL.revokeObjectURL(localCoverBlobUrlRef.current);
      localCoverBlobUrlRef.current = null;
    }
  }, []);

  const replaceExportProgress = useCallback((next: ExportProgress) => {
    if (next.url && next.url.startsWith('blob:')) {
      if (exportBlobUrlRef.current && exportBlobUrlRef.current !== next.url) {
        URL.revokeObjectURL(exportBlobUrlRef.current);
      }
      exportBlobUrlRef.current = next.url;
    } else if (next.status === 'idle' || next.status === 'preparing' || next.status === 'error') {
      if (exportBlobUrlRef.current) {
        URL.revokeObjectURL(exportBlobUrlRef.current);
        exportBlobUrlRef.current = null;
      }
    }
    setExportProgress(next);
  }, []);

  useEffect(() => {
    return () => {
      if (localBlobUrlRef.current) URL.revokeObjectURL(localBlobUrlRef.current);
      if (localCoverBlobUrlRef.current) URL.revokeObjectURL(localCoverBlobUrlRef.current);
      if (exportBlobUrlRef.current) URL.revokeObjectURL(exportBlobUrlRef.current);
    };
  }, []);

  const [tvOpen, setTvOpen] = useState(false);
  const [tvSleeve, setTvSleeve] = useState(false);
  const [tvError, setTvError] = useState('');
  const tv = useTvSession(tvOpen);

  const [fullOpen, setFullOpen] = useState(false);
  const [fullSleeve, setFullSleeve] = useState(false);
  const [fullLights, setFullLights] = useState(false);
  const [fullAwaitingStart, setFullAwaitingStart] = useState(false);
  const [orbitActive, setOrbitActive] = useState(false);
  const [fullDeck, setFullDeck] = useState(() => new LiveDeck());
  const [queue, setQueue] = useState<TrackResult[]>([]);
  const [queueIndex, setQueueIndex] = useState(0);
  const deckAreaRef = useRef<HTMLDivElement>(null);
  /** Something else drives the turntable, not the video timeline */
  const live = tvOpen || fullOpen;

  useEffect(() => {
    fullDeck.onLights = setFullLights;
    return () => {
      fullDeck.onLights = undefined;
    };
  }, [fullDeck]);

  const isExporting =
    exportProgress.status === 'preparing' ||
    exportProgress.status === 'rendering' ||
    exportProgress.status === 'encoding';

  const waitingForYoutubeAudio =
    !live && !localAudio && youtubeAudioAvailable && Boolean(selectedTrack) && ytAudioStatus === 'loading';
  const activeAudioUrl =
    localAudio?.url || ytAudio?.url || (waitingForYoutubeAudio ? '' : selectedTrack?.previewUrl || '');
  const effectiveAudioDuration = localAudio?.durationSec ?? ytAudio?.durationSec ?? previewDuration;
  const maxPlayDuration = activeAudioUrl
    ? Math.max(6, Math.min(MAX_PLAY_DURATION, Math.floor(effectiveAudioDuration)))
    : 60;

  const timelineConfig = useMemo(
    () => ({
      playDuration,
      fps: 30,
      fastIntro: sceneConfig.fastIntro,
      trackIndex: queue.length > 1 ? queueIndex : undefined,
      trackCount: queue.length > 1 ? queue.length : undefined,
      audioStartOffset,
      audioDuration: effectiveAudioDuration,
    }),
    [playDuration, sceneConfig.fastIntro, queue.length, queueIndex, audioStartOffset, effectiveAudioDuration],
  );
  const markers = useMemo(() => getTimelineMarkers(timelineConfig), [timelineConfig]);
  const rigSnapshot = useMemo(
    () => computeRigState(displayTime, timelineConfig, sceneConfig.cameraMode),
    [displayTime, timelineConfig, sceneConfig.cameraMode],
  );

  const maxAudioStartOffset = useMemo(
    () => (activeAudioUrl ? Math.max(0, Math.floor(effectiveAudioDuration - playDuration)) : 0),
    [activeAudioUrl, effectiveAudioDuration, playDuration],
  );

  // Clamp play duration whenever available audio length drops (e.g. fallback to 30s preview)
  useEffect(() => {
    if (activeAudioUrl && playDuration > maxPlayDuration) {
      setPlayDuration(maxPlayDuration);
    }
  }, [activeAudioUrl, playDuration, maxPlayDuration]);

  // Clamp audio start offset whenever duration or playDuration shrinks available headroom
  useEffect(() => {
    if (audioStartOffset > maxAudioStartOffset) {
      setAudioStartOffset(maxAudioStartOffset);
    }
  }, [audioStartOffset, maxAudioStartOffset]);

  // Check backend runtime capabilities & local token flags
  useEffect(() => {
    void fetch('/api/health')
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { localExport?: boolean; youtubeAudio?: boolean; workerHealthUrl?: string } | null) => {
        if (d) {
          setLocalExportAvailable(Boolean(d.localExport));
          setYoutubeAudioAvailable(Boolean(d.youtubeAudio));
          if (d.workerHealthUrl) {
            void fetch(d.workerHealthUrl).catch(() => {});
          }
        }
      })
      .catch(() => {});
    void fetch('/api/discogs-status')
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { configured?: boolean; editable?: boolean } | null) => {
        if (d) {
          setDiscogsConfigured(Boolean(d.configured));
          setCanEditDiscogsToken(Boolean(d.editable));
        }
      })
      .catch(() => {});
    void fetch('/api/tavily-status')
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { configured?: boolean; editable?: boolean } | null) => {
        if (d) {
          setTavilyConfigured(Boolean(d.configured));
          setCanEditTavilyToken(Boolean(d.editable));
        }
      })
      .catch(() => {});
  }, []);

  // Initialize live Web Audio controller once
  useEffect(() => {
    const ctrl = new LiveAudioController();
    ctrl.setOnDurationChange((dur) => {
      setPreviewDuration(dur);
    });
    audioRef.current = ctrl;
    return () => {
      ctrl.dispose();
      audioRef.current = null;
    };
  }, []);

  useEffect(() => {
    audioRef.current?.setMuted(muted);
  }, [muted]);

  useEffect(() => {
    // Skip downloading 30s preview audio while FullSong/TvMode owns playback
    audioRef.current?.loadTrack(live ? '' : activeAudioUrl);
  }, [activeAudioUrl, live]);

  const prepareYoutubeAudioForId = useCallback(
    async (vid: string, force = false): Promise<{ url: string; durationSec: number }> => {
      if (force) {
        ytPrepareCacheRef.current.delete(vid);
      } else {
        const cached = ytPrepareCacheRef.current.get(vid);
        if (cached && cached.expiresAt > Date.now()) {
          return { url: cached.url, durationSec: cached.durationSec };
        }
      }

      const existing = ytPrepareInFlightRef.current.get(vid);
      if (existing) return existing;

      const task = (async () => {
        const res = await fetch(`/api/youtube-audio?v=${encodeURIComponent(vid)}&prepare=1`);
        const data = (await res.json().catch(() => null)) as {
          ok?: boolean;
          url?: string;
          prepareUrl?: string;
          durationSec?: number;
          error?: string;
        } | null;
        if (!res.ok || !data?.ok || !data.url) {
          throw new Error(data?.error || 'No se pudo descargar el audio de YouTube.');
        }

        let durationSec = data.durationSec;
        if (data.prepareUrl) {
          const prepRes = await fetch(data.prepareUrl);
          const prepData = (await prepRes.json().catch(() => null)) as {
            ok?: boolean;
            durationSec?: number;
            error?: string;
          } | null;
          if (
            !prepRes.ok ||
            !prepData?.ok ||
            !Number.isFinite(prepData.durationSec) ||
            (prepData.durationSec ?? 0) <= 1
          ) {
            throw new Error(prepData?.error || 'No se pudo descargar el audio de YouTube.');
          }
          durationSec = prepData.durationSec;
        }

        if (!Number.isFinite(durationSec) || (durationSec ?? 0) <= 1) {
          throw new Error('No se pudo descargar el audio de YouTube.');
        }

        const result = { url: data.url, durationSec: durationSec! };
        ytPrepareCacheRef.current.set(vid, {
          ...result,
          expiresAt: Date.now() + 15 * 60 * 1000,
        });
        return result;
      })().finally(() => {
        ytPrepareInFlightRef.current.delete(vid);
      });

      ytPrepareInFlightRef.current.set(vid, task);
      return task;
    },
    [],
  );

  // Silently prefetch full YouTube audio while the user listens in FullSong (after 3.5s dwell)
  useEffect(() => {
    if (!fullOpen || !youtubeAudioAvailable || !activeFullVideoId || localAudio) return;
    const vid = activeFullVideoId;
    const timer = window.setTimeout(() => {
      void prepareYoutubeAudioForId(vid).catch(() => {});
    }, 3500);
    return () => window.clearTimeout(timer);
  }, [fullOpen, youtubeAudioAvailable, activeFullVideoId, localAudio, prepareYoutubeAudioForId]);

  // Prepare full YouTube audio in the editor when available (reuses prefetch cache & in-flight promises)
  useEffect(() => {
    if (localAudio || !selectedTrack) {
      setYtAudio(null);
      setYtAudioStatus('idle');
      setYtAudioError(null);
      return;
    }
    if (live || !youtubeAudioAvailable) return;

    const forceRetry = ytRetryNonce !== lastYtRetryRef.current;
    lastYtRetryRef.current = ytRetryNonce;

    const trackId = selectedTrack.id;
    const trackTitle = selectedTrack.title;
    const trackArtist = selectedTrack.artist;
    const knownVid = selectedTrack.videoId || resolvedVideoIdsRef.current.get(trackId);
    if (
      !forceRetry &&
      knownVid &&
      ytAudioRef.current?.videoId === knownVid &&
      ytAudioStatusRef.current === 'ready'
    ) {
      return;
    }

    if (!forceRetry && knownVid) {
      const cached = ytPrepareCacheRef.current.get(knownVid);
      if (cached && cached.expiresAt > Date.now()) {
        setYtAudio({ videoId: knownVid, url: cached.url, durationSec: cached.durationSec });
        setYtAudioStatus('ready');
        setYtAudioError(null);
        return;
      }
    }

    let cancelled = false;
    setYtAudio(null);
    setYtAudioStatus('loading');
    setYtAudioError(null);

    void (async () => {
      try {
        let vid = knownVid;
        if (!vid) {
          const found = await searchSongVideos(`${trackArtist} ${trackTitle}`.trim());
          if (cancelled) return;
          const pick = pickSongVideo(found, trackTitle, trackArtist);
          if (!pick) {
            setYtAudioStatus('error');
            setYtAudioError('No se encontró esta canción en YouTube.');
            return;
          }
          vid = pick.id;
          resolvedVideoIdsRef.current.set(trackId, vid);
        }

        const prepared = await prepareYoutubeAudioForId(vid, forceRetry);
        if (cancelled) return;
        setYtAudio({ videoId: vid, url: prepared.url, durationSec: prepared.durationSec });
        setYtAudioStatus('ready');
      } catch (err) {
        if (cancelled || (err instanceof Error && err.name === 'AbortError')) return;
        setYtAudioStatus('error');
        setYtAudioError(
          err instanceof Error && err.message
            ? err.message
            : 'No se pudo obtener el audio de YouTube.',
        );
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    live,
    localAudio,
    selectedTrack?.id,
    selectedTrack?.videoId,
    selectedTrack?.title,
    selectedTrack?.artist,
    youtubeAudioAvailable,
    ytRetryNonce,
    prepareYoutubeAudioForId,
  ]);

  // Sync preview audio whenever playback state/time updates
  useEffect(() => {
    audioRef.current?.sync(displayTime, isPlaying, {
      buttonPressTime: markers.buttonPressTime,
      needleDropTime: markers.needleDropTime,
      needleLiftTime: markers.needleLiftTime,
      audioStartOffset,
    });
    if (isPlaying && displayTime >= markers.totalDuration) {
      setIsPlaying(false);
      timeRef.current = markers.totalDuration;
      setDisplayTime(markers.totalDuration);
      audioRef.current?.stopMusic();
    }
  }, [displayTime, isPlaying, markers, audioStartOffset]);

  const handleTimeTick = useCallback((t: number) => {
    if (t >= markers.totalDuration) {
      timeRef.current = markers.totalDuration;
      setDisplayTime(markers.totalDuration);
      setIsPlaying(false);
      return;
    }
    setDisplayTime(t);
  }, [markers.totalDuration]);

  const handleTogglePlay = useCallback(() => {
    if (isExporting) return;
    audioRef.current?.unlock();
    setIsPlaying((prev) => {
      if (prev) return false;
      if (timeRef.current >= markers.totalDuration - 0.15) {
        timeRef.current = 0;
        setDisplayTime(0);
        audioRef.current?.resetTriggers();
      }
      return true;
    });
  }, [isExporting, markers.totalDuration]);

  // Global Space key toggles play/pause when not typing in form controls
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || live) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON') return;
      if (target?.isContentEditable || isExporting) return;
      e.preventDefault();
      handleTogglePlay();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleTogglePlay, isExporting, live]);

  const handleScrub = (nextTime: number) => {
    timeRef.current = nextTime;
    setDisplayTime(nextTime);
    if (nextTime < markers.buttonPressTime) {
      audioRef.current?.resetTriggers();
    }
  };

  const handleSearch = useCallback(async (overrideQuery?: string) => {
    const q = (overrideQuery ?? searchQuery).trim();
    browseReqIdRef.current++;
    setBrowseView({ kind: 'search' });
    if (!q) {
      searchReqIdRef.current++;
      setResults([]);
      setArtists([]);
      setAlbums([]);
      setHasSearched(false);
      setSearchError(null);
      setSearching(false);
      return;
    }
    const reqId = ++searchReqIdRef.current;
    setSearching(true);
    setSearchError(null);
    try {
      const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = (await res.json()) as {
        results?: TrackResult[];
        artists?: ArtistResult[];
        albums?: AlbumResult[];
      };
      if (reqId !== searchReqIdRef.current) return;
      setResults(data.results ?? []);
      setArtists(data.artists ?? []);
      setAlbums(data.albums ?? []);
      setHasSearched(true);
    } catch {
      if (reqId !== searchReqIdRef.current) return;
      setResults([]);
      setArtists([]);
      setAlbums([]);
      setHasSearched(true);
      setSearchError('No se pudo buscar en este momento.');
    } finally {
      if (reqId === searchReqIdRef.current) {
        setSearching(false);
      }
    }
  }, [searchQuery]);

  // 450ms debounced auto-search while typing
  useEffect(() => {
    const q = searchQuery.trim();
    if (!q) {
      searchReqIdRef.current++;
      browseReqIdRef.current++;
      setResults([]);
      setArtists([]);
      setAlbums([]);
      setBrowseView({ kind: 'search' });
      setHasSearched(false);
      setSearchError(null);
      setSearching(false);
      return;
    }
    if (q.length < 2) return;
    const timer = window.setTimeout(() => {
      void handleSearch(q);
    }, 450);
    return () => window.clearTimeout(timer);
  }, [searchQuery, handleSearch]);

  const handleOpenArtist = useCallback(async (artist: ArtistResult) => {
    const reqId = ++browseReqIdRef.current;
    const cached = artistReleasesCacheRef.current.get(artist.id);
    if (cached) {
      setBrowseView({
        kind: 'artist',
        artist,
        loading: false,
        error: null,
        albums: cached.albums,
        singles: cached.singles,
      });
      return;
    }

    setBrowseView({
      kind: 'artist',
      artist,
      loading: true,
      error: null,
      albums: [],
      singles: [],
    });

    const params = new URLSearchParams();
    if (artist.itunesId) params.set('itunesId', artist.itunesId);
    if (artist.deezerId) params.set('deezerId', artist.deezerId);

    try {
      const res = await fetch(`/api/artist-releases?${params.toString()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { albums?: AlbumResult[]; singles?: AlbumResult[] };
      if (reqId !== browseReqIdRef.current) return;
      const nextAlbums = data.albums ?? [];
      const nextSingles = data.singles ?? [];
      artistReleasesCacheRef.current.set(artist.id, { albums: nextAlbums, singles: nextSingles });
      setBrowseView({
        kind: 'artist',
        artist,
        loading: false,
        error: null,
        albums: nextAlbums,
        singles: nextSingles,
      });
    } catch {
      if (reqId !== browseReqIdRef.current) return;
      setBrowseView({
        kind: 'artist',
        artist,
        loading: false,
        error: 'No se pudo cargar la discografía.',
        albums: [],
        singles: [],
      });
    }
  }, []);

  const handleOpenAlbum = useCallback(async (album: AlbumResult, fromArtist?: ArtistResult) => {
    const reqId = ++browseReqIdRef.current;
    setBrowseView({
      kind: 'album',
      album,
      fromArtist,
      loading: true,
      error: null,
      tracks: [],
    });

    const params = new URLSearchParams();
    if (album.itunesId) params.set('itunesId', album.itunesId);
    if (album.deezerId) params.set('deezerId', album.deezerId);

    try {
      const res = await fetch(`/api/album-tracks?${params.toString()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { album?: AlbumResult; tracks?: TrackResult[] };
      if (reqId !== browseReqIdRef.current) return;
      setBrowseView({
        kind: 'album',
        album: data.album ? { ...album, ...data.album, coverUrl: data.album.coverUrl || album.coverUrl } : album,
        fromArtist,
        loading: false,
        error: null,
        tracks: data.tracks ?? [],
      });
    } catch {
      if (reqId !== browseReqIdRef.current) return;
      setBrowseView({
        kind: 'album',
        album,
        fromArtist,
        loading: false,
        error: 'No se pudieron cargar las canciones.',
        tracks: [],
      });
    }
  }, []);

  const handleBrowseBack = useCallback(() => {
    browseReqIdRef.current++;
    if (browseView.kind === 'album' && browseView.fromArtist) {
      void handleOpenArtist(browseView.fromArtist);
      return;
    }
    setBrowseView({ kind: 'search' });
  }, [browseView, handleOpenArtist]);

  const applySuggestion = useCallback((suggestion: VinylSuggestion, seed: number) => {
    const next = vinylFromSuggestion(suggestion, lastPaletteRef.current, seed);
    if (next) setVinylConfig(next);
    return Boolean(next);
  }, []);

  const runVinylLookup = useCallback(async (track: TrackResult, seed: number, applyBest = true) => {
    const reqId = selectReqIdRef.current;
    setLoadingVinylInfo(true);
    try {
      const suggestion = await fetchVinylSuggestion(track);
      if (suggestion) {
        // Another record was chosen while this one was being looked up
        if (reqId !== selectReqIdRef.current) return;
        setDetectedVariants(suggestion.variants ?? []);
        if (!applyBest) return;
        const applied = applySuggestion(suggestion, seed);
        if (!applied && suggestion.foundRealVinyl && suggestion.pressingNote) {
          setVinylConfig((prev) => ({
            ...prev,
            source: suggestion.source,
            pressingNote: suggestion.pressingNote,
            releaseUrl: suggestion.releaseUrl,
          }));
        }
      }
    } catch {
      // Keep cover palette silently
    } finally {
      if (reqId === selectReqIdRef.current) setLoadingVinylInfo(false);
    }
  }, [applySuggestion]);

  const loadTrackLook = useCallback(async (track: TrackResult, seed: number, reqId: number, applyVinyl = true) => {
    const palette = await extractCoverPalette(track.coverUrl, seed);
    if (reqId !== selectReqIdRef.current) return false;
    lastPaletteRef.current = palette;
    if (applyVinyl) setVinylConfig(buildVinylFromPalette(palette, seed));
    setRoomColors(palette.room);
    if (applyVinyl) setRoomPick(null);
    return true;
  }, []);

  const handleUploadLocalAudio = async (file: File): Promise<{ ok: boolean; error?: string }> => {
    try {
      audioRef.current?.unlock();
      turntableFoley.unlock();
      revokeLocalBlobUrl();
      const blobUrl = URL.createObjectURL(file);
      localBlobUrlRef.current = blobUrl;

      const [durationSec, tags] = await Promise.all([
        probeBrowserAudioDuration(blobUrl),
        readBasicId3Tags(file),
      ]);
      if (tags.coverBlobUrl) {
        localCoverBlobUrlRef.current = tags.coverBlobUrl;
      }

      setLocalAudio({
        url: blobUrl,
        name: file.name,
        durationSec: durationSec > 1 ? durationSec : 180,
      });
      setYtAudio(null);
      setYtAudioStatus('idle');
      setYtAudioError(null);
      setActiveFullVideoId('');
      setPlayDuration(DEFAULT_PLAY_DURATION);
      setAudioStartOffset(0);
      audioRef.current?.resetTriggers();

      const { coverBlobUrl, ...plainTags } = tags;

      try {
        const res = await fetch('/api/identify-audio', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            filename: file.name,
            durationSec,
            tags: plainTags,
          }),
        });
        if (res.ok) {
          const data = (await res.json()) as { detectedTrack?: TrackResult | null };
          const rawDetected = data.detectedTrack;
          if (rawDetected) {
            const detected: TrackResult = rawDetected.coverUrl
              ? rawDetected
              : coverBlobUrl
                ? { ...rawDetected, coverUrl: coverBlobUrl }
                : rawDetected;
            setSelectedTrack(detected);
            setQueue([]);
            setQueueIndex(0);
            setDetectedVariants([]);
            replaceExportProgress(IDLE_EXPORT);
            const seed = seedFor(detected.id);
            const reqId = ++selectReqIdRef.current;
            if (detected.coverUrl && !(await loadTrackLook(detected, seed, reqId))) {
              return { ok: true };
            }
            timeRef.current = 0;
            setDisplayTime(0);
            setIsPlaying(true);
            if (detected.artist) {
              void runVinylLookup(detected, seed);
            }
          }
        }
      } catch {
        // Keep local audio loaded even if metadata identification is offline
      }

      return { ok: true };
    } catch {
      return { ok: false, error: 'No se pudo cargar el archivo de audio.' };
    }
  };

  const handleClearLocalAudio = () => {
    revokeLocalBlobUrl();
    setLocalAudio(null);
    setAudioStartOffset(0);
    audioRef.current?.resetTriggers();
    if (selectedTrack?.source === 'local') {
      setSelectedTrack(null);
    }
  };

  const exitNativeFullscreen = useCallback(() => {
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => Promise<void> | void;
    };
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    else if (doc.webkitFullscreenElement) void doc.webkitExitFullscreen?.();
  }, []);

  const openFull = useCallback(() => {
    stageRef.current?.resetOrbit(true);
    setIsPlaying(false);
    audioRef.current?.stopMusic();
    setFullLights(false);
    setFullDeck(new LiveDeck());
    setFullOpen(true);
  }, []);
  const handleFullVideoResolved = useCallback((trackId: string, videoId: string) => {
    if (!trackId || !videoId) return;
    resolvedVideoIdsRef.current.set(trackId, videoId);
    if (selectedTrackIdRef.current === trackId) {
      setActiveFullVideoId(videoId);
    }
  }, []);

  const closeFull = useCallback(() => {
    exitNativeFullscreen();
    stageRef.current?.resetOrbit(true);
    setActiveFullVideoId('');
    if (selectedTrack) {
      const resolved = resolvedVideoIdsRef.current.get(selectedTrack.id);
      if (resolved && resolved !== selectedTrack.videoId) {
        setSelectedTrack((prev) =>
          prev && prev.id === selectedTrack.id ? { ...prev, videoId: resolved } : prev,
        );
        setQueue((prev) =>
          prev.map((t) => (t.id === selectedTrack.id ? { ...t, videoId: resolved } : t)),
        );
      }
    }
    setFullOpen(false);
  }, [exitNativeFullscreen, selectedTrack]);

  const handleSelectTrack = useCallback(
    async (
      track: TrackResult,
      nextQueue?: TrackResult[],
      nextQueueIndex?: number,
      opts?: { mode?: 'play' | 'edit'; keepVinyl?: boolean; switchDisc?: boolean },
    ) => {
      audioRef.current?.unlock();
      turntableFoley.unlock();
      revokeLocalBlobUrl();
      setSelectedTrack(track);
      setLocalAudio(null);
      setYtAudio(null);
      setYtAudioStatus('idle');
      setYtAudioError(null);
      setActiveFullVideoId('');
      setPlayDuration(DEFAULT_PLAY_DURATION);
      setAudioStartOffset(0);
      setPreviewDuration(29.5);
      setDetectedVariants([]);
      replaceExportProgress(IDLE_EXPORT);
      setSearchOpen(false);
      setSearchFocused(false);
      if (nextQueue) {
        setQueue(nextQueue);
        setQueueIndex(nextQueueIndex ?? 0);
      } else if (!opts?.switchDisc) {
        setQueue([]);
        setQueueIndex(0);
      }

      const mode = opts?.mode ?? 'play';
      if (mode === 'play') {
        if (opts?.switchDisc) {
          setIsPlaying(false);
          audioRef.current?.stopMusic();
        } else {
          openFull();
        }
      }

      const seed = seedFor(track.id);
      const reqId = ++selectReqIdRef.current;
      const applyVinyl = !opts?.keepVinyl;

      // 1. Cover palette first, so record and room change right away
      if (!(await loadTrackLook(track, seed, reqId, applyVinyl))) return;

      timeRef.current = 0;
      setDisplayTime(0);
      audioRef.current?.resetTriggers();

      // 2. Check exhaustive real vinyl pressing via Discogs / MusicBrainz in background
      void runVinylLookup(track, seed, applyVinyl);
    },
    [loadTrackLook, openFull, replaceExportProgress, revokeLocalBlobUrl, runVinylLookup],
  );

  const selectQueueIndex = useCallback(
    (index: number) => {
      const next = queue[index];
      if (!next) return;
      const sameAlbum =
        queue.length > 1 &&
        (!selectedTrack?.album || !next.album || next.album === selectedTrack.album);
      setQueueIndex(index);
      if (sameAlbum) {
        // Same physical LP: keep the record on the platter and just hop the needle to the new groove
        setSelectedTrack(next);
        setLocalAudio(null);
        setYtAudio(null);
        setYtAudioStatus('idle');
        setYtAudioError(null);
        setActiveFullVideoId('');
        setPlayDuration(DEFAULT_PLAY_DURATION);
        setAudioStartOffset(0);
        setPreviewDuration(29.5);
        replaceExportProgress(IDLE_EXPORT);
        return;
      }
      void handleSelectTrack(next, queue, index, { mode: 'play', switchDisc: true });
    },
    [handleSelectTrack, queue, replaceExportProgress, selectedTrack?.album],
  );

  const handleApplyVariant = (variant: VinylVariant) => {
    const [c1, c2, c3] = variant.colors;
    setVinylConfig((prev) => ({
      ...prev,
      pattern: variant.pattern,
      primaryColor: c1 || prev.primaryColor,
      secondaryColor: c2 || prev.secondaryColor,
      accentColor: c3 || prev.accentColor,
      translucent: variant.translucent,
      source: variant.source,
      pressingNote: variant.label,
      releaseUrl: variant.releaseUrl,
      fullPhotoUrl: variant.fullPhotoUrl,
      discCrop: variant.discCrop,
      labelCrop: variant.labelCrop,
      photoKind: variant.photoKind,
    }));
  };

  const handleToggleDiscPhotoKind = useCallback((nextKind: DiscPhotoKind) => {
    setVinylConfig((prev) => {
      const dc = prev.discCrop ?? { cx: 0.5, cy: 0.5, r: 0.49 };
      if (nextKind === 'disc') {
        return {
          ...prev,
          photoKind: 'disc',
          labelCrop: {
            cx: dc.cx,
            cy: dc.cy,
            r: Math.max(0.12, Math.min(0.22, dc.r * 0.34)),
          },
          pattern: 'photo',
        };
      }
      return {
        ...prev,
        photoKind: 'label',
        labelCrop: {
          cx: dc.cx,
          cy: dc.cy,
          r: Math.max(0.34, Math.min(0.49, dc.r * 0.96)),
        },
        pattern: prev.pattern === 'photo' ? 'black' : prev.pattern,
      };
    });
  }, []);

  const handleSaveDiscogsToken = async (token: string): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await fetch('/api/discogs-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        return { ok: false, error: data.error || 'Token inválido.' };
      }
      setDiscogsConfigured(true);
      if (selectedTrack) {
        void runVinylLookup(selectedTrack, seedFor(selectedTrack.id));
      }
      return { ok: true };
    } catch {
      return { ok: false, error: 'Error de red guardando token.' };
    }
  };

  const handleSaveTavilyToken = async (token: string): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await fetch('/api/tavily-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        return { ok: false, error: data.error || 'API key inválida.' };
      }
      setTavilyConfigured(true);
      if (selectedTrack) {
        void runVinylLookup(selectedTrack, seedFor(selectedTrack.id));
      }
      return { ok: true };
    } catch {
      return { ok: false, error: 'Error de red guardando API key.' };
    }
  };

  const handleRestoreCoverPalette = async () => {
    if (!selectedTrack) return;
    const seed = Math.floor(Math.random() * 10000);
    const palette = lastPaletteRef.current ?? (await extractCoverPalette(selectedTrack.coverUrl, seed));
    lastPaletteRef.current = palette;
    setVinylConfig(buildVinylFromPalette(palette, seed));
    setRoomColors(palette.room);
    setRoomPick(null);
  };

  const handleApplyDiscogsUrl = async (url: string): Promise<SaveResult> => {
    const failed = { ok: false, error: 'Discogs no ha devuelto esa edición. Revisa la URL o el ID.' };
    try {
      const res = await fetch('/api/discogs-release', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url }),
      });
      if (!res.ok) return failed;
      const suggestion = (await res.json()) as VinylSuggestion;
      if (suggestion.variants?.length) setDetectedVariants(suggestion.variants);
      const applied = applySuggestion(suggestion, Math.floor(Math.random() * 10000));
      return applied || suggestion.variants?.length ? { ok: true } : failed;
    } catch {
      return failed;
    }
  };

  const handleQuickPick = async (pick: QuickPick) => {
    audioRef.current?.unlock();
    turntableFoley.unlock();
    setBusyPick(pick.query);
    setPickError(null);
    try {
      const res = await fetch(`/api/search?q=${encodeURIComponent(pick.query)}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const { results: found = [] } = (await res.json()) as { results?: TrackResult[] };
      if (!found[0]) throw new Error('empty');
      await handleSelectTrack(found[0]);
    } catch {
      setPickError('No se ha podido cargar la canción. Prueba otra vez o búscala arriba.');
    } finally {
      setBusyPick(null);
    }
  };

  const handleUpload = async (file: File) => {
    setUploading(true);
    setUploadError(null);
    const res = await handleUploadLocalAudio(file);
    setUploading(false);
    if (res.ok) {
      setSearchOpen(false);
      setSearchFocused(false);
    } else {
      setUploadError(res.error || 'No se ha podido leer el archivo.');
    }
  };

  const handleExport = async () => {
    if (!stageRef.current || waitingForYoutubeAudio) return;
    setIsPlaying(false);
    audioRef.current?.stopMusic();
    const controller = new AbortController();
    exportAbortRef.current = controller;

    try {
      const { runDeterministicMp4Export } = await import('./lib/exporterClient');
      await runDeterministicMp4Export({
        controller: stageRef.current,
        track: selectedTrack,
        audioUrlOverride: activeAudioUrl || null,
        aspect: sceneConfig.aspect,
        quality: sceneConfig.quality,
        playDuration,
        audioStartOffset,
        fastIntro: sceneConfig.fastIntro,
        fps: 30,
        useLocalFfmpegFallback: localExportAvailable,
        abortSignal: controller.signal,
        onProgress: replaceExportProgress,
      });
    } catch {
      replaceExportProgress({
        status: 'error',
        message: 'No se pudo cargar el módulo de exportación.',
        frame: 0,
        totalFrames: 0,
      });
    }

    exportAbortRef.current = null;
  };

  const handleCancelExport = () => {
    exportAbortRef.current?.abort();
  };

  const copyShareLink = useCallback(async (): Promise<boolean> => {
    if (!selectedTrack) return false;
    const resolvedVid = selectedTrack.videoId || resolvedVideoIdsRef.current.get(selectedTrack.id);
    const effectiveTrack =
      resolvedVid && resolvedVid !== selectedTrack.videoId
        ? { ...selectedTrack, videoId: resolvedVid }
        : selectedTrack;
    const url = buildShareUrl({
      track: effectiveTrack,
      vinylConfig,
      sceneConfig,
      roomPick,
      mode: fullOpen ? 'play' : 'edit',
    });
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        return true;
      }
    } catch {
      // Fallback below
    }
    try {
      const input = document.createElement('input');
      input.value = url;
      document.body.appendChild(input);
      input.select();
      const ok = document.execCommand('copy');
      input.remove();
      return ok;
    } catch {
      return false;
    }
  }, [fullOpen, roomPick, sceneConfig, selectedTrack, vinylConfig]);

  // Hydrate state from a shared URL on first visit
  useEffect(() => {
    if (shareHydratedRef.current) return;
    shareHydratedRef.current = true;
    const shared = parseShareUrl(window.location.search);
    if (!shared) return;

    setSceneConfig((prev) => ({
      ...prev,
      ...(shared.environment ? { environment: shared.environment } : {}),
      ...(shared.centerLabelMode ? { centerLabelMode: shared.centerLabelMode } : {}),
      ...(shared.showSleeve !== undefined ? { showSleeve: shared.showSleeve } : {}),
      ...(shared.dustCoverOpen !== undefined ? { dustCoverOpen: shared.dustCoverOpen } : {}),
    }));
    if (shared.roomPick) setRoomPick(shared.roomPick);
    if (shared.vinyl) {
      setVinylConfig((prev) => ({ ...prev, ...shared.vinyl }));
    }

    const applySharedDiscogs = async () => {
      if (!shared.discogsId) return;
      try {
        const res = await fetch('/api/discogs-release', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: shared.discogsId }),
        });
        if (!res.ok) return;
        const suggestion = (await res.json()) as VinylSuggestion;
        if (suggestion.variants?.length) setDetectedVariants(suggestion.variants);
        if (!shared.vinyl) applySuggestion(suggestion, seedFor(shared.discogsId));
      } catch {
        // ignore
      }
    };

    if (shared.videoId && !shared.trackId?.startsWith('itunes-') && !shared.trackId?.startsWith('deezer-')) {
      const videoTrack = trackFromVideo({
        id: shared.videoId,
        title: shared.title || shared.query || 'YouTube',
        channel: shared.artist || '',
      });
      void handleSelectTrack(videoTrack, undefined, undefined, {
        mode: shared.mode,
        keepVinyl: Boolean(shared.vinyl || shared.discogsId),
      });
      void applySharedDiscogs();
      return;
    }

    if (!shared.query) return;
    void fetch(`/api/search?q=${encodeURIComponent(shared.query)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { results?: TrackResult[] } | null) => {
        const list = data?.results ?? [];
        const chosen = (shared.trackId ? list.find((t) => t.id === shared.trackId) : undefined) ?? list[0];
        if (!chosen) return;
        const track = shared.videoId ? { ...chosen, videoId: shared.videoId } : chosen;
        void handleSelectTrack(track, undefined, undefined, {
          mode: shared.mode,
          keepVinyl: Boolean(shared.vinyl || shared.discogsId),
        });
        void applySharedDiscogs();
      })
      .catch(() => {});
  }, [applySuggestion, handleSelectTrack]);

  const openTv = useCallback(() => {
    if (!readTokens()) {
      void beginLogin();
      return;
    }
    stageRef.current?.resetOrbit(true);
    setIsPlaying(false);
    audioRef.current?.stopMusic();
    setTvOpen(true);
  }, []);

  const closeTv = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    stageRef.current?.resetOrbit(true);
    setTvOpen(false);
  }, []);

  const retryTv = () => {
    setTvOpen(false);
    window.setTimeout(openTv, 0);
  };

  // Back from the Spotify login, or a direct visit to /?tv
  useEffect(() => {
    if (!SPOTIFY_CLIENT_ID) return;
    completeLogin().then(
      (loggedIn) => {
        if (loggedIn || new URLSearchParams(window.location.search).has('tv')) openTv();
      },
      () => setTvError('No se ha podido conectar con Spotify. Prueba otra vez.'),
    );
  }, [openTv]);

  useEffect(() => {
    tv.deck.movingCamera = sceneConfig.cameraMode === 'dynamic';
    tv.deck.withSleeve = tvSleeve;
  }, [sceneConfig.cameraMode, tv.deck, tvSleeve]);

  useEffect(() => {
    fullDeck.movingCamera = sceneConfig.cameraMode === 'dynamic';
    fullDeck.withSleeve = fullSleeve;
  }, [fullDeck, fullSleeve, sceneConfig.cameraMode]);

  const roomSource = tvOpen && tv.look ? tv.look.room[0] : (roomPick ?? roomColors[0]);
  const theme = useMemo(() => deriveRoomTheme(roomSource), [roomSource]);
  const roomOptions = useMemo(() => {
    const options = roomColors.map((source) => ({ source, room: deriveRoomTheme(source).room }));
    return options.filter((o, i) => options.findIndex((x) => x.room === o.room) === i);
  }, [roomColors]);

  // The page takes the same light as the room: dark until the needle drops
  const pageLit =
    sceneConfig.environment === 'desk' ||
    (sceneConfig.environment === 'color' && (tvOpen ? tv.lights : fullOpen ? fullLights : rigSnapshot.lit > 0.3));

  useLayoutEffect(() => {
    const root = document.documentElement;
    const vars: Record<string, string> = pageLit
      ? { '--room': theme.room, '--surface': theme.surface, '--ink': theme.ink }
      : { '--room': theme.roomOff, '--surface': theme.surfaceOff, '--ink': theme.inkOff };
    for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
    const dark = !pageLit || theme.isDark;
    root.style.colorScheme = dark ? 'dark' : 'light';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', vars['--room']);
  }, [pageLit, theme]);

  const hasMusic = Boolean(selectedTrack || localAudio);
  const showSearch = searchOpen || !hasMusic;
  // On phones the results need the whole screen
  const searchExpanded =
    showSearch && (hasMusic || searchFocused || searchQuery.trim() !== '' || browseView.kind !== 'search');

  // Tell the 3D stage where the exported frame sits on the page
  useLayoutEffect(() => {
    // In TV mode the picture is the whole window
    const el = tvOpen ? document.documentElement : fullOpen ? deckAreaRef.current : frameElRef.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 0) frameRef.current = { x: r.left, y: r.top, width: r.width, height: r.height };
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    ro.observe(document.documentElement);
    return () => ro.disconnect();
  }, [tvOpen, fullOpen, sceneConfig.aspect, showSearch, searchExpanded]);

  const closeSearch = () => {
    setSearchFocused(false);
    if (hasMusic) {
      setSearchOpen(false);
    } else {
      setSearchQuery('');
      (document.activeElement as HTMLElement | null)?.blur();
    }
  };

  const keyForms: KeyFormProps[] = [];
  if (!discogsConfigured && canEditDiscogsToken) {
    keyForms.push({
      title: 'Conectar Discogs',
      placeholder: 'Token personal',
      help: (
        <>
          Crea un token gratis en{' '}
          <a href="https://www.discogs.com/settings/developers" target="_blank" rel="noreferrer">
            discogs.com
          </a>{' '}
          para ver todas las ediciones en vinilo.
        </>
      ),
      onSave: handleSaveDiscogsToken,
    });
  }
  if (!tavilyConfigured && canEditTavilyToken) {
    keyForms.push({
      title: 'Conectar la búsqueda en tiendas',
      placeholder: 'tvly-...',
      help: (
        <>
          Crea una clave gratis en{' '}
          <a href="https://app.tavily.com/home" target="_blank" rel="noreferrer">
            app.tavily.com
          </a>{' '}
          para encontrar colores que Discogs no indica.
        </>
      ),
      onSave: handleSaveTavilyToken,
    });
  }

  const patchScene = (patch: Partial<SceneConfig>) => setSceneConfig((prev) => ({ ...prev, ...patch }));
  const liveScene = useMemo<SceneConfig>(
    () => ({ ...sceneConfig, showCaption: false, showSleeve: tvOpen ? tvSleeve : fullOpen ? fullSleeve : false }),
    [sceneConfig, tvOpen, tvSleeve, fullOpen, fullSleeve],
  );
  const title = selectedTrack ? cleanTitle(selectedTrack.title) : (localAudio?.name ?? '');

  const tvAwaitingStart = tvOpen && tv.needsTap && !tv.problem;
  const stageInteractive =
    !isExporting &&
    (live ? !fullAwaitingStart && !tvAwaitingStart : !hasMusic && !searchExpanded);

  const discTab = (
    <DiscTab
      vinylConfig={vinylConfig}
      coverUrl={selectedTrack?.coverUrl}
      variants={detectedVariants}
      loadingVariants={loadingVinylInfo}
      onApplyVariant={handleApplyVariant}
      onVinylConfigChange={(patch) => setVinylConfig((prev) => ({ ...prev, ...patch }))}
      onToggleDiscPhotoKind={handleToggleDiscPhotoKind}
      onRestoreCoverPalette={handleRestoreCoverPalette}
      sceneConfig={sceneConfig}
      onSceneConfigChange={patchScene}
      onApplyDiscogsUrl={handleApplyDiscogsUrl}
      keyForms={keyForms}
    />
  );

  return (
    <div
      className="app"
      data-env={sceneConfig.environment}
      data-view={showSearch ? 'search' : 'edit'}
      data-welcome={!hasMusic || undefined}
      data-expanded={searchExpanded || undefined}
      data-tv={live || undefined}
    >
      <div className="canvas-host" data-interactive={stageInteractive || undefined}>
        <Stage
          ref={stageRef}
          sceneConfig={live ? liveScene : sceneConfig}
          timelineConfig={timelineConfig}
          vinylConfig={(tvOpen && tv.look?.vinyl) || vinylConfig}
          theme={theme}
          track={(tvOpen && tv.look?.track) || selectedTrack}
          timeRef={timeRef}
          frameRef={frameRef}
          isPlaying={isPlaying}
          onTimeTick={handleTimeTick}
          liveDeck={tvOpen ? tv.deck : fullOpen ? fullDeck : null}
          interactive={stageInteractive}
          onOrbitChange={setOrbitActive}
        />
      </div>

      {tvOpen && (
        <Suspense fallback={null}>
          <TvMode
            session={tv}
            showSleeve={tvSleeve}
            onToggleSleeve={() => setTvSleeve((s) => !s)}
            orbitActive={orbitActive}
            onResetOrbit={() => stageRef.current?.resetOrbit()}
            onLogin={() => void beginLogin()}
            onRetry={retryTv}
            onExit={closeTv}
          />
        </Suspense>
      )}

      {fullOpen && selectedTrack && (
        <FullSong
          trackId={selectedTrack.id}
          title={title}
          artist={selectedTrack.artist}
          albumName={selectedTrack.album || undefined}
          chosenId={selectedTrack.videoId}
          onVideoIdResolved={handleFullVideoResolved}
          queue={queue}
          trackIndex={queueIndex}
          trackCount={queue.length}
          showSleeve={fullSleeve}
          onToggleSleeve={() => setFullSleeve((s) => !s)}
          onPrevTrack={queueIndex > 0 ? () => selectQueueIndex(queueIndex - 1) : undefined}
          onNextTrack={queueIndex < queue.length - 1 ? () => selectQueueIndex(queueIndex + 1) : undefined}
          onChangeTrack={() => {
            exitNativeFullscreen();
            stageRef.current?.resetOrbit(true);
            setFullOpen(false);
            setSearchOpen(true);
          }}
          onCopyLink={copyShareLink}
          discPanel={discTab}
          orbitActive={orbitActive}
          onResetOrbit={() => stageRef.current?.resetOrbit()}
          onAwaitingStartChange={setFullAwaitingStart}
          deck={fullDeck}
          deckAreaRef={deckAreaRef}
          onExit={closeFull}
        />
      )}

      <main className="stage">
        <div className="brand">
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
            <circle cx="12" cy="12" r="12" fill="currentColor" />
            <circle cx="12" cy="12" r="4.4" fill="var(--room)" />
            <circle cx="12" cy="12" r="1.1" fill="currentColor" />
          </svg>
          Vinyl Share
          {selectedTrack && (
            <button type="button" className="btn tv-open" disabled={isExporting} onClick={openFull}>
              <ListMusic size={18} aria-hidden="true" /> {queue.length > 1 ? 'Álbum entero' : 'Canción entera'}
            </button>
          )}
          {isTvOffered() && (
            <button
              type="button"
              className="btn tv-open"
              aria-label="Modo tele"
              disabled={isExporting}
              onClick={() => {
                if (readTokens()) void document.documentElement.requestFullscreen?.().catch(() => {});
                openTv();
              }}
            >
              <Tv size={18} aria-hidden="true" /> <span>Modo tele</span>
            </button>
          )}
        </div>
        {tvError && (
          <p className="error tv-error" role="alert">
            {tvError}
          </p>
        )}
        <div className="frame-area">
          {orbitActive && !live && !isExporting && (
            <button
              type="button"
              className="btn orbit-reset"
              onClick={() => stageRef.current?.resetOrbit()}
            >
              <Compass size={16} aria-hidden="true" /> Centrar
            </button>
          )}
          <div
            ref={frameElRef}
            className={`frame ${sceneConfig.aspect}`}
            role="button"
            tabIndex={0}
            aria-label={isPlaying ? 'Pausar' : 'Reproducir'}
            aria-disabled={isExporting}
            onClick={() => {
              if (!live && !isExporting && hasMusic) handleTogglePlay();
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleTogglePlay();
            }}
          >
            <i />
            <i />
            <i />
            <i />
          </div>
        </div>
        <Transport
          time={displayTime}
          phase={rigSnapshot.phase}
          markers={markers}
          isPlaying={isPlaying}
          muted={muted}
          disabled={isExporting}
          onTogglePlay={handleTogglePlay}
          onScrub={handleScrub}
          onToggleMuted={() => setMuted((m) => !m)}
        />
      </main>

      <aside className="panel">
        {showSearch ? (
          <SearchPanel
            welcome={!hasMusic}
            query={searchQuery}
            onQueryChange={setSearchQuery}
            onSubmit={() => void handleSearch()}
            onFocus={() => setSearchFocused(true)}
            searching={searching}
            hasSearched={hasSearched}
            error={searchError}
            results={results}
            artists={artists}
            albums={albums}
            browseView={browseView}
            onOpenArtist={handleOpenArtist}
            onOpenAlbum={handleOpenAlbum}
            onBrowseBack={handleBrowseBack}
            selectedTrackId={selectedTrack?.id}
            onSelectTrack={handleSelectTrack}
            onSelectVideo={(video) => void handleSelectTrack(trackFromVideo(video))}
            onQuickPick={handleQuickPick}
            busyPick={busyPick}
            pickError={pickError}
            onUpload={handleUpload}
            uploading={uploading}
            uploadError={uploadError}
            onClose={searchExpanded ? closeSearch : undefined}
          />
        ) : (
          <>
            <header className="song">
              <h1 data-long={title.split(/\s+/).some((w) => w.length > 11) || undefined}>{title}</h1>
              <p>{selectedTrack?.artist || 'Tu archivo de audio'}</p>
              <button type="button" className="btn" onClick={() => setSearchOpen(true)} disabled={isExporting}>
                <Search size={18} aria-hidden="true" /> Cambiar
              </button>
            </header>
            <fieldset className="edit" disabled={isExporting}>
              <div className="tabs" role="tablist" aria-label="Editar">
                {TABS.map(([id, name]) => (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    id={`tab-${id}`}
                    aria-selected={tab === id}
                    aria-controls="tab-panel"
                    onClick={() => setTab(id)}
                  >
                    {name}
                  </button>
                ))}
              </div>
              <div className="tab-panel" id="tab-panel" role="tabpanel" aria-labelledby={`tab-${tab}`} key={tab}>
                {tab === 'disc' && discTab}
                {tab === 'scene' && (
                  <SceneTab
                    sceneConfig={sceneConfig}
                    onSceneConfigChange={patchScene}
                    roomOptions={roomOptions}
                    activeRoom={theme.room}
                    onRoomPick={setRoomPick}
                  />
                )}
                {tab === 'video' && (
                  <VideoTab
                    sceneConfig={sceneConfig}
                    onSceneConfigChange={patchScene}
                    playDuration={playDuration}
                    maxPlayDuration={maxPlayDuration}
                    onPlayDurationChange={(sec) => {
                      setPlayDuration(sec);
                      if (timeRef.current > sec + nonMusicDuration(sceneConfig.fastIntro)) {
                        timeRef.current = 0;
                        setDisplayTime(0);
                      }
                    }}
                    totalDuration={markers.totalDuration}
                    audioUrl={activeAudioUrl}
                    audioDurationSec={effectiveAudioDuration}
                    audioStartOffset={audioStartOffset}
                    maxAudioStartOffset={maxAudioStartOffset}
                    onAudioStartOffsetChange={setAudioStartOffset}
                    localAudio={localAudio}
                    ytAudio={ytAudio ? { durationSec: ytAudio.durationSec } : null}
                    ytAudioStatus={ytAudioStatus}
                    ytAudioError={ytAudioError}
                    youtubeAudioAvailable={youtubeAudioAvailable}
                    onRetryYoutubeAudio={() => setYtRetryNonce((n) => n + 1)}
                    hasClip={Boolean(selectedTrack?.previewUrl)}
                    onUpload={handleUpload}
                    onClearLocalAudio={handleClearLocalAudio}
                    uploading={uploading}
                    uploadError={uploadError}
                  />
                )}
              </div>
            </fieldset>
            <ExportDock
              progress={exportProgress}
              hasAudio={Boolean(activeAudioUrl)}
              loadingAudio={waitingForYoutubeAudio}
              onGoToVideo={() => setTab('video')}
              onCopyLink={selectedTrack ? copyShareLink : undefined}
              onExport={() => void handleExport()}
              onCancel={handleCancelExport}
            />
          </>
        )}
      </aside>
    </div>
  );
}

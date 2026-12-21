import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play, RotateCcw, Volume2, VolumeX } from 'lucide-react';
import { TurntableStage } from './components/TurntableStage';
import { ControlSidebar } from './components/ControlSidebar';
import { LiveAudioController } from './lib/audioPreview';
import { buildVinylFromPalette, extractCoverPalette, type CoverPalette } from './lib/palette';
import {
  computeRigState,
  getTimelineMarkers,
  MAX_PLAY_DURATION,
  MIN_PLAY_DURATION,
} from './lib/timeline';
import { runDeterministicMp4Export, type StageCaptureController } from './lib/exporterClient';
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

function formatTime(sec: number): string {
  const s = Math.max(0, sec);
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(mins).padStart(2, '0')}:${rem.toFixed(1).padStart(4, '0')}`;
}

const PHASE_LABELS: Record<string, string> = {
  entering: 'Entrando vinilo',
  placing: 'Colocando vinilo',
  pressing: 'Pulsando START',
  starting: 'Bajando aguja',
  playing: 'Reproduciendo · 33⅓',
  returning: 'Volviendo brazo',
  stopped: 'Listo',
};

const INITIAL_VINYL: VinylConfig = {
  pattern: 'splatter',
  primaryColor: '#191b20',
  secondaryColor: '#d43f35',
  accentColor: '#f0b84d',
  translucent: false,
  seed: 2026,
  source: 'cover',
  pressingNote: 'Busca una canción para sacar el prensaje real o la paleta de su portada',
};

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
  const [tavilyConfigured, setTavilyConfigured] = useState(false);
  const [youtubeStatus, setYoutubeStatus] = useState<{ available: boolean; error?: string }>({
    available: true,
  });

  const [sceneConfig, setSceneConfig] = useState<SceneConfig>({
    handStyle: 'natural',
    environment: 'desk',
    dustCoverOpen: true,
    cameraMode: 'dynamic',
    aspect: 'square',
    showCaption: false,
    centerLabelMode: 'real',
  });

  const [playDuration, setPlayDuration] = useState(14);
  const [previewDuration, setPreviewDuration] = useState(29.5);
  const [localAudio, setLocalAudio] = useState<{ url: string; name: string; durationSec: number } | null>(null);
  const [audioStartOffset, setAudioStartOffset] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [displayTime, setDisplayTime] = useState(8.2);
  const [exportProgress, setExportProgress] = useState<ExportProgress>({
    status: 'idle',
    message: '',
    frame: 0,
    totalFrames: 0,
  });

  const stageRef = useRef<StageCaptureController | null>(null);
  const timeRef = useRef(8.2);
  const audioRef = useRef<LiveAudioController | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);
  const searchReqIdRef = useRef(0);
  const browseReqIdRef = useRef(0);
  const artistReleasesCacheRef = useRef<Map<string, { albums: AlbumResult[]; singles: AlbumResult[] }>>(
    new Map(),
  );
  const lastPaletteRef = useRef<CoverPalette | null>(null);

  const isExporting =
    exportProgress.status === 'preparing' ||
    exportProgress.status === 'rendering' ||
    exportProgress.status === 'encoding';

  const timelineConfig = useMemo(() => ({ playDuration, fps: 30 }), [playDuration]);
  const markers = useMemo(() => getTimelineMarkers(timelineConfig), [timelineConfig]);
  const rigSnapshot = useMemo(
    () => computeRigState(displayTime, timelineConfig, sceneConfig.cameraMode),
    [displayTime, timelineConfig, sceneConfig.cameraMode],
  );

  const activeAudioUrl = localAudio?.url || selectedTrack?.previewUrl || '';
  const effectiveAudioDuration = localAudio?.durationSec ?? previewDuration;

  const maxAudioStartOffset = useMemo(
    () => Math.max(0, Math.floor(effectiveAudioDuration - playDuration)),
    [effectiveAudioDuration, playDuration],
  );

  // Clamp audio start offset whenever duration or playDuration shrinks available headroom
  useEffect(() => {
    if (audioStartOffset > maxAudioStartOffset) {
      setAudioStartOffset(maxAudioStartOffset);
    }
  }, [audioStartOffset, maxAudioStartOffset]);

  // Keep the music duration within the loaded audio (e.g. full song -> 29.5s preview)
  useEffect(() => {
    const maxPlay = Math.max(
      MIN_PLAY_DURATION,
      Math.min(MAX_PLAY_DURATION, Math.floor(effectiveAudioDuration)),
    );
    if (playDuration > maxPlay) {
      setPlayDuration(maxPlay);
    }
  }, [effectiveAudioDuration, playDuration]);

  // Check if local Discogs and Tavily tokens are already configured on backend
  useEffect(() => {
    void fetch('/api/discogs-status')
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { configured?: boolean } | null) => {
        if (d) setDiscogsConfigured(Boolean(d.configured));
      })
      .catch(() => {});
    void fetch('/api/tavily-status')
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { configured?: boolean } | null) => {
        if (d) setTavilyConfigured(Boolean(d.configured));
      })
      .catch(() => {});
    void fetch('/api/youtube-status')
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { available?: boolean; error?: string } | null) => {
        if (!d) {
          setYoutubeStatus({ available: false });
          return;
        }
        setYoutubeStatus({ available: Boolean(d.available), error: d.error });
      })
      .catch(() => setYoutubeStatus({ available: false }));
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
    audioRef.current?.loadTrack(activeAudioUrl);
  }, [activeAudioUrl]);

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
      if (e.code !== 'Space') return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON') return;
      if (target?.isContentEditable || isExporting) return;
      e.preventDefault();
      handleTogglePlay();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleTogglePlay, isExporting]);

  const handleRestart = () => {
    timeRef.current = 0;
    setDisplayTime(0);
    audioRef.current?.resetTriggers();
    setIsPlaying(true);
  };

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
    if (!suggestion.foundRealVinyl || !suggestion.pattern || !suggestion.colors?.length) {
      return false;
    }
    const [c1, c2, c3] = suggestion.colors;
    setVinylConfig({
      pattern: suggestion.pattern,
      primaryColor: c1,
      secondaryColor: c2 || lastPaletteRef.current?.secondary || '#1f2228',
      accentColor: c3 || lastPaletteRef.current?.accent || '#f0ebe2',
      translucent: Boolean(suggestion.translucent || suggestion.pattern === 'translucent'),
      seed,
      source: suggestion.source,
      pressingNote: suggestion.pressingNote,
      releaseUrl: suggestion.releaseUrl,
      fullPhotoUrl: suggestion.fullPhotoUrl,
      discCrop: suggestion.discCrop,
      labelCrop: suggestion.labelCrop,
      photoKind: suggestion.photoKind,
    });
    return true;
  }, []);

  const runVinylLookup = useCallback(async (track: TrackResult, seed: number) => {
    setLoadingVinylInfo(true);
    try {
      const url =
        `/api/vinyl-info?artist=${encodeURIComponent(track.artist)}` +
        `&album=${encodeURIComponent(track.album)}` +
        `&title=${encodeURIComponent(track.title)}`;
      const res = await fetch(url);
      if (res.ok) {
        const suggestion = (await res.json()) as VinylSuggestion;
        setDetectedVariants(suggestion.variants ?? []);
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
      setLoadingVinylInfo(false);
    }
  }, [applySuggestion]);

  const applyDetectedTrack = async (detected: TrackResult) => {
    setSelectedTrack(detected);
    setDetectedVariants([]);
    setExportProgress({ status: 'idle', message: '', frame: 0, totalFrames: 0 });
    const seed = Math.abs(
      detected.id.split('').reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) | 0, 7),
    );
    if (detected.coverUrl) {
      const palette = await extractCoverPalette(detected.coverUrl, seed);
      lastPaletteRef.current = palette;
      setVinylConfig(buildVinylFromPalette(palette, seed));
    }
    timeRef.current = 0;
    setDisplayTime(0);
    setIsPlaying(true);
    if (detected.artist) {
      void runVinylLookup(detected, seed);
    }
  };

  const handleFetchYoutubeAudio = async (opts: {
    url?: string;
    query?: string;
    startSec?: number;
    endSec?: number;
    artist?: string;
    title?: string;
    keepSelectedTrack?: boolean;
  }): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await fetch('/api/youtube-audio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: opts.url,
          query: opts.query,
          startSec: opts.startSec,
          endSec: opts.endSec,
          artist: opts.artist,
          title: opts.title,
        }),
      });
      let data: {
        url?: string;
        filename?: string;
        durationSec?: number;
        youtubeTitle?: string;
        youtubeUrl?: string;
        detectedTrack?: TrackResult | null;
        error?: string;
      } = {};
      try {
        data = await res.json();
      } catch {
        // Non-JSON error body
      }
      if (!res.ok || !data.url) {
        return { ok: false, error: data.error || 'No se pudo extraer el audio de YouTube.' };
      }

      const durationSec = data.durationSec && data.durationSec > 1 ? data.durationSec : 180;
      const isFragment = opts.startSec !== undefined || opts.endSec !== undefined;
      setLocalAudio({
        url: data.url,
        name: data.youtubeTitle ? `YouTube · ${data.youtubeTitle}` : data.filename || 'Audio de YouTube',
        durationSec,
      });
      setAudioStartOffset(0);
      if (isFragment && durationSec <= 140) {
        setPlayDuration(
          Math.max(MIN_PLAY_DURATION, Math.min(Math.floor(durationSec), MAX_PLAY_DURATION)),
        );
      }
      audioRef.current?.resetTriggers();

      if (!opts.keepSelectedTrack && data.detectedTrack) {
        await applyDetectedTrack(data.detectedTrack);
      } else {
        timeRef.current = 0;
        setDisplayTime(0);
        setIsPlaying(true);
      }
      return { ok: true };
    } catch {
      return { ok: false, error: 'Error de red extrayendo el audio de YouTube.' };
    }
  };

  const handleUploadLocalAudio = async (file: File): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await fetch('/api/upload-audio', {
        method: 'POST',
        headers: {
          'Content-Type': file.type || 'application/octet-stream',
          'X-File-Name': encodeURIComponent(file.name),
        },
        body: file,
      });
      const data = (await res.json()) as {
        url?: string;
        durationSec?: number;
        detectedTrack?: TrackResult | null;
        error?: string;
      };
      if (!res.ok || !data.url) {
        return { ok: false, error: data.error || 'No se pudo cargar el archivo de audio.' };
      }
      setLocalAudio({
        url: data.url,
        name: file.name,
        durationSec: data.durationSec && data.durationSec > 1 ? data.durationSec : 180,
      });
      setAudioStartOffset(0);
      audioRef.current?.resetTriggers();

      if (data.detectedTrack) {
        await applyDetectedTrack(data.detectedTrack);
      }
      return { ok: true };
    } catch {
      return { ok: false, error: 'Error subiendo el audio local.' };
    }
  };

  const handleClearLocalAudio = () => {
    setLocalAudio(null);
    setAudioStartOffset(0);
    audioRef.current?.resetTriggers();
    if (selectedTrack?.source === 'local') {
      setSelectedTrack(null);
    }
  };

  const handleSelectTrack = async (track: TrackResult) => {
    setSelectedTrack(track);
    setLocalAudio(null);
    setAudioStartOffset(0);
    setPreviewDuration(29.5);
    setDetectedVariants([]);
    setExportProgress({ status: 'idle', message: '', frame: 0, totalFrames: 0 });
    const seed = Math.abs(
      track.id.split('').reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) | 0, 7),
    );

    // 1. Immediately extract cover palette so vinyl changes visually in <200ms
    const palette = await extractCoverPalette(track.coverUrl, seed);
    lastPaletteRef.current = palette;
    setVinylConfig(buildVinylFromPalette(palette, seed));

    // Jump to start & play full sequence right away
    timeRef.current = 0;
    setDisplayTime(0);
    audioRef.current?.resetTriggers();
    setIsPlaying(true);

    // 2. Check exhaustive real vinyl pressing via Discogs / MusicBrainz in background
    void runVinylLookup(track, seed);
  };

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
        const seed = Math.abs(
          selectedTrack.id.split('').reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) | 0, 7),
        );
        void runVinylLookup(selectedTrack, seed);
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
        const seed = Math.abs(
          selectedTrack.id.split('').reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) | 0, 7),
        );
        void runVinylLookup(selectedTrack, seed);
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
  };

  const handleApplyDiscogsUrl = async (url: string) => {
    const res = await fetch('/api/discogs-release', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    });
    if (!res.ok) return;
    const suggestion = (await res.json()) as VinylSuggestion;
    if (suggestion.variants?.length) {
      setDetectedVariants(suggestion.variants);
    }
    applySuggestion(suggestion, Math.floor(Math.random() * 10000));
  };

  const handleExport = async () => {
    if (!stageRef.current) return;
    setIsPlaying(false);
    audioRef.current?.stopMusic();
    const controller = new AbortController();
    exportAbortRef.current = controller;

    await runDeterministicMp4Export({
      controller: stageRef.current,
      track: selectedTrack,
      audioUrlOverride: activeAudioUrl || null,
      aspect: sceneConfig.aspect,
      playDuration,
      audioStartOffset,
      showCaption: sceneConfig.showCaption,
      fps: 30,
      abortSignal: controller.signal,
      onProgress: (p) => setExportProgress(p),
    });

    exportAbortRef.current = null;
  };

  const handleCancelExport = () => {
    exportAbortRef.current?.abort();
  };

  return (
    <div className="app-shell">
      <main className="stage-column">
        <header className="stage-topbar">
          <div className="brand">
            <span className="brand-dot" />
            <span className="brand-title">Vinyl Share</span>
            <span className="brand-sub">AT-LP70XBT · Black / Silver</span>
          </div>
          <div className="stage-status-chip">
            <span className="phase-badge">{PHASE_LABELS[rigSnapshot.phase] ?? 'Listo'}</span>
            <span>{rigSnapshot.platterRpm.toFixed(1)} RPM</span>
          </div>
        </header>

        <div className="canvas-viewport">
          <div
            className={`canvas-frame ${sceneConfig.aspect === 'portrait' ? 'portrait' : ''} ${isExporting ? 'exporting' : ''}`}
            onClick={() => {
              if (!isExporting) handleTogglePlay();
            }}
            role="button"
            tabIndex={0}
            aria-label={isPlaying ? 'Pausar vídeo' : 'Reproducir vídeo'}
          >
            <TurntableStage
              ref={stageRef}
              sceneConfig={sceneConfig}
              timelineConfig={timelineConfig}
              vinylConfig={vinylConfig}
              track={selectedTrack}
              timeRef={timeRef}
              isPlaying={isPlaying}
              onTimeTick={handleTimeTick}
            />
            {!isExporting && (
              <div className="play-hint-overlay">
                <div className="play-hint-pill">
                  {isPlaying ? <Pause size={22} /> : <Play size={22} style={{ marginLeft: 2 }} />}
                </div>
              </div>
            )}
            {sceneConfig.showCaption && selectedTrack && (
              <div className="live-caption-overlay">
                <div className="live-caption-title">{selectedTrack.title}</div>
                <div className="live-caption-artist">{selectedTrack.artist}</div>
              </div>
            )}
          </div>
        </div>

        <div className="transport-bar">
          <div className="transport-row">
            <button
              type="button"
              className="icon-btn primary"
              onClick={handleTogglePlay}
              aria-label={isPlaying ? 'Pausar' : 'Reproducir'}
            >
              {isPlaying ? <Pause size={15} /> : <Play size={15} />}
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={handleRestart}
              aria-label="Desde el principio"
            >
              <RotateCcw size={14} />
            </button>

            <div className="scrubber-wrap">
              <input
                type="range"
                className="scrubber"
                min={0}
                max={markers.totalDuration}
                step={0.05}
                value={displayTime}
                onChange={(e) => handleScrub(Number(e.target.value))}
                aria-label="Línea de tiempo"
              />
              <div className="marker-row">
                <button type="button" className="jump-btn" onClick={() => handleScrub(1.25)}>
                  1.2s Manos
                </button>
                <button type="button" className="jump-btn" onClick={() => handleScrub(markers.buttonPressTime)}>
                  3.8s START
                </button>
                <button type="button" className="jump-btn" onClick={() => handleScrub(markers.needleDropTime + 2.0)}>
                  8s Aguja
                </button>
                <button type="button" className="jump-btn" onClick={() => handleScrub(markers.needleLiftTime + 0.8)}>
                  Retorno
                </button>
              </div>
            </div>

            <span className="timecode">
              {formatTime(displayTime)} / {formatTime(markers.totalDuration)}
            </span>

            <button
              type="button"
              className="icon-btn"
              onClick={() => setMuted((m) => !m)}
              aria-label={muted ? 'Activar audio' : 'Silenciar'}
            >
              {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
            </button>
          </div>
        </div>
      </main>

      <ControlSidebar
        searchQuery={searchQuery}
        onSearchQueryChange={setSearchQuery}
        onSearch={handleSearch}
        searching={searching}
        hasSearched={hasSearched}
        searchError={searchError}
        results={results}
        artists={artists}
        albums={albums}
        browseView={browseView}
        onOpenArtist={handleOpenArtist}
        onOpenAlbum={handleOpenAlbum}
        onBrowseBack={handleBrowseBack}
        selectedTrack={selectedTrack}
        onSelectTrack={handleSelectTrack}
        localAudio={localAudio}
        onUploadLocalAudio={handleUploadLocalAudio}
        onClearLocalAudio={handleClearLocalAudio}
        youtubeStatus={youtubeStatus}
        onFetchYoutubeAudio={handleFetchYoutubeAudio}
        loadingVinylInfo={loadingVinylInfo}
        vinylConfig={vinylConfig}
        detectedVariants={detectedVariants}
        onApplyVariant={handleApplyVariant}
        onToggleDiscPhotoKind={handleToggleDiscPhotoKind}
        onVinylConfigChange={(patch) => setVinylConfig((prev) => ({ ...prev, ...patch }))}
        onRestoreCoverPalette={handleRestoreCoverPalette}
        onApplyDiscogsUrl={handleApplyDiscogsUrl}
        discogsConfigured={discogsConfigured}
        onSaveDiscogsToken={handleSaveDiscogsToken}
        tavilyConfigured={tavilyConfigured}
        onSaveTavilyToken={handleSaveTavilyToken}
        sceneConfig={sceneConfig}
        onSceneConfigChange={(patch) => setSceneConfig((prev) => ({ ...prev, ...patch }))}
        playDuration={playDuration}
        onPlayDurationChange={(sec) => {
          setPlayDuration(sec);
          if (timeRef.current > sec + 9.2) {
            timeRef.current = 0;
            setDisplayTime(0);
          }
        }}
        audioStartOffset={audioStartOffset}
        maxAudioStartOffset={maxAudioStartOffset}
        onAudioStartOffsetChange={setAudioStartOffset}
        effectiveAudioDuration={effectiveAudioDuration}
        totalDuration={markers.totalDuration}
        isPlaying={isPlaying}
        onPauseTurntable={() => setIsPlaying(false)}
        onPreviewOnTurntable={() => {
          timeRef.current = markers.needleDropTime;
          setDisplayTime(markers.needleDropTime);
          audioRef.current?.resetTriggers();
          setIsPlaying(true);
        }}
        exportProgress={exportProgress}
        onExport={handleExport}
        onCancelExport={handleCancelExport}
      />
    </div>
  );
}

import React, { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { TurntableStage, type FrameRect } from './components/TurntableStage';
import { Transport } from './components/Transport';
import { YoutubeCapture, type CapturedAudio } from './components/YoutubeCapture';
import { ExportDock } from './components/ExportDock';
import { SearchPanel, type QuickPick } from './components/panel/SearchPanel';
import { DiscTab, type KeyFormProps, type SaveResult } from './components/panel/DiscTab';
import { SceneTab } from './components/panel/SceneTab';
import { VideoTab } from './components/panel/VideoTab';
import type { YoutubeFetchOptions, YoutubeProps } from './components/panel/youtube';
import { LiveAudioController } from './lib/audioPreview';
import { probeBrowserAudioDuration, readBasicId3Tags } from './lib/id3Reader';
import { buildVinylFromPalette, extractCoverPalette, type CoverPalette } from './lib/palette';
import { deriveRoomTheme } from './lib/roomTheme';
import { canCaptureTabAudio } from './lib/tabAudio';
import { youtubeVideoId } from './lib/youtubePlayer';
import { cleanTitle } from './lib/caption';
import { computeRigState, getTimelineMarkers, MAX_PLAY_DURATION, MIN_PLAY_DURATION } from './lib/timeline';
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

interface LocalAudio {
  url: string;
  name: string;
  durationSec: number;
  fromYoutube?: boolean;
  youtubeUrl?: string;
}

const seedFor = (track: TrackResult) =>
  Math.abs(track.id.split('').reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) | 0, 7));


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

  const [sceneConfig, setSceneConfig] = useState<SceneConfig>({
    handStyle: 'natural',
    environment: 'color',
    dustCoverOpen: false,
    cameraMode: 'dynamic',
    aspect: 'square',
    showCaption: true,
    showSleeve: true,
    centerLabelMode: 'real',
  });

  const [playDuration, setPlayDuration] = useState(14);
  const [previewDuration, setPreviewDuration] = useState(29.5);
  const [localAudio, setLocalAudio] = useState<LocalAudio | null>(null);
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
  const [youtubeDownload, setYoutubeDownload] = useState(false);
  const [capture, setCapture] = useState<{ videoId: string; url: string; keepSelectedTrack: boolean } | null>(null);
  const [youtubeBusy, setYoutubeBusy] = useState<string | null>(null);
  const [youtubeError, setYoutubeError] = useState<string | null>(null);

  const stageRef = useRef<StageCaptureController | null>(null);
  const timeRef = useRef(INITIAL_TIME);
  const audioRef = useRef<LiveAudioController | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);
  const searchReqIdRef = useRef(0);
  const browseReqIdRef = useRef(0);
  const selectReqIdRef = useRef(0);
  const youtubeReqIdRef = useRef(0);
  const frameElRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<FrameRect | null>(null);
  const artistReleasesCacheRef = useRef<Map<string, { albums: AlbumResult[]; singles: AlbumResult[] }>>(
    new Map(),
  );
  const lastPaletteRef = useRef<CoverPalette | null>(null);
  const localBlobUrlRef = useRef<string | null>(null);
  const exportBlobUrlRef = useRef<string | null>(null);

  const revokeLocalBlobUrl = useCallback(() => {
    if (localBlobUrlRef.current) {
      URL.revokeObjectURL(localBlobUrlRef.current);
      localBlobUrlRef.current = null;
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
      if (exportBlobUrlRef.current) URL.revokeObjectURL(exportBlobUrlRef.current);
    };
  }, []);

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

  // The music can never outlast the loaded audio (e.g. full song -> 30 s preview)
  const maxPlayDuration = Math.max(
    MIN_PLAY_DURATION,
    Math.min(MAX_PLAY_DURATION, Math.floor(effectiveAudioDuration)),
  );
  useEffect(() => {
    if (playDuration > maxPlayDuration) setPlayDuration(maxPlayDuration);
  }, [playDuration, maxPlayDuration]);

  // A shorter video can leave the playhead past its end
  useEffect(() => {
    if (timeRef.current > markers.totalDuration) {
      timeRef.current = 0;
      setDisplayTime(0);
    }
  }, [markers.totalDuration]);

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
      .then((d: { localExport?: boolean } | null) => {
        if (d) setLocalExportAvailable(Boolean(d.localExport));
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
    // Only a local server with yt-dlp can download: anywhere else the browser records the video
    void fetch('/api/youtube-status')
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { available?: boolean } | null) => setYoutubeDownload(Boolean(d?.available)))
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
    const reqId = selectReqIdRef.current;
    setLoadingVinylInfo(true);
    try {
      const url =
        `/api/vinyl-info?artist=${encodeURIComponent(track.artist)}` +
        `&album=${encodeURIComponent(track.album)}` +
        `&title=${encodeURIComponent(track.title)}`;
      const res = await fetch(url);
      if (res.ok) {
        const suggestion = (await res.json()) as VinylSuggestion;
        // Another record was chosen while this one was being looked up
        if (reqId !== selectReqIdRef.current) return;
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
      if (reqId === selectReqIdRef.current) setLoadingVinylInfo(false);
    }
  }, [applySuggestion]);

  const loadTrackLook = useCallback(async (track: TrackResult, seed: number, reqId: number) => {
    const palette = await extractCoverPalette(track.coverUrl, seed);
    if (reqId !== selectReqIdRef.current) return false;
    lastPaletteRef.current = palette;
    setVinylConfig(buildVinylFromPalette(palette, seed));
    setRoomColors(palette.room);
    setRoomPick(null);
    return true;
  }, []);

  /** Another song or audio was chosen: a download still running must not replace it. */
  const dropYoutubeDownload = () => {
    youtubeReqIdRef.current++;
    setYoutubeBusy(null);
    setYoutubeError(null);
  };

  const applyDetectedTrack = async (detected: TrackResult) => {
    setSelectedTrack(detected);
    setDetectedVariants([]);
    replaceExportProgress(IDLE_EXPORT);
    const seed = seedFor(detected);
    const reqId = ++selectReqIdRef.current;
    // The lookup of the previous record no longer clears this by itself
    setLoadingVinylInfo(false);
    if (detected.coverUrl && !(await loadTrackLook(detected, seed, reqId))) return;
    timeRef.current = 0;
    setDisplayTime(0);
    setIsPlaying(true);
    if (detected.artist) void runVinylLookup(detected, seed);
  };

  const handleOpenCapture = (opts: YoutubeFetchOptions) => {
    const videoId = opts.url && youtubeVideoId(opts.url);
    if (!opts.url || !videoId) {
      setYoutubeError('Ese enlace no es de un vídeo de YouTube.');
      return;
    }
    setYoutubeError(null);
    // The turntable would end up in the recording
    setIsPlaying(false);
    audioRef.current?.stopMusic();
    setCapture({ videoId, url: opts.url, keepSelectedTrack: Boolean(opts.keepSelectedTrack) });
  };

  const handleCaptured = async (audio: CapturedAudio) => {
    if (!capture) return;
    const { url, videoId, keepSelectedTrack } = capture;
    setCapture(null);
    revokeLocalBlobUrl();
    const blobUrl = URL.createObjectURL(audio.blob);
    localBlobUrlRef.current = blobUrl;
    const name = audio.title || 'Audio de YouTube';
    setLocalAudio({ url: blobUrl, name, durationSec: audio.durationSec, fromYoutube: true, youtubeUrl: url });
    setAudioStartOffset(0);
    if (audio.durationSec <= 140) setPlayDuration(Math.max(MIN_PLAY_DURATION, Math.floor(audio.durationSec)));
    replaceExportProgress(IDLE_EXPORT);
    audioRef.current?.resetTriggers();
    setSearchOpen(false);
    setSearchFocused(false);

    if (keepSelectedTrack) {
      timeRef.current = 0;
      setDisplayTime(0);
      setIsPlaying(true);
      return;
    }
    const selectId = selectReqIdRef.current;
    let detected: TrackResult | null = null;
    try {
      const res = await fetch('/api/identify-audio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename: name, durationSec: audio.videoDurationSec, tags: {} }),
      });
      if (res.ok) detected = ((await res.json()) as { detectedTrack?: TrackResult | null }).detectedTrack ?? null;
    } catch {
      // The recording is still usable without knowing the song
    }
    if (selectId !== selectReqIdRef.current || localBlobUrlRef.current !== blobUrl) return;
    await applyDetectedTrack(
      detected ?? {
        id: `local-${videoId}`,
        title: name,
        artist: '',
        album: name,
        coverUrl: '',
        previewUrl: '',
        source: 'local',
      },
    );
  };

  const handleFetchYoutube = async (key: string, opts: YoutubeFetchOptions) => {
    audioRef.current?.unlock();
    const reqId = ++youtubeReqIdRef.current;
    setYoutubeBusy(key);
    setYoutubeError(null);
    try {
      const res = await fetch('/api/youtube-audio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: opts.url,
          query: opts.query,
          startSec: opts.startSec,
          endSec: opts.endSec,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        url?: string;
        filename?: string;
        durationSec?: number;
        youtubeTitle?: string;
        youtubeUrl?: string;
        detectedTrack?: TrackResult | null;
        error?: string;
      };
      if (reqId !== youtubeReqIdRef.current) return;
      if (!res.ok || !data.url) {
        setYoutubeError(data.error || 'No se pudo extraer el audio de YouTube.');
        return;
      }

      const durationSec = data.durationSec && data.durationSec > 1 ? data.durationSec : 180;
      revokeLocalBlobUrl();
      setLocalAudio({
        url: data.url,
        name: data.youtubeTitle || data.filename || 'Audio de YouTube',
        durationSec,
        fromYoutube: true,
        youtubeUrl: opts.url ?? data.youtubeUrl,
      });
      setAudioStartOffset(0);
      // A trimmed fragment is meant to be heard whole
      if ((opts.startSec !== undefined || opts.endSec !== undefined) && durationSec <= 140) {
        setPlayDuration(Math.max(MIN_PLAY_DURATION, Math.floor(durationSec)));
      }
      audioRef.current?.resetTriggers();
      setSearchOpen(false);
      setSearchFocused(false);

      if (!opts.keepSelectedTrack && data.detectedTrack) {
        await applyDetectedTrack(data.detectedTrack);
      } else {
        replaceExportProgress(IDLE_EXPORT);
        timeRef.current = 0;
        setDisplayTime(0);
        setIsPlaying(true);
      }
    } catch {
      if (reqId === youtubeReqIdRef.current) setYoutubeError('Error de red extrayendo el audio de YouTube.');
    } finally {
      if (reqId === youtubeReqIdRef.current) setYoutubeBusy(null);
    }
  };

  const handleUploadLocalAudio = async (file: File): Promise<{ ok: boolean; error?: string }> => {
    try {
      audioRef.current?.unlock();
      dropYoutubeDownload();
      revokeLocalBlobUrl();
      const blobUrl = URL.createObjectURL(file);
      localBlobUrlRef.current = blobUrl;

      const [durationSec, tags] = await Promise.all([
        probeBrowserAudioDuration(blobUrl),
        readBasicId3Tags(file),
      ]);

      setLocalAudio({
        url: blobUrl,
        name: file.name,
        durationSec: durationSec > 1 ? durationSec : 180,
      });
      setAudioStartOffset(0);
      audioRef.current?.resetTriggers();

      try {
        const res = await fetch('/api/identify-audio', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            filename: file.name,
            durationSec,
            tags,
          }),
        });
        if (res.ok) {
          const data = (await res.json()) as { detectedTrack?: TrackResult | null };
          const detected = data.detectedTrack;
          if (detected) await applyDetectedTrack(detected);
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
    dropYoutubeDownload();
    revokeLocalBlobUrl();
    setLocalAudio(null);
    setAudioStartOffset(0);
    audioRef.current?.resetTriggers();
    if (selectedTrack?.source === 'local') {
      setSelectedTrack(null);
    }
  };

  const handleSelectTrack = async (track: TrackResult) => {
    audioRef.current?.unlock();
    dropYoutubeDownload();
    revokeLocalBlobUrl();
    setSelectedTrack(track);
    setLocalAudio(null);
    setAudioStartOffset(0);
    setPreviewDuration(29.5);
    setDetectedVariants([]);
    replaceExportProgress(IDLE_EXPORT);
    setSearchOpen(false);
    setSearchFocused(false);
    const seed = seedFor(track);
    const reqId = ++selectReqIdRef.current;

    // 1. Cover palette first, so record and room change right away
    if (!(await loadTrackLook(track, seed, reqId))) return;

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
        void runVinylLookup(selectedTrack, seedFor(selectedTrack));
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
        void runVinylLookup(selectedTrack, seedFor(selectedTrack));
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
      fps: 30,
      useLocalFfmpegFallback: localExportAvailable,
      abortSignal: controller.signal,
      onProgress: replaceExportProgress,
    });

    exportAbortRef.current = null;
  };

  const handleCancelExport = () => {
    exportAbortRef.current?.abort();
  };

  const theme = useMemo(
    () => deriveRoomTheme(roomPick ?? roomColors[0]),
    [roomColors, roomPick],
  );
  const roomOptions = useMemo(() => {
    const options = roomColors.map((source) => ({ source, room: deriveRoomTheme(source).room }));
    return options.filter((o, i) => options.findIndex((x) => x.room === o.room) === i);
  }, [roomColors]);

  // The page takes the same light as the room: dark until the needle drops
  const pageLit =
    sceneConfig.environment === 'desk' || (sceneConfig.environment === 'color' && rigSnapshot.lit > 0.3);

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

  // Tell the 3D stage where the exported frame sits on the page
  useLayoutEffect(() => {
    const el = frameElRef.current;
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
  }, []);
  useLayoutEffect(() => {
    const r = frameElRef.current?.getBoundingClientRect();
    if (r && r.width > 0) frameRef.current = { x: r.left, y: r.top, width: r.width, height: r.height };
  });

  const hasMusic = Boolean(selectedTrack || localAudio);
  const showSearch = searchOpen || !hasMusic;
  // On phones the results need the whole screen
  const searchExpanded =
    showSearch && (hasMusic || searchFocused || searchQuery.trim() !== '' || browseView.kind !== 'search');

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
  const youtubeMode = youtubeDownload ? 'download' : canCaptureTabAudio() ? 'capture' : 'none';
  const youtube: YoutubeProps = {
    mode: youtubeMode,
    busy: youtubeBusy,
    error: youtubeError,
    loadedUrl: localAudio?.youtubeUrl,
    onFetch: (key, opts) => {
      if (youtubeMode === 'capture') handleOpenCapture(opts);
      else void handleFetchYoutube(key, opts);
    },
  };
  const title = selectedTrack ? cleanTitle(selectedTrack.title) : (localAudio?.name ?? '');

  return (
    <div
      className="app"
      data-env={sceneConfig.environment}
      data-view={showSearch ? 'search' : 'edit'}
      data-welcome={!hasMusic || undefined}
      data-expanded={searchExpanded || undefined}
    >
      <div className="canvas-host">
        <Stage
          ref={stageRef}
          sceneConfig={sceneConfig}
          timelineConfig={timelineConfig}
          vinylConfig={vinylConfig}
          theme={theme}
          track={selectedTrack}
          timeRef={timeRef}
          frameRef={frameRef}
          isPlaying={isPlaying}
          onTimeTick={handleTimeTick}
        />
      </div>

      <main className="stage">
        <div className="brand">
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
            <circle cx="12" cy="12" r="12" fill="currentColor" />
            <circle cx="12" cy="12" r="4.4" fill="var(--room)" />
            <circle cx="12" cy="12" r="1.1" fill="currentColor" />
          </svg>
          Vinyl Share
        </div>
        <div className="frame-area">
          <div
            ref={frameElRef}
            className={`frame ${sceneConfig.aspect}`}
            role="button"
            tabIndex={0}
            aria-label={isPlaying ? 'Pausar' : 'Reproducir'}
            aria-disabled={isExporting}
            onClick={handleTogglePlay}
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
            onQuickPick={handleQuickPick}
            busyPick={busyPick}
            pickError={pickError}
            onUpload={handleUpload}
            uploading={uploading}
            uploadError={uploadError}
            youtube={youtube}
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
                {tab === 'disc' && (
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
                )}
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
                    onPlayDurationChange={setPlayDuration}
                    totalDuration={markers.totalDuration}
                    audioStartOffset={audioStartOffset}
                    maxAudioStartOffset={maxAudioStartOffset}
                    onAudioStartOffsetChange={setAudioStartOffset}
                    localAudio={localAudio}
                    isPlaying={isPlaying}
                    onPauseTurntable={() => setIsPlaying(false)}
                    onPreviewOnTurntable={() => {
                      audioRef.current?.unlock();
                      audioRef.current?.resetTriggers();
                      handleScrub(markers.needleDropTime);
                      setIsPlaying(true);
                    }}
                    onUpload={handleUpload}
                    onClearLocalAudio={handleClearLocalAudio}
                    uploading={uploading}
                    uploadError={uploadError}
                    youtube={youtube}
                    youtubeQuery={
                      selectedTrack && selectedTrack.source !== 'local'
                        ? `${selectedTrack.artist} - ${selectedTrack.title}`
                        : ''
                    }
                  />
                )}
              </div>
            </fieldset>
            <ExportDock
              progress={exportProgress}
              onExport={() => void handleExport()}
              onCancel={handleCancelExport}
              waiting={youtubeBusy ? 'Descargando el audio' : undefined}
            />
          </>
        )}
      </aside>
      {capture && (
        <YoutubeCapture
          videoId={capture.videoId}
          onDone={(audio) => void handleCaptured(audio)}
          onClose={() => setCapture(null)}
        />
      )}
    </div>
  );
}

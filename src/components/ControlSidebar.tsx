import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronRight,
  Disc3,
  Download,
  ExternalLink,
  Globe,
  KeyRound,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
  Upload,
  User,
  Video,
  X,
  Youtube,
} from 'lucide-react';
import type {
  AlbumResult,
  ArtistResult,
  AspectPreset,
  CameraMode,
  CenterLabelMode,
  DiscPhotoKind,
  EnvironmentStyle,
  ExportProgress,
  HandStyle,
  SceneConfig,
  SearchBrowseView,
  TrackResult,
  VinylConfig,
  VinylPattern,
  VinylVariant,
  YoutubeVideoResult,
} from '../types';
import { proxiedImageUrl } from '../lib/palette';
import { AudioMomentSelector } from './AudioMomentSelector';

interface ControlSidebarProps {
  searchQuery: string;
  onSearchQueryChange: (q: string) => void;
  onSearch: (overrideQuery?: string) => void;
  searching: boolean;
  hasSearched: boolean;
  searchError: string | null;
  results: TrackResult[];
  artists: ArtistResult[];
  albums: AlbumResult[];
  browseView: SearchBrowseView;
  onOpenArtist: (artist: ArtistResult) => void;
  onOpenAlbum: (album: AlbumResult, fromArtist?: ArtistResult) => void;
  onBrowseBack: () => void;
  selectedTrack: TrackResult | null;
  onSelectTrack: (track: TrackResult) => void;
  localAudio: { url: string; name: string; durationSec: number } | null;
  onUploadLocalAudio: (file: File) => Promise<{ ok: boolean; error?: string }>;
  onClearLocalAudio: () => void;
  youtubeStatus: { available: boolean; error?: string };
  onFetchYoutubeAudio: (opts: {
    url?: string;
    query?: string;
    startSec?: number;
    endSec?: number;
    artist?: string;
    title?: string;
    keepSelectedTrack?: boolean;
  }) => Promise<{ ok: boolean; error?: string }>;
  loadingVinylInfo: boolean;
  vinylConfig: VinylConfig;
  detectedVariants: VinylVariant[];
  onApplyVariant: (variant: VinylVariant) => void;
  onToggleDiscPhotoKind: (kind: DiscPhotoKind) => void;
  onVinylConfigChange: (patch: Partial<VinylConfig>) => void;
  onRestoreCoverPalette: () => void;
  onApplyDiscogsUrl: (url: string) => Promise<void>;
  discogsConfigured: boolean;
  onSaveDiscogsToken: (token: string) => Promise<{ ok: boolean; error?: string }>;
  tavilyConfigured: boolean;
  onSaveTavilyToken: (token: string) => Promise<{ ok: boolean; error?: string }>;
  sceneConfig: SceneConfig;
  onSceneConfigChange: (patch: Partial<SceneConfig>) => void;
  playDuration: number;
  onPlayDurationChange: (sec: number) => void;
  audioStartOffset: number;
  maxAudioStartOffset: number;
  onAudioStartOffsetChange: (sec: number) => void;
  effectiveAudioDuration: number;
  totalDuration: number;
  isPlaying: boolean;
  onPauseTurntable: () => void;
  onPreviewOnTurntable: () => void;
  exportProgress: ExportProgress;
  onExport: () => void;
  onCancelExport: () => void;
}

const PATTERN_OPTIONS: Array<{ id: VinylPattern; label: string }> = [
  { id: 'photo', label: 'Foto real' },
  { id: 'black', label: 'Negro' },
  { id: 'solid', label: 'Sólido' },
  { id: 'translucent', label: 'Translúcido' },
  { id: 'splatter', label: 'Splatter' },
  { id: 'marble', label: 'Mármol' },
  { id: 'split', label: 'Split' },
  { id: 'swirl', label: 'Swirl' },
];

const QUICK_SEARCHES = ['Daft Punk', 'Tame Impala', 'Rosalía', 'Kendrick Lamar'];

function formatOffset(sec: number, showMinutes: boolean): string {
  const s = Math.max(0, Math.round(sec));
  if (!showMinutes) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

// Compact duration label: "14s" under a minute, "02:20" from a minute up
function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return formatOffset(s, s >= 60);
}

// Accepts "1:23", "01:02:03" or plain seconds ("83", "83.5"). Empty -> undefined, invalid -> NaN.
function parseTimeInput(raw: string): number | undefined {
  const v = raw.trim().replace(',', '.');
  if (!v) return undefined;
  if (/^\d+(\.\d+)?$/.test(v)) return Number(v);
  if (!/^\d+(:\d{1,2}){1,2}(\.\d+)?$/.test(v)) return NaN;
  return v.split(':').reduce((acc, part) => acc * 60 + Number(part), 0);
}

function isYoutubeUrl(v: string): boolean {
  return /^(https?:\/\/)?([a-z0-9-]+\.)?(youtube\.com|youtu\.be|music\.youtube\.com)\//i.test(v.trim());
}

const DURATION_PRESETS: Array<{ label: string; sec: number }> = [
  { label: '15s', sec: 15 },
  { label: '30s', sec: 30 },
  { label: '1:00', sec: 60 },
  { label: '2:20', sec: 140 },
];

function formatTrackDuration(ms?: number): string {
  if (!ms || ms <= 0) return '';
  const totalSec = Math.round(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatRecordType(type: AlbumResult['recordType']): string {
  if (type === 'ep') return 'EP';
  if (type === 'single') return 'Single';
  return 'Álbum';
}

export const ControlSidebar: React.FC<ControlSidebarProps> = ({
  searchQuery,
  onSearchQueryChange,
  onSearch,
  searching,
  hasSearched,
  searchError,
  results,
  artists,
  albums,
  browseView,
  onOpenArtist,
  onOpenAlbum,
  onBrowseBack,
  selectedTrack,
  onSelectTrack,
  localAudio,
  onUploadLocalAudio,
  onClearLocalAudio,
  youtubeStatus,
  onFetchYoutubeAudio,
  loadingVinylInfo,
  vinylConfig,
  detectedVariants,
  onApplyVariant,
  onToggleDiscPhotoKind,
  onVinylConfigChange,
  onRestoreCoverPalette,
  onApplyDiscogsUrl,
  discogsConfigured,
  onSaveDiscogsToken,
  tavilyConfigured,
  onSaveTavilyToken,
  sceneConfig,
  onSceneConfigChange,
  playDuration,
  onPlayDurationChange,
  audioStartOffset,
  maxAudioStartOffset,
  onAudioStartOffsetChange,
  effectiveAudioDuration,
  totalDuration,
  isPlaying,
  onPauseTurntable,
  onPreviewOnTurntable,
  exportProgress,
  onExport,
  onCancelExport,
}) => {
  const [discogsUrl, setDiscogsUrl] = useState('');
  const [searchTab, setSearchTab] = useState<'all' | 'tracks' | 'artists' | 'albums' | 'youtube'>('all');
  const [checkingDiscogs, setCheckingDiscogs] = useState(false);
  const [showTokenForm, setShowTokenForm] = useState(false);
  const [tokenInput, setTokenInput] = useState('');
  const [savingToken, setSavingToken] = useState(false);
  const [tokenError, setTokenError] = useState<string | null>(null);
  const [showTavilyForm, setShowTavilyForm] = useState(false);
  const [tavilyInput, setTavilyInput] = useState('');
  const [savingTavily, setSavingTavily] = useState(false);
  const [tavilyError, setTavilyError] = useState<string | null>(null);
  const [uploadingAudio, setUploadingAudio] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [ytInput, setYtInput] = useState('');
  const [ytStart, setYtStart] = useState('');
  const [ytEnd, setYtEnd] = useState('');
  const [ytLoading, setYtLoading] = useState<string | null>(null);
  const [ytError, setYtError] = useState<string | null>(null);
  const [ytLoadedUrl, setYtLoadedUrl] = useState<string | null>(null);

  // YouTube search results for the main search bar ("YouTube" tab)
  const [ytSearchResults, setYtSearchResults] = useState<YoutubeVideoResult[]>([]);
  const [ytSearching, setYtSearching] = useState(false);
  const [ytSearchError, setYtSearchError] = useState<string | null>(null);
  const ytSearchLastQueryRef = useRef('');

  // Automatic YouTube video matches for the currently selected track
  const [ytTrackVideos, setYtTrackVideos] = useState<YoutubeVideoResult[]>([]);
  const [ytTrackLoading, setYtTrackLoading] = useState(false);
  const [ytTrackError, setYtTrackError] = useState<string | null>(null);

  const maxPlayDuration = Math.max(6, Math.min(600, Math.floor(effectiveAudioDuration)));
  const showOffsetMinutes = effectiveAudioDuration >= 60;

  // Clear active YouTube marker when local audio is cleared
  useEffect(() => {
    if (!localAudio) {
      setYtLoadedUrl(null);
    }
  }, [localAudio]);

  // Auto-search YouTube videos whenever the user selects a track from catalog search
  useEffect(() => {
    if (!selectedTrack || selectedTrack.source === 'local' || !youtubeStatus.available) {
      setYtTrackVideos([]);
      setYtTrackError(null);
      setYtTrackLoading(false);
      return;
    }
    const q = `${selectedTrack.artist} - ${selectedTrack.title}`.trim();
    if (!q) return;
    const controller = new AbortController();
    setYtTrackLoading(true);
    setYtTrackError(null);
    fetch(`/api/youtube-search?q=${encodeURIComponent(q)}&limit=4`, { signal: controller.signal })
      .then(async (r) => {
        const data = (await r.json().catch(() => ({}))) as {
          results?: YoutubeVideoResult[];
          error?: string;
        };
        if (!r.ok) {
          throw new Error(data.error || `HTTP ${r.status}`);
        }
        setYtTrackVideos(data.results ?? []);
      })
      .catch((err) => {
        if ((err as { name?: string })?.name === 'AbortError') return;
        setYtTrackVideos([]);
        setYtTrackError(err instanceof Error ? err.message : 'No se pudo buscar en YouTube.');
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setYtTrackLoading(false);
        }
      });
    return () => controller.abort();
  }, [selectedTrack?.id, selectedTrack?.artist, selectedTrack?.title, selectedTrack?.source, youtubeStatus.available]);

  // Search YouTube when user opens the "YouTube" tab in the main search bar
  useEffect(() => {
    const q = searchQuery.trim();
    if (searchTab !== 'youtube' || !q || !youtubeStatus.available) {
      return;
    }
    if (ytSearchLastQueryRef.current === q && ytSearchResults.length > 0) {
      return;
    }
    const controller = new AbortController();
    setYtSearching(true);
    setYtSearchError(null);
    fetch(`/api/youtube-search?q=${encodeURIComponent(q)}&limit=6`, { signal: controller.signal })
      .then(async (r) => {
        const data = (await r.json().catch(() => ({}))) as {
          results?: YoutubeVideoResult[];
          error?: string;
        };
        if (!r.ok) {
          throw new Error(data.error || `HTTP ${r.status}`);
        }
        ytSearchLastQueryRef.current = q;
        setYtSearchResults(data.results ?? []);
      })
      .catch((err) => {
        if ((err as { name?: string })?.name === 'AbortError') return;
        setYtSearchResults([]);
        setYtSearchError(err instanceof Error ? err.message : 'No se pudo buscar en YouTube.');
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setYtSearching(false);
        }
      });
    return () => controller.abort();
  }, [searchTab, searchQuery, youtubeStatus.available, ytSearchResults.length]);

  const runYoutubeFetch = async (
    kind: string,
    opts: Parameters<typeof onFetchYoutubeAudio>[0],
  ) => {
    setYtLoading(kind);
    setYtError(null);
    const res = await onFetchYoutubeAudio(opts);
    setYtLoading(null);
    if (!res.ok) {
      setYtError(res.error || 'No se pudo extraer el audio.');
      return;
    }
    if (opts.url) {
      setYtLoadedUrl(opts.url);
    }
    if (kind === 'form') {
      setYtInput('');
      setYtStart('');
      setYtEnd('');
    }
  };

  const handleSelectYoutubeVideo = async (video: YoutubeVideoResult, keepSelectedTrack: boolean) => {
    if (ytLoading) return;
    const startSec = parseTimeInput(ytStart);
    const endSec = parseTimeInput(ytEnd);
    if ((startSec !== undefined && (Number.isNaN(startSec) || startSec < 0)) || Number.isNaN(endSec ?? 0)) {
      setYtError('Formato de tiempo no válido. Usa mm:ss o segundos.');
      return;
    }
    if (endSec !== undefined && endSec <= (startSec ?? 0)) {
      setYtError('El fin debe ser posterior al inicio.');
      return;
    }
    await runYoutubeFetch(`video:${video.id}`, {
      url: video.url,
      artist: keepSelectedTrack ? selectedTrack?.artist : undefined,
      title: keepSelectedTrack ? selectedTrack?.title : undefined,
      keepSelectedTrack,
      startSec: startSec && startSec > 0 ? startSec : undefined,
      endSec,
    });
  };

  const handleYoutubeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const value = ytInput.trim();
    if (!value || ytLoading) return;
    const startSec = parseTimeInput(ytStart);
    const endSec = parseTimeInput(ytEnd);
    if ((startSec !== undefined && (Number.isNaN(startSec) || startSec < 0)) || Number.isNaN(endSec ?? 0)) {
      setYtError('Formato de tiempo no válido. Usa mm:ss o segundos.');
      return;
    }
    if (endSec !== undefined && endSec <= (startSec ?? 0)) {
      setYtError('El fin debe ser posterior al inicio.');
      return;
    }
    await runYoutubeFetch('form', {
      ...(isYoutubeUrl(value) ? { url: value } : { query: value }),
      startSec: startSec && startSec > 0 ? startSec : undefined,
      endSec,
    });
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingAudio(true);
    setUploadError(null);
    const res = await onUploadLocalAudio(file);
    setUploadingAudio(false);
    if (!res.ok) {
      setUploadError(res.error || 'No se pudo cargar el audio.');
    }
  };

  const isExporting =
    exportProgress.status === 'preparing' ||
    exportProgress.status === 'rendering' ||
    exportProgress.status === 'encoding';

  const progressPct =
    exportProgress.totalFrames > 0
      ? Math.min(100, Math.round((exportProgress.frame / exportProgress.totalFrames) * 100))
      : 0;

  const handleSubmitSearch = (e: React.FormEvent) => {
    e.preventDefault();
    onSearch();
  };

  const handleDiscogsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!discogsUrl.trim()) return;
    setCheckingDiscogs(true);
    try {
      await onApplyDiscogsUrl(discogsUrl.trim());
    } finally {
      setCheckingDiscogs(false);
    }
  };

  const handleTokenSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tokenInput.trim()) return;
    setSavingToken(true);
    setTokenError(null);
    const res = await onSaveDiscogsToken(tokenInput.trim());
    setSavingToken(false);
    if (!res.ok) {
      setTokenError(res.error || 'No se pudo guardar.');
    } else {
      setTokenInput('');
      setShowTokenForm(false);
    }
  };

  const handleTavilySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tavilyInput.trim()) return;
    setSavingTavily(true);
    setTavilyError(null);
    const res = await onSaveTavilyToken(tavilyInput.trim());
    setSavingTavily(false);
    if (!res.ok) {
      setTavilyError(res.error || 'No se pudo guardar.');
    } else {
      setTavilyInput('');
      setShowTavilyForm(false);
    }
  };

  const sourceBadge = () => {
    if (loadingVinylInfo) {
      return (
        <span className="badge">
          <Loader2 size={10} style={{ animation: 'spin 1s linear infinite' }} /> Buscando edición...
        </span>
      );
    }
    if (vinylConfig.source === 'discogs') {
      return <span className="badge real">Discogs real</span>;
    }
    if (vinylConfig.source === 'web') {
      return <span className="badge real">Tienda web</span>;
    }
    if (vinylConfig.source === 'musicbrainz') {
      return <span className="badge real">Vinilo oficial</span>;
    }
    if (vinylConfig.source === 'manual') {
      return <span className="badge">Personalizado</span>;
    }
    return <span className="badge cover">Paleta portada</span>;
  };

  return (
    <aside className="sidebar">
      {/* 1. Song search */}
      <div className="section">
        <div className="section-header">
          <span className="section-title">1. Canción</span>
          {selectedTrack && <span className="badge">{selectedTrack.source}</span>}
        </div>

        <form className="search-form" onSubmit={handleSubmitSearch}>
          <input
            type="text"
            className="text-input"
            placeholder="Canción, artista o álbum..."
            value={searchQuery}
            onChange={(e) => {
              setSearchTab('all');
              onSearchQueryChange(e.target.value);
            }}
            aria-label="Buscar canción, artista o álbum"
          />
          <button type="submit" className="btn" disabled={searching}>
            {searching ? <Loader2 size={14} /> : <Search size={14} />}
          </button>
        </form>

        {browseView.kind === 'artist' && (
          <div className="browse-panel">
            <div className="browse-header">
              <button type="button" className="browse-back-btn" onClick={onBrowseBack}>
                <ArrowLeft size={12} /> Resultados
              </button>
              <div className="browse-entity-row">
                {browseView.artist.imageUrl ? (
                  <img
                    className="artist-avatar sm"
                    src={browseView.artist.imageUrl}
                    alt={browseView.artist.name}
                  />
                ) : (
                  <div className="artist-avatar sm">
                    <User size={15} />
                  </div>
                )}
                <div className="track-meta">
                  <div className="track-title">{browseView.artist.name}</div>
                  <div className="track-artist">
                    {browseView.artist.genre || 'Artista'}
                  </div>
                </div>
              </div>
            </div>

            {browseView.loading && (
              <div className="search-empty" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Loader2 size={12} style={{ animation: 'spin 1s linear infinite' }} />
                Cargando discografía...
              </div>
            )}

            {browseView.error && <div className="error-msg">{browseView.error}</div>}

            {!browseView.loading &&
              !browseView.error &&
              browseView.albums.length === 0 &&
              browseView.singles.length === 0 && (
                <div className="search-empty">Sin lanzamientos disponibles para este artista.</div>
              )}

            {!browseView.loading &&
              !browseView.error &&
              (browseView.albums.length > 0 || browseView.singles.length > 0) && (
                <div className="results-list browse-list">
                  {browseView.albums.length > 0 && (
                    <>
                      <div className="browse-group-label">
                        Álbumes ({browseView.albums.length})
                      </div>
                      {browseView.albums.map((rel) => (
                        <button
                          key={rel.id}
                          type="button"
                          className="entity-item"
                          onClick={() => onOpenAlbum(rel, browseView.artist)}
                        >
                          <img className="track-cover" src={rel.coverUrl} alt={rel.title} loading="lazy" />
                          <div className="track-meta">
                            <div className="track-title">{rel.title}</div>
                            <div className="track-artist">
                              {[
                                rel.releaseYear ? String(rel.releaseYear) : null,
                                rel.trackCount ? `${rel.trackCount} temas` : null,
                              ]
                                .filter(Boolean)
                                .join(' · ') || 'Álbum'}
                            </div>
                          </div>
                          <ChevronRight size={14} className="entity-chevron" />
                        </button>
                      ))}
                    </>
                  )}
                  {browseView.singles.length > 0 && (
                    <>
                      <div className="browse-group-label">
                        Singles y EPs ({browseView.singles.length})
                      </div>
                      {browseView.singles.map((rel) => (
                        <button
                          key={rel.id}
                          type="button"
                          className="entity-item"
                          onClick={() => onOpenAlbum(rel, browseView.artist)}
                        >
                          <img className="track-cover" src={rel.coverUrl} alt={rel.title} loading="lazy" />
                          <div className="track-meta">
                            <div className="track-title">{rel.title}</div>
                            <div className="track-artist">
                              {[
                                formatRecordType(rel.recordType),
                                rel.releaseYear ? String(rel.releaseYear) : null,
                                rel.trackCount && rel.trackCount > 1 ? `${rel.trackCount} temas` : null,
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </div>
                          </div>
                          <ChevronRight size={14} className="entity-chevron" />
                        </button>
                      ))}
                    </>
                  )}
                </div>
              )}
          </div>
        )}

        {browseView.kind === 'album' && (
          <div className="browse-panel">
            <div className="browse-header">
              <button type="button" className="browse-back-btn" onClick={onBrowseBack}>
                <ArrowLeft size={12} /> {browseView.fromArtist ? browseView.fromArtist.name : 'Resultados'}
              </button>
              <div className="browse-entity-row">
                <img
                  className="track-cover sm"
                  src={browseView.album.coverUrl}
                  alt={browseView.album.title}
                />
                <div className="track-meta">
                  <div className="track-title">{browseView.album.title}</div>
                  <div className="track-artist">
                    {[
                      browseView.album.artist,
                      browseView.album.releaseYear ? String(browseView.album.releaseYear) : null,
                      browseView.tracks.length > 0
                        ? `${browseView.tracks.length} ${browseView.tracks.length === 1 ? 'tema' : 'temas'}`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                </div>
              </div>
            </div>

            {browseView.loading && (
              <div className="search-empty" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Loader2 size={12} style={{ animation: 'spin 1s linear infinite' }} />
                Cargando canciones...
              </div>
            )}

            {browseView.error && <div className="error-msg">{browseView.error}</div>}

            {!browseView.loading && !browseView.error && browseView.tracks.length === 0 && (
              <div className="search-empty">Sin canciones con preview en este lanzamiento.</div>
            )}

            {!browseView.loading && !browseView.error && browseView.tracks.length > 0 && (
              <div className="results-list browse-list">
                {browseView.tracks.map((t, idx) => (
                  <button
                    key={t.id}
                    type="button"
                    className={`tracklist-item ${selectedTrack?.id === t.id ? 'active' : ''}`}
                    onClick={() => onSelectTrack(t)}
                  >
                    <span className="track-num">
                      {String(t.trackNumber ?? idx + 1).padStart(2, '0')}
                    </span>
                    <span className="track-title" style={{ fontWeight: 500 }}>
                      {t.title}
                    </span>
                    <span className="track-dur">{formatTrackDuration(t.durationMs)}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {browseView.kind === 'search' && (
          <>
            {results.length === 0 &&
              artists.length === 0 &&
              albums.length === 0 &&
              !selectedTrack && (
                <div className="chip-row">
                  {QUICK_SEARCHES.map((item) => (
                    <button
                      key={item}
                      type="button"
                      className="quick-chip"
                      onClick={() => {
                        setSearchTab('all');
                        onSearchQueryChange(item);
                        onSearch(item);
                      }}
                    >
                      {item}
                    </button>
                  ))}
                </div>
              )}

            {searchError && <div className="error-msg">{searchError}</div>}

            {!searching &&
              !searchError &&
              hasSearched &&
              searchTab !== 'youtube' &&
              results.length === 0 &&
              artists.length === 0 &&
              albums.length === 0 && (
                <div className="search-empty" style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'center' }}>
                  <span>Sin resultados con preview para &ldquo;{searchQuery.trim()}&rdquo;</span>
                  {youtubeStatus.available && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setSearchTab('youtube')}
                    >
                      <Youtube size={12} /> Buscar en YouTube
                    </button>
                  )}
                </div>
              )}

            {(results.length > 0 || artists.length > 0 || albums.length > 0 || searchTab === 'youtube') && (
              <>
                <div className="seg-row">
                  {(
                    [
                      ['all', 'Todo'],
                      ['tracks', 'Canciones'],
                      ['artists', 'Artistas'],
                      ['albums', 'Álbumes'],
                      ['youtube', 'YouTube'],
                    ] as Array<['all' | 'tracks' | 'artists' | 'albums' | 'youtube', string]>
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      className={`seg-btn compact ${searchTab === val ? 'active' : ''}`}
                      onClick={() => setSearchTab(val)}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {searchTab === 'all' && (() => {
                  const topArtists = artists.filter((a) => a.strongMatch).slice(0, 2);
                  const topAlbums = albums.filter((a) => a.strongMatch).slice(0, 2);
                  const hasHeaderMatches = topArtists.length > 0 || topAlbums.length > 0;
                  return (
                    <div className="results-list browse-list">
                      {topArtists.map((a) => (
                        <button
                          key={a.id}
                          type="button"
                          className="entity-item"
                          onClick={() => onOpenArtist(a)}
                        >
                          {a.imageUrl ? (
                            <img className="artist-avatar" src={a.imageUrl} alt={a.name} loading="lazy" />
                          ) : (
                            <div className="artist-avatar">
                              <User size={16} />
                            </div>
                          )}
                          <div className="track-meta">
                            <div className="track-title">{a.name}</div>
                            <div className="track-artist">Artista · Ver discografía</div>
                          </div>
                          <ChevronRight size={14} className="entity-chevron" />
                        </button>
                      ))}
                      {topAlbums.map((al) => (
                        <button
                          key={al.id}
                          type="button"
                          className="entity-item"
                          onClick={() => onOpenAlbum(al)}
                        >
                          <img className="track-cover" src={al.coverUrl} alt={al.title} loading="lazy" />
                          <div className="track-meta">
                            <div className="track-title">{al.title}</div>
                            <div className="track-artist">
                              {[
                                formatRecordType(al.recordType),
                                al.artist,
                                al.releaseYear ? String(al.releaseYear) : null,
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </div>
                          </div>
                          <ChevronRight size={14} className="entity-chevron" />
                        </button>
                      ))}
                      {hasHeaderMatches && results.length > 0 && (
                        <div className="browse-group-label">Canciones</div>
                      )}
                      {results.map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          className={`track-item ${selectedTrack?.id === t.id ? 'active' : ''}`}
                          onClick={() => onSelectTrack(t)}
                        >
                          <img className="track-cover" src={t.coverUrl} alt={t.album} loading="lazy" />
                          <div className="track-meta">
                            <div className="track-title">{t.title}</div>
                            <div className="track-artist">
                              {t.artist} · {t.album}
                            </div>
                          </div>
                        </button>
                      ))}
                    </div>
                  );
                })()}

                {searchTab === 'tracks' && (
                  results.length > 0 ? (
                    <div className="results-list browse-list">
                      {results.map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          className={`track-item ${selectedTrack?.id === t.id ? 'active' : ''}`}
                          onClick={() => onSelectTrack(t)}
                        >
                          <img className="track-cover" src={t.coverUrl} alt={t.album} loading="lazy" />
                          <div className="track-meta">
                            <div className="track-title">{t.title}</div>
                            <div className="track-artist">
                              {t.artist} · {t.album}
                            </div>
                          </div>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="search-empty">Sin canciones coincidentes.</div>
                  )
                )}

                {searchTab === 'artists' && (
                  artists.length > 0 ? (
                    <div className="results-list browse-list">
                      {artists.map((a) => (
                        <button
                          key={a.id}
                          type="button"
                          className="entity-item"
                          onClick={() => onOpenArtist(a)}
                        >
                          {a.imageUrl ? (
                            <img className="artist-avatar" src={a.imageUrl} alt={a.name} loading="lazy" />
                          ) : (
                            <div className="artist-avatar">
                              <User size={16} />
                            </div>
                          )}
                          <div className="track-meta">
                            <div className="track-title">{a.name}</div>
                            <div className="track-artist">
                              {a.genre || 'Artista · Ver discografía'}
                            </div>
                          </div>
                          <ChevronRight size={14} className="entity-chevron" />
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="search-empty">Sin artistas coincidentes.</div>
                  )
                )}

                {searchTab === 'albums' && (
                  albums.length > 0 ? (
                    <div className="results-list browse-list">
                      {albums.map((al) => (
                        <button
                          key={al.id}
                          type="button"
                          className="entity-item"
                          onClick={() => onOpenAlbum(al)}
                        >
                          <img className="track-cover" src={al.coverUrl} alt={al.title} loading="lazy" />
                          <div className="track-meta">
                            <div className="track-title">{al.title}</div>
                            <div className="track-artist">
                              {[
                                formatRecordType(al.recordType),
                                al.artist,
                                al.releaseYear ? String(al.releaseYear) : null,
                                al.trackCount && al.trackCount > 1 ? `${al.trackCount} temas` : null,
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </div>
                          </div>
                          <ChevronRight size={14} className="entity-chevron" />
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="search-empty">Sin álbumes coincidentes.</div>
                  )
                )}

                {searchTab === 'youtube' && (
                  <div className="results-list browse-list">
                    {!youtubeStatus.available ? (
                      <div className="search-empty">
                        yt-dlp / ffmpeg no disponibles en el servidor.
                      </div>
                    ) : ytSearching ? (
                      <div className="search-empty" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
                        <Loader2 size={13} style={{ animation: 'spin 1s linear infinite' }} /> Buscando vídeos en YouTube...
                      </div>
                    ) : ytSearchError ? (
                      <div className="error-msg">{ytSearchError}</div>
                    ) : ytSearchResults.length > 0 ? (
                      ytSearchResults.map((v) => {
                        const isBusy = ytLoading === `video:${v.id}`;
                        const isActive = ytLoadedUrl === v.url;
                        return (
                          <div key={v.id} className={`yt-video-item ${isActive ? 'active' : ''}`}>
                            <button
                              type="button"
                              className="yt-video-pick"
                              disabled={ytLoading !== null}
                              onClick={() => void handleSelectYoutubeVideo(v, false)}
                              title={`Extraer audio de "${v.title}"`}
                            >
                              <div className="yt-thumb-wrap">
                                <img
                                  className="yt-thumb"
                                  src={proxiedImageUrl(v.thumbnailUrl)}
                                  alt={v.title}
                                  loading="lazy"
                                />
                                {v.durationSec ? (
                                  <span className="yt-dur-badge">
                                    {formatOffset(v.durationSec, true)}
                                  </span>
                                ) : null}
                              </div>
                              <div className="track-meta">
                                <div className="track-title">{v.title}</div>
                                <div className="track-artist">
                                  {isBusy ? 'Extrayendo audio...' : v.channel}
                                </div>
                              </div>
                              {isBusy && (
                                <Loader2 size={13} style={{ animation: 'spin 1s linear infinite', flexShrink: 0 }} />
                              )}
                            </button>
                            <a
                              className="yt-ext-link"
                              href={v.url}
                              target="_blank"
                              rel="noreferrer"
                              title="Ver vídeo en YouTube"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <ExternalLink size={12} />
                            </a>
                          </div>
                        );
                      })
                    ) : (
                      <div className="search-empty">Sin vídeos encontrados en YouTube.</div>
                    )}
                  </div>
                )}
              </>
            )}
          </>
        )}

        {selectedTrack && (
          <div className="selected-card">
            {selectedTrack.coverUrl ? (
              <img src={selectedTrack.coverUrl} alt={selectedTrack.album} />
            ) : (
              <div
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: 7,
                  background: '#20232a',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: 'var(--text-muted)',
                }}
              >
                <Disc3 size={18} />
              </div>
            )}
            <div className="track-meta">
              <div className="track-title">{selectedTrack.title}</div>
              <div className="track-artist">
                {selectedTrack.artist}
                {selectedTrack.releaseYear
                  ? `${selectedTrack.artist ? ' · ' : ''}${selectedTrack.releaseYear}`
                  : ''}
              </div>
            </div>
          </div>
        )}

        <input
          ref={fileInputRef}
          type="file"
          accept="audio/*"
          style={{ display: 'none' }}
          onChange={handleFileChange}
        />
        {localAudio ? (
          <>
            <div className="selected-card" style={{ gridTemplateColumns: 'minmax(0, 1fr) auto', padding: '7px 9px' }}>
              <div className="track-meta">
                <div className="track-title" style={{ fontSize: 11.5 }}>{localAudio.name}</div>
                <div className="track-artist">
                  Audio completo · {formatOffset(localAudio.durationSec, true)}
                </div>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                style={{ padding: '4px 6px' }}
                onClick={onClearLocalAudio}
                title="Quitar audio local y volver a la preview"
              >
                <X size={12} />
              </button>
            </div>
            <AudioMomentSelector
              audioUrl={localAudio.url}
              durationSec={localAudio.durationSec}
              startOffset={audioStartOffset}
              maxStartOffset={maxAudioStartOffset}
              playDuration={playDuration}
              isTurntablePlaying={isPlaying}
              onStartOffsetChange={onAudioStartOffsetChange}
              onPauseTurntable={onPauseTurntable}
              onPreviewOnTurntable={onPreviewOnTurntable}
            />
          </>
        ) : (
          <button
            type="button"
            className="btn btn-sm"
            style={{ justifyContent: 'flex-start', color: 'var(--text-muted)' }}
            disabled={uploadingAudio}
            onClick={() => fileInputRef.current?.click()}
          >
            {uploadingAudio ? <Loader2 size={12} /> : <Upload size={12} />}
            {uploadingAudio ? 'Analizando audio...' : 'Cargar audio completo (MP3 / WAV / M4A)'}
          </button>
        )}
        {uploadError && <div className="error-msg">{uploadError}</div>}

        <div className="yt-panel">
          <div className="yt-panel-header">
            <span className="yt-panel-title">
              <Youtube size={13} /> Audio desde YouTube
            </span>
            {!youtubeStatus.available && <span className="badge">No disponible</span>}
          </div>

          {selectedTrack && selectedTrack.source !== 'local' && youtubeStatus.available && (
            <div className="yt-matches">
              <div className="yt-matches-header">
                <span>Vídeos en YouTube para esta canción</span>
                {ytTrackLoading && (
                  <Loader2 size={11} style={{ animation: 'spin 1s linear infinite' }} />
                )}
              </div>
              {ytTrackError && <div className="error-msg">{ytTrackError}</div>}
              {!ytTrackLoading && ytTrackVideos.length > 0 && (
                <div className="yt-matches-list">
                  {ytTrackVideos.map((v) => {
                    const isBusy = ytLoading === `video:${v.id}`;
                    const isActive = ytLoadedUrl === v.url;
                    return (
                      <div key={v.id} className={`yt-video-item compact ${isActive ? 'active' : ''}`}>
                        <button
                          type="button"
                          className="yt-video-pick"
                          disabled={ytLoading !== null}
                          onClick={() => void handleSelectYoutubeVideo(v, true)}
                          title={`Usar audio de "${v.title}"`}
                        >
                          <div className="yt-thumb-wrap sm">
                            <img
                              className="yt-thumb"
                              src={proxiedImageUrl(v.thumbnailUrl)}
                              alt={v.title}
                              loading="lazy"
                            />
                            {v.durationSec ? (
                              <span className="yt-dur-badge">
                                {formatOffset(v.durationSec, true)}
                              </span>
                            ) : null}
                          </div>
                          <div className="track-meta">
                            <div className="track-title" style={{ fontSize: 11 }}>{v.title}</div>
                            <div className="track-artist" style={{ fontSize: 10 }}>
                              {isBusy ? 'Extrayendo audio...' : v.channel}
                            </div>
                          </div>
                          {isBusy && (
                            <Loader2 size={12} style={{ animation: 'spin 1s linear infinite', flexShrink: 0 }} />
                          )}
                        </button>
                        <a
                          className="yt-ext-link"
                          href={v.url}
                          target="_blank"
                          rel="noreferrer"
                          title="Abrir vídeo en YouTube"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <ExternalLink size={11} />
                        </a>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <form className="yt-form" onSubmit={handleYoutubeSubmit}>
            <input
              type="text"
              className="text-input"
              placeholder="URL de YouTube o búsqueda..."
              value={ytInput}
              onChange={(e) => setYtInput(e.target.value)}
              disabled={!youtubeStatus.available}
              aria-label="URL de YouTube o búsqueda"
            />
            <div className="yt-range-row">
              <label className="yt-time-field">
                <span>Inicio</span>
                <input
                  type="text"
                  inputMode="numeric"
                  className="text-input"
                  placeholder="0:00"
                  value={ytStart}
                  onChange={(e) => setYtStart(e.target.value)}
                  disabled={!youtubeStatus.available}
                />
              </label>
              <label className="yt-time-field">
                <span>Fin</span>
                <input
                  type="text"
                  inputMode="numeric"
                  className="text-input"
                  placeholder="entera"
                  value={ytEnd}
                  onChange={(e) => setYtEnd(e.target.value)}
                  disabled={!youtubeStatus.available}
                />
              </label>
              <button
                type="submit"
                className="btn btn-sm yt-submit"
                disabled={!ytInput.trim() || ytLoading !== null || !youtubeStatus.available}
              >
                {ytLoading === 'form' ? (
                  <Loader2 size={12} style={{ animation: 'spin 1s linear infinite' }} />
                ) : (
                  <Download size={12} />
                )}
                {ytLoading === 'form' ? 'Extrayendo...' : 'Extraer audio'}
              </button>
            </div>
          </form>

          {ytLoading && (
            <div className="yt-hint">Descargando y convirtiendo el audio. Puede tardar unos segundos...</div>
          )}
          {!youtubeStatus.available && (
            <div className="yt-hint">
              {youtubeStatus.error ||
                'No se detectó yt-dlp / ffmpeg en el servidor. Instálalos para extraer audio de YouTube.'}
            </div>
          )}
          {ytError && <div className="error-msg">{ytError}</div>}
        </div>
      </div>

      {/* 2. Vinyl customization */}
      <div className="section">
        <div className="section-header">
          <span className="section-title">2. Vinilo</span>
          {sourceBadge()}
        </div>

        {vinylConfig.pressingNote && (
          <div className="pressing-note">
            {vinylConfig.pressingNote}{' '}
            {vinylConfig.releaseUrl && (
              <a href={vinylConfig.releaseUrl} target="_blank" rel="noreferrer">
                <ExternalLink size={10} style={{ verticalAlign: 'middle' }} />
              </a>
            )}
          </div>
        )}

        {detectedVariants.length > 0 && (
          <div className="field-group">
            <span className="field-label">Ediciones detectadas ({detectedVariants.length})</span>
            <div className="variant-row">
              {detectedVariants.map((v, i) => {
                const isActive =
                  vinylConfig.pressingNote === v.label &&
                  vinylConfig.pattern === v.pattern &&
                  vinylConfig.primaryColor === v.colors[0];
                return (
                  <button
                    key={`${v.source}-${i}-${v.label}-${v.colors[0]}`}
                    type="button"
                    className={`variant-chip ${isActive ? 'active' : ''}`}
                    onClick={() => onApplyVariant(v)}
                    title={v.label}
                  >
                    {v.photoUrl ? (
                      <img
                        src={proxiedImageUrl(v.photoUrl)}
                        alt={v.label}
                        className="variant-thumb"
                      />
                    ) : (
                      <span
                        className="variant-dot"
                        style={{
                          background: `linear-gradient(135deg, ${v.colors[0]} 55%, ${v.colors[1] || v.colors[0]} 55%)`,
                        }}
                      />
                    )}
                    <span
                      style={{
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        maxWidth: 165,
                      }}
                    >
                      {v.label}
                    </span>
                    {v.releaseUrl && (
                      <a
                        href={v.releaseUrl}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        style={{ color: 'var(--text-muted)', display: 'inline-flex' }}
                        title="Ver en Discogs"
                      >
                        <ExternalLink size={10} />
                      </a>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="field-group">
          <span className="field-label">
            <span>Centro del vinilo</span>
            {sceneConfig.centerLabelMode === 'real' && !vinylConfig.fullPhotoUrl && selectedTrack && (
              <span className="field-value">(usando portada)</span>
            )}
          </span>
          <div className="seg-row">
            {(
              [
                ['real', 'Real'],
                ['cover', 'Portada'],
                ['black', 'Negro'],
                ['white', 'Blanco'],
              ] as Array<[CenterLabelMode, string]>
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                className={`seg-btn ${sceneConfig.centerLabelMode === val ? 'active' : ''}`}
                onClick={() => onSceneConfigChange({ centerLabelMode: val })}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {vinylConfig.fullPhotoUrl && (
          <div className="field-group">
            <span className="field-label">Foto de Discogs</span>
            <div className="seg-row">
              <button
                type="button"
                className={`seg-btn ${vinylConfig.photoKind !== 'label' ? 'active' : ''}`}
                onClick={() => onToggleDiscPhotoKind('disc')}
              >
                Disco completo
              </button>
              <button
                type="button"
                className={`seg-btn ${vinylConfig.photoKind === 'label' ? 'active' : ''}`}
                onClick={() => onToggleDiscPhotoKind('label')}
              >
                Solo galleta
              </button>
            </div>
          </div>
        )}

        <div className="pill-grid">
          {PATTERN_OPTIONS.map((p) => {
            const isPhotoDisabled = p.id === 'photo' && !vinylConfig.fullPhotoUrl;
            return (
              <button
                key={p.id}
                type="button"
                className={`pattern-btn ${vinylConfig.pattern === p.id ? 'active' : ''}`}
                disabled={isPhotoDisabled}
                style={isPhotoDisabled ? { opacity: 0.45, cursor: 'not-allowed' } : undefined}
                title={
                  isPhotoDisabled
                    ? 'Disponible cuando Discogs tiene foto del disco'
                    : undefined
                }
                onClick={() => {
                  if (p.id === 'photo' && vinylConfig.photoKind === 'label') {
                    onToggleDiscPhotoKind('disc');
                    return;
                  }
                  onVinylConfigChange({
                    pattern: p.id,
                    translucent: p.id === 'translucent',
                    source: 'manual',
                  });
                }}
              >
                {p.label}
              </button>
            );
          })}
        </div>

        <div className="color-row">
          <label className="color-swatch">
            Base
            <input
              type="color"
              value={vinylConfig.primaryColor}
              onChange={(e) => onVinylConfigChange({ primaryColor: e.target.value, source: 'manual' })}
            />
          </label>
          <label className="color-swatch">
            Secundario
            <input
              type="color"
              value={vinylConfig.secondaryColor}
              onChange={(e) => onVinylConfigChange({ secondaryColor: e.target.value, source: 'manual' })}
            />
          </label>
          <label className="color-swatch">
            Acento
            <input
              type="color"
              value={vinylConfig.accentColor}
              onChange={(e) => onVinylConfigChange({ accentColor: e.target.value, source: 'manual' })}
            />
          </label>
        </div>

        <div style={{ display: 'flex', gap: 6 }}>
          <button type="button" className="btn btn-sm" style={{ flex: 1 }} onClick={onRestoreCoverPalette}>
            <Sparkles size={12} /> Paleta portada
          </button>
          <button
            type="button"
            className="btn btn-sm"
            style={{ flex: 1 }}
            onClick={() => onVinylConfigChange({ seed: Math.floor(Math.random() * 100000) })}
          >
            <RefreshCw size={12} /> Variación
          </button>
        </div>

        <form onSubmit={handleDiscogsSubmit} style={{ display: 'flex', gap: 6 }}>
          <input
            type="text"
            className="text-input"
            style={{ fontSize: 11.5, padding: '6px 9px' }}
            placeholder="URL o ID de Discogs (opcional)"
            value={discogsUrl}
            onChange={(e) => setDiscogsUrl(e.target.value)}
          />
          <button type="submit" className="btn btn-sm" disabled={checkingDiscogs || !discogsUrl.trim()}>
            <Disc3 size={12} />
          </button>
        </form>

        {!discogsConfigured && (
          <>
            <button
              type="button"
              className="btn btn-sm"
              style={{ justifyContent: 'flex-start', color: 'var(--text-muted)' }}
              onClick={() => setShowTokenForm((v) => !v)}
            >
              <KeyRound size={12} /> Conectar Discogs gratis (más vinilos reales)
            </button>
            {showTokenForm && (
              <form className="token-box" onSubmit={handleTokenSubmit}>
                <div className="token-help">
                  Crea un token personal en{' '}
                  <a href="https://www.discogs.com/settings/developers" target="_blank" rel="noreferrer">
                    discogs.com/settings/developers
                  </a>{' '}
                  para consultar todas las ediciones en vinilo de cada álbum.
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    type="password"
                    className="text-input"
                    style={{ fontSize: 11.5, padding: '6px 9px' }}
                    placeholder="Personal access token"
                    value={tokenInput}
                    onChange={(e) => setTokenInput(e.target.value)}
                    autoComplete="off"
                  />
                  <button type="submit" className="btn btn-sm" disabled={savingToken || !tokenInput.trim()}>
                    {savingToken ? <Loader2 size={12} /> : 'Guardar'}
                  </button>
                </div>
                {tokenError && <div className="error-msg">{tokenError}</div>}
              </form>
            )}
          </>
        )}

        {!tavilyConfigured && (
          <>
            <button
              type="button"
              className="btn btn-sm"
              style={{ justifyContent: 'flex-start', color: 'var(--text-muted)' }}
              onClick={() => setShowTavilyForm((v) => !v)}
            >
              <Globe size={12} /> Conectar búsqueda web gratis (Tavily · 1000/mes)
            </button>
            {showTavilyForm && (
              <form className="token-box" onSubmit={handleTavilySubmit}>
                <div className="token-help">
                  Crea una API key gratis sin tarjeta en{' '}
                  <a href="https://app.tavily.com/home" target="_blank" rel="noreferrer">
                    app.tavily.com
                  </a>{' '}
                  para buscar colores de vinilo en tiendas cuando Discogs no lo especifica.
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    type="password"
                    className="text-input"
                    style={{ fontSize: 11.5, padding: '6px 9px' }}
                    placeholder="tvly-..."
                    value={tavilyInput}
                    onChange={(e) => setTavilyInput(e.target.value)}
                    autoComplete="off"
                  />
                  <button type="submit" className="btn btn-sm" disabled={savingTavily || !tavilyInput.trim()}>
                    {savingTavily ? <Loader2 size={12} /> : 'Guardar'}
                  </button>
                </div>
                {tavilyError && <div className="error-msg">{tavilyError}</div>}
              </form>
            )}
          </>
        )}
      </div>

      {/* 3. Scene controls */}
      <div className="section">
        <div className="section-header">
          <span className="section-title">3. Escena</span>
        </div>

        <div className="field-group">
          <span className="field-label">Manos</span>
          <div className="seg-row">
            {(
              [
                ['natural', 'Natural'],
                ['white-gloves', 'Guante blanco'],
                ['black-gloves', 'Guante negro'],
              ] as Array<[HandStyle, string]>
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                className={`seg-btn ${sceneConfig.handStyle === val ? 'active' : ''}`}
                onClick={() => onSceneConfigChange({ handStyle: val })}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <div className="field-group">
            <span className="field-label">Entorno</span>
            <div className="seg-row">
              {(
                [
                  ['desk', 'Escritorio'],
                  ['studio', 'Estudio'],
                ] as Array<[EnvironmentStyle, string]>
              ).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  className={`seg-btn ${sceneConfig.environment === val ? 'active' : ''}`}
                  onClick={() => onSceneConfigChange({ environment: val })}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="field-group">
            <span className="field-label">Tapa</span>
            <div className="seg-row">
              <button
                type="button"
                className={`seg-btn ${sceneConfig.dustCoverOpen ? 'active' : ''}`}
                onClick={() => onSceneConfigChange({ dustCoverOpen: true })}
              >
                Abierta
              </button>
              <button
                type="button"
                className={`seg-btn ${!sceneConfig.dustCoverOpen ? 'active' : ''}`}
                onClick={() => onSceneConfigChange({ dustCoverOpen: false })}
              >
                Sin tapa
              </button>
            </div>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <div className="field-group">
            <span className="field-label">Cámara</span>
            <div className="seg-row">
              {(
                [
                  ['dynamic', 'Dinámica'],
                  ['fixed', 'Fija'],
                ] as Array<[CameraMode, string]>
              ).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  className={`seg-btn ${sceneConfig.cameraMode === val ? 'active' : ''}`}
                  onClick={() => onSceneConfigChange({ cameraMode: val })}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="field-group">
            <span className="field-label">Rótulo tema</span>
            <div className="seg-row">
              <button
                type="button"
                className={`seg-btn ${!sceneConfig.showCaption ? 'active' : ''}`}
                onClick={() => onSceneConfigChange({ showCaption: false })}
              >
                Off
              </button>
              <button
                type="button"
                className={`seg-btn ${sceneConfig.showCaption ? 'active' : ''}`}
                onClick={() => onSceneConfigChange({ showCaption: true })}
              >
                On
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* 4. Export MP4 */}
      <div className="section">
        <div className="section-header">
          <span className="section-title">4. Exportar para X</span>
          <span className="badge">H.264 · 30fps</span>
        </div>

        <div className="field-group">
          <span className="field-label">Formato</span>
          <div className="seg-row">
            {(
              [
                ['square', '1:1 · 1080×1080'],
                ['portrait', '4:5 · 1080×1350'],
              ] as Array<[AspectPreset, string]>
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                className={`seg-btn ${sceneConfig.aspect === val ? 'active' : ''}`}
                onClick={() => onSceneConfigChange({ aspect: val })}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="field-group">
          <span className="field-label">
            <span>Duración de la música</span>
            <span className="field-value">{formatDuration(Math.min(playDuration, maxPlayDuration))}</span>
          </span>
          <input
            type="range"
            min={6}
            max={maxPlayDuration}
            step={1}
            value={Math.min(playDuration, maxPlayDuration)}
            onChange={(e) => onPlayDurationChange(Number(e.target.value))}
          />
          <div className="chip-row">
            {DURATION_PRESETS.filter((p) => p.sec < maxPlayDuration).map((p) => (
              <button
                key={p.sec}
                type="button"
                className={`quick-chip ${playDuration === p.sec ? 'active' : ''}`}
                onClick={() => onPlayDurationChange(p.sec)}
              >
                {p.label}
              </button>
            ))}
            <button
              type="button"
              className={`quick-chip ${playDuration === maxPlayDuration && audioStartOffset === 0 ? 'active' : ''}`}
              onClick={() => {
                onPlayDurationChange(maxPlayDuration);
                onAudioStartOffsetChange(0);
              }}
              title={`Usar todo el audio (${formatDuration(maxPlayDuration)})`}
            >
              Entera · {formatDuration(maxPlayDuration)}
            </button>
          </div>
        </div>

        <div className="field-group">
          <span className="field-label">
            <span>Inicio del audio</span>
            <span className="field-value">
              {formatOffset(audioStartOffset, showOffsetMinutes)} / máx{' '}
              {formatOffset(maxAudioStartOffset, showOffsetMinutes)}
            </span>
          </span>
          <input
            type="range"
            min={0}
            max={maxAudioStartOffset}
            step={1}
            value={Math.min(audioStartOffset, maxAudioStartOffset)}
            onChange={(e) => onAudioStartOffsetChange(Number(e.target.value))}
            disabled={maxAudioStartOffset <= 0}
          />
        </div>

        {totalDuration > 140 && (
          <div className="yt-hint">
            Vídeo de {formatDuration(totalDuration)} (&gt; 2:20): supera el límite estándar de X y el
            render tardará más.
          </div>
        )}

        {!isExporting ? (
          <button type="button" className="btn btn-primary" onClick={onExport}>
            <Video size={15} /> Exportar MP4
          </button>
        ) : (
          <div className="progress-box">
            <div className="progress-msg">
              <span>{exportProgress.message}</span>
              <span style={{ fontFamily: 'var(--font-mono)' }}>{progressPct}%</span>
            </div>
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${progressPct}%` }} />
            </div>
            <button type="button" className="btn btn-sm" onClick={onCancelExport}>
              Cancelar
            </button>
          </div>
        )}

        {exportProgress.status === 'error' && (
          <div className="error-msg">{exportProgress.message}</div>
        )}

        {exportProgress.status === 'done' && exportProgress.url && (
          <div className="export-preview">
            <video src={exportProgress.url} controls playsInline />
            <a
              href={`${exportProgress.url}?download=1`}
              download={exportProgress.filename || 'vinyl-share.mp4'}
              className="btn btn-primary"
              style={{ textDecoration: 'none' }}
            >
              <Download size={14} /> Descargar MP4
              {exportProgress.sizeBytes
                ? ` (${(exportProgress.sizeBytes / 1024 / 1024).toFixed(1)} MB)`
                : ''}
            </a>
          </div>
        )}
      </div>
    </aside>
  );
};

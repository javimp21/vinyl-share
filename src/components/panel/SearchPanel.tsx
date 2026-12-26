import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronRight, FileAudio, Play, Search, User, X, Youtube } from 'lucide-react';
import type { AlbumResult, ArtistResult, SearchBrowseView, TrackResult, VinylPattern } from '../../types';
import { searchSongVideos, type SongVideo } from '../../lib/youtube';
import { VideoRows } from '../VideoRows';
import { DiscButton, Spinner } from './controls';

export interface QuickPick {
  query: string;
  title: string;
  artist: string;
  pattern: VinylPattern;
  colors: [string, string, string];
}

// One tap away from seeing what the app does
export const QUICK_PICKS: QuickPick[] = [
  { query: 'Daft Punk One More Time', title: 'One More Time', artist: 'Daft Punk', pattern: 'swirl', colors: ['#141318', '#c0392f', '#d9a441'] },
  { query: 'Tame Impala The Less I Know The Better', title: 'The Less I Know…', artist: 'Tame Impala', pattern: 'marble', colors: ['#8a4a8c', '#e0563b', '#3c3f8f'] },
  { query: 'Rosalía MALAMENTE', title: 'Malamente', artist: 'Rosalía', pattern: 'splatter', colors: ['#cfe3ee', '#d8372f', '#e3b23c'] },
  { query: 'Kendrick Lamar HUMBLE', title: 'HUMBLE.', artist: 'Kendrick Lamar', pattern: 'solid', colors: ['#c4252b', '#7d1217', '#f0e6dc'] },
];

type Filter = 'all' | 'tracks' | 'artists' | 'albums' | 'youtube';

interface SearchPanelProps {
  query: string;
  onQueryChange: (q: string) => void;
  onSubmit: () => void;
  onFocus: () => void;
  searching: boolean;
  hasSearched: boolean;
  error: string | null;
  results: TrackResult[];
  artists: ArtistResult[];
  albums: AlbumResult[];
  browseView: SearchBrowseView;
  onOpenArtist: (artist: ArtistResult) => void;
  onOpenAlbum: (album: AlbumResult, fromArtist?: ArtistResult) => void;
  onBrowseBack: () => void;
  selectedTrackId?: string;
  onSelectTrack: (track: TrackResult, queue?: TrackResult[], queueIndex?: number) => void;
  onSelectVideo: (video: SongVideo) => void;
  onQuickPick: (pick: QuickPick) => void;
  busyPick: string | null;
  pickError: string | null;
  onUpload: (file: File) => void;
  uploading: boolean;
  uploadError: string | null;
  /** Shown once there is a song to go back to, or when the panel covers the stage. */
  onClose?: () => void;
  welcome: boolean;
}

function formatDuration(ms?: number): string {
  if (!ms || ms <= 0) return '';
  const total = Math.round(ms / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

const RECORD_TYPES: Record<AlbumResult['recordType'], string> = { album: 'Álbum', ep: 'EP', single: 'Single' };

// Deezer serves any size: rows only need a small one
const thumb = (url: string) => url.replace(/\/1000x1000-/, '/250x250-');

const joinMeta = (parts: Array<string | number | null | undefined | false>) =>
  parts.filter(Boolean).join(' · ');

const TrackRow: React.FC<{ track: TrackResult; selected: boolean; onClick: () => void }> = ({
  track,
  selected,
  onClick,
}) => (
  <button type="button" className="row" aria-current={selected || undefined} onClick={onClick}>
    <img src={thumb(track.coverUrl)} alt="" loading="lazy" />
    <span className="row-text">
      <b>{track.title}</b>
      <small>{joinMeta([track.artist, track.album])}</small>
    </span>
  </button>
);

const ArtistRow: React.FC<{ artist: ArtistResult; onClick: () => void }> = ({ artist, onClick }) => (
  <button type="button" className="row" onClick={onClick}>
    {artist.imageUrl ? (
      <img className="round" src={artist.imageUrl} alt="" loading="lazy" />
    ) : (
      <span className="row-icon round">
        <User size={18} />
      </span>
    )}
    <span className="row-text">
      <b>{artist.name}</b>
      <small>{joinMeta(['Artista', artist.genre])}</small>
    </span>
    <ChevronRight size={18} aria-hidden="true" />
  </button>
);

const AlbumRow: React.FC<{ album: AlbumResult; showArtist?: boolean; onClick: () => void }> = ({
  album,
  showArtist = true,
  onClick,
}) => (
  <button type="button" className="row" onClick={onClick}>
    <img src={thumb(album.coverUrl)} alt="" loading="lazy" />
    <span className="row-text">
      <b>{album.title}</b>
      <small>
        {joinMeta([
          RECORD_TYPES[album.recordType],
          showArtist && album.artist,
          album.releaseYear,
          album.trackCount && album.trackCount > 1 && `${album.trackCount} temas`,
        ])}
      </small>
    </span>
    <ChevronRight size={18} aria-hidden="true" />
  </button>
);

/** For what the music catalogue does not have. It waits for a tap: there are 100 searches a day for the whole site */
const YoutubeSearch: React.FC<{ query: string; auto?: boolean; onPick: (video: SongVideo) => void }> = ({
  query,
  auto = false,
  onPick,
}) => {
  const [videos, setVideos] = useState<SongVideo[]>([]);
  const [status, setStatus] = useState<'idle' | 'searching' | 'done' | 'failed'>('idle');
  const triggeredRef = useRef(false);

  const search = () => {
    setStatus('searching');
    searchSongVideos(query).then(
      (found) => {
        setVideos(found);
        setStatus('done');
      },
      () => setStatus('failed'),
    );
  };

  useEffect(() => {
    if (auto && !triggeredRef.current && query.trim()) {
      triggeredRef.current = true;
      search();
    }
  });

  if (status === 'done' && videos.length) {
    return (
      <>
        <h3 className="group-title">En YouTube</h3>
        <VideoRows videos={videos} onPick={onPick} />
      </>
    );
  }
  if (status === 'done') return <p className="empty">En YouTube tampoco hay nada. Prueba con otras palabras.</p>;
  if (status === 'failed') return <p className="error">Ahora mismo no puedo buscar en YouTube. Prueba más tarde.</p>;
  return (
    <button type="button" className="btn btn-quiet" disabled={status === 'searching'} onClick={search}>
      {status === 'searching' ? <Spinner size={18} /> : <Youtube size={18} aria-hidden="true" />}
      Buscar en YouTube
    </button>
  );
};

export const SearchPanel: React.FC<SearchPanelProps> = (props) => {
  const {
    query,
    onQueryChange,
    onSubmit,
    onFocus,
    searching,
    hasSearched,
    error,
    results,
    artists,
    albums,
    browseView,
    onOpenArtist,
    onOpenAlbum,
    onBrowseBack,
    selectedTrackId,
    onSelectTrack,
    onSelectVideo,
    onQuickPick,
    busyPick,
    pickError,
    onUpload,
    uploading,
    uploadError,
    onClose,
    welcome,
  } = props;
  const [filter, setFilter] = useState<Filter>('all');
  const fileRef = useRef<HTMLInputElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const hasResults = results.length > 0 || artists.length > 0 || albums.length > 0;
  const idle = browseView.kind === 'search' && !hasResults && !hasSearched && !searching;

  const topArtists = artists.filter((a) => a.strongMatch).slice(0, 2);
  const topAlbums = albums.filter((a) => a.strongMatch).slice(0, 2);
  const shown = {
    artists: filter === 'all' ? topArtists : filter === 'artists' ? artists : [],
    albums: filter === 'all' ? topAlbums : filter === 'albums' ? albums : [],
    tracks: filter === 'all' || filter === 'tracks' ? results : [],
  };
  const shownCount = shown.artists.length + shown.albums.length + shown.tracks.length;

  return (
    <div className="search">
      {welcome && (
        <div className="welcome">
          <h1>Pon un disco</h1>
          <p>Busca una canción y suena entera en el tocadiscos.</p>
        </div>
      )}

      <form
        className="search-bar"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          inputRef.current?.blur();
          onSubmit();
        }}
      >
        <div
          className="search-field"
          onClick={(e) => {
            if ((e.target as HTMLElement).closest('button')) return;
            inputRef.current?.focus();
          }}
        >
          {searching ? <Spinner size={20} /> : <Search size={20} aria-hidden="true" />}
          <input
            ref={inputRef}
            type="search"
            enterKeyHint="search"
            autoComplete="off"
            placeholder="Canción, artista o álbum"
            aria-label="Buscar canción, artista o álbum"
            value={query}
            onFocus={onFocus}
            onChange={(e) => {
              setFilter('all');
              onQueryChange(e.target.value);
            }}
          />
          {query.length > 0 && (
            <button
              type="button"
              className="search-clear"
              aria-label="Borrar búsqueda"
              onClick={() => {
                setFilter('all');
                onQueryChange('');
                inputRef.current?.focus();
              }}
            >
              <X size={16} aria-hidden="true" />
            </button>
          )}
        </div>
        {onClose && (
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Cerrar el buscador">
            <X size={20} />
          </button>
        )}
      </form>

      <div className="search-body">
        {idle && (
          <>
            <h2 className="group-title">Prueba con una de estas</h2>
            <div className="discs discs-picks">
              {QUICK_PICKS.map((p) => (
                <DiscButton
                  key={p.query}
                  look={{
                    pattern: p.pattern,
                    primaryColor: p.colors[0],
                    secondaryColor: p.colors[1],
                    accentColor: p.colors[2],
                    translucent: false,
                    seed: 7,
                  }}
                  name={p.title}
                  detail={p.artist}
                  busy={busyPick === p.query}
                  onClick={() => onQuickPick(p)}
                />
              ))}
            </div>
            {pickError && <p className="error">{pickError}</p>}
          </>
        )}

        {browseView.kind === 'search' && error && <p className="error">{error}</p>}

        {browseView.kind === 'search' && hasSearched && !searching && !error && !hasResults && (
          <p className="empty">
            No está en el catálogo. Búscala en YouTube.
          </p>
        )}

        {browseView.kind === 'search' && hasResults && (
          <>
            <div className="chips" role="radiogroup" aria-label="Filtrar resultados">
              {(
                [
                  ['all', 'Todo'],
                  ['tracks', 'Canciones'],
                  ['artists', 'Artistas'],
                  ['albums', 'Álbumes'],
                  ['youtube', 'YouTube'],
                ] as Array<[Filter, string]>
              ).map(([val, text]) => (
                <button key={val} type="button" role="radio" aria-checked={filter === val} onClick={() => setFilter(val)}>
                  {text}
                </button>
              ))}
            </div>
            {filter === 'youtube' ? (
              <YoutubeSearch key={`yt-${query.trim()}`} query={query.trim()} auto onPick={onSelectVideo} />
            ) : (
              <div className="rows">
                {shown.artists.map((a) => (
                  <ArtistRow key={a.id} artist={a} onClick={() => onOpenArtist(a)} />
                ))}
                {shown.albums.map((a) => (
                  <AlbumRow key={a.id} album={a} onClick={() => onOpenAlbum(a)} />
                ))}
                {shown.tracks.map((t) => (
                  <TrackRow key={t.id} track={t} selected={t.id === selectedTrackId} onClick={() => onSelectTrack(t)} />
                ))}
                {shownCount === 0 && <p className="empty">Nada en esta categoría. Mira en «Todo».</p>}
              </div>
            )}
          </>
        )}

        {browseView.kind === 'search' && hasSearched && !searching && !hasResults && (
          <YoutubeSearch key={query.trim()} query={query.trim()} onPick={onSelectVideo} />
        )}

        {browseView.kind !== 'search' && (
          <>
            <button type="button" className="back" onClick={onBrowseBack}>
              <ArrowLeft size={18} aria-hidden="true" />
              {browseView.kind === 'album' && browseView.fromArtist ? browseView.fromArtist.name : 'Resultados'}
            </button>
            <div className="browse-head">
              {browseView.kind === 'album' ? (
                <img src={thumb(browseView.album.coverUrl)} alt="" />
              ) : browseView.artist.imageUrl ? (
                <img className="round" src={browseView.artist.imageUrl} alt="" />
              ) : (
                <span className="row-icon round">
                  <User size={24} />
                </span>
              )}
              <div>
                <h2>{browseView.kind === 'album' ? browseView.album.title : browseView.artist.name}</h2>
                <small>
                  {browseView.kind === 'album'
                    ? joinMeta([browseView.album.artist, browseView.album.releaseYear])
                    : browseView.artist.genre || 'Artista'}
                </small>
              </div>
            </div>
            {browseView.loading && (
              <p className="empty">
                <Spinner /> {browseView.kind === 'album' ? 'Cargando canciones' : 'Cargando discografía'}
              </p>
            )}
            {browseView.error && <p className="error">{browseView.error}</p>}
          </>
        )}

        {browseView.kind === 'artist' && !browseView.loading && !browseView.error && (
          <div className="rows">
            {browseView.albums.length > 0 && <h3 className="group-title">Álbumes</h3>}
            {browseView.albums.map((a) => (
              <AlbumRow key={a.id} album={a} showArtist={false} onClick={() => onOpenAlbum(a, browseView.artist)} />
            ))}
            {browseView.singles.length > 0 && <h3 className="group-title">Singles y EP</h3>}
            {browseView.singles.map((a) => (
              <AlbumRow key={a.id} album={a} showArtist={false} onClick={() => onOpenAlbum(a, browseView.artist)} />
            ))}
            {browseView.albums.length + browseView.singles.length === 0 && (
              <p className="empty">No hay discos disponibles de este artista.</p>
            )}
          </div>
        )}

        {browseView.kind === 'album' && !browseView.loading && !browseView.error && (
          <div className="rows">
            {browseView.tracks.length > 1 && (
              <button
                type="button"
                className="btn btn-solid album-play"
                onClick={() => onSelectTrack(browseView.tracks[0], browseView.tracks, 0)}
              >
                <Play size={18} fill="currentColor" strokeWidth={0} aria-hidden="true" />
                Poner álbum entero
              </button>
            )}
            {browseView.tracks.map((t, i) => (
              <button
                key={t.id}
                type="button"
                className="row row-track"
                aria-current={t.id === selectedTrackId || undefined}
                onClick={() => onSelectTrack(t, browseView.tracks, i)}
              >
                <span className="row-num">{t.trackNumber ?? i + 1}</span>
                <span className="row-text">
                  <b>{t.title}</b>
                </span>
                <small>{formatDuration(t.durationMs)}</small>
              </button>
            ))}
            {browseView.tracks.length === 0 && <p className="empty">Este disco no tiene canciones con audio.</p>}
          </div>
        )}
      </div>

      <input
        ref={fileRef}
        type="file"
        accept="audio/*"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) onUpload(file);
        }}
      />
      <button type="button" className="btn btn-quiet" disabled={uploading} onClick={() => fileRef.current?.click()}>
        {uploading ? <Spinner size={18} /> : <FileAudio size={18} aria-hidden="true" />}
        {uploading ? 'Leyendo el archivo' : 'Usar un archivo de audio'}
      </button>
      {uploadError && <p className="error">{uploadError}</p>}
    </div>
  );
};

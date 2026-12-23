import React, { useRef } from 'react';
import { FileAudio, X } from 'lucide-react';
import type { AspectPreset, SceneConfig } from '../../types';
import { formatClock } from '../../lib/clock';
import { MIN_PLAY_DURATION } from '../../lib/timeline';
import { AudioMomentSelector } from '../AudioMomentSelector';
import { Slider, Spinner, Switch } from './controls';
import { YoutubeFinder, YoutubeForm, YoutubeResults, type YoutubeProps } from './youtube';

export interface VideoTabProps {
  sceneConfig: SceneConfig;
  onSceneConfigChange: (patch: Partial<SceneConfig>) => void;
  playDuration: number;
  maxPlayDuration: number;
  onPlayDurationChange: (sec: number) => void;
  totalDuration: number;
  audioStartOffset: number;
  maxAudioStartOffset: number;
  onAudioStartOffsetChange: (sec: number) => void;
  localAudio: { url: string; name: string; durationSec: number; fromYoutube?: boolean } | null;
  isPlaying: boolean;
  onPauseTurntable: () => void;
  onPreviewOnTurntable: () => void;
  onUpload: (file: File) => void;
  onClearLocalAudio: () => void;
  uploading: boolean;
  uploadError: string | null;
  youtube: YoutubeProps;
  /** Search for the record on the deck. Empty when there is nothing to look up. */
  youtubeQuery: string;
}

const DURATION_PRESETS: Array<[number, string]> = [
  [15, '15 s'],
  [30, '30 s'],
  [60, '1:00'],
  [140, '2:20'],
];

const formatLength = (sec: number) => (sec < 60 ? `${Math.round(sec)} s` : formatClock(Math.round(sec)));

export const VideoTab: React.FC<VideoTabProps> = ({
  sceneConfig,
  onSceneConfigChange,
  playDuration,
  maxPlayDuration,
  onPlayDurationChange,
  totalDuration,
  audioStartOffset,
  maxAudioStartOffset,
  onAudioStartOffsetChange,
  localAudio,
  isPlaying,
  onPauseTurntable,
  onPreviewOnTurntable,
  onUpload,
  onClearLocalAudio,
  uploading,
  uploadError,
  youtube,
  youtubeQuery,
}) => {
  const fileRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <section className="field">
        <span className="field-label" id="format-label">
          Formato
        </span>
        <div className="formats" role="radiogroup" aria-labelledby="format-label">
          {(
            [
              ['square', 'Cuadrado', '1:1'],
              ['portrait', 'Vertical', '4:5'],
            ] as Array<[AspectPreset, string, string]>
          ).map(([val, name, ratio]) => (
            <button
              key={val}
              type="button"
              role="radio"
              aria-checked={sceneConfig.aspect === val}
              onClick={() => onSceneConfigChange({ aspect: val })}
            >
              <i className={val} aria-hidden="true" />
              <span>
                {name} <small>{ratio}</small>
              </span>
            </button>
          ))}
        </div>
      </section>

      <div className="switches">
        <Switch
          label="Canción y artista en el vídeo"
          checked={sceneConfig.showCaption}
          onChange={(showCaption) => onSceneConfigChange({ showCaption })}
        />
      </div>

      <section className="field">
        <Slider
          label="Música"
          value={playDuration}
          min={MIN_PLAY_DURATION}
          max={maxPlayDuration}
          display={`${formatLength(playDuration)} de ${formatLength(totalDuration)} de vídeo`}
          onChange={onPlayDurationChange}
        />
        <div className="chips" role="group" aria-label="Duraciones habituales">
          {DURATION_PRESETS.filter(([sec]) => sec < maxPlayDuration).map(([sec, text]) => (
            <button key={sec} type="button" aria-pressed={playDuration === sec} onClick={() => onPlayDurationChange(sec)}>
              {text}
            </button>
          ))}
          <button
            type="button"
            aria-pressed={playDuration === maxPlayDuration}
            onClick={() => {
              onPlayDurationChange(maxPlayDuration);
              onAudioStartOffsetChange(0);
            }}
          >
            Todo, {formatLength(maxPlayDuration)}
          </button>
        </div>
        {totalDuration > 140 && (
          <p className="note">
            El vídeo pasa de 2:20, el límite estándar de X, y tardará más en crearse.
          </p>
        )}
      </section>
      {localAudio ? (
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
      ) : (
        <Slider
          label="Empieza en"
          value={Math.min(audioStartOffset, maxAudioStartOffset)}
          min={0}
          max={maxAudioStartOffset}
          display={formatClock(audioStartOffset)}
          onChange={onAudioStartOffsetChange}
        />
      )}

      <section className="field">
        {localAudio ? (
          <div className="file">
            <FileAudio size={18} aria-hidden="true" />
            <span className="row-text">
              <b>{localAudio.name}</b>
              <small>{localAudio.fromYoutube ? 'Audio de YouTube' : 'Archivo completo'}, {formatClock(localAudio.durationSec)}</small>
            </span>
            <button type="button" className="icon-btn" onClick={onClearLocalAudio} aria-label="Quitar este audio">
              <X size={18} />
            </button>
          </div>
        ) : (
          <>
            <p className="note">
              La preview solo trae unos 30 s de la canción. Con tu archivo{youtube.mode !== 'none' && ' o un vídeo de YouTube'} puedes
              elegir cualquier momento.
            </p>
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
          </>
        )}
        {uploadError && <p className="error">{uploadError}</p>}
      </section>

      <section className="field">
        <span className="field-label">Audio de YouTube</span>
        {(youtubeQuery || youtube.mode === 'none') && (
          <YoutubeResults query={youtubeQuery} limit={4} yt={youtube} keepSelectedTrack />
        )}
        {youtube.error && <p className="error">{youtube.error}</p>}
        {youtube.mode !== 'none' && (
          <details className="more">
            <summary>{youtube.mode === 'download' ? 'Otro vídeo o solo un fragmento' : 'Otro vídeo'}</summary>
            {youtube.mode === 'download' ? <YoutubeForm yt={youtube} /> : <YoutubeFinder yt={youtube} />}
          </details>
        )}
      </section>
    </>
  );
};

import React, { useRef } from 'react';
import { FileAudio, X, Youtube } from 'lucide-react';
import type { AspectPreset, SceneConfig, VideoQuality } from '../../types';
import { estimateSizeMb, VIDEO_QUALITIES } from '../../lib/videoQuality';
import { WaveformPicker } from '../WaveformPicker';
import { Slider, Spinner, Switch } from './controls';

export interface VideoTabProps {
  sceneConfig: SceneConfig;
  onSceneConfigChange: (patch: Partial<SceneConfig>) => void;
  playDuration: number;
  maxPlayDuration: number;
  onPlayDurationChange: (sec: number) => void;
  totalDuration: number;
  audioUrl: string;
  audioDurationSec: number;
  audioStartOffset: number;
  maxAudioStartOffset: number;
  onAudioStartOffsetChange: (sec: number) => void;
  localAudio: { name: string; durationSec: number } | null;
  ytAudio: { durationSec: number } | null;
  ytAudioStatus: 'idle' | 'loading' | 'ready' | 'error';
  ytAudioError: string | null;
  youtubeAudioAvailable: boolean;
  onRetryYoutubeAudio: () => void;
  /** The song brings a clip for the video */
  hasClip: boolean;
  onUpload: (file: File) => void;
  onClearLocalAudio: () => void;
  uploading: boolean;
  uploadError: string | null;
}

export function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec + 0.001));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function formatLength(sec: number): string {
  return sec < 60 ? `${Math.round(sec)} s` : formatClock(sec);
}

export const VideoTab: React.FC<VideoTabProps> = ({
  sceneConfig,
  onSceneConfigChange,
  playDuration,
  maxPlayDuration,
  onPlayDurationChange,
  totalDuration,
  audioUrl,
  audioDurationSec,
  audioStartOffset,
  maxAudioStartOffset,
  onAudioStartOffsetChange,
  localAudio,
  ytAudio,
  ytAudioStatus,
  ytAudioError,
  youtubeAudioAvailable,
  onRetryYoutubeAudio,
  hasClip,
  onUpload,
  onClearLocalAudio,
  uploading,
  uploadError,
}) => {
  const fileRef = useRef<HTMLInputElement>(null);
  const clampedPlay = Math.min(playDuration, maxPlayDuration);
  const minPlay = Math.min(8, maxPlayDuration);
  const presets: Array<[number, string, boolean]> = [];
  if (maxPlayDuration > 15) {
    for (const [sec, label] of [
      [15, '15 s'],
      [30, '30 s'],
      [60, '1 min'],
    ] as Array<[number, string]>) {
      if (sec < maxPlayDuration - 2) presets.push([sec, label, false]);
    }
    if (audioUrl) {
      presets.push([maxPlayDuration, 'Entera', true]);
    }
  }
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
              ['portrait', 'Feed', '4:5'],
              ['story', 'Reels', '9:16'],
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

      <section className="field">
        <span className="field-label" id="quality-label">
          Calidad
          <output>
            {VIDEO_QUALITIES[sceneConfig.quality].name}, unos{' '}
            {Math.round(estimateSizeMb(sceneConfig.quality, totalDuration))} MB
          </output>
        </span>
        <div className="segmented" role="radiogroup" aria-labelledby="quality-label">
          {(Object.keys(VIDEO_QUALITIES) as VideoQuality[]).map((quality) => (
            <button
              key={quality}
              type="button"
              role="radio"
              aria-checked={sceneConfig.quality === quality}
              onClick={() => onSceneConfigChange({ quality })}
            >
              {VIDEO_QUALITIES[quality].width}p
            </button>
          ))}
        </div>
      </section>

      <div className="switches">
        <Switch
          label="Entrada rápida (2 s de aguja)"
          checked={sceneConfig.fastIntro}
          onChange={(fastIntro) => onSceneConfigChange({ fastIntro })}
        />
        <Switch
          label="Canción y artista en el vídeo"
          checked={sceneConfig.showCaption}
          onChange={(showCaption) => onSceneConfigChange({ showCaption })}
        />
      </div>

      <Slider
        label="Música"
        value={clampedPlay}
        min={minPlay}
        max={maxPlayDuration}
        display={`${formatLength(clampedPlay)} de ${formatLength(totalDuration)} de vídeo`}
        onChange={onPlayDurationChange}
      />
      {presets.length > 1 && (
        <div className="segmented duration-presets" role="radiogroup" aria-label="Duración rápida">
          {presets.map(([sec, label, isFull]) => (
            <button
              key={label}
              type="button"
              role="radio"
              aria-checked={clampedPlay === sec}
              onClick={() => {
                onPlayDurationChange(sec);
                if (isFull) onAudioStartOffsetChange(0);
              }}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {clampedPlay > 60 && (
        <p className="note">
          Los vídeos largos tardan más en renderizarse y ocupan unos{' '}
          {Math.round(estimateSizeMb(sceneConfig.quality, totalDuration))} MB.
        </p>
      )}
      {audioUrl && (
        <WaveformPicker
          audioUrl={audioUrl}
          durationSec={audioDurationSec}
          playDuration={clampedPlay}
          startOffset={Math.min(audioStartOffset, maxAudioStartOffset)}
          maxStartOffset={maxAudioStartOffset}
          onStartOffsetChange={onAudioStartOffsetChange}
        />
      )}
      <Slider
        label="Empieza en"
        value={Math.min(audioStartOffset, maxAudioStartOffset)}
        min={0}
        max={audioUrl ? maxAudioStartOffset : 0}
        display={audioUrl ? formatClock(audioStartOffset) : 'Sin audio'}
        onChange={onAudioStartOffsetChange}
      />

      <section className="field">
        {localAudio ? (
          <div className="file">
            <FileAudio size={18} aria-hidden="true" />
            <span className="row-text">
              <b>{localAudio.name}</b>
              <small>Archivo completo, {formatClock(localAudio.durationSec)}</small>
            </span>
            <button type="button" className="icon-btn" onClick={onClearLocalAudio} aria-label="Quitar el archivo">
              <X size={18} />
            </button>
          </div>
        ) : (
          <>
            {ytAudioStatus === 'loading' ? (
              <div className="file">
                <Spinner size={18} />
                <span className="row-text">
                  <b>Canción entera de YouTube</b>
                  <small>Descargando audio…</small>
                </span>
              </div>
            ) : ytAudio ? (
              <div className="file">
                <Youtube size={18} aria-hidden="true" />
                <span className="row-text">
                  <b>Canción entera de YouTube</b>
                  <small>{formatClock(ytAudio.durationSec)} · elige cualquier momento</small>
                </span>
              </div>
            ) : ytAudioStatus === 'error' ? (
              <>
                <p className="note">
                  {ytAudioError || 'No se pudo cargar el audio de YouTube.'}
                  {hasClip ? ' Usando preview de 30 s.' : ' Sube tu archivo para que lleve música.'}
                </p>
                {youtubeAudioAvailable && (
                  <button type="button" className="btn btn-quiet" onClick={onRetryYoutubeAudio}>
                    <Youtube size={18} aria-hidden="true" />
                    Reintentar YouTube
                  </button>
                )}
              </>
            ) : (
              <p className="note">
                {hasClip
                  ? 'En la web pública el vídeo solo puede llevar unos 30 s de la canción. Con tu archivo puedes elegir cualquier momento.'
                  : 'El vídeo de esta canción sale sin música. Sube tu archivo para que la lleve.'}
              </p>
            )}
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
    </>
  );
};

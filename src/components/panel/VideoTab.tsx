import React, { useRef } from 'react';
import { FileAudio, X } from 'lucide-react';
import type { AspectPreset, SceneConfig, VideoQuality } from '../../types';
import { estimateSizeMb, VIDEO_QUALITIES } from '../../lib/videoQuality';
import { WaveformPicker } from '../WaveformPicker';
import { Slider, Spinner, Switch } from './controls';

export interface VideoTabProps {
  sceneConfig: SceneConfig;
  onSceneConfigChange: (patch: Partial<SceneConfig>) => void;
  playDuration: number;
  /** All the audio there is for this song */
  maxPlayDuration: number;
  onPlayDurationChange: (sec: number) => void;
  totalDuration: number;
  audioUrl: string;
  audioDurationSec: number;
  audioStartOffset: number;
  maxAudioStartOffset: number;
  onAudioStartOffsetChange: (sec: number) => void;
  localAudio: { name: string; durationSec: number } | null;
  /** The song brings a clip for the video */
  hasClip: boolean;
  onUpload: (file: File) => void;
  onClearLocalAudio: () => void;
  uploading: boolean;
  uploadError: string | null;
}

const CLIP_SECONDS = 14;

export function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec + 0.001));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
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
  hasClip,
  onUpload,
  onClearLocalAudio,
  uploading,
  uploadError,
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

      {localAudio && maxPlayDuration > CLIP_SECONDS && (
        <div className="switches">
          <Switch
            label="Canción entera"
            checked={playDuration >= maxPlayDuration}
            onChange={(whole) => onPlayDurationChange(whole ? maxPlayDuration : CLIP_SECONDS)}
          />
        </div>
      )}
      <Slider
        label="Música"
        value={playDuration}
        min={8}
        max={maxPlayDuration}
        display={
          totalDuration < 60
            ? `${playDuration} s de ${Math.round(totalDuration)} s de vídeo`
            : `${formatClock(playDuration)} de ${formatClock(totalDuration)} de vídeo`
        }
        onChange={onPlayDurationChange}
      />
      {audioUrl && (
        <WaveformPicker
          audioUrl={audioUrl}
          durationSec={audioDurationSec}
          playDuration={playDuration}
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
            <p className="note">
              {hasClip
                ? 'Sin tu archivo, el vídeo solo puede llevar el fragmento de 30 s del catálogo: la canción entera suena en YouTube, que no permite copiar su audio. Sube el archivo de esta canción y el vídeo la llevará entera.'
                : 'El vídeo de esta canción sale sin música: suena en YouTube, que no permite copiar su audio. Sube tu archivo y el vídeo la llevará entera.'}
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
    </>
  );
};

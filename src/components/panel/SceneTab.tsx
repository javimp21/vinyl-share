import React from 'react';
import type { CameraMode, EnvironmentStyle, HandStyle, SceneConfig } from '../../types';
import { Segmented, Switch } from './controls';

export interface SceneTabProps {
  sceneConfig: SceneConfig;
  onSceneConfigChange: (patch: Partial<SceneConfig>) => void;
  roomOptions: Array<{ source: string; room: string }>;
  activeRoom: string;
  onRoomPick: (source: string) => void;
}

export const SceneTab: React.FC<SceneTabProps> = ({
  sceneConfig,
  onSceneConfigChange,
  roomOptions,
  activeRoom,
  onRoomPick,
}) => (
  <>
    <Segmented<EnvironmentStyle>
      label="Sala"
      value={sceneConfig.environment}
      options={[
        ['color', 'Color'],
        ['studio', 'Estudio'],
        ['desk', 'Escritorio'],
      ]}
      onChange={(environment) => onSceneConfigChange({ environment })}
    />
    {roomOptions.length > 1 && (
      <section className="field">
        <span className="field-label">Color de la sala</span>
        <div className="swatches" role="radiogroup" aria-label="Color de la sala">
          {roomOptions.map((o, i) => (
            <button
              key={o.room}
              type="button"
              className="swatch"
              role="radio"
              aria-checked={o.room === activeRoom}
              aria-label={`Color ${i + 1} de la portada`}
              onClick={() => onRoomPick(o.source)}
            >
              <span style={{ background: o.room }} />
            </button>
          ))}
        </div>
      </section>
    )}
    <Segmented<HandStyle>
      label="Manos"
      value={sceneConfig.handStyle}
      options={[
        ['natural', 'Naturales'],
        ['white-gloves', 'Guante blanco'],
        ['black-gloves', 'Guante negro'],
      ]}
      onChange={(handStyle) => onSceneConfigChange({ handStyle })}
    />
    <Segmented<CameraMode>
      label="Cámara"
      value={sceneConfig.cameraMode}
      options={[
        ['dynamic', 'En movimiento'],
        ['fixed', 'Fija'],
      ]}
      onChange={(cameraMode) => onSceneConfigChange({ cameraMode })}
    />
    <div className="switches">
      <Switch
        label="Funda detrás del plato"
        checked={sceneConfig.showSleeve}
        onChange={(showSleeve) => onSceneConfigChange({ showSleeve })}
      />
      <Switch
        label="Tapa del tocadiscos"
        checked={sceneConfig.dustCoverOpen}
        onChange={(dustCoverOpen) => onSceneConfigChange({ dustCoverOpen })}
      />
    </div>
  </>
);

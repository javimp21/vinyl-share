import React, { useEffect, useRef, useState } from 'react';
import { ExternalLink, Palette, Shuffle } from 'lucide-react';
import type {
  CenterLabelMode,
  DiscPhotoKind,
  SceneConfig,
  VinylConfig,
  VinylPattern,
  VinylVariant,
} from '../../types';
import { proxiedImageUrl } from '../../lib/palette';
import { DiscButton, Segmented, Spinner } from './controls';

export type SaveResult = { ok: boolean; error?: string };

export interface DiscTabProps {
  vinylConfig: VinylConfig;
  coverUrl?: string;
  variants: VinylVariant[];
  loadingVariants: boolean;
  onApplyVariant: (variant: VinylVariant) => void;
  onVinylConfigChange: (patch: Partial<VinylConfig>) => void;
  onToggleDiscPhotoKind: (kind: DiscPhotoKind) => void;
  onRestoreCoverPalette: () => void;
  sceneConfig: SceneConfig;
  onSceneConfigChange: (patch: Partial<SceneConfig>) => void;
  onApplyDiscogsUrl: (url: string) => Promise<SaveResult>;
  keyForms: KeyFormProps[];
}

const PATTERNS: Array<[VinylPattern, string]> = [
  ['black', 'Negro'],
  ['solid', 'Sólido'],
  ['translucent', 'Translúcido'],
  ['splatter', 'Splatter'],
  ['marble', 'Mármol'],
  ['split', 'Split'],
  ['swirl', 'Swirl'],
];

const COLORS: Array<['primaryColor' | 'secondaryColor' | 'accentColor', string]> = [
  ['primaryColor', 'Base'],
  ['secondaryColor', 'Secundario'],
  ['accentColor', 'Detalle'],
];

export interface KeyFormProps {
  title: string;
  help: React.ReactNode;
  placeholder: string;
  onSave: (key: string) => Promise<SaveResult>;
}

const InlineForm: React.FC<{
  label: string;
  placeholder: string;
  action: string;
  type?: string;
  onSubmit: (value: string) => Promise<SaveResult>;
}> = ({ label, placeholder, action, type = 'text', onSubmit }) => {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="inline-form"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!value.trim() || busy) return;
        setBusy(true);
        setError(null);
        const res = await onSubmit(value.trim());
        setBusy(false);
        if (res.ok) setValue('');
        else setError(res.error || 'No se ha podido guardar.');
      }}
    >
      <input
        type={type}
        aria-label={label}
        placeholder={placeholder}
        autoComplete="off"
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
      <button type="submit" className="btn" disabled={busy || !value.trim()}>
        {busy ? <Spinner /> : action}
      </button>
      {error && <p className="error">{error}</p>}
    </form>
  );
};

export const DiscTab: React.FC<DiscTabProps> = ({
  vinylConfig,
  coverUrl,
  variants,
  loadingVariants,
  onApplyVariant,
  onVinylConfigChange,
  onToggleDiscPhotoKind,
  onRestoreCoverPalette,
  sceneConfig,
  onSceneConfigChange,
  onApplyDiscogsUrl,
  keyForms,
}) => {
  const labelUrl = coverUrl ? proxiedImageUrl(coverUrl) : undefined;
  const isReal = vinylConfig.source !== 'cover' && vinylConfig.source !== 'manual';

  // Throttle color-picker drags (~70ms trailing) so marble/swirl textures never stall the main thread
  const pendingColorRef = useRef<Partial<VinylConfig>>({});
  const colorTimerRef = useRef<number>(0);
  const [colorDraft, setColorDraft] = useState<Partial<Record<'primaryColor' | 'secondaryColor' | 'accentColor', string>>>({});

  useEffect(() => () => window.clearTimeout(colorTimerRef.current), []);

  const handleColorPick = (key: 'primaryColor' | 'secondaryColor' | 'accentColor', value: string) => {
    setColorDraft((prev) => ({ ...prev, [key]: value }));
    pendingColorRef.current = { ...pendingColorRef.current, [key]: value, source: 'manual' };
    if (colorTimerRef.current) return;
    colorTimerRef.current = window.setTimeout(() => {
      colorTimerRef.current = 0;
      const patch = pendingColorRef.current;
      pendingColorRef.current = {};
      setColorDraft({});
      onVinylConfigChange(patch);
    }, 70);
  };

  return (
    <>
      {(loadingVariants || variants.length > 0) && (
        <section className="field">
          <span className="field-label">
            Ediciones que existen
            {loadingVariants && (
              <small>
                <Spinner size={13} /> Buscando
              </small>
            )}
          </span>
          {variants.length > 0 && (
            <div className="discs">
              {variants.map((v, i) => (
                <DiscButton
                  key={`${v.source}-${i}-${v.label}`}
                  look={{
                    pattern: v.pattern === 'photo' ? 'solid' : v.pattern,
                    primaryColor: v.colors[0] || '#191b20',
                    secondaryColor: v.colors[1] || v.colors[0] || '#23262b',
                    accentColor: v.colors[2] || '#f0ebe2',
                    translucent: v.translucent,
                    seed: 11 + i,
                  }}
                  photoUrl={v.photoUrl ? proxiedImageUrl(v.photoUrl) : undefined}
                  labelUrl={labelUrl}
                  name={v.label}
                  selected={
                    isReal &&
                    vinylConfig.pressingNote === v.label &&
                    vinylConfig.pattern === v.pattern &&
                    vinylConfig.primaryColor === v.colors[0]
                  }
                  onClick={() => onApplyVariant(v)}
                />
              ))}
            </div>
          )}
          {isReal && vinylConfig.releaseUrl && (
            <a className="link" href={vinylConfig.releaseUrl} target="_blank" rel="noreferrer">
              Ver esta edición <ExternalLink size={14} aria-hidden="true" />
            </a>
          )}
        </section>
      )}

      <section className="field">
        <span className="field-label">Acabado</span>
        <div className="discs">
          {vinylConfig.fullPhotoUrl && (
            <DiscButton
              look={{ ...vinylConfig, pattern: 'solid' }}
              photoUrl={proxiedImageUrl(vinylConfig.fullPhotoUrl)}
              name="Foto real"
              selected={vinylConfig.pattern === 'photo'}
              onClick={() => onToggleDiscPhotoKind('disc')}
            />
          )}
          {PATTERNS.map(([id, name]) => (
            <DiscButton
              key={id}
              look={{ ...vinylConfig, pattern: id }}
              labelUrl={labelUrl}
              name={name}
              selected={vinylConfig.pattern === id}
              onClick={() =>
                onVinylConfigChange({ pattern: id, translucent: id === 'translucent', source: 'manual' })
              }
            />
          ))}
        </div>
      </section>

      <section className="field">
        <span className="field-label">Colores</span>
        <div className="swatches">
          {COLORS.map(([key, name]) => (
            <label key={key} className="swatch">
              <span style={{ background: colorDraft[key] ?? vinylConfig[key] }}>
                <input
                  type="color"
                  value={colorDraft[key] ?? vinylConfig[key]}
                  onChange={(e) => handleColorPick(key, e.target.value)}
                />
              </span>
              {name}
            </label>
          ))}
          <button
            type="button"
            className="swatch"
            onClick={() => onVinylConfigChange({ seed: Math.floor(Math.random() * 100000) })}
          >
            <span>
              <Shuffle size={18} aria-hidden="true" />
            </span>
            Otra mezcla
          </button>
          {coverUrl && (
            <button type="button" className="swatch" onClick={onRestoreCoverPalette}>
              <span>
                <Palette size={18} aria-hidden="true" />
              </span>
              De portada
            </button>
          )}
        </div>
      </section>

      <Segmented<CenterLabelMode>
        label="Centro del vinilo"
        hint={
          sceneConfig.centerLabelMode === 'real' && !vinylConfig.fullPhotoUrl && coverUrl
            ? 'Sin foto real, usa la portada'
            : undefined
        }
        value={sceneConfig.centerLabelMode}
        options={[
          ['real', 'Real'],
          ['cover', 'Portada'],
          ['black', 'Negro'],
          ['white', 'Blanco'],
        ]}
        onChange={(centerLabelMode) => onSceneConfigChange({ centerLabelMode })}
      />

      {vinylConfig.fullPhotoUrl && (
        <Segmented<DiscPhotoKind>
          label="La foto de Discogs es de"
          value={vinylConfig.photoKind === 'label' ? 'label' : 'disc'}
          options={[
            ['disc', 'Todo el disco'],
            ['label', 'Solo el centro'],
          ]}
          onChange={onToggleDiscPhotoKind}
        />
      )}

      <details className="more">
        <summary>Tengo una edición concreta</summary>
        <InlineForm
          label="URL o ID de Discogs"
          placeholder="URL o ID de Discogs"
          action="Usar"
          onSubmit={onApplyDiscogsUrl}
        />
      </details>

      {keyForms.map((f) => (
        <details className="more" key={f.title}>
          <summary>{f.title}</summary>
          <p>{f.help}</p>
          <InlineForm label={f.title} placeholder={f.placeholder} action="Guardar" type="password" onSubmit={f.onSave} />
        </details>
      ))}
    </>
  );
};

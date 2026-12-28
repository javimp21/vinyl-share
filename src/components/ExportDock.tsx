import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Download, Link2, Loader2, Share, X } from 'lucide-react';
import type { ExportProgress } from '../types';

interface ExportDockProps {
  progress: ExportProgress;
  hasAudio: boolean;
  loadingAudio?: boolean;
  onGoToVideo?: () => void;
  onCopyLink?: () => Promise<boolean>;
  onExport: () => void;
  onCancel: () => void;
}

/** The one action that is always in reach: create the video, watch it render, take it away. */
export const ExportDock: React.FC<ExportDockProps> = ({
  progress,
  hasAudio,
  loadingAudio = false,
  onGoToVideo,
  onCopyLink,
  onExport,
  onCancel,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [shareError, setShareError] = useState(false);
  const [copied, setCopied] = useState(false);
  const { status, url, blob } = progress;
  const filename = progress.filename || 'vinyl-share.mp4';
  const busy = status === 'preparing' || status === 'rendering' || status === 'encoding';
  const pct = progress.totalFrames > 0 ? Math.min(100, Math.round((progress.frame / progress.totalFrames) * 100)) : 0;
  const cancelled = status === 'error' && /cancelada/i.test(progress.message);

  useEffect(() => {
    if (status === 'done' && url) dialogRef.current?.showModal();
  }, [status, url]);

  const shareFile = useMemo(() => {
    if (!blob || typeof File === 'undefined' || typeof navigator.canShare !== 'function') return null;
    const file = new File([blob], filename, { type: 'video/mp4' });
    return navigator.canShare({ files: [file] }) ? file : null;
  }, [blob, filename]);

  const share = async () => {
    if (!shareFile) return;
    setShareError(false);
    try {
      await navigator.share({ files: [shareFile] });
    } catch (err) {
      if (!(err instanceof Error && err.name === 'AbortError')) setShareError(true);
    }
  };

  const handleCopy = async () => {
    if (!onCopyLink) return;
    const ok = await onCopyLink();
    if (!ok) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="dock">
      {status === 'error' && !cancelled && (
        <p className="error" role="alert">
          {progress.message}
        </p>
      )}

      {!hasAudio && !busy && !loadingAudio && (
        <p className="dock-note">
          Saldrá solo con sonido de aguja.{' '}
          {onGoToVideo && (
            <button type="button" className="link" onClick={onGoToVideo}>
              Sube tu audio en Vídeo
            </button>
          )}
        </p>
      )}

      {busy ? (
        <div className="dock-progress">
          <div
            className="progress"
            role="progressbar"
            aria-label="Creando el vídeo"
            aria-valuenow={pct}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <span className="progress-base" aria-hidden="true">
              Creando el vídeo <b>{pct} %</b>
            </span>
            <span
              className="progress-fill"
              style={{ clipPath: `inset(0 ${100 - pct}% 0 0)` }}
              aria-hidden="true"
            >
              Creando el vídeo <b>{pct} %</b>
            </span>
          </div>
          <button type="button" className="icon-btn" onClick={onCancel} aria-label="Cancelar">
            <X size={20} />
          </button>
        </div>
      ) : loadingAudio ? (
        <button type="button" className="btn btn-solid btn-big" disabled>
          <Loader2 size={18} className="spin" aria-hidden="true" />
          Cargando audio de YouTube…
        </button>
      ) : (
        <button type="button" className="btn btn-solid btn-big" onClick={onExport}>
          Crear vídeo
        </button>
      )}

      <div className="dock-links">
        {onCopyLink && (
          <button type="button" className="link" onClick={() => void handleCopy()}>
            {copied ? <Check size={14} aria-hidden="true" /> : <Link2 size={14} aria-hidden="true" />}
            {copied ? 'Enlace copiado' : 'Copiar enlace'}
          </button>
        )}
        {status === 'done' && url && (
          <button type="button" className="link" onClick={() => dialogRef.current?.showModal()}>
            Ver el último vídeo
          </button>
        )}
      </div>

      <dialog
        ref={dialogRef}
        className="result"
        aria-label="Vídeo creado"
        onClick={(e) => {
          if (e.target === dialogRef.current) dialogRef.current.close();
        }}
        onClose={() => dialogRef.current?.querySelector('video')?.pause()}
      >
        {status === 'done' && url && (
          <div className="result-body">
            <video src={url} controls playsInline autoPlay loop />
            <div className="result-actions">
              {shareFile && (
                <button type="button" className="btn btn-solid btn-big" onClick={() => void share()}>
                  <Share size={18} aria-hidden="true" /> Compartir
                </button>
              )}
              <a
                className={`btn btn-big ${shareFile ? '' : 'btn-solid'}`}
                href={url.startsWith('blob:') ? url : `${url}?download=1`}
                download={filename}
              >
                <Download size={18} aria-hidden="true" /> Descargar
                {progress.sizeBytes ? ` (${(progress.sizeBytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB)` : ''}
              </a>
              {shareError && (
                <p className="error" role="alert">
                  No se ha podido abrir el menú de compartir. Descarga el vídeo y súbelo desde ahí.
                </p>
              )}
              <button type="button" className="btn btn-quiet" onClick={() => dialogRef.current?.close()}>
                Seguir editando
              </button>
            </div>
          </div>
        )}
      </dialog>
    </div>
  );
};

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import type { ExportProgress } from '../types';

interface ExportDockProps {
  progress: ExportProgress;
  onExport: () => void;
  onCancel: () => void;
  /** Why a video cannot be created right now, shown on the button. */
  waiting?: string;
}

/** The one action that is always in reach: create the video, watch it render, take it away. */
export const ExportDock: React.FC<ExportDockProps> = ({ progress, onExport, onCancel, waiting }) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [shareError, setShareError] = useState(false);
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

  return (
    <div className="dock">
      {status === 'error' && !cancelled && (
        <p className="error" role="alert">
          {progress.message}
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
            <i style={{ transform: `scaleX(${pct / 100})` }} />
            <span>
              Creando el vídeo <b>{pct} %</b>
            </span>
          </div>
          <button type="button" className="icon-btn" onClick={onCancel} aria-label="Cancelar">
            <X size={20} />
          </button>
        </div>
      ) : (
        <button type="button" className="btn btn-solid btn-big" onClick={onExport} disabled={Boolean(waiting)}>
          {waiting || 'Crear vídeo'}
        </button>
      )}

      {status === 'done' && url && (
        <button type="button" className="link" onClick={() => dialogRef.current?.showModal()}>
          Ver el último vídeo
        </button>
      )}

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
              {progress.note && <p className="note">{progress.note}</p>}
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

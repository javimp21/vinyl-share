import React, { useEffect, useState } from 'react';
import { Compass, Disc3, Loader2, Maximize, Minimize, Pause, Play, SkipBack, SkipForward, Type, X } from 'lucide-react';
import type { TvSession } from '../lib/useTvSession';
import type { SpeakerProblem } from '../lib/spotify';
import { cleanTitle } from '../lib/caption';
import { isInApp, tellApp } from '../lib/nativeRemote';
import { useAwake, useScreenOn } from '../lib/useAwake';
import { turntableFoley } from '../lib/turntableFoley';

const PROBLEMS: Record<SpeakerProblem, string> = {
  login: 'Spotify ha cerrado la sesión. Vuelve a conectarte.',
  premium: 'Spotify solo deja sonar canciones enteras con una cuenta Premium.',
  'not-allowed': 'Esta cuenta de Spotify todavía no tiene acceso. Quien lleva la app tiene que añadirla en su panel.',
  browser: 'Este navegador no puede reproducir Spotify. Prueba con Chrome en un ordenador.',
  network: 'Se ha perdido la conexión con Spotify.',
  track: 'Spotify no ha podido reproducir esta canción. Prueba con otra.',
};

interface TvModeProps {
  session: TvSession;
  showSleeve: boolean;
  onToggleSleeve: () => void;
  orbitActive?: boolean;
  onResetOrbit?: () => void;
  onLogin: () => void;
  onRetry: () => void;
  onExit: () => void;
}

export const TvMode: React.FC<TvModeProps> = ({
  session,
  showSleeve,
  onToggleSleeve,
  orbitActive = false,
  onResetOrbit,
  onLogin,
  onRetry,
  onExit,
}) => {
  const { song, playing, ready, needsTap, problem, speaker, start } = session;
  const { awake, wake } = useAwake();
  useScreenOn();
  const [keepTitle, setKeepTitle] = useState(false);
  const [fullscreen, setFullscreen] = useState(Boolean(document.fullscreenElement));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const onButton = (e.target as HTMLElement | null)?.tagName === 'BUTTON';
      if (e.key === 'Escape') onExit();
      else if (e.key === 'ArrowRight') speaker.current?.next();
      else if (e.key === 'ArrowLeft') speaker.current?.previous();
      else if ((e.key === ' ' || e.key === 'Enter') && !onButton) {
        e.preventDefault();
        speaker.current?.togglePlay();
      } else wake();
    };
    const onFullscreen = () => setFullscreen(Boolean(document.fullscreenElement));
    window.addEventListener('keydown', onKey);
    document.addEventListener('fullscreenchange', onFullscreen);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('fullscreenchange', onFullscreen);
    };
  }, [onExit, speaker, wake]);

  const enterFullscreen = () => void document.documentElement.requestFullscreen?.().catch(() => {});
  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else enterFullscreen();
  };

  const awaitingStartTap = needsTap && !problem;
  useEffect(() => {
    session.deck.focusStart = awaitingStartTap;
    return () => {
      session.deck.focusStart = false;
    };
  }, [session.deck, awaitingStartTap]);

  let text = '';
  let action: { label: string; run: () => void } | null = null;
  if (problem) {
    text = PROBLEMS[problem];
    if (problem === 'login') action = { label: 'Conectar Spotify', run: onLogin };
    else if (problem === 'network') action = { label: 'Reintentar', run: onRetry };
  } else if (needsTap) {
    action = {
      label: 'Empezar',
      run: () => {
        turntableFoley.unlock();
        turntableFoley.playButtonClick();
        session.deck.pressStart();
        start();
        enterFullscreen();
      },
    };
  } else if (!ready) {
    text = 'Conectando con Spotify';
  } else if (!song) {
    text = 'Pon una canción en Spotify y tráela aquí, o elige «Vinyl Share» en su lista de dispositivos.';
    action = { label: 'Traer la música', run: () => speaker.current?.bringMusic() };
  }
  const hasMessage = Boolean(text || (action && !awaitingStartTap));

  const title = song ? cleanTitle(song.title) : '';
  const artist = song?.artist ?? '';
  const label = action?.label ?? '';
  useEffect(() => {
    tellApp({ title, artist, playing, message: text, action: label, sleeve: showSleeve, keepTitle });
  }, [title, artist, playing, text, label, showSleeve, keepTitle]);
  useEffect(() => () => tellApp(null), []);

  useEffect(() => {
    if (!isInApp) return;
    window.vinylShareRemote = (button) => {
      if (button === 'toggle') speaker.current?.togglePlay();
      else if (button === 'next') speaker.current?.next();
      else if (button === 'previous') speaker.current?.previous();
      else if (button === 'sleeve') onToggleSleeve();
      else if (button === 'title') setKeepTitle((k) => !k);
      else action?.run();
    };
    return () => {
      window.vinylShareRemote = undefined;
    };
  });

  return (
    <div className="tv" data-awake={awake || hasMessage || awaitingStartTap || undefined}>
      {song && !hasMessage && !awaitingStartTap && (
        <div className="tv-song" key={song.uri} data-keep={keepTitle || undefined}>
          <h1>{title}</h1>
          <p>{artist}</p>
          <small>Suena en Spotify</small>
        </div>
      )}
      {awaitingStartTap && action && (
        <div className="start-target">
          <span className="start-ring" aria-hidden="true" />
          <div className="start-hint">
            <Play size={16} fill="currentColor" strokeWidth={0} aria-hidden="true" />
            <span>Toca para que suene</span>
          </div>
          <button
            type="button"
            className="start-hit"
            aria-label="Toca para que suene"
            autoFocus
            onClick={action.run}
          />
        </div>
      )}
      {hasMessage && (
        <div className="tv-message" role="status">
          {text && (
            <p>
              {!ready && !problem && <Loader2 size={20} className="spin" aria-hidden="true" />} {text}
            </p>
          )}
          {action && (
            <button type="button" className="btn btn-solid" onClick={action.run}>
              {action.label}
            </button>
          )}
          {isInApp && ready && !song && !problem && (
            <small className="tv-hint">Para verlo en la tele, abre el Centro de control y pulsa «Duplicar pantalla».</small>
          )}
        </div>
      )}
      <div className="tv-controls">
        {song && (
          <div className="tv-player">
            <button type="button" className="btn" aria-label="Canción anterior" onClick={() => speaker.current?.previous()}>
              <SkipBack size={18} fill="currentColor" aria-hidden="true" />
            </button>
            <button
              type="button"
              className="btn"
              aria-label={playing ? 'Pausar' : 'Reproducir'}
              onClick={() => speaker.current?.togglePlay()}
            >
              {playing ? (
                <Pause size={18} fill="currentColor" strokeWidth={0} aria-hidden="true" />
              ) : (
                <Play size={18} fill="currentColor" strokeWidth={0} aria-hidden="true" />
              )}
            </button>
            <button type="button" className="btn" aria-label="Canción siguiente" onClick={() => speaker.current?.next()}>
              <SkipForward size={18} fill="currentColor" aria-hidden="true" />
            </button>
          </div>
        )}
        <button type="button" className="btn" aria-pressed={showSleeve} onClick={onToggleSleeve}>
          <Disc3 size={18} aria-hidden="true" /> Funda
        </button>
        {orbitActive && onResetOrbit && (
          <button type="button" className="btn" onClick={onResetOrbit}>
            <Compass size={18} aria-hidden="true" /> Centrar
          </button>
        )}
        <button type="button" className="btn" aria-pressed={keepTitle} onClick={() => setKeepTitle((k) => !k)}>
          <Type size={18} aria-hidden="true" /> Título
        </button>
        {document.fullscreenEnabled && (
          <button type="button" className="btn" onClick={toggleFullscreen}>
            {fullscreen ? <Minimize size={18} aria-hidden="true" /> : <Maximize size={18} aria-hidden="true" />}
            {fullscreen ? 'Ventana' : 'Pantalla completa'}
          </button>
        )}
        <button type="button" className="btn" onClick={onExit}>
          <X size={18} aria-hidden="true" /> Salir
        </button>
      </div>
    </div>
  );
};

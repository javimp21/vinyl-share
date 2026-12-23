import React, { useEffect, useRef, useState } from 'react';
import { ExternalLink, X } from 'lucide-react';
import { formatClock } from '../lib/clock';
import { recordingToWav, requestTabAudio } from '../lib/tabAudio';
import { loadYoutubeApi, PLAYER_STATE, type YoutubePlayer } from '../lib/youtubePlayer';
import { Slider, Spinner } from './panel/controls';

const MIN_CLIP = 10;
const MAX_CLIP = 300;

export interface CapturedAudio {
  blob: Blob;
  durationSec: number;
  title: string;
  /** Length of the whole video, which identifies the song better than the clip. */
  videoDurationSec: number;
}

interface YoutubeCaptureProps {
  videoId: string;
  onDone: (audio: CapturedAudio) => void;
  onClose: () => void;
}

type Phase = 'loading' | 'ready' | 'waiting' | 'recording' | 'processing';

/** Plays the video in the official player and records the sound of the tab while it does. */
export const YoutubeCapture: React.FC<YoutubeCaptureProps> = ({ videoId, onDone, onClose }) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<YoutubePlayer | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const discardRef = useRef(false);
  const [phase, setPhase] = useState<Phase>('loading');
  // Some labels only allow playing their videos on youtube.com
  const [blocked, setBlocked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [videoDuration, setVideoDuration] = useState(0);
  const [start, setStart] = useState(0);
  const [length, setLength] = useState(30);
  const [recorded, setRecorded] = useState(0);

  const maxLength = blocked ? MAX_CLIP : Math.max(1, Math.min(MAX_CLIP, Math.floor(videoDuration - start)));
  const clip = Math.min(length, maxLength);
  const busy = phase === 'waiting' || phase === 'recording' || phase === 'processing';

  useEffect(() => {
    dialogRef.current?.showModal();
    let disposed = false;
    discardRef.current = false;
    const slot = document.createElement('div');
    hostRef.current?.append(slot);
    loadYoutubeApi()
      .then((YT) => {
        if (disposed) return;
        const player = new YT.Player(slot, {
          videoId,
          width: '100%',
          height: '100%',
          playerVars: { playsinline: 1, rel: 0, origin: window.location.origin },
          events: {
            onReady: () => {
              if (disposed) return;
              setVideoDuration(player.getDuration());
              setPhase((p) => (p === 'loading' ? 'ready' : p));
            },
            onStateChange: ({ data }) => {
              if (disposed) return;
              if (player.getDuration() > 0) setVideoDuration(player.getDuration());
              const recorder = recorderRef.current;
              if (!recorder) return;
              if (data === PLAYER_STATE.playing) {
                if (recorder.state === 'inactive') recorder.start(1000);
                else if (recorder.state === 'paused') recorder.resume();
                setPhase('recording');
              } else if (data === PLAYER_STATE.ended) {
                if (recorder.state !== 'inactive') recorder.stop();
              } else if (recorder.state === 'recording') {
                // Buffering or paused: leave no hole in the recording
                recorder.pause();
                setPhase('waiting');
              }
            },
            onError: () => {
              if (disposed) return;
              setBlocked(true);
              setPhase('ready');
            },
          },
        });
        playerRef.current = player;
      })
      .catch((err: Error) => {
        if (disposed) return;
        setError(err.message);
        setBlocked(true);
        setPhase('ready');
      });
    return () => {
      disposed = true;
      discardRef.current = true;
      if (recorderRef.current && recorderRef.current.state !== 'inactive') recorderRef.current.stop();
      recorderRef.current = null;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      playerRef.current?.destroy();
      playerRef.current = null;
      hostRef.current?.replaceChildren();
    };
  }, [videoId]);

  // Counts only while the recorder is running, so pauses and buffering do not shorten the clip
  useEffect(() => {
    if (phase !== 'recording') return;
    let last = performance.now();
    const timer = window.setInterval(() => {
      const now = performance.now();
      const elapsed = (now - last) / 1000;
      last = now;
      setRecorded((r) => r + elapsed);
    }, 100);
    return () => window.clearInterval(timer);
  }, [phase]);

  useEffect(() => {
    if (phase === 'recording' && recorded >= clip + 0.3) stopRecording();
  }, [phase, recorded, clip]);

  function stopRecording() {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') recorderRef.current.stop();
  }

  const startRecording = async () => {
    setError(null);
    setRecorded(0);
    setPhase('waiting');
    const player = playerRef.current;
    try {
      const stream = await requestTabAudio(!blocked);
      if (discardRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;
      const chunks: Blob[] = [];
      const recorder = new MediaRecorder(new MediaStream(stream.getAudioTracks()), { audioBitsPerSecond: 256_000 });
      recorderRef.current = recorder;
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };
      recorder.onstop = async () => {
        recorderRef.current = null;
        stream.getTracks().forEach((t) => t.stop());
        if (discardRef.current) return;
        if (!blocked) player?.pauseVideo();
        setPhase('processing');
        try {
          const wav = await recordingToWav(new Blob(chunks, { type: recorder.mimeType }));
          if (discardRef.current) return;
          let title = '';
          try {
            title = player?.getVideoData().title ?? '';
          } catch {
            // The player never got to load
          }
          onDone({ ...wav, title, videoDurationSec: videoDuration || wav.durationSec });
        } catch (err) {
          if (discardRef.current) return;
          setError(err instanceof Error ? err.message : 'No se ha podido procesar la grabación.');
          setPhase('ready');
        }
      };
      // "Stop sharing" in the browser's own bar
      stream.getAudioTracks()[0].addEventListener('ended', () => {
        if (recorder.state !== 'inactive') recorder.stop();
        else if (recorderRef.current === recorder) {
          recorderRef.current = null;
          setPhase('ready');
        }
      });

      if (blocked) {
        recorder.start(1000);
        setPhase('recording');
      } else {
        player?.unMute();
        player?.setVolume(100);
        player?.seekTo(start, true);
        player?.playVideo();
      }
    } catch (err) {
      if (discardRef.current) return;
      const denied = err instanceof DOMException && err.name === 'NotAllowedError';
      setError(
        denied
          ? 'Hace falta tu permiso para grabar el sonido de la pestaña.'
          : err instanceof Error
            ? err.message
            : 'No se ha podido grabar.',
      );
      setPhase('ready');
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="result capture"
      aria-label="Grabar el audio de YouTube"
      onClose={onClose}
      // The page plays and pauses the turntable with the space bar
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="result-body">
        <div className="capture-head">
          <h2>Graba el audio del vídeo</h2>
          <button type="button" className="icon-btn" onClick={() => dialogRef.current?.close()} aria-label="Cerrar">
            <X size={20} />
          </button>
        </div>
        <div className="capture-player" ref={hostRef} hidden={blocked} />

        {blocked ? (
          <>
            <p>
              Este vídeo solo se puede ver en YouTube. Ábrelo en otra pestaña, pulsa «Grabar», elige esa pestaña con su
              audio y dale al play. Vuelve aquí para terminar.
            </p>
            <a className="btn" href={`https://www.youtube.com/watch?v=${videoId}`} target="_blank" rel="noreferrer">
              <ExternalLink size={18} aria-hidden="true" /> Abrir en YouTube
            </a>
          </>
        ) : (
          <>
            <p>Se graba mientras suena. El navegador te pedirá compartir esta pestaña con su audio.</p>
            <fieldset className="capture-range" disabled={busy}>
              <Slider
                label="Desde"
                value={start}
                min={0}
                max={Math.max(0, Math.floor(videoDuration) - MIN_CLIP)}
                display={formatClock(start)}
                onChange={(sec) => {
                  setStart(sec);
                  playerRef.current?.seekTo(sec, true);
                }}
              />
              <Slider
                label="Cuánto"
                value={clip}
                min={Math.min(MIN_CLIP, maxLength)}
                max={maxLength}
                display={formatClock(clip)}
                onChange={setLength}
              />
            </fieldset>
          </>
        )}

        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}

        {phase === 'recording' || phase === 'waiting' ? (
          <button type="button" className="btn btn-solid btn-big" onClick={stopRecording} disabled={phase === 'waiting'}>
            {phase === 'waiting' ? (
              <>
                <Spinner size={18} /> Esperando al vídeo
              </>
            ) : (
              `Terminar, ${formatClock(recorded)}${blocked ? '' : ` de ${formatClock(clip)}`}`
            )}
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-solid btn-big"
            onClick={() => void startRecording()}
            disabled={phase !== 'ready'}
          >
            {phase === 'loading' && 'Cargando el vídeo'}
            {phase === 'processing' && 'Preparando el audio'}
            {phase === 'ready' && 'Grabar'}
          </button>
        )}
      </div>
    </dialog>
  );
};

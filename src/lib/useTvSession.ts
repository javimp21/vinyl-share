import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { TrackResult, VinylConfig } from '../types';
import { LiveDeck } from './liveDeck';
import { isInApp } from './nativeRemote';
import { buildVinylFromPalette, extractCoverPalette } from './palette';
import { connectSpeaker, type Playback, type Speaker, type SpeakerProblem, type SpotifyTrack } from './spotify';
import { fetchVinylSuggestion, seedFor, vinylFromSuggestion } from './vinylLook';

/** What the record on the platter looks like. Separate from the editor, which stays as it was. */
export interface TvLook {
  track: TrackResult;
  vinyl: VinylConfig;
  room: string[];
}

export interface TvSession {
  deck: LiveDeck;
  look: TvLook | null;
  lights: boolean;
  ready: boolean;
  song: SpotifyTrack | null;
  playing: boolean;
  needsTap: boolean;
  problem: SpeakerProblem | null;
  speaker: React.MutableRefObject<Speaker | null>;
  start: () => void;
}

const wait = (ms: number) => new Promise<undefined>((r) => setTimeout(() => r(undefined), ms));

const toTrackResult = (song: SpotifyTrack): TrackResult => ({
  id: song.uri,
  title: song.title,
  artist: song.artist,
  album: song.album,
  coverUrl: song.coverUrl,
  previewUrl: '',
  source: 'spotify',
});

/** Connects the page to Spotify while `active` and keeps the turntable in step with the music. */
export function useTvSession(active: boolean): TvSession {
  const deck = useMemo(() => new LiveDeck(), [active]);
  const speaker = useRef<Speaker | null>(null);
  const album = useRef('');
  const lookId = useRef(0);
  const [look, setLook] = useState<TvLook | null>(null);
  const [lights, setLights] = useState(false);
  const [ready, setReady] = useState(false);
  const [song, setSong] = useState<SpotifyTrack | null>(null);
  const [playing, setPlaying] = useState(false);
  const [needsTap, setNeedsTap] = useState(false);
  const [problem, setProblem] = useState<SpeakerProblem | null>(null);

  const changeRecord = useCallback(
    async (next: SpotifyTrack) => {
      const id = ++lookId.current;
      const current = () => id === lookId.current;
      const seed = seedFor(next.albumUri);
      const lookup = fetchVinylSuggestion(next).catch(() => null);
      const palette = await extractCoverPalette(next.coverUrl, seed);
      if (!current()) return;
      const base: TvLook = {
        track: toTrackResult(next),
        vinyl: buildVinylFromPalette(palette, seed),
        room: palette.room,
      };
      deck.changeDisc(async () => {
        // A short grace period, so the real pressing usually arrives while the platter is empty
        const found = await Promise.race([lookup, wait(1200)]);
        if (!current()) return;
        setLook({ ...base, vinyl: vinylFromSuggestion(found ?? null, palette, seed) ?? base.vinyl });
        if (found === undefined) {
          void lookup.then((late) => {
            const vinyl = vinylFromSuggestion(late, palette, seed);
            if (vinyl && current()) setLook({ ...base, vinyl });
          });
        }
        await wait(300); // time to paint the textures
      });
    },
    [deck],
  );

  useEffect(() => {
    if (!active) return;
    let alive = true;
    album.current = '';
    setLook(null);
    setLights(false);
    setReady(false);
    setSong(null);
    setPlaying(false);
    setProblem(null);
    // Coming straight from the Spotify login or from a bookmark nobody has touched the page yet.
    // The iPhone app may play sound without a tap
    setNeedsTap(!isInApp && !(navigator.userActivation?.hasBeenActive ?? true));
    deck.onLights = setLights;

    const onPlayback = (playback: Playback | null) => {
      if (!alive) return;
      deck.setPlayback(playback);
      setPlaying(Boolean(playback?.playing));
      setSong((prev) => (prev?.uri === playback?.track.uri ? prev : (playback?.track ?? null)));
      if (!playback) return;
      setProblem(null);
      if (playback.track.albumUri !== album.current) {
        album.current = playback.track.albumUri;
        void changeRecord(playback.track);
      }
    };

    connectSpeaker({
      onReady: () => {
        if (!alive) return;
        setReady(true);
        setProblem((p) => (p === 'network' ? null : p));
      },
      onPlayback,
      onNeedsTap: () => alive && setNeedsTap(true),
      onProblem: (p) => alive && setProblem(p),
    }).then(
      (s) => {
        if (!alive) return s.disconnect();
        speaker.current = s;
        if (isInApp || navigator.userActivation?.hasBeenActive) s.unlock();
      },
      () => alive && setProblem('network'),
    );

    const onVisible = () => {
      if (document.visibilityState === 'visible') speaker.current?.refresh();
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      alive = false;
      document.removeEventListener('visibilitychange', onVisible);
      lookId.current++;
      deck.onLights = undefined;
      speaker.current?.disconnect();
      speaker.current = null;
    };
  }, [active, changeRecord, deck]);

  const start = useCallback(() => {
    speaker.current?.unlock();
    if (song) speaker.current?.play();
    else speaker.current?.bringMusic();
    setNeedsTap(false);
  }, [song]);

  return { deck, look, lights, ready, song, playing, needsTap, problem, speaker, start };
}

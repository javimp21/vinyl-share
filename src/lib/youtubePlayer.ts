// Minimal typing and loading of the official YouTube IFrame Player API.

export interface YoutubePlayer {
  playVideo: () => void;
  pauseVideo: () => void;
  unMute: () => void;
  setVolume: (volume: number) => void;
  seekTo: (sec: number, allowSeekAhead: boolean) => void;
  getDuration: () => number;
  getVideoData: () => { title?: string };
  destroy: () => void;
}

export const PLAYER_STATE = { ended: 0, playing: 1, paused: 2, buffering: 3 } as const;

interface YoutubeApi {
  Player: new (
    el: HTMLElement,
    opts: {
      videoId: string;
      width: string;
      height: string;
      playerVars: Record<string, string | number>;
      events: {
        onReady: () => void;
        onStateChange: (e: { data: number }) => void;
        onError: (e: { data: number }) => void;
      };
    },
  ) => YoutubePlayer;
}

type ApiWindow = Window & { YT?: YoutubeApi; onYouTubeIframeAPIReady?: () => void };

let loading: Promise<YoutubeApi> | null = null;

export function loadYoutubeApi(): Promise<YoutubeApi> {
  loading ??= new Promise<YoutubeApi>((resolve, reject) => {
    const w = window as ApiWindow;
    w.onYouTubeIframeAPIReady = () => resolve(w.YT!);
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.onerror = () => {
      loading = null;
      script.remove();
      reject(new Error('No se ha podido cargar el reproductor de YouTube.'));
    };
    document.head.append(script);
  });
  return loading;
}

export function youtubeVideoId(url: string): string | null {
  try {
    const u = new URL(url);
    const id =
      u.hostname === 'youtu.be'
        ? u.pathname.split('/')[1]
        : u.searchParams.get('v') || /^\/(?:shorts|embed|live)\/([^/]+)/.exec(u.pathname)?.[1];
    return id && /^[\w-]{11}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

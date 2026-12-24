// Full songs with the official YouTube player. Phones only let it make sound after a tap on it, so
// it starts in sight and leaves the picture once the song is playing.
// YouTube's rules ask for a player that is always in sight: they may block the site for hiding it.

/** Accepts any link the YouTube app or site gives when sharing */
export function videoIdFrom(text: string): string | null {
  return /(?:youtu\.be\/|[?&]v=|\/(?:embed|shorts|live)\/)([\w-]{11})(?![\w-])/.exec(text)?.[1] ?? null;
}

export const playerUrl = (videoId: string) =>
  `https://www.youtube-nocookie.com/embed/${videoId}?${new URLSearchParams({
    enablejsapi: '1',
    origin: location.origin,
    autoplay: '1',
    playsinline: '1',
    rel: '0',
    fs: '0',
  })}`;

export const searchUrl = (song: string) =>
  `https://www.youtube.com/results?${new URLSearchParams({ search_query: song })}`;

export const thumbnailUrl = (videoId: string) => `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`;

export interface SongVideo {
  id: string;
  title: string;
  channel: string;
}

export async function searchSongVideos(query: string): Promise<SongVideo[]> {
  // Lower case, so the same song written in two ways costs a single search
  const res = await fetch(`/api/youtube?${new URLSearchParams({ q: query.toLowerCase() })}`);
  if (!res.ok) throw new Error('search');
  return ((await res.json()) as { videos: SongVideo[] }).videos;
}

export const PLAYING = 1;
export const PAUSED = 2;
export const BUFFERING = 3;

export interface YoutubePlayer {
  getPlayerState(): number;
  getCurrentTime(): number;
  getDuration(): number;
  playVideo(): void;
  pauseVideo(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
}

interface YoutubeApi {
  Player: new (
    iframe: HTMLIFrameElement,
    options: { events: { onReady: () => void; onError: (event: { data: number }) => void } },
  ) => YoutubePlayer;
}

declare global {
  interface Window {
    YT?: YoutubeApi;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let api: Promise<YoutubeApi> | null = null;

export function loadYoutube(): Promise<YoutubeApi> {
  api ??= new Promise<YoutubeApi>((resolve, reject) => {
    window.onYouTubeIframeAPIReady = () => resolve(window.YT!);
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.onerror = () => {
      script.remove();
      api = null;
      reject(new Error('network'));
    };
    document.head.append(script);
  });
  return api;
}

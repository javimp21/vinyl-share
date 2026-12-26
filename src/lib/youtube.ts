import type { TrackResult } from '../types';

// Full songs with the official YouTube player, which stays out of the picture. Phones only let it
// make sound after a tap on it, so our play button lets that first tap through to it.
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

const normalizeText = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase();

const words = (text: string) => {
  const clean = normalizeText(text).replace(/['’`]/g, '');
  const tokens = clean.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  // Handle acronyms like AC/DC -> also emit joined "acdc"
  const slashMatch = clean.match(/\b([a-z0-9]{1,2})\/([a-z0-9]{1,2})\b/gi);
  if (slashMatch) {
    for (const m of slashMatch) tokens.push(m.replace(/\//g, ''));
  }
  return tokens;
};

const UNWANTED_MODIFIERS = [
  'cover',
  'karaoke',
  'instrumental',
  'live',
  'directo',
  'en vivo',
  'slowed',
  'reverb',
  'nightcore',
  '8d',
  'tutorial',
  'reaction',
  'reaccion',
  'remix',
  'sped up',
  '#shorts',
];

const hasPhrase = (haystack: string, phrase: string) => {
  if (phrase.startsWith('#')) return haystack.includes(phrase);
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[^\\p{L}\\p{N}])${escaped}(?:$|[^\\p{L}\\p{N}])`, 'u').test(haystack);
};

/** The search also returns lookalikes, so score matching videos and prefer official/clean audio. */
export function pickSongVideo(videos: SongVideo[], title: string, artist: string): SongVideo | undefined {
  const has = (text: string, wanted: string[]) => {
    if (!wanted.length) return true;
    const found = new Set(words(text));
    return wanted.every((word) => found.has(word));
  };
  const name = title.replace(/[([].*?[)\]]/g, ' ').split(' - ')[0].trim() || title;
  const titleWords = words(name);
  const cleanArtist = artist.replace(/\s*\b(feat|ft)\.?\s.*/i, '').trim() || artist;
  const fullArtistWords = words(cleanArtist);
  const firstArtistWords = words(cleanArtist.split(/,|&/)[0] || cleanArtist);

  const reqTitleNorm = normalizeText(title);

  const matches = videos.filter((v) => {
    const combined = `${v.title} ${v.channel}`;
    return has(combined, titleWords) && (has(combined, fullArtistWords) || has(combined, firstArtistWords));
  });
  if (!matches.length) return undefined;

  let best: SongVideo | undefined;
  let bestScore = -Infinity;
  for (const v of matches) {
    const vTitleNorm = normalizeText(v.title);
    let score = 0;
    if (/ - Topic$/i.test(v.channel) || /VEVO$/i.test(v.channel) || has(v.channel, firstArtistWords)) {
      score += 30;
    }
    if (/official\s+audio|audio\s+oficial/i.test(vTitleNorm)) {
      score += 15;
    }
    for (const mod of UNWANTED_MODIFIERS) {
      if (hasPhrase(vTitleNorm, mod) && !hasPhrase(reqTitleNorm, mod)) {
        score -= 40;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      best = v;
    }
  }
  return best;
}

export const thumbnailUrl = (videoId: string) => `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`;

export interface SongVideo {
  id: string;
  title: string;
  channel: string;
}

const EXTRAS =
  /[([][^)\]]*\b(official|oficial|v[ií]deo|audio|lyrics?|letra|visuali[sz]er|remaster(ed|izado)?|hd|hq|4k)\b[^)\]]*[)\]]/gi;

/** A record for a video that is not in the music catalogue. Most are called "Artist - Song (Official Video)" */
export function trackFromVideo({ id, title, channel }: SongVideo): TrackResult {
  const name = title.replace(EXTRAS, ' ').split(' | ')[0].replace(/\s+/g, ' ').trim() || title;
  const [first, ...rest] = name.split(/\s[-–—]\s/);
  return {
    id: `youtube-${id}`,
    title: rest.length ? rest.join(' - ') : name,
    artist: rest.length ? first : channel.replace(/( - Topic|VEVO)$/, ''),
    album: '',
    coverUrl: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    previewUrl: '',
    source: 'youtube',
    videoId: id,
  };
}

export async function searchSongVideos(query: string): Promise<SongVideo[]> {
  // Normalize so accents, spacing, and casing share one cached search
  const normalized = query
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/\s+/g, ' ');
  const res = await fetch(`/api/youtube?${new URLSearchParams({ q: normalized })}`);
  if (!res.ok) throw new Error('search');
  return ((await res.json()) as { videos: SongVideo[] }).videos;
}

export const ENDED = 0;
export const PLAYING = 1;
export const PAUSED = 2;
export const BUFFERING = 3;

export interface YoutubePlayer {
  getPlayerState(): number;
  getCurrentTime(): number;
  getDuration(): number;
  loadVideoById(videoId: string): void;
  playVideo(): void;
  pauseVideo(): void;
  mute(): void;
  unMute(): void;
  isMuted(): boolean;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  destroy(): void;
}

interface YoutubeApi {
  Player: new (
    iframe: HTMLIFrameElement,
    options: {
      events: {
        onReady: () => void;
        onStateChange?: (event: { data: number }) => void;
        onAutoplayBlocked: () => void;
        onError: () => void;
      };
    },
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
  if (window.YT?.Player) return Promise.resolve(window.YT);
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

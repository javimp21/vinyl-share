export interface SongVideo {
  id: string;
  title: string;
  channel: string;
}

const VIDEO_ID = /^[\w-]{11}$/;
const ENTITIES: Record<string, string> = {
  amp: '&',
  quot: '"',
  '#39': "'",
  '#x27': "'",
  apos: "'",
  lt: '<',
  gt: '>',
};
/** YouTube sends the titles escaped for HTML */
const unescapeHtml = (text = '') =>
  text.replace(/&(amp|quot|#39|#x27|apos|lt|gt);/gi, (_, name: string) => ENTITIES[name.toLowerCase()] ?? _);

export function normalizeYoutubeQuery(q: string): string {
  return q
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/\s+/g, ' ')
    .slice(0, 200);
}

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CACHE_MAX = 500;
const cache = new Map<string, { expiresAt: number; videos: SongVideo[] }>();

/** Videos that may be played on other sites, best match first. */
export async function searchSongVideos(query: string): Promise<SongVideo[]> {
  const normalized = normalizeYoutubeQuery(query);
  if (!normalized) return [];

  const cached = cache.get(normalized);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.videos;
  }

  const key = process.env.YOUTUBE_API_KEY?.trim();
  if (!key) throw new Error('YOUTUBE_API_KEY is missing');
  const params = new URLSearchParams({
    part: 'snippet',
    q: normalized,
    type: 'video',
    videoEmbeddable: 'true',
    videoCategoryId: '10', // music
    regionCode: 'ES',
    maxResults: '10',
  });
  const res = await fetch(`https://www.googleapis.com/youtube/v3/search?${params}`, {
    headers: { 'X-Goog-Api-Key': key },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`YouTube answered ${res.status}`);
  const data = (await res.json()) as {
    items?: Array<{ id?: { videoId?: string }; snippet?: { title?: string; channelTitle?: string } }>;
  };
  const videos = (data.items ?? [])
    .map(({ id, snippet }) => ({
      id: id?.videoId ?? '',
      title: unescapeHtml(snippet?.title),
      channel: unescapeHtml(snippet?.channelTitle),
    }))
    .filter((video) => VIDEO_ID.test(video.id));

  if (videos.length > 0) {
    if (cache.size >= CACHE_MAX) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey !== undefined) cache.delete(oldestKey);
    }
    cache.set(normalized, { expiresAt: Date.now() + CACHE_TTL_MS, videos });
  }
  return videos;
}

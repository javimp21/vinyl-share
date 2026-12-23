// Video search with plain fetch: no binaries, so it also runs as a serverless function.

export interface YoutubeSearchResult {
  id: string;
  title: string;
  channel: string;
  durationSec?: number;
  url: string;
  thumbnailUrl: string;
}

interface VideoRenderer {
  videoId?: string;
  title?: { runs?: Array<{ text?: string }> };
  ownerText?: { runs?: Array<{ text?: string }> };
  lengthText?: { simpleText?: string };
}

const VIDEOS_ONLY = 'EgIQAQ==';
const CACHE_TTL_MS = 5 * 60 * 1000;
const cache = new Map<string, { ts: number; results: YoutubeSearchResult[] }>();

function collectVideos(node: unknown, out: VideoRenderer[]): void {
  if (Array.isArray(node)) {
    for (const item of node) collectVideos(item, out);
  } else if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      if (key === 'videoRenderer') out.push(value as VideoRenderer);
      else collectVideos(value, out);
    }
  }
}

const joinRuns = (text?: { runs?: Array<{ text?: string }> }) =>
  (text?.runs ?? []).map((r) => r.text ?? '').join('');

export async function searchYoutubeVideos(query: string, limit = 5): Promise<YoutubeSearchResult[]> {
  const q = query.trim().replace(/\s+/g, ' ');
  if (!q) return [];
  const max = Math.max(1, Math.min(8, Math.round(limit) || 5));
  const cacheKey = `${max}|${q.toLowerCase()}`;
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) return cached.results;

  const res = await fetch('https://www.youtube.com/youtubei/v1/search?prettyPrint=false', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      context: { client: { clientName: 'WEB', clientVersion: '2.20250101.00.00', hl: 'es', gl: 'ES' } },
      query: q,
      params: VIDEOS_ONLY,
    }),
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) throw new Error(`YouTube search HTTP ${res.status}`);

  const found: VideoRenderer[] = [];
  collectVideos(((await res.json()) as { contents?: unknown }).contents, found);
  const results = found
    // Live streams have no length
    .filter((v) => v.videoId && v.title && v.lengthText?.simpleText)
    .slice(0, max)
    .map((v) => ({
      id: v.videoId!,
      title: joinRuns(v.title),
      channel: joinRuns(v.ownerText) || 'YouTube',
      durationSec: v.lengthText!.simpleText!.split(':').reduce((acc, part) => acc * 60 + Number(part), 0),
      url: `https://www.youtube.com/watch?v=${v.videoId}`,
      thumbnailUrl: `https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg`,
    }));

  if (cache.size > 200) cache.clear();
  cache.set(cacheKey, { ts: Date.now(), results });
  return results;
}

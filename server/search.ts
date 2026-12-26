import { createHash } from 'node:crypto';

export interface TrackResult {
  id: string;
  title: string;
  artist: string;
  album: string;
  coverUrl: string;
  previewUrl: string;
  releaseYear?: number;
  durationMs?: number;
  trackNumber?: number;
  source: 'itunes' | 'deezer';
}

export type AlbumRecordType = 'album' | 'ep' | 'single';

export interface ArtistResult {
  id: string;
  name: string;
  imageUrl?: string;
  genre?: string;
  itunesId?: string;
  deezerId?: string;
  strongMatch?: boolean;
}

export interface AlbumResult {
  id: string;
  title: string;
  artist: string;
  coverUrl: string;
  releaseYear?: number;
  releaseDate?: string;
  trackCount?: number;
  recordType: AlbumRecordType;
  itunesId?: string;
  deezerId?: string;
  strongMatch?: boolean;
}

export interface SearchResponse {
  results: TrackResult[];
  artists: ArtistResult[];
  albums: AlbumResult[];
}

interface ItunesItem {
  wrapperType?: string;
  kind?: string;
  trackId?: number;
  trackName?: string;
  trackNumber?: number;
  discNumber?: number;
  artistId?: number;
  artistName?: string;
  primaryGenreName?: string;
  collectionId?: number;
  collectionName?: string;
  collectionType?: string;
  trackCount?: number;
  artworkUrl100?: string;
  previewUrl?: string;
  releaseDate?: string;
  trackTimeMillis?: number;
}

interface DeezerArtistItem {
  id?: number;
  name?: string;
  picture_medium?: string;
  picture_big?: string;
  nb_fan?: number;
}

interface DeezerAlbumItem {
  id?: number;
  title?: string;
  cover_xl?: string;
  cover_big?: string;
  cover_medium?: string;
  release_date?: string;
  nb_tracks?: number;
  record_type?: string;
  artist?: { id?: number; name?: string };
}

interface DeezerTrackItem {
  id?: number;
  title?: string;
  duration?: number;
  track_position?: number;
  disk_number?: number;
  preview?: string;
  artist?: { name?: string };
}

interface DeezerAlbumDetail extends DeezerAlbumItem {
  tracks?: { data?: DeezerTrackItem[]; total?: number };
}

interface DeezerItem {
  id?: number;
  title?: string;
  duration?: number;
  rank?: number;
  preview?: string;
  artist?: { name?: string };
  album?: { title?: string; cover_xl?: string; cover_big?: string; cover_medium?: string };
}

interface RankedCandidate {
  track: TrackResult;
  providerRank: number;
  deezerRank?: number;
}

const STOP_WORDS = new Set([
  'el', 'la', 'los', 'las', 'un', 'una', 'de', 'del', 'y', 'e', 'a', 'en',
  'the', 'of', 'and', 'in', 'on', 'to',
]);

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripLeadingArticle(norm: string): string {
  const stripped = norm.replace(/^(el|la|los|las|un|una|unos|unas|the|a|an)\s+/, '').trim();
  return stripped || norm;
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 2) return 3;
  const rows = a.length + 1;
  const cols = b.length + 1;
  let prev = new Array<number>(cols);
  let curr = new Array<number>(cols);
  for (let j = 0; j < cols; j++) prev[j] = j;
  for (let i = 1; i < rows; i++) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j < cols; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[cols - 1];
}

function isSingleOrEp(album: string, title: string): boolean {
  if (/\b(single|ep)\b/i.test(album)) return true;
  const normAlbum = normalizeText(album);
  const normTitle = normalizeText(title);
  return Boolean(normAlbum && normTitle && normAlbum === normTitle);
}

function isCompilationAlbum(album: string): boolean {
  return /\b(best\s*of|greatest\s*hits|exitos|anthology|antologia|collection|coleccion|essentials|imprescindibles|recordings|folk\s*music|vol\s*\d+|super\s*hits)\b/i.test(
    normalizeText(album),
  );
}

function albumQuality(track: TrackResult): number {
  if (!isSingleOrEp(track.album, track.title) && !isCompilationAlbum(track.album)) return 2;
  if (isSingleOrEp(track.album, track.title)) return 1;
  return 0;
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 8000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'VinylShareATLP70XBT/1.0 (local)',
        Accept: 'application/json',
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from ${url}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

async function searchItunes(query: string, country?: string): Promise<RankedCandidate[]> {
  const encoded = encodeURIComponent(query);
  const countryParam = country ? `&country=${encodeURIComponent(country)}&lang=es_es` : '';
  const url = `https://itunes.apple.com/search?term=${encoded}${countryParam}&media=music&entity=song&limit=25`;
  const data = await fetchJsonWithTimeout<{ results?: ItunesItem[] }>(url);
  const results = data.results ?? [];

  const out: RankedCandidate[] = [];
  results.forEach((item, idx) => {
    if (!item.previewUrl || !item.trackName || !item.artistName) return;
    const year = item.releaseDate ? Number(item.releaseDate.slice(0, 4)) : undefined;
    const hiResCover = item.artworkUrl100
      ? item.artworkUrl100.replace(/\d+x\d+bb(\.\w+)?$/, '1000x1000bb$1')
      : '';
    out.push({
      providerRank: idx,
      track: {
        id: `itunes-${item.trackId ?? `${item.artistName}-${item.trackName}`}`,
        title: item.trackName,
        artist: item.artistName,
        album: item.collectionName ?? item.trackName,
        coverUrl: hiResCover,
        previewUrl: item.previewUrl,
        releaseYear: Number.isFinite(year) ? year : undefined,
        durationMs: item.trackTimeMillis,
        source: 'itunes' as const,
      },
    });
  });
  return out;
}

async function searchDeezer(query: string): Promise<RankedCandidate[]> {
  const encoded = encodeURIComponent(query);
  const url = `https://api.deezer.com/search?q=${encoded}&limit=25`;
  const data = await fetchJsonWithTimeout<{ data?: DeezerItem[] }>(url);
  const results = data.data ?? [];

  const out: RankedCandidate[] = [];
  results.forEach((item, idx) => {
    if (!item.preview || !item.title || !item.artist?.name) return;
    out.push({
      providerRank: idx,
      deezerRank: item.rank,
      track: {
        id: `deezer-${item.id ?? `${item.artist.name}-${item.title}`}`,
        title: item.title,
        artist: item.artist.name,
        album: item.album?.title ?? item.title,
        coverUrl:
          item.album?.cover_xl || item.album?.cover_big || item.album?.cover_medium || '',
        previewUrl: item.preview,
        durationMs: item.duration ? item.duration * 1000 : undefined,
        source: 'deezer' as const,
      },
    });
  });
  return out;
}

function scoreCandidate(
  cand: RankedCandidate,
  normQuery: string,
  coreQuery: string,
  tokens: string[],
  meaningfulTokens: string[],
): { textScore: number; providerScore: number } {
  const { track } = cand;
  const normTitle = normalizeText(track.title);
  const coreTitle = stripLeadingArticle(normTitle);
  const normArtist = normalizeText(track.artist);
  const normAlbum = normalizeText(track.album);
  const combined = `${normTitle} ${normArtist}`;
  const combinedWordList = combined.split(' ').filter(Boolean);
  const combinedWords = new Set(combinedWordList);
  const activeTokens = meaningfulTokens.length > 0 ? meaningfulTokens : tokens;

  let matchedTokens = 0;
  let textScore = 0;

  for (const tok of activeTokens) {
    if (combinedWords.has(tok)) {
      matchedTokens++;
      textScore += 16;
    } else if (normTitle.includes(tok) || normArtist.includes(tok)) {
      matchedTokens++;
      textScore += 11;
    } else if (
      tok.length >= 4 &&
      combinedWordList.some((w) => levenshtein(tok, w) <= (tok.length >= 7 ? 2 : 1))
    ) {
      matchedTokens++;
      textScore += 10;
    } else if (normAlbum.includes(tok)) {
      textScore += 4;
    }
  }

  if (activeTokens.length > 0 && matchedTokens === activeTokens.length) {
    textScore += 36;
  } else if (activeTokens.length > 1) {
    textScore += (matchedTokens / activeTokens.length) * 20;
  }

  // Balanced, article-insensitive phrase matching
  if (normTitle === normQuery) {
    textScore += 25;
  } else if (coreTitle === coreQuery && coreQuery.length >= 2) {
    textScore += 22;
  } else if (
    normTitle.includes(normQuery) ||
    (coreQuery.length >= 3 && coreTitle.includes(coreQuery))
  ) {
    textScore += 16;
  } else if (normTitle.length >= 4 && normQuery.includes(normTitle)) {
    textScore += 18;
  }

  if (normArtist.length >= 3 && normQuery.includes(normArtist)) {
    textScore += 20;
  }
  if (
    `${normTitle} ${normArtist}`.includes(normQuery) ||
    `${normArtist} ${normTitle}`.includes(normQuery)
  ) {
    textScore += 18;
  }

  // Mild penalties for covers/variants when query doesn't request them
  const asksVariant =
    /remix|live|directo|en\s+vivo|instrumental|karaoke|cover|acustic|acoustic|version|demo/i.test(
      normQuery,
    );
  if (!asksVariant) {
    if (/\b(karaoke|tribute|lullaby|piano version|originally performed)\b/i.test(combined)) {
      textScore -= 40;
    }
    if (/\b(demo|instrumental|remix|live|en vivo|acoustic|acustico|acustica)\b/i.test(normTitle)) {
      textScore -= 14;
    }
  }

  // Provider rank / popularity score
  let providerScore = 0;
  if (track.source === 'itunes') {
    providerScore = Math.max(0, 48 - cand.providerRank * 3.2);
  } else {
    providerScore = Math.max(0, 34 - cand.providerRank * 2.4);
    if (cand.deezerRank && cand.deezerRank !== 100000 && cand.deezerRank > 120000) {
      providerScore += Math.min(10, Math.log10(cand.deezerRank / 100000) * 14);
    }
  }

  return { textScore, providerScore };
}

function dedupeAndRank(candidates: RankedCandidate[], query: string): TrackResult[] {
  const normQuery = normalizeText(query);
  const coreQuery = stripLeadingArticle(normQuery);
  const tokens = Array.from(new Set(normQuery.split(' ').filter((t) => t.length >= 1)));
  const meaningfulTokens = tokens.filter((t) => !STOP_WORDS.has(t));

  const groups = new Map<
    string,
    {
      chosen: TrackResult;
      bestTextScore: number;
      bestProviderScore: number;
      sources: Set<'itunes' | 'deezer'>;
    }
  >();

  for (const cand of candidates) {
    const key = `${normalizeText(cand.track.artist)}|${normalizeText(cand.track.title)}`;
    const { textScore, providerScore } = scoreCandidate(
      cand,
      normQuery,
      coreQuery,
      tokens,
      meaningfulTokens,
    );
    const existing = groups.get(key);
    if (!existing) {
      groups.set(key, {
        chosen: cand.track,
        bestTextScore: textScore,
        bestProviderScore: providerScore,
        sources: new Set([cand.track.source]),
      });
    } else {
      existing.bestTextScore = Math.max(existing.bestTextScore, textScore);
      existing.bestProviderScore = Math.max(existing.bestProviderScore, providerScore);
      existing.sources.add(cand.track.source);
      if (
        (cand.track.source === 'itunes' && existing.chosen.source !== 'itunes') ||
        (cand.track.source === existing.chosen.source &&
          albumQuality(cand.track) > albumQuality(existing.chosen))
      ) {
        existing.chosen = cand.track;
      }
    }
  }

  return Array.from(groups.values())
    .map((g) => ({
      track: g.chosen,
      score:
        g.bestTextScore +
        g.bestProviderScore +
        (g.sources.size > 1 ? 22 : 0) +
        (g.chosen.source === 'itunes' ? 4 : 0),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 15)
    .map((entry) => entry.track);
}

export async function searchTracks(query: string): Promise<TrackResult[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const [itunesEsRes, deezerRes] = await Promise.allSettled([
    searchItunes(trimmed, 'ES'),
    searchDeezer(trimmed),
  ]);

  const combined: RankedCandidate[] = [];
  if (itunesEsRes.status === 'fulfilled') combined.push(...itunesEsRes.value);
  if (deezerRes.status === 'fulfilled') combined.push(...deezerRes.value);

  // Fallback to default iTunes storefront only if both ES and Deezer returned empty
  if (combined.length === 0) {
    try {
      const itunesUs = await searchItunes(trimmed);
      combined.push(...itunesUs);
    } catch {
      // ignore
    }
  }

  // Fallback retry without stop-words for multi-word queries that still returned empty
  if (combined.length === 0) {
    const normQuery = normalizeText(trimmed);
    const meaningful = Array.from(
      new Set(normQuery.split(' ').filter((t) => t.length >= 1 && !STOP_WORDS.has(t))),
    );
    const strippedQuery = meaningful.join(' ');
    if (strippedQuery && strippedQuery !== normQuery) {
      const [retryIt, retryDz] = await Promise.allSettled([
        searchItunes(strippedQuery, 'ES'),
        searchDeezer(strippedQuery),
      ]);
      if (retryIt.status === 'fulfilled') combined.push(...retryIt.value);
      if (retryDz.status === 'fulfilled') combined.push(...retryDz.value);
    }
  }

  return dedupeAndRank(combined, trimmed);
}

function stripReleaseSuffix(title: string): string {
  return title.replace(/\s*[-–—]\s*(single|ep)\s*$/i, '').trim() || title.trim();
}

function upscaleItunesArtwork(url?: string): string {
  return url ? url.replace(/\d+x\d+bb(\.\w+)?$/, '1000x1000bb$1') : '';
}

function parseReleaseYear(dateStr?: string): number | undefined {
  if (!dateStr || dateStr.length < 4) return undefined;
  const year = Number(dateStr.slice(0, 4));
  return Number.isFinite(year) && year > 1900 ? year : undefined;
}

function normalizeReleaseDate(dateStr?: string): string | undefined {
  if (!dateStr) return undefined;
  const m = dateStr.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : undefined;
}

function classifyItunesRelease(collectionName: string, trackCount?: number): AlbumRecordType {
  if (/\s*[-–—]\s*single\b/i.test(collectionName)) return 'single';
  if (/\s*[-–—]\s*ep\b/i.test(collectionName)) return 'ep';
  if (trackCount !== undefined && trackCount <= 2) return 'single';
  if (trackCount !== undefined && trackCount <= 6) return 'ep';
  return 'album';
}

function classifyDeezerRecordType(recordType?: string, trackCount?: number): AlbumRecordType {
  const lower = (recordType ?? '').toLowerCase();
  if (lower === 'single') return 'single';
  if (lower === 'ep') return 'ep';
  if (lower === 'album') return 'album';
  if (trackCount !== undefined && trackCount <= 2) return 'single';
  if (trackCount !== undefined && trackCount <= 6) return 'ep';
  return 'album';
}

function hasExplicitItunesTag(collectionName: string): boolean {
  return /\s*[-–—]\s*(single|ep)\b/i.test(collectionName);
}

function matchTokensAgainst(text: string, tokens: string[]): number {
  const norm = normalizeText(text);
  if (!norm || tokens.length === 0) return 0;
  const words = norm.split(' ').filter(Boolean);
  const wordSet = new Set(words);
  let matched = 0;
  for (const tok of tokens) {
    if (wordSet.has(tok) || norm.includes(tok)) {
      matched++;
    } else if (
      tok.length >= 4 &&
      words.some((w) => levenshtein(tok, w) <= (tok.length >= 7 ? 2 : 1))
    ) {
      matched++;
    }
  }
  return matched;
}

interface ArtistCandidate {
  name: string;
  imageUrl?: string;
  genre?: string;
  itunesId?: string;
  deezerId?: string;
  fans: number;
  providerRank: number;
  source: 'itunes' | 'deezer';
}

interface AlbumCandidate {
  rawTitle: string;
  title: string;
  artist: string;
  coverUrl: string;
  releaseDate?: string;
  releaseYear?: number;
  trackCount?: number;
  recordType: AlbumRecordType;
  explicitTag: boolean;
  itunesId?: string;
  deezerId?: string;
  providerRank: number;
  source: 'itunes' | 'deezer';
  deezerCompile?: boolean;
}

async function searchItunesArtists(query: string, country = 'ES'): Promise<ArtistCandidate[]> {
  const encoded = encodeURIComponent(query);
  const url = `https://itunes.apple.com/search?term=${encoded}&country=${encodeURIComponent(country)}&lang=es_es&media=music&entity=musicArtist&limit=6`;
  const data = await fetchJsonWithTimeout<{ results?: ItunesItem[] }>(url);
  const out: ArtistCandidate[] = [];
  (data.results ?? []).forEach((item, idx) => {
    if (!item.artistId || !item.artistName) return;
    out.push({
      name: item.artistName,
      genre: item.primaryGenreName,
      itunesId: String(item.artistId),
      fans: 0,
      providerRank: idx,
      source: 'itunes',
    });
  });
  return out;
}

async function searchDeezerArtists(query: string): Promise<ArtistCandidate[]> {
  const encoded = encodeURIComponent(query);
  const url = `https://api.deezer.com/search/artist?q=${encoded}&limit=6`;
  const data = await fetchJsonWithTimeout<{ data?: DeezerArtistItem[] }>(url);
  const out: ArtistCandidate[] = [];
  (data.data ?? []).forEach((item, idx) => {
    if (!item.id || !item.name) return;
    out.push({
      name: item.name,
      imageUrl: item.picture_medium || item.picture_big,
      deezerId: String(item.id),
      fans: item.nb_fan ?? 0,
      providerRank: idx,
      source: 'deezer',
    });
  });
  return out;
}

async function searchItunesAlbums(query: string, country = 'ES'): Promise<AlbumCandidate[]> {
  const encoded = encodeURIComponent(query);
  const url = `https://itunes.apple.com/search?term=${encoded}&country=${encodeURIComponent(country)}&lang=es_es&media=music&entity=album&limit=12`;
  const data = await fetchJsonWithTimeout<{ results?: ItunesItem[] }>(url);
  const out: AlbumCandidate[] = [];
  (data.results ?? []).forEach((item, idx) => {
    if (!item.collectionId || !item.collectionName || !item.artistName) return;
    out.push({
      rawTitle: item.collectionName,
      title: stripReleaseSuffix(item.collectionName),
      artist: item.artistName,
      coverUrl: upscaleItunesArtwork(item.artworkUrl100),
      releaseDate: normalizeReleaseDate(item.releaseDate),
      releaseYear: parseReleaseYear(item.releaseDate),
      trackCount: item.trackCount,
      recordType: classifyItunesRelease(item.collectionName, item.trackCount),
      explicitTag: hasExplicitItunesTag(item.collectionName),
      itunesId: String(item.collectionId),
      providerRank: idx,
      source: 'itunes',
    });
  });
  return out;
}

async function searchDeezerAlbums(query: string): Promise<AlbumCandidate[]> {
  const encoded = encodeURIComponent(query);
  const url = `https://api.deezer.com/search/album?q=${encoded}&limit=12`;
  const data = await fetchJsonWithTimeout<{ data?: DeezerAlbumItem[] }>(url);
  const out: AlbumCandidate[] = [];
  (data.data ?? []).forEach((item, idx) => {
    if (!item.id || !item.title || !item.artist?.name) return;
    out.push({
      rawTitle: item.title,
      title: stripReleaseSuffix(item.title),
      artist: item.artist.name,
      coverUrl: item.cover_xl || item.cover_big || item.cover_medium || '',
      releaseDate: normalizeReleaseDate(item.release_date),
      releaseYear: parseReleaseYear(item.release_date),
      trackCount: item.nb_tracks,
      recordType: classifyDeezerRecordType(item.record_type, item.nb_tracks),
      explicitTag: false,
      deezerId: String(item.id),
      providerRank: idx,
      source: 'deezer',
      deezerCompile: item.record_type === 'compile',
    });
  });
  return out;
}

function dedupeAndRankArtists(candidates: ArtistCandidate[], query: string): ArtistResult[] {
  const normQuery = normalizeText(query);
  const tokens = Array.from(new Set(normQuery.split(' ').filter((t) => t.length >= 1)));
  const meaningful = tokens.filter((t) => !STOP_WORDS.has(t));
  const activeTokens = meaningful.length > 0 ? meaningful : tokens;

  const groups = new Map<
    string,
    {
      name: string;
      imageUrl?: string;
      genre?: string;
      itunesId?: string;
      deezerId?: string;
      fans: number;
      bestProviderScore: number;
    }
  >();

  for (const c of candidates) {
    const key = normalizeText(c.name);
    if (!key) continue;
    const provScore =
      c.source === 'itunes'
        ? Math.max(0, 28 - c.providerRank * 4)
        : Math.max(0, 22 - c.providerRank * 3.5);
    const existing = groups.get(key);
    if (!existing) {
      groups.set(key, {
        name: c.name,
        imageUrl: c.imageUrl,
        genre: c.genre,
        itunesId: c.itunesId,
        deezerId: c.deezerId,
        fans: c.fans,
        bestProviderScore: provScore,
      });
    } else {
      if (!existing.imageUrl && c.imageUrl) existing.imageUrl = c.imageUrl;
      if (!existing.genre && c.genre) existing.genre = c.genre;
      if (!existing.itunesId && c.itunesId) existing.itunesId = c.itunesId;
      if (!existing.deezerId && c.deezerId) existing.deezerId = c.deezerId;
      if (c.fans > existing.fans) existing.fans = c.fans;
      if (provScore > existing.bestProviderScore) existing.bestProviderScore = provScore;
    }
  }

  const ranked: Array<{ item: ArtistResult; score: number }> = [];
  for (const [normName, g] of groups.entries()) {
    const matchedTokens = matchTokensAgainst(g.name, activeTokens);
    // Drop unrelated similar-artist padding returned by Deezer
    if (matchedTokens === 0) continue;

    let score = (matchedTokens / Math.max(1, activeTokens.length)) * 45 + g.bestProviderScore;
    if (normName === normQuery) score += 40;
    else if (normQuery.length >= 2 && normName.includes(normQuery)) score += 22;
    if (g.itunesId && g.deezerId) score += 20;
    if (g.fans > 0) score += Math.min(10, Math.log10(Math.max(10, g.fans)) * 2);

    const strongMatch =
      normName === normQuery ||
      (normQuery.length >= 3 && normName.includes(normQuery)) ||
      (activeTokens.length > 0 && matchedTokens === activeTokens.length);

    const id = g.itunesId ? `artist-itunes-${g.itunesId}` : `artist-deezer-${g.deezerId}`;
    ranked.push({
      score,
      item: {
        id,
        name: g.name,
        imageUrl: g.imageUrl,
        genre: g.genre,
        itunesId: g.itunesId,
        deezerId: g.deezerId,
        strongMatch,
      },
    });
  }

  return ranked
    .sort((a, b) => b.score - a.score)
    .slice(0, 6)
    .map((r) => r.item);
}

function mergeAlbumCandidateInto(
  groups: Map<
    string,
    {
      title: string;
      artist: string;
      coverUrl: string;
      releaseDate?: string;
      releaseYear?: number;
      trackCount?: number;
      recordType: AlbumRecordType;
      explicitItunesTag: boolean;
      hasDeezerType: boolean;
      itunesId?: string;
      deezerId?: string;
      bestProviderScore: number;
      deezerCompile?: boolean;
    }
  >,
  key: string,
  c: AlbumCandidate,
  provScore: number,
): void {
  const existing = groups.get(key);
  if (!existing) {
    groups.set(key, {
      title: c.title,
      artist: c.artist,
      coverUrl: c.coverUrl,
      releaseDate: c.releaseDate,
      releaseYear: c.releaseYear,
      trackCount: c.trackCount,
      recordType: c.recordType,
      explicitItunesTag: c.source === 'itunes' && c.explicitTag,
      hasDeezerType: c.source === 'deezer',
      itunesId: c.itunesId,
      deezerId: c.deezerId,
      bestProviderScore: provScore,
      deezerCompile: c.deezerCompile,
    });
    return;
  }

  if (c.source === 'itunes' && c.coverUrl) {
    existing.coverUrl = c.coverUrl;
  } else if (!existing.coverUrl && c.coverUrl) {
    existing.coverUrl = c.coverUrl;
  }
  if (!existing.itunesId && c.itunesId) existing.itunesId = c.itunesId;
  if (!existing.deezerId && c.deezerId) existing.deezerId = c.deezerId;
  if (!existing.releaseDate && c.releaseDate) existing.releaseDate = c.releaseDate;
  if (!existing.releaseYear && c.releaseYear) existing.releaseYear = c.releaseYear;
  if ((!existing.trackCount || (c.trackCount && c.trackCount > existing.trackCount)) && c.trackCount) {
    existing.trackCount = c.trackCount;
  }
  if (c.source === 'itunes' && c.explicitTag) {
    existing.explicitItunesTag = true;
    existing.recordType = c.recordType;
  } else if (c.source === 'deezer' && !existing.explicitItunesTag) {
    existing.recordType = c.recordType;
    existing.hasDeezerType = true;
    if (c.deezerCompile !== undefined) existing.deezerCompile = c.deezerCompile;
  }
  if (provScore > existing.bestProviderScore) {
    existing.bestProviderScore = provScore;
  }
}

function dedupeAndRankAlbums(candidates: AlbumCandidate[], query: string): AlbumResult[] {
  const normQuery = normalizeText(query);
  const coreQuery = stripLeadingArticle(normQuery);
  const tokens = Array.from(new Set(normQuery.split(' ').filter((t) => t.length >= 1)));
  const meaningful = tokens.filter((t) => !STOP_WORDS.has(t));
  const activeTokens = meaningful.length > 0 ? meaningful : tokens;

  const groups = new Map<
    string,
    {
      title: string;
      artist: string;
      coverUrl: string;
      releaseDate?: string;
      releaseYear?: number;
      trackCount?: number;
      recordType: AlbumRecordType;
      explicitItunesTag: boolean;
      hasDeezerType: boolean;
      itunesId?: string;
      deezerId?: string;
      bestProviderScore: number;
      deezerCompile?: boolean;
    }
  >();

  for (const c of candidates) {
    const key = `${normalizeText(c.artist)}|${normalizeText(c.title)}`;
    const provScore =
      c.source === 'itunes'
        ? Math.max(0, 26 - c.providerRank * 2.5)
        : Math.max(0, 22 - c.providerRank * 2.0);
    mergeAlbumCandidateInto(groups, key, c, provScore);
  }

  const ranked: Array<{ item: AlbumResult; score: number }> = [];
  for (const g of groups.values()) {
    const titleMatchedTokens = matchTokensAgainst(g.title, activeTokens);
    const combinedMatchedTokens = matchTokensAgainst(`${g.title} ${g.artist}`, activeTokens);
    if (combinedMatchedTokens === 0) continue;

    const normAlbum = normalizeText(g.title);
    const coreAlbum = stripLeadingArticle(normAlbum);
    let score =
      (combinedMatchedTokens / Math.max(1, activeTokens.length)) * 34 +
      (titleMatchedTokens / Math.max(1, activeTokens.length)) * 22 +
      g.bestProviderScore;

    if (coreAlbum === coreQuery && coreQuery.length >= 2) score += 32;
    else if (coreQuery.length >= 3 && coreAlbum.includes(coreQuery)) score += 18;
    if (g.recordType === 'album') score += 10;
    else if (g.recordType === 'ep') score += 4;
    if (g.itunesId && g.deezerId) score += 18;

    const strongMatch =
      g.recordType !== 'single' &&
      titleMatchedTokens > 0 &&
      ((coreAlbum === coreQuery && coreQuery.length >= 2) ||
        (coreQuery.length >= 4 && coreAlbum.includes(coreQuery)) ||
        (activeTokens.length > 0 && combinedMatchedTokens === activeTokens.length));

    const id = g.itunesId ? `album-itunes-${g.itunesId}` : `album-deezer-${g.deezerId}`;
    ranked.push({
      score,
      item: {
        id,
        title: g.title,
        artist: g.artist,
        coverUrl: g.coverUrl,
        releaseDate: g.releaseDate,
        releaseYear: g.releaseYear,
        trackCount: g.trackCount,
        recordType: g.recordType,
        itunesId: g.itunesId,
        deezerId: g.deezerId,
        strongMatch,
      },
    });
  }

  return ranked
    .sort((a, b) => b.score - a.score)
    .slice(0, 10)
    .map((r) => r.item);
}

export async function searchCatalog(query: string): Promise<SearchResponse> {
  const trimmed = query.trim();
  if (!trimmed) {
    return { results: [], artists: [], albums: [] };
  }

  const [tracksRes, itArtistsRes, dzArtistsRes, itAlbumsRes, dzAlbumsRes] = await Promise.allSettled([
    searchTracks(trimmed),
    searchItunesArtists(trimmed, 'ES'),
    searchDeezerArtists(trimmed),
    searchItunesAlbums(trimmed, 'ES'),
    searchDeezerAlbums(trimmed),
  ]);

  const artistCandidates: ArtistCandidate[] = [];
  if (itArtistsRes.status === 'fulfilled') artistCandidates.push(...itArtistsRes.value);
  if (dzArtistsRes.status === 'fulfilled') artistCandidates.push(...dzArtistsRes.value);

  const albumCandidates: AlbumCandidate[] = [];
  if (itAlbumsRes.status === 'fulfilled') albumCandidates.push(...itAlbumsRes.value);
  if (dzAlbumsRes.status === 'fulfilled') albumCandidates.push(...dzAlbumsRes.value);

  return {
    results: tracksRes.status === 'fulfilled' ? tracksRes.value : [],
    artists: dedupeAndRankArtists(artistCandidates, trimmed),
    albums: dedupeAndRankAlbums(albumCandidates, trimmed),
  };
}

export async function getArtistReleases(params: {
  itunesId?: string;
  deezerId?: string;
}): Promise<{ albums: AlbumResult[]; singles: AlbumResult[] }> {
  const tasks: Array<Promise<AlbumCandidate[]>> = [];

  if (params.itunesId) {
    const itId = params.itunesId;
    tasks.push(
      fetchJsonWithTimeout<{ results?: ItunesItem[] }>(
        `https://itunes.apple.com/lookup?id=${encodeURIComponent(itId)}&entity=album&country=ES&lang=es_es&limit=60`,
      ).then((data) => {
        const out: AlbumCandidate[] = [];
        (data.results ?? []).forEach((item, idx) => {
          if (item.wrapperType !== 'collection' || !item.collectionId || !item.collectionName) {
            return;
          }
          out.push({
            rawTitle: item.collectionName,
            title: stripReleaseSuffix(item.collectionName),
            artist: item.artistName ?? '',
            coverUrl: upscaleItunesArtwork(item.artworkUrl100),
            releaseDate: normalizeReleaseDate(item.releaseDate),
            releaseYear: parseReleaseYear(item.releaseDate),
            trackCount: item.trackCount,
            recordType: classifyItunesRelease(item.collectionName, item.trackCount),
            explicitTag: hasExplicitItunesTag(item.collectionName),
            itunesId: String(item.collectionId),
            providerRank: idx,
            source: 'itunes',
          });
        });
        return out;
      }),
    );
  }

  if (params.deezerId) {
    const dzId = params.deezerId;
    tasks.push(
      fetchJsonWithTimeout<{ data?: DeezerAlbumItem[] }>(
        `https://api.deezer.com/artist/${encodeURIComponent(dzId)}/albums?limit=60`,
      ).then((data) => {
        const raw = (data.data ?? []).filter((item) => item.id && item.title);
        const hasNonCompile = raw.some((item) => item.record_type !== 'compile');
        const filtered = hasNonCompile ? raw.filter((item) => item.record_type !== 'compile') : raw;
        return filtered.map((item, idx) => ({
          rawTitle: item.title!,
          title: stripReleaseSuffix(item.title!),
          artist: item.artist?.name ?? '',
          coverUrl: item.cover_xl || item.cover_big || item.cover_medium || '',
          releaseDate: normalizeReleaseDate(item.release_date),
          releaseYear: parseReleaseYear(item.release_date),
          trackCount: item.nb_tracks,
          recordType: classifyDeezerRecordType(item.record_type, item.nb_tracks),
          explicitTag: false,
          deezerId: String(item.id),
          providerRank: idx,
          source: 'deezer' as const,
          deezerCompile: item.record_type === 'compile',
        }));
      }),
    );
  }

  const settled = await Promise.allSettled(tasks);
  const allCandidates: AlbumCandidate[] = [];
  for (const res of settled) {
    if (res.status === 'fulfilled') allCandidates.push(...res.value);
  }

  // Fallback artist name from whichever source supplied it
  const fallbackArtist = allCandidates.find((c) => c.artist)?.artist ?? '';

  const groups = new Map<
    string,
    {
      title: string;
      artist: string;
      coverUrl: string;
      releaseDate?: string;
      releaseYear?: number;
      trackCount?: number;
      recordType: AlbumRecordType;
      explicitItunesTag: boolean;
      hasDeezerType: boolean;
      itunesId?: string;
      deezerId?: string;
      bestProviderScore: number;
      deezerCompile?: boolean;
    }
  >();

  for (const c of allCandidates) {
    const key = normalizeText(c.title);
    if (!key) continue;
    mergeAlbumCandidateInto(groups, key, { ...c, artist: c.artist || fallbackArtist }, 0);
  }

  const sortNewest = (a: AlbumResult, b: AlbumResult): number => {
    const da = a.releaseDate || String(a.releaseYear || 0);
    const db = b.releaseDate || String(b.releaseYear || 0);
    if (db !== da) return db.localeCompare(da);
    return (b.trackCount ?? 0) - (a.trackCount ?? 0);
  };

  const albums: AlbumResult[] = [];
  const singles: AlbumResult[] = [];
  for (const g of groups.values()) {
    const item: AlbumResult = {
      id: g.itunesId ? `album-itunes-${g.itunesId}` : `album-deezer-${g.deezerId}`,
      title: g.title,
      artist: g.artist || fallbackArtist,
      coverUrl: g.coverUrl,
      releaseDate: g.releaseDate,
      releaseYear: g.releaseYear,
      trackCount: g.trackCount,
      recordType: g.recordType,
      itunesId: g.itunesId,
      deezerId: g.deezerId,
    };
    if (item.recordType === 'album') albums.push(item);
    else singles.push(item);
  }

  albums.sort(sortNewest);
  singles.sort(sortNewest);
  return { albums, singles };
}

export async function getAlbumTracks(params: {
  itunesId?: string;
  deezerId?: string;
}): Promise<{ album?: AlbumResult; tracks: TrackResult[] }> {
  let album: AlbumResult | undefined;
  let tracks: TrackResult[] = [];

  if (params.itunesId) {
    try {
      const data = await fetchJsonWithTimeout<{ results?: ItunesItem[] }>(
        `https://itunes.apple.com/lookup?id=${encodeURIComponent(params.itunesId)}&entity=song&country=ES&lang=es_es&limit=60`,
      );
      const rows = data.results ?? [];
      const col = rows.find((r) => r.wrapperType === 'collection');
      if (col && col.collectionId && col.collectionName) {
        album = {
          id: `album-itunes-${col.collectionId}`,
          title: stripReleaseSuffix(col.collectionName),
          artist: col.artistName ?? '',
          coverUrl: upscaleItunesArtwork(col.artworkUrl100),
          releaseDate: normalizeReleaseDate(col.releaseDate),
          releaseYear: parseReleaseYear(col.releaseDate),
          trackCount: col.trackCount,
          recordType: classifyItunesRelease(col.collectionName, col.trackCount),
          itunesId: String(col.collectionId),
          deezerId: params.deezerId,
        };
      }

      const rawTracks = rows
        .filter((r) => r.wrapperType === 'track' && r.kind === 'song' && Boolean(r.previewUrl && r.trackName))
        .sort((a, b) => {
          const da = a.discNumber ?? 1;
          const db = b.discNumber ?? 1;
          if (da !== db) return da - db;
          return (a.trackNumber ?? 999) - (b.trackNumber ?? 999);
        });

      tracks = rawTracks.map((item, idx) => ({
        id: `itunes-${item.trackId ?? `${item.artistName}-${item.trackName}-${idx}`}`,
        title: item.trackName!,
        artist: item.artistName ?? album?.artist ?? '',
        album: item.collectionName ? stripReleaseSuffix(item.collectionName) : album?.title ?? item.trackName!,
        coverUrl: upscaleItunesArtwork(item.artworkUrl100) || album?.coverUrl || '',
        previewUrl: item.previewUrl!,
        releaseYear: parseReleaseYear(item.releaseDate) ?? album?.releaseYear,
        durationMs: item.trackTimeMillis,
        trackNumber: item.trackNumber ?? idx + 1,
        source: 'itunes' as const,
      }));
    } catch {
      // Fallback to Deezer below if available
    }
  }

  if (tracks.length === 0 && params.deezerId) {
    try {
      const detail = await fetchJsonWithTimeout<DeezerAlbumDetail>(
        `https://api.deezer.com/album/${encodeURIComponent(params.deezerId)}`,
      );
      if (detail && detail.id && detail.title) {
        const cleanTitle = stripReleaseSuffix(detail.title);
        const coverUrl = detail.cover_xl || detail.cover_big || detail.cover_medium || '';
        const releaseYear = parseReleaseYear(detail.release_date);
        const artistName = detail.artist?.name ?? album?.artist ?? '';

        if (!album) {
          album = {
            id: `album-deezer-${detail.id}`,
            title: cleanTitle,
            artist: artistName,
            coverUrl,
            releaseDate: normalizeReleaseDate(detail.release_date),
            releaseYear,
            trackCount: detail.nb_tracks,
            recordType: classifyDeezerRecordType(detail.record_type, detail.nb_tracks),
            itunesId: params.itunesId,
            deezerId: String(detail.id),
          };
        }

        let dzTracks = detail.tracks?.data ?? [];
        if ((detail.tracks?.total ?? 0) > dzTracks.length) {
          const full = await fetchJsonWithTimeout<{ data?: DeezerTrackItem[] }>(
            `https://api.deezer.com/album/${encodeURIComponent(params.deezerId)}/tracks?limit=100`,
          );
          if (full.data?.length) dzTracks = full.data;
        }

        tracks = dzTracks
          .filter((t) => Boolean(t.preview && t.title))
          .sort((a, b) => {
            const da = a.disk_number ?? 1;
            const db = b.disk_number ?? 1;
            if (da !== db) return da - db;
            return (a.track_position ?? 999) - (b.track_position ?? 999);
          })
          .map((t, idx) => ({
            id: `deezer-${t.id ?? `${artistName}-${t.title}-${idx}`}`,
            title: t.title!,
            artist: t.artist?.name || artistName,
            album: cleanTitle,
            coverUrl,
            previewUrl: t.preview!,
            releaseYear,
            durationMs: t.duration ? t.duration * 1000 : undefined,
            trackNumber: t.track_position ?? idx + 1,
            source: 'deezer' as const,
          }));
      }
    } catch {
      // Return empty tracks if Deezer also fails
    }
  }

  return { album, tracks };
}

const NOISE_PHRASES_RE =
  /\b(official\s*(music\s*)?(video|audio)|video\s*oficial|audio\s*oficial|lyric\s*video|lyrics|letra|visualizer|visualiser|audio|hd|hq|4k|320\s*kbps|mp3|remaster(?:ed)?)\b/gi;

const PLACEHOLDER_TAG_RE =
  /^(track\s*\d+|pista\s*\d+|unknown(\s*artist|\s*album|\s*title)?|audio\s*\d*|sin\s*t[ií]tulo|untitled|nota\s+de\s+voz(\s*\d*)?|recording(\s*\d*)?|voice\s*memo(\s*\d*)?|grabaci[oó]n(\s*\d*)?|clip\s*\d*|test\s*\d*|tmp\s*\d*|file\s*\d*)$/i;

const CHANNEL_SUFFIX_RE =
  /(vevo|official|oficial|topic|music|records|tv|channel|audio|video)$/i;

function isPlaceholderHint(raw?: string): boolean {
  if (!raw) return true;
  const cleaned = raw.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned || cleaned.length < 2) return true;
  return PLACEHOLDER_TAG_RE.test(cleaned);
}

function cleanAudioHintText(raw: string): string {
  return raw
    .replace(/\[[A-Za-z0-9_-]{11}\]/g, ' ')
    .replace(/[\(\[]([^\)\]]*)[\)\]]/g, (full, inner: string) => {
      const stripped = inner.replace(NOISE_PHRASES_RE, ' ').replace(/[^\w\sáéíóúüñÁÉÍÓÚÜÑ]/g, '').trim();
      return stripped.length === 0 ? ' ' : full;
    })
    .replace(NOISE_PHRASES_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanArtistHint(raw: string): string {
  return raw
    .replace(/\s*-\s*topic\s*$/i, '')
    .replace(/vevo\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseFilenameHint(filename: string): { artist?: string; title?: string } {
  const withoutExt = filename.replace(/\.[a-z0-9]{2,5}$/i, '').trim();
  const withoutTrackNum = withoutExt.replace(/^\d{1,3}\s*[-._)]\s*/, '');
  const spaced = withoutTrackNum.includes(' ')
    ? withoutTrackNum
    : withoutTrackNum.replace(/_/g, ' ');
  const cleaned = cleanAudioHintText(spaced);
  if (!cleaned) return {};

  const parts = cleaned
    .split(/\s+[-–—]\s+|\s*\|\s*/)
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length >= 3) {
    const normFirst = normalizeText(parts[0]);
    while (parts.length >= 3) {
      const last = parts[parts.length - 1];
      const normLast = normalizeText(last);
      if (
        CHANNEL_SUFFIX_RE.test(normLast) ||
        (normFirst.length >= 3 && normLast.includes(normFirst))
      ) {
        parts.pop();
      } else {
        break;
      }
    }
  }

  if (parts.length >= 2) {
    const artist = cleanArtistHint(parts[0]);
    const title = cleanAudioHintText(parts[1]);
    return {
      artist: isPlaceholderHint(artist) ? undefined : artist,
      title: isPlaceholderHint(title) ? undefined : title,
    };
  }

  const singleTitle = cleanAudioHintText(parts[0] ?? cleaned);
  return {
    title: isPlaceholderHint(singleTitle) ? undefined : singleTitle,
  };
}

export async function identifyTrackFromAudio(opts: {
  filename: string;
  tags?: { title?: string; artist?: string; album?: string; year?: number };
  durationSec?: number;
}): Promise<{
  track: TrackResult | null;
  hintTitle?: string;
  hintArtist?: string;
  hintAlbum?: string;
}> {
  const rawTagTitle = opts.tags?.title ? cleanAudioHintText(opts.tags.title) : '';
  const rawTagArtist = opts.tags?.artist ? cleanArtistHint(opts.tags.artist) : '';
  const rawTagAlbum = opts.tags?.album ? opts.tags.album.trim() : '';

  const tagTitle = isPlaceholderHint(rawTagTitle) ? undefined : rawTagTitle;
  const tagArtist = isPlaceholderHint(rawTagArtist) ? undefined : rawTagArtist;
  const tagAlbum = isPlaceholderHint(rawTagAlbum) ? undefined : rawTagAlbum;

  const fileHint = parseFilenameHint(opts.filename);
  const fileTitle = fileHint.title;
  const fileArtist = fileHint.artist;

  const hintTitle = tagTitle || fileTitle;
  const hintArtist = tagArtist || fileArtist;
  const hintAlbum = tagAlbum;

  const queries: Array<{ q: string; expectedTitle: string; expectedArtist?: string }> = [];
  const seenQ = new Set<string>();
  const pushQuery = (expectedTitle?: string, expectedArtist?: string) => {
    if (!expectedTitle) return;
    const q = [expectedArtist, expectedTitle].filter(Boolean).join(' ').trim();
    const k = normalizeText(q);
    if (!k || seenQ.has(k)) return;
    seenQ.add(k);
    queries.push({ q, expectedTitle, expectedArtist });
  };

  if (tagArtist && tagTitle) pushQuery(tagTitle, tagArtist);
  if (fileArtist && fileTitle) pushQuery(fileTitle, fileArtist);
  if (tagTitle) pushQuery(tagTitle, undefined);
  if (fileTitle) pushQuery(fileTitle, undefined);

  let bestTrack: TrackResult | null = null;
  let bestScore = -Infinity;

  for (const item of queries) {
    const candidates = await searchTracks(item.q);
    const titleNormTokens = Array.from(
      new Set(normalizeText(item.expectedTitle).split(' ').filter(Boolean)),
    );
    const titleMeaningful = titleNormTokens.filter((t) => !STOP_WORDS.has(t));
    const titleTokens = titleMeaningful.length > 0 ? titleMeaningful : titleNormTokens;

    const artistNormTokens = item.expectedArtist
      ? Array.from(new Set(normalizeText(item.expectedArtist).split(' ').filter(Boolean)))
      : [];
    const artistMeaningful = artistNormTokens.filter((t) => !STOP_WORDS.has(t));
    const artistTokens = artistMeaningful.length > 0 ? artistMeaningful : artistNormTokens;

    candidates.forEach((cand, idx) => {
      if (titleTokens.length === 0) return;
      const titleMatches = matchTokensAgainst(cand.title, titleTokens);
      if (titleMatches === 0) return;

      let score = (titleMatches / titleTokens.length) * 40;
      if (artistTokens.length > 0) {
        const artistMatches = matchTokensAgainst(cand.artist, artistTokens);
        if (artistMatches > 0) {
          score += (artistMatches / artistTokens.length) * 35;
        } else {
          score -= 15;
        }
      }

      if (opts.durationSec && cand.durationMs) {
        const diff = Math.abs(opts.durationSec - cand.durationMs / 1000);
        if (diff <= 10) score += 18;
        else if (diff <= 25) score += 8;
      }

      score += Math.max(0, 12 - idx * 2);

      if (score > bestScore) {
        bestScore = score;
        bestTrack = cand;
      }
    });

    if (bestTrack && bestScore >= 60) {
      break;
    }
  }

  return {
    track: bestScore >= 32 ? bestTrack : null,
    hintTitle,
    hintArtist,
    hintAlbum,
  };
}

const GENERIC_AUDIO_NAME_RE =
  /^(nota\s*de\s*voz|voice|recording|audio|track|pista|grabacion|grabaci[oó]n|untitled|sin\s*titulo|clip|test|tmp|file)[\s_-]*\d*$/i;

export async function buildIdentifiedTrackResponse(body: Record<string, unknown>): Promise<{
  detectedTrack: (Omit<TrackResult, 'source'> & { source: 'itunes' | 'deezer' | 'local' }) | null;
}> {
  const filename = typeof body.filename === 'string' ? body.filename : '';
  const durationSec =
    typeof body.durationSec === 'number' && Number.isFinite(body.durationSec)
      ? body.durationSec
      : undefined;
  const rawTags = body.tags && typeof body.tags === 'object' ? (body.tags as Record<string, unknown>) : {};
  const tags = {
    title: typeof rawTags.title === 'string' ? rawTags.title : undefined,
    artist: typeof rawTags.artist === 'string' ? rawTags.artist : undefined,
    album: typeof rawTags.album === 'string' ? rawTags.album : undefined,
    year:
      typeof rawTags.year === 'number' && Number.isFinite(rawTags.year)
        ? rawTags.year
        : undefined,
  };

  if (!filename.trim() && !tags.title) {
    return { detectedTrack: null };
  }

  const identified = await identifyTrackFromAudio({ filename, tags, durationSec });
  let detectedTrack: (Omit<TrackResult, 'source'> & { source: 'itunes' | 'deezer' | 'local' }) | null =
    identified.track;

  if (
    !detectedTrack &&
    identified.hintTitle &&
    (Boolean(tags.title) || Boolean(identified.hintArtist) || !GENERIC_AUDIO_NAME_RE.test(identified.hintTitle))
  ) {
    const idHash = createHash('sha1')
      .update(`${filename}|${identified.hintArtist || ''}|${identified.hintTitle}`)
      .digest('hex')
      .slice(0, 12);
    detectedTrack = {
      id: `local-${idHash}`,
      title: identified.hintTitle,
      artist: identified.hintArtist || '',
      album: identified.hintAlbum || identified.hintTitle,
      coverUrl: '',
      previewUrl: '',
      releaseYear: tags.year,
      durationMs: durationSec ? Math.round(durationSec * 1000) : undefined,
      source: 'local',
    };
  }

  return { detectedTrack };
}

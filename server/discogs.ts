import jpeg from 'jpeg-js';

export type VinylPattern =
  | 'photo'
  | 'black'
  | 'solid'
  | 'translucent'
  | 'splatter'
  | 'marble'
  | 'split'
  | 'swirl';

export type DiscPhotoKind = 'disc' | 'label';

export interface LabelCrop {
  cx: number;
  cy: number;
  r: number;
}

export interface VinylVariant {
  label: string;
  pattern: VinylPattern;
  colors: string[];
  translucent: boolean;
  source: 'discogs' | 'musicbrainz' | 'web';
  releaseUrl?: string;
  photoUrl?: string;
  fullPhotoUrl?: string;
  discCrop?: LabelCrop;
  labelCrop?: LabelCrop;
  photoKind?: DiscPhotoKind;
}

export interface VinylSuggestion {
  foundRealVinyl: boolean;
  source: 'discogs' | 'musicbrainz' | 'web' | 'cover';
  pressingNote?: string;
  releaseUrl?: string;
  pattern?: VinylPattern;
  colors?: string[];
  translucent?: boolean;
  fullPhotoUrl?: string;
  discCrop?: LabelCrop;
  labelCrop?: LabelCrop;
  photoKind?: DiscPhotoKind;
  variants?: VinylVariant[];
}

const COLOR_MAP: Array<[RegExp, string]> = [
  [/\bcuracao\b|\bcura[çc]ao\b/i, '#1896b8'],
  [/\bblood\s*red\b|\bcrimson\b|\bscarlet\b|\bruby\b|\bcarmes[ií]e?s?\b/i, '#a61428'],
  [/\bburgundy\b|\bmaroon\b|\bwine\b|\boxblood\b|\bgranates?\b|\bburdeos\b/i, '#5c1425'],
  [/\bred\b|\broj[oa]s?\b/i, '#c9232f'],
  [/\bhot\s*pink\b|\bmagenta\b|\bfuchsia\b|\bfucsias?\b|\bneon\s*pink\b/i, '#db3b8d'],
  [/\bpink\b|\brose\b|\brosas?\b|\bblush\b/i, '#e47ba6'],
  [/\bpeach\b|\bmelocot[oó]n(?:es)?\b/i, '#f0a27a'],
  [/\bcoral\b|\bsalm[oó]n(?:es)?\b/i, '#e86f58'],
  [/\bneon\s*orange\b|\btangerine\b|\bmandarinas?\b/i, '#f06418'],
  [/\borange\b|\bnaranjas?\b/i, '#df6b26'],
  [/\bcoke\s*bottle\b/i, '#8cb8a8'],
  [/\bamber\b|\bhoney\b|\b[aá]mbar\b|\bmiel\b/i, '#c9882c'],
  [/\bgold\b|\bgolden\b|\bdorad[oa]s?\b/i, '#c9a342'],
  [/\bmustard\b|\bmostazas?\b/i, '#c29b24'],
  [/\byellow\b|\bamarill[oa]s?\b|\blemon\b|\blim[oó]n(?:es)?\b/i, '#e0c028'],
  [/\blime\b|\bchartreuse\b|\bneon\s*green\b|\blimas?\b/i, '#8ac926'],
  [/\bolive\b|\bolivas?\b/i, '#626b32'],
  [/\bevergreen\b|\bforest\b|\bhunter\s*green\b|\bdark\s*green\b/i, '#18543a'],
  [/\bemerald\b|\besmeraldas?\b/i, '#186b43'],
  [/\bmint\b|\bseafoam\b|\bsage\b|\bmentas?\b/i, '#69b89c'],
  [/\bgreen\b|\bverdes?\b/i, '#288f52'],
  [/\bturquoise\b|\bturquesas?\b|\bteal\b|\bcyan\b|\bcian\b|\baqua\b/i, '#1c9aa8'],
  [/\bsky\s*blue\b|\bbaby\s*blue\b|\blight\s*blue\b|\bice\s*blue\b|\bcelestes?\b/i, '#6eaee0'],
  [/\bcobalt\b|\broyal\s*blue\b|\belectric\s*blue\b|\bcobaltos?\b/i, '#1e4fd6'],
  [/\bnavy\b|\bmidnight\s*blue\b|\bdark\s*blue\b|\bmarinos?\b/i, '#192a5e'],
  [/\bblue\b|\bazul(?:es)?\b/i, '#2864b8'],
  [/\blavender\b|\blilac\b|\blilas?\b|\blavandas?\b/i, '#9c86cf'],
  [/\bviolet\b|\bpurple\b|\bmorad[oa]s?\b|\bvioletas?\b|\bplum\b|\bciruelas?\b/i, '#6c3aa8'],
  [/\bcopper\b|\bbronze\b|\bbronces?\b|\bcobres?\b/i, '#a66238'],
  [/\bbrown\b|\bchocolate\b|\bcoffee\b|\bwalnut\b|\bmarr[oó]n(?:es)?\b/i, '#5c3c24'],
  [/\bbone\b|\bcream\b|\bivory\b|\bnatural\b|\boff[-\s]?white\b|\bbeige\b|\bcremas?\b|\bmarfil\b/i, '#dfd6c2'],
  [/\bmilky\s*clear\b|\bmilky\b/i, '#dfe4e8'],
  [/\bwhite\b|\bblanc[oa]s?\b/i, '#e6e6e2'],
  [/\bsilver\b|\bplatinum\b|\bplatas?\b|\bplatead[oa]s?\b/i, '#b3b8c0'],
  [/\bgrey\b|\bgray\b|\bcharcoal\b|\bgrises\b|\bgris\b/i, '#5c6066'],
  [/\bsmoke\b|\bhumo\b/i, '#4d5259'],
  [/\bclear\b|\bcrystal\b|\btransparent\b|\btranslucent\b|\btransl[uú]cid[oa]s?\b|\btransparentes?\b/i, '#d8e0e6'],
  [/\bblack\b|\bnegr[oa]s?\b/i, '#151618'],
];

const HEX_TO_ES_NAME: Record<string, string> = {
  '#1896b8': 'azul curacao',
  '#a61428': 'rojo sangre',
  '#5c1425': 'granate',
  '#c9232f': 'rojo',
  '#db3b8d': 'magenta',
  '#e47ba6': 'rosa',
  '#f0a27a': 'melocotón',
  '#e86f58': 'coral',
  '#f06418': 'naranja neón',
  '#df6b26': 'naranja',
  '#8cb8a8': 'verde botella',
  '#c9882c': 'ámbar',
  '#c9a342': 'dorado',
  '#c29b24': 'mostaza',
  '#e0c028': 'amarillo',
  '#8ac926': 'lima',
  '#626b32': 'verde oliva',
  '#18543a': 'verde oscuro',
  '#186b43': 'verde esmeralda',
  '#69b89c': 'verde menta',
  '#288f52': 'verde',
  '#1c9aa8': 'turquesa',
  '#6eaee0': 'azul celeste',
  '#1e4fd6': 'azul cobalto',
  '#192a5e': 'azul marino',
  '#2864b8': 'azul',
  '#9c86cf': 'lila',
  '#6c3aa8': 'morado',
  '#a66238': 'cobre',
  '#5c3c24': 'marrón',
  '#dfd6c2': 'crema',
  '#dfe4e8': 'blanco lechoso',
  '#e6e6e2': 'blanco',
  '#b3b8c0': 'plateado',
  '#5c6066': 'gris',
  '#4d5259': 'humo',
  '#d8e0e6': 'transparente',
  '#151618': 'negro',
};

function stripAlbumNoise(album: string): string {
  return album
    .replace(/\s*[-–—]\s*(single|ep)\b/gi, '')
    .replace(
      /\s*[\(\[][^)\]]*\b(deluxe|expanded|remaster(?:ed)?|anniversary|edition|explicit|clean|bonus|special|version|reissue|mono|stereo)\b[^)\]]*[\)\]]/gi,
      '',
    )
    .replace(/\s+/g, ' ')
    .trim();
}

// Streaming stores append "(Live)" to live albums and songs; Discogs usually lists the bare title.
// Only bare markers go: "(Live at Wembley)" tells releases apart, so it stays.
function stripLiveTag(name: string): string {
  const live = '(?:live|en\\s+directo|directo|en\\s+vivo)';
  return name
    .replace(new RegExp(`\\s*(?:\\(${live}\\)|\\[${live}\\]|\\s[-–—]\\s*${live}$)`, 'gi'), '')
    .replace(/\s+/g, ' ')
    .trim();
}

// "Santero y Los Muchachos & Sidecars" -> "Santero y Los Muchachos": guests credited on one song
// are not part of the artist the record is filed under.
function leadArtist(artist: string): string {
  return artist.split(/\s*[&,]\s*|\s+(?:feat|ft|featuring|with|con|x)\b\.?\s+/i)[0].trim() || artist;
}

// Discogs titles read "Artist - Release". Shortening the credit widens the search, so make sure
// the hit really is by that artist and not by one whose name merely contains it.
function isFiledUnder(resultTitle: string | undefined, lead: string): boolean {
  const title = foldAccents(resultTitle ?? '');
  const name = foldAccents(lead);
  return title.startsWith(name) && /^\s*(?:[-–(*,&/]|(?:and|y|feat|ft|with|con|x)\b)/.test(title.slice(name.length));
}

function isSingleLike(album: string, title?: string): boolean {
  if (/\b(single|ep)\b/i.test(album)) return true;
  if (!title) return false;
  return stripAlbumNoise(album).toLowerCase() === stripAlbumNoise(title).toLowerCase();
}

function extractColorsInOrder(text: string): string[] {
  const matches: Array<{ index: number; hex: string }> = [];
  for (const [regex, hex] of COLOR_MAP) {
    const globalRegex = new RegExp(regex.source, 'gi');
    let m: RegExpExecArray | null;
    while ((m = globalRegex.exec(text)) !== null) {
      matches.push({ index: m.index, hex });
      if (matches.length >= 10) break;
    }
  }
  matches.sort((a, b) => a.index - b.index);
  const unique: string[] = [];
  for (const m of matches) {
    if (!unique.includes(m.hex)) {
      unique.push(m.hex);
    }
    if (unique.length >= 3) break;
  }
  return unique;
}

export function parsePressingText(rawText: string): {
  pattern?: VinylPattern;
  colors?: string[];
  translucent?: boolean;
  hasColorHint: boolean;
  hasExplicitColor: boolean;
} {
  const lower = rawText.toLowerCase();
  const isOpaque = /\b(opaque|opaco)\b/i.test(lower);
  const translucent =
    !isOpaque &&
    /\b(translucent|transparent|clear|coke\s*bottle|see[-\s]?through|smoke|frosted|ultra\s*clear|milky|transl[uú]cid[oa]|transparente|humo)\b/i.test(
      lower,
    );
  const colors = extractColorsInOrder(lower);
  const hasExplicitColor = colors.length > 0;

  let pattern: VinylPattern | undefined;
  if (/\b(splatter|salpicad[oa])\b/i.test(lower)) {
    pattern = 'splatter';
  } else if (/\b(marble|marbled|marmolad[oa]|m[aá]rmol|smoke|humo|cloudy|galaxy|nebula)\b/i.test(lower)) {
    pattern = 'marble';
  } else if (/\b(pinwheel|swirl|tri[-\s]?colou?r|starburst|corona|merge|zoetrope|cornetto)\b/i.test(lower)) {
    pattern = 'swirl';
  } else if (/\b(split|half[-\s]?and[-\s]?half|half\/half|bi[-\s]?colou?r|a\/b\s*side|2[-\s]?colou?r)\b/i.test(lower)) {
    pattern = 'split';
  } else if (translucent) {
    pattern = 'translucent';
  } else if (colors.length > 0 && colors[0] !== '#151618') {
    pattern = 'solid';
  } else if (colors.length === 1 && colors[0] === '#151618') {
    pattern = 'black';
  }

  const nonBlackColors = colors.filter((c) => c !== '#151618');
  const hasColorHint = Boolean(
    pattern && (pattern !== 'black' || /\b(180\s*g|200\s*g|black|negro)\b/i.test(lower)),
  );

  if (!hasColorHint) {
    return { hasColorHint: false, hasExplicitColor: false };
  }

  const finalColors =
    nonBlackColors.length > 0
      ? colors
      : pattern === 'black'
        ? ['#151618', '#23262b', '#0d0e10']
        : hasExplicitColor
          ? colors
          : undefined;

  return {
    pattern,
    colors: finalColors,
    translucent,
    hasColorHint: true,
    hasExplicitColor,
  };
}

function cleanPressingNote(text: string): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= 64) return cleaned;
  return cleaned.slice(0, 61).trimEnd() + '...';
}

function rgbDist(a: [number, number, number], b: [number, number, number]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function rgbToHex(rgb: [number, number, number]): string {
  return (
    '#' +
    rgb
      .map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0'))
      .join('')
  );
}

function padColors(colors?: string[]): string[] {
  const base = colors && colors.length > 0 ? [...colors] : ['#151618'];
  if (base.length === 1) {
    base.push(base[0] === '#151618' ? '#23262b' : '#1b1d22');
  }
  if (base.length === 2) {
    base.push(base[0] === '#151618' ? '#0d0e10' : '#ece8df');
  }
  return base.slice(0, 3);
}

function rankVariant(v: VinylVariant): number {
  let score = 0;
  if (v.photoKind === 'disc') score += 12;
  else if (v.photoKind === 'label') score += 6;
  else if (v.photoUrl) score += 10;

  if (v.pattern === 'photo') score += 5;
  else if (v.pattern === 'splatter' || v.pattern === 'swirl' || v.pattern === 'marble') score += 4;
  else if (v.pattern === 'split') score += 3;
  else if (v.pattern === 'translucent' || v.pattern === 'solid') score += 2;
  else score += 1;
  return score;
}

function pickBestVariantAndDedupe(variants: VinylVariant[]): VinylVariant[] {
  const seen = new Set<string>();
  const unique: VinylVariant[] = [];
  for (const v of variants) {
    const key = `${v.label.toLowerCase()}|${v.pattern}|${v.colors[0]}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(v);
  }
  return unique.sort((a, b) => rankVariant(b) - rankVariant(a)).slice(0, 8);
}

async function fetchJsonWithTimeout<T>(
  url: string,
  headers: Record<string, string>,
  timeoutMs = 8000,
): Promise<{ status: number; data: T | null }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal, headers });
    if (!res.ok) return { status: res.status, data: null };
    return { status: res.status, data: (await res.json()) as T };
  } catch {
    return { status: 0, data: null };
  } finally {
    clearTimeout(timer);
  }
}

function decodeImageToRgb64(buf: Buffer): Promise<Buffer | null> {
  try {
    const decoded = jpeg.decode(buf, { useTArray: true, formatAsRGBA: true });
    if (!decoded || decoded.width <= 0 || decoded.height <= 0) {
      return Promise.resolve(null);
    }
    const { width, height, data } = decoded;
    const out = Buffer.allocUnsafe(64 * 64 * 3);
    for (let y = 0; y < 64; y++) {
      const sy0 = Math.floor((y * height) / 64);
      const sy1 = Math.max(sy0 + 1, Math.floor(((y + 1) * height) / 64));
      for (let x = 0; x < 64; x++) {
        const sx0 = Math.floor((x * width) / 64);
        const sx1 = Math.max(sx0 + 1, Math.floor(((x + 1) * width) / 64));
        let sr = 0;
        let sg = 0;
        let sb = 0;
        let count = 0;
        for (let sy = sy0; sy < sy1 && sy < height; sy++) {
          for (let sx = sx0; sx < sx1 && sx < width; sx++) {
            const idx = (sy * width + sx) * 4;
            sr += data[idx];
            sg += data[idx + 1];
            sb += data[idx + 2];
            count++;
          }
        }
        const dst = (y * 64 + x) * 3;
        out[dst] = count > 0 ? Math.round(sr / count) : 0;
        out[dst + 1] = count > 0 ? Math.round(sg / count) : 0;
        out[dst + 2] = count > 0 ? Math.round(sb / count) : 0;
      }
    }
    return Promise.resolve(out);
  } catch {
    return Promise.resolve(null);
  }
}

interface DiscogsImage {
  type?: string;
  uri?: string;
  uri150?: string;
  width?: number;
  height?: number;
}

const MB_UA = 'VinylShareATLP70XBT/1.0 (https://github.com/vinyl-share-local)';

async function extractVinylColorsFromImages(
  images?: DiscogsImage[],
): Promise<{
  colors: [string, string, string];
  photoUrl: string;
  fullPhotoUrl: string;
  discCrop: LabelCrop;
  labelCrop: LabelCrop;
  photoKind: DiscPhotoKind;
  ringVariance: number;
} | null> {
  if (!images || images.length === 0) return null;

  const candidates = images
    .filter((img) => {
      if (img.type !== 'secondary' || !img.uri150) return false;
      const w = img.width || 0;
      const h = img.height || 0;
      if (w <= 0 || h <= 0) return true;
      const ratio = w / h;
      return ratio >= 0.82 && ratio <= 1.22;
    })
    .slice(0, 10);

  if (candidates.length === 0) return null;

  const scored = await Promise.all(
    candidates.map(async (img) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      try {
        const res = await fetch(img.uri150!, {
          signal: controller.signal,
          headers: { 'User-Agent': MB_UA },
        });
        if (!res.ok) return null;
        const buf = Buffer.from(await res.arrayBuffer());
        const d = await decodeImageToRgb64(buf);
        if (!d) return null;

        const px = (x: number, y: number): [number, number, number] => {
          const o = (y * 64 + x) * 3;
          return [d[o], d[o + 1], d[o + 2]];
        };
        const corners = [
          px(2, 2),
          px(61, 2),
          px(2, 61),
          px(61, 61),
          px(4, 4),
          px(59, 4),
          px(4, 59),
          px(59, 59),
        ];
        const cAvg: [number, number, number] = [
          corners.reduce((s, c) => s + c[0], 0) / corners.length,
          corners.reduce((s, c) => s + c[1], 0) / corners.length,
          corners.reduce((s, c) => s + c[2], 0) / corners.length,
        ];
        const cVar = corners.reduce((s, c) => s + rgbDist(c, cAvg), 0) / corners.length;
        const mids = [px(32, 3), px(32, 60), px(3, 32), px(60, 32)];
        const midDiff = mids.reduce((s, c) => s + rgbDist(c, cAvg), 0) / mids.length;
        const discScore = midDiff - cVar * 1.4;
        if (discScore < 36) return null;

        const avgRing = (rMin: number, rMax: number): [number, number, number] => {
          let sr = 0;
          let sg = 0;
          let sb = 0;
          let n = 0;
          for (let y = 0; y < 64; y++) {
            for (let x = 0; x < 64; x++) {
              const rr = Math.hypot(x - 31.5, y - 31.5) / 32;
              if (rr < rMin || rr >= rMax) continue;
              const p = px(x, y);
              sr += p[0];
              sg += p[1];
              sb += p[2];
              n++;
            }
          }
          return n > 0 ? [sr / n, sg / n, sb / n] : [0, 0, 0];
        };

        const inner = avgRing(0.1, 0.28);
        const outer = avgRing(0.45, 0.86);
        const boundaryJump = rgbDist(inner, outer);
        const ring30 = avgRing(0.24, 0.31);
        const ring40 = avgRing(0.36, 0.44);
        const labelEdgeJump = rgbDist(ring30, ring40);

        const photoKind: DiscPhotoKind =
          boundaryJump < 12 && labelEdgeJump < 10 && discScore < 72 ? 'label' : 'disc';

        if (photoKind === 'disc' && discScore < 40) return null;
        return { img, d, cAvg, discScore, photoKind };
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
      }
    }),
  );

  const best = scored
    .filter((x): x is NonNullable<typeof x> => Boolean(x))
    .sort((a, b) => {
      if (a.photoKind !== b.photoKind) {
        return a.photoKind === 'disc' ? -1 : 1;
      }
      return b.discScore - a.discScore;
    })[0];

  if (!best) return null;

  // Cluster pixels inside the circular vinyl ring annulus (r in [13..27] on 64x64)
  const d = best.d;
  const ringMap = new Map<string, { c: number; r: number; g: number; b: number }>();
  let ringTotal = 0;

  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      const r = Math.hypot(x - 31.5, y - 31.5);
      if (r < 13 || r > 27) continue;
      const o = (y * 64 + x) * 3;
      const rgb: [number, number, number] = [d[o], d[o + 1], d[o + 2]];
      ringTotal++;
      const k = `${Math.round(rgb[0] / 32) * 32},${Math.round(rgb[1] / 32) * 32},${Math.round(rgb[2] / 32) * 32}`;
      const existing = ringMap.get(k);
      if (existing) {
        existing.c++;
        existing.r += rgb[0];
        existing.g += rgb[1];
        existing.b += rgb[2];
      } else {
        ringMap.set(k, { c: 1, r: rgb[0], g: rgb[1], b: rgb[2] });
      }
    }
  }

  const clusters = Array.from(ringMap.values())
    .map((b) => ({
      rgb: [b.r / b.c, b.g / b.c, b.b / b.c] as [number, number, number],
      share: b.c / (ringTotal || 1),
      lum: (0.299 * b.r + 0.587 * b.g + 0.114 * b.b) / (b.c || 1),
    }))
    .sort((a, b) => b.share - a.share);

  if (clusters.length === 0) return null;

  const primary = clusters[0];
  const picked: Array<[number, number, number]> = [primary.rgb];

  for (const c of clusters.slice(1)) {
    if (picked.every((p) => rgbDist(p, c.rgb) >= 55)) {
      picked.push(c.rgb);
    }
    if (picked.length >= 3) break;
  }

  let maxRingDist = 0;
  for (const c of clusters.slice(1)) {
    maxRingDist = Math.max(maxRingDist, rgbDist(primary.rgb, c.rgb));
  }

  // If tonal single-color splatter/pressing, pull real darker shadow & brighter highlight from ring
  if (picked.length < 3) {
    const darker = [...clusters]
      .filter((c) => rgbDist(c.rgb, primary.rgb) >= 26 && c.lum < primary.lum)
      .sort((a, b) => a.lum - b.lum)[0];
    const brighter = [...clusters]
      .filter((c) => rgbDist(c.rgb, primary.rgb) >= 26 && c.lum > primary.lum)
      .sort((a, b) => b.lum - a.lum)[0];
    if (darker && picked.every((p) => rgbDist(p, darker.rgb) >= 20)) picked.push(darker.rgb);
    if (brighter && picked.length < 3 && picked.every((p) => rgbDist(p, brighter.rgb) >= 20)) {
      picked.push(brighter.rgb);
    }
  }

  // Final padding strictly derived from primary if ring was dead-flat
  const c0 = rgbToHex(picked[0]);
  const c1 = rgbToHex(
    picked[1] ?? [picked[0][0] * 0.72, picked[0][1] * 0.72, picked[0][2] * 0.72],
  );
  const c2 = rgbToHex(
    picked[2] ?? [
      Math.min(255, picked[0][0] * 1.18 + 14),
      Math.min(255, picked[0][1] * 1.18 + 14),
      Math.min(255, picked[0][2] * 1.18 + 14),
    ],
  );

  // Estimate normalized center label crop from non-background disc bounding box
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
  let minX = 63;
  let maxX = 0;
  let minY = 63;
  let maxY = 0;
  let fgCount = 0;
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      const o = (y * 64 + x) * 3;
      const rgb: [number, number, number] = [d[o], d[o + 1], d[o + 2]];
      if (rgbDist(rgb, best.cAvg) > 48) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        fgCount++;
      }
    }
  }
  const hasValidBox = fgCount > 400 && maxX > minX && maxY > minY;
  const cx = hasValidBox ? clamp((minX + maxX) / 2 / 64, 0.35, 0.65) : 0.5;
  const cy = hasValidBox ? clamp((minY + maxY) / 2 / 64, 0.35, 0.65) : 0.5;
  const rDisc = hasValidBox ? ((maxX - minX) + (maxY - minY)) / 4 / 64 : 0.49;

  const discCrop: LabelCrop = {
    cx,
    cy,
    r: clamp(rDisc * 0.975, 0.35, 0.495),
  };
  const labelCrop: LabelCrop =
    best.photoKind === 'label'
      ? {
          cx,
          cy,
          r: clamp(rDisc * 0.96, 0.34, 0.49),
        }
      : {
          cx,
          cy,
          r: clamp(rDisc * 0.34, 0.12, 0.22),
        };

  return {
    colors: [c0, c1, c2],
    photoUrl: best.img.uri150!,
    fullPhotoUrl: best.img.uri || best.img.uri150!,
    discCrop,
    labelCrop,
    photoKind: best.photoKind,
    ringVariance: maxRingDist,
  };
}

// Serialized MusicBrainz queue to strictly honor >= 1 req/sec rate limit
let mbQueue: Promise<void> = Promise.resolve();
let mbLastCallAt = 0;

function mbFetchJson<T>(url: string): Promise<T | null> {
  return new Promise<T | null>((resolve) => {
    mbQueue = mbQueue.then(async () => {
      const wait = Math.max(0, 1150 - (Date.now() - mbLastCallAt));
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      mbLastCallAt = Date.now();

      const headers = { 'User-Agent': MB_UA, Accept: 'application/json' };
      const first = await fetchJsonWithTimeout<T>(url, headers, 8000);
      if (first.data) {
        resolve(first.data);
        return;
      }
      if (first.status === 503) {
        await new Promise((r) => setTimeout(r, 1500));
        mbLastCallAt = Date.now();
        const retry = await fetchJsonWithTimeout<T>(url, headers, 8000);
        resolve(retry.data);
        return;
      }
      resolve(null);
    });
  });
}

interface DiscogsSearchResult {
  id?: number;
  title?: string;
  uri?: string;
  master_id?: number;
  format?: string[];
}

interface DiscogsMasterVersions {
  versions?: Array<{
    id?: number;
    format?: string;
    major_formats?: string[];
    released?: string;
  }>;
}

interface DiscogsRelease {
  id?: number;
  master_id?: number;
  title?: string;
  uri?: string;
  year?: number;
  notes?: string;
  images?: DiscogsImage[];
  formats?: Array<{
    name?: string;
    text?: string;
    descriptions?: string[];
  }>;
}

// In-memory 10-minute cache for Discogs release variants (fast repeat switching)
const releaseCache = new Map<string, { expiresAt: number; variant: VinylVariant | null; masterId?: number }>();

export function parseDiscogsReleaseId(input: string): string | null {
  const trimmed = input.trim();
  if (/^\d+$/.test(trimmed)) return trimmed;
  const match = trimmed.match(/discogs\.com\/(?:[a-z]{2}\/)?release\/(\d+)/i);
  return match ? match[1] : null;
}

function discogsHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': MB_UA,
    Accept: 'application/json',
  };
  if (process.env.DISCOGS_TOKEN) {
    headers.Authorization = `Discogs token=${process.env.DISCOGS_TOKEN}`;
  }
  return headers;
}

function buildCleanLabel(vinylFormats: NonNullable<DiscogsRelease['formats']>, isBlackFallback: boolean): string {
  const customTexts = vinylFormats.map((f) => f.text?.trim()).filter((t): t is string => Boolean(t));
  if (customTexts.length > 0) {
    // Multi-disc editions carry one text per disc ("Yellow", "Violet"): name them all
    return cleanPressingNote([...new Set(customTexts)].join(' / '));
  }
  if (isBlackFallback) {
    return 'LP Negro estándar';
  }
  const descs = vinylFormats.flatMap((f) => f.descriptions ?? []);
  const interesting = descs.filter((d) => !/^(lp|album|12"|stereo|mono|33\s*⅓?\s*rpm)$/i.test(d));
  if (interesting.length > 0) {
    return cleanPressingNote(interesting.slice(0, 2).join(', '));
  }
  return 'LP estándar';
}

async function fetchSingleDiscogsReleaseVariant(
  id: string,
): Promise<{ variant: VinylVariant | null; masterId?: number }> {
  const cached = releaseCache.get(id);
  if (cached && cached.expiresAt > Date.now()) {
    return { variant: cached.variant, masterId: cached.masterId };
  }

  const { data: release } = await fetchJsonWithTimeout<DiscogsRelease>(
    `https://api.discogs.com/releases/${encodeURIComponent(id)}`,
    discogsHeaders(),
  );
  if (!release) {
    return { variant: null };
  }

  const vinylFormats = (release.formats ?? []).filter(
    (f) => (f.name ?? '').toLowerCase() === 'vinyl',
  );
  const releaseUrl = release.uri
    ? release.uri.startsWith('http')
      ? release.uri
      : `https://www.discogs.com${release.uri}`
    : `https://www.discogs.com/release/${id}`;

  const noteParts: string[] = [];
  for (const fmt of vinylFormats) {
    if (fmt.text) noteParts.push(fmt.text);
    if (fmt.descriptions?.length) noteParts.push(fmt.descriptions.join(', '));
  }
  const formatText = noteParts.join(' · ');
  const combinedText = `${formatText} ${release.notes ?? ''}`.slice(0, 600);

  const parsedFmt = parsePressingText(formatText);
  const parsed = parsedFmt.hasColorHint ? parsedFmt : parsePressingText(combinedText);

  const hasSecondaryPhotos = Boolean(release.images?.some((i) => i.type === 'secondary'));
  const photoExtract = hasSecondaryPhotos ? await extractVinylColorsFromImages(release.images) : null;

  let pattern: VinylPattern = parsed.pattern ?? 'black';
  let colors: string[];
  let translucent = Boolean(parsed.translucent || pattern === 'translucent');
  const photoUrl: string | undefined = photoExtract?.photoUrl;
  const fullPhotoUrl: string | undefined = photoExtract?.fullPhotoUrl;
  const discCrop: LabelCrop | undefined = photoExtract?.discCrop;
  const labelCrop: LabelCrop | undefined = photoExtract?.labelCrop;
  const photoKind: DiscPhotoKind | undefined = photoExtract?.photoKind;

  if (photoExtract?.photoKind === 'label') {
    // Photo is a center-label close-up, NOT a full LP disc — keep vinyl black unless format text specifies color
    if (parsed.hasExplicitColor && parsed.colors?.length) {
      colors = padColors(parsed.colors);
    } else {
      colors = ['#151618', '#23262b', '#0d0e10'];
      pattern = 'black';
      translucent = false;
    }
  } else if (photoExtract?.photoKind === 'disc') {
    if (!parsed.hasExplicitColor || /\bcolored\b|\blimited\b/i.test(formatText)) {
      colors = photoExtract.colors;
    } else if (parsed.hasExplicitColor && parsed.colors?.length) {
      colors = padColors(parsed.colors);
    } else {
      colors = photoExtract.colors;
    }

    const avgLum = (() => {
      const hex = colors[0].slice(1);
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      return 0.299 * r + 0.587 * g + 0.114 * b;
    })();

    if (parsed.hasColorHint || avgLum >= 45 || photoExtract.ringVariance >= 50) {
      pattern = 'photo';
    } else {
      pattern = 'black';
    }
  } else if (parsed.hasExplicitColor && parsed.colors?.length) {
    colors = padColors(parsed.colors);
  } else {
    colors = ['#151618', '#23262b', '#0d0e10'];
    pattern = 'black';
    translucent = false;
  }

  const label = buildCleanLabel(vinylFormats, pattern === 'black');
  const variant: VinylVariant | null =
    vinylFormats.length > 0 || Boolean(formatText)
      ? {
          label,
          pattern,
          colors,
          translucent,
          source: 'discogs',
          releaseUrl,
          photoUrl,
          fullPhotoUrl,
          discCrop,
          labelCrop,
          photoKind,
        }
      : null;

  releaseCache.set(id, {
    expiresAt: Date.now() + 10 * 60 * 1000,
    variant,
    masterId: release.master_id,
  });

  return { variant, masterId: release.master_id };
}

async function collectMasterSiblingIds(masterId: number, excludeId?: string): Promise<string[]> {
  const { data: mv } = await fetchJsonWithTimeout<DiscogsMasterVersions>(
    `https://api.discogs.com/masters/${masterId}/versions?format=Vinyl&per_page=35`,
    discogsHeaders(),
  );
  const versions = (mv?.versions ?? []).filter((v) => v.id && String(v.id) !== excludeId);
  if (versions.length === 0) return [];

  // Prioritize distinct format strings (special/limited/colored first + at least one standard LP)
  const seenFmt = new Set<string>();
  const specialIds: string[] = [];
  const standardIds: string[] = [];
  for (const v of versions) {
    const fmtKey = (v.format ?? '').toLowerCase().trim();
    if (seenFmt.has(fmtKey)) continue;
    seenFmt.add(fmtKey);
    const idStr = String(v.id);
    if (/limited|color|splatter|marble|clear|translucent|numbered|picture|split|swirl/i.test(fmtKey)) {
      specialIds.push(idStr);
    } else {
      standardIds.push(idStr);
    }
  }
  return [...specialIds.slice(0, 4), ...standardIds.slice(0, 2)].slice(0, 5);
}

export async function lookupDiscogsReleaseById(
  releaseIdOrUrl: string,
  includeMasterVariants = false,
): Promise<VinylSuggestion> {
  const id = parseDiscogsReleaseId(releaseIdOrUrl);
  if (!id) return { foundRealVinyl: false, source: 'cover' };

  const primary = await fetchSingleDiscogsReleaseVariant(id);
  if (!primary.variant) return { foundRealVinyl: false, source: 'cover' };

  const variants: VinylVariant[] = [primary.variant];

  if (includeMasterVariants && primary.masterId) {
    const siblingIds = await collectMasterSiblingIds(primary.masterId, id);
    const siblingResults = await Promise.all(
      siblingIds.map((sid) => fetchSingleDiscogsReleaseVariant(sid)),
    );
    for (const sr of siblingResults) {
      if (sr.variant) variants.push(sr.variant);
    }
  }

  const deduped = pickBestVariantAndDedupe(variants);
  const best = primary.variant;

  return {
    foundRealVinyl: true,
    source: 'discogs',
    pressingNote: best.label,
    releaseUrl: best.releaseUrl,
    pattern: best.pattern,
    colors: best.colors,
    translucent: best.translucent,
    fullPhotoUrl: best.fullPhotoUrl,
    discCrop: best.discCrop,
    labelCrop: best.labelCrop,
    photoKind: best.photoKind,
    variants: deduped,
  };
}

async function tryDiscogsSearch(
  artist: string,
  album: string,
  title?: string,
): Promise<VinylSuggestion | null> {
  if (!process.env.DISCOGS_TOKEN) return null;

  const cleanAlbum = stripAlbumNoise(album);
  const runSearch = async (params: URLSearchParams) => {
    const { data } = await fetchJsonWithTimeout<{ results?: DiscogsSearchResult[] }>(
      `https://api.discogs.com/database/search?${params.toString()}`,
      discogsHeaders(),
    );
    return data?.results ?? [];
  };

  // Exact names first; each later attempt is looser and only runs if the previous ones found nothing.
  const withoutLive = (name: string) => [...new Set([name, stripLiveTag(name) || name])];
  const lead = leadArtist(artist);
  const searches: Array<{ artist: string; field: 'release_title' | 'track'; value: string }> = [];
  const addSearches = (field: 'release_title' | 'track', name: string) => {
    for (const by of new Set([artist, lead])) {
      for (const value of withoutLive(name)) searches.push({ artist: by, field, value });
    }
  };
  addSearches('release_title', cleanAlbum || album);
  if (title && (isSingleLike(album, title) || cleanAlbum !== album)) {
    addSearches('track', stripAlbumNoise(title));
  }

  let results: DiscogsSearchResult[] = [];
  for (const search of searches) {
    results = await runSearch(
      new URLSearchParams({
        artist: search.artist,
        [search.field]: search.value,
        format: 'Vinyl',
        type: 'release',
        per_page: '20',
      }),
    );
    if (search.artist !== artist) {
      results = results.filter((r) => isFiledUnder(r.title, lead));
    }
    if (results.length > 0) break;
  }

  if (results.length === 0) return null;

  // Gather up to 6 distinct vinyl release IDs from search hits + master versions
  const specialIds: string[] = [];
  const standardIds: string[] = [];
  const seenIds = new Set<string>();
  let masterId: number | undefined;

  for (const item of results) {
    if (!masterId && item.master_id) masterId = item.master_id;
    if (!item.id) continue;
    const idStr = String(item.id);
    if (seenIds.has(idStr)) continue;
    seenIds.add(idStr);
    const fmt = (item.format ?? []).join(' ').toLowerCase();
    if (/limited|color|splatter|marble|clear|translucent|numbered|picture|split|swirl/i.test(fmt)) {
      specialIds.push(idStr);
    } else {
      standardIds.push(idStr);
    }
  }

  if (masterId) {
    const siblingIds = await collectMasterSiblingIds(masterId);
    for (const sid of siblingIds) {
      if (seenIds.has(sid)) continue;
      seenIds.add(sid);
      specialIds.push(sid);
    }
  }

  const candidateIds = [...specialIds.slice(0, 4), ...standardIds.slice(0, 2)].slice(0, 6);
  const fetched = await Promise.all(candidateIds.map((cid) => fetchSingleDiscogsReleaseVariant(cid)));

  const variants: VinylVariant[] = [];
  for (const f of fetched) {
    if (f.variant) variants.push(f.variant);
  }

  const deduped = pickBestVariantAndDedupe(variants);
  if (deduped.length === 0) return null;

  const best = deduped[0];
  return {
    foundRealVinyl: true,
    source: 'discogs',
    pressingNote: best.label,
    releaseUrl: best.releaseUrl,
    pattern: best.pattern,
    colors: best.colors,
    translucent: best.translucent,
    fullPhotoUrl: best.fullPhotoUrl,
    discCrop: best.discCrop,
    labelCrop: best.labelCrop,
    photoKind: best.photoKind,
    variants: deduped,
  };
}

interface MbReleaseGroupSearch {
  'release-groups'?: Array<{ id?: string; title?: string }>;
}

interface MbRecordingSearch {
  recordings?: Array<{
    releases?: Array<{
      'release-group'?: { id?: string; title?: string };
    }>;
  }>;
}

interface MbReleaseList {
  releases?: Array<{
    id?: string;
    title?: string;
    disambiguation?: string;
    annotation?: string;
    media?: Array<{ format?: string }>;
  }>;
}

function escapeLucene(s: string): string {
  return s.replace(/[+\-&|!(){}[\]^"~*?:\\/]/g, ' ').replace(/\s+/g, ' ').trim();
}

async function resolveMbReleaseGroupId(
  artist: string,
  album: string,
  title?: string,
): Promise<string | null> {
  const cleanArtist = escapeLucene(artist.split(/[&,]/)[0] || artist);
  const cleanAlbum = escapeLucene(stripAlbumNoise(album));

  if (cleanArtist && cleanAlbum) {
    const q = `artist:"${cleanArtist}" AND releasegroup:"${cleanAlbum}"`;
    const data = await mbFetchJson<MbReleaseGroupSearch>(
      `https://musicbrainz.org/ws/2/release-group/?query=${encodeURIComponent(q)}&fmt=json&limit=4`,
    );
    const hit = data?.['release-groups']?.[0]?.id;
    if (hit) return hit;
  }

  if (cleanArtist && title) {
    const cleanTitle = escapeLucene(stripAlbumNoise(title));
    const q = `artist:"${cleanArtist}" AND recording:"${cleanTitle}"`;
    const data = await mbFetchJson<MbRecordingSearch>(
      `https://musicbrainz.org/ws/2/recording/?query=${encodeURIComponent(q)}&fmt=json&limit=5`,
    );
    for (const rec of data?.recordings ?? []) {
      for (const rel of rec.releases ?? []) {
        const rgId = rel['release-group']?.id;
        if (rgId) return rgId;
      }
    }
  }

  return null;
}

async function tryMusicBrainzVinyl(
  artist: string,
  album: string,
  title?: string,
): Promise<VinylSuggestion | null> {
  const rgId = await resolveMbReleaseGroupId(artist, album, title);
  if (!rgId) return null;

  const data = await mbFetchJson<MbReleaseList>(
    `https://musicbrainz.org/ws/2/release?release-group=${encodeURIComponent(rgId)}&inc=media+annotation&limit=50&fmt=json`,
  );
  const releases = data?.releases ?? [];
  const vinylReleases = releases.filter((r) =>
    (r.media ?? []).some((m) => (m.format ?? '').toLowerCase().includes('vinyl')),
  );
  if (vinylReleases.length === 0) return null;

  const variants: VinylVariant[] = [];
  for (const rel of vinylReleases) {
    const textParts = [rel.disambiguation ?? '', rel.annotation ?? ''].filter(Boolean).join(' · ');
    const url = rel.id ? `https://musicbrainz.org/release/${rel.id}` : undefined;
    if (textParts) {
      const parsed = parsePressingText(textParts);
      if (parsed.hasExplicitColor && parsed.pattern) {
        variants.push({
          label: cleanPressingNote(textParts),
          pattern: parsed.pattern,
          colors: padColors(parsed.colors),
          translucent: Boolean(parsed.translucent || parsed.pattern === 'translucent'),
          source: 'musicbrainz',
          releaseUrl: url,
        });
      }
    }
  }

  const deduped = pickBestVariantAndDedupe(variants);
  const firstVinylUrl = vinylReleases[0].id
    ? `https://musicbrainz.org/release/${vinylReleases[0].id}`
    : undefined;

  if (deduped.length === 0) {
    const fallbackVariant: VinylVariant = {
      label: 'LP Negro estándar',
      pattern: 'black',
      colors: ['#151618', '#23262b', '#0d0e10'],
      translucent: false,
      source: 'musicbrainz',
      releaseUrl: firstVinylUrl,
    };
    return {
      foundRealVinyl: true,
      source: 'musicbrainz',
      pressingNote: 'Vinilo oficial encontrado (sin color específico — usando paleta de portada)',
      releaseUrl: firstVinylUrl,
      variants: [fallbackVariant],
    };
  }

  const best = deduped[0];
  return {
    foundRealVinyl: true,
    source: 'musicbrainz',
    pressingNote: best.label,
    releaseUrl: best.releaseUrl ?? firstVinylUrl,
    pattern: best.pattern,
    colors: best.colors,
    translucent: best.translucent,
    variants: deduped,
  };
}

const tavilyCache = new Map<string, { expiresAt: number; variant: VinylVariant | null }>();

export function clearTavilyCache(): void {
  tavilyCache.clear();
}

function escapeRegexLiteral(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function foldAccents(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function stripArtistAndAlbumFromSnippet(text: string, artist: string, album: string): string {
  let out = text;
  const phrases: string[] = [];
  for (const raw of [artist, album]) {
    const clean = raw.trim();
    if (clean.length >= 3) phrases.push(clean);
    const noArticle = clean.replace(/^(the|el|la|los|las)\s+/i, '').trim();
    if (noArticle.length >= 3 && noArticle !== clean) phrases.push(noArticle);
  }
  phrases.sort((a, b) => b.length - a.length);
  for (const p of phrases) {
    const re = new RegExp(escapeRegexLiteral(p), 'gi');
    out = out.replace(re, ' ');
    const folded = foldAccents(p);
    if (folded !== p.toLowerCase()) {
      const reFolded = new RegExp(escapeRegexLiteral(folded), 'gi');
      out = out.replace(reFolded, ' ');
    }
  }
  return out;
}

const SLEEVE_PHRASE_RE =
  /\b(portada|cover|carpeta|gatefold|sleeve|car[aá]tula|funda|caja|artwork)\b[^.,;\n]{0,28}/gi;

const VINYL_KEYWORD_RE =
  /\b(vinilo|vinyl|2x?lp|lp|12"|pressing|edici[oó]n|edition|color(?:ed|eado)?|splatter|m[aá]rmol|marbled|transl[uú]cid[oa]s?|transparentes?)\b/gi;

function buildWebVinylLabel(hex: string, pattern: VinylPattern, translucent: boolean): string {
  const colorName = HEX_TO_ES_NAME[hex] || 'color';
  if (pattern === 'splatter') return `Vinilo ${colorName} splatter (web)`;
  if (pattern === 'marble') return `Vinilo ${colorName} mármol (web)`;
  if (pattern === 'swirl') return `Vinilo ${colorName} swirl (web)`;
  if (pattern === 'split') return `Vinilo ${colorName} split (web)`;
  if (translucent || pattern === 'translucent') {
    return colorName === 'transparente'
      ? 'Vinilo transparente (web)'
      : `Vinilo ${colorName} translúcido (web)`;
  }
  return `Vinilo ${colorName} (web)`;
}

export function extractWebVinylVariantFromSnippets(params: {
  artist: string;
  album: string;
  answer?: string | null;
  results: Array<{ title?: string; url?: string; content?: string }>;
}): VinylVariant | null {
  const meaningfulRefWords = Array.from(
    new Set(
      `${foldAccents(params.artist)} ${foldAccents(params.album)}`
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 3 && !/^(the|los|las|del|con|por|and|for)$/.test(w)),
    ),
  );

  interface VoteBucket {
    weight: number;
    fromHighTrust: boolean;
    hex: string;
    pattern: VinylPattern;
    colors: string[];
    translucent: boolean;
    url?: string;
  }

  const votes = new Map<string, VoteBucket>();

  const recordWindows = (
    rawText: string,
    weight: number,
    fromHighTrust: boolean,
    url?: string,
  ) => {
    if (!rawText) return;
    const withoutNames = stripArtistAndAlbumFromSnippet(rawText, params.artist, params.album);
    const cleaned = withoutNames.replace(SLEEVE_PHRASE_RE, ' ');
    const seenWindows = new Set<string>();
    const kwRe = new RegExp(VINYL_KEYWORD_RE.source, 'gi');
    let match: RegExpExecArray | null;
    while ((match = kwRe.exec(cleaned)) !== null) {
      const start = Math.max(0, match.index - 60);
      const end = Math.min(cleaned.length, match.index + match[0].length + 60);
      const win = cleaned.slice(start, end).trim();
      if (!win || seenWindows.has(win)) continue;
      seenWindows.add(win);

      const parsed = parsePressingText(win);
      if (!parsed.hasExplicitColor || !parsed.pattern || !parsed.colors?.length) continue;
      const nonBlack = parsed.colors.filter((c) => c !== '#151618');
      if (nonBlack.length === 0) continue;

      const primaryHex = nonBlack[0];
      const finalColors = padColors([primaryHex, ...nonBlack.slice(1)]);
      const translucent = Boolean(parsed.translucent || parsed.pattern === 'translucent');
      const key = `${primaryHex}|${parsed.pattern}`;
      const existing = votes.get(key);
      if (existing) {
        existing.weight += weight;
        existing.fromHighTrust = existing.fromHighTrust || fromHighTrust;
        if (!existing.url && url) existing.url = url;
      } else {
        votes.set(key, {
          weight,
          fromHighTrust,
          hex: primaryHex,
          pattern: parsed.pattern,
          colors: finalColors,
          translucent,
          url,
        });
      }
    }
  };

  if (params.answer) {
    recordWindows(params.answer, 2, true, undefined);
  }

  for (const res of params.results ?? []) {
    const title = res.title ?? '';
    const content = res.content ?? '';
    const foldedAll = foldAccents(`${title} ${content}`);
    const isRelevant =
      meaningfulRefWords.length === 0 ||
      meaningfulRefWords.some((w) => foldedAll.includes(w));
    if (!isRelevant) continue;

    recordWindows(title, 2, true, res.url);
    recordWindows(content, 1, false, res.url);
  }

  const ranked = Array.from(votes.values()).sort((a, b) => b.weight - a.weight);
  const winner = ranked[0];
  if (!winner) return null;
  if (winner.weight < 2 && !winner.fromHighTrust) return null;

  return {
    label: buildWebVinylLabel(winner.hex, winner.pattern, winner.translucent),
    pattern: winner.pattern,
    colors: winner.colors,
    translucent: winner.translucent,
    source: 'web',
    releaseUrl: winner.url,
  };
}

interface TavilySearchResponse {
  answer?: string | null;
  results?: Array<{ title?: string; url?: string; content?: string }>;
}

async function tryTavilyWebVinyl(
  artist: string,
  album: string,
  title?: string,
): Promise<VinylVariant | null> {
  const apiKey = process.env.TAVILY_API_KEY?.trim();
  if (!apiKey) return null;

  const cleanAlbum = stripAlbumNoise(album || title || '');
  const cacheKey = `${artist.toLowerCase()}|${cleanAlbum.toLowerCase()}`;
  const cached = tavilyCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.variant;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const query = `"${artist}" "${cleanAlbum || album}" vinilo OR vinyl color OR edición OR pressing`;
    const res = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        query,
        search_depth: 'basic',
        max_results: 6,
        include_answer: true,
        include_images: false,
        exclude_domains: ['discogs.com', 'youtube.com', 'spotify.com', 'music.apple.com', 'genius.com'],
      }),
    });
    if (!res.ok) {
      return null;
    }
    const data = (await res.json()) as TavilySearchResponse;
    const variant = extractWebVinylVariantFromSnippets({
      artist,
      album: cleanAlbum || album,
      answer: data.answer,
      results: data.results ?? [],
    });
    tavilyCache.set(cacheKey, {
      expiresAt: Date.now() + 10 * 60 * 1000,
      variant,
    });
    return variant;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function lookupVinylPressing(
  artist: string,
  album: string,
  title?: string,
): Promise<VinylSuggestion> {
  if (!artist.trim() || (!album.trim() && !title?.trim())) {
    return { foundRealVinyl: false, source: 'cover' };
  }

  let discogs: VinylSuggestion | null = null;
  try {
    discogs = await tryDiscogsSearch(artist, album, title);
    const isDiscogsConclusive = Boolean(
      discogs && (discogs.photoKind === 'disc' || (discogs.pattern && discogs.pattern !== 'black')),
    );
    if (isDiscogsConclusive && discogs) {
      return discogs;
    }
  } catch {
    // Fall through gracefully.
  }

  if (process.env.TAVILY_API_KEY?.trim()) {
    try {
      const webVariant = await tryTavilyWebVinyl(artist, album, title);
      if (webVariant) {
        // Preserve real Discogs center label photo if Discogs had a label close-up (e.g., Revolá)
        const photoSource = discogs?.variants?.find((v) => v.fullPhotoUrl);
        const mergedVariant: VinylVariant = photoSource
          ? {
              ...webVariant,
              photoUrl: photoSource.photoUrl,
              fullPhotoUrl: photoSource.fullPhotoUrl,
              discCrop: photoSource.discCrop,
              labelCrop: photoSource.labelCrop,
              photoKind: photoSource.photoKind,
            }
          : webVariant;

        const variants = pickBestVariantAndDedupe([
          mergedVariant,
          ...(discogs?.variants ?? []),
        ]);
        // Keep web variant first as the primary suggestion even if Discogs had label photo rank boost
        const ordered = [
          mergedVariant,
          ...variants.filter(
            (v) => !(v.source === mergedVariant.source && v.label === mergedVariant.label),
          ),
        ];

        return {
          foundRealVinyl: true,
          source: 'web',
          pressingNote: mergedVariant.label,
          releaseUrl: mergedVariant.releaseUrl ?? discogs?.releaseUrl,
          pattern: mergedVariant.pattern,
          colors: mergedVariant.colors,
          translucent: mergedVariant.translucent,
          fullPhotoUrl: mergedVariant.fullPhotoUrl ?? discogs?.fullPhotoUrl,
          discCrop: mergedVariant.discCrop ?? discogs?.discCrop,
          labelCrop: mergedVariant.labelCrop ?? discogs?.labelCrop,
          photoKind: mergedVariant.photoKind ?? discogs?.photoKind,
          variants: ordered,
        };
      }
    } catch {
      // Fall through gracefully.
    }
  }

  if (discogs) return discogs;

  try {
    const mb = await tryMusicBrainzVinyl(artist, album, title);
    if (mb) return mb;
  } catch {
    // Fall through gracefully.
  }

  return { foundRealVinyl: false, source: 'cover' };
}

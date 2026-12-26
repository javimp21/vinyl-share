import type { VinylConfig } from '../types';
import { pickRoomColors } from './roomTheme';

export interface CoverPalette {
  primary: string;
  secondary: string;
  accent: string;
  /** Colors that can paint the room, best first */
  room: string[];
  baseShare: number;
  distinctShare: number;
  baseLum: number;
  baseSat: number;
  maxDist: number;
  secondShare: number;
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((n) => n.toString(16).padStart(2, '0'))
      .join('')
  );
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      case bn:
        h = (rn - gn) / d + 4;
        break;
    }
    h /= 6;
  }
  return [h * 360, s, l];
}

function colorDist(a: [number, number, number], b: [number, number, number]): number {
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

function mixRgb(
  a: [number, number, number],
  b: [number, number, number],
  t: number,
): [number, number, number] {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

export function loadProxiedImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load cover image'));
    img.src = url;
  });
}

export function proxiedImageUrl(rawUrl: string): string {
  if (!rawUrl) return '';
  if (rawUrl.startsWith('data:') || rawUrl.startsWith('/')) return rawUrl;
  if (rawUrl.startsWith('https://i.ytimg.com/')) return rawUrl; // open to other sites
  return `/api/image?url=${encodeURIComponent(rawUrl)}`;
}

/** Covers are square; YouTube's 4:3 hqdefault thumbnails have black bars above and below, so only crop those to 16:9 height */
export function drawSquareCover(ctx: CanvasRenderingContext2D, img: HTMLImageElement, size: number): void {
  const { naturalWidth: w, naturalHeight: h } = img;
  const isLetterboxed4x3 = w > 0 && h > 0 && Math.abs(w / h - 4 / 3) < 0.08;
  const side = isLetterboxed4x3 ? Math.min(h, (w * 9) / 16) : Math.min(w, h);
  ctx.drawImage(img, (w - side) / 2, (h - side) / 2, side, side, 0, 0, size, size);
}

const FALLBACK_PALETTE: CoverPalette = {
  primary: '#1b1e23',
  secondary: '#2d333b',
  accent: '#c8cdd4',
  room: ['#1b1e23'],
  baseShare: 1,
  distinctShare: 0,
  baseLum: 0.12,
  baseSat: 0.1,
  maxDist: 0,
  secondShare: 0,
};

export async function extractCoverPalette(
  imageUrl: string,
  _fallbackSeed = 42,
): Promise<CoverPalette> {
  if (!imageUrl) {
    return FALLBACK_PALETTE;
  }

  try {
    const img = await loadProxiedImage(proxiedImageUrl(imageUrl));
    const size = 96;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('No 2D context');

    drawSquareCover(ctx, img, size);
    const { data } = ctx.getImageData(0, 0, size, size);

    const pixels: Array<[number, number, number]> = [];
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 180) continue;
      pixels.push([data[i], data[i + 1], data[i + 2]]);
    }
    const total = pixels.length;
    if (total === 0) return FALLBACK_PALETTE;

    // Pass 1: Coarse quantization (step 32) keeping dark pixels too -> true dominant backdrop
    const bgMap = new Map<string, { count: number; rSum: number; gSum: number; bSum: number; satSum: number; lumSum: number }>();
    for (const [r, g, b] of pixels) {
      const [, s, l] = rgbToHsl(r, g, b);
      const key = `${Math.round(r / 32) * 32},${Math.round(g / 32) * 32},${Math.round(b / 32) * 32}`;
      const existing = bgMap.get(key);
      if (existing) {
        existing.count++;
        existing.rSum += r;
        existing.gSum += g;
        existing.bSum += b;
        existing.satSum += s;
        existing.lumSum += l;
      } else {
        bgMap.set(key, { count: 1, rSum: r, gSum: g, bSum: b, satSum: s, lumSum: l });
      }
    }

    const bgClusters = Array.from(bgMap.values())
      .map((b) => ({
        rgb: [b.rSum / b.count, b.gSum / b.count, b.bSum / b.count] as [number, number, number],
        share: b.count / total,
        sat: b.satSum / b.count,
        lum: b.lumSum / b.count,
        count: b.count,
      }))
      .sort((a, b) => b.count - a.count);

    const base = bgClusters[0];

    // Pass 2: Distinct pixels (dist >= 52 from base), coarsely bucketed (step 56) so small
    // gradients like night-time car headlights / golden grass stay merged instead of fragmenting.
    const accMap = new Map<string, { count: number; rSum: number; gSum: number; bSum: number; satSum: number; lumSum: number }>();
    let distinctCount = 0;

    for (const rgb of pixels) {
      if (colorDist(rgb, base.rgb) < 52) continue;
      distinctCount++;
      const [, s, l] = rgbToHsl(rgb[0], rgb[1], rgb[2]);
      const key = `${Math.round(rgb[0] / 56) * 56},${Math.round(rgb[1] / 56) * 56},${Math.round(rgb[2] / 56) * 56}`;
      const existing = accMap.get(key);
      if (existing) {
        existing.count++;
        existing.rSum += rgb[0];
        existing.gSum += rgb[1];
        existing.bSum += rgb[2];
        existing.satSum += s;
        existing.lumSum += l;
      } else {
        accMap.set(key, { count: 1, rSum: rgb[0], gSum: rgb[1], bSum: rgb[2], satSum: s, lumSum: l });
      }
    }

    const distinctShare = distinctCount / total;
    const accClusters = Array.from(accMap.values())
      .map((b) => {
        const rgb: [number, number, number] = [b.rSum / b.count, b.gSum / b.count, b.bSum / b.count];
        const share = b.count / total;
        const sat = b.satSum / b.count;
        const lum = b.lumSum / b.count;
        const dBase = colorDist(rgb, base.rgb);
        return {
          rgb,
          share,
          sat,
          lum,
          dBase,
          score: Math.pow(share, 0.45) * (0.45 + sat * 2.2) * (dBase / 140),
        };
      })
      .filter((x) => x.share >= 0.002)
      .sort((a, b) => b.score - a.score);

    // Pick focal accent (top scored distinct cluster, or farthest mild shift if almost solid)
    const accentEntry =
      accClusters[0] ??
      bgClusters
        .slice(1)
        .filter((x) => colorDist(x.rgb, base.rgb) >= 28)
        .sort((a, b) => colorDist(b.rgb, base.rgb) - colorDist(a.rgb, base.rgb))[0] ??
      null;

    const accentRgb: [number, number, number] = accentEntry
      ? accentEntry.rgb
      : base.lum < 0.5
        ? mixRgb(base.rgb, [215, 220, 228], 0.18)
        : mixRgb(base.rgb, [25, 28, 34], 0.18);

    const maxDist = colorDist(accentRgb, base.rgb);

    // Pick secondary: prefer a distinct third cluster well separated from both base & accent;
    // otherwise use a second accent shade or a natural 55/45 tonal blend between base & accent.
    const thirdEntry = accClusters.find(
      (c) => colorDist(c.rgb, base.rgb) >= 52 && colorDist(c.rgb, accentRgb) >= 52,
    );
    const secondBgEntry = bgClusters.find(
      (c) => colorDist(c.rgb, base.rgb) >= 52 && colorDist(c.rgb, accentRgb) >= 52,
    );
    const secondaryPick = thirdEntry ?? secondBgEntry ?? accClusters[1] ?? null;
    const secondaryRgb: [number, number, number] = secondaryPick
      ? secondaryPick.rgb
      : mixRgb(base.rgb, accentRgb, 0.48);

    const secondShare = thirdEntry ? thirdEntry.share : secondBgEntry ? secondBgEntry.share : 0;

    return {
      primary: rgbToHex(...base.rgb),
      secondary: rgbToHex(...secondaryRgb),
      accent: rgbToHex(...accentRgb),
      room: pickRoomColors(data),
      baseShare: base.share,
      distinctShare,
      baseLum: base.lum,
      baseSat: base.sat,
      maxDist,
      secondShare,
    };
  } catch {
    return FALLBACK_PALETTE;
  }
}

export function buildVinylFromPalette(palette: CoverPalette, seed: number): VinylConfig {
  // 1. Almost uniform single-color cover
  if (palette.distinctShare < 0.004 || palette.maxDist < 50) {
    if (palette.baseLum < 0.14 && palette.baseSat < 0.18) {
      return {
        pattern: 'black',
        primaryColor: palette.primary,
        secondaryColor: palette.secondary,
        accentColor: palette.accent,
        translucent: false,
        seed,
        source: 'cover',
        pressingNote: 'Inspirado en la portada (negro sólido)',
      };
    }
    const pattern = palette.baseSat >= 0.22 ? 'translucent' : 'solid';
    return {
      pattern,
      primaryColor: palette.primary,
      secondaryColor: palette.secondary,
      accentColor: palette.accent,
      translucent: pattern === 'translucent',
      seed,
      source: 'cover',
      pressingNote: 'Colores extraídos de la portada',
    };
  }

  // 2. Dominant backdrop with a small distinct focal accent (e.g. night sky + golden lights)
  if (
    palette.baseShare >= 0.65 &&
    palette.distinctShare >= 0.004 &&
    palette.distinctShare <= 0.25 &&
    palette.maxDist >= 65
  ) {
    return {
      pattern: 'splatter',
      primaryColor: palette.primary,
      secondaryColor: palette.secondary,
      accentColor: palette.accent,
      translucent: false,
      seed,
      source: 'cover',
      pressingNote: 'Colores extraídos de la portada',
    };
  }

  // 3. Two balanced high-contrast colors
  if (palette.secondShare >= 0.2 && palette.maxDist >= 75) {
    const pattern: VinylConfig['pattern'] = Math.abs(seed) % 2 === 0 ? 'marble' : 'split';
    return {
      pattern,
      primaryColor: palette.primary,
      secondaryColor: palette.secondary,
      accentColor: palette.accent,
      translucent: false,
      seed,
      source: 'cover',
      pressingNote: 'Colores extraídos de la portada',
    };
  }

  // 4. Multi-color vibrant covers
  const patterns: Array<VinylConfig['pattern']> = ['marble', 'splatter', 'swirl'];
  const chosen = patterns[Math.abs(seed) % patterns.length];
  return {
    pattern: chosen,
    primaryColor: palette.primary,
    secondaryColor: palette.secondary,
    accentColor: palette.accent,
    translucent: false,
    seed,
    source: 'cover',
    pressingNote: 'Colores extraídos de la portada',
  };
}

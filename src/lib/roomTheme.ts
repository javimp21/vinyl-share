// Derives the whole "room" (page, controls and 3D set) from the colors of the selected record.
// All perceptual work happens in OKLCH so every cover lands on a usable, legible background.

export interface RoomTheme {
  /** Room color once the needle is down. */
  room: string;
  /** Same hue with the lights down: what you see before the music starts. */
  roomOff: string;
  /** Raised surface over the room (fields, tracks, unselected discs). */
  surface: string;
  surfaceOff: string;
  /** Text color with guaranteed contrast over `room`. */
  ink: string;
  inkOff: string;
  /** Darkened room hue used for shadows cast on the floor. */
  shadow: string;
  isDark: boolean;
}

type Lch = [l: number, c: number, h: number];
type Rgb = [r: number, g: number, b: number];

function hexToRgb01(hex: string): Rgb {
  const clean = hex.replace('#', '').padEnd(6, '0');
  const n = parseInt(clean, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
const toGamma = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);

function hexToLch(hex: string): Lch {
  return rgb01ToLch(hexToRgb01(hex));
}

function rgb01ToLch(rgb: Rgb): Lch {
  const [r, g, b] = rgb.map(toLinear) as Rgb;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [L, Math.hypot(A, B), Math.atan2(B, A)];
}

function lchToLinear([L, C, h]: Lch): Rgb {
  const a = C * Math.cos(h);
  const b = C * Math.sin(h);
  const l = Math.pow(L + 0.3963377774 * a + 0.2158037573 * b, 3);
  const m = Math.pow(L - 0.1055613458 * a - 0.0638541728 * b, 3);
  const s = Math.pow(L - 0.0894841775 * a - 1.291485548 * b, 3);
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

/** Reduces chroma until the color fits in sRGB, so hues never shift by clipping. */
function lchToHex([L, C, h]: Lch): string {
  let c = C;
  let rgb = lchToLinear([L, c, h]);
  for (let i = 0; i < 24 && rgb.some((v) => v < -0.001 || v > 1.001); i++) {
    c *= 0.92;
    rgb = lchToLinear([L, c, h]);
  }
  return (
    '#' +
    rgb
      .map((v) =>
        Math.round(toGamma(Math.min(1, Math.max(0, v))) * 255)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}

function luminance(hex: string): number {
  const [r, g, b] = hexToRgb01(hex).map(toLinear) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

const GREY_CHROMA = 0.028;
const HUE_BINS = 36;

/**
 * Colors a cover can paint the room with, best first. A hue is worth how much of the cover it fills
 * times how vivid it is, so neither a grey backdrop nor a tiny red detail takes over the page.
 */
export function pickRoomColors(rgba: Uint8ClampedArray): string[] {
  const pixels: Lch[] = [];
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] < 180) continue;
    pixels.push(rgb01ToLch([rgba[i] / 255, rgba[i + 1] / 255, rgba[i + 2] / 255]));
  }
  if (pixels.length === 0) return [];

  const binOf = (h: number) =>
    Math.floor(((h / (2 * Math.PI) + 1) % 1) * HUE_BINS) % HUE_BINS;
  const found: Array<{ hex: string; score: number }> = [];
  const add = (group: Lch[], weightByChroma: boolean) => {
    if (group.length < pixels.length * 0.004) return;
    let w = 0;
    let l = 0;
    let a = 0;
    let b = 0;
    for (const [pl, pc, ph] of group) {
      const k = weightByChroma ? pc : 1;
      w += k;
      l += pl * k;
      a += pc * Math.cos(ph) * k;
      b += pc * Math.sin(ph) * k;
    }
    const mean: Lch = [l / w, Math.hypot(a, b) / w, Math.atan2(b, a)];
    const usableL = 1 - Math.abs(mean[0] - 0.62) * 0.9;
    found.push({
      hex: lchToHex(mean),
      score: Math.sqrt(group.length / pixels.length) * (mean[1] + 0.012) * usableL,
    });
  };

  add(pixels.filter((p) => p[1] < GREY_CHROMA), false);

  let vivid = pixels.filter((p) => p[1] >= GREY_CHROMA);
  for (let round = 0; round < 4 && vivid.length > 0; round++) {
    const hist = new Array<number>(HUE_BINS).fill(0);
    for (const p of vivid) hist[binOf(p[2])] += p[1];
    const around = (i: number) =>
      [-2, -1, 0, 1, 2].reduce((sum, d) => sum + hist[(i + d + HUE_BINS) % HUE_BINS], 0);
    let peak = 0;
    for (let i = 1; i < HUE_BINS; i++) if (around(i) > around(peak)) peak = i;
    const near = (p: Lch) => {
      const d = Math.abs(binOf(p[2]) - peak);
      return Math.min(d, HUE_BINS - d) <= 2;
    };
    add(vivid.filter(near), true);
    vivid = vivid.filter((p) => !near(p));
  }

  return found.sort((x, y) => y.score - x.score).slice(0, 5).map((f) => f.hex);
}

export function deriveRoomTheme(color: string): RoomTheme {
  const [l0, c0, h] = hexToLch(color);
  const isGrey = c0 < GREY_CHROMA;

  // Mid lightness is where neither black nor white text reads well, so push away from it.
  let L = clamp(l0, 0.4, 0.86);
  if (L > 0.55 && L < 0.68) L = 0.68;
  else if (L >= 0.47 && L <= 0.55) L = 0.47;
  // Yellows and golds turn to mud at mid lightness
  const hueDeg = ((h * 180) / Math.PI + 360) % 360;
  if (!isGrey && L >= 0.68 && hueDeg > 55 && hueDeg < 115) L = Math.max(L, 0.79);
  const C = isGrey ? Math.max(c0, 0.006) : clamp(c0 * 1.22, 0.06, 0.19);

  const room = lchToHex([L, C, h]);
  const darkInk = lchToHex([0.17, Math.min(C, 0.03), h]);
  const lightInk = lchToHex([0.975, Math.min(C, 0.014), h]);
  const isDark = contrastRatio(lightInk, room) >= contrastRatio(darkInk, room);

  const offC = isGrey ? 0.004 : Math.min(C * 0.3, 0.04);
  return {
    room,
    roomOff: lchToHex([0.235, offC, h]),
    surface: lchToHex([isDark ? L - 0.07 : L + 0.055, C * 0.88, h]),
    surfaceOff: lchToHex([0.3, offC, h]),
    ink: isDark ? lightInk : darkInk,
    inkOff: lchToHex([0.96, Math.min(offC, 0.012), h]),
    shadow: lchToHex([isDark ? 0.12 : 0.24, Math.min(C, 0.08), h]),
    isDark,
  };
}

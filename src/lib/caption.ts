// Song caption printed over the video. Drawn white on transparent and tinted in the scene,
// so the same texture works with the lights down and with the room fully lit.

export const CAPTION_W = 1080;
export const CAPTION_H = 300;
const PAD = 60;

const TITLE_FONT = '"Archivo", "Arial Black", system-ui, sans-serif';

// Widest first: short titles get the expanded cut, long ones the condensed, like an LP spine.
const STRETCHES = ['expanded', 'semi-expanded', 'normal', 'semi-condensed', 'condensed'] as const;

export async function loadCaptionFonts(): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts) return;
  await Promise.all([
    ...STRETCHES.map((s) => document.fonts.load(`800 ${s} 80px "Archivo"`)),
    document.fonts.load('500 normal 38px "Archivo"'),
  ]).catch(() => {});
}

function ellipsize(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
  if (ctx.measureText(text).width <= maxW) return text;
  let s = text;
  while (s.length > 1 && ctx.measureText(`${s}…`).width > maxW) s = s.slice(0, -1);
  return `${s.trimEnd()}…`;
}

/** Drops the "(feat. …)" / "- Remastered 2011" tails that only add noise on a video. */
export function cleanTitle(title: string): string {
  const cleaned = title
    .replace(/\s*[([](feat|ft|with|con)\.?\s[^)\]]*[)\]]/gi, '')
    .replace(/\s*[-–([]\s*[^-–([]*\bremaster(ed|izado)?\b[^)\]]*[)\]]?/gi, '')
    .trim();
  return cleaned || title;
}

export function drawCaption(
  canvas: HTMLCanvasElement,
  caption: { title: string; artist: string } | null,
): void {
  canvas.width = CAPTION_W;
  canvas.height = CAPTION_H;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, CAPTION_W, CAPTION_H);
  if (!caption) return;

  const maxW = CAPTION_W - PAD * 2;
  const title = cleanTitle(caption.title);
  ctx.fillStyle = '#ffffff';
  ctx.textBaseline = 'alphabetic';

  const maxSize = 104;
  const minSize = 62;
  let font = '';
  for (const stretch of STRETCHES) {
    ctx.font = `800 ${stretch} 100px ${TITLE_FONT}`;
    const size = Math.min(maxSize, (maxW / ctx.measureText(title).width) * 100);
    font = `800 ${stretch} ${Math.max(minSize, Math.floor(size))}px ${TITLE_FONT}`;
    if (size >= maxSize * 0.86) break;
  }

  const artistY = CAPTION_H - 62;
  ctx.font = font;
  ctx.fillText(ellipsize(ctx, title, maxW), PAD - 3, artistY - 56);

  ctx.font = `500 38px ${TITLE_FONT}`;
  ctx.globalAlpha = 0.82;
  ctx.fillText(ellipsize(ctx, caption.artist, maxW), PAD, artistY);
  ctx.globalAlpha = 1;
}

/** Jacket shown before any song is picked, so the set never looks empty. */
export function drawHouseSleeve(canvas: HTMLCanvasElement): void {
  const s = canvas.width;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#f3f1ea';
  ctx.fillRect(0, 0, s, s);

  // Oversized record leaving the jacket through the bottom right corner
  const cx = s * 0.7;
  const cy = s * 0.86;
  const R = s * 0.55;
  ctx.fillStyle = '#17171a';
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(240,236,225,0.2)';
  ctx.lineWidth = s * 0.0022;
  for (const k of [0.94, 0.87, 0.8, 0.73, 0.66, 0.59, 0.52]) {
    ctx.beginPath();
    ctx.arc(cx, cy, R * k, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.fillStyle = '#f4b41a';
  ctx.beginPath();
  ctx.arc(cx, cy, R * 0.36, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#f3f1ea';
  ctx.beginPath();
  ctx.arc(cx, cy, R * 0.035, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#17171a';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `800 expanded ${Math.round(s * 0.128)}px "Archivo", "Arial Black", sans-serif`;
  ctx.fillText('Vinyl', s * 0.05, s * 0.15);
  ctx.fillText('Share', s * 0.05, s * 0.268);
}

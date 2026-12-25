import * as THREE from 'three';
import type { CenterLabelMode, LabelCrop, VinylConfig } from '../types';
import { drawSquareCover, loadProxiedImage, proxiedImageUrl } from './palette';

function seededRand(seed: number): () => number {
  let s = (seed || 1337) >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0');
  const num = parseInt(full, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function mixRgb(
  a: [number, number, number],
  b: [number, number, number],
  t: number,
): [number, number, number] {
  const k = Math.max(0, Math.min(1, t));
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}

function rgbaStr(rgb: [number, number, number], alpha = 1): string {
  return `rgba(${Math.round(rgb[0])},${Math.round(rgb[1])},${Math.round(rgb[2])},${alpha})`;
}

// Fast smooth pseudo-noise for marble / swirl veins
function hash2(ix: number, iy: number, seed: number): number {
  let n = ix * 374761393 + iy * 668265263 + seed * 1442695041;
  n = (n ^ (n >> 13)) * 1274126177;
  return ((n ^ (n >> 16)) >>> 0) / 4294967295;
}

function valueNoise(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, seed);
  const b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed);
  const d = hash2(ix + 1, iy + 1, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm(x: number, y: number, seed: number): number {
  let val = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < 4; i++) {
    val += amp * valueNoise(x * freq, y * freq, seed + i * 19);
    freq *= 2.04;
    amp *= 0.5;
  }
  return val;
}

// Shared track band radii (normalized 0..1 where 1 = outer rim)
const TRACK_GAPS: Array<[number, number]> = [
  [0.955, 0.995], // lead-in rim
  [0.825, 0.842],
  [0.705, 0.720],
  [0.585, 0.600],
  [0.475, 0.490],
  [0.365, 0.425], // glossy dead-wax run-out groove
];

function isInTrackGap(rNorm: number): boolean {
  for (const [lo, hi] of TRACK_GAPS) {
    if (rNorm >= lo && rNorm <= hi) return true;
  }
  return false;
}

function paintProceduralVinylAlbedo(canvas: HTMLCanvasElement, cfg: VinylConfig): void {
  const size = canvas.width;
  const ctx = canvas.getContext('2d')!;
  const cx = size / 2;
  const cy = size / 2;
  const R = size / 2;

  const primary = hexToRgb(cfg.primaryColor);
  const secondary = hexToRgb(cfg.secondaryColor);
  const accent = hexToRgb(cfg.accentColor);
  const rand = seededRand(cfg.seed);

  if (cfg.pattern === 'black') {
    const grad = ctx.createRadialGradient(cx, cy, R * 0.34, cx, cy, R);
    grad.addColorStop(0, '#121316');
    grad.addColorStop(0.5, '#191b1f');
    grad.addColorStop(1, '#111214');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  } else if (cfg.pattern === 'solid' || cfg.pattern === 'translucent' || cfg.pattern === 'photo') {
    const base = cfg.pattern === 'translucent' ? mixRgb(primary, [240, 244, 248], 0.14) : primary;
    const darker = mixRgb(base, [10, 10, 12], 0.25);
    const grad = ctx.createRadialGradient(cx, cy, R * 0.32, cx, cy, R);
    grad.addColorStop(0, rgbaStr(darker));
    grad.addColorStop(0.42, rgbaStr(base));
    grad.addColorStop(0.95, rgbaStr(base));
    grad.addColorStop(1, rgbaStr(darker));
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  } else if (cfg.pattern === 'split') {
    ctx.fillStyle = rgbaStr(primary);
    ctx.fillRect(0, 0, size, size);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rand() * Math.PI);
    ctx.fillStyle = rgbaStr(secondary);
    ctx.fillRect(-R, 0, size, R);
    ctx.restore();
  } else if (cfg.pattern === 'marble' || cfg.pattern === 'swirl') {
    // Computed at 1024 and scaled up: these patterns are smooth, and 2048 would cost 4x on phones
    const n0 = Math.min(1024, size);
    const c0 = n0 / 2;
    const img = ctx.createImageData(n0, n0);
    const data = img.data;
    const seed = cfg.seed || 77;
    const isSwirl = cfg.pattern === 'swirl';
    for (let y = 0; y < n0; y++) {
      const dy = (y - c0) / c0;
      for (let x = 0; x < n0; x++) {
        const dx = (x - c0) / c0;
        const idx = (y * n0 + x) * 4;
        const r = Math.sqrt(dx * dx + dy * dy);
        let t = 0.5;
        let t2 = 0;
        if (isSwirl) {
          const theta = Math.atan2(dy, dx);
          const n = fbm(dx * 2.2 + 4, dy * 2.2 + 4, seed);
          const wave = Math.sin(theta * 5 + r * 7.5 + n * 3.8);
          t = wave * 0.5 + 0.5;
          t2 = Math.max(0, Math.sin(theta * 3 - r * 5.2 + n * 2.4) * 0.5 + 0.5 - 0.55) * 1.9;
        } else {
          const warp = fbm(dx * 2.6 + 2.1, dy * 2.6 + 3.4, seed);
          const v = fbm(dx * 3.4 + warp * 2.4, dy * 3.4 - warp * 1.8, seed + 41);
          const vein = Math.pow(Math.abs(Math.sin((dx * 2.0 + dy * 1.6 + v * 2.9) * Math.PI)), 0.72);
          t = vein;
          t2 = Math.max(0, v - 0.6) * 1.7;
        }
        let col = mixRgb(primary, secondary, Math.pow(t, 1.15));
        if (t2 > 0.05) {
          col = mixRgb(col, accent, Math.min(0.85, t2 * 0.75));
        }
        data[idx] = col[0];
        data[idx + 1] = col[1];
        data[idx + 2] = col[2];
        data[idx + 3] = 255;
      }
    }
    const tile = document.createElement('canvas');
    tile.width = n0;
    tile.height = n0;
    tile.getContext('2d')!.putImageData(img, 0, 0);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(tile, 0, 0, size, size);
  } else if (cfg.pattern === 'splatter') {
    ctx.fillStyle = rgbaStr(primary);
    ctx.fillRect(0, 0, size, size);

    // Subtle soft center bloom
    const bloom = ctx.createRadialGradient(cx, cy, R * 0.1, cx, cy, R * 0.72);
    bloom.addColorStop(0, rgbaStr(secondary, 0.16));
    bloom.addColorStop(1, rgbaStr(primary, 0));
    ctx.fillStyle = bloom;
    ctx.fillRect(0, 0, size, size);

    // Radial splatter streaks radiating outward from label area
    const drawStreaks = (color: [number, number, number], count: number, widthScale: number) => {
      for (let i = 0; i < count; i++) {
        const angle = rand() * Math.PI * 2;
        const inner = R * (0.28 + rand() * 0.18);
        const outer = R * (0.68 + rand() * 0.34);
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(angle);
        ctx.beginPath();
        const halfBase = (0.008 + rand() * 0.022) * R * widthScale;
        ctx.moveTo(inner, -halfBase * 0.4);
        ctx.quadraticCurveTo(
          (inner + outer) * 0.5,
          -halfBase * (0.9 + rand() * 0.7),
          outer,
          -halfBase * (0.15 + rand() * 0.35),
        );
        ctx.lineTo(outer, halfBase * (0.15 + rand() * 0.35));
        ctx.quadraticCurveTo(
          (inner + outer) * 0.5,
          halfBase * (0.9 + rand() * 0.7),
          inner,
          halfBase * 0.4,
        );
        ctx.closePath();
        ctx.fillStyle = rgbaStr(color, 0.78 + rand() * 0.22);
        ctx.fill();

        // Droplet dots beyond tip
        const drops = 1 + Math.floor(rand() * 4);
        for (let d = 0; d < drops; d++) {
          const dr = outer * (0.72 + rand() * 0.28);
          const dyOff = (rand() - 0.5) * halfBase * 2.8;
          ctx.beginPath();
          ctx.arc(Math.min(R * 0.99, dr), dyOff, (0.004 + rand() * 0.012) * R, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
    };

    drawStreaks(secondary, 26, 0.72);
    drawStreaks(accent, 18, 0.55);
  }

  // Subtle concentric groove tone modulation & glossy track separator rings
  const px = size / 1024;
  for (let step = Math.floor(512 * 0.35); step < 512; step += 1) {
    const rPx = step * px;
    const rNorm = rPx / R;
    const isGap = isInTrackGap(rNorm);
    if (isGap) {
      ctx.strokeStyle = 'rgba(0,0,0,0.22)';
      ctx.lineWidth = 1.1 * px;
      ctx.beginPath();
      ctx.arc(cx, cy, rPx, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      const micro = (Math.sin(step * 1.9) + Math.sin(step * 0.47)) * 0.25 + 0.5;
      const isDark = cfg.pattern === 'black';
      ctx.strokeStyle = isDark
        ? `rgba(255,255,255,${0.015 + micro * 0.032})`
        : `rgba(0,0,0,${0.03 + micro * 0.055})`;
      ctx.lineWidth = 0.6 * px;
      ctx.beginPath();
      ctx.arc(cx, cy, rPx, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // Subtle inner run-out darkening and edge bevel highlight
  const runout = ctx.createRadialGradient(cx, cy, R * 0.33, cx, cy, R * 0.44);
  runout.addColorStop(0, 'rgba(0,0,0,0.24)');
  runout.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = runout;
  ctx.fillRect(0, 0, size, size);
}

export function drawProceduralVinylAlbedoSync(
  canvas: HTMLCanvasElement,
  cfg: VinylConfig,
): void {
  paintProceduralVinylAlbedo(canvas, cfg);
}

export async function drawVinylAlbedoToCanvas(
  canvas: HTMLCanvasElement,
  cfg: VinylConfig,
  isStillValid?: () => boolean,
): Promise<void> {
  // Always draw clean procedural fallback synchronously first so there is zero flash
  paintProceduralVinylAlbedo(canvas, cfg);

  if (cfg.pattern !== 'photo' || !cfg.fullPhotoUrl) {
    return;
  }

  try {
    const img = await loadProxiedImage(proxiedImageUrl(cfg.fullPhotoUrl));
    if (isStillValid && !isStillValid()) return;

    const size = canvas.width;
    const ctx = canvas.getContext('2d')!;
    const cx = size / 2;
    const cy = size / 2;
    const R = size / 2;

    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    const crop = cfg.discCrop ?? { cx: 0.5, cy: 0.5, r: 0.49 };
    const base = Math.min(w, h);
    const side = Math.min(base, Math.max(32, crop.r * 2 * base));
    const sx = Math.max(0, Math.min(w - side, crop.cx * w - side / 2));
    const sy = Math.max(0, Math.min(h - side, crop.cy * h - side / 2));

    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);

    // Lighter groove & track-separator overlay so real disc photo stays vivid under 3D groove maps
    for (let rPx = Math.floor(R * 0.35); rPx < R; rPx += 2) {
      const rNorm = rPx / R;
      if (isInTrackGap(rNorm)) {
        ctx.strokeStyle = 'rgba(0,0,0,0.12)';
        ctx.lineWidth = 1.4;
      } else {
        const micro = (Math.sin(rPx * 1.9) + Math.sin(rPx * 0.47)) * 0.5 + 0.5;
        ctx.strokeStyle = `rgba(0,0,0,${0.012 + micro * 0.025})`;
        ctx.lineWidth = 1.0;
      }
      ctx.beginPath();
      ctx.arc(cx, cy, rPx, 0, Math.PI * 2);
      ctx.stroke();
    }

    const runout = ctx.createRadialGradient(cx, cy, R * 0.33, cx, cy, R * 0.44);
    runout.addColorStop(0, 'rgba(0,0,0,0.12)');
    runout.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = runout;
    ctx.fillRect(0, 0, size, size);
  } catch {
    // Keep clean synchronous procedural fallback
  }
}

export function createVinylAlbedoTexture(cfg: VinylConfig): THREE.CanvasTexture {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  paintProceduralVinylAlbedo(canvas, cfg);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

export function createVinylGrooveBumpAndRoughness(): {
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  anisotropyMap: THREE.CanvasTexture;
} {
  // Bump & Roughness share exact radial groove layout
  const size = 2048;
  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;

  const cx = size / 2;
  const cy = size / 2;
  const R = size / 2;

  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = 'rgb(70,70,70)';
  rCtx.fillRect(0, 0, size, size);

  for (let rPx = Math.floor(R * 0.35); rPx < R; rPx += 1) {
    const isGap = isInTrackGap(rPx / R);
    // Music is never even: louder passages cut wider, slightly rougher grooves
    const loud = 0.5 + 0.5 * Math.sin(rPx * 0.061 + Math.sin(rPx * 0.017) * 2.2);
    const wave = 0.5 + 0.5 * Math.sin(rPx * 1.57);
    const b = isGap ? 128 : Math.round(128 + (wave - 0.5) * (70 + loud * 60));
    const r = isGap ? 64 : Math.round(96 + loud * 34 + wave * 12);
    bCtx.strokeStyle = `rgb(${b},${b},${b})`;
    rCtx.strokeStyle = `rgb(${r},${r},${r})`;
    for (const c of [bCtx, rCtx]) {
      c.lineWidth = 1.4;
      c.beginPath();
      c.arc(cx, cy, rPx, 0, Math.PI * 2);
      c.stroke();
    }
  }

  // Radial tangent anisotropy map (512x512) -> physical bowtie reflection!
  const aSize = 512;
  const anisoCanvas = document.createElement('canvas');
  anisoCanvas.width = aSize;
  anisoCanvas.height = aSize;
  const aCtx = anisoCanvas.getContext('2d')!;
  const aImg = aCtx.createImageData(aSize, aSize);
  const aData = aImg.data;
  const ac = aSize / 2;
  for (let y = 0; y < aSize; y++) {
    const dy = y - ac;
    for (let x = 0; x < aSize; x++) {
      const dx = x - ac;
      const len = Math.sqrt(dx * dx + dy * dy) || 1;
      // Tangent direction perpendicular to radius
      const tx = -dy / len;
      const ty = dx / len;
      const idx = (y * aSize + x) * 4;
      aData[idx] = Math.round((tx * 0.5 + 0.5) * 255);
      aData[idx + 1] = Math.round((ty * 0.5 + 0.5) * 255);
      aData[idx + 2] = 255;
      aData[idx + 3] = 255;
    }
  }
  aCtx.putImageData(aImg, 0, 0);

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.anisotropy = 16;
  bumpMap.needsUpdate = true;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.anisotropy = 16;
  roughnessMap.needsUpdate = true;

  const anisotropyMap = new THREE.CanvasTexture(anisoCanvas);
  anisotropyMap.needsUpdate = true;

  return { bumpMap, roughnessMap, anisotropyMap };
}

export interface CenterLabelParams {
  coverUrl?: string;
  realDiscPhotoUrl?: string;
  realLabelCrop?: LabelCrop;
  centerLabelMode: CenterLabelMode;
}

function paintCenterLabel(
  canvas: HTMLCanvasElement,
  img: HTMLImageElement | null,
  crop: LabelCrop | null,
  mode: CenterLabelMode,
): void {
  const size = canvas.width;
  const ctx = canvas.getContext('2d')!;
  const cx = size / 2;
  const cy = size / 2;
  const R = size / 2;

  ctx.clearRect(0, 0, size, size);
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.clip();

  const drewImage = Boolean(img);
  if (img) {
    if (crop) {
      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;
      const base = Math.min(w, h);
      const side = Math.min(base, Math.max(16, crop.r * 2 * base));
      const sx = Math.max(0, Math.min(w - side, crop.cx * w - side / 2));
      const sy = Math.max(0, Math.min(h - side, crop.cy * h - side / 2));
      ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
    } else {
      drawSquareCover(ctx, img, size);
    }
  } else if (mode === 'black') {
    const grad = ctx.createRadialGradient(cx * 0.9, cy * 0.85, 24, cx, cy, R);
    grad.addColorStop(0, '#151618');
    grad.addColorStop(1, '#0f1013');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(cx, cy, R * 0.84, 0, Math.PI * 2);
    ctx.stroke();
  } else {
    // Warm-white clean label (used for 'white' and fallback when image is unavailable)
    const grad = ctx.createRadialGradient(cx * 0.9, cy * 0.85, 24, cx, cy, R);
    grad.addColorStop(0, '#f0ede6');
    grad.addColorStop(1, '#dcd7cc');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    ctx.strokeStyle = 'rgba(0,0,0,0.08)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(cx, cy, R * 0.84, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Subtle vignette rim
  const rimGrad = ctx.createRadialGradient(cx, cy, R * 0.78, cx, cy, R);
  rimGrad.addColorStop(0, 'rgba(0,0,0,0)');
  rimGrad.addColorStop(1, drewImage ? 'rgba(0,0,0,0.34)' : 'rgba(0,0,0,0.14)');
  ctx.fillStyle = rimGrad;
  ctx.fillRect(0, 0, size, size);

  // Pressing ring indentations (authentic LP label emboss — zero text)
  ctx.strokeStyle = drewImage
    ? 'rgba(255,255,255,0.14)'
    : mode === 'black'
      ? 'rgba(255,255,255,0.12)'
      : 'rgba(255,255,255,0.28)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, R * 0.56, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = drewImage
    ? 'rgba(0,0,0,0.30)'
    : mode === 'black'
      ? 'rgba(0,0,0,0.45)'
      : 'rgba(0,0,0,0.18)';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(cx, cy, R * 0.575, 0, Math.PI * 2);
  ctx.stroke();

  // Spindle hole collar
  ctx.beginPath();
  ctx.arc(cx, cy, R * 0.086, 0, Math.PI * 2);
  ctx.fillStyle = '#0e0f12';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.restore();
}

export function drawBlankCenterLabelSync(
  canvas: HTMLCanvasElement,
  params: CenterLabelParams,
): void {
  paintCenterLabel(canvas, null, null, params.centerLabelMode);
}

export async function drawCenterLabelToCanvas(
  canvas: HTMLCanvasElement,
  params: CenterLabelParams,
  isStillValid?: () => boolean,
): Promise<void> {
  // Always draw clean label synchronously first so canvas is never empty/white
  paintCenterLabel(canvas, null, null, params.centerLabelMode);

  if (params.centerLabelMode === 'black' || params.centerLabelMode === 'white') {
    return;
  }

  if (params.centerLabelMode === 'real' && params.realDiscPhotoUrl) {
    try {
      const img = await loadProxiedImage(proxiedImageUrl(params.realDiscPhotoUrl));
      if (isStillValid && !isStillValid()) return;
      const crop = params.realLabelCrop ?? { cx: 0.5, cy: 0.5, r: 0.167 };
      paintCenterLabel(canvas, img, crop, 'real');
      return;
    } catch {
      // Fall through to coverUrl fallback
    }
  }

  if (!params.coverUrl) {
    return;
  }

  try {
    const img = await loadProxiedImage(proxiedImageUrl(params.coverUrl));
    if (isStillValid && !isStillValid()) return;
    paintCenterLabel(canvas, img, null, 'cover');
  } catch {
    // Keep clean warm-white fallback
  }
}

export async function createCenterLabelTexture(
  params: CenterLabelParams,
): Promise<THREE.CanvasTexture> {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  await drawCenterLabelToCanvas(canvas, params);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

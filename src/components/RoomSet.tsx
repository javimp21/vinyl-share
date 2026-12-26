import React, { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { EnvironmentStyle } from '../types';
import type { RoomTheme } from '../lib/roomTheme';
import { drawSquareCover, loadProxiedImage, proxiedImageUrl } from '../lib/palette';
import { drawHouseSleeve } from '../lib/houseSleeve';

/** Projection of the flood origin into the canvas, recomputed on every frame. */
export interface FloodView {
  /** NDC position the color spreads from. */
  center: THREE.Vector2;
  /** NDC height of one scene unit at that point. */
  unit: number;
  /** width / height of the canvas being rendered. */
  aspect: number;
  /** Vertical squash of a circle lying on the desk. */
  squash: number;
}

export interface RoomSetHandle {
  setLight: (lit: number, view: FloodView, exporting?: boolean) => void;
}

const IS_MOBILE =
  typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;

interface RoomSetProps {
  environment: EnvironmentStyle;
  theme: RoomTheme;
  coverUrl?: string;
  showSleeve: boolean;
  dustCoverOpen: boolean;
  /** Animate from the previous room color when a new record is chosen. */
  animateTheme: boolean;
}

const BACKDROP_VERT = /* glsl */ `
  varying vec2 vNdc;
  void main() {
    vNdc = position.xy;
    gl_Position = vec4(position.xy, 1.0, 1.0);
  }
`;

// Colors go in and out as plain sRGB so the canvas matches the page background to the exact value.
const BACKDROP_FRAG = /* glsl */ `
  varying vec2 vNdc;
  uniform vec3 uOff;
  uniform vec3 uOn;
  uniform vec3 uPrevOn;
  uniform float uSwap;
  uniform float uLit;
  uniform float uStudio;
  uniform vec2 uCenter;
  uniform float uUnit;
  uniform float uAspect;
  uniform float uSquash;

  float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

  void main() {
    vec2 d = (vNdc - uCenter) * vec2(uAspect, 1.0) / uUnit;
    float onFloor = length(vec2(d.x, d.y / uSquash));

    // How far the wave has to travel to clear the furthest corner
    vec2 far = (abs(uCenter) + 1.0) * vec2(uAspect, 1.0) / uUnit;
    float reach = length(vec2(far.x, far.y / uSquash)) + 1.0;

    float swapR = reach * uSwap * uSwap;
    vec3 on = mix(uOn, uPrevOn, step(0.0001, 1.0 - uSwap) * smoothstep(swapR - 0.5, swapR + 0.05, onFloor));

    float k = uLit * uLit * (3.0 - 2.0 * uLit);
    float r = reach * k * k;
    float wave = uLit >= 1.0 ? 1.0 : uLit <= 0.0 ? 0.0 : 1.0 - smoothstep(r - 0.35, r + 0.03, onFloor);

    // Pool of light on the floor. Fades to the exact room color before the edges of the page.
    float pool = exp(-dot(d * vec2(0.27, 0.4), d * vec2(0.27, 0.4)));
    vec3 off = uOff * (1.0 + 0.34 * pool);
    vec3 lit = on + (vec3(1.0) - on) * 0.13 * pool;

    // Studio stays dark: the record color only glows behind the set
    vec3 glow = uOff * 0.62 + on * 0.72 * exp(-dot(d * vec2(0.23, 0.3), d * vec2(0.23, 0.3)));
    lit = mix(lit, glow, uStudio);
    off = mix(off, uOff * 0.62, uStudio);

    vec3 col = mix(off, lit, wave);
    col += (hash(gl_FragCoord.xy) - 0.5) / 255.0;
    gl_FragColor = vec4(col, 1.0);
  }
`;

function srgbVec(hex: string): THREE.Vector3 {
  const n = parseInt(hex.slice(1), 16);
  return new THREE.Vector3(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

/** Soft rounded-rect blob: contact shadow under the turntable and the sleeve stand. */
function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = Math.abs((x + 0.5) / size - 0.5) * 2;
      const v = Math.abs((y + 0.5) / size - 0.5) * 2;
      const dx = Math.max(0, u - 0.7) / 0.3;
      const dy = Math.max(0, v - 0.7) / 0.3;
      const a = Math.max(0, 1 - Math.hypot(dx, dy));
      const i = (y * size + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
      img.data[i + 3] = Math.round(255 * a * a * (3 - 2 * a));
    }
  }
  ctx.putImageData(img, 0, 0);
  return new THREE.CanvasTexture(canvas);
}

function createOakTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  let seed = 102938;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };
  for (let y = 0; y < size; y++) {
    const wave = Math.sin(y * 0.045) * 8 + Math.sin(y * 0.14) * 3;
    const tone = Math.sin((y + wave) * 0.22) * 14 + (rand() - 0.5) * 10;
    ctx.fillStyle = `rgb(${Math.round(184 + tone)},${Math.round(138 + tone * 0.8)},${Math.round(96 + tone * 0.6)})`;
    ctx.fillRect(0, y, size, 1);
  }
  ctx.fillStyle = 'rgba(78,50,26,0.18)';
  for (let i = 0; i < 650; i++) {
    ctx.fillRect(rand() * size, rand() * size, 8 + rand() * 32, 1.2);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

function createGrilleTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#2a2b2e';
  ctx.fillRect(0, 0, size, size);
  for (let y = 0; y < size; y += 4) {
    for (let x = 0; x < size; x += 4) {
      const v = (x + y) % 8 === 0 ? 58 : 38;
      ctx.fillStyle = `rgb(${v},${v},${v + 2})`;
      ctx.fillRect(x, y, 2, 2);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 5);
  return tex;
}

const SLEEVE = 3.12;

function createSleeveBackTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#e7e3da';
  ctx.fillRect(0, 0, size, size);

  let seed = 88421;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };
  ctx.fillStyle = 'rgba(110,102,88,0.06)';
  for (let i = 0; i < 900; i++) {
    ctx.fillRect(rand() * size, rand() * size, 2, 2);
  }

  // Subtle circular record impression on the matte cardboard back
  ctx.strokeStyle = 'rgba(120,112,98,0.14)';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size * 0.43, 0, Math.PI * 2);
  ctx.stroke();

  // Small barcode patch bottom-right
  const bx = size - 62;
  const by = size - 44;
  ctx.fillStyle = '#f8f6f2';
  ctx.fillRect(bx, by, 44, 28);
  ctx.fillStyle = '#1b1b1e';
  for (let x = 4; x < 40; x += 3) {
    const w = rand() > 0.55 ? 2 : 1;
    ctx.fillRect(bx + x, by + 4, w, 18);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** The album jacket on a "now playing" ledge behind the turntable. */
const Sleeve: React.FC<{ coverUrl?: string; z: number }> = ({ coverUrl, z }) => {
  const matRef = useRef<THREE.MeshPhysicalMaterial>(null);
  const { canvas, texture, backTexture } = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 1024;
    c.height = 1024;
    drawHouseSleeve(c);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return { canvas: c, texture: t, backTexture: createSleeveBackTexture() };
  }, []);

  useEffect(
    () => () => {
      texture.dispose();
      backTexture.dispose();
    },
    [backTexture, texture],
  );

  useEffect(() => {
    let alive = true;
    if (!coverUrl) {
      void document.fonts?.load('800 expanded 200px "Archivo"').finally(() => {
        if (!alive) return;
        drawHouseSleeve(canvas);
        texture.needsUpdate = true;
      });
      return () => {
        alive = false;
      };
    }
    void loadProxiedImage(proxiedImageUrl(coverUrl))
      .then((img) => {
        if (!alive) return;
        const ctx = canvas.getContext('2d')!;
        ctx.imageSmoothingQuality = 'high';
        drawSquareCover(ctx, img, canvas.width);
        texture.needsUpdate = true;
      })
      .catch(() => {
        // Keep whatever jacket was already on the stand
      });
    return () => {
      alive = false;
    };
  }, [canvas, coverUrl, texture]);

  return (
    <group position={[-0.02, 0, z]}>
      <mesh position={[0, 0.07, 0.06]} castShadow receiveShadow>
        <boxGeometry args={[2.1, 0.14, 0.44]} />
        <meshStandardMaterial color="#1b1b1e" roughness={0.5} metalness={0.2} />
      </mesh>
      <group position={[0, 0.12, 0.02]} rotation={[-0.2, 0, 0]}>
        <mesh position={[0, SLEEVE / 2, 0]} castShadow receiveShadow>
          <boxGeometry args={[SLEEVE, SLEEVE, 0.045]} />
          <meshStandardMaterial color="#e9e6df" roughness={0.8} />
        </mesh>
        <mesh position={[0, SLEEVE / 2, 0.0235]} receiveShadow>
          <planeGeometry args={[SLEEVE, SLEEVE]} />
          <meshPhysicalMaterial
            ref={matRef}
            map={texture}
            roughness={0.52}
            clearcoat={0.25}
            clearcoatRoughness={0.35}
            envMapIntensity={0.55}
          />
        </mesh>
        <mesh position={[0, SLEEVE / 2, -0.0235]} rotation={[0, Math.PI, 0]} receiveShadow>
          <planeGeometry args={[SLEEVE, SLEEVE]} />
          <meshStandardMaterial map={backTexture} roughness={0.86} />
        </mesh>
      </group>
    </group>
  );
};

export const RoomSet = forwardRef<RoomSetHandle, RoomSetProps>(
  ({ environment, theme, coverUrl, showSleeve, dustCoverOpen, animateTheme }, ref) => {
    const hemiRef = useRef<THREE.HemisphereLight>(null);
    const keyRef = useRef<THREE.DirectionalLight>(null);
    const bounceRef = useRef<THREE.DirectionalLight>(null);

    const backdrop = useMemo(() => {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute(
        'position',
        new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3),
      );
      const material = new THREE.ShaderMaterial({
        vertexShader: BACKDROP_VERT,
        fragmentShader: BACKDROP_FRAG,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
        uniforms: {
          uOff: { value: srgbVec(theme.roomOff) },
          uOn: { value: srgbVec(theme.room) },
          uPrevOn: { value: srgbVec(theme.room) },
          uSwap: { value: 1 },
          uLit: { value: 0 },
          uStudio: { value: 0 },
          uCenter: { value: new THREE.Vector2() },
          uUnit: { value: 0.2 },
          uAspect: { value: 1 },
          uSquash: { value: 0.6 },
        },
      });
      return { geometry, material };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const isDesk = environment === 'desk';
    const sleeveZ = dustCoverOpen ? -3.75 : -2.15;

    const contactTexture = useMemo(() => createContactShadowTexture(), []);
    const deskTextures = useMemo(
      () => (isDesk ? { oak: createOakTexture(), grille: createGrilleTexture() } : null),
      [isDesk],
    );

    useEffect(() => {
      return () => {
        backdrop.geometry.dispose();
        backdrop.material.dispose();
        contactTexture.dispose();
      };
    }, [backdrop, contactTexture]);

    useEffect(() => {
      if (!deskTextures) return;
      return () => {
        deskTextures.oak.dispose();
        deskTextures.grille.dispose();
      };
    }, [deskTextures]);

    const colors = useMemo(
      () => ({ room: new THREE.Color(theme.room), shadow: new THREE.Color(theme.shadow) }),
      [theme],
    );

    const swapStartRef = useRef(0);
    useEffect(() => {
      const u = backdrop.material.uniforms;
      const next = srgbVec(theme.room);
      if (!next.equals(u.uOn.value)) {
        u.uPrevOn.value.copy(u.uOn.value);
        u.uOn.value.copy(next);
        swapStartRef.current = animateTheme ? performance.now() : 0;
      }
      u.uOff.value.copy(srgbVec(theme.roomOff));
    }, [animateTheme, backdrop, theme]);

    useEffect(() => {
      backdrop.material.uniforms.uStudio.value = environment === 'studio' ? 1 : 0;
    }, [backdrop, environment]);

    useImperativeHandle(
      ref,
      () => ({
        setLight: (lit, view, exporting) => {
          const u = backdrop.material.uniforms;
          u.uLit.value = lit;
          u.uCenter.value.copy(view.center);
          u.uUnit.value = view.unit;
          u.uAspect.value = view.aspect;
          u.uSquash.value = view.squash;
          u.uSwap.value = exporting
            ? 1
            : swapStartRef.current
              ? Math.min(1, (performance.now() - swapStartRef.current) / 900)
              : 1;

          const level = lit * lit * (3 - 2 * lit);
          const day = environment === 'desk';
          const base = day ? 0.72 : environment === 'studio' ? 0.5 : 0.42;
          const power = base + (1 - base) * level;
          if (hemiRef.current) {
            hemiRef.current.intensity = (environment === 'studio' ? 0.45 : 1.05) * power;
            hemiRef.current.groundColor.copy(colors.room);
          }
          if (keyRef.current) keyRef.current.intensity = (environment === 'studio' ? 2.3 : 2.7) * power;
          if (bounceRef.current) {
            bounceRef.current.color.copy(colors.room);
            bounceRef.current.intensity = environment === 'studio' ? 3.2 * level : 1.3 * level;
          }
        },
      }),
      [backdrop, colors, environment],
    );

    return (
      <>
        <mesh
          geometry={backdrop.geometry}
          material={backdrop.material}
          frustumCulled={false}
          renderOrder={-1000}
        />

        <hemisphereLight ref={hemiRef} args={['#ffffff', theme.room, 1]} />
        {/* Key: high, front left. Leaves a soft shadow to the right and lights the jacket. */}
        <directionalLight
          ref={keyRef}
          position={[-4.4, 8.6, 5.2]}
          color="#fff8ee"
          castShadow
          shadow-mapSize={IS_MOBILE ? [1024, 1024] : [2048, 2048]}
          shadow-camera-near={1}
          shadow-camera-far={24}
          shadow-camera-left={-7}
          shadow-camera-right={7}
          shadow-camera-top={7}
          shadow-camera-bottom={-7}
          shadow-bias={-0.0006}
          shadow-normalBias={0.02}
        />
        {/* Back light: draws the bright bow-tie across the grooves */}
        <directionalLight position={[2.6, 5.4, -7.5]} intensity={1.5} color="#ffffff" />
        <directionalLight ref={bounceRef} position={[6, 2.2, 1.5]} color={theme.room} />

        {isDesk && deskTextures ? (
          <group>
            <mesh position={[0, -0.05, 2]} receiveShadow>
              <boxGeometry args={[40, 0.1, 14]} />
              <meshStandardMaterial color="#e6e1d7" roughness={0.78} />
            </mesh>
            <mesh position={[0, 6, -5]} receiveShadow>
              <planeGeometry args={[40, 13]} />
              <meshStandardMaterial color="#d9d4c9" roughness={0.95} />
            </mesh>
            {[-1, 1].map((side) => (
              <group key={side} position={[side * 3.75, 0, -1.9]} rotation={[0, side * -0.16, 0]}>
                <mesh position={[0, 1.45, 0]} castShadow receiveShadow>
                  <boxGeometry args={[1.7, 2.9, 1.9]} />
                  <meshStandardMaterial map={deskTextures.oak} roughness={0.6} />
                </mesh>
                <mesh position={[0, 1.45, 0.97]} castShadow>
                  <boxGeometry args={[1.56, 2.76, 0.06]} />
                  <meshStandardMaterial map={deskTextures.grille} roughness={0.95} />
                </mesh>
              </group>
            ))}
          </group>
        ) : (
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]} receiveShadow>
            <planeGeometry args={[60, 60]} />
            <shadowMaterial color={colors.shadow} opacity={environment === 'studio' ? 0.5 : 0.42} toneMapped={false} />
          </mesh>
        )}

        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.004, 0.02]} renderOrder={1}>
          <planeGeometry args={[4.9, 4.2]} />
          <meshBasicMaterial
            map={contactTexture}
            color={isDesk ? '#2a2520' : colors.shadow}
            transparent
            opacity={0.62}
            depthWrite={false}
            toneMapped={false}
          />
        </mesh>

        {showSleeve && <Sleeve coverUrl={coverUrl} z={sleeveZ} />}
      </>
    );
  },
);

RoomSet.displayName = 'RoomSet';

import React, { useMemo, useRef, useImperativeHandle, forwardRef } from 'react';
import * as THREE from 'three';
import {
  ARM_EFFECTIVE_LENGTH,
  ARM_PIVOT_POS,
  ARM_YAW_REST,
  BT_BTN_POS,
  PLATTER_POS,
  PLATTER_RADIUS,
  PLINTH_DEPTH,
  PLINTH_TOP_Y,
  PLINTH_WIDTH,
  SLIPMAT_RADIUS,
  SPEED_BTN_POS,
  START_BTN_POS,
  STOP_BTN_POS,
  STYLUS_LOCAL_Y,
} from '../lib/timeline';
import type { EnvironmentStyle } from '../types';

export interface TurntableRigHandle {
  setPlatterAngle: (angle: number) => void;
  setArmPose: (yaw: number, liftRad: number) => void;
  setStartPress: (depth01: number) => void;
  setBtLed: (color: 'red' | 'blue', intensity: number) => void;
}

interface ATLP70XBTProps {
  environment: EnvironmentStyle;
  dustCoverOpen: boolean;
}

function createRoundedRectShape(width: number, height: number, radius: number): THREE.Shape {
  const s = new THREE.Shape();
  const x = -width / 2;
  const y = -height / 2;
  s.moveTo(x + radius, y);
  s.lineTo(x + width - radius, y);
  s.quadraticCurveTo(x + width, y, x + width, y + radius);
  s.lineTo(x + width, y + height - radius);
  s.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
  s.lineTo(x + radius, y + height);
  s.quadraticCurveTo(x, y + height, x, y + height - radius);
  s.lineTo(x, y + radius);
  s.quadraticCurveTo(x, y, x + radius, y);
  return s;
}

function createPlinthGrainTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  let seed = 918273;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };
  for (let i = 0; i < img.data.length; i += 4) {
    const v = 112 + Math.floor(rand() * 34);
    img.data[i] = v;
    img.data[i + 1] = v;
    img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  return tex;
}

function createSlipmatTexture(): THREE.CanvasTexture {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const cx = size / 2;
  const cy = size / 2;

  ctx.fillStyle = '#151618';
  ctx.fillRect(0, 0, size, size);

  // Fine felt fibers noise
  let seed = 445566;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };
  for (let i = 0; i < 42000; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const lum = 18 + Math.floor(rand() * 32);
    ctx.fillStyle = `rgba(${lum},${lum},${lum + 2},0.35)`;
    ctx.fillRect(x, y, 2, 1);
  }

  // Printed white Audio-Technica logo matching Javi's photo radial layout
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(Math.PI); // aligns logo on the right side like the photo
  const logoX = -255;
  const logoY = 0;

  ctx.strokeStyle = 'rgba(235,237,240,0.88)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(logoX - 110, logoY, 34, 0, Math.PI * 2);
  ctx.stroke();

  // Audio-Technica stylized triangle "A"
  ctx.beginPath();
  ctx.moveTo(logoX - 110, logoY - 26);
  ctx.lineTo(logoX - 130, logoY + 21);
  ctx.lineTo(logoX - 90, logoY + 21);
  ctx.closePath();
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(logoX - 110, logoY - 12);
  ctx.lineTo(logoX - 110, logoY + 21);
  ctx.stroke();

  ctx.fillStyle = 'rgba(235,237,240,0.88)';
  ctx.font = '600 34px "Instrument Sans", system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText('audio-technica', logoX - 60, logoY + 2);
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function createControlLegendTexture(text: string, width = 256, height = 96, fontSize = 34): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = 'rgba(238,240,244,0.88)';
  ctx.font = `600 ${fontSize}px "Instrument Sans", system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, width / 2, height / 2);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createBtIconTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 128, 128);
  ctx.strokeStyle = 'rgba(242,244,247,0.92)';
  ctx.lineWidth = 8;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(46, 44);
  ctx.lineTo(82, 82);
  ctx.lineTo(64, 102);
  ctx.lineTo(64, 26);
  ctx.lineTo(82, 46);
  ctx.lineTo(46, 84);
  ctx.stroke();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createFrontBadgeTexture(text: string, color = '#1b1d20'): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 80;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 512, 80);
  ctx.fillStyle = color;
  ctx.font = '600 34px "Instrument Sans", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 256, 42);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createOakWoodTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ba8e63';
  ctx.fillRect(0, 0, size, size);

  let seed = 102938;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };

  for (let y = 0; y < size; y++) {
    const wave = Math.sin(y * 0.045) * 8 + Math.sin(y * 0.14) * 3;
    const tone = Math.sin((y + wave) * 0.22) * 14 + (rand() - 0.5) * 10;
    const r = Math.min(255, Math.max(0, 184 + tone));
    const g = Math.min(255, Math.max(0, 138 + tone * 0.8));
    const b = Math.min(255, Math.max(0, 96 + tone * 0.6));
    ctx.fillStyle = `rgb(${Math.round(r)},${Math.round(g)},${Math.round(b)})`;
    ctx.fillRect(0, y, size, 1);
  }
  // Subtle wood pores
  ctx.fillStyle = 'rgba(78,50,26,0.18)';
  for (let i = 0; i < 650; i++) {
    const x = rand() * size;
    const y = rand() * size;
    ctx.fillRect(x, y, 8 + rand() * 32, 1.2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

function createSpeakerGrilleTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#8b8e92';
  ctx.fillRect(0, 0, size, size);
  for (let y = 0; y < size; y += 4) {
    for (let x = 0; x < size; x += 4) {
      const bright = ((x + y) % 8 === 0) ? 156 : 118;
      ctx.fillStyle = `rgb(${bright},${bright + 1},${bright + 2})`;
      ctx.fillRect(x, y, 2, 2);
      ctx.fillStyle = `rgb(${bright - 24},${bright - 24},${bright - 22})`;
      ctx.fillRect(x + 2, y + 2, 2, 2);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  return tex;
}

function createWallStuccoTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  let seed = 884422;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };
  for (let i = 0; i < img.data.length; i += 4) {
    const v = 105 + Math.floor(rand() * 55);
    img.data[i] = v;
    img.data[i + 1] = v;
    img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 3);
  return tex;
}

export const ATLP70XBT = forwardRef<TurntableRigHandle, ATLP70XBTProps>(
  ({ environment, dustCoverOpen }, ref) => {
    const platterRef = useRef<THREE.Group>(null);
    const armYawRef = useRef<THREE.Group>(null);
    const armLiftRef = useRef<THREE.Group>(null);
    const startBtnRef = useRef<THREE.Mesh>(null);
    const btLedMatRef = useRef<THREE.MeshStandardMaterial>(null);

    useImperativeHandle(ref, () => ({
      setPlatterAngle: (angle: number) => {
        if (platterRef.current) platterRef.current.rotation.y = -angle; // clockwise from top view!
      },
      setArmPose: (yaw: number, liftRad: number) => {
        if (armYawRef.current) armYawRef.current.rotation.y = yaw;
        if (armLiftRef.current) armLiftRef.current.rotation.x = -liftRad; // negative X lifts +Z up
      },
      setStartPress: (depth01: number) => {
        if (startBtnRef.current) {
          startBtnRef.current.position.y = PLINTH_TOP_Y + 0.022 - depth01 * 0.018;
        }
      },
      setBtLed: (color: 'red' | 'blue', intensity: number) => {
        if (!btLedMatRef.current) return;
        const hex = color === 'blue' ? '#2e8bff' : '#ff2e2e';
        btLedMatRef.current.color.set(hex);
        btLedMatRef.current.emissive.set(hex);
        btLedMatRef.current.emissiveIntensity = intensity;
      },
    }));

    const assets = useMemo(() => {
      const topShape = createRoundedRectShape(PLINTH_WIDTH, PLINTH_DEPTH, 0.16);
      const upperPlinthGeo = new THREE.ExtrudeGeometry(topShape, {
        depth: 0.30,
        bevelEnabled: true,
        bevelThickness: 0.015,
        bevelSize: 0.015,
        bevelSegments: 4,
      });
      upperPlinthGeo.rotateX(-Math.PI / 2);

      const silverShape = createRoundedRectShape(PLINTH_WIDTH - 0.02, PLINTH_DEPTH - 0.02, 0.16);
      const lowerSkirtGeo = new THREE.ExtrudeGeometry(silverShape, {
        depth: 0.14,
        bevelEnabled: true,
        bevelThickness: 0.012,
        bevelSize: 0.012,
        bevelSegments: 3,
      });
      lowerSkirtGeo.rotateX(-Math.PI / 2);

      // Machined beveled aluminum die-cast platter profile
      const platterPoints = [
        new THREE.Vector2(0.05, 0),
        new THREE.Vector2(PLATTER_RADIUS, 0),
        new THREE.Vector2(PLATTER_RADIUS, 0.08),
        new THREE.Vector2(PLATTER_RADIUS - 0.028, 0.112),
        new THREE.Vector2(PLATTER_RADIUS - 0.075, 0.112),
        new THREE.Vector2(PLATTER_RADIUS - 0.082, 0.105),
        new THREE.Vector2(0.05, 0.105),
      ];
      const platterGeo = new THREE.LatheGeometry(platterPoints, 96);

      // J-shaped tonearm curve in pivot local space: starts at (0,0,0), sweeps slightly right (+X) then inward to headshell
      const armCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0.0, 0.012, -0.14),
        new THREE.Vector3(0.0, 0.010, 0.25),
        new THREE.Vector3(0.07, 0.008, 0.85),
        new THREE.Vector3(0.15, 0.006, 1.24),
        new THREE.Vector3(0.12, 0.002, 1.54),
        new THREE.Vector3(0.045, -0.004, 1.72),
      ]);
      const armTubeGeo = new THREE.TubeGeometry(armCurve, 44, 0.026, 16, false);

      return {
        upperPlinthGeo,
        lowerSkirtGeo,
        platterGeo,
        armTubeGeo,
        plinthGrain: createPlinthGrainTexture(),
        slipmatTex: createSlipmatTexture(),
        speedLegend: createControlLegendTexture('SPEED', 180, 60, 28),
        rpmLegend: createControlLegendTexture('33   45', 220, 60, 28),
        stopLegend: createControlLegendTexture('STOP', 160, 60, 28),
        startLegend: createControlLegendTexture('START', 180, 60, 28),
        btIcon: createBtIconTexture(),
        frontLogo: createFrontBadgeTexture('audio-technica'),
        frontModel: createFrontBadgeTexture('AT-LP70XBT'),
        oakTex: createOakWoodTexture(),
        grilleTex: createSpeakerGrilleTexture(),
        wallBump: createWallStuccoTexture(),
      };
    }, []);

    // Rest stand position calculated cleanly from ARM_YAW_REST
    const restDist = 0.96;
    const restClipX = ARM_PIVOT_POS[0] + restDist * Math.sin(ARM_YAW_REST) + 0.05;
    const restClipZ = ARM_PIVOT_POS[2] + restDist * Math.cos(ARM_YAW_REST);

    // Position cartridge/stylus inside armLiftGroup so tip sits at exact (0, STYLUS_LOCAL_Y, ARM_EFFECTIVE_LENGTH)
    const stylusTipLocal: [number, number, number] = [0, STYLUS_LOCAL_Y, ARM_EFFECTIVE_LENGTH];

    return (
      <group name="turntable-world">
        {/* Environment backdrop & tabletop */}
        {environment === 'desk' ? (
          <group name="desk-environment">
            {/* Warm matte-white desk matching Javi's photo */}
            <mesh position={[0, -0.05, 0.2]} receiveShadow>
              <boxGeometry args={[18, 0.1, 12]} />
              <meshStandardMaterial color="#ece9e2" roughness={0.82} metalness={0.0} />
            </mesh>
            {/* Textured subtle plaster back wall */}
            <mesh position={[0, 3.8, -2.55]} receiveShadow>
              <planeGeometry args={[18, 8]} />
              <meshStandardMaterial
                color="#e9e6df"
                bumpMap={assets.wallBump}
                bumpScale={0.025}
                roughness={0.94}
              />
            </mesh>
            {/* Left warm-oak bookshelf speaker (shifted out to give left forearm full clearance) */}
            <group position={[-3.35, 1.15, -0.25]} rotation={[0, 0.08, 0]}>
              <mesh castShadow receiveShadow>
                <boxGeometry args={[1.32, 2.3, 2.15]} />
                <meshStandardMaterial map={assets.oakTex} roughness={0.62} metalness={0.04} />
              </mesh>
              <mesh position={[0, 0, 1.09]} castShadow>
                <boxGeometry args={[1.18, 2.12, 0.08]} />
                <meshStandardMaterial map={assets.grilleTex} roughness={0.95} />
              </mesh>
            </group>
            {/* Right warm-oak bookshelf speaker */}
            <group position={[3.35, 1.15, -0.25]} rotation={[0, -0.08, 0]}>
              <mesh castShadow receiveShadow>
                <boxGeometry args={[1.32, 2.3, 2.15]} />
                <meshStandardMaterial map={assets.oakTex} roughness={0.62} metalness={0.04} />
              </mesh>
              <mesh position={[0, 0, 1.09]} castShadow>
                <boxGeometry args={[1.18, 2.12, 0.08]} />
                <meshStandardMaterial map={assets.grilleTex} roughness={0.95} />
              </mesh>
            </group>
            {/* Subtle dark power/RCA cords behind turntable matching real desk feel */}
            <mesh position={[0.1, 0.03, -2.12]} rotation={[0, 0, Math.PI / 2]}>
              <cylinderGeometry args={[0.022, 0.022, 4.4, 12]} />
              <meshStandardMaterial color="#1f2023" roughness={0.65} />
            </mesh>
          </group>
        ) : (
          <group name="studio-environment">
            <mesh position={[0, -0.05, 0]} receiveShadow>
              <boxGeometry args={[20, 0.1, 16]} />
              <meshStandardMaterial color="#111317" roughness={0.78} metalness={0.12} />
            </mesh>
            <mesh position={[0, 4.2, -4.5]} receiveShadow>
              <planeGeometry args={[20, 9]} />
              <meshStandardMaterial color="#0d0f13" roughness={0.95} />
            </mesh>
          </group>
        )}

        {/* Rubber isolator feet */}
        {[
          [-1.62, 0.04, -1.25],
          [1.62, 0.04, -1.25],
          [-1.62, 0.04, 1.25],
          [1.62, 0.04, 1.25],
        ].map(([x, y, z], i) => (
          <mesh key={i} position={[x, y, z]} castShadow receiveShadow>
            <cylinderGeometry args={[0.18, 0.20, 0.08, 24]} />
            <meshStandardMaterial color="#111214" roughness={0.85} />
          </mesh>
        ))}

        {/* Brushed silver lower chassis skirt */}
        <mesh geometry={assets.lowerSkirtGeo} position={[0, 0.08, 0]} castShadow receiveShadow>
          <meshStandardMaterial color="#c4c8cf" metalness={0.76} roughness={0.32} />
        </mesh>

        {/* Matte textured black upper plinth */}
        <mesh geometry={assets.upperPlinthGeo} position={[0, 0.225, 0]} castShadow receiveShadow>
          <meshStandardMaterial
            color="#17181b"
            roughness={0.58}
            metalness={0.12}
            bumpMap={assets.plinthGrain}
            bumpScale={0.003}
          />
        </mesh>

        {/* Front skirt printed branding */}
        <mesh position={[0, 0.155, PLINTH_DEPTH / 2 + 0.005]}>
          <planeGeometry args={[1.05, 0.16]} />
          <meshStandardMaterial map={assets.frontLogo} transparent depthWrite={false} roughness={0.5} />
        </mesh>
        <mesh position={[1.42, 0.155, PLINTH_DEPTH / 2 + 0.005]}>
          <planeGeometry args={[0.68, 0.11]} />
          <meshStandardMaterial map={assets.frontModel} transparent depthWrite={false} roughness={0.5} />
        </mesh>

        {/* Platter + felt slipmat group (rotates during playback) */}
        <group ref={platterRef} position={PLATTER_POS} name="platter-assembly">
          <mesh geometry={assets.platterGeo} castShadow receiveShadow>
            <meshStandardMaterial color="#d2d6dc" metalness={0.90} roughness={0.22} />
          </mesh>
          {/* Felt slipmat */}
          <mesh position={[0, 0.116, 0]} receiveShadow>
            <cylinderGeometry args={[SLIPMAT_RADIUS, SLIPMAT_RADIUS, 0.018, 96]} />
            <meshStandardMaterial
              map={assets.slipmatTex}
              roughness={0.96}
              metalness={0.0}
            />
          </mesh>
        </group>

        {/* Chrome center spindle (stationary) */}
        <group position={[PLATTER_POS[0], PLINTH_TOP_Y + 0.11, PLATTER_POS[2]]}>
          <mesh position={[0, 0.075, 0]} castShadow>
            <cylinderGeometry args={[0.032, 0.034, 0.15, 24]} />
            <meshStandardMaterial color="#e4e7ec" metalness={0.95} roughness={0.14} />
          </mesh>
          <mesh position={[0, 0.15, 0]}>
            <sphereGeometry args={[0.032, 20, 12]} />
            <meshStandardMaterial color="#eceff3" metalness={0.95} roughness={0.12} />
          </mesh>
        </group>

        {/* Front-left Bluetooth button + icon + status LED (matches photo!) */}
        <group name="bluetooth-control">
          <mesh position={[BT_BTN_POS[0], PLINTH_TOP_Y + 0.012, BT_BTN_POS[2]]} castShadow>
            <cylinderGeometry args={[0.056, 0.06, 0.024, 32]} />
            <meshStandardMaterial color="#d0d4da" metalness={0.82} roughness={0.28} />
          </mesh>
          <mesh position={[BT_BTN_POS[0], PLINTH_TOP_Y + 0.004, BT_BTN_POS[2] - 0.14]} rotation={[-Math.PI / 2, 0, 0]}>
            <planeGeometry args={[0.10, 0.10]} />
            <meshStandardMaterial map={assets.btIcon} transparent depthWrite={false} />
          </mesh>
          <mesh position={[BT_BTN_POS[0] + 0.075, PLINTH_TOP_Y + 0.008, BT_BTN_POS[2] - 0.14]}>
            <cylinderGeometry args={[0.015, 0.015, 0.012, 16]} />
            <meshStandardMaterial
              ref={btLedMatRef}
              color="#ff2e2e"
              emissive="#ff2e2e"
              emissiveIntensity={1.6}
              toneMapped={false}
            />
          </mesh>
        </group>

        {/* Front-right controls: SPEED (silver) / STOP (black) / START (black) */}
        <group name="transport-buttons">
          {/* SPEED button */}
          <mesh position={[SPEED_BTN_POS[0], PLINTH_TOP_Y + 0.014, SPEED_BTN_POS[2]]} castShadow>
            <cylinderGeometry args={[0.054, 0.058, 0.028, 32]} />
            <meshStandardMaterial color="#cfd3d9" metalness={0.84} roughness={0.26} />
          </mesh>
          <mesh position={[SPEED_BTN_POS[0], PLINTH_TOP_Y + 0.004, SPEED_BTN_POS[2] - 0.13]} rotation={[-Math.PI / 2, 0, 0]}>
            <planeGeometry args={[0.20, 0.055]} />
            <meshStandardMaterial map={assets.rpmLegend} transparent depthWrite={false} />
          </mesh>
          <mesh position={[SPEED_BTN_POS[0], PLINTH_TOP_Y + 0.004, SPEED_BTN_POS[2] + 0.12]} rotation={[-Math.PI / 2, 0, 0]}>
            <planeGeometry args={[0.17, 0.055]} />
            <meshStandardMaterial map={assets.speedLegend} transparent depthWrite={false} />
          </mesh>

          {/* STOP button */}
          <mesh position={[STOP_BTN_POS[0], PLINTH_TOP_Y + 0.022, STOP_BTN_POS[2]]} castShadow>
            <cylinderGeometry args={[0.072, 0.076, 0.044, 32]} />
            <meshStandardMaterial color="#1d1e22" roughness={0.48} metalness={0.18} />
          </mesh>
          <mesh position={[STOP_BTN_POS[0], PLINTH_TOP_Y + 0.004, STOP_BTN_POS[2] + 0.12]} rotation={[-Math.PI / 2, 0, 0]}>
            <planeGeometry args={[0.15, 0.055]} />
            <meshStandardMaterial map={assets.stopLegend} transparent depthWrite={false} />
          </mesh>

          {/* START button (animated!) */}
          <mesh
            ref={startBtnRef}
            position={[START_BTN_POS[0], PLINTH_TOP_Y + 0.022, START_BTN_POS[2]]}
            castShadow
          >
            <cylinderGeometry args={[0.072, 0.076, 0.044, 32]} />
            <meshStandardMaterial color="#1d1e22" roughness={0.48} metalness={0.18} />
          </mesh>
          <mesh position={[START_BTN_POS[0], PLINTH_TOP_Y + 0.004, START_BTN_POS[2] + 0.12]} rotation={[-Math.PI / 2, 0, 0]}>
            <planeGeometry args={[0.17, 0.055]} />
            <meshStandardMaterial map={assets.startLegend} transparent depthWrite={false} />
          </mesh>
        </group>

        {/* Tonearm recessed base with signature bright silver ring */}
        <group position={[ARM_PIVOT_POS[0], PLINTH_TOP_Y, ARM_PIVOT_POS[2]]} name="tonearm-base">
          {/* Bright silver perimeter trim ring */}
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.004, 0]}>
            <ringGeometry args={[0.325, 0.365, 48]} />
            <meshStandardMaterial color="#d2d6dc" metalness={0.92} roughness={0.22} />
          </mesh>
          {/* Matte black circular base plate */}
          <mesh position={[0, 0.025, 0]} castShadow receiveShadow>
            <cylinderGeometry args={[0.31, 0.33, 0.05, 48]} />
            <meshStandardMaterial color="#151618" roughness={0.55} metalness={0.15} />
          </mesh>
          {/* Inner pedestal turret */}
          <mesh position={[0, 0.12, 0]} castShadow>
            <cylinderGeometry args={[0.16, 0.21, 0.16, 36]} />
            <meshStandardMaterial color="#1a1b1f" roughness={0.46} metalness={0.22} />
          </mesh>
          {/* Cueing lever on right */}
          <group position={[0.30, 0.09, 0.16]} rotation={[0, -0.45, -0.35]}>
            <mesh position={[0.08, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
              <cylinderGeometry args={[0.012, 0.012, 0.18, 12]} />
              <meshStandardMaterial color="#d5d9df" metalness={0.92} roughness={0.18} />
            </mesh>
            <mesh position={[0.17, 0, 0]}>
              <boxGeometry args={[0.05, 0.026, 0.032]} />
              <meshStandardMaterial color="#1b1c1f" roughness={0.55} />
            </mesh>
          </group>
        </group>

        {/* Tonearm rest post + clip */}
        <group position={[restClipX, PLINTH_TOP_Y, restClipZ]} name="tonearm-rest">
          <mesh position={[0, 0.125, 0]} castShadow>
            <cylinderGeometry args={[0.028, 0.036, 0.25, 16]} />
            <meshStandardMaterial color="#16171a" roughness={0.52} />
          </mesh>
          <mesh position={[0, 0.25, 0]}>
            <boxGeometry args={[0.085, 0.044, 0.06]} />
            <meshStandardMaterial color="#1b1c20" roughness={0.5} />
          </mesh>
        </group>

        {/* Articulated J-shaped Tonearm & AT-VM95C Cartridge */}
        <group ref={armYawRef} position={ARM_PIVOT_POS} rotation={[0, ARM_YAW_REST, 0]} name="tonearm-yaw">
          {/* Gimbal outer yoke */}
          <mesh position={[0, -0.02, 0]} castShadow>
            <boxGeometry args={[0.18, 0.16, 0.16]} />
            <meshStandardMaterial color="#191a1d" roughness={0.48} metalness={0.22} />
          </mesh>
          <group ref={armLiftRef} name="tonearm-lift">
            {/* Small rear counterweight cap */}
            <mesh position={[0, 0.012, -0.18]} rotation={[Math.PI / 2, 0, 0]} castShadow>
              <cylinderGeometry args={[0.052, 0.052, 0.12, 24]} />
              <meshStandardMaterial color="#1e1f23" roughness={0.44} metalness={0.28} />
            </mesh>
            {/* J-shaped matte black arm tube */}
            <mesh geometry={assets.armTubeGeo} castShadow>
              <meshStandardMaterial color="#1d1e22" roughness={0.38} metalness={0.36} />
            </mesh>

            {/* Integrated angled headshell aligned straight over stylus tip */}
            <group position={[0.018, -0.018, ARM_EFFECTIVE_LENGTH - 0.08]} rotation={[0, -0.34, 0]}>
              {/* Headshell body */}
              <mesh position={[0, 0.01, 0.02]} castShadow>
                <boxGeometry args={[0.135, 0.042, 0.30]} />
                <meshStandardMaterial color="#17181b" roughness={0.42} metalness={0.24} />
              </mesh>
              {/* Finger lift tab extending to right */}
              <mesh position={[0.115, 0.005, 0.05]} rotation={[0, -0.22, -0.06]} castShadow>
                <boxGeometry args={[0.14, 0.014, 0.028]} />
                <meshStandardMaterial color="#191a1d" roughness={0.45} metalness={0.25} />
              </mesh>
              {/* AT-VM95C black cartridge body */}
              <mesh position={[0, -0.042, 0.035]} castShadow>
                <boxGeometry args={[0.118, 0.068, 0.18]} />
                <meshStandardMaterial color="#131416" roughness={0.5} metalness={0.12} />
              </mesh>
            </group>

            {/* Signature AT-VM95C sky-blue conical stylus housing + tip at exact kinematic coordinate */}
            <group position={stylusTipLocal} rotation={[0, -0.34, 0]}>
              <mesh position={[0, 0.044, -0.012]} castShadow>
                <boxGeometry args={[0.106, 0.054, 0.11]} />
                <meshStandardMaterial color="#2f90e0" roughness={0.34} metalness={0.08} />
              </mesh>
              {/* Angled stylus front skirt */}
              <mesh position={[0, 0.022, 0.022]} rotation={[0.45, 0, 0]}>
                <boxGeometry args={[0.092, 0.036, 0.052]} />
                <meshStandardMaterial color="#3ea1f2" roughness={0.32} metalness={0.05} />
              </mesh>
              {/* Tiny metallic cantilever & diamond tip landing right at y = 0 (VINYL_TOP_Y) */}
              <mesh position={[0, 0.008, 0.002]} rotation={[0.35, 0, 0]}>
                <cylinderGeometry args={[0.004, 0.002, 0.022, 8]} />
                <meshStandardMaterial color="#e5e8ee" metalness={0.95} roughness={0.15} />
              </mesh>
            </group>
          </group>
        </group>

        {/* Rear acrylic dust cover hinges & lid (toggleable) */}
        <group position={[0, PLINTH_TOP_Y, -PLINTH_DEPTH / 2 + 0.04]}>
          {[-1.24, 1.24].map((hx) => (
            <group key={hx} position={[hx, 0, 0]}>
              <mesh position={[0, 0.06, -0.04]} castShadow>
                <boxGeometry args={[0.26, 0.12, 0.12]} />
                <meshStandardMaterial color="#18191c" roughness={0.5} />
              </mesh>
              <mesh position={[0, 0.12, -0.02]}>
                <boxGeometry args={[0.22, 0.06, 0.08]} />
                <meshStandardMaterial color="#b9bec7" metalness={0.78} roughness={0.28} />
              </mesh>
            </group>
          ))}

          {dustCoverOpen && (
            <group position={[0, 0.12, -0.02]} rotation={[-2.08, 0, 0]} name="dust-cover">
              {/* Clear acrylic top plate (leans backward ~61° when open) */}
              <mesh position={[0, 0.04, 1.66]}>
                <boxGeometry args={[PLINTH_WIDTH - 0.02, 0.032, PLINTH_DEPTH - 0.02]} />
                <meshPhysicalMaterial
                  color="#eef3f8"
                  transparent
                  opacity={0.18}
                  roughness={0.08}
                  metalness={0.02}
                  clearcoat={1.0}
                  reflectivity={0.9}
                  depthWrite={false}
                />
              </mesh>
              {/* Side acrylic walls facing forward toward turntable when open */}
              <mesh position={[-(PLINTH_WIDTH / 2 - 0.025), -0.24, 1.66]}>
                <boxGeometry args={[0.03, 0.56, PLINTH_DEPTH - 0.02]} />
                <meshPhysicalMaterial
                  color="#eef3f8"
                  transparent
                  opacity={0.22}
                  roughness={0.08}
                  clearcoat={1.0}
                  depthWrite={false}
                />
              </mesh>
              <mesh position={[PLINTH_WIDTH / 2 - 0.025, -0.24, 1.66]}>
                <boxGeometry args={[0.03, 0.56, PLINTH_DEPTH - 0.02]} />
                <meshPhysicalMaterial
                  color="#eef3f8"
                  transparent
                  opacity={0.22}
                  roughness={0.08}
                  clearcoat={1.0}
                  depthWrite={false}
                />
              </mesh>
              {/* Subtle translucent acrylic edge highlight bar */}
              <mesh position={[0, 0.04, 0.04]}>
                <boxGeometry args={[PLINTH_WIDTH - 0.02, 0.045, 0.035]} />
                <meshStandardMaterial color="#cfd5dc" transparent opacity={0.45} roughness={0.2} />
              </mesh>
              {/* Silver hinge clamp plates inside acrylic */}
              {[-1.24, 1.24].map((hx) => (
                <mesh key={hx} position={[hx, -0.02, 0.16]}>
                  <boxGeometry args={[0.26, 0.045, 0.24]} />
                  <meshStandardMaterial color="#a6acb5" metalness={0.62} roughness={0.34} />
                </mesh>
              ))}
            </group>
          )}
        </group>
      </group>
    );
  },
);

ATLP70XBT.displayName = 'ATLP70XBT';

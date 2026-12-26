import React, { useEffect, useMemo, useRef, useImperativeHandle, forwardRef } from 'react';
import * as THREE from 'three';
import { RoundedBox } from '@react-three/drei';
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

export interface TurntableRigHandle {
  setPlatterAngle: (angle: number) => void;
  setArmPose: (yaw: number, liftRad: number) => void;
  setStartPress: (depth01: number) => void;
  setBtLed: (color: 'red' | 'blue', intensity: number) => void;
}

interface ATLP70XBTProps {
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

  // Printed white logo, radial layout
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(Math.PI);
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
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 256);
  ctx.strokeStyle = 'rgba(242,244,247,0.92)';
  ctx.lineWidth = 16;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(92, 88);
  ctx.lineTo(164, 164);
  ctx.lineTo(128, 204);
  ctx.lineTo(128, 52);
  ctx.lineTo(164, 92);
  ctx.lineTo(92, 168);
  ctx.stroke();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createFrontBadgeTexture(text: string, color = '#1b1d20'): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 160;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 1024, 160);
  ctx.fillStyle = color;
  ctx.font = '600 68px "Instrument Sans", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 512, 84);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function createRearPanelTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 140;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 1024, 140);
  ctx.fillStyle = 'rgba(235,238,242,0.85)';
  ctx.font = '600 28px "Instrument Sans", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  // Left->right from behind the turntable (looking toward +Z) maps to +X -> -X in local space
  ctx.fillText('DC IN 12V', 165, 36);
  ctx.fillText('R    OUTPUT    L', 530, 36);
  ctx.fillText('PHONO   LINE', 835, 36);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export const ATLP70XBT = forwardRef<TurntableRigHandle, ATLP70XBTProps>(
  ({ dustCoverOpen }, ref) => {
    const platterRef = useRef<THREE.Group>(null);
    const armYawRef = useRef<THREE.Group>(null);
    const armLiftRef = useRef<THREE.Group>(null);
    const startBtnRef = useRef<THREE.Group>(null);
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
          startBtnRef.current.position.y = PLINTH_TOP_Y + 0.028 - depth01 * 0.042;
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
      const platterGeo = new THREE.LatheGeometry(platterPoints, 192);

      // J-shaped tonearm curve in pivot local space: starts at (0,0,0), sweeps slightly right (+X) then inward to headshell
      const armCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0.0, 0.012, -0.14),
        new THREE.Vector3(0.0, 0.010, 0.25),
        new THREE.Vector3(0.07, 0.008, 0.85),
        new THREE.Vector3(0.15, 0.006, 1.24),
        new THREE.Vector3(0.12, 0.002, 1.54),
        new THREE.Vector3(0.045, -0.004, 1.72),
      ]);
      const armTubeGeo = new THREE.TubeGeometry(armCurve, 96, 0.027, 24, false);

      return {
        upperPlinthGeo,
        lowerSkirtGeo,
        platterGeo,
        armTubeGeo,
        plinthGrain: createPlinthGrainTexture(),
        slipmatTex: createSlipmatTexture(),
        speedLegend: createControlLegendTexture('SPEED', 360, 120, 56),
        rpmLegend: createControlLegendTexture('33   45', 440, 120, 56),
        stopLegend: createControlLegendTexture('STOP', 320, 120, 56),
        startLegend: createControlLegendTexture('START', 360, 120, 56),
        btIcon: createBtIconTexture(),
        frontLogo: createFrontBadgeTexture('audio-technica'),
        frontModel: createFrontBadgeTexture('AT-LP70XBT'),
        rearPanelLegend: createRearPanelTexture(),
      };
    }, []);

    useEffect(() => {
      return () => {
        assets.upperPlinthGeo.dispose();
        assets.lowerSkirtGeo.dispose();
        assets.platterGeo.dispose();
        assets.armTubeGeo.dispose();
        assets.plinthGrain.dispose();
        assets.slipmatTex.dispose();
        assets.speedLegend.dispose();
        assets.rpmLegend.dispose();
        assets.stopLegend.dispose();
        assets.startLegend.dispose();
        assets.btIcon.dispose();
        assets.frontLogo.dispose();
        assets.frontModel.dispose();
        assets.rearPanelLegend.dispose();
      };
    }, [assets]);

    // Rest stand position calculated cleanly from ARM_YAW_REST
    const restDist = 0.96;
    const restClipX = ARM_PIVOT_POS[0] + restDist * Math.sin(ARM_YAW_REST) + 0.05;
    const restClipZ = ARM_PIVOT_POS[2] + restDist * Math.cos(ARM_YAW_REST);

    // Position cartridge/stylus inside armLiftGroup so tip sits at exact (0, STYLUS_LOCAL_Y, ARM_EFFECTIVE_LENGTH)
    const stylusTipLocal: [number, number, number] = [0, STYLUS_LOCAL_Y, ARM_EFFECTIVE_LENGTH];

    return (
      <group name="turntable-world">
        {/* Rubber isolator feet with brushed trim rings */}
        {[
          [-1.62, 0.04, -1.25],
          [1.62, 0.04, -1.25],
          [-1.62, 0.04, 1.25],
          [1.62, 0.04, 1.25],
        ].map(([x, y, z], i) => (
          <group key={i}>
            <mesh position={[x, y, z]} castShadow receiveShadow>
              <cylinderGeometry args={[0.18, 0.20, 0.08, 24]} />
              <meshStandardMaterial color="#111214" roughness={0.85} />
            </mesh>
            <mesh position={[x, 0.072, z]}>
              <cylinderGeometry args={[0.195, 0.195, 0.014, 32]} />
              <meshStandardMaterial color="#9ba0a8" metalness={0.85} roughness={0.3} />
            </mesh>
          </group>
        ))}

        {/* Brushed silver lower chassis skirt */}
        <mesh geometry={assets.lowerSkirtGeo} position={[0, 0.08, 0]} castShadow receiveShadow>
          <meshStandardMaterial color="#d3d6da" metalness={0.92} roughness={0.27} />
        </mesh>

        {/* Matte textured black upper plinth */}
        <mesh geometry={assets.upperPlinthGeo} position={[0, 0.225, 0]} castShadow receiveShadow>
          <meshStandardMaterial
            color="#141517"
            roughness={0.5}
            metalness={0.12}
            envMapIntensity={0.6}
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

        {/* Rear I/O panel (RCA L/R, PHONO/LINE switch, DC IN 12V) */}
        <group position={[0, 0.27, -PLINTH_DEPTH / 2 - 0.008]} name="rear-io-panel">
          <mesh>
            <boxGeometry args={[1.65, 0.17, 0.018]} />
            <meshStandardMaterial color="#0e0f11" roughness={0.72} metalness={0.18} />
          </mesh>
          <mesh position={[0, 0.048, -0.011]} rotation={[0, Math.PI, 0]}>
            <planeGeometry args={[1.56, 0.21]} />
            <meshStandardMaterial map={assets.rearPanelLegend} transparent depthWrite={false} roughness={0.6} />
          </mesh>
          {/* Gold-plated RCA jacks: L (white insulator) and R (red insulator) */}
          {[
            { x: -0.14, ring: '#f0efe9' },
            { x: 0.08, ring: '#c92530' },
          ].map(({ x, ring }) => (
            <group key={x} position={[x, -0.018, -0.024]} rotation={[Math.PI / 2, 0, 0]}>
              <mesh>
                <cylinderGeometry args={[0.042, 0.042, 0.04, 24]} />
                <meshStandardMaterial color="#d4af37" metalness={0.95} roughness={0.2} />
              </mesh>
              <mesh position={[0, -0.016, 0]}>
                <cylinderGeometry args={[0.032, 0.032, 0.012, 24]} />
                <meshStandardMaterial color={ring} roughness={0.42} />
              </mesh>
              <mesh position={[0, -0.021, 0]}>
                <cylinderGeometry args={[0.014, 0.014, 0.008, 16]} />
                <meshStandardMaterial color="#0a0a0c" roughness={0.9} />
              </mesh>
            </group>
          ))}
          {/* PHONO / LINE slide switch */}
          <group position={[-0.52, -0.018, -0.012]}>
            <mesh>
              <boxGeometry args={[0.18, 0.056, 0.012]} />
              <meshStandardMaterial color="#050507" roughness={0.9} />
            </mesh>
            <mesh position={[0.042, 0, -0.018]}>
              <boxGeometry args={[0.068, 0.042, 0.032]} />
              <meshStandardMaterial color="#23252a" roughness={0.55} metalness={0.2} />
            </mesh>
          </group>
          {/* DC 12V power input barrel */}
          <group position={[0.56, -0.018, -0.016]} rotation={[Math.PI / 2, 0, 0]}>
            <mesh>
              <cylinderGeometry args={[0.036, 0.036, 0.022, 24]} />
              <meshStandardMaterial color="#1a1c20" roughness={0.5} metalness={0.25} />
            </mesh>
            <mesh position={[0, -0.012, 0]}>
              <cylinderGeometry args={[0.02, 0.02, 0.008, 20]} />
              <meshStandardMaterial color="#070709" roughness={0.95} />
            </mesh>
            <mesh position={[0, -0.008, 0]}>
              <cylinderGeometry args={[0.007, 0.007, 0.024, 12]} />
              <meshStandardMaterial color="#dce0e6" metalness={0.95} roughness={0.18} />
            </mesh>
          </group>
        </group>

        {/* Platter + felt slipmat group (rotates during playback) */}
        <group ref={platterRef} position={PLATTER_POS} name="platter-assembly">
          <mesh geometry={assets.platterGeo} castShadow receiveShadow>
            <meshStandardMaterial color="#e3e5e8" metalness={1} roughness={0.17} />
          </mesh>
          {/* Felt slipmat */}
          <mesh position={[0, 0.116, 0]} receiveShadow>
            <cylinderGeometry args={[SLIPMAT_RADIUS, SLIPMAT_RADIUS, 0.018, 160]} />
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

        {/* Front-left Bluetooth button + icon + status LED */}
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
          <mesh position={[STOP_BTN_POS[0], PLINTH_TOP_Y + 0.0025, STOP_BTN_POS[2]]} rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[0.075, 0.088, 36]} />
            <meshStandardMaterial color="#07080a" roughness={0.9} />
          </mesh>
          <group position={[STOP_BTN_POS[0], PLINTH_TOP_Y + 0.028, STOP_BTN_POS[2]]}>
            <mesh castShadow>
              <cylinderGeometry args={[0.072, 0.076, 0.056, 36]} />
              <meshStandardMaterial color="#272a31" roughness={0.4} metalness={0.26} />
            </mesh>
            <mesh position={[0, 0.027, 0]} rotation={[Math.PI / 2, 0, 0]}>
              <torusGeometry args={[0.068, 0.0042, 10, 36]} />
              <meshStandardMaterial color="#5e6472" roughness={0.28} metalness={0.55} />
            </mesh>
          </group>
          <mesh position={[STOP_BTN_POS[0], PLINTH_TOP_Y + 0.004, STOP_BTN_POS[2] + 0.12]} rotation={[-Math.PI / 2, 0, 0]}>
            <planeGeometry args={[0.15, 0.055]} />
            <meshStandardMaterial map={assets.stopLegend} transparent depthWrite={false} />
          </mesh>

          {/* START button (animated!) */}
          <mesh position={[START_BTN_POS[0], PLINTH_TOP_Y + 0.0025, START_BTN_POS[2]]} rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[0.075, 0.084, 36]} />
            <meshStandardMaterial color="#07080a" roughness={0.9} />
          </mesh>
          <mesh position={[START_BTN_POS[0], PLINTH_TOP_Y + 0.0028, START_BTN_POS[2]]} rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[0.084, 0.092, 36]} />
            <meshStandardMaterial color="#565b66" metalness={0.75} roughness={0.35} />
          </mesh>
          <group ref={startBtnRef} position={[START_BTN_POS[0], PLINTH_TOP_Y + 0.028, START_BTN_POS[2]]}>
            <mesh castShadow>
              <cylinderGeometry args={[0.072, 0.076, 0.056, 36]} />
              <meshStandardMaterial color="#272a31" roughness={0.4} metalness={0.26} />
            </mesh>
            <mesh position={[0, 0.027, 0]} rotation={[Math.PI / 2, 0, 0]}>
              <torusGeometry args={[0.068, 0.0042, 10, 36]} />
              <meshStandardMaterial color="#5e6472" roughness={0.28} metalness={0.55} />
            </mesh>
          </group>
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
              <RoundedBox args={[0.135, 0.04, 0.32]} radius={0.016} smoothness={4} position={[0, 0.012, 0.01]} castShadow>
                <meshStandardMaterial color="#18191b" roughness={0.36} metalness={0.35} />
              </RoundedBox>
              {/* Mounting screws */}
              {[-0.034, 0.034].map((x) => (
                <group key={x} position={[x, 0.034, 0.03]}>
                  <mesh>
                    <cylinderGeometry args={[0.014, 0.014, 0.01, 20]} />
                    <meshStandardMaterial color="#d8dbe0" metalness={1} roughness={0.22} />
                  </mesh>
                  <mesh position={[0, 0.0052, 0]}>
                    <boxGeometry args={[0.02, 0.0015, 0.004]} />
                    <meshStandardMaterial color="#3a3c40" roughness={0.6} />
                  </mesh>
                </group>
              ))}
              {/* Finger lift */}
              <mesh position={[0.12, 0.014, 0.07]} rotation={[0, -0.22, Math.PI / 2 - 0.1]} castShadow>
                <capsuleGeometry args={[0.0085, 0.12, 6, 14]} />
                <meshStandardMaterial color="#cfd3d8" metalness={1} roughness={0.24} />
              </mesh>
              {/* AT-VM95C cartridge body */}
              <RoundedBox args={[0.116, 0.07, 0.19]} radius={0.012} smoothness={4} position={[0, -0.042, 0.03]} castShadow>
                <meshStandardMaterial color="#101113" roughness={0.42} metalness={0.1} />
              </RoundedBox>
              {/* Four gold rear cartridge terminal pins */}
              {[
                [-0.028, -0.025],
                [0.028, -0.025],
                [-0.028, -0.055],
                [0.028, -0.055],
              ].map(([px, py], i) => (
                <mesh key={i} position={[px, py, -0.072]} rotation={[Math.PI / 2, 0, 0]}>
                  <cylinderGeometry args={[0.0045, 0.0045, 0.03, 10]} />
                  <meshStandardMaterial color="#d4af37" metalness={0.95} roughness={0.22} />
                </mesh>
              ))}
            </group>

            {/* Signature AT-VM95C sky-blue conical stylus housing + tip at exact kinematic coordinate */}
            <group position={stylusTipLocal} rotation={[0, -0.34, 0]}>
              <RoundedBox args={[0.104, 0.05, 0.12]} radius={0.012} smoothness={4} position={[0, 0.05, -0.014]} castShadow>
                <meshStandardMaterial color="#1f86de" roughness={0.3} />
              </RoundedBox>
              {/* Angled stylus front skirt */}
              <RoundedBox args={[0.088, 0.03, 0.06]} radius={0.01} smoothness={4} position={[0, 0.031, 0.026]} rotation={[0.5, 0, 0]}>
                <meshStandardMaterial color="#3aa0f5" roughness={0.28} />
              </RoundedBox>
              {/* White center alignment mark on stylus front */}
              <mesh position={[0, 0.034, 0.055]} rotation={[0.5, 0, 0]}>
                <boxGeometry args={[0.012, 0.018, 0.004]} />
                <meshStandardMaterial color="#f5f7fa" roughness={0.38} />
              </mesh>
              {/* Tiny metallic cantilever & diamond tip landing right at y = 0 (VINYL_TOP_Y) */}
              <mesh position={[0, 0.012, 0.012]} rotation={[1.05, 0, 0]}>
                <cylinderGeometry args={[0.0042, 0.0032, 0.05, 10]} />
                <meshStandardMaterial color="#e5e8ee" metalness={0.95} roughness={0.15} />
              </mesh>
              <mesh position={[0, 0.003, 0.002]} rotation={[Math.PI, 0, 0]}>
                <coneGeometry args={[0.0032, 0.011, 6]} />
                <meshStandardMaterial color="#e8eef7" metalness={0.9} roughness={0.1} />
              </mesh>
            </group>
          </group>
        </group>

        {/* Rear acrylic dust cover hinges & lid (toggleable) */}
        <group position={[0, PLINTH_TOP_Y, -PLINTH_DEPTH / 2 + 0.04]}>
          {[-1.24, 1.24].map((hx) => (
            <group key={hx} position={[hx, 0, 0]}>
              <mesh position={[0, 0.035, -0.02]} castShadow>
                <boxGeometry args={[0.3, 0.07, 0.1]} />
                <meshStandardMaterial color="#18191c" roughness={0.5} />
              </mesh>
            </group>
          ))}

          {dustCoverOpen && (
            <group position={[0, 0.12, -0.02]} rotation={[-2.08, 0, 0]} name="dust-cover">
              {/* Clear acrylic top plate (leans backward ~61° when open) */}
              <mesh position={[0, 0.04, 1.66]}>
                <boxGeometry args={[PLINTH_WIDTH - 0.02, 0.032, PLINTH_DEPTH - 0.02]} />
                <meshPhysicalMaterial
                  color="#ffffff"
                  transparent
                  opacity={0.1}
                  roughness={0.05}
                  clearcoat={1.0}
                  envMapIntensity={1.4}
                  depthWrite={false}
                />
              </mesh>
              {/* Side acrylic walls facing forward toward turntable when open */}
              <mesh position={[-(PLINTH_WIDTH / 2 - 0.025), -0.24, 1.66]}>
                <boxGeometry args={[0.03, 0.56, PLINTH_DEPTH - 0.02]} />
                <meshPhysicalMaterial
                  color="#ffffff"
                  transparent
                  opacity={0.16}
                  roughness={0.05}
                  clearcoat={1.0}
                  depthWrite={false}
                />
              </mesh>
              <mesh position={[PLINTH_WIDTH / 2 - 0.025, -0.24, 1.66]}>
                <boxGeometry args={[0.03, 0.56, PLINTH_DEPTH - 0.02]} />
                <meshPhysicalMaterial
                  color="#ffffff"
                  transparent
                  opacity={0.16}
                  roughness={0.05}
                  clearcoat={1.0}
                  depthWrite={false}
                />
              </mesh>
              {/* Front and rear acrylic lid walls (complete 5-sided dust cover for 360° orbit) */}
              <mesh position={[0, -0.24, PLINTH_DEPTH - 0.015]}>
                <boxGeometry args={[PLINTH_WIDTH - 0.02, 0.56, 0.03]} />
                <meshPhysicalMaterial
                  color="#ffffff"
                  transparent
                  opacity={0.14}
                  roughness={0.05}
                  clearcoat={1.0}
                  depthWrite={false}
                />
              </mesh>
              <mesh position={[0, -0.24, 0.03]}>
                <boxGeometry args={[PLINTH_WIDTH - 0.02, 0.56, 0.03]} />
                <meshPhysicalMaterial
                  color="#ffffff"
                  transparent
                  opacity={0.14}
                  roughness={0.05}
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
                  <boxGeometry args={[0.24, 0.05, 0.14]} />
                  <meshStandardMaterial color="#1b1c1f" roughness={0.45} metalness={0.2} />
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

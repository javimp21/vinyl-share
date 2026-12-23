import React, { useEffect, useMemo, useRef, forwardRef, useImperativeHandle } from 'react';
import * as THREE from 'three';
import type { CenterLabelMode, LabelCrop, VinylConfig } from '../types';
import { VINYL_RADIUS, VINYL_THICKNESS } from '../lib/timeline';
import {
  createVinylGrooveBumpAndRoughness,
  drawBlankCenterLabelSync,
  drawCenterLabelToCanvas,
  drawProceduralVinylAlbedoSync,
  drawVinylAlbedoToCanvas,
} from '../lib/vinylTexture';

export interface VinylRecordHandle {
  setPose: (
    pos: [number, number, number],
    tilt: [number, number, number],
    spinAngle: number,
  ) => void;
}

interface VinylRecordProps {
  config: VinylConfig;
  coverUrl?: string;
  centerLabelMode: CenterLabelMode;
  realDiscPhotoUrl?: string;
  realLabelCrop?: LabelCrop;
}

const LABEL_RADIUS = 0.50;
const SPINDLE_HOLE_RADIUS = 0.044;

export const VinylRecord = forwardRef<VinylRecordHandle, VinylRecordProps>(
  ({ config, coverUrl, centerLabelMode, realDiscPhotoUrl, realLabelCrop }, ref) => {
    const outerGroupRef = useRef<THREE.Group>(null);
    const spinGroupRef = useRef<THREE.Group>(null);

    useImperativeHandle(ref, () => ({
      setPose: (pos, tilt, spinAngle) => {
        if (outerGroupRef.current) {
          outerGroupRef.current.position.set(pos[0], pos[1], pos[2]);
          outerGroupRef.current.rotation.set(tilt[0], tilt[1], tilt[2]);
        }
        if (spinGroupRef.current) {
          spinGroupRef.current.rotation.y = -spinAngle; // clockwise from top view!
        }
      },
    }));

    // Static groove bump/roughness/anisotropy textures created once
    const grooveMaps = useMemo(() => createVinylGrooveBumpAndRoughness(), []);

    useEffect(() => {
      grooveMaps.bumpMap.needsUpdate = true;
      grooveMaps.roughnessMap.needsUpdate = true;
      grooveMaps.anisotropyMap.needsUpdate = true;
      return () => {
        grooveMaps.bumpMap.dispose();
        grooveMaps.roughnessMap.dispose();
        grooveMaps.anisotropyMap.dispose();
      };
    }, [grooveMaps]);

    // Disc geometry with actual spindle hole cutout & proper centered planar UVs
    const geometries = useMemo(() => {
      const discShape = new THREE.Shape();
      discShape.absarc(0, 0, VINYL_RADIUS, 0, Math.PI * 2, false);
      const holePath = new THREE.Path();
      holePath.absarc(0, 0, SPINDLE_HOLE_RADIUS, 0, Math.PI * 2, true);
      discShape.holes.push(holePath);

      const discGeo = new THREE.ExtrudeGeometry(discShape, {
        depth: VINYL_THICKNESS,
        bevelEnabled: true,
        bevelThickness: 0.004,
        bevelSize: 0.004,
        bevelSegments: 2,
        curveSegments: 192,
      });
      discGeo.rotateX(-Math.PI / 2);
      discGeo.translate(0, -VINYL_THICKNESS / 2, 0);

      // Remap planar XZ UVs so 0..1 spans exact [-VINYL_RADIUS, +VINYL_RADIUS]
      const posAttr = discGeo.attributes.position;
      const uvs = new Float32Array(posAttr.count * 2);
      for (let i = 0; i < posAttr.count; i++) {
        const x = posAttr.getX(i);
        const z = posAttr.getZ(i);
        uvs[i * 2] = 0.5 + x / (VINYL_RADIUS * 2);
        uvs[i * 2 + 1] = 0.5 - z / (VINYL_RADIUS * 2);
      }
      discGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));

      // Center label ring geometry (leaves real spindle hole open)
      const labelGeo = new THREE.RingGeometry(SPINDLE_HOLE_RADIUS, LABEL_RADIUS, 128);
      labelGeo.rotateX(-Math.PI / 2);
      const lPos = labelGeo.attributes.position;
      const lUv = new Float32Array(lPos.count * 2);
      for (let i = 0; i < lPos.count; i++) {
        const x = lPos.getX(i);
        const z = lPos.getZ(i);
        lUv[i * 2] = 0.5 + x / (LABEL_RADIUS * 2);
        lUv[i * 2 + 1] = 0.5 - z / (LABEL_RADIUS * 2);
      }
      labelGeo.setAttribute('uv', new THREE.BufferAttribute(lUv, 2));

      return { discGeo, labelGeo };
    }, []);

    // Persistent 2048x2048 vinyl albedo canvas+texture created synchronously on frame 0
    const discMatRef = useRef<THREE.MeshPhysicalMaterial>(null);
    const { albedoCanvas, albedoTex } = useMemo(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 2048;
      canvas.height = 2048;
      drawProceduralVinylAlbedoSync(canvas, {
        pattern: 'black',
        primaryColor: '#191b20',
        secondaryColor: '#23262b',
        accentColor: '#0d0e10',
        translucent: false,
        seed: 2026,
        source: 'cover',
      });
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 16;
      tex.needsUpdate = true;
      return { albedoCanvas: canvas, albedoTex: tex };
    }, []);

    useEffect(() => {
      albedoTex.needsUpdate = true;
      return () => {
        albedoTex.dispose();
      };
    }, [albedoTex]);

    useEffect(() => {
      let alive = true;
      void drawVinylAlbedoToCanvas(albedoCanvas, config, () => alive).then(() => {
        if (!alive) return;
        albedoTex.needsUpdate = true;
        if (discMatRef.current) {
          discMatRef.current.needsUpdate = true;
        }
      });
      albedoTex.needsUpdate = true;
      return () => {
        alive = false;
      };
    }, [
      albedoCanvas,
      albedoTex,
      config.pattern,
      config.primaryColor,
      config.secondaryColor,
      config.accentColor,
      config.seed,
      config.fullPhotoUrl,
      config.discCrop?.cx,
      config.discCrop?.cy,
      config.discCrop?.r,
    ]);

    // Persistent 1024x1024 center label canvas+texture created synchronously on frame 0
    // so Three.js always compiles the material with #define USE_MAP!
    const labelMatRef = useRef<THREE.MeshStandardMaterial>(null);
    const { labelCanvas, labelTex } = useMemo(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 1024;
      canvas.height = 1024;
      drawBlankCenterLabelSync(canvas, {
        centerLabelMode: 'white',
      });
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 16;
      tex.needsUpdate = true;
      return { labelCanvas: canvas, labelTex: tex };
    }, []);

    useEffect(() => {
      labelTex.needsUpdate = true;
      return () => {
        labelTex.dispose();
      };
    }, [labelTex]);

    useEffect(() => {
      let alive = true;
      const params = {
        coverUrl,
        realDiscPhotoUrl,
        realLabelCrop,
        centerLabelMode,
      };
      void drawCenterLabelToCanvas(labelCanvas, params, () => alive).then(() => {
        if (!alive) return;
        labelTex.needsUpdate = true;
        if (labelMatRef.current) {
          labelMatRef.current.needsUpdate = true;
        }
      });
      labelTex.needsUpdate = true;
      return () => {
        alive = false;
      };
    }, [
      labelCanvas,
      labelTex,
      coverUrl,
      realDiscPhotoUrl,
      realLabelCrop?.cx,
      realLabelCrop?.cy,
      realLabelCrop?.r,
      centerLabelMode,
    ]);

    const isTranslucent = config.translucent || config.pattern === 'translucent';
    const isDarkDisc = config.pattern === 'black';

    return (
      <group ref={outerGroupRef} name="vinyl-record">
        <group ref={spinGroupRef}>
          {/* Main LP grooved disc */}
          <mesh geometry={geometries.discGeo} castShadow receiveShadow>
            <meshPhysicalMaterial
              ref={discMatRef}
              map={albedoTex}
              bumpMap={grooveMaps.bumpMap}
              bumpScale={0.6}
              roughnessMap={grooveMaps.roughnessMap}
              roughness={0.78}
              metalness={0}
              specularIntensity={isDarkDisc ? 1 : 0.7}
              anisotropy={0.92}
              anisotropyMap={grooveMaps.anisotropyMap}
              envMapIntensity={isDarkDisc ? 0.85 : 0.6}
              transparent={isTranslucent}
              opacity={isTranslucent ? 0.82 : 1.0}
            />
          </mesh>

          {/* Center printed album label */}
          <mesh
            geometry={geometries.labelGeo}
            position={[0, VINYL_THICKNESS / 2 + 0.006, 0]}
            receiveShadow
          >
            <meshStandardMaterial
              ref={labelMatRef}
              map={labelTex}
              color="#ffffff"
              roughness={0.78}
              metalness={0.0}
            />
          </mesh>
        </group>
      </group>
    );
  },
);

VinylRecord.displayName = 'VinylRecord';

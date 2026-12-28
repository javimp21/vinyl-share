import React, { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Environment, Lightformer, SoftShadows } from '@react-three/drei';
import * as THREE from 'three';
import type { RigState, SceneConfig, TimelineConfig, TrackResult, VinylConfig } from '../types';
import { computeRigState, PLATTER_POS, VINYL_TOP_Y } from '../lib/timeline';
import type { LiveDeck } from '../lib/liveDeck';
import { CameraOrbit } from '../lib/cameraOrbit';
import type { RoomTheme } from '../lib/roomTheme';
import { CAPTION_H, CAPTION_W, drawCaption, loadCaptionFonts } from '../lib/caption';
import type { StageCaptureController } from '../lib/exporterClient';
import { ATLP70XBT, type TurntableRigHandle } from './ATLP70XBT';
import { VinylRecord, type VinylRecordHandle } from './VinylRecord';
import { ArticulatedHands, type HandsRigHandle } from './ArticulatedHands';
import { RoomSet, type FloodView, type RoomSetHandle } from './RoomSet';

/** Where the exported video sits inside the full-page canvas, in CSS pixels. */
export interface FrameRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface TurntableStageProps {
  sceneConfig: SceneConfig;
  timelineConfig: TimelineConfig;
  vinylConfig: VinylConfig;
  theme: RoomTheme;
  track: TrackResult | null;
  timeRef: React.MutableRefObject<number>;
  frameRef: React.MutableRefObject<FrameRect | null>;
  isPlaying: boolean;
  onTimeTick: (t: number) => void;
  /** Follows real playback instead of the video timeline */
  liveDeck?: LiveDeck | null;
  interactive?: boolean;
  onOrbitChange?: (active: boolean) => void;
  onStageTap?: (clientX: number, clientY: number) => void;
}

interface InnerSceneHandle {
  beginExport: (width: number, height: number) => Promise<void>;
  renderFrameToCanvas: (timeSec: number) => HTMLCanvasElement;
  renderFrameToJpeg: (timeSec: number) => Promise<Blob>;
  endExport: () => void;
  resetOrbit: () => void;
}

const CAPTION_DISTANCE = 1;
const SCRIM_H = 470;
const IS_MOBILE =
  typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;

/** Relative luminance of a linear color */
const lum = (c: THREE.Color) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

function createScrimTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 4;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(4, 256);
  for (let y = 0; y < 256; y++) {
    const k = y / 255;
    const a = Math.min(1, k * k * (3 - 2 * k) * 1.18);
    for (let x = 0; x < 4; x++) {
      const i = (y * 4 + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
      img.data[i + 3] = Math.round(a * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  return new THREE.CanvasTexture(canvas);
}

/**
 * Scrim quad that reaches past the frame on the sides and below. The export never sees the extra
 * part; on the page it keeps the caption gradient from ending in a visible box.
 */
function createScrimGeometry(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const below = 4;
  const side = 6;
  g.setAttribute(
    'position',
    new THREE.BufferAttribute(
      new Float32Array([-side, 0.5, 0, side, 0.5, 0, -side, -below, 0, side, -below, 0]),
      3,
    ),
  );
  // Rows under the frame repeat the last, opaque, row of the texture
  const v = 0.5 - below;
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 1, 1, 1, 0, v, 1, v]), 2));
  g.setIndex([0, 2, 1, 2, 3, 1]);
  return g;
}

const InnerScene = forwardRef<InnerSceneHandle, TurntableStageProps>(
  (
    {
      sceneConfig,
      timelineConfig,
      vinylConfig,
      theme,
      track,
      timeRef,
      frameRef,
      isPlaying,
      onTimeTick,
      liveDeck,
      interactive = true,
      onOrbitChange,
      onStageTap,
    },
    ref,
  ) => {
    const turntableRef = useRef<TurntableRigHandle>(null);
    const vinylRef = useRef<VinylRecordHandle>(null);
    const handsRef = useRef<HandsRigHandle>(null);
    const roomRef = useRef<RoomSetHandle>(null);
    const captionRef = useRef<THREE.Mesh>(null);
    const scrimRef = useRef<THREE.Mesh>(null);
    const exportSizeRef = useRef<{ width: number; height: number } | null>(null);
    const prevRef = useRef<{ width: number; height: number; dpr: number } | null>(null);
    const composeCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const liveFrameRef = useRef<FrameRect | null>(null);
    const lastReportedRef = useRef(0);
    const orbitRef = useRef<CameraOrbit | null>(null);
    if (!orbitRef.current) orbitRef.current = new CameraOrbit();
    const onStageTapRef = useRef(onStageTap);
    onStageTapRef.current = onStageTap;
    const envRef = useRef(sceneConfig.environment);
    envRef.current = sceneConfig.environment;

    const { gl, scene, setSize, setDpr } = useThree();
    const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;

    useEffect(() => {
      const orbit = orbitRef.current!;
      orbit.onActiveChange = onOrbitChange;
      return () => {
        orbit.onActiveChange = undefined;
      };
    }, [onOrbitChange]);

    useEffect(() => {
      if (!interactive) orbitRef.current?.reset(true);
    }, [interactive]);

    // Separated Touch + Safari Gesture + Mouse/Wheel handlers so iOS Safari never leaks a ghost pointer
    // or hijacks 2-finger pinch to zoom the page instead of the 3D render.
    useEffect(() => {
      const el = gl.domElement;
      el.style.touchAction = interactive ? 'none' : 'manipulation';
      if (!interactive) return;

      const host = el.closest('.canvas-host');
      let lastTouchAt = 0;
      let lastTapAt = 0;

      // Touch state (always read straight from e.touches)
      let touchMode: 'none' | 'orbit' | 'pinch' = 'none';
      let touchDownAt = 0;
      let touchDownPos = { x: 0, y: 0 };
      let touchLast = { x: 0, y: 0 };
      let touchMaxTravel = 0;
      let lastPinchDist = 0;
      let lastPinchMid = { x: 0, y: 0 };

      const handleTap = (x: number, y: number) => {
        const now = performance.now();
        if (now - lastTapAt < 300 && orbitRef.current?.isActive()) {
          orbitRef.current.reset();
          lastTapAt = 0;
        } else {
          lastTapAt = now;
          onStageTapRef.current?.(x, y);
        }
      };

      const onTouchStart = (e: TouchEvent) => {
        if (exportSizeRef.current) return;
        e.preventDefault();
        lastTouchAt = performance.now();
        if (e.touches.length === 1) {
          const t = e.touches[0];
          touchMode = 'orbit';
          touchDownAt = lastTouchAt;
          touchDownPos = { x: t.clientX, y: t.clientY };
          touchLast = { x: t.clientX, y: t.clientY };
          touchMaxTravel = 0;
        } else if (e.touches.length >= 2) {
          const t0 = e.touches[0];
          const t1 = e.touches[1];
          touchMode = 'pinch';
          touchMaxTravel = 999;
          lastPinchDist = Math.max(16, Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY));
          lastPinchMid = { x: (t0.clientX + t1.clientX) * 0.5, y: (t0.clientY + t1.clientY) * 0.5 };
        }
        host?.setAttribute('data-dragging', 'true');
      };

      const onTouchMove = (e: TouchEvent) => {
        if (exportSizeRef.current) return;
        e.preventDefault();
        lastTouchAt = performance.now();
        const orbit = orbitRef.current!;

        if (e.touches.length === 1) {
          const t = e.touches[0];
          if (touchMode !== 'orbit') {
            touchMode = 'orbit';
            touchLast = { x: t.clientX, y: t.clientY };
            touchMaxTravel = 999;
            return;
          }
          const dx = t.clientX - touchLast.x;
          const dy = t.clientY - touchLast.y;
          touchMaxTravel = Math.max(
            touchMaxTravel,
            Math.hypot(t.clientX - touchDownPos.x, t.clientY - touchDownPos.y),
          );
          orbit.orbitBy(-dx * 0.007, dy * 0.006, envRef.current);
          touchLast = { x: t.clientX, y: t.clientY };
        } else if (e.touches.length >= 2) {
          const t0 = e.touches[0];
          const t1 = e.touches[1];
          const dist = Math.max(16, Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY));
          const mid = { x: (t0.clientX + t1.clientX) * 0.5, y: (t0.clientY + t1.clientY) * 0.5 };
          if (touchMode !== 'pinch') {
            touchMode = 'pinch';
            touchMaxTravel = 999;
            lastPinchDist = dist;
            lastPinchMid = mid;
            return;
          }
          const logDelta = Math.log(lastPinchDist / dist) * 1.25;
          orbit.zoomBy(logDelta, envRef.current);
          orbit.panBy(mid.x - lastPinchMid.x, mid.y - lastPinchMid.y, el.clientHeight || 1, camera.fov || 28, envRef.current);
          lastPinchDist = dist;
          lastPinchMid = mid;
        }
      };

      const onTouchEnd = (e: TouchEvent) => {
        lastTouchAt = performance.now();
        if (e.touches.length === 0) {
          host?.removeAttribute('data-dragging');
          const elapsed = lastTouchAt - touchDownAt;
          if (touchMode === 'orbit' && touchMaxTravel < 8 && elapsed < 320 && !exportSizeRef.current) {
            const t = e.changedTouches[0];
            if (t) handleTap(t.clientX, t.clientY);
          }
          touchMode = 'none';
        } else if (e.touches.length === 1) {
          const t = e.touches[0];
          touchMode = 'orbit';
          touchLast = { x: t.clientX, y: t.clientY };
          touchMaxTravel = 999;
        }
      };

      const preventGesture = (e: Event) => {
        e.preventDefault();
      };

      // Desktop mouse state
      let mouseActive = false;
      let mouseRight = false;
      let mouseDownAt = 0;
      let mouseDownPos = { x: 0, y: 0 };
      let mouseLast = { x: 0, y: 0 };
      let mouseMaxTravel = 0;
      let suppressContextMenu = false;

      const onMouseDown = (e: MouseEvent) => {
        if (exportSizeRef.current || performance.now() - lastTouchAt < 700) return;
        if (e.button !== 0 && e.button !== 2) return;
        mouseActive = true;
        mouseRight = e.button === 2;
        mouseDownAt = performance.now();
        mouseDownPos = { x: e.clientX, y: e.clientY };
        mouseLast = { x: e.clientX, y: e.clientY };
        mouseMaxTravel = 0;
        host?.setAttribute('data-dragging', 'true');
      };

      const onMouseMove = (e: MouseEvent) => {
        if (!mouseActive || exportSizeRef.current) return;
        const dx = e.clientX - mouseLast.x;
        const dy = e.clientY - mouseLast.y;
        mouseMaxTravel = Math.max(
          mouseMaxTravel,
          Math.hypot(e.clientX - mouseDownPos.x, e.clientY - mouseDownPos.y),
        );
        const orbit = orbitRef.current!;
        if (mouseRight || e.shiftKey) {
          if (mouseRight && mouseMaxTravel > 4) suppressContextMenu = true;
          orbit.panBy(dx, dy, el.clientHeight || 1, camera.fov || 28, envRef.current);
        } else {
          orbit.orbitBy(-dx * 0.0068, dy * 0.006, envRef.current);
        }
        mouseLast = { x: e.clientX, y: e.clientY };
      };

      const onMouseUp = (e: MouseEvent) => {
        if (!mouseActive) return;
        mouseActive = false;
        host?.removeAttribute('data-dragging');
        const elapsed = performance.now() - mouseDownAt;
        if (!mouseRight && mouseMaxTravel < 6 && elapsed < 320 && !exportSizeRef.current) {
          handleTap(e.clientX, e.clientY);
        }
        mouseRight = false;
      };

      const onWheel = (e: WheelEvent) => {
        if (exportSizeRef.current) return;
        e.preventDefault();
        orbitRef.current?.zoomBy(e.deltaY * (e.ctrlKey ? 0.008 : 0.0014), envRef.current);
      };

      const onContextMenu = (e: MouseEvent) => {
        if (suppressContextMenu) {
          e.preventDefault();
          suppressContextMenu = false;
        }
      };

      el.addEventListener('touchstart', onTouchStart, { passive: false });
      el.addEventListener('touchmove', onTouchMove, { passive: false });
      el.addEventListener('touchend', onTouchEnd);
      el.addEventListener('touchcancel', onTouchEnd);
      el.addEventListener('gesturestart', preventGesture, { passive: false });
      el.addEventListener('gesturechange', preventGesture, { passive: false });
      el.addEventListener('gestureend', preventGesture, { passive: false });
      el.addEventListener('mousedown', onMouseDown);
      window.addEventListener('mousemove', onMouseMove);
      window.addEventListener('mouseup', onMouseUp);
      el.addEventListener('wheel', onWheel, { passive: false });
      el.addEventListener('contextmenu', onContextMenu);
      return () => {
        host?.removeAttribute('data-dragging');
        el.removeEventListener('touchstart', onTouchStart);
        el.removeEventListener('touchmove', onTouchMove);
        el.removeEventListener('touchend', onTouchEnd);
        el.removeEventListener('touchcancel', onTouchEnd);
        el.removeEventListener('gesturestart', preventGesture);
        el.removeEventListener('gesturechange', preventGesture);
        el.removeEventListener('gestureend', preventGesture);
        el.removeEventListener('mousedown', onMouseDown);
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mouseup', onMouseUp);
        el.removeEventListener('wheel', onWheel);
        el.removeEventListener('contextmenu', onContextMenu);
      };
    }, [camera, gl, interactive]);

    // The projection is driven by the export frame, not by the size of the canvas
    useEffect(() => {
      (camera as THREE.PerspectiveCamera & { manual?: boolean }).manual = true;
    }, [camera]);

    const environment = sceneConfig.environment;
    const captionInfo = useMemo(
      () =>
        sceneConfig.showCaption && track ? { title: track.title, artist: track.artist } : null,
      [sceneConfig.showCaption, track],
    );

    const overlay = useMemo(() => {
      const canvas = document.createElement('canvas');
      canvas.width = CAPTION_W;
      canvas.height = CAPTION_H;
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = 8;
      return { canvas, texture, scrim: createScrimTexture(), scrimGeometry: createScrimGeometry() };
    }, []);

    useEffect(() => {
      return () => {
        overlay.texture.dispose();
        overlay.scrim.dispose();
        overlay.scrimGeometry.dispose();
      };
    }, [overlay]);

    useEffect(() => {
      let alive = true;
      drawCaption(overlay.canvas, captionInfo);
      overlay.texture.needsUpdate = true;
      void loadCaptionFonts().then(() => {
        if (!alive) return;
        drawCaption(overlay.canvas, captionInfo);
        overlay.texture.needsUpdate = true;
      });
      return () => {
        alive = false;
      };
    }, [captionInfo, overlay]);

    const tints = useMemo(() => {
      const colorRoom = environment === 'color';
      return {
        inkOff: new THREE.Color(theme.inkOff),
        inkOn: new THREE.Color(colorRoom ? theme.ink : '#fbfaf7'),
        scrimOff: new THREE.Color(environment === 'desk' ? '#17140f' : theme.roomOff),
        scrimOn: new THREE.Color(
          colorRoom ? theme.room : environment === 'desk' ? '#17140f' : theme.roomOff,
        ),
        scrimOpacity: environment === 'desk' ? 0.8 : 0.96,
      };
    }, [environment, theme]);

    const scratch = useMemo(
      () => ({
        view: { center: new THREE.Vector2(), unit: 0.2, aspect: 1, squash: 0.6 } as FloodView,
        a: new THREE.Vector3(),
        b: new THREE.Vector3(),
        up: new THREE.Vector3(),
        dir: new THREE.Vector3(),
        target: new THREE.Vector3(),
      }),
      [],
    );

    const placeOverlay = (mesh: THREE.Mesh | null, heightPx: number, aspect: number) => {
      if (!mesh) return;
      const frameH = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * CAPTION_DISTANCE;
      const frameW = frameH * aspect;
      const h = (heightPx / CAPTION_W) * frameW;
      mesh.position.set(0, -frameH / 2 + h / 2, -CAPTION_DISTANCE).applyQuaternion(camera.quaternion);
      mesh.position.add(camera.position);
      mesh.quaternion.copy(camera.quaternion);
      mesh.scale.set(frameW, h, 1);
    };

    const applyRig = (rig: RigState, dt = 0) => {
      turntableRef.current?.setPlatterAngle(rig.platterSpinAngle);
      turntableRef.current?.setArmPose(rig.armYaw, rig.armLift);
      turntableRef.current?.setStartPress(rig.startButtonPress);
      turntableRef.current?.setBtLed(rig.btLedColor, rig.btLedIntensity);
      vinylRef.current?.setPose(rig.vinylPos, rig.vinylTilt, rig.vinylSpinAngle);
      handsRef.current?.setPoses(rig.leftHand, rig.rightHand);

      const exporting = exportSizeRef.current;
      const cam = exporting
        ? { position: rig.cameraPos, target: rig.cameraTarget, fov: rig.cameraFov }
        : orbitRef.current!.resolve(rig.cameraPos, rig.cameraTarget, rig.cameraFov, dt, environment);

      camera.position.set(...cam.position);
      scratch.target.set(...cam.target);
      if (sceneConfig.dustCoverOpen && sceneConfig.showSleeve && (exporting || !orbitRef.current!.isEngaged())) {
        // The open lid pushes the sleeve back: wide shots step back and up to keep it whole
        const wide = THREE.MathUtils.smoothstep(camera.position.distanceTo(scratch.target), 6, 12);
        camera.position.lerp(scratch.target, -0.1 * wide);
        camera.position.y += 0.34 * wide;
        scratch.target.y += 0.34 * wide;
      }
      camera.lookAt(scratch.target);
      camera.fov = cam.fov;

      // Frame -> canvas window. The page shows more room around the exact crop that gets exported.
      const canvasW = gl.domElement.clientWidth || 1;
      const canvasH = gl.domElement.clientHeight || 1;
      let aspect: number;
      let viewAspect: number;
      if (exporting) {
        aspect = viewAspect = exporting.width / exporting.height;
        camera.clearViewOffset();
        camera.aspect = aspect;
      } else {
        const f = liveFrameRef.current ?? { x: 0, y: 0, width: canvasW, height: canvasH };
        aspect = f.width / f.height;
        viewAspect = canvasW / canvasH;
        camera.aspect = aspect;
        camera.setViewOffset(f.width, f.height, -f.x, -f.y, canvasW, canvasH);
        // The live shots are framed for a TV: on narrower screens open the lens until the deck fits
        if (liveDeck && aspect < 1.35) {
          const half = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) * (1.35 / aspect);
          camera.fov = THREE.MathUtils.radToDeg(Math.atan(half)) * 2;
        }
      }
      // Tall 9:16 video/frame needs a wider lens so turntable, hands, and sleeve all fit
      if (!liveDeck && aspect < 0.78) {
        const half = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * (0.78 / aspect);
        camera.fov = THREE.MathUtils.radToDeg(Math.atan(half)) * 2;
      }
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();

      const { view, a, b, up, dir } = scratch;
      a.set(PLATTER_POS[0] + 0.3, VINYL_TOP_Y, PLATTER_POS[2]);
      up.set(0, 1, 0).applyQuaternion(camera.quaternion);
      b.copy(a).add(up).project(camera);
      a.project(camera);
      camera.getWorldDirection(dir);
      view.center.set(a.x, a.y);
      view.unit = Math.max(0.02, Math.hypot((b.x - a.x) * viewAspect, b.y - a.y));
      view.aspect = viewAspect;
      view.squash = Math.max(0.42, -dir.y);
      roomRef.current?.setLight(rig.lit, view, Boolean(exporting));
      const lights = environment === 'desk' ? 1 : THREE.MathUtils.smoothstep(rig.lit, 0, 1);
      scene.environmentIntensity = 0.45 + 0.55 * lights;

      placeOverlay(captionRef.current, CAPTION_H, aspect);
      placeOverlay(scrimRef.current, SCRIM_H, aspect);
      const k = THREE.MathUtils.smoothstep(rig.lit, 0.34, 0.62);
      const capMat = captionRef.current?.material as THREE.MeshBasicMaterial | undefined;
      const scrimMat = scrimRef.current?.material as THREE.MeshBasicMaterial | undefined;
      if (capMat && scrimMat) {
        scrimMat.color.lerpColors(tints.scrimOff, tints.scrimOn, k);
        // Swap inks where both read equally well, so the title never fades into its own backdrop
        const under = lum(scrimMat.color);
        const lead = Math.log(contrast(under, lum(tints.inkOn)) / contrast(under, lum(tints.inkOff)));
        capMat.color.lerpColors(tints.inkOff, tints.inkOn, THREE.MathUtils.smoothstep(lead, -0.12, 0.12));
      }
    };

    const renderToCompose = (timeSec: number) => {
      applyRig(computeRigState(timeSec, timelineConfig, sceneConfig.cameraMode));
      gl.render(scene, camera);
      const cc = composeCanvasRef.current!;
      cc.getContext('2d')!.drawImage(gl.domElement, 0, 0, cc.width, cc.height);
      return cc;
    };

    useImperativeHandle(ref, () => ({
      beginExport: async (width, height) => {
        await loadCaptionFonts();
        const el = gl.domElement;
        prevRef.current = { width: el.clientWidth, height: el.clientHeight, dpr: gl.getPixelRatio() };
        exportSizeRef.current = { width, height };
        // Keep exact output resolution with MSAA (no 1.25x supersampling overhead)
        setDpr(1);
        setSize(width, height, false);
        // Pin the canvas over the frame so the page shows the video being rendered.
        // Goes after setSize, which writes its own CSS size
        const f = frameRef.current;
        if (f) {
          Object.assign(el.style, {
            position: 'absolute',
            left: `${f.x}px`,
            top: `${f.y}px`,
            width: `${f.width}px`,
            height: `${f.height}px`,
          });
        }
        composeCanvasRef.current ??= document.createElement('canvas');
        composeCanvasRef.current.width = width;
        composeCanvasRef.current.height = height;
        await new Promise((r) => requestAnimationFrame(() => r(null)));
      },
      renderFrameToCanvas: (timeSec) => {
        const exp = exportSizeRef.current;
        const glCanvas = gl.domElement;
        if (exp && glCanvas.width === exp.width && glCanvas.height === exp.height) {
          applyRig(computeRigState(timeSec, timelineConfig, sceneConfig.cameraMode));
          gl.render(scene, camera);
          return glCanvas;
        }
        return renderToCompose(timeSec);
      },
      renderFrameToJpeg: (timeSec) =>
        new Promise<Blob>((resolve, reject) => {
          renderToCompose(timeSec).toBlob(
            (b) => (b ? resolve(b) : reject(new Error('toBlob returned null'))),
            'image/jpeg',
            0.94,
          );
        }),
      endExport: () => {
        exportSizeRef.current = null;
        const prev = prevRef.current;
        if (!prev) return;
        Object.assign(gl.domElement.style, {
          position: '',
          left: '',
          top: '',
          width: '100%',
          height: '100%',
        });
        const parent = gl.domElement.parentElement;
        const w = parent?.clientWidth || prev.width;
        const h = parent?.clientHeight || prev.height;
        setDpr(prev.dpr);
        setSize(w, h, false);
        prevRef.current = null;
      },
      resetOrbit: (immediate = false) => {
        orbitRef.current?.reset(immediate);
      },
    }));

    useFrame((state, delta) => {
      if (exportSizeRef.current) return;

      // Ease towards the frame measured in the page, so switching 1:1 / 4:5 feels like a zoom
      const target = frameRef.current;
      if (target) {
        const live = liveFrameRef.current;
        if (!live) {
          liveFrameRef.current = { ...target };
        } else {
          const k = 1 - Math.exp(-delta * 14);
          for (const key of ['x', 'y', 'width', 'height'] as const) {
            const d = target[key] - live[key];
            live[key] = Math.abs(d) < 0.2 ? target[key] : live[key] + d * k;
          }
        }
      }

      if (liveDeck) {
        applyRig(liveDeck.update(delta), delta);
        return;
      }

      if (isPlaying) {
        timeRef.current += Math.min(delta, 0.08);
        const now = state.clock.elapsedTime;
        if (now - lastReportedRef.current > 0.05) {
          lastReportedRef.current = now;
          onTimeTick(timeRef.current);
        }
      }
      applyRig(computeRigState(timeRef.current, timelineConfig, sceneConfig.cameraMode), delta);
    });

    return (
      <>
        {!IS_MOBILE && <SoftShadows size={22} samples={6} focus={0.4} />}

        {/* Softboxes. Only seen as reflections on the metal, the acrylic and the grooves */}
        <Environment key={environment === 'desk' ? 'desk' : theme.room} resolution={128} frames={1}>
          <color attach="background" args={['#15161a']} />
          <Lightformer form="rect" intensity={2.2} color="#fff9f0" scale={[10, 4, 1]} position={[0, 7, -4]} rotation={[Math.PI / 2, 0, 0]} />
          <Lightformer form="rect" intensity={1.5} color="#eef3ff" scale={[5, 5, 1]} position={[-7, 3.6, 2]} rotation={[0, Math.PI / 2, 0]} />
          <Lightformer form="rect" intensity={1.1} color="#fff1dd" scale={[4, 3, 1]} position={[7, 3, 3]} rotation={[0, -Math.PI / 2, 0]} />
          <Lightformer form="rect" intensity={0.9} color="#ffffff" scale={[12, 1.2, 1]} position={[0, 1.4, 9]} rotation={[0, Math.PI, 0]} />
          {/* Floor bounce: what the front of the chassis reflects */}
          <Lightformer
            form="rect"
            intensity={environment === 'desk' ? 0.9 : 1.1}
            color={environment === 'desk' ? '#e6e1d7' : theme.room}
            scale={[22, 22, 1]}
            position={[0, -2.4, 4]}
            rotation={[-Math.PI / 2, 0, 0]}
          />
        </Environment>

        <RoomSet
          ref={roomRef}
          environment={environment}
          theme={theme}
          coverUrl={track?.coverUrl}
          showSleeve={sceneConfig.showSleeve}
          dustCoverOpen={sceneConfig.dustCoverOpen}
          animateTheme
        />

        <ATLP70XBT ref={turntableRef} dustCoverOpen={sceneConfig.dustCoverOpen} />
        <VinylRecord
          ref={vinylRef}
          config={vinylConfig}
          coverUrl={track?.coverUrl}
          centerLabelMode={sceneConfig.centerLabelMode}
          realDiscPhotoUrl={vinylConfig.fullPhotoUrl}
          realLabelCrop={vinylConfig.labelCrop}
        />
        <ArticulatedHands ref={handsRef} style={sceneConfig.handStyle} />

        <mesh ref={scrimRef} visible={Boolean(captionInfo)} renderOrder={998} frustumCulled={false} geometry={overlay.scrimGeometry}>
          <meshBasicMaterial
            map={overlay.scrim}
            transparent
            opacity={tints.scrimOpacity}
            depthTest={false}
            depthWrite={false}
            toneMapped={false}
          />
        </mesh>
        <mesh ref={captionRef} visible={Boolean(captionInfo)} renderOrder={999} frustumCulled={false}>
          <planeGeometry args={[1, 1]} />
          <meshBasicMaterial
            map={overlay.texture}
            transparent
            depthTest={false}
            depthWrite={false}
            toneMapped={false}
          />
        </mesh>
      </>
    );
  },
);

InnerScene.displayName = 'InnerScene';

interface ErrorBoundaryState {
  error: Error | null;
}

class StageErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error('[StageErrorBoundary]', error);
  }

  render() {
    if (this.state.error) {
      return (
        <div
          style={{
            width: '100%',
            height: '100%',
            padding: 20,
            background: '#13151a',
            color: '#f3f4f6',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            gap: 12,
            overflow: 'auto',
            fontFamily: 'ui-monospace, monospace',
            fontSize: 12,
          }}
        >
          <div style={{ fontWeight: 700, color: '#f38b8b', fontSize: 14 }}>
            Error al renderizar la escena 3D
          </div>
          <div style={{ color: '#e5e7eb', whiteSpace: 'pre-wrap' }}>
            {this.state.error.message}
          </div>
          {this.state.error.stack && (
            <pre
              style={{
                margin: 0,
                padding: 10,
                borderRadius: 8,
                background: '#0b0c0f',
                border: '1px solid #252932',
                color: '#9ca3af',
                fontSize: 11,
                maxHeight: 220,
                overflow: 'auto',
                whiteSpace: 'pre-wrap',
              }}
            >
              {this.state.error.stack}
            </pre>
          )}
          <button
            type="button"
            className="btn btn-solid"
            style={{ alignSelf: 'flex-start' }}
            onClick={() => window.location.reload()}
          >
            Recargar
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export const TurntableStage = forwardRef<StageCaptureController, TurntableStageProps>((props, ref) => {
  const innerRef = useRef<InnerSceneHandle>(null);

  useImperativeHandle(ref, () => ({
    beginExport: (w, h) => innerRef.current!.beginExport(w, h),
    renderFrameToCanvas: (t) => innerRef.current!.renderFrameToCanvas(t),
    renderFrameToJpeg: (t) => innerRef.current!.renderFrameToJpeg(t),
    endExport: () => innerRef.current!.endExport(),
    resetOrbit: () => innerRef.current!.resetOrbit(),
  }));

  return (
    <StageErrorBoundary>
      <Canvas
        shadows
        dpr={IS_MOBILE ? [1, 1.5] : [1, 2]}
        camera={{ position: [0, 7, 11], fov: 28, near: 0.1, far: 60 }}
        gl={{
          preserveDrawingBuffer: true,
          antialias: true,
          toneMapping: THREE.NeutralToneMapping,
          toneMappingExposure: 1,
        }}
        style={{ width: '100%', height: '100%', display: 'block' }}
      >
        <React.Suspense fallback={null}>
          <InnerScene ref={innerRef} {...props} />
        </React.Suspense>
      </Canvas>
    </StageErrorBoundary>
  );
});

TurntableStage.displayName = 'TurntableStage';

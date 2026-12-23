import React, { forwardRef, useImperativeHandle, useRef } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Environment, Lightformer } from '@react-three/drei';
import * as THREE from 'three';
import type { SceneConfig, TimelineConfig, TrackResult, VinylConfig } from '../types';
import { computeRigState } from '../lib/timeline';
import type { StageCaptureController } from '../lib/exporterClient';
import { ATLP70XBT, type TurntableRigHandle } from './ATLP70XBT';
import { VinylRecord, type VinylRecordHandle } from './VinylRecord';
import { ArticulatedHands, type HandsRigHandle } from './ArticulatedHands';

interface TurntableStageProps {
  sceneConfig: SceneConfig;
  timelineConfig: TimelineConfig;
  vinylConfig: VinylConfig;
  track: TrackResult | null;
  timeRef: React.MutableRefObject<number>;
  isPlaying: boolean;
  onTimeTick: (t: number) => void;
}

interface InnerSceneHandle {
  beginExport: (width: number, height: number) => Promise<void>;
  renderFrameToCanvas: (
    timeSec: number,
    caption?: { title: string; artist: string } | null,
  ) => HTMLCanvasElement;
  renderFrameToJpeg: (
    timeSec: number,
    caption?: { title: string; artist: string } | null,
  ) => Promise<Blob>;
  endExport: () => void;
  applyTimeNow: (timeSec: number) => void;
}

const InnerScene = forwardRef<InnerSceneHandle, TurntableStageProps>(
  ({ sceneConfig, timelineConfig, vinylConfig, track, timeRef, isPlaying, onTimeTick }, ref) => {
    const turntableRef = useRef<TurntableRigHandle>(null);
    const vinylRef = useRef<VinylRecordHandle>(null);
    const handsRef = useRef<HandsRigHandle>(null);
    const exportModeRef = useRef(false);
    const prevCanvasStateRef = useRef<{
      width: number;
      height: number;
      pixelRatio: number;
      aspect: number;
    } | null>(null);
    const composeCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const lastReportedRef = useRef(0);

    const { gl, scene, camera, setSize } = useThree();

    const applyRig = (t: number) => {
      const rig = computeRigState(t, timelineConfig, sceneConfig.cameraMode);
      turntableRef.current?.setPlatterAngle(rig.platterSpinAngle);
      turntableRef.current?.setArmPose(rig.armYaw, rig.armLift);
      turntableRef.current?.setStartPress(rig.startButtonPress);
      turntableRef.current?.setBtLed(rig.btLedColor, rig.btLedIntensity);
      vinylRef.current?.setPose(rig.vinylPos, rig.vinylTilt, rig.vinylSpinAngle);
      handsRef.current?.setPoses(rig.leftHand, rig.rightHand);

      camera.position.set(rig.cameraPos[0], rig.cameraPos[1], rig.cameraPos[2]);
      camera.lookAt(rig.cameraTarget[0], rig.cameraTarget[1], rig.cameraTarget[2]);
      if ((camera as THREE.PerspectiveCamera).isPerspectiveCamera) {
        const pCam = camera as THREE.PerspectiveCamera;
        if (Math.abs(pCam.fov - rig.cameraFov) > 0.01) {
          pCam.fov = rig.cameraFov;
          pCam.updateProjectionMatrix();
        }
      }
    };

    useImperativeHandle(ref, () => ({
      applyTimeNow: (timeSec: number) => {
        applyRig(timeSec);
        gl.render(scene, camera);
      },
      beginExport: async (width: number, height: number) => {
        exportModeRef.current = true;
        const pCam = camera as THREE.PerspectiveCamera;
        prevCanvasStateRef.current = {
          width: gl.domElement.clientWidth || 720,
          height: gl.domElement.clientHeight || 720,
          pixelRatio: gl.getPixelRatio(),
          aspect: pCam.aspect,
        };
        gl.setPixelRatio(1);
        setSize(width, height, false);
        pCam.aspect = width / height;
        pCam.updateProjectionMatrix();
        if (!composeCanvasRef.current) {
          composeCanvasRef.current = document.createElement('canvas');
        }
        composeCanvasRef.current.width = width;
        composeCanvasRef.current.height = height;
        await new Promise((r) => requestAnimationFrame(() => r(null)));
      },
      renderFrameToCanvas: (timeSec, caption) => {
        applyRig(timeSec);
        gl.render(scene, camera);

        const sourceCanvas = gl.domElement;
        const cc = composeCanvasRef.current!;
        const ctx = cc.getContext('2d')!;
        ctx.drawImage(sourceCanvas, 0, 0, cc.width, cc.height);

        if (caption) {
          // Clean subtle bottom pill caption baked into MP4 when enabled
          const padX = 28;
          const pillY = cc.height - 98;
          const pillH = 62;
          ctx.save();
          ctx.font = '600 22px "Instrument Sans", system-ui, sans-serif';
          const titleW = ctx.measureText(caption.title).width;
          ctx.font = '500 18px "Instrument Sans", system-ui, sans-serif';
          const artistW = ctx.measureText(caption.artist).width;
          const pillW = Math.min(cc.width - 72, Math.max(titleW, artistW) + padX * 2 + 18);
          const pillX = (cc.width - pillW) / 2;

          ctx.fillStyle = 'rgba(12, 13, 16, 0.72)';
          ctx.beginPath();
          ctx.roundRect(pillX, pillY, pillW, pillH, 31);
          ctx.fill();
          ctx.strokeStyle = 'rgba(255,255,255,0.16)';
          ctx.lineWidth = 1.5;
          ctx.stroke();

          ctx.textAlign = 'center';
          ctx.fillStyle = '#ffffff';
          ctx.font = '600 21px "Instrument Sans", system-ui, sans-serif';
          ctx.fillText(caption.title.slice(0, 38), cc.width / 2, pillY + 27);
          ctx.fillStyle = 'rgba(255,255,255,0.72)';
          ctx.font = '500 16px "Instrument Sans", system-ui, sans-serif';
          ctx.fillText(caption.artist.slice(0, 42), cc.width / 2, pillY + 49);
          ctx.restore();
        }

        return cc;
      },
      renderFrameToJpeg: async (timeSec, caption) => {
        applyRig(timeSec);
        gl.render(scene, camera);

        const sourceCanvas = gl.domElement;
        const cc = composeCanvasRef.current!;
        const ctx = cc.getContext('2d')!;
        ctx.drawImage(sourceCanvas, 0, 0, cc.width, cc.height);

        if (caption) {
          const padX = 28;
          const pillY = cc.height - 98;
          const pillH = 62;
          ctx.save();
          ctx.font = '600 22px "Instrument Sans", system-ui, sans-serif';
          const titleW = ctx.measureText(caption.title).width;
          ctx.font = '500 18px "Instrument Sans", system-ui, sans-serif';
          const artistW = ctx.measureText(caption.artist).width;
          const pillW = Math.min(cc.width - 72, Math.max(titleW, artistW) + padX * 2 + 18);
          const pillX = (cc.width - pillW) / 2;

          ctx.fillStyle = 'rgba(12, 13, 16, 0.72)';
          ctx.beginPath();
          ctx.roundRect(pillX, pillY, pillW, pillH, 31);
          ctx.fill();
          ctx.strokeStyle = 'rgba(255,255,255,0.16)';
          ctx.lineWidth = 1.5;
          ctx.stroke();

          ctx.textAlign = 'center';
          ctx.fillStyle = '#ffffff';
          ctx.font = '600 21px "Instrument Sans", system-ui, sans-serif';
          ctx.fillText(caption.title.slice(0, 38), cc.width / 2, pillY + 27);
          ctx.fillStyle = 'rgba(255,255,255,0.72)';
          ctx.font = '500 16px "Instrument Sans", system-ui, sans-serif';
          ctx.fillText(caption.artist.slice(0, 42), cc.width / 2, pillY + 49);
          ctx.restore();
        }

        return new Promise<Blob>((resolve, reject) => {
          cc.toBlob(
            (b) => (b ? resolve(b) : reject(new Error('toBlob returned null'))),
            'image/jpeg',
            0.94,
          );
        });
      },
      endExport: () => {
        exportModeRef.current = false;
        const prev = prevCanvasStateRef.current;
        if (prev) {
          gl.setPixelRatio(prev.pixelRatio);
          setSize(prev.width, prev.height, false);
          const pCam = camera as THREE.PerspectiveCamera;
          pCam.aspect = prev.aspect;
          pCam.updateProjectionMatrix();
          prevCanvasStateRef.current = null;
        }
      },
    }));

    useFrame((state, delta) => {
      if (exportModeRef.current) return;
      if (isPlaying) {
        timeRef.current += Math.min(delta, 0.08);
        const now = state.clock.elapsedTime;
        if (now - lastReportedRef.current > 0.05) {
          lastReportedRef.current = now;
          onTimeTick(timeRef.current);
        }
      }
      applyRig(timeRef.current);
    });

    const isDesk = sceneConfig.environment === 'desk';

    return (
      <>
        <color attach="background" args={[isDesk ? '#e9e6df' : '#0d0f13']} />
        <fog attach="fog" args={[isDesk ? '#e9e6df' : '#0d0f13', 9, 20]} />

        {/* Procedural studio softbox environment (soft matte reflections, zero overhead glare!) */}
        <Environment resolution={256} frames={2}>
          <Lightformer
            form="rect"
            intensity={isDesk ? 0.85 : 0.95}
            color="#fff7ea"
            scale={[9, 5, 1]}
            position={[0, 6.5, -2.5]}
            rotation={[Math.PI / 2, 0, 0]}
          />
          <Lightformer
            form="rect"
            intensity={0.85}
            color="#dce9ff"
            scale={[6, 4, 1]}
            position={[-6, 4, 1]}
            rotation={[0, Math.PI / 2, 0]}
          />
          <Lightformer
            form="rect"
            intensity={0.75}
            color="#ffe5c4"
            scale={[6, 3, 1]}
            position={[6, 3, 2]}
            rotation={[0, -Math.PI / 2, 0]}
          />
          <Lightformer
            form="ring"
            intensity={0.65}
            color="#ffffff"
            scale={5}
            position={[0, 5, -5]}
            rotation={[0.4, 0, 0]}
          />
        </Environment>

        {/* Lighting rig */}
        <hemisphereLight args={[isDesk ? '#fffdf8' : '#b8c4d9', isDesk ? '#a69882' : '#1b1d24', isDesk ? 0.62 : 0.34]} />
        <directionalLight
          position={[3.8, 7.6, 4.4]}
          intensity={isDesk ? 1.65 : 1.9}
          color="#fff6e8"
          castShadow
          shadow-mapSize={[2048, 2048]}
          shadow-camera-near={1}
          shadow-camera-far={20}
          shadow-camera-left={-5}
          shadow-camera-right={5}
          shadow-camera-top={5}
          shadow-camera-bottom={-5}
          shadow-bias={-0.0004}
          shadow-normalBias={0.02}
        />
        <directionalLight position={[-4.5, 4.0, -2.5]} intensity={isDesk ? 0.55 : 0.78} color="#b9d1f7" />

        <ATLP70XBT
          ref={turntableRef}
          environment={sceneConfig.environment}
          dustCoverOpen={sceneConfig.dustCoverOpen}
        />
        <VinylRecord
          ref={vinylRef}
          config={vinylConfig}
          coverUrl={track?.coverUrl}
          centerLabelMode={sceneConfig.centerLabelMode}
          realDiscPhotoUrl={vinylConfig.fullPhotoUrl}
          realLabelCrop={vinylConfig.labelCrop}
        />
        <ArticulatedHands ref={handsRef} style={sceneConfig.handStyle} />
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
            fontFamily: 'var(--font-mono)',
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
            className="btn btn-primary"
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
    renderFrameToCanvas: (t, caption) => innerRef.current!.renderFrameToCanvas(t, caption),
    renderFrameToJpeg: (t, caption) => innerRef.current!.renderFrameToJpeg(t, caption),
    endExport: () => innerRef.current!.endExport(),
  }));

  return (
    <StageErrorBoundary>
      <Canvas
        shadows
        dpr={[1, 2]}
        camera={{ position: [0, 5.15, 4.15], fov: 38, near: 0.1, far: 45 }}
        gl={{
          preserveDrawingBuffer: true,
          antialias: true,
          toneMapping: THREE.ACESFilmicToneMapping,
          toneMappingExposure: 0.96,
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

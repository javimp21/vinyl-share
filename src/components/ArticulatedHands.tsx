import React, { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import { clone as skeletonClone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { HandPoseState, HandStyle } from '../types';

export interface HandsRigHandle {
  setPoses: (left: HandPoseState, right: HandPoseState) => void;
}

interface ArticulatedHandsProps {
  style: HandStyle;
}

const LEFT_GLB = '/models/hand-left.glb';
const RIGHT_GLB = '/models/hand-right.glb';
// Long enough to leave every shot, including the wide desktop view
const FOREARM_LENGTH = 9;
const HAND_SCALE = 10.0; // GLB is in meters; scene is 1 unit = 100mm

// Basis rotations orienting palm down (-Y), fingers forward (-Z), wrist back (+Z)
const Q_WRAP_LEFT = new THREE.Quaternion().setFromRotationMatrix(
  new THREE.Matrix4().makeBasis(
    new THREE.Vector3(0, -1, 0),
    new THREE.Vector3(0, 0, 1),
    new THREE.Vector3(-1, 0, 0),
  ),
);
const Q_WRAP_RIGHT = new THREE.Quaternion().setFromRotationMatrix(
  new THREE.Matrix4().makeBasis(
    new THREE.Vector3(0, 1, 0),
    new THREE.Vector3(0, 0, 1),
    new THREE.Vector3(1, 0, 0),
  ),
);

const Q_WRAP_LEFT_INV = Q_WRAP_LEFT.clone().invert();
const Q_WRAP_RIGHT_INV = Q_WRAP_RIGHT.clone().invert();

// Exact thumb-index web midpoints in scaled wrapper-oriented space (computed from GLB rest bones)
const WEB_MID_LEFT = new THREE.Vector3(0.2614, 0.1651, -0.1962);
const WEB_MID_RIGHT = new THREE.Vector3(-0.251, 0.1831, -0.1811);

// Rest wrist positions in scaled wrapper-oriented space
const WRIST_LEFT = new THREE.Vector3(-0.0811, 0.3732, 0.5599);
const WRIST_RIGHT = new THREE.Vector3(0.0916, 0.3913, 0.5578);

interface BoneRest {
  node: THREE.Object3D;
  restPos: THREE.Vector3;
  restQuat: THREE.Quaternion;
}

interface FingerChain {
  names: string[];
  bones: BoneRest[];
}

interface HandRigData {
  root: THREE.Group | null;
  mats: THREE.Material[];
  chains: {
    thumb: FingerChain;
    index: FingerChain;
    middle: FingerChain;
    ring: FingerChain;
    pinky: FingerChain;
  };
  qWrapInv: THREE.Quaternion;
}

const CHAIN_NAMES = {
  thumb: ['thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip'],
  index: [
    'index-finger-metacarpal',
    'index-finger-phalanx-proximal',
    'index-finger-phalanx-intermediate',
    'index-finger-phalanx-distal',
    'index-finger-tip',
  ],
  middle: [
    'middle-finger-metacarpal',
    'middle-finger-phalanx-proximal',
    'middle-finger-phalanx-intermediate',
    'middle-finger-phalanx-distal',
    'middle-finger-tip',
  ],
  ring: [
    'ring-finger-metacarpal',
    'ring-finger-phalanx-proximal',
    'ring-finger-phalanx-intermediate',
    'ring-finger-phalanx-distal',
    'ring-finger-tip',
  ],
  pinky: [
    'pinky-finger-metacarpal',
    'pinky-finger-phalanx-proximal',
    'pinky-finger-phalanx-intermediate',
    'pinky-finger-phalanx-distal',
    'pinky-finger-tip',
  ],
};

function getStylePalette(style: HandStyle) {
  if (style === 'white-gloves') {
    return {
      skin: '#ebe8e2',
      sleeve: '#181a1f',
      roughness: 0.88,
      sheen: 0.5,
      sheenColor: '#ffffff',
      envMapIntensity: 0.4,
    };
  }
  if (style === 'black-gloves') {
    return {
      skin: '#1e2025',
      sleeve: '#101114',
      roughness: 0.82,
      sheen: 0.3,
      sheenColor: '#4e5463',
      envMapIntensity: 0.45,
    };
  }
  return {
    skin: '#d59f7e',
    sleeve: '#1a1c22',
    roughness: 0.62,
    sheen: 0.25,
    sheenColor: '#f4c7ab',
    envMapIntensity: 0.45,
  };
}

// Reusable scratch math objects (zero allocations per frame)
const _qTmp = new THREE.Quaternion();
const _qCurl = new THREE.Quaternion();
const _qAbduct = new THREE.Quaternion();
const _qRaise = new THREE.Quaternion();
const _qAccum = new THREE.Quaternion();
const _vDiff = new THREE.Vector3();
const _vPivot = new THREE.Vector3();
const _axisCurl = new THREE.Vector3();
const _axisAbduct = new THREE.Vector3();
const _axisRaise = new THREE.Vector3();

function applyChainFK(
  chain: FingerChain,
  qWrapInv: THREE.Quaternion,
  curls: number[], // per bone starting at proximal (or index 0 for metacarpal/proximal)
  abductFirst: number,
  raiseFirst = 0,
  startJoint = 1,
) {
  const bones = chain.bones;
  if (bones.length < 2) return;

  // Compute anatomical axes in Armature local space
  _axisCurl.set(1, 0, 0).applyQuaternion(qWrapInv).normalize();
  _axisAbduct.set(0, 1, 0).applyQuaternion(qWrapInv).normalize();
  _axisRaise.set(0, 0, 1).applyQuaternion(qWrapInv).normalize();

  // Reset bones before startJoint to exact rest pose
  for (let i = 0; i < Math.min(startJoint, bones.length); i++) {
    bones[i].node.position.copy(bones[i].restPos);
    bones[i].node.quaternion.copy(bones[i].restQuat);
  }

  _qAccum.identity();
  _vPivot.copy(bones[startJoint].restPos);

  for (let i = startJoint; i < bones.length; i++) {
    const b = bones[i];
    const localIdx = i - startJoint;
    const isFirst = localIdx === 0;
    const curl = curls[localIdx] ?? 0;

    // Position relative to previous bone's rest position rotated by accumulated parent quat
    if (i > startJoint) {
      const prev = bones[i - 1];
      _vDiff.subVectors(b.restPos, prev.restPos).applyQuaternion(_qAccum);
      _vPivot.copy(prev.node.position).add(_vDiff);
    } else {
      _vPivot.copy(b.restPos);
    }

    // Incremental local rotation (negative curl around world +X curls -Z down toward -Y palm!)
    _qCurl.setFromAxisAngle(_axisCurl, -curl);
    if (isFirst) {
      _qAbduct.setFromAxisAngle(_axisAbduct, abductFirst);
      _qRaise.setFromAxisAngle(_axisRaise, raiseFirst);
      _qTmp.multiplyQuaternions(_qRaise, _qAbduct).multiply(_qCurl);
    } else {
      _qTmp.copy(_qCurl);
    }

    _qAccum.premultiply(_qTmp);
    b.node.position.copy(_vPivot);
    b.node.quaternion.copy(b.restQuat).premultiply(_qAccum);
  }
}

function applyHandRigPose(rig: HandRigData, pose: HandPoseState, side: 'left' | 'right') {
  const root = rig.root;
  if (!root) return;
  const visible = pose.visible && pose.opacity > 0.01;
  root.visible = visible;
  if (!visible) return;

  root.position.set(pose.position[0], pose.position[1], pose.position[2]);
  root.rotation.set(pose.rotation[0], pose.rotation[1], pose.rotation[2]);

  for (const m of rig.mats) {
    m.opacity = pose.opacity;
    m.transparent = pose.opacity < 0.99;
  }

  const sign = side === 'left' ? 1 : -1;
  const g = pose.gripAmount;
  const p = pose.pointAmount;

  // Blend open <-> oblique edge-only L-grip <-> START pointing
  const baseIdx = [
    THREE.MathUtils.lerp(0.12, 0.10, g),
    THREE.MathUtils.lerp(0.12, 0.12, g),
    THREE.MathUtils.lerp(0.08, 0.08, g),
  ];
  const baseMid = [
    THREE.MathUtils.lerp(0.12, 1.05, g),
    THREE.MathUtils.lerp(0.14, 1.18, g),
    THREE.MathUtils.lerp(0.08, 0.72, g),
  ];
  const baseRing = [
    THREE.MathUtils.lerp(0.14, 1.10, g),
    THREE.MathUtils.lerp(0.16, 1.22, g),
    THREE.MathUtils.lerp(0.09, 0.76, g),
  ];
  const basePinky = [
    THREE.MathUtils.lerp(0.16, 1.12, g),
    THREE.MathUtils.lerp(0.18, 1.24, g),
    THREE.MathUtils.lerp(0.10, 0.78, g),
  ];

  // Thumb opens wide into a crisp "L" hugging strictly along the outer edge bevel
  let thumbAbduct = sign * THREE.MathUtils.lerp(-0.18, -0.82, g);
  let thumbRaise = sign * THREE.MathUtils.lerp(0.18, 0.56, g);
  let thumbCurl = THREE.MathUtils.lerp(0.06, 0.08, g);

  const idxCurls = baseIdx.map((v, i) =>
    THREE.MathUtils.lerp(v, [0.18, 0.14, 0.08][i], p),
  );
  const midCurls = baseMid.map((v, i) =>
    THREE.MathUtils.lerp(v, [1.22, 1.32, 0.82][i], p),
  );
  const ringCurls = baseRing.map((v, i) =>
    THREE.MathUtils.lerp(v, [1.28, 1.38, 0.86][i], p),
  );
  const pinkyCurls = basePinky.map((v, i) =>
    THREE.MathUtils.lerp(v, [1.30, 1.40, 0.88][i], p),
  );

  if (p > 0.01) {
    thumbAbduct = THREE.MathUtils.lerp(thumbAbduct, sign * 0.25, p);
    thumbRaise = THREE.MathUtils.lerp(thumbRaise, sign * -0.10, p);
    thumbCurl = THREE.MathUtils.lerp(thumbCurl, 0.45, p);
  }

  const idxAbduct = sign * THREE.MathUtils.lerp(0.04, -0.06, g) * (1 - p);

  applyChainFK(rig.chains.thumb, rig.qWrapInv, [thumbCurl * 0.6, thumbCurl, thumbCurl * 0.7], thumbAbduct, thumbRaise, 0);
  applyChainFK(rig.chains.index, rig.qWrapInv, idxCurls, idxAbduct, 0, 1);
  applyChainFK(rig.chains.middle, rig.qWrapInv, midCurls, sign * -0.04, 0, 1);
  applyChainFK(rig.chains.ring, rig.qWrapInv, ringCurls, sign * -0.10, 0, 1);
  applyChainFK(rig.chains.pinky, rig.qWrapInv, pinkyCurls, sign * -0.18, 0, 1);
}

interface SkinnedHandModelProps {
  side: 'left' | 'right';
  style: HandStyle;
  rigRef: React.MutableRefObject<HandRigData>;
}

const SkinnedHandModel: React.FC<SkinnedHandModelProps> = ({ side, style, rigRef }) => {
  const url = side === 'left' ? LEFT_GLB : RIGHT_GLB;
  const gltf = useGLTF(url);
  const palette = useMemo(() => getStylePalette(style), [style]);
  const qWrap = side === 'left' ? Q_WRAP_LEFT : Q_WRAP_RIGHT;
  const qWrapInv = side === 'left' ? Q_WRAP_LEFT_INV : Q_WRAP_RIGHT_INV;
  const webMid = side === 'left' ? WEB_MID_LEFT : WEB_MID_RIGHT;
  const wristPos = side === 'left' ? WRIST_LEFT : WRIST_RIGHT;

  const skinMaterial = useMemo(
    () =>
      new THREE.MeshPhysicalMaterial({
        color: '#d59f7e',
        roughness: 0.62,
        metalness: 0.0,
        sheen: 0.25,
        sheenColor: new THREE.Color('#f4c7ab'),
        sheenRoughness: 0.62,
        envMapIntensity: 0.45,
        transparent: true,
        opacity: 1,
      }),
    [],
  );

  const sleeveMaterial = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#1a1c22',
        roughness: 0.92,
        metalness: 0.0,
        envMapIntensity: 0.32,
        transparent: true,
        opacity: 1,
      }),
    [],
  );

  useEffect(() => {
    skinMaterial.color.set(palette.skin);
    skinMaterial.roughness = palette.roughness;
    skinMaterial.sheen = palette.sheen;
    skinMaterial.sheenColor.set(palette.sheenColor);
    skinMaterial.envMapIntensity = palette.envMapIntensity;
    sleeveMaterial.color.set(palette.sleeve);
  }, [palette, skinMaterial, sleeveMaterial]);

  const { clonedModel, clonedGeometries } = useMemo(() => {
    const cloned = skeletonClone(gltf.scene);
    const geos: THREE.BufferGeometry[] = [];
    const wristX = side === 'left' ? -0.0373 : 0.0391;
    const wristZ = 0.0085;

    cloned.traverse((obj) => {
      if ((obj as THREE.SkinnedMesh).isSkinnedMesh) {
        const sm = obj as THREE.SkinnedMesh;
        sm.castShadow = true;
        sm.receiveShadow = true;
        sm.frustumCulled = false;
        sm.material = skinMaterial;

        if (sm.geometry) {
          const geo = sm.geometry.clone();
          const posAttr = geo.attributes.position as THREE.BufferAttribute;
          // Smoothly stretch GLB back wrist vertices (y > 0.055 in Armature space) into a continuous forearm
          for (let i = 0; i < posAttr.count; i++) {
            const x = posAttr.getX(i);
            const y = posAttr.getY(i);
            const z = posAttr.getZ(i);
            if (y > 0.055) {
              const t = Math.min(1, (y - 0.055) / (0.0783 - 0.055));
              const s = t * t * (3 - 2 * t);
              const flare = 1 + 0.14 * s;
              posAttr.setXYZ(
                i,
                wristX + (x - wristX) * flare,
                y + s * 0.058,
                wristZ + (z - wristZ) * flare,
              );
            }
          }
          posAttr.needsUpdate = true;
          geo.computeVertexNormals();
          sm.geometry = geo;
          geos.push(geo);
        }
      }
    });
    return { clonedModel: cloned, clonedGeometries: geos };
  }, [gltf.scene, side, skinMaterial]);

  // Capture immutable bind-pose bone transforms on cloned scene
  useEffect(() => {
    const findChain = (names: string[]): FingerChain => {
      const bones: BoneRest[] = [];
      for (const name of names) {
        const node = clonedModel.getObjectByName(name);
        if (node) {
          bones.push({
            node,
            restPos: node.position.clone(),
            restQuat: node.quaternion.clone(),
          });
        }
      }
      return { names, bones };
    };

    rigRef.current.chains = {
      thumb: findChain(CHAIN_NAMES.thumb),
      index: findChain(CHAIN_NAMES.index),
      middle: findChain(CHAIN_NAMES.middle),
      ring: findChain(CHAIN_NAMES.ring),
      pinky: findChain(CHAIN_NAMES.pinky),
    };
    rigRef.current.mats = [skinMaterial, sleeveMaterial];
    rigRef.current.qWrapInv = qWrapInv;

    return () => {
      skinMaterial.dispose();
      sleeveMaterial.dispose();
      for (const g of clonedGeometries) g.dispose();
    };
  }, [clonedGeometries, clonedModel, qWrapInv, rigRef, skinMaterial, sleeveMaterial]);

  const eulerWrap = useMemo(() => new THREE.Euler().setFromQuaternion(qWrap), [qWrap]);

  return (
    <group
      ref={(el) => {
        rigRef.current.root = el;
      }}
      visible={false}
      name={`hand-skinned-${side}`}
    >
      {/* Offset so exact thumb-index web notch sits at local (0, 0, 0) */}
      <group position={[-webMid.x, -webMid.y, -webMid.z]}>
        {/* Skinned realistic human hand GLB */}
        <group rotation={eulerWrap} scale={HAND_SCALE}>
          <primitive object={clonedModel} />
        </group>

        {/* Dark sweater/jacket cuff hiding the stretched GLB wrist boundary completely inside */}
        <group position={[wristPos.x, wristPos.y - 0.02, wristPos.z]}>
          {/* Rounded cuff rim starting at z_world = +1.18 (local z = 0.62) */}
          <mesh
            position={[0, 0.01, 0.62]}
            rotation={[0, 0, 0]}
            scale={[1.22, 0.86, 1.0]}
            material={sleeveMaterial}
          >
            <torusGeometry args={[0.265, 0.036, 12, 28]} />
          </mesh>
          <mesh
            position={[0, 0.01, 0.61 + FOREARM_LENGTH / 2]}
            rotation={[Math.PI / 2, 0, 0]}
            scale={[1.24, 1.0, 0.90]}
            castShadow
            receiveShadow
            material={sleeveMaterial}
          >
            <cylinderGeometry args={[0.62, 0.275, FOREARM_LENGTH, 40]} />
          </mesh>
        </group>
      </group>
    </group>
  );
};

function makeEmptyRig(qWrapInv: THREE.Quaternion): HandRigData {
  return {
    root: null,
    mats: [],
    chains: {
      thumb: { names: CHAIN_NAMES.thumb, bones: [] },
      index: { names: CHAIN_NAMES.index, bones: [] },
      middle: { names: CHAIN_NAMES.middle, bones: [] },
      ring: { names: CHAIN_NAMES.ring, bones: [] },
      pinky: { names: CHAIN_NAMES.pinky, bones: [] },
    },
    qWrapInv,
  };
}

export const ArticulatedHands = forwardRef<HandsRigHandle, ArticulatedHandsProps>(({ style }, ref) => {
  const leftRef = useRef<HandRigData>(makeEmptyRig(Q_WRAP_LEFT_INV));
  const rightRef = useRef<HandRigData>(makeEmptyRig(Q_WRAP_RIGHT_INV));

  useImperativeHandle(ref, () => ({
    setPoses: (left, right) => {
      applyHandRigPose(leftRef.current, left, 'left');
      applyHandRigPose(rightRef.current, right, 'right');
    },
  }));

  return (
    <group name="articulated-hands">
      <SkinnedHandModel side="left" style={style} rigRef={leftRef} />
      <SkinnedHandModel side="right" style={style} rigRef={rightRef} />
    </group>
  );
});

ArticulatedHands.displayName = 'ArticulatedHands';

useGLTF.preload(LEFT_GLB);
useGLTF.preload(RIGHT_GLB);

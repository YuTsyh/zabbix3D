import { useHardware } from './scene/hardware';
import { deviceDimensions, hasDuplexFace } from '../lib/devicePorts';
import { ConnectedPorts, SocketPanel } from './scene/SocketPanel';
import { DeviceFace } from './scene/RoomSurfaces';
import { useContractReminder } from '../utils/contractReminder';
import React, { useState, useRef, Suspense, useEffect, useMemo } from 'react';
import { ThreeEvent, useFrame, useThree } from '@react-three/fiber';
import { useGLTF, Edges } from '@react-three/drei';
import * as THREE from 'three';
import { ModelErrorBoundary } from './ModelErrorBoundary';

// Shared rack/device grid dimensions
const U_HEIGHT = 0.05; // 5cm per U slot

/** Base clearance from chassis front face (before yaw compensation) */
const LABEL_FRONT_GAP_RACK = 0.02;
const LABEL_FRONT_GAP_FLOOR = 0.018;
/** Max yaw from device front toward camera (radians) */
const LABEL_MAX_YAW = (30 * Math.PI) / 180;
/** Extra air so glyphs clear the front face after yaw */
const LABEL_FACE_EPS = 0.012;
/** Hide nameplates beyond this distance (meters) to protect GPU */
const LABEL_MAX_DISTANCE = 28;

// Pre-allocate temporary ThreeJS objects to avoid garbage collection overhead
const _box = new THREE.Box3();
const _size = new THREE.Vector3();
const _dragHit = new THREE.Vector3();
const _planeNormal = new THREE.Vector3();
const _labelCamLocal = new THREE.Vector3();
const _labelWorldPos = new THREE.Vector3();
/** Light glass tint — dark gray looked "black", not transparent */
const _ghostGlass = new THREE.Color('#b8c5d4');

/** Deep-clone materials so per-device opacity/color never mutates useGLTF cache or siblings */
function cloneSceneWithUniqueMaterials(source: THREE.Object3D): THREE.Object3D {
  const root = source.clone(true);
  root.traverse((obj: any) => {
    if (!obj.isMesh || !obj.material) return;
    if (Array.isArray(obj.material)) {
      obj.material = obj.material.map((m: THREE.Material) => {
        const c = m.clone();
        if ((c as any).color) (c as any).userData._baseColor = (c as any).color.clone();
        if ((c as any).emissive) (c as any).userData._baseEmissive = (c as any).emissive.clone();
        return c;
      });
    } else {
      const c = obj.material.clone();
      if ((c as any).color) (c as any).userData._baseColor = (c as any).color.clone();
      if ((c as any).emissive) (c as any).userData._baseEmissive = (c as any).emissive.clone();
      obj.material = c;
    }
  });
  return root;
}


export type DeviceTransformPatch = {
  x?: number;
  y?: number;
  z?: number;
  uPosition?: number;
};

export interface DeviceAssetModel {
  name: string;
  type: string;
  heightU: number;
  glbPath: string | null;
  width?: number;
  depth?: number;
  height?: number;
  powerInputs?: number;
  powerOutlets?: number;
  networkPorts?: number;
  /** JSON string describing face + rows for each port group */
  portLayout?: string | null;
}

type InterfaceRate = { key: string; units: string; value: number };

type SummarySource = {
  key: string; mode: 'raw' | 'percent' | 'inverse' | 'load' | 'ratio' | 'available';
  units?: string; rawValue?: number; total?: number; capacityUnit?: string; label?: string;
};

export interface DeviceData {
  inspectionRank?: number | null;
  id: string;
  name: string;
  uPosition: number | null;
  zabbixHostId: string | null;
  zabbixHostName: string | null;
  assetModel: DeviceAssetModel;
  rackId?: string | null;
  roomId?: string | null;
  x?: number | null;
  y?: number | null;
  z?: number | null;
  rotation?: number | null;
  width?: number | null;
  depth?: number | null;
  height?: number | null;
  notes?: string | null;
  purchaseDate?: string | null;
  contractStartDate?: string | null;
  contractEndDate?: string | null;
  serviceMethod?: string | null;
  contractNotes?: string | null;
  /** JSON string or string[] of pinned Zabbix item keys (常用監控) */
  pinnedMetricKeys?: string | string[] | null;
  status?: 'OK' | 'WARNING' | 'CRITICAL' | 'UNKNOWN';
  metrics?: {
    tables?: import('./dashboard/tableReadings').Snapshot[];
    custom?: number | null;
    unavailable?: string[];
    interfaces?: { label: string; speed?: number; netIn?: InterfaceRate; netOut?: InterfaceRate }[];
    volumes?: (SummarySource & { label: string; value: number; datastoreId?: string })[];
    sources?: Partial<Record<'cpu' | 'memory' | 'disk' | 'netIn' | 'netOut' | 'custom', SummarySource>>;
    cpu: number | null;
    memory: number | null;
    disk: number | null;
    netInUnits?: string;
    netOutUnits?: string;
    netIn: number | null;
    netOut: number | null;
    problems?: Array<{
      acknowledged?: boolean; suppressed?: boolean; maintenance?: boolean;
      name: string;
      severity: number;
      clock: number;
      eventid?: string;
      _hostName?: string;
      _hostId?: string;
    }> | null;
    items?: Array<{
      numeric?: boolean;
      name: string;
      key: string;
      value: string;
      units: string;
    }> | null;
    monitoringIssue?: string | null;
    itemsTotal?: number;
    itemsUsable?: number;
    itemsStored?: number;
    itemsSkipped?: number;
    hostCount?: number;
    peakCpu?: number | null;
    peakMemory?: number | null;
    peakDisk?: number | null;
    linkedHosts?: Array<{
      hostId: string;
      hostName?: string;
      status: 'OK' | 'WARNING' | 'CRITICAL' | 'UNKNOWN';
      isPrimary?: boolean;
      metrics: any;
    }> | null;
    virtualMachines?: Array<{
      hostId: string;
      hostName?: string;
      status: 'OK' | 'WARNING' | 'CRITICAL' | 'UNKNOWN';
      metrics: any;
    }> | null;
  } | null;
}

interface Device3DProps {
  device: DeviceData;
  status: 'OK' | 'WARNING' | 'CRITICAL' | 'UNKNOWN';
  isSelected: boolean;
  onSelect: (device: DeviceData) => void;
  showLabel?: boolean;
  onHoverDevice?: (device: DeviceData | null, x: number, y: number) => void;
  /** 0–1 visual opacity for cable focus mode (default 1) */
  opacity?: number;
  /** Admin 3D manipulate: drag rack U or floor XY */
  allowDrag?: boolean;
  /** rack = vertical U; floor = horizontal plane (parent handles floor world pos) */
  dragMode?: 'rack' | 'floor' | null;
  rackHeightU?: number;
  onDragStart?: () => void;
  onDragEnd?: () => void;
  onTransform?: (deviceId: string, patch: DeviceTransformPatch) => void;
  /** Live floor position override while parent group is dragged */
  floorDragOffset?: [number, number, number] | null;
}

interface GLBModelProps {
  path: string;
  width: number;
  height: number;
  depth: number;
  opacity?: number;
}

function GLBModel({ path, width, height, depth, opacity = 1 }: GLBModelProps) {
  // Hook usage will be caught by Suspense & ErrorBoundary if failing
  const { scene } = useGLTF(path);
  // Unique materials per instance — shared mats caused "everything black" when one device ghosted
  const clonedScene = React.useMemo(() => cloneSceneWithUniqueMaterials(scene), [scene]);
  
  React.useLayoutEffect(() => {
    // Measure bounding box to normalize model dimensions to our grid
    _box.setFromObject(clonedScene);
    _box.getSize(_size);
    
    const scaleX = _size.x > 0 ? width / _size.x : 1;
    const scaleY = _size.y > 0 ? height / _size.y : 1;
    const scaleZ = _size.z > 0 ? depth / _size.z : 1;
    
    clonedScene.scale.set(scaleX, scaleY, scaleZ);
    // Align to center-bottom of geometry
    clonedScene.position.set(0, -height / 2, 0);

    // Ghost: force unlit-style transparency. Standard lit materials still look solid gray.
    const ghost = opacity < 0.75;
    clonedScene.traverse((obj: any) => {
      if (obj.isMesh) {
        // Visual only — picks use the exact U chassis hit box on Device3D (stacked GLBs
        // often extend past heightU and steal clicks from neighbors).
        obj.raycast = () => undefined;
      }
      if (obj.isMesh && obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach((mat: any) => {
          if (mat.userData._baseMetalness == null && mat.metalness != null) {
            mat.userData._baseMetalness = mat.metalness;
          }
          if (mat.userData._baseRoughness == null && mat.roughness != null) {
            mat.userData._baseRoughness = mat.roughness;
          }
          if (mat.userData._baseEnvMapIntensity == null && mat.envMapIntensity != null) {
            mat.userData._baseEnvMapIntensity = mat.envMapIntensity;
          }
          mat.transparent = ghost;
          // Cap low so stacked ghosts don't accumulate into solid gray
          mat.opacity = ghost ? Math.min(opacity, 0.12) : 1;
          mat.depthWrite = !ghost;
          mat.depthTest = true;
          if (mat.color && mat.userData._baseColor) {
            if (ghost) {
              mat.color.copy(_ghostGlass);
            } else {
              mat.color.copy(mat.userData._baseColor);
            }
          }
          if (mat.emissive && mat.userData._baseEmissive) {
            if (ghost) mat.emissive.setRGB(0, 0, 0);
            else mat.emissive.copy(mat.userData._baseEmissive);
          }
          if (mat.metalness != null) {
            mat.metalness = ghost ? 0 : (mat.userData._baseMetalness ?? mat.metalness);
          }
          if (mat.roughness != null) {
            mat.roughness = ghost ? 1 : (mat.userData._baseRoughness ?? mat.roughness);
          }
          if (mat.envMapIntensity != null) {
            mat.envMapIntensity = ghost ? 0 : (mat.userData._baseEnvMapIntensity ?? 1);
          }
          // Unlit path: Basic materials honour alpha; Standard often still looks opaque
          if (ghost && mat.isMeshStandardMaterial) {
            mat.lightMap = null;
            mat.aoMap = null;
          }
          mat.needsUpdate = true;
        });
      }
    });
  }, [clonedScene, width, height, depth, opacity]);

  return <primitive object={clonedScene} />;
}

// Both themes use the same glyph metrics and plane dimensions. Only the ink
// and the soft contrast behind the lettering change when toggling themes.
const LABEL_CANVAS_FONT_PX = 88;
const LABEL_FONT = `700 ${LABEL_CANVAS_FONT_PX}px "Segoe UI", "Microsoft JhengHei", Roboto, Arial, sans-serif`;

function createNameplateTexture(name: string): { texture: THREE.CanvasTexture; aspect: number } {
  const fontPx = LABEL_CANVAS_FONT_PX;
  const padX = Math.ceil(fontPx * .72);
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return { texture: new THREE.CanvasTexture(canvas), aspect: 1 };

  ctx.font = LABEL_FONT;
  const metrics = ctx.measureText(name);
  const w = Math.min(2048, Math.ceil(metrics.width) + padX * 2);
  const h = Math.ceil(fontPx * 1.9);
  canvas.width = w;
  canvas.height = h;

  // Fade out in both directions to soften vents without a visible rectangular plate.
  // Bake coverage only. Colour uniforms can change without re-uploading every label.
  const rim = '0, 0, 0';
  const glow = ctx.createLinearGradient(0, 0, 0, h);
  glow.addColorStop(0, 'transparent');
  glow.addColorStop(.36, `rgba(${rim}, .58)`);
  glow.addColorStop(.64, `rgba(${rim}, .58)`);
  glow.addColorStop(1, 'transparent');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);
  const edge = Math.min(.4, padX * 1.5 / w);
  const fade = ctx.createLinearGradient(0, 0, w, 0);
  fade.addColorStop(0, 'transparent');
  fade.addColorStop(edge, 'white');
  fade.addColorStop(1 - edge, 'white');
  fade.addColorStop(1, 'transparent');
  ctx.globalCompositeOperation = 'destination-in';
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, w, h);
  ctx.globalCompositeOperation = 'source-over';

  ctx.font = LABEL_FONT;
  ctx.textAlign = 'center';
  ctx.lineJoin = 'round';
  const baseline = (h + metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2;
  const textWidth = w - 2 * padX;
  for (const [width, alpha] of [[.22, .24], [.15, .44], [.10, 1]]) {
    ctx.lineWidth = fontPx * width;
    ctx.strokeStyle = `rgba(${rim}, ${alpha})`;
    ctx.strokeText(name, w / 2, baseline, textWidth);
  }
  ctx.fillStyle = '#fff';
  ctx.fillText(name, w / 2, baseline, textWidth);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.NoColorSpace;
  texture.anisotropy = 8;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return { texture, aspect: w / h };
}

/**
 * Device name plate: near front face, yaws toward camera (±30° max).
 * CanvasTexture plane (cheap) with Roboto + SDF-like outline to match former Text look.
 */
function DeviceNameLabel({
  alert,
  light,
  name,
  isSelected,
  isDimmed,
  fontSize,
  maxWidth = .68,
}: {
  name: string;
  isSelected: boolean;
  isDimmed: boolean;
  fontSize: number;
  maxWidth?: number;
  alert: boolean;
  light: boolean;
}) {
  const yawRef = useRef<THREE.Group>(null);
  const fill = light
    ? alert ? '#591684' : isSelected ? '#005a71' : '#102639'
    : alert ? '#e0a6ff' : isSelected ? '#a5f3fc' : '#e2ecf6';
  // Bump when webfont finishes loading so first paint isn't fallback metrics
  const [fontGen, setFontGen] = useState(0);

  useEffect(() => {
    let cancelled = false;
    if (typeof document !== 'undefined' && document.fonts?.load) {
      void document.fonts.load(LABEL_FONT).then(() => {
        if (!cancelled) setFontGen((n) => n + 1);
      });
    }
    return () => {
      cancelled = true;
    };
  }, []);

  const { texture, halfTextW, planeH, planeW } = useMemo(() => {
    const built = createNameplateTexture(name);
    // Keep tall devices from dominating the row and leave padding around 1U labels.
    const h = Math.min(.082, fontSize * 1.4);
    const w = Math.min(maxWidth, h * built.aspect);
    return {
      texture: built.texture,
      halfTextW: w / 2,
      planeH: Math.min(h, 1.25 * w / built.aspect),
      planeW: w,
    };
    // fontGen forces rebuild after Roboto loads
  }, [name, fontSize, fontGen, maxWidth]);

  useEffect(() => {
    return () => {
      texture.dispose();
    };
  }, [texture]);

  useFrame(({ camera }) => {
    const g = yawRef.current;
    const parent = g?.parent;
    if (!g || !parent) return;

    // Distance cull — keep GPU load bounded in large rooms
    parent.getWorldPosition(_labelWorldPos);
    if (camera.position.distanceToSquared(_labelWorldPos) > LABEL_MAX_DISTANCE * LABEL_MAX_DISTANCE) {
      g.visible = false;
      return;
    }
    g.visible = true;

    // Camera in front-face local space (+Z = device front)
    parent.worldToLocal(_labelCamLocal.copy(camera.position));
    const rawYaw = Math.atan2(_labelCamLocal.x, _labelCamLocal.z);
    // Limit forward travel so long names stay aligned with their own rack unit.
    const maxYaw = Math.min(LABEL_MAX_YAW, .008 / halfTextW);
    const yaw = THREE.MathUtils.clamp(rawYaw, -maxYaw, maxYaw);
    // Keep both left/right edges of the rotated plate at z >= 0 in parent space
    const clearZ = halfTextW * Math.abs(Math.tan(yaw)) + LABEL_FACE_EPS;
    g.rotation.set(0, yaw, 0);
    g.position.set(0, 0, clearZ);
  });

  return (
    <group ref={yawRef}>
      <mesh
        renderOrder={isSelected ? 30 : 20}
        frustumCulled
        // Labels are visual only — do not steal raycasts from the chassis
        // (missed chassis + floor pointerUp was clearing selection / connect mode).
        raycast={() => null}
      >
        <planeGeometry args={[planeW, planeH]} />
        <shaderMaterial
          uniforms={{
            mask: { value:texture }, ink:{ value:new THREE.Color(fill) },
            rim:{ value:new THREE.Color(light ? '#f6fbff' : '#050a12') },
            alpha:{ value:isDimmed ? .8 : .98 },
          }}
          vertexShader={`varying vec2 tex;
            void main(){ tex=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`}
          fragmentShader={`uniform sampler2D mask;
            uniform vec3 ink, rim;
            uniform float alpha;
            varying vec2 tex;
            void main(){
              vec4 m = texture2D(mask,tex);
              gl_FragColor=vec4(mix(rim,ink,smoothstep(.05,.82,m.r)),m.a*alpha);
              #include <colorspace_fragment>
            }`}
          transparent
          depthTest
          depthWrite={false}
          toneMapped={false}
          polygonOffset
          polygonOffsetFactor={-2}
          polygonOffsetUnits={-2}
          side={THREE.DoubleSide}
          forceSinglePass
        />
      </mesh>
    </group>
  );
}

export default function Device3D({
  device,
  status,
  isSelected,
  onSelect,
  showLabel,
  onHoverDevice,
  opacity = 1,
  allowDrag = false,
  dragMode = null,
  rackHeightU = 42,
  onDragStart,
  onDragEnd,
  onTransform,
}: Device3DProps) {
  const [hover, setHover] = useState(false);
  const materialRef = useRef<THREE.MeshStandardMaterial>(null);
  const groupRef = useRef<THREE.Group>(null);
  const hoverRef = useRef(false);
  hoverRef.current = hover;
  const { camera } = useThree();

  const isFloor = device.uPosition === null || device.uPosition === undefined;
  const heightU = device.assetModel.heightU || 1;

  const { width, height, depth } = deviceDimensions(device);
  const duplex = hasDuplexFace(device.assetModel);
  const finish = useHardware();
  const lightLabel = finish.name === 'silver';
  // Flat fascias need only the clearance added by DeviceNameLabel.
  const labelGap = !device.assetModel.glbPath ? 0 : isFloor ? LABEL_FRONT_GAP_FLOOR : LABEL_FRONT_GAP_RACK;
  const labelWidth = duplex ? width * .157 : Math.min(.68, width * .86);

  // Live U while dragging in rack
  const [liveU, setLiveU] = useState<number | null>(null);
  const displayU = liveU ?? (device.uPosition || 1);

  useEffect(() => {
    // Props caught up after save — drop optimistic U
    if (liveU != null && device.uPosition === liveU) setLiveU(null);
  }, [device.uPosition, liveU]);

  // Y center position relative to rack base / floor device local
  const yPosition = isFloor
    ? (height / 2)
    : ((displayU - 1) * U_HEIGHT + height / 2);

  const rackDrag = useRef<{
    plane: THREE.Plane;
    moved: boolean;
    startU: number;
  } | null>(null);

  // Related peers stay 1.0; unrelated ~0.1 (must stay < 0.75 for ghost path)
  const meshOpacity = Math.max(0.04, Math.min(1, opacity));
  const isDimmed = meshOpacity < 0.75;
  // Very low fill so stacked devices don't sum to an opaque gray wall
  const ghostFillOpacity = Math.min(0.1, meshOpacity);

  const reducedMotion = useMemo(() => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches, []);
  // Pulse briefly when a critical alarm arrives, then keep its red status
  // visible without forcing the whole room to redraw indefinitely.
  const pulseStart = useRef(0);
  const invalidate = useThree(state => state.invalidate);
  useEffect(() => {
    if (status !== 'CRITICAL' || reducedMotion) return;
    pulseStart.current = performance.now();
    invalidate();
  }, [status, reducedMotion, invalidate]);
  useFrame(() => {
    if (reducedMotion || isDimmed || isSelected || hover || status !== 'CRITICAL' || !materialRef.current) return;
    const elapsed = performance.now() - pulseStart.current;
    materialRef.current.emissiveIntensity = elapsed >= 2400
      ? .14 : .14 + .12 * Math.sin(elapsed * Math.PI / 1200) ** 2;
    if (elapsed < 2400) invalidate();
  });

  const clampU = (u: number) => {
    const maxStart = Math.max(1, rackHeightU - heightU + 1);
    return Math.max(1, Math.min(maxStart, Math.round(u)));
  };

  const endRackDrag = (e: ThreeEvent<PointerEvent>) => {
    if (!rackDrag.current) return;
    const { moved, startU } = rackDrag.current;
    rackDrag.current = null;
    try {
      (e.target as any)?.releasePointerCapture?.(e.pointerId);
    } catch { /* ignore */ }
    onDragEnd?.();
    document.body.style.cursor = hoverRef.current ? 'grab' : 'default';
    if (moved && liveU != null && liveU !== startU && onTransform) {
      onTransform(device.id, { uPosition: liveU });
    }
    // keep liveU until props update; clear next frame if same
    if (!moved || liveU === startU) setLiveU(null);
  };

  const { remaining } = useContractReminder(device.contractEndDate);
  const statusColor = React.useMemo(() => {
    // Ghost: almost no status color so the shell stays translucent
    if (isDimmed) return '#94a3b8';
    switch (status) {
      case 'OK': return '#00ff87';
      case 'WARNING': return '#ffb800';
      case 'CRITICAL': return '#ff0055';
      default: return '#94a3b8';
    }
  }, [status, isDimmed]);

  const chassisColor = isSelected ? finish.selected : hover ? finish.hover : finish.body;

  const initialEmissiveIntensity = isDimmed
    ? 0
    : isSelected ? .07 : hover ? .05 : status === 'WARNING' || status === 'CRITICAL' ? .14 : 0;

  const canRackDrag = allowDrag && dragMode === 'rack' && !isFloor;

  // Dimmed devices draw later without writing depth → solid peers remain visible behind glass
  const ghostRenderOrder = isDimmed ? 2 : 10;

  return (
    <group
      ref={groupRef}
      position={[0, yPosition, 0]}
      renderOrder={ghostRenderOrder}
      onPointerOver={(e) => {
        e.stopPropagation();
        setHover(true);
        document.body.style.cursor = canRackDrag ? 'grab' : 'pointer';
        if (onHoverDevice) onHoverDevice(device, e.clientX, e.clientY);
      }}
      onPointerOut={(e) => {
        e.stopPropagation();
        if (rackDrag.current) return;
        setHover(false);
        document.body.style.cursor = 'default';
        if (onHoverDevice) onHoverDevice(null, 0, 0);
      }}
      onPointerMove={(e) => {
        e.stopPropagation();
        if (onHoverDevice) onHoverDevice(device, e.clientX, e.clientY);

        if (!rackDrag.current || !canRackDrag) return;
        if (e.ray.intersectPlane(rackDrag.current.plane, _dragHit)) {
          // Convert world hit to parent-local Y (rack group)
          const parent = groupRef.current?.parent;
          if (!parent) return;
          parent.worldToLocal(_dragHit);
          // center Y → U
          const centerY = _dragHit.y;
          const nextU = clampU((centerY - height / 2) / U_HEIGHT + 1);
          if (nextU !== liveU) {
            rackDrag.current.moved = true;
            setLiveU(nextU);
          }
        }
      }}
      onPointerDown={(e) => {
        // Select only here — not onClick. Stacked devices re-raycast after re-render;
        // pointerDown(Node B) + onClick(Node A) was flipping selection back when meshes overlap.
        e.stopPropagation();
        onSelect(device);
        if (!canRackDrag) return;
        // Vertical plane facing camera through device
        camera.getWorldDirection(_planeNormal);
        _planeNormal.y = 0;
        if (_planeNormal.lengthSq() < 1e-6) _planeNormal.set(0, 0, 1);
        else _planeNormal.normalize().negate();
        const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(_planeNormal, e.point);
        rackDrag.current = {
          plane,
          moved: false,
          startU: device.uPosition || 1,
        };
        setLiveU(device.uPosition || 1);
        onDragStart?.();
        document.body.style.cursor = 'grabbing';
        try {
          (e.target as any)?.setPointerCapture?.(e.pointerId);
        } catch { /* ignore */ }
      }}
      onPointerUp={(e) => {
        if (canRackDrag && rackDrag.current) {
          e.stopPropagation();
          endRackDrag(e);
        }
      }}
      onPointerCancel={(e) => {
        if (canRackDrag && rackDrag.current) endRackDrag(e as any);
      }}
      onClick={(e) => {
        // Stop bubble only — selection already applied on pointerDown
        e.stopPropagation();
      }}
    >
      {/*
        Cable-focus ghost: meshBasicMaterial (unlit) + low alpha + depthWrite=false.
        meshStandardMaterial stayed visually opaque gray even at opacity 0.16.
      */}
      {isDimmed ? (
        <mesh renderOrder={1} frustumCulled={false}>
          <boxGeometry args={[width, height, depth]} />
          <meshBasicMaterial
            color="#8eb4d4"
            transparent
            opacity={ghostFillOpacity}
            depthWrite={false}
            depthTest
            side={THREE.FrontSide}
            toneMapped={false}
          />
          <Edges threshold={12} color="#64748b" opacity={0.35} />
        </mesh>
      ) : (
        <>
          <ModelErrorBoundary
            key={device.assetModel.glbPath || 'fallback'}
            fallback={
              <mesh renderOrder={ghostRenderOrder}>
                <boxGeometry args={[width, height, depth]} />
                <meshStandardMaterial
                  ref={materialRef}
                  color={chassisColor}
                  emissive={statusColor}
                  emissiveIntensity={initialEmissiveIntensity}
                  roughness={.65}
                  metalness={.28}
                  depthWrite
                  depthTest
                />
              </mesh>
            }
          >
            {device.assetModel.glbPath ? (
              <Suspense
                fallback={
                  <mesh renderOrder={ghostRenderOrder}>
                    <boxGeometry args={[width, height, depth]} />
                    <meshStandardMaterial
                      color={chassisColor}
                      depthWrite
                      depthTest
                      metalness={0.5}
                      roughness={0.4}
                    />
                  </mesh>
                }
              >
                <GLBModel
                  path={device.assetModel.glbPath}
                  width={width}
                  height={height}
                  depth={depth}
                  opacity={1}
                />
                <mesh position={[0, 0, depth / 2 + 0.005]} renderOrder={ghostRenderOrder + 1} raycast={() => null}>
                  <boxGeometry args={[width * 0.8, 0.01, 0.01]} />
                  <meshStandardMaterial
                    ref={materialRef}
                    color={statusColor}
                    emissive={statusColor}
                    emissiveIntensity={initialEmissiveIntensity}
                    depthWrite
                    depthTest
                  />
                </mesh>
              </Suspense>
            ) : (
              <mesh renderOrder={ghostRenderOrder} raycast={() => null}>
                <boxGeometry args={[width, height, depth]} />
                <meshStandardMaterial
                  ref={materialRef}
                  color={chassisColor}
                  emissive={statusColor}
                  emissiveIntensity={initialEmissiveIntensity}
                  roughness={.65}
                  metalness={.28}
                  depthWrite
                  depthTest
                />
              </mesh>
            )}
          </ModelErrorBoundary>

          <ConnectedPorts device={device} />
          {duplex ? <SocketPanel width={width} height={height} depth={depth} />
            : !device.assetModel.glbPath && <DeviceFace type={device.assetModel.type} width={width} height={height}
            depth={depth} color={statusColor} />}
          {remaining !== null && (
            <mesh position={[0, height * 0.42, depth / 2 + 0.003]} raycast={() => null}>
              <boxGeometry args={[width * 0.92, height * 0.06, 0.004]} />
              <meshBasicMaterial color={finish.contract} toneMapped={false} />
            </mesh>
          )}
          {/* Exact U chassis pick volume (sole solid hit target for non-dimmed) */}
          <mesh renderOrder={ghostRenderOrder}>
            <boxGeometry args={[width, height, depth]} />
            <meshBasicMaterial visible={false} depthWrite={false} />
          </mesh>

          {/* Edge outline only — no raycast; slightly larger so stroke sits outside chassis */}
          <mesh renderOrder={ghostRenderOrder + 1} raycast={() => null}>
            <boxGeometry args={[width * 1.012, height * 1.04, depth * 1.012]} />
            <meshBasicMaterial visible={false} depthWrite={false} />
            <Edges
              threshold={12}
              color={isSelected ? finish.selection : hover ? finish.hoverEdge : status === 'WARNING' || status === 'CRITICAL'
                ? statusColor : remaining !== null ? finish.contract : finish.edge}
              opacity={isSelected ? 1 : .82}
            />
          </mesh>
        </>
      )}

      {/*
        3D Text labels: base at chassis front; yaw ±30° with dynamic +Z clearance
        so rotated glyphs do not clip into the mesh (no need to always pull far out).
      */}
      {showLabel && (
        <group
          position={[
            duplex ? -width * .41 : 0,
            0,
            depth / 2 + labelGap,
          ]}
        >
          <DeviceNameLabel
            name={remaining === null ? device.name : `${device.name} · ${remaining > 0 ? `Exp ${remaining}d` : remaining === 0 ? 'Exp today' : `Late ${-remaining}d`}`}
            alert={remaining !== null}
            light={lightLabel}
            isSelected={isSelected}
            isDimmed={isDimmed}
            maxWidth={labelWidth}
            fontSize={duplex ? .041 : Math.min(.09, Math.max(.043, height * .62))}
          />
        </group>
      )}
    </group>
  );
}

import { createDeferredNameplate } from './scene/nameplateAsset';
import { createModelInstance } from './scene/modelInstance';
import { useNameplate, useNameplateMaskHeight } from './scene/NameplateLayout';
import { useHardware } from './scene/hardware';
import { deviceDimensions, hasDuplexFace } from '../lib/devicePorts';
import { ConnectedPorts, SocketPanel } from './scene/SocketPanel';
import { DeviceFace } from './scene/RoomSurfaces';
import { useContractReminder } from '../utils/contractReminder';
import React, { useCallback, useState, useRef, Suspense, useEffect, useMemo } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { useGLTF, Edges } from '@react-three/drei';
import * as THREE from 'three';
import { ModelErrorBoundary } from './ModelErrorBoundary';

// Shared rack/device grid dimensions
const U_HEIGHT = 0.05; // 5cm per U slot

/** Base clearance from chassis front face (before yaw compensation) */
const LABEL_FRONT_GAP_RACK = 0.02;
const LABEL_FRONT_GAP_FLOOR = 0.018;
// Pre-allocate temporary ThreeJS objects to avoid garbage collection overhead
const _dragHit = new THREE.Vector3();
const _planeNormal = new THREE.Vector3();
// Only this invisible mesh handles picking. Visual descendants, including custom
// models and outlines, must never intercept a neighbouring unit's gesture.
const hitBox = new THREE.BoxGeometry();
const hitMaterial = new THREE.MeshBasicMaterial({visible: false, depthWrite: false});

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
  vmPins?: Record<string, string[]>;
  pinnedMetricKeys?: string | string[] | null;
  status?: 'OK' | 'WARNING' | 'CRITICAL' | 'UNKNOWN';
  metrics?: {
    tables?: import('./dashboard/tableReadings').Snapshot[];
    custom?: number | null;
    unavailable?: string[];
    networkTotal?: { ports: number; inbound: number; outbound: number; netIn: number; netOut: number };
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
      eventid?: string; objectid?: string;
      _hostName?: string;
      _hostId?: string;
    }> | null;
    items?: Array<{
      lastclock?: number; delay?: string;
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
      originalHostName?: string;
      status: 'OK' | 'WARNING' | 'CRITICAL' | 'UNKNOWN';
      isPrimary?: boolean;
      metrics: any;
    }> | null;
    virtualMachines?: Array<{
      hostId: string;
      hostName?: string;
      originalHostName?: string;
      status: 'OK' | 'WARNING' | 'CRITICAL' | 'UNKNOWN';
      metrics: any;
    }> | null;
  } | null;
}

export interface Device3DProps {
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
  floorDrag?: {
    width: number;
    depth: number;
    preview: (position: {x: number; y: number} | null) => void;
  };
  rackHeightU?: number;
  onDragStart?: () => void;
  onDragEnd?: () => void;
  onTransform?: (deviceId: string, patch: DeviceTransformPatch) => void;
}

interface GLBModelProps {
  path: string;
  width: number;
  height: number;
  depth: number;
}

function GLBModel({ path, width, height, depth }: GLBModelProps) {
  const { scene } = useGLTF(path);
  const instance = useMemo(() => createModelInstance(scene), [scene]);
  const { scale, position } = useMemo(
    () => instance.transform(width, height, depth),
    [instance, width, height, depth],
  );
  return <group scale={scale} position={position}><primitive object={instance.object} /></group>;
}

// Both themes use the same glyph metrics and plane dimensions. Only the ink
// and the soft contrast behind the lettering change when toggling themes.
const LABEL_CANVAS_FONT_PX = 88;
const LABEL_FONT = `700 ${LABEL_CANVAS_FONT_PX}px "Segoe UI", "Microsoft JhengHei", Roboto, Arial, sans-serif`;
const NAMEPLATE_QUAD = new THREE.PlaneGeometry(1, 1);
let labelMeasureContext: CanvasRenderingContext2D | null | undefined;

function measureNameplate(name: string, maskHeight: number) {
  if (labelMeasureContext === undefined) {
    labelMeasureContext = document.createElement('canvas').getContext('2d');
  }
  const fontPx = LABEL_CANVAS_FONT_PX;
  const padX = Math.ceil(fontPx * .72);
  const h = Math.ceil(fontPx * 1.9);
  const ctx = labelMeasureContext;
  if (!ctx) return { maskHeight, w: h, h, padX, baseline: h / 2 };
  ctx.font = LABEL_FONT;
  const metrics = ctx.measureText(name);
  const w = Math.min(2048, Math.ceil(metrics.width) + padX * 2);
  return {
    maskHeight, w, h, padX,
    baseline: (h + metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2,
  };
}

function createNameplateTexture(name: string, { maskHeight, w, h, padX, baseline }: ReturnType<typeof measureNameplate>) {
  const fontPx = LABEL_CANVAS_FONT_PX;
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(w * maskHeight / h);
  canvas.height = maskHeight;
  canvas.dataset.deviceNameplate = '';
  const ctx = canvas.getContext('2d');
  if (!ctx) return new THREE.CanvasTexture(canvas);

  ctx.scale(canvas.width / w, canvas.height / h);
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
  return texture;
}

/**
 * Device name plate anchored to the chassis, sized by the shared layout.
 * CanvasTexture plane (cheap) with Roboto + SDF-like outline to match former Text look.
 */
function DeviceNameLabel({
  alert,
  light,
  name,
  isSelected,
  isDimmed,
  fontSize,
  priority,
  cabinet,
  maxWidth = .68,
}: {
  name: string;
  isSelected: boolean;
  isDimmed: boolean;
  fontSize: number;
  priority: number;
  cabinet:string;
  maxWidth?: number;
  alert: boolean;
  light: boolean;
}) {
  const plateRef = useRef<THREE.Group>(null);
  const fill = light
    ? alert ? '#591684' : isSelected ? '#005a71' : '#102639'
    : alert ? '#e0a6ff' : isSelected ? '#a5f3fc' : '#e2ecf6';
  // System fonts are ready immediately; do not repaint every label merely
  // because FontFaceSet.load resolves to an empty array.
  const [fontGen, setFontGen] = useState(0);
  useEffect(() => {
    let active = true;
    const fonts = document.fonts;
    if (fonts?.load && !fonts.check(LABEL_FONT, name)) {
      void fonts.load(LABEL_FONT, name).then(() => {
        if (active) setFontGen(n => n + 1);
      }, () => { /* initial fallback metrics remain usable */ });
    }
    return () => { active = false; };
  }, [name]);

  const maskHeight = useNameplateMaskHeight();
  const metrics = useMemo(() => measureNameplate(name,maskHeight), [name,fontGen,maskHeight]);
  const material = useRef<THREE.ShaderMaterial>(null);
  const asset = useMemo(() => createDeferredNameplate<typeof metrics, THREE.CanvasTexture>(), []);
  const reveal = useCallback(() => {
    if (!material.current) return;
    // Rasterize and upload only after the shared layout has admitted the
    // label. The first visible frame still has its complete mask.
    material.current.uniforms.mask.value = asset.reveal(metrics, () => createNameplateTexture(name, metrics));
  }, [asset,name,metrics]);
  React.useLayoutEffect(() => () => { asset.clear(); }, [asset]);
  useNameplate(plateRef,metrics.w/metrics.h,maxWidth,Math.min(.09,fontSize*1.5),priority,cabinet,reveal);

  return (
    <group ref={plateRef}>
      <mesh
        geometry={NAMEPLATE_QUAD}
        renderOrder={1000+priority}
        frustumCulled={false}
        // Labels are visual only — do not steal raycasts from the chassis
        // (missed chassis + floor pointerUp was clearing selection / connect mode).
        raycast={() => null}
      >
        <shaderMaterial
          ref={material}
          uniforms={{
            mask: { value:asset.peek(metrics) }, ink:{ value:new THREE.Color(fill) },
            rim:{ value:new THREE.Color(light ? '#f6fbff' : '#050a12') },
            alpha:{ value:isDimmed ? .8 : .98 },
          }}
          vertexShader={`varying vec2 tex;
            void main(){
              tex=uv;
              vec4 center=modelViewMatrix[3];
              center.xy+=position.xy*vec2(length(modelViewMatrix[0].xyz),length(modelViewMatrix[1].xyz));
              gl_Position=projectionMatrix*center;
            }`}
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
          depthTest={false}
          depthWrite={false}
          toneMapped={false}
          side={THREE.DoubleSide}
          forceSinglePass
        />
      </mesh>
    </group>
  );
}

function Device3D({
  device,
  status,
  isSelected,
  onSelect,
  showLabel,
  onHoverDevice,
  opacity = 1,
  allowDrag = false,
  floorDrag,
  rackHeightU = 42,
  onDragStart,
  onDragEnd,
  onTransform,
}: Device3DProps) {
  const [hover, setHover] = useState(false);
  const materialRef = useRef<THREE.MeshStandardMaterial>(null);
  const groupRef = useRef<THREE.Group>(null);
  const camera = useThree(state => state.camera);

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

  const drag = useRef<{
    plane: THREE.Plane;
    origin: THREE.Vector3;
    pointerId: number;
    patch?: DeviceTransformPatch;
    release: () => void;
  } | null>(null);
  // A room switch can unmount the picked device before pointerup.
  useEffect(() => () => drag.current?.release(), []);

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

  const canDrag = allowDrag && (isFloor === !!floorDrag);

  // Dimmed devices draw later without writing depth → solid peers remain visible behind glass
  const ghostRenderOrder = isDimmed ? 2 : 10;
  const chassis = (
    <mesh renderOrder={10} raycast={() => null}>
      <boxGeometry args={[width, height, depth]} />
      <meshStandardMaterial ref={materialRef} color={chassisColor} emissive={statusColor}
        emissiveIntensity={initialEmissiveIntensity} roughness={.65} metalness={.28} />
    </mesh>
  );

  return (
    <group ref={groupRef} position={[0, yPosition, 0]} renderOrder={ghostRenderOrder}>
      <mesh geometry={hitBox} material={hitMaterial} scale={[width, height, depth]} dispose={null}
        onPointerOver={(e) => {
          e.stopPropagation();
          setHover(true);
          document.body.style.cursor = canDrag ? 'grab' : 'pointer';
          if (onHoverDevice) onHoverDevice(device, e.clientX, e.clientY);
        }}
        onPointerOut={(e) => {
          e.stopPropagation();
          if (drag.current) return;
          setHover(false);
          document.body.style.cursor = 'default';
          if (onHoverDevice) onHoverDevice(null, 0, 0);
        }}
        onPointerMove={(e) => {
          e.stopPropagation();
          if (onHoverDevice) onHoverDevice(device, e.clientX, e.clientY);

          const active = drag.current;
          if (!active || active.pointerId !== e.pointerId || !e.ray.intersectPlane(active.plane, _dragHit)) return;
          // Preserve the grab offset so pressing on the edge never recentres the device.
          _dragHit.sub(active.origin);
          if (floorDrag) {
            const bounded = (value: number, limit: number) => Number(THREE.MathUtils.clamp(value, 0, limit).toFixed(3));
            const x = bounded((device.x ?? 0) + _dragHit.x, floorDrag.width);
            const y = bounded((device.y ?? 0) + _dragHit.z, floorDrag.depth);
            active.patch = x === (device.x ?? 0) && y === (device.y ?? 0) ? undefined : {x, y};
            floorDrag.preview({x, y});
          } else {
            const uPosition = THREE.MathUtils.clamp((device.uPosition ?? 1) + Math.round(_dragHit.y / U_HEIGHT),
              1, Math.max(1, rackHeightU - heightU + 1));
            active.patch = uPosition === device.uPosition ? undefined : {uPosition};
            setLiveU(uPosition);
          }
        }}
        onPointerDown={(e) => {
          e.stopPropagation();
          if (drag.current) return;
          onSelect(device);
          if (!canDrag) return;
          if (floorDrag) _planeNormal.set(0, 1, 0);
          else {
            camera.getWorldDirection(_planeNormal);
            _planeNormal.y = 0;
            if (_planeNormal.lengthSq() < 1e-6) _planeNormal.set(0, 0, 1);
            _planeNormal.normalize();
          }
          const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(_planeNormal, e.point);
          const { pointerId } = e;
          const target = e.target as Element;
          const canvas = e.nativeEvent.target as Element;
          const release = () => {
            drag.current = null;
            canvas.removeEventListener('pointercancel', cancel);
            if (target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId);
            onDragEnd?.();
            document.body.style.cursor = 'default';
          };
          // R3F routes native pointercancel to hover cleanup only.
          const cancel = (event: Event) => {
            if ((event as PointerEvent).pointerId !== pointerId) return;
            release();
            setLiveU(null);
            floorDrag?.preview(null);
          };
          target.setPointerCapture(pointerId);
          canvas.addEventListener('pointercancel', cancel);
          drag.current = { plane, origin: e.point.clone(), pointerId, release };
          onDragStart?.();
          document.body.style.cursor = 'grabbing';
        }}
        onPointerUp={(e) => {
          const active = drag.current;
          if (!active || e.pointerId !== active.pointerId) return;
          e.stopPropagation();
          active.release();
          if (active.patch && canDrag) onTransform?.(device.id, active.patch);
          else {
            setLiveU(null);
            floorDrag?.preview(null);
          }
        }}
        onClick={(e) => {
          // Stop bubble only — selection already applied on pointerDown
          e.stopPropagation();
        }}
      />
      {/*
        Cable-focus ghost: meshBasicMaterial (unlit) + low alpha + depthWrite=false.
        meshStandardMaterial stayed visually opaque gray even at opacity 0.16.
        The box uses ordinary world bounds; off-camera ghosts can be culled.
      */}
      {isDimmed ? (
        <mesh renderOrder={1}>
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
          {device.assetModel.glbPath ? (
            <ModelErrorBoundary key={device.assetModel.glbPath} fallback={chassis}>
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
            </ModelErrorBoundary>
          ) : chassis}

          <ConnectedPorts device={device} chassis={groupRef} />
          {duplex ? <SocketPanel width={width} height={height} depth={depth} />
            : !device.assetModel.glbPath && <DeviceFace type={device.assetModel.type} width={width} height={height}
            depth={depth} color={statusColor} />}
          {remaining !== null && (
            <mesh position={[0, height * 0.42, depth / 2 + 0.003]} raycast={() => null}>
              <boxGeometry args={[width * 0.92, height * 0.06, 0.004]} />
              <meshBasicMaterial color={finish.contract} toneMapped={false} />
            </mesh>
          )}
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
        Whole-label occlusion runs in NameplateLayout so the chassis cannot cut letters in half.
      */}
      {showLabel && (
        <group
          position={[
            duplex ? -width * .41 : 0,
            0,
            depth / 2 + labelGap + .024,
          ]}
        >
          <DeviceNameLabel
            name={remaining === null ? device.name : `${device.name} · ${remaining > 0 ? `Exp ${remaining}d` : remaining === 0 ? 'Exp today' : `Late ${-remaining}d`}`}
            alert={remaining !== null}
            light={lightLabel}
            cabinet={device.id}
            priority={hover ? 6 : isSelected ? 5 : status==='CRITICAL' ? 3 :
              status==='WARNING' ? 2 : remaining!==null ? 1 : isDimmed ? -1 : 0}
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

export default React.memo(Device3D);

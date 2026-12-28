import { DeviceNameLabel } from './scene/DeviceNameLabel';
import { AnalysisMode } from './scene/AnalysisLayer';
import { createModelInstance } from './scene/modelInstance';
import { useHardware } from './scene/hardware';
import { useReducedMotion } from './scene/useReducedMotion';
import type { SavePlacement } from './scene/roomTypes';
import { deviceDimensions, hasDuplexFace } from '../lib/devicePorts';
import { ConnectedPorts, SocketPanel } from './scene/SocketPanel';
import { DeviceFace } from './scene/RoomSurfaces';
import { useContractReminder } from '../utils/contractReminder';
import React, { useState, useRef, Suspense, useEffect, useMemo } from 'react';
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
const unitBox = new THREE.BoxGeometry();
// Only the mesh with this material handles picks, including for custom models.
const hitMaterial = new THREE.MeshBasicMaterial({visible: false, depthWrite: false});

import type { DeviceData, DeviceTransformPatch } from '../domain/device';
export type { DeviceData, DeviceTransformPatch, DeviceAssetModel } from '../domain/device';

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
  onTransform?: SavePlacement;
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

function CriticalPulse({ material, muted }: {
  material: React.RefObject<THREE.MeshStandardMaterial | null>;
  muted: boolean;
}) {
  const reduced = useReducedMotion();
  const invalidate = useThree(state => state.invalidate);
  const [start] = useState(() => performance.now());
  const finished = useRef(false);
  React.useLayoutEffect(() => {
    const target = material.current;
    if (muted || reduced) finished.current = true;
    if (!finished.current) invalidate();
    return () => {
      if (target && target.emissiveIntensity > .14) {
        target.emissiveIntensity = .14;
        invalidate();
      }
    };
  }, [material, muted, reduced, invalidate]);
  useFrame(() => {
    if (finished.current || !material.current) return;
    const elapsed = performance.now() - start;
    finished.current = elapsed >= 2400;
    material.current.emissiveIntensity = finished.current
      ? .14 : .14 + .12 * Math.sin(elapsed * Math.PI / 1200) ** 2;
    if (!finished.current) invalidate();
  });
  return null;
}

function Device3D({
  device,
  status: liveStatus,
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
  const analysis = React.useContext(AnalysisMode);
  const status = analysis ? 'UNKNOWN' : liveStatus;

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
  const pending = useRef<Promise<void> | null>(null);
  useEffect(() => () => {
    pending.current = null;
    drag.current?.release();
  }, []);
  const clearPreview = () => {
    setLiveU(null);
    floorDrag?.preview(null);
  };

  // Related peers stay 1.0; unrelated ~0.1 (must stay < 0.75 for ghost path)
  const meshOpacity = Math.max(0.04, Math.min(1, opacity));
  const isDimmed = meshOpacity < 0.75;
  // Very low fill so stacked devices don't sum to an opaque gray wall
  const ghostFillOpacity = Math.min(0.1, meshOpacity);

  const { remaining } = useContractReminder(analysis ? undefined : device.contractEndDate);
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

  const canDrag = allowDrag && !!onTransform && (isFloor === !!floorDrag);

  // Dimmed devices draw later without writing depth → solid peers remain visible behind glass
  const ghostRenderOrder = isDimmed ? 2 : 10;
  const chassis = (
    <mesh geometry={unitBox} scale={[width, height, depth]} renderOrder={10} raycast={() => null}>
      <meshStandardMaterial ref={materialRef} color={chassisColor} emissive={statusColor}
        emissiveIntensity={initialEmissiveIntensity} roughness={.65} metalness={.28} />
    </mesh>
  );

  return (
    <group ref={groupRef} position={[0, yPosition, 0]} renderOrder={ghostRenderOrder}>
      <mesh geometry={unitBox} material={hitMaterial} scale={[width, height, depth]} dispose={null}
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
          if (!canDrag || pending.current) return;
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
            clearPreview();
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
          if (!active.patch || !canDrag || !onTransform) return clearPreview();
          const save = onTransform(device.id, active.patch);
          pending.current = save;
          const settle = () => {
            if (pending.current !== save) return;
            pending.current = null;
            clearPreview();
          };
          void save.then(settle, settle);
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
        <mesh geometry={unitBox} scale={[width, height, depth]} renderOrder={1}>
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
                  <mesh geometry={unitBox} scale={[width, height, depth]} renderOrder={ghostRenderOrder}>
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
                {!analysis && <mesh geometry={unitBox} scale={[width * 0.8, 0.01, 0.01]}
                  position={[0, 0, depth / 2 + 0.005]} renderOrder={ghostRenderOrder + 1} raycast={() => null}>
                  <meshStandardMaterial
                    ref={materialRef}
                    color={statusColor}
                    emissive={statusColor}
                    emissiveIntensity={initialEmissiveIntensity}
                    depthWrite
                    depthTest
                  />
                </mesh>}
              </Suspense>
            </ModelErrorBoundary>
          ) : chassis}

          {!analysis && <ConnectedPorts device={device} chassis={groupRef} />}
          {duplex ? <SocketPanel width={width} height={height} depth={depth} />
            : !device.assetModel.glbPath && <DeviceFace type={device.assetModel.type} width={width} height={height}
            depth={depth} color={statusColor} />}
          {remaining !== null && (
            <mesh geometry={unitBox} scale={[width * 0.92, height * 0.06, 0.004]}
              position={[0, height * 0.42, depth / 2 + 0.003]} raycast={() => null}>
              <meshBasicMaterial color={finish.contract} toneMapped={false} />
            </mesh>
          )}
          {/* Edge outline only — no raycast; slightly larger so stroke sits outside chassis */}
          <mesh geometry={unitBox} scale={[width * 1.012, height * 1.04, depth * 1.012]}
            renderOrder={ghostRenderOrder + 1} raycast={() => null}>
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

      {liveStatus === 'CRITICAL' &&
        <CriticalPulse material={materialRef} muted={analysis || isDimmed || isSelected || hover} />}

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

import { bodyOf } from '../../../backend/src/utils/kuai';
import { NameplateLayout } from './scene/NameplateLayout';
import { SnackLayer } from './scene/KuaiBag';
import { visibleSnacks } from './scene/snackMotion';
import { SnackEditor, type SnackScene } from './scene/SnackEditor';
import { useTheme } from '../context/ThemeContext';
import { hasDuplexFace, listAllPorts, occupiedPorts, worldPort } from '../lib/devicePorts';
import { PortBatch } from './scene/SocketPanel';
import * as THREE from 'three';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Html } from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { RoomWalls, TileMaterial } from './scene/RoomSurfaces';
import Rack3D, { type RackData } from './Rack3D';
import {
  buildCableControlPoints,
  cableDisplayColor,
  orderCableLanes,
  roundCableCorners,
  collectCableObstacles,
} from '../utils';
import { CableLine } from './scene/CableLine';
import { PortMarker } from './scene/PortMarker';
import { OrbitCameraBridge } from './scene/OrbitCameraBridge';
import { FloorDeviceGroup } from './scene/FloorDeviceGroup';
import type { DeviceData } from './Device3D';
import type { ThreeCanvasProps } from './scene/roomTypes';
import { watchWebglLoss } from './scene/webglRecovery';
import { acceptGestureDevicePick } from '../lib/selectionGesture';
export type { CameraViewState } from './scene/cameraTypes';
export type { RoomData } from './scene/roomTypes';

// Only animate the light rig during a switch. The room otherwise renders on demand.
function RoomLighting({ light }: { light: boolean }) {
  const { scenePainted } = useTheme();
  const sky = useRef<THREE.HemisphereLight>(null);
  const key = useRef<THREE.DirectionalLight>(null);
  const level = useRef(Number(light));
  const goal = Number(light);
  const get = useThree(state => state.get);
  const started = useRef(0);
  const from = useRef(goal);

  const illuminate = (t: number) => {
    const brightness = t * t * (3 - 2 * t);
    sky.current!.intensity = 1.55 + brightness * .85;
    key.current!.intensity = 1.45 + brightness * .35;
    key.current!.color.setRGB(.82 + .18 * brightness, .91 + .07 * brightness, 1 - .08 * brightness);
  };

  useLayoutEffect(() => {
    if (level.current === goal) return;
    const { gl, scene, camera, invalidate } = get();
    if (document.documentElement.dataset.lampMotion) {
      // The compositor blends the two lighting states. Draw once before it
      // captures the new room, without waiting for a suspended animation frame.
      level.current = goal;
      illuminate(goal);
      gl.render(scene, camera);
      scenePainted(light);
    } else {
      from.current = level.current;
      started.current = performance.now();
      if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) level.current = goal;
      invalidate();
    }
  }, [light, goal, get, scenePainted]);

  useFrame(({ invalidate }) => {
    if (level.current !== goal) {
      const elapsed = Math.min(1,(performance.now() - started.current) / 450);
      level.current = elapsed === 1 ? goal : from.current + (goal - from.current) * elapsed;
      if (level.current !== goal) invalidate();
    }
    illuminate(level.current);
  });
  return <>
    <hemisphereLight ref={sky} args={['#daeeff', '#697d95']} />
    <directionalLight ref={key} position={[4, 9, 5]} />
  </>;
}

function CanvasLifecycle({ sceneRef, recover }: {
  sceneRef: RefObject<SnackScene | null>;
  recover: () => void;
}) {
  const canvas = useThree(state => state.gl.domElement);
  const camera = useThree(state => state.camera);
  const invalidate = useThree(state => state.invalidate);
  useLayoutEffect(() => {
    canvas.dataset.roomScene = '';
    const attachment = { camera, invalidate };
    sceneRef.current = attachment;
    const dispose = watchWebglLoss(canvas, recover);
    return () => {
      dispose();
      if (sceneRef.current === attachment) sceneRef.current = null;
    };
  }, [canvas,camera,invalidate,sceneRef,recover]);
  return null;
}

function ThreeCanvas({
  room,
  selectedDevice,
  onSelectDevice,
  selectedRackId,
  onSelectRack,
  devicesStatus,
  showLabel,
  onHoverDevice,
  deviceConnections = [],
  allConnections = deviceConnections,
  cameraStateRef,
  guideTarget,
  cameraRequest, touchPan,
  guideWireId,
  allowManipulate = false,
  snackRefresh,
  onDeviceTransform,
  pinnedCableId: pinnedCableIdProp,
  onPinnedCableChange,
  extraRelatedDeviceIds = [],
  pairingActive = false,
  showPorts = false,
}: ThreeCanvasProps) {
  const { light } = useTheme();
  const snackScene = useRef<SnackScene|null>(null);
  const preview = useRef<THREE.Group|null>(null);
  const [editBag,setEditBag] = useState<string|null>(null);
  const projectBags = useRef<((camera:THREE.Camera)=>void)|null>(null);
  const bags = useMemo(()=>visibleSnacks(room),[room]);
  useEffect(()=>setEditBag(null),[room.id,!!snackRefresh]);
  /** Track pointer movement so orbit-drag does not clear selection. */
  // A finger can start a pan, pinch or orbit directly over a chassis.
  const touchPick = useRef<{ id: number; device?: DeviceData } | null>(null);
  const pointerGesture = useRef({ x: 0, y: 0, dragged: false });
  /**
   * True if this pointer gesture already hit a device (select). Floor pointerUp /
   * pointerMissed in the same gesture must not clear that selection.
   */
  const hitDeviceThisGestureRef = useRef(false);
  /**
   * First device id selected in this gesture. Stacked U devices (Node B over Node A)
   * can get pointerDown on front + onClick on rear after re-render — lock prevents flip-back.
   */
  const gesturePickIdRef = useRef<string | null>(null);
  /** Always-current connect-mode flag (avoid stale closure in floor handlers). */
  const pairingActiveRef = useRef(pairingActive);
  pairingActiveRef.current = pairingActive;
  const [hoveredCableId, setHoveredCableId] = useState<string | null>(null);
  /** Uncontrolled pin when parent does not pass pinnedCableId */
  const [pinnedCableIdLocal, setPinnedCableIdLocal] = useState<string | null>(null);
  const pinnedCableId = pinnedCableIdProp !== undefined ? pinnedCableIdProp : pinnedCableIdLocal;
  /** Ref so clearSelectionIfClick always sees current cable hover (avoids stale state). */
  const hoveredCableIdRef = useRef<string | null>(null);
  const pinnedCableIdRef = useRef<string | null>(null);
  pinnedCableIdRef.current = pinnedCableId;
  const [orbitEnabled, setOrbitEnabled] = useState(true);
  const deviceDragRef = useRef(false);

  const setCableHover = (id: string | null) => {
    hoveredCableIdRef.current = id;
    setHoveredCableId(id);
  };
  const setCablePin = (id: string | null) => {
    pinnedCableIdRef.current = id;
    if (onPinnedCableChange) onPinnedCableChange(id);
    else setPinnedCableIdLocal(id);
  };

  // Drop pin when selection changes / no cables
  useEffect(() => {
    setCablePin(null);
    setCableHover(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when device changes
  }, [selectedDevice?.id]);

  const focusCableId = pinnedCableId || hoveredCableId;

  const handleDragStart = useCallback(() => {
    deviceDragRef.current = true;
    setOrbitEnabled(false);
  }, []);
  const handleDragEnd = useCallback(() => {
    deviceDragRef.current = false;
    setOrbitEnabled(true);
  }, []);

  const notePointerDown = (clientX: number, clientY: number) => {
    hitDeviceThisGestureRef.current = false;
    gesturePickIdRef.current = null;
    pointerGesture.current = { x: clientX, y: clientY, dragged: false };
  };
  const notePointerMove = (clientX: number, clientY: number) => {
    const g = pointerGesture.current;
    if (Math.hypot(clientX - g.x, clientY - g.y) > 6) {
      g.dragged = true;
    }
  };

  /**
   * Device pick: first hit wins for the whole gesture (blocks stacked flip-back),
   * and marks gesture so floor/miss clear cannot race-cancel it.
   */
  const selectDeviceFromScene = useCallback((device: DeviceData) => {
    const { accept, nextLockedId } = acceptGestureDevicePick(
      gesturePickIdRef.current,
      device.id
    );
    gesturePickIdRef.current = nextLockedId;
    if (!accept) return;
    hitDeviceThisGestureRef.current = true;
    if (touchPick.current) touchPick.current.device = device;
    else onSelectDevice(device);
  }, [onSelectDevice]);

  // A rack is selected on click, never at the start of an orbit gesture.
  const pickRack = (id: string) => {
    if (pointerGesture.current.dragged || deviceDragRef.current || gesturePickIdRef.current || pairingActiveRef.current) return;
    hitDeviceThisGestureRef.current = true;
    onSelectRack?.(id);
  };

  /**
   * Empty-floor / miss clear.
   * Never clear when: connect-mode, this gesture already picked a device, orbit-drag,
   * or cable hover/pin. Connect mode only exits via「取消」or successful「接上」.
   */
  const clearSelectionIfClick = () => {
    if (pairingActiveRef.current) return;
    if (hitDeviceThisGestureRef.current) return;
    if (deviceDragRef.current) return;
    if (pointerGesture.current.dragged) return;
    if (hoveredCableIdRef.current) return;
    if (pinnedCableIdRef.current) {
      setCablePin(null);
      return;
    }
    if (selectedDevice || selectedRackId) {
      onSelectDevice(null);
    }
  };

  // Aim at the installed cabinets even when they occupy one side of a large room.
  const center = useMemo((): [number, number, number] => {
    const xs = room.racks.map(r => r.x);
    const zs = room.racks.map(r => r.y);
    const midpoint = (values: number[], span: number) => values.length
      ? (Math.min(...values) + Math.max(...values)) / 2 : span / 2;
    return [midpoint(xs, room.width), Math.min(1.35, (room.height || 3) * .37), midpoint(zs, room.depth)];
  }, [room.racks, room.width, room.depth, room.height]);
  const cameraPosition = useMemo((): [number, number, number] => {
    const radius = Math.max(0, ...room.racks.map(r => Math.hypot(r.x - center[0], r.y - center[2])));
    const distance = room.racks.length ? Math.max(4.4, radius * 2.4 + 2.2)
      : Math.max(3.5, Math.max(room.width, room.depth) * .7);
    const portrait = touchPan !== undefined && window.innerHeight > window.innerWidth;
    const yaw = (room.racks[0]?.rotation || 0) * Math.PI / 180 - (portrait ? .12 : .43);
    if (portrait && room.racks.length) {
      // Frame the installed row, with enough width for the outer cabinet faces.
      const scale = window.innerHeight / window.innerWidth;
      const depth = Math.max(4, (radius + .45) * scale * 2.25 + .55);
      return [center[0] + Math.sin(yaw) * depth, center[1] + depth * .2, center[2] + Math.cos(yaw) * depth];
    }
    return [center[0] + Math.sin(yaw) * distance, center[1] + distance * .34,
      center[2] + Math.cos(yaw) * distance];
  }, [center, room.racks, room.width, room.depth, touchPan]);

  const getPortWorldPosition = useMemo(() => {
    const devices = new Map<string, { device: DeviceData; x: number; y: number; z: number; rotation: number }>();
    for (const d of room.devices ?? []) {
      devices.set(d.id, { device: d, x: d.x ?? 0, y: d.y ?? 0, z: d.z ?? 0, rotation: d.rotation ?? 0 });
    }
    for (const rack of room.racks) {
      for (const d of rack.devices) {
        devices.set(d.id, { device: d, x: rack.x, y: rack.y, z: 0, rotation: rack.rotation });
      }
    }
    return (deviceId?: string, port?: string) => {
      const origin = deviceId && devices.get(deviceId);
      if (!origin || !port) return null;
      const hit = worldPort(origin.device, port, origin);
      return { ...hit, name: origin.device.name, position: new THREE.Vector3(hit.x, hit.y, hit.z) };
    };
  }, [room]);

  const occupancy = useMemo(() => occupiedPorts(allConnections), [allConnections]);
  const selectedId = selectedDevice?.id;
  // Build each route once per layout/selection change. Hover and pin only change paint.
  const runs = useMemo(() => {
    if (!selectedId || !deviceConnections.length) return [];
    const obstacles = collectCableObstacles({
      racks: room.racks,
      devices: [...(room.devices ?? []), ...bags.map(bag => ({...bag,...bodyOf(bag)}))],
    });
    const endpoints = deviceConnections.flatMap(conn => {
      const forward = conn.sourceDeviceId === selectedId;
      const port = forward ? conn.sourcePort : conn.targetPort;
      const peerPort = forward ? conn.targetPort : conn.sourcePort;
      const start = getPortWorldPosition(selectedId, port);
      const end = getPortWorldPosition(forward ? conn.targetDeviceId : conn.sourceDeviceId, peerPort);
      if (!start || !end || !port || !peerPort || !conn.id) return [];
      const power = [port, peerPort].some(p => p.startsWith('Outlet') || p.startsWith('Power Input'));
      return [{ id: conn.id, start, end, power, reverse: power ? port.startsWith('Power Input') : !forward,
        label: port + ' ↔ ' + end.name + ' · ' + peerPort }];
    });
    return orderCableLanes(endpoints).map(run => {
      const { start, end, lane, count } = run;
      const controls = buildCableControlPoints(start, end, lane, count, start.outward, end.outward, {
        sourceBend: start.bend, targetBend: end.bend, obstacles,
      });
      return { ...run, points: roundCableCorners(controls).map(p => new THREE.Vector3(p.x, p.y, p.z)) };
    });
  }, [selectedId, deviceConnections, getPortWorldPosition, room, bags]);
  const guideRun = guideWireId ? runs.find(run => run.id === guideWireId) : undefined;
  const focusedRun = runs.find(run => run.id === focusCableId);

  // Only a selection with actual peers narrows the visible set. Keep everything
  // pickable in edit and connect modes, including equipment outside that set.
  const related = useMemo(() => {
    if (!selectedId || !(deviceConnections.length || extraRelatedDeviceIds.length)) return null;
    const ids = new Set([selectedId, ...extraRelatedDeviceIds]);
    for (const wire of deviceConnections) {
      if (wire.sourceDeviceId) ids.add(wire.sourceDeviceId);
      if (wire.targetDeviceId) ids.add(wire.targetDeviceId);
    }
    return ids;
  }, [selectedId, deviceConnections, extraRelatedDeviceIds]);
  const focus = allowManipulate || pairingActive ? null : related;
  const showDeviceLabel = (id: string) => !!showLabel && (!related || related.has(id));
  const deviceOpacity = (id: string) => !focus || focus.has(id) ? 1 : .1;
  const rackOpacity = (rack: RackData) => !focus || rack.devices.some(d => focus.has(d.id)) ? 1 : .2;

  /** Remount Canvas after WebGL context loss so the scene can recover. */
  const [webglEpoch, setWebglEpoch] = useState(0);
  const recoverWebgl = useCallback(() => setWebglEpoch(n => n + 1), []);

  return (
    <div
      style={{ width: '100%', height: '100%', position: 'relative' }}
      // Capture so gesture reset runs *before* R3F device pointerDown marks hitDevice
      onPointerDownCapture={e => {
        notePointerDown(e.clientX, e.clientY);
        touchPick.current = !allowManipulate && e.pointerType === 'touch' ? {id: e.pointerId} : null;
        if (touchPick.current && !e.isPrimary) pointerGesture.current.dragged = true;
      }}
      onPointerMoveCapture={e => notePointerMove(e.clientX, e.clientY)}
      onPointerCancelCapture={() => { touchPick.current = null; pointerGesture.current.dragged = true; }}
      onPointerUpCapture={e => {
        const pick = touchPick.current;
        if (!pick || pick.id !== e.pointerId) return;
        touchPick.current = null;
        notePointerMove(e.clientX, e.clientY);
        if (pick.device && !pointerGesture.current.dragged) onSelectDevice(pick.device);
      }}
    >
      <Canvas
        key={webglEpoch}
        frameloop="demand"
        resize={{ debounce: 0 }}
        camera={{ position: cameraPosition, fov: 45 }}
        // Cap DPR on HiDPI monitors — full 2x–3x was a common context-loss trigger
        dpr={[1, 1.5]}
        gl={{
          antialias: true,
          powerPreference: 'high-performance',
          failIfMajorPerformanceCaveat: false,
        }}
        onCreated={({ raycaster, setEvents }) => {
          // Keep fine lines easy to pick without changing the painted width.
          raycaster.params.Line2 = { threshold: 8 };
          // Several hit areas may overlap. Prefer the stroke closest to the
          // pointer in pixels, without reaching through an intervening device.
          setEvents({ filter(hits, { camera, pointer, size }) {
            if (!hits[0]?.pointOnLine || !hits[1]?.pointOnLine) return hits;
            let best = hits[0], nearest = Infinity, i = 0;
            while (hits[i]?.pointOnLine) {
              const p = hits[i].pointOnLine!.clone().project(camera);
              const distance = Math.hypot((p.x - pointer.x) * size.width, (p.y - pointer.y) * size.height);
              if (distance < nearest) {
                best = hits[i];
                nearest = distance;
              }
              i++;
            }
            return [best, ...hits.slice(i)];
          } });

        }}
        onPointerMissed={() => {
          clearSelectionIfClick();
        }}
      >
        <CanvasLifecycle sceneRef={snackScene} recover={recoverWebgl} />
        <color attach="background" args={[light ? '#dae7f2' : '#091321']} />
        <RoomLighting light={light} />
        {(bags.length>0 || editBag!==null || !!room.snacks?.items.length) &&
          <SnackLayer bags={bags} selected={editBag} preview={preview} project={projectBags}/>}
        <RoomWalls light={light} width={room.width} depth={room.depth} height={room.height || 3} />

        <mesh
          rotation={[-Math.PI / 2, 0, 0]}
          position={[room.width / 2, -0.01, room.depth / 2]}
          onPointerUp={() => {
            clearSelectionIfClick();
          }}
        >
          <planeGeometry args={[room.width, room.depth]} />
          <TileMaterial light={light} width={room.width} depth={room.depth} />
        </mesh>

        {guideTarget && <Html center position={guideTarget} pointerEvents="none">
          <div data-tour="guide-device" style={{ width: 'min(32vw, 27vh)', height: 'clamp(24px, 5vh, 56px)', pointerEvents: 'none' }} />
        </Html>}
        <OrbitCameraBridge
          defaultTarget={center}
          defaultPosition={cameraPosition}
          cameraStateRef={cameraStateRef}
          touchPan={touchPan}
          request={cameraRequest}
          guidePath={guideRun?.points}
          roomSize={[room.width, room.depth, room.height || 3]}
          enabled={orbitEnabled}
          sceneKey={room.id}
        />

        <NameplateLayout room={room} moving={!orbitEnabled}>
        <PortBatch ports={occupancy} moving={!orbitEnabled}>
          {room.racks.map((rack) => (
            <Rack3D
              key={rack.id}
              rack={rack}
              rackSelected={rack.id === selectedRackId}
              onSelectRack={onSelectRack && !pairingActive && !allowManipulate ? pickRack : undefined}
              selectedDevice={selectedDevice}
              onSelectDevice={selectDeviceFromScene}
              devicesStatus={devicesStatus}
              showDeviceLabel={showDeviceLabel}
              onHoverDevice={onHoverDevice}
              deviceOpacity={deviceOpacity}
              rackOpacity={rackOpacity(rack)}
              allowManipulate={allowManipulate}
              onDragStart={handleDragStart}
              onDragEnd={handleDragEnd}
              onDeviceTransform={onDeviceTransform}
            />
          ))}

          {(room.devices || []).map((device) => {
            const status = devicesStatus[device.id] || 'UNKNOWN';
            const isSelected = selectedDevice?.id === device.id;
            return (
              <FloorDeviceGroup
                key={device.id}
                device={device}
                status={status}
                isSelected={isSelected}
                onSelect={selectDeviceFromScene}
                showLabel={showDeviceLabel(device.id)}
                onHoverDevice={onHoverDevice}
                opacity={deviceOpacity(device.id)}
                allowDrag={allowManipulate}
                onDragStart={handleDragStart}
                onDragEnd={handleDragEnd}
                onTransform={onDeviceTransform}
                roomWidth={room.width}
                roomDepth={room.depth}
              />
            );
          })}

        </PortBatch>
        </NameplateLayout>

        {/* Preview all ports on the selected device — kind colors, live links green */}
        {showPorts && !focusedRun && selectedDevice && (() => {
          const model = selectedDevice.assetModel;
          if (!model || hasDuplexFace(model)) return null;
          const connected = occupancy.get(selectedDevice.id);
          return listAllPorts(model).map(({name}) => {
            const hit = getPortWorldPosition(selectedDevice.id, name);
            if (!hit || hit.duplex) return null;
            const isLive = connected?.has(name);
            return (
              <PortMarker
                key={`sel-port-${name}`}
                position={hit.position}
                color={isLive ? '#00ff87' : hit.color}
                size={isLive ? 0.034 : 0.02}
                emphasis={isLive}
              />
            );
          });
        })()}

        {runs.map(run => {
          const focused = run === focusedRun;
          const color = cableDisplayColor(run.power, run.lane, light);
          return <group key={run.id}>
            <CableLine points={run.points} light={light} color={color} isReversed={run.reverse}
              dimmed={!!focusedRun && !focused} focused={focused} guided={run === guideRun}
              label={run.label + (pinnedCableId === run.id ? ' ★' : '')}
              onHoverChange={hover => {
                if (hover || hoveredCableIdRef.current === run.id) setCableHover(hover ? run.id : null);
              }}
              onSelect={() => {
                if (pointerGesture.current.dragged) return;
                setCableHover(null);
                setCablePin(pinnedCableId === run.id ? null : run.id);
              }}
            />
            {focused && [run.start, run.end].map((hit, i) =>
              <PortMarker key={i} position={hit.position} color={light ? '#083da7' : '#f5fcff'}
                size={hit.duplex ? .012 : .017} emphasis />
            )}
          </group>;
        })}
      </Canvas>
      {snackRefresh && <SnackEditor key={room.id} room={room} scene={snackScene} preview={preview} project={projectBags}
        refresh={snackRefresh} editing={editBag} setEditing={setEditBag}/> }
    </div>
  );
}

export default memo(ThreeCanvas);

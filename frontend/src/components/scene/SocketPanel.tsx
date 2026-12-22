import { createContext, useContext, useLayoutEffect, useMemo, useRef, type ReactNode, type RefObject } from 'react';
import { useFrame } from '@react-three/fiber';
import { Matrix4, Vector3, type Group, type InstancedMesh } from 'three';
import type { DeviceData } from '../../domain/device';
import { deviceDimensions, devicePort, socketCenter, socketPairs } from '../../lib/devicePorts';
import { texture } from './RoomSurfaces';
import { useHardware, type Hardware } from './hardware';

const ignore = () => null;

// Identical panels share one texture per finish. Connection markers are separate meshes.
const panels = new Map<Hardware, ReturnType<typeof texture>>();
function socketFace(finish: Hardware) {
  const cached = panels.get(finish);
  if (cached) return cached;
  const map = texture(2960, 400, c => {
    c.scale(2, 2);
    const plate = (x: number, y: number, w: number, h: number, r: number, color: string) => {
      c.fillStyle = color;
      c.beginPath();
      c.roundRect(x, y, w, h, r);
      c.fill();
    };
    plate(0, 0, 1480, 200, 0, finish.recess);
    plate(0, 2, 1480, 196, 0, finish.panel);
    plate(0, 2, 1480, 3, 0, finish.lip);
    plate(12, 14, 242, 172, 7, finish.label);
    plate(12, 14, 5, 172, 2, finish.accent);
    c.font = '600 26px monospace';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    for (const pair of socketPairs) {
      const cx = (socketCenter(pair[0]).u + socketCenter(pair[1]).u) * 740;
      plate(cx - 96, 13, 192, 175, 9, finish.recess);
      plate(cx - 94, 14, 188, 170, 8, finish.lip);
      plate(cx - 94, 17, 188, 166, 8, finish.insert);
      plate(cx - 5, 157, 10, 10, 5, finish.rail);
      plate(cx - 4, 161, 8, 2, 1, finish.recess);
      for (const index of pair) {
        const { u, v } = socketCenter(index);
        const x = u * 1480, y = v * 200;
        c.fillStyle = finish.legend;
        c.fillText(String(index), x, y - 61);
        plate(x - 40, y - 40, 80, 83, 23, finish.lip);
        plate(x - 40, y - 41, 80, 81, 23, finish.recess);
        plate(x - 37, y - 38, 74, 76, 21, finish.panel);
        for (const dx of [-16, 16]) plate(x + dx - 4, y - 20, 8, 23, 2, '#0b1420');
        plate(x - 7, y + 11, 14, 14, 6, '#0b1420');
      }
    }
  });
  panels.set(finish, map);
  return map;
}

export function SocketPanel({ width, height, depth }: { width: number; height: number; depth: number }) {
  const map = socketFace(useHardware());
  return <mesh position={[0, 0, depth / 2 + .002]} raycast={ignore}>
    <planeGeometry args={[width, height]} />
    <meshBasicMaterial map={map} toneMapped={false} />
  </mesh>;
}

// CylinderGeometry runs along Y. Its front cap ends at the cable endpoint.
export function plugMatrices(device: DeviceData, name: string) {
  const { height, width } = deviceDimensions(device);
  const p = devicePort(device, name);
  const radius = p.duplex ? Math.min(.033, height * .175, width * .023) : Math.min(.022, height * .29);
  const length = p.duplex ? .024 : .007;
  const face = new Matrix4().makeRotationY(Math.atan2(p.normal.x, p.normal.z))
    .setPosition(p.x, p.y - height / 2, p.z);
  const body = new Matrix4().makeRotationX(Math.PI / 2).scale(new Vector3(radius, length, radius))
    .setPosition(0, 0, -length / 2).premultiply(face);
  const ring = new Matrix4().makeScale(radius, radius, 1).setPosition(0, 0, .0005).premultiply(face);
  return { body, ring };
}

type Occupancy = ReadonlyMap<string, ReadonlySet<string>>;
type Mount = { chassis: RefObject<Group | null>; plugs: ReturnType<typeof plugMatrices>[] };
const Batch = createContext<{ ports: Occupancy; mounts: Set<Mount>; dirty: boolean } | null>(null);

// Keep the mounts local to this canvas. Ghosted devices unmount their connectors.
// Read the committed chassis transform so both rack and floor drags follow the pointer.
export function ConnectedPorts({ device, chassis }: { device: DeviceData; chassis: RefObject<Group | null> }) {
  const batch = useContext(Batch);
  const ports = batch?.ports.get(device.id);
  const plugs = useMemo(() => Array.from(ports ?? [], name => plugMatrices(device, name)), [ports, device]);
  useLayoutEffect(() => {
    if (!batch || !plugs.length) return;
    const mount = { chassis, plugs };
    batch.mounts.add(mount);
    batch.dirty = true;
    return () => { batch.mounts.delete(mount); batch.dirty = true; };
  }, [batch, chassis, plugs]);
  return null;
}

export function PortBatch({ ports, moving, children }: { ports: Occupancy; moving: boolean; children: ReactNode }) {
  const finish = useHardware();
  const bodies = useRef<InstancedMesh>(null), rings = useRef<InstancedMesh>(null);
  const batch = useMemo(() => ({
    ports, mounts: new Set<Mount>(), dirty: true,
    count: Array.from(ports.values()).reduce((n, set) => n + set.size, 0),
  }), [ports]);
  useLayoutEffect(() => { batch.dirty = true; });
  const matrix = useMemo(() => new Matrix4(), []);
  useFrame(() => {
    const body = bodies.current, ring = rings.current;
    if ((!batch.dirty && !moving) || !body || !ring) return;
    let i = 0;
    for (const { chassis, plugs } of batch.mounts) {
      const group = chassis.current;
      if (!group) continue;
      group.updateWorldMatrix(true, false);
      for (const plug of plugs) {
        body.setMatrixAt(i, matrix.multiplyMatrices(group.matrixWorld, plug.body));
        ring.setMatrixAt(i++, matrix.multiplyMatrices(group.matrixWorld, plug.ring));
      }
    }
    for (const mesh of [body, ring]) {
      mesh.count = i;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
    }
    batch.dirty = false;
  });
  return <Batch.Provider value={batch}>
    {children}
    {batch.count > 0 && <>
      <instancedMesh ref={bodies} args={[undefined, undefined, batch.count]} raycast={ignore}>
        <cylinderGeometry args={[1, 1, 1, 16]} />
        <meshBasicMaterial color="#132734" toneMapped={false} />
      </instancedMesh>
      <instancedMesh ref={rings} args={[undefined, undefined, batch.count]} raycast={ignore}>
        <ringGeometry args={[.59, .91, 20]} />
        <meshBasicMaterial color={finish.plug} toneMapped={false} />
      </instancedMesh>
    </>}
  </Batch.Provider>;
}

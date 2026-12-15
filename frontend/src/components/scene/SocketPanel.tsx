import { createContext, useContext, useMemo } from 'react';
import type { DeviceData } from '../Device3D';
import { deviceDimensions, devicePort, socketCenter, socketPairs } from '../../lib/devicePorts';
import { texture } from './RoomSurfaces';
import { useHardware, type Hardware } from './hardware';

export const PortOccupancy = createContext<ReadonlyMap<string, ReadonlySet<string>>>(new Map());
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

// Local coordinates follow the device during dragging. A dark plug with a green
// collar indicates a recorded connection, independent of monitoring status.
export function ConnectedPorts({ device }: { device: DeviceData }) {
  const finish = useHardware();
  const ports = useContext(PortOccupancy).get(device.id);
  const positions = useMemo(() => Array.from(ports ?? [], name => ({ name, ...devicePort(device, name) })), [device, ports]);
  const { height, width } = deviceDimensions(device);
  return <>{positions.map(p => {
    const radius = p.duplex ? Math.min(.033, height * .175, width * .023) : Math.min(.022, height * .29);
    const length = p.duplex ? .024 : .007;
    return <group key={p.name} position={[p.x, p.y - height / 2, p.z]} rotation={[0, Math.atan2(p.normal.x, p.normal.z), 0]}>
      <mesh position={[0, 0, -length / 2]} rotation={[Math.PI / 2, 0, 0]} raycast={ignore}>
        <cylinderGeometry args={[radius, radius, length, 16]} />
        <meshBasicMaterial color="#132734" toneMapped={false} />
      </mesh>
      <mesh position={[0, 0, .0005]} raycast={ignore}>
        <ringGeometry args={[radius * .59, radius * .91, 20]} />
        <meshBasicMaterial color={finish.plug} toneMapped={false} />
      </mesh>
    </group>;
  })}</>;
}

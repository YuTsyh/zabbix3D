import type { ConnectionIndex, DeviceConnectionRow } from './connectionIndex';
import type { DeviceData } from '../components/Device3D';
import { computePortLocalOffsetWithTotal, parsePortLayout, portFaceLocalNormal } from './portLayout';

type Model = DeviceData['assetModel'];
export type Wire = DeviceConnectionRow;

export function occupiedPorts(wires: readonly Wire[]) {
  const ports = new Map<string, Set<string>>();
  function mark(id?: string, port?: string) {
    if (!id || !port) return;
    if (!ports.has(id)) ports.set(id, new Set());
    ports.get(id)!.add(port);
  }
  for (const wire of wires) {
    mark(wire.sourceDeviceId, wire.sourcePort);
    mark(wire.targetDeviceId, wire.targetPort);
  }
  return ports;
}

const portGroups = {
  INPUT: ['powerInputs', 'Power Input '],
  OUTLET: ['powerOutlets', 'Outlet '],
  NET: ['networkPorts', 'Port '],
} as const;
export type PairPortType = keyof typeof portGroups;
type PortModel = Partial<Record<typeof portGroups[PairPortType][0], unknown>>;
type Candidate = { id: string; assetModel?: PortModel };

export function neededPeerType(type: PairPortType): PairPortType {
  return type === 'INPUT' ? 'OUTLET' : type === 'OUTLET' ? 'INPUT' : 'NET';
}

function portNames(model: PortModel, type: PairPortType, used?: Set<string>) {
  const [field, prefix] = portGroups[type];
  const value = model[field];
  const count = typeof value === 'number' ? value : parseInt(String(value), 10);
  const names: string[] = [];
  if (Number.isFinite(count)) {
    for (let i = 1; i <= count; i++) {
      const name = prefix + i;
      if (!used?.has(name)) names.push(name);
    }
  }
  return names;
}

export function listAllPorts(model: PortModel) {
  return (Object.keys(portGroups) as PairPortType[]).flatMap(type =>
    portNames(model, type).map(name => ({ name, type })));
}

export function freePortsOfType(device: Candidate, type: PairPortType, wires: Wire[]) {
  return device?.assetModel ? portNames(device.assetModel, type, occupiedPorts(wires ?? []).get(device.id)) : [];
}

export function deviceHasFreeCompatiblePort(device: Candidate, type: PairPortType, wires: Wire[]) {
  return !!device?.id && freePortsOfType(device, neededPeerType(type), wires).length > 0;
}

// Snapshot both ends once. Never keep a stale occupancy index across cable refreshes.
export function compatiblePeers<D extends Candidate>(
  devices: D[], source: { deviceId: string; type: PairPortType }, wires: Wire[] | ConnectionIndex,
) {
  const used = Array.isArray(wires) ? occupiedPorts(wires) : wires.occupied();
  const type = neededPeerType(source.type);
  const peers: { device: D; freePorts: string[] }[] = [];
  for (const device of devices) {
    if (!device?.id || device.id === source.deviceId || !device.assetModel) continue;
    const freePorts = portNames(device.assetModel, type, used.get(device.id));
    if (freePorts.length) peers.push({ device, freePorts });
  }
  return peers;
}

// Legacy floor banks have one row of twelve in the database. Keep every original
// port ID. Generic PDUs, explicitly vertical strips and custom models retain their layout.
export function hasDuplexFace(model: Pick<Model, 'type' | 'glbPath' | 'powerOutlets' | 'powerInputs' | 'networkPorts' | 'portLayout'>) {
  if (model.type !== 'PDU' || model.glbPath || model.powerOutlets !== 12) return false;
  const layout = parsePortLayout(model.portLayout);
  const { face, rows, cols } = layout.powerOutlets;
  return face === 'front' && (rows === 1 && (!cols || cols === 12) || rows === 2 && (!cols || cols === 6))
    && (!model.powerInputs || layout.powerInputs.face !== 'front')
    && (!model.networkPorts || layout.networkPorts.face !== 'front');
}

export function deviceDimensions(device: DeviceData) {
  const m = device.assetModel;
  const uHeight = (m.heightU || 1) * .05;
  return device.uPosition == null
    ? { width: device.width || m.width || .6, depth: device.depth || m.depth || .8, height: device.height || m.height || uHeight }
    : { width: .54, depth: .9, height: uHeight };
}

export const socketPairs = Array.from({ length: 6 }, (_, i) => [i * 2 + 1, i * 2 + 2] as const);

// Face fractions from the top left. The name strip uses the first 18% of the panel.
export function socketCenter(index: number) {
  const slot = index - 1;
  const pairWidth = .82 / socketPairs.length;
  const pairCenter = .18 + (Math.floor(slot / 2) + .5) * pairWidth;
  return { u: pairCenter + (slot % 2 ? .22 : -.22) * pairWidth, v: .5 };
}

export function devicePort(device: DeviceData, name: string) {
  const model = device.assetModel;
  const dims = deviceDimensions(device);
  const layout = parsePortLayout(model.portLayout);
  const local = computePortLocalOffsetWithTotal(name, dims, layout, {
    powerInputs: model.powerInputs ?? 0,
    powerOutlets: model.powerOutlets ?? 0,
    networkPorts: model.networkPorts ?? 0,
  }, model.type);
  const match = /^Outlet ([1-9]|1[012])$/.exec(name);
  const duplex = !!match && hasDuplexFace(model);
  if (duplex) {
    const center = socketCenter(Number(match[1]));
    local.x = (center.u - .5) * dims.width;
    local.y = (1 - center.v) * dims.height;
    local.z = dims.depth / 2 + .026;
  }
  // Fan the two leads slightly apart after they leave the plug.
  const bend = duplex ? Math.min(.016, dims.width * .011) * (Number(match[1]) % 2 ? -1 : 1) : 0;
  return { ...local, duplex, bend, normal: portFaceLocalNormal(local.face) };
}

export function worldPort(device: DeviceData, name: string, origin: {
  x: number; y: number; z: number; rotation: number;
}) {
  const p = devicePort(device, name);
  const radians = origin.rotation * Math.PI / 180;
  const cos = Math.cos(radians), sin = Math.sin(radians);
  return {
    x: origin.x + p.x * cos + p.z * sin,
    y: origin.z + ((device.uPosition ?? 1) - 1) * .05 + p.y,
    z: origin.y - p.x * sin + p.z * cos,
    outward: { x: p.normal.x * cos + p.normal.z * sin, z: -p.normal.x * sin + p.normal.z * cos },
    color: p.color, duplex: p.duplex, bend: p.bend,
  };
}

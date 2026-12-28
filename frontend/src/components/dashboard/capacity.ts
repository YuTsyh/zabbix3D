import type { CameraViewState } from '../scene/cameraTypes';
import type {RackData} from '../Rack3D';
import type {Operations} from '../../lib/operations';

export type Occupied = ReadonlyMap<string, ReadonlySet<string>>;
type Gap = { start: number; end: number; size: number };

export function unitRange(start: number, end: number) {
  return start === end ? 'U' + start : 'U' + start + '–' + end;
}

function space({ heightU, devices }: RackData) {
  const unavailable = { used: null, free: null, largest: null, start: 0, gaps: [] as Gap[] };
  if (!Number.isSafeInteger(heightU) || heightU < 1) return unavailable;
  const ordered = [...devices].sort((a, b) => (a.uPosition ?? 0) - (b.uPosition ?? 0));
  const gaps: Gap[] = [];
  let first = 1, free = 0, largest = 0, start = 0;
  function gapUntil(next: number) {
    const size = next - first;
    if (!size) return;
    gaps.push({ start: first, end: next - 1, size });
    free += size;
    if (size > largest) { largest = size; start = first; }
  }
  for (const { uPosition, assetModel } of ordered) {
    const size = assetModel.heightU;
    if (uPosition === null || !Number.isSafeInteger(uPosition) || uPosition < first ||
        !Number.isSafeInteger(size) || size < 1 || uPosition + size - 1 > heightU) return unavailable;
    gapUntil(uPosition);
    first = uPosition + size;
  }
  gapUntil(heightU + 1);
  return { used: heightU - free, free, largest, start, gaps };
}

function count(value?: number) {
  return value !== undefined && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export function capacity(rack: RackData, ports?: Occupied, ops?: Operations, days = 0) {
  let network: number | null = 0, outlets: number | null = 0;
  let connected: number | null = ports ? 0 : null, powered: number | null = ports ? 0 : null;
  let alerts = 0, due = 0;
  for (const { id, assetModel } of rack.devices) {
    const sockets = count(assetModel.networkPorts);
    const power = count(assetModel.powerOutlets);
    network = sockets === null || network === null ? null : network + sockets;
    outlets = power === null || outlets === null ? null : outlets + power;
    for (const port of ports?.get(id) ?? []) {
      if (/^Power Input [1-9]\d*$/.test(port)) continue;
      if (/^Outlet [1-9]\d*$/.test(port)) {
        if (power === null || Number(port.slice(7)) > power) powered = null;
        else if (powered !== null) powered++;
      } else if (/^Port [1-9]\d*$/.test(port)) {
        if (sockets === null || Number(port.slice(5)) > sockets) connected = null;
        else if (connected !== null) connected++;
      } else {
        connected = null;
        powered = null;
      }
    }
    const row = ops?.byId.get(id);
    if (row?.status === 'CRITICAL' || row?.status === 'WARNING') alerts++;
    if (row?.remaining != null && row.remaining <= days) due++;
  }
  const freePorts = network === null || connected === null ? null : network - connected;
  return { ...space(rack), network, outlets, connected, powered, freePorts, alerts, due };
}

// Fit the front face, including the cap, inside a 45° vertical field of view.
export function rackView(rack: RackData, aspect = 1): CameraViewState {
  const mid = (rack.heightU * .05 + .092) / 2;
  const angle = rack.rotation * Math.PI / 180;
  const distance = (rack.depth || 1) / 2 + Math.max(mid, (rack.width || .6) / (2 * Math.max(.1, aspect))) * 2.85;
  return {
    target: [rack.x, mid, rack.y],
    position: [rack.x + Math.sin(angle) * distance, mid + .12, rack.y + Math.cos(angle) * distance],
  };
}

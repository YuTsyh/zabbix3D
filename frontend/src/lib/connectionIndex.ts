import { occupiedPorts } from './devicePorts';
import { buildGraph } from './connectionGraph';

export type DeviceConnectionRow = {
  id?: string;
  sourceDeviceId?: string;
  targetDeviceId?: string;
  sourcePort?: string;
  targetPort?: string;
  portLabel?: string;
  sourceDevice?: { name: string };
  targetDevice?: { name: string };
  [key: string]: unknown;
};

type DeviceConnections = {
  outbound: DeviceConnectionRow[];
  inbound: DeviceConnectionRow[];
  /** In wire order, including cables with unrecognized port types. */
  incident: DeviceConnectionRow[];
};

const EMPTY: DeviceConnections = { outbound: [], inbound: [], incident: [] };

export type ConnectionIndex = {
  forDevice(id: string | null | undefined): DeviceConnections;
  byId(id: string): DeviceConnectionRow | undefined;
  occupied(): ReturnType<typeof occupiedPorts>;
  getGraph(): ReturnType<typeof buildGraph>;
};

/**
 * Built once per cable snapshot, not per selection or telemetry update.
 * 3D, port management and topology see the same raw rows; graph classification
 * is lazy and shared by all 2D views for this snapshot.
 */
export function indexDeviceConnections(cables: readonly DeviceConnectionRow[]): ConnectionIndex {
  const byDevice = new Map<string, DeviceConnections>();
  const byId = new Map<string, DeviceConnectionRow>();
  const getOrCreate = (id: string) => {
    let current = byDevice.get(id);
    if (!current) {
      current = { outbound: [], inbound: [], incident: [] };
      byDevice.set(id, current);
    }
    return current;
  };

  for (const cable of cables) {
    const { id, sourceDeviceId: source, targetDeviceId: target } = cable;
    if (id && !byId.has(id)) byId.set(id, cable);
    if (source) {
      const list = getOrCreate(source);
      list.outbound.push(cable);
      list.incident.push(cable);
    }
    if (target) {
      const list = getOrCreate(target);
      list.inbound.push(cable);
      if (source !== target) list.incident.push(cable);
    }
  }

  let ports: ReturnType<typeof occupiedPorts> | undefined;
  let graph: ReturnType<typeof buildGraph> | undefined;
  return {
    forDevice: id => (id ? byDevice.get(id) : undefined) ?? EMPTY,
    byId: id => byId.get(id),
    occupied: () => ports ??= occupiedPorts(cables),
    getGraph: () => graph ??= buildGraph(cables),
  };
}

import { isNetworkPort, isPowerInputPort, isPowerOutletPort } from './cableGeometry';
import type { DeviceConnectionRow } from './connectionIndex';

type Connections = readonly DeviceConnectionRow[] | ((id: string) => readonly DeviceConnectionRow[]);
const rowsFor = (connections: Connections, id: string) =>
  typeof connections === 'function' ? connections(id) : connections;

export type TopologyHop = {
  deviceId: string;
  deviceName: string;
  deviceType?: string;
  viaLocalPort: string;
  viaPeerPort: string;
  kind: 'power' | 'network';
};

/**
 * Trace power supply upstream: follow peers that feed this device's Power Inputs
 * (from their Outlets). Walks recursively until no further power source.
 * Returns chains from nearest hop → ultimate source (e.g. PDU → UPS).
 */
export function tracePowerUpstream(
  deviceId: string,
  connections: Connections,
  deviceNameById: Map<string, { name: string; type?: string }>,
  maxDepth = 8
): TopologyHop[][] {
  const chains: TopologyHop[][] = [];

  const walk = (id: string, path: TopologyHop[], depth: number, visited: Set<string>) => {
    if (depth >= maxDepth || visited.has(id)) {
      if (path.length) chains.push([...path]);
      return;
    }
    visited.add(id);

    const upstreamHops: TopologyHop[] = [];
    for (const c of rowsFor(connections, id)) {
      let localPort = '';
      let peerId = '';
      let peerPort = '';
      if (c.sourceDeviceId === id && isPowerInputPort(c.sourcePort) && isPowerOutletPort(c.targetPort)) {
        localPort = c.sourcePort ?? '';
        peerId = c.targetDeviceId ?? '';
        peerPort = c.targetPort ?? '';
      } else if (c.targetDeviceId === id && isPowerInputPort(c.targetPort) && isPowerOutletPort(c.sourcePort)) {
        localPort = c.targetPort ?? '';
        peerId = c.sourceDeviceId ?? '';
        peerPort = c.sourcePort ?? '';
      } else if (c.sourceDeviceId === id && isPowerOutletPort(c.sourcePort) && isPowerInputPort(c.targetPort)) {
        // reversed storage: peer input fed from our outlet — we are supplier, not consumer
        continue;
      } else if (c.targetDeviceId === id && isPowerOutletPort(c.targetPort) && isPowerInputPort(c.sourcePort)) {
        continue;
      } else {
        continue;
      }
      if (!peerId || visited.has(peerId)) continue;
      const meta = deviceNameById.get(peerId);
      upstreamHops.push({
        deviceId: peerId,
        deviceName: meta?.name || peerId.slice(0, 8),
        deviceType: meta?.type,
        viaLocalPort: localPort,
        viaPeerPort: peerPort,
        kind: 'power',
      });
    }

    if (upstreamHops.length === 0) {
      if (path.length) chains.push([...path]);
      return;
    }
    for (const hop of upstreamHops) {
      walk(hop.deviceId, [...path, hop], depth + 1, new Set(visited));
    }
  };

  walk(deviceId, [], 0, new Set());
  return chains;
}

/** Direct network neighbors (bidirectional). */
export function traceNetworkNeighbors(
  deviceId: string,
  connections: Connections,
  deviceNameById: Map<string, { name: string; type?: string }>
): TopologyHop[] {
  const hops: TopologyHop[] = [];
  const seen = new Set<string>();
  for (const c of rowsFor(connections, deviceId)) {
    let localPort = '';
    let peerId = '';
    let peerPort = '';
    if (c.sourceDeviceId === deviceId && isNetworkPort(c.sourcePort) && isNetworkPort(c.targetPort)) {
      localPort = c.sourcePort ?? '';
      peerId = c.targetDeviceId ?? '';
      peerPort = c.targetPort ?? '';
    } else if (c.targetDeviceId === deviceId && isNetworkPort(c.targetPort) && isNetworkPort(c.sourcePort)) {
      localPort = c.targetPort ?? '';
      peerId = c.sourceDeviceId ?? '';
      peerPort = c.sourcePort ?? '';
    } else {
      continue;
    }
    if (!peerId) continue;
    const key = `${peerId}|${localPort}|${peerPort}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const meta = deviceNameById.get(peerId);
    hops.push({
      deviceId: peerId,
      deviceName: meta?.name || peerId.slice(0, 8),
      deviceType: meta?.type,
      viaLocalPort: localPort,
      viaPeerPort: peerPort,
      kind: 'network',
    });
  }
  return hops;
}

/** Index all devices in rooms by id. */
export function buildDeviceNameIndex(rooms: any[]): Map<string, { name: string; type?: string }> {
  const map = new Map<string, { name: string; type?: string }>();
  for (const room of rooms || []) {
    for (const d of room.devices || []) {
      map.set(d.id, { name: d.name, type: d.assetModel?.type });
    }
    for (const rack of room.racks || []) {
      for (const d of rack.devices || []) {
        map.set(d.id, { name: d.name, type: d.assetModel?.type });
      }
    }
  }
  return map;
}

export function findDeviceWithContext(
  rooms: any[],
  deviceId: string | null | undefined
): { room: any; device: any; rack: any | null } | null {
  if (!rooms || !deviceId) return null;
  for (const room of rooms) {
    const floorDev = (room.devices || []).find((d: any) => d.id === deviceId);
    if (floorDev) return { room, device: floorDev, rack: null };

    for (const rack of room.racks || []) {
      const rackDev = (rack.devices || []).find((d: any) => d.id === deviceId);
      if (rackDev) return { room, device: rackDev, rack };
    }
  }
  return null;
}

/** All devices in a room (rack-mounted + freestanding). */
export function listDevicesInRoom(room: any | null | undefined): any[] {
  if (!room) return [];
  const floor = (room.devices || []).map((d: any) => ({
    ...d,
    rackName: null as string | null,
    placement: 'FLOOR' as const,
  }));
  const racked = (room.racks || []).flatMap((rack: any) =>
    (rack.devices || []).map((d: any) => ({
      ...d,
      rackName: rack.name as string,
      placement: 'RACK' as const,
    }))
  );
  return [...floor, ...racked];
}


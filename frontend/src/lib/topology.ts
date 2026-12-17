import { buildGraph, type Edge } from './connectionGraph';

export type TopologyHop = {
  deviceId: string;
  deviceName: string;
  deviceType?: string;
  viaLocalPort: string;
  viaPeerPort: string;
  kind: 'power' | 'network';
};

type Wires = Parameters<typeof buildGraph>[0];
type Network = Wires | ReturnType<typeof buildGraph> | ((id:string)=>Wires);

function edgesFor(source: Network) {
  if (typeof source === 'function') return (id:string) => buildGraph(source(id)).get(id) ?? [];
  const graph = source instanceof Map ? source : buildGraph(source);
  return (id:string) => graph.get(id) ?? [];
}
type Names = ReturnType<typeof buildDeviceNameIndex>;

function hop(edge: Edge, names: Names): TopologyHop {
  const meta = names.get(edge.id);
  return {
    deviceId: edge.id, deviceName: meta?.name || edge.id.slice(0, 8), deviceType: meta?.type,
    viaLocalPort: edge.local, viaPeerPort: edge.peer, kind: edge.kind === 'network' ? 'network' : 'power',
  };
}

// Visit each supply chain independently. A shared ancestor may appear on both
// paths, while a cycle on a single path must terminate.
export function tracePowerUpstream(deviceId: string, cables: Network, names: Names, maxDepth = 8) {
  const edges = edgesFor(cables);
  const chains: TopologyHop[][] = [];
  const visited = new Set<string>();
  function walk(id: string, path: TopologyHop[]) {
    visited.add(id);
    let terminal = true;
    if (path.length < maxDepth) {
      for (const edge of edges(id)) {
        if (edge.kind !== 'feed' || visited.has(edge.id)) continue;
        terminal = false;
        walk(edge.id, [...path, hop(edge, names)]);
      }
    }
    if (terminal && path.length) chains.push(path);
    visited.delete(id);
  }
  walk(deviceId, []);
  return chains;
}

export function traceNetworkNeighbors(deviceId: string, cables: Network, names: Names) {
  const edges = edgesFor(cables);
  const hops = new Map<string, TopologyHop>();
  for (const edge of edges(deviceId)) {
    if (edge.kind === 'network') hops.set(JSON.stringify([edge.id, edge.local, edge.peer]), hop(edge, names));
  }
  return [...hops.values()];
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


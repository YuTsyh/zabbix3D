import { buildGraph, linkKind } from './connectionGraph';
import type { DeviceConnectionRow } from './connectionIndex';

export type Fault = { kind: 'device' | 'cable'; id: string };
export type FaultImpact = 'failed' | 'power' | 'network' | 'uncertain' | 'alternate';
type Graph = ReturnType<typeof buildGraph>;
type Wire = DeviceConnectionRow & Required<Pick<DeviceConnectionRow,
  'id' | 'sourceDeviceId' | 'targetDeviceId' | 'sourcePort' | 'targetPort'>>;

export function isSimulatableCable(row: DeviceConnectionRow): row is Wire {
  const { id, sourceDeviceId, targetDeviceId, sourcePort, targetPort } = row;
  return !!(id && sourceDeviceId && targetDeviceId && sourceDeviceId !== targetDeviceId
    && sourcePort && targetPort && linkKind(sourcePort, targetPort));
}

function reachable(graph: Graph, starts: string[], kind: 'network' | 'load', blocked = new Set<string>()) {
  const queue = starts.filter(id => !blocked.has(id));
  const reached = new Set(queue);
  for (const id of queue) {
    for (const edge of graph.get(id) ?? []) {
      if (edge.kind !== kind || reached.has(edge.id) || blocked.has(edge.id)) continue;
      reached.add(edge.id);
      queue.push(edge.id);
    }
  }
  return reached;
}

function powerLoss(before: Graph, after: Graph, start: string, offline: Set<string>, result: Map<string, FaultImpact>) {
  const sources = [...before.keys()].filter(id => !before.get(id)!.some(edge => edge.kind === 'feed'));
  const supplied = reachable(before, sources, 'load');
  const surviving = reachable(after, sources, 'load', offline);
  for (const id of reachable(before, [start], 'load')) {
    if (offline.has(id)) continue;
    if (!supplied.has(id)) result.set(id, 'uncertain');
    else if (surviving.has(id)) result.set(id, 'alternate');
    else {
      offline.add(id);
      result.set(id, 'power');
    }
  }
}

function survivingLinks(graph: Graph, component: Set<string>, peers: string[], result: Map<string, FaultImpact>) {
  const intact = new Set(peers);
  const visited = new Set<string>();
  for (const id of component) {
    if (intact.has(id) || visited.has(id)) continue;
    const adjacent = new Set<string>();
    for (const lost of reachable(graph, [id], 'network', intact)) {
      visited.add(lost);
      for (const edge of graph.get(lost) ?? []) {
        if (edge.kind === 'network' && intact.has(edge.id)) adjacent.add(edge.id);
      }
    }
    for (const peer of adjacent) {
      if (result.get(peer) !== 'uncertain') result.set(peer, adjacent.size > 1 ? 'alternate' : 'uncertain');
    }
  }
}

function networkLoss(before: Graph, after: Graph, cut: Wire | undefined, offline: Set<string>,
  result: Map<string, FaultImpact>) {
  const seen = new Set<string>();
  for (const start of cut ? [cut.sourceDeviceId] : offline) {
    if (seen.has(start)) continue;
    const component = reachable(before, [start], 'network');
    for (const id of component) seen.add(id);
    const peers = [...component].filter(id => !offline.has(id));
    if (!peers.length) continue;
    if (peers.length === 1 || reachable(after, [peers[0]], 'network', offline).size < peers.length) {
      for (const id of peers) result.set(id, 'network');
    } else if (cut) {
      result.set(cut.sourceDeviceId, 'alternate');
      result.set(cut.targetDeviceId, 'alternate');
    } else survivingLinks(before, component, peers, result);
  }
}

export function simulateFault(cables: readonly DeviceConnectionRow[], fault: Fault): Map<string, FaultImpact> {
  const result = new Map<string, FaultImpact>();
  if (!fault.id) return result;
  const before = buildGraph(cables);
  const offline = new Set<string>();
  let after = before;
  let load = fault.id;
  if (fault.kind === 'cable') {
    const cut = cables.find(row => row.id === fault.id);
    if (!cut || !isSimulatableCable(cut)) return result;
    after = buildGraph(cables.filter(row => row !== cut));
    const kind = linkKind(cut.sourcePort, cut.targetPort);
    if (kind === 'network') {
      networkLoss(before, after, cut, offline, result);
      return result;
    }
    load = kind === 'feed' ? cut.sourceDeviceId : cut.targetDeviceId;
  } else {
    offline.add(fault.id);
    result.set(fault.id, 'failed');
  }
  powerLoss(before, after, load, offline, result);
  networkLoss(before, after, undefined, offline, result);
  return result;
}

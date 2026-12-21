import { isNetworkPort, isPowerInputPort, isPowerOutletPort } from './cableGeometry';

type Cable = { sourceDeviceId?: string; targetDeviceId?: string; sourcePort?: string; targetPort?: string };
export type Edge = { id: string; kind: 'network' | 'feed' | 'load'; local: string; peer: string };
type Graph = Map<string, Edge[]>;

export function linkKind(local: string, peer: string): Edge['kind'] | null {
  if (isNetworkPort(local) && isNetworkPort(peer)) return 'network';
  if (isPowerOutletPort(local) && isPowerInputPort(peer)) return 'load';
  if (isPowerInputPort(local) && isPowerOutletPort(peer)) return 'feed';
  return null;
}

export function buildGraph(cables: readonly Cable[]) {
  const graph: Graph = new Map();
  function add(from: string, id: string, local: string, peer: string) {
    const kind = linkKind(local, peer);
    if (!kind || !id || !from || id === from) return;
    const list = graph.get(from) ?? [];
    list.push({ id, local, peer, kind });
    graph.set(from, list);
  }
  for (const wire of cables) {
    const { sourceDeviceId: a, targetDeviceId: b, sourcePort: local, targetPort: peer } = wire;
    if (!a || !b || !local || !peer) continue;
    add(a, b, local, peer);
    add(b, a, peer, local);
  }
  return graph;
}

// Only structural reachability of recorded cables is known. A second input
// sharing the same upstream source is not an independent path.
function walk(graph: Graph, starts: string[], kind: Edge['kind'], visited = new Set<string>()) {
  const queue = starts.slice();
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i];
    if (visited.has(id)) continue;
    visited.add(id);
    for (const edge of graph.get(id) ?? []) if (edge.kind === kind && !visited.has(edge.id)) queue.push(edge.id);
  }
  return visited;
}

// A power path may continue in its original direction only. Network peers
// are additional starting points in the combined view, never power bridges.
export function traceConnections(graph: Graph, id: string, filter: 'all' | 'network' | 'power') {
  if (filter === 'network') return { follows: (_: string, kind: Edge['kind']) => kind === 'network', sources: [] as string[] };
  const upstream = walk(graph, [id], 'feed');
  const sources = [...upstream].filter(key => key !== id && !graph.get(key)?.some(e => e.kind === 'feed'));
  const peers = filter === 'all' ? walk(graph, [id], 'network') : new Set([id]);
  const feeds = peers.size === 1 ? upstream : walk(graph, [...peers], 'feed');
  const loads = walk(graph, [...peers], 'load');
  function follows(parent: string, kind: Edge['kind']) {
    if (kind === 'network') return filter === 'all' && peers.has(parent);
    return (kind === 'feed' ? feeds : loads).has(parent);
  }
  return { follows, sources };
}

export function impact(graph: Graph, id: string) {
  const downstream = walk(graph, [id], 'load');
  downstream.delete(id);
  const sources = [...graph.keys()].filter(key => !graph.get(key)!.some(e => e.kind === 'feed'));
  const surviving = walk(graph, sources, 'load', new Set([id]));
  const lost = [...downstream].filter(key => !surviving.has(key));
  const alternate = [...downstream].filter(key => surviving.has(key));
  const seen = new Set([id]);
  const segments: string[][] = [];
  for (const edge of graph.get(id) ?? []) {
    if (edge.kind !== 'network' || seen.has(edge.id)) continue;
    const segment = walk(graph, [edge.id], 'network', new Set([id]));
    segment.delete(id);
    for (const key of segment) seen.add(key);
    segments.push([...segment]);
  }
  return { lost, alternate, segments: segments.sort((a,b) => b.length - a.length) };
}

// Direct peers only. A shared network neighbour does not imply traffic direction.
export function sharedPeers(graph:Graph,active:Set<string>){
  const counts=new Map<string,{id:string;kind:Edge['kind'];devices:Set<string>}>();
  for(const device of active)for(const edge of graph.get(device)??[]){
    if(edge.kind==='load')continue;
    const key=edge.kind+'/'+edge.id;
    const group=counts.get(key)??{id:edge.id,kind:edge.kind,devices:new Set<string>()};
    group.devices.add(device);
    counts.set(key,group);
  }
  return [...counts.values()].filter(g=>g.devices.size>=2).sort((a,b)=>b.devices.size-a.devices.size);
}

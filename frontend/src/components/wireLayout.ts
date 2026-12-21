import { traceConnections, type Edge } from '../lib/connectionGraph';

export type Filter = 'all' | 'network' | 'power';
export type WireNode = {
  id: string; x: number; y: number; depth: number; parentY: number; direct: Edge[]; via?: { parent: string; edge: Edge };
};
export type WireLink = { from: WireNode; to: WireNode; network: boolean; lane: number; startSlot: number; endSlot: number };
const column = 300, row = 98;
export const matches = (edge: Edge, filter: Filter) =>
  filter === 'all' || (edge.kind === 'network') === (filter === 'network');

// Sort each end by its opposite card. Parallel cables keep their order on
// both ends and different suppliers never share the same input arrow.
function assignPowerSlots(paths: WireLink[], output: boolean) {
  const terminals = new Map<WireNode, WireLink[]>();
  for (const link of paths) {
    if (link.network) continue;
    const node = output ? link.from : link.to;
    const wires = terminals.get(node) ?? [];
    wires.push(link);
    terminals.set(node, wires);
  }
  const peer = (link: WireLink) => output ? link.to : link.from;
  for (const wires of terminals.values()) {
    if (wires.length < 2) continue;
    wires.sort((a, b) => peer(a).y - peer(b).y || peer(a).x - peer(b).x);
    const spacing = Math.min(.30, .72 / (wires.length - 1));
    wires.forEach((link, i) => {
      link[output ? 'startSlot' : 'endSlot'] = (i - (wires.length - 1) / 2) * spacing;
    });
  }
}

// Breadth-first columns keep the inner rows fixed as the visible radius grows.
// Each device has a single position, including rings and redundant feeds.
export function wireLayout(graph: Map<string, Edge[]>, id: string, filter: Filter, spread = 1) {
  const { follows, sources } = traceConnections(graph, id, filter);
  const center: WireNode = { id, x: 0, y: 0, parentY: 0, depth: 0, direct: [] };
  const nodes = new Map([[id, center]]);
  const degree = new Map<string, number>();
  const networkDegree = (key: string) => {
    if (!degree.has(key)) degree.set(key, graph.get(key)?.filter(edge => edge.kind === 'network').length ?? 0);
    return degree.get(key)!;
  };
  let layer = [center];
  let depth = 0;
  while (layer.length) {
    const sides: WireNode[][] = [[], []];
    // Prefer a switch over a shared power strip as the parent of a server.
    if (filter === 'all') layer.sort((a,b) => networkDegree(b.id) - networkDegree(a.id));
    for (const parent of layer) {
      const links = graph.get(parent.id) ?? [];
      const ordered = parent.depth ? links : [...links].sort((a, b) =>
        Number(a.kind === 'network') - Number(b.kind === 'network') || networkDegree(b.id) - networkDegree(a.id));
      for (const edge of ordered) {
        if (!follows(parent.id, edge.kind)) continue;
        let node = nodes.get(edge.id);
        if (!node) {
          const side = parent.x ? Number(parent.x > 0)
            : edge.kind === 'feed' ? 0 : edge.kind === 'load' ? 1 : Number(sides[0].length > sides[1].length);
          depth = parent.depth + 1;
          node = { id: edge.id, depth, x: (side ? 1 : -1) * depth * column, y: 0, parentY: parent.y, direct: [],
            via: parent.depth ? { parent: parent.id, edge } : undefined };
          sides[side].push(node);
          nodes.set(edge.id, node);
        }
        if (!parent.depth) node.direct.push(edge);
      }
    }
    for (const side of sides) {
      side.sort((a, b) => a.parentY - b.parentY);
      side.forEach((n, i) => { n.y = (i - (side.length - 1) / 2) * row * spread; });
    }
    layer = sides[0].concat(sides[1]);
  }

  const paths: WireLink[] = [];
  const lanes = new Map<string, number>();
  for (const from of nodes.values()) {
    for (const edge of graph.get(from.id) ?? []) {
      // Each physical wire occurs twice. Keep output -> input even if the
      // cable was recorded backwards, and keep all parallel port pairs.
      if (!matches(edge, filter) || edge.kind === 'feed' || (edge.kind === 'network' && from.id > edge.id)) continue;
      const to = nodes.get(edge.id);
      if (!to) continue;
      // The outgoing half is drawn even when the input was traversed first.
      if (edge.kind === 'load' && !follows(from.id, 'load') && !follows(to.id, 'feed')) continue;
      const key = JSON.stringify([from.id, to.id].sort());
      const lane = lanes.get(key) ?? 0;
      lanes.set(key, lane + 1);
      if (from.depth === 1 && to.depth === 1) depth = Math.max(depth, 2);
      paths.push({ from, to, network: edge.kind === 'network', lane, startSlot: 0, endSlot: 0 });
    }
  }
  assignPowerSlots(paths, true);
  assignPowerSlots(paths, false);
  return { nodes: [...nodes.values()], paths, depth, spread, sources };
}

export type MapView = { x: number; y: number; zoom: number; depth: number };
export type MapSize = { width: number; height: number };
type Layout = ReturnType<typeof wireLayout>;

export function fitWires(layout: Layout, size: MapSize, all: boolean): MapView {
  let left = 0, right = 0, y = 0;
  for (const node of layout.nodes) {
    if (!all && node.depth > 1) break;
    left = Math.min(left, node.x);
    right = Math.max(right, node.x);
    y = Math.max(y, Math.abs(node.y));
  }
  // Keep the selected device anchored during exploration. Fit all instead
  // centers the actual extents, especially for one-sided supply chains.
  const width = all ? right - left : 2 * Math.max(-left, right);
  const fit = Math.min(1, (size.width - 24) / (width + (all ? 338 : 238)), (size.height - 32) / (2 * y + 86 * layout.spread));
  const zoom = Math.max(all ? .00001 : Math.min(.72, (size.width - 16) / 838), fit);
  return { x: all ? -(left + right) * zoom / 2 : 0, y: 0, zoom, depth: all ? layout.depth : 1 };
}

// Preserve the world point under the cursor or the pinch centroid. Once
// revealed, outer devices stay available when zooming in to inspect them.
export function zoomWires(view: MapView, factor: number, x: number, y: number, initial: number, maxDepth: number, min: number) {
  const zoom = Math.min(2.4, Math.max(min, view.zoom * factor));
  const ratio = zoom / view.zoom;
  const radius = Math.max(1, Math.floor(Math.pow(initial / zoom, 1.55) + .18));
  return { x: x + (view.x - x) * ratio, y: y + (view.y - y) * ratio, zoom,
    depth: Math.min(maxDepth, Math.max(view.depth, radius, zoom <= min ? maxDepth : 1)) };
}

// A one-column change in x is one hop. Include the near edge of the next
// card before it scrolls into view, even at a fixed zoom or after a resize.
export function wireViewport(view: MapView, width: number, spread: number, maxDepth: number) {
  const z = view.zoom;
  // Continuous sizes through the label thresholds prevent jumps mid-zoom.
  const card = Math.min(300, 258 * z, 182 * z + 44);
  const box = Math.min(100, Math.max(82 * z, Math.min(50, 88 * spread * z)));
  const offset = Math.abs(view.x);
  const reach = (width + card) / 2 + offset + Math.min(24, offset);
  const depth = Math.min(maxDepth, Math.max(view.depth, Math.floor(reach / (column * z))));
  return { card, box, depth };
}

// Use the same easing for position and scale so the anchor does not drift.
export function easeWires(from: MapView, to: MapView, progress: number): MapView {
  if (progress >= 1) return to;
  if (progress <= 0) return from;
  const amount = 1 - (1 - progress) ** 3;
  const blend = (a: number, b: number) => a + (b - a) * amount;
  return { x: blend(from.x, to.x), y: blend(from.y, to.y), zoom: blend(from.zoom, to.zoom), depth: from.depth };
}

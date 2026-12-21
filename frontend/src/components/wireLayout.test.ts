import { expect, test } from 'vitest';
import { buildGraph } from '../lib/connectionGraph';
import { easeWires, wireLayout, wireViewport, fitWires, zoomWires } from './wireLayout';

const wire = (sourceDeviceId: string, targetDeviceId: string, sourcePort = 'Port 1', targetPort = 'Port 2') =>
  ({ sourceDeviceId, targetDeviceId, sourcePort, targetPort });

test('rings, multiple paths and reversed supply keep one node per device and one path per cable', () => {
  const graph = buildGraph([wire('A','B'), wire('B','C'), wire('C','A'),
    wire('A','B','Port 3','Port 4'), wire('B','D','Power Input 1','Outlet 4'), wire('D','E','?', '?')]);
  const map = wireLayout(graph, 'A', 'all');
  expect(map.nodes.map(n => n.id).sort()).toEqual(['A','B','C','D']);
  expect(map.paths).toHaveLength(5);
  expect(map.paths.find(l => !l.network)).toMatchObject({from:{id:'D'}, to:{id:'B'}});
  expect(map.nodes.find(n => n.id === 'B')?.direct).toHaveLength(2);
  expect(wireLayout(graph,'A','network').nodes).toHaveLength(3);
  expect(wireLayout(graph,'A','power').paths).toHaveLength(0);
  expect(wireLayout(graph,'B','power').nodes).toHaveLength(2);
});

test('zoom reveals more hops without losing the world point under the cursor', () => {
  const start = { x: 30, y: -40, zoom: 1, depth: 1 };
  const out = zoomWires(start,.61,165,-150,1,5,.05);
  expect(out.depth).toBe(2);
  expect((165-out.x)/out.zoom).toBeCloseTo(135);
  expect((-150-out.y)/out.zoom).toBeCloseTo(-110);
  const back = zoomWires(out,1/.61,165,-150,1,5,.05);
  expect(back.depth).toBe(2);
  expect(back.x).toBeCloseTo(30);
  expect(back.y).toBeCloseTo(-40);
});

test('fit includes the complete thousand-device component without overlapping slots', () => {
  const graph = buildGraph(Array.from({length:2000}, (_,i) =>
    wire(String(i%1000),String((i+(i<1000 ? 1 : 20))%1000))));
  const map = wireLayout(graph,'500','network');
  expect(map.paths).toHaveLength(2000);
  expect(new Set(map.nodes.map(n => n.x+','+n.y)).size).toBe(1000);
  const view = fitWires(map, {width:340,height:440}, true);
  expect(view.depth).toBeGreaterThan(2);
  expect(map.nodes.every(n => Math.abs(n.x*view.zoom+view.x)<170 && Math.abs(n.y*view.zoom)<220)).toBe(true);
});

const power = (from: string, to: string, outlet = 1, input = 1) =>
  wire(from, to, 'Outlet ' + outlet, 'Power Input ' + input);

test('traces only ancestors and descendants, never siblings, backfeeds or their network peers', () => {
  const graph = buildGraph([
    power('UPS-A', 'strip'), power('UPS-A', 'other', 2), power('strip', 'server'),
    power('strip', 'neighbor', 2), power('UPS-B', 'neighbor', 1, 2), wire('neighbor', 'switch'),
    wire('server', 'branch', 'Power Input 2', 'Outlet 3'), power('UPS-C', 'branch')
  ]);
  for (const filter of ['power', 'all'] as const) {
    const map = wireLayout(graph, 'server', filter);
    expect(map.nodes.map(n => n.id).sort()).toEqual(['UPS-A','UPS-C','branch','server','strip']);
    expect(map.paths).toHaveLength(4);
    expect(map.nodes.every(n => n.x <= 0)).toBe(true);
    expect(map.sources.sort()).toEqual(['UPS-A','UPS-C']);
    const mid = wireLayout(graph,'strip',filter);
    expect(mid.nodes.map(n => n.id).sort()).toEqual(['UPS-A','neighbor','server','strip']);
    expect(mid.paths.every(link => link.from.x < link.to.x)).toBe(true);
    expect(wireLayout(graph, 'UPS-A', filter).nodes.map(n => n.id).sort())
      .toEqual(['UPS-A','neighbor','other','server','strip']);
  }
});

test('a shared upstream is shown once, and parallel outputs occupy different arrow slots', () => {
  const graph = buildGraph([power('UPS','A'), power('UPS','B',2), power('A','host',5), power('A','host',8,2),
    power('B','host',4,3)]);
  const map = wireLayout(graph,'host','power');
  expect(map.sources).toEqual(['UPS']);
  const leads = map.paths.filter(link => link.to.id === 'host');
  expect(leads).toHaveLength(3);
  expect(new Set(leads.map(link => link.endSlot)).size).toBe(3);
  expect(leads[0].startSlot).not.toEqual(leads[1].startSlot);
  expect(map.depth).toBe(2);
});

test('cycles terminate and never invent a supply source', () => {
  const map = wireLayout(buildGraph([power('A','B'),power('B','C'),power('C','A')]),'A','power');
  expect(map.sources).toEqual([]);
  expect(map.paths).toHaveLength(3);
});

test('network peers can expose their supplies without pulling in other consumers', () => {
  const graph = buildGraph([wire('host','switch'),power('strip','switch'),power('strip','printer',2)]);
  const map = wireLayout(graph,'host','all');
  expect(map.nodes.map(n => n.id).sort()).toEqual(['host','strip','switch']);
  expect(map.sources).toEqual([]);
});

test('fit all centers a one-sided supply chain on mobile without moving the initial focus', () => {
  const map = wireLayout(buildGraph([power('UPS','PDU'),power('PDU','Server')]),'Server','power');
  const size = {width: 324, height: 440};
  const view = fitWires(map, size, true);
  expect(fitWires(map, size, false).x).toBe(0);
  expect(view.x).toBeCloseTo(300 * view.zoom);
  expect(view.zoom).toBeGreaterThan(.30);
});

test('panning in either direction reveals approaching columns without a zoom change', () => {
  const start = { x: 0, y: 0, zoom: 1, depth: 1 };
  const depth = (x: number) => wireViewport({ ...start, x }, 900, 1, 4).depth;
  expect(depth(0)).toBe(1);
  expect(depth(28)).toBe(2);
  expect(depth(-28)).toBe(2);
  expect(depth(340)).toBe(3);
  expect(depth(5000)).toBe(4);
  expect(wireViewport(start, 1200, 1, 5).depth).toBe(2);
  expect(wireViewport({ ...start, zoom: .36, x: 80 }, 324, 2.55, 4).depth).toBe(2);
});

test('easing stays anchored throughout the zoom and finishes exactly at the destination', () => {
  const start = { x: 15, y: -30, zoom: 1, depth: 1 };
  const end = zoomWires(start, .61, 175, 65, 1, 5, .05);
  const mid = easeWires(start, end, .5);
  expect(mid.zoom).toBeGreaterThan(end.zoom);
  expect(mid.zoom).toBeLessThan((start.zoom + end.zoom) / 2);
  expect((175 - mid.x) / mid.zoom).toBeCloseTo(160);
  expect((65 - mid.y) / mid.zoom).toBeCloseTo(95);
  expect(easeWires(start, end, 1)).toEqual(end);
  const box = (zoom: number) => wireViewport({ ...start, zoom }, 900, 1, 5);
  expect(Math.abs(box(.8199).card - box(.8201).card)).toBeLessThan(.1);
  expect(Math.abs(box(.8199).box - box(.8201).box)).toBeLessThan(.1);
});

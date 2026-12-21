import { expect, test } from 'vitest';
import { buildGraph } from '../lib/connectionGraph';
import { wireLayout, fitWires, zoomWires } from './wireLayout';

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
  expect(map.nodes.every(n => Math.abs(n.x*view.zoom)<170 && Math.abs(n.y*view.zoom)<220)).toBe(true);
});

import { describe, expect, test } from 'vitest';
import {
  buildCableControlPoints,
  buildDeviceNameIndex,
  cableDisplayColor,
  orderCableLanes,
  roundCableCorners,
  collectCableObstacles,
  computePortLocalOffsetWithTotal,
  deviceHasFreeCompatiblePort,
  findBidirectionalFloorPath,
  findDeviceWithContext,
  listDevicesInRoom,
  parsePortLayout,
  serializePortLayout,
  traceNetworkNeighbors,
  tracePowerUpstream,
  DEFAULT_PORT_LAYOUT,
  PORT_KIND_COLOR,
} from './utils';

describe('port layout helpers', () => {
  test('parsePortLayout falls back to defaults on invalid JSON', () => {
    const layout = parsePortLayout('not-json');
    expect(layout.networkPorts.face).toBe(DEFAULT_PORT_LAYOUT.networkPorts.face);
  });

  test('serializePortLayout is round-trippable', () => {
    const raw = serializePortLayout({
      powerInputs: { face: 'left', rows: 2 },
      powerOutlets: { face: 'rear', rows: 3 },
      networkPorts: { face: 'right', rows: 1 },
    });
    const parsed = parsePortLayout(raw);
    expect(parsed.powerInputs.face).toBe('left');
    expect(parsed.powerOutlets.rows).toBe(3);
    expect(parsed.networkPorts.face).toBe('right');
  });

  test('front network ports sit on +Z face', () => {
    const layout = parsePortLayout({
      powerInputs: { face: 'rear', rows: 1 },
      powerOutlets: { face: 'rear', rows: 1 },
      networkPorts: { face: 'front', rows: 1 },
    });
    const pos = computePortLocalOffsetWithTotal(
      'Port 1',
      { width: 0.6, height: 0.1, depth: 0.8 },
      layout,
      { powerInputs: 0, powerOutlets: 0, networkPorts: 2 }
    );
    expect(pos.z).toBeGreaterThan(0.3);
    expect(pos.color).toBe(PORT_KIND_COLOR.net);
  });

  test('rear power inputs sit on -Z face', () => {
    const layout = parsePortLayout(null);
    const pos = computePortLocalOffsetWithTotal(
      'Power Input 1',
      { width: 0.6, height: 0.1, depth: 0.8 },
      layout,
      { powerInputs: 2, powerOutlets: 0, networkPorts: 0 }
    );
    expect(pos.z).toBeLessThan(-0.3);
    expect(pos.color).toBe(PORT_KIND_COLOR.input);
  });

  test('PDU single-row 12 outlets form a horizontal line (not diagonal)', () => {
    const layout = parsePortLayout({
      powerInputs: { face: 'rear', rows: 1 },
      powerOutlets: { face: 'rear', rows: 1 },
      networkPorts: { face: 'front', rows: 1 },
    });
    const dims = { width: 0.2, height: 1.8, depth: 0.1 };
    const ys = new Set<number>();
    const xs: number[] = [];
    for (let i = 1; i <= 12; i++) {
      const p = computePortLocalOffsetWithTotal(
        `Outlet ${i}`,
        dims,
        layout,
        { powerInputs: 0, powerOutlets: 12, networkPorts: 0 },
        'PDU'
      );
      ys.add(Number(p.y.toFixed(5)));
      xs.push(p.x);
      expect(p.z).toBeLessThan(0);
    }
    expect(ys.size).toBe(1);
    expect(Math.min(...xs)).toBeLessThan(-0.01);
    expect(Math.max(...xs)).toBeGreaterThan(0.01);
  });

  test('explicit 2×6 grid places two horizontal rows of six', () => {
    const layout = parsePortLayout({
      powerInputs: { face: 'rear', rows: 1 },
      powerOutlets: { face: 'rear', rows: 2, cols: 6 },
      networkPorts: { face: 'front', rows: 1 },
    });
    const dims = { width: 0.6, height: 0.4, depth: 0.15 };
    const rowYs = new Map<number, number[]>();
    for (let i = 1; i <= 12; i++) {
      const p = computePortLocalOffsetWithTotal(
        `Outlet ${i}`,
        dims,
        layout,
        { powerInputs: 0, powerOutlets: 12, networkPorts: 0 },
        'PDU'
      );
      const yKey = Number(p.y.toFixed(4));
      if (!rowYs.has(yKey)) rowYs.set(yKey, []);
      rowYs.get(yKey)!.push(p.x);
    }
    expect(rowYs.size).toBe(2);
    for (const xs of rowYs.values()) {
      expect(xs).toHaveLength(6);
    }
  });

  test('PDU vertical column when rows equals total outlets', () => {
    const layout = parsePortLayout({
      powerInputs: { face: 'rear', rows: 1 },
      powerOutlets: { face: 'rear', rows: 12 },
      networkPorts: { face: 'front', rows: 1 },
    });
    const dims = { width: 0.2, height: 1.8, depth: 0.1 };
    const xs = new Set<number>();
    const ys: number[] = [];
    for (let i = 1; i <= 12; i++) {
      const p = computePortLocalOffsetWithTotal(
        `Outlet ${i}`,
        dims,
        layout,
        { powerInputs: 0, powerOutlets: 12, networkPorts: 0 },
        'PDU'
      );
      xs.add(Number(p.x.toFixed(5)));
      ys.push(p.y);
    }
    expect(xs.size).toBe(1);
    expect(Math.min(...ys)).toBeLessThan(Math.max(...ys));
  });

  test('shared-face kinds get separate non-overlapping Y bands', () => {
    const layout = parsePortLayout({
      powerInputs: { face: 'rear', rows: 1 },
      powerOutlets: { face: 'rear', rows: 1 },
      networkPorts: { face: 'rear', rows: 1 },
    });
    const dims = { width: 0.6, height: 1.0, depth: 0.8 };
    const counts = { powerInputs: 2, powerOutlets: 4, networkPorts: 2 };

    const inputY = computePortLocalOffsetWithTotal('Power Input 1', dims, layout, counts).y;
    const outletY = computePortLocalOffsetWithTotal('Outlet 1', dims, layout, counts).y;
    const netY = computePortLocalOffsetWithTotal('Port 1', dims, layout, counts).y;

    // input band above outlet band above net band (top → bottom)
    expect(inputY).toBeGreaterThan(outletY);
    expect(outletY).toBeGreaterThan(netY);

    // Same-kind ports share Y in single-row mode
    const out2 = computePortLocalOffsetWithTotal('Outlet 2', dims, layout, counts);
    expect(out2.y).toBeCloseTo(outletY, 4);
    expect(out2.color).toBe(PORT_KIND_COLOR.outlet);
  });
});

describe('cable routing', () => {
  test('physical ordering is independent of response order and lane groups follow the connector face', () => {
    const port = (id: string, x: number, targetX: number) => ({
      id, start: { x, y: .1, z: 0, outward: { x: 0, z: 1 } }, end: { x: targetX, y: 1, z: 1 },
    });
    const runs = [port('b', .2, 4), port('a', .1, 3), port('c', .3, -1)];
    const sorted = (input: typeof runs) => orderCableLanes(input).map(r => [r.id, r.lane, r.count]).sort();
    expect(sorted(runs)).toEqual([['a', 1, 2], ['b', 0, 2], ['c', 0, 1]]);
    expect(sorted([...runs].reverse())).toEqual(sorted(runs));
  });

  test('a full bank turns into distinct parallel runs within the aisle and stays above ground', () => {
    let previous = 0;
    for (let i = 0; i < 12; i++) {
      const start = { x: 1.2 - i * .09, y: .1, z: 0 };
      const end = { x: 3, y: 1.2, z: .85 };
      const path = buildCableControlPoints(start, end, i, 12, { x: 0, z: 1 }, { x: 0, z: -1 });
      const aisle = path[3].z;
      expect(aisle).toBeGreaterThan(previous);
      expect(aisle).toBeLessThan(.6);
      expect(aisle).toBeCloseTo(path[4].z);
      previous = aisle;
      const samples = roundCableCorners(path);
      expect(samples[0]).toEqual(start);
      expect(samples.at(-1)).toEqual(end);
      expect(samples.every(p => p.y >= 0 && p.z >= 0 && p.z <= .85)).toBe(true);
    }
  });

  test('buildCableControlPoints de-overlaps lanes laterally', () => {
    const a = buildCableControlPoints({ x: 0, y: 1, z: 0 }, { x: 2, y: 1, z: 0 }, 0, 3);
    const b = buildCableControlPoints({ x: 0, y: 1, z: 0 }, { x: 2, y: 1, z: 0 }, 2, 3);
    // Drop / turn pads (index 2–3) should fan on the perpendicular (Z here)
    expect(a[2].z).not.toBeCloseTo(b[2].z, 3);
    expect(a.length).toBeGreaterThanOrEqual(5);
  });

  test('cables exit outward from face before dropping to floor', () => {
    // Source on rear face (outward -Z), high Y as if mid-rack
    const pts = buildCableControlPoints(
      { x: 1, y: 1.2, z: 2 },
      { x: 3, y: 0.4, z: 2 },
      0,
      1,
      { x: 0, z: -1 },
      { x: 0, z: 1 },
      { exitDistance: 0.14 }
    );
    // stub keeps height, moves outward
    expect(pts[1].y).toBeCloseTo(1.2);
    expect(pts[1].z).toBeLessThan(2);
    // drop is on floor and further outward
    expect(pts[2].y).toBeLessThan(0.15);
    expect(pts[2].z).toBeLessThan(pts[1].z);
  });

  test('port exit is strictly outward — no peer-blend loop near chassis', () => {
    const src = { x: 1, y: 1.0, z: 2 };
    const out = { x: 0, z: -1 }; // rear face
    const pts = buildCableControlPoints(
      src,
      { x: 5, y: 0.5, z: 2 },
      0,
      1,
      out,
      { x: 0, z: 1 },
      { exitDistance: 0.14 }
    );
    // First 2 steps from port: outward (-Z)
    expect(pts[1].z - pts[0].z).toBeLessThan(0);
    expect(pts[2].z - pts[1].z).toBeLessThan(0.02);
  });

  test('no reverse foldbacks in control polygon (prevents mid-run loops)', () => {
    const pts = buildCableControlPoints(
      { x: 0, y: 1, z: 0 },
      { x: 4, y: 1, z: 0 },
      0,
      1,
      { x: -1, z: 0 },
      { x: 1, z: 0 },
      { exitDistance: 0.14 }
    );
    for (let i = 1; i < pts.length - 1; i++) {
      const ax = pts[i].x - pts[i - 1].x;
      const az = pts[i].z - pts[i - 1].z;
      const bx = pts[i + 1].x - pts[i].x;
      const bz = pts[i + 1].z - pts[i].z;
      const la = Math.hypot(ax, az) || 1;
      const lb = Math.hypot(bx, bz) || 1;
      const dot = (ax * bx + az * bz) / (la * lb);
      // Both ends must turn sideways before retracing the outward direction.
      expect(dot).toBeGreaterThan(-0.2);
    }
  });

  test('routes around floor obstacles instead of crossing them', () => {
    // Obstacle sits between source (x=0) and target (x=4) on the direct line
    const obstacle = { minX: 1.5, maxX: 2.5, minZ: -0.8, maxZ: 0.8 };
    const pts = buildCableControlPoints(
      { x: 0, y: 1, z: 0 },
      { x: 4, y: 1, z: 0 },
      0,
      1,
      { x: -1, z: 0 },
      { x: 1, z: 0 },
      { obstacles: [obstacle], clearance: 0.1, exitDistance: 0.12 }
    );
    // Low floor points should not sit deep inside the obstacle
    const floorPts = pts.filter((p) => p.y < 0.2);
    for (const p of floorPts) {
      const inside =
        p.x > obstacle.minX + 0.05 &&
        p.x < obstacle.maxX - 0.05 &&
        p.z > obstacle.minZ + 0.05 &&
        p.z < obstacle.maxZ - 0.05;
      expect(inside).toBe(false);
    }
    const maxAbsZ = Math.max(...floorPts.map((p) => Math.abs(p.z)));
    expect(maxAbsZ).toBeGreaterThan(0.25);
  });

  test('rounded paths avoid the interior of an intervening rack even between samples', () => {
    const rack = { minX: 1, maxX: 2, minZ: -.55, maxZ: .55 };
    const controls = buildCableControlPoints(
      { x: 0, y: .1, z: 0 }, { x: 3, y: 1, z: 0 }, 0, 1, { x: 1, z: 0 }, { x: -1, z: 0 },
      { obstacles: [rack] },
    );
    const path = roundCableCorners(controls);
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i];
      for (let k = 0; k <= 50; k++) {
        const x = a.x + (b.x - a.x) * k / 50;
        const z = a.z + (b.z - a.z) * k / 50;
        if (x >= rack.minX && x <= rack.maxX) expect(Math.abs(z)).toBeGreaterThan(.55);
      }
    }
  });

  test('bidirectional floor path meets around a blocking box', () => {
    const obstacle = { minX: 1.4, maxX: 2.6, minZ: -1.0, maxZ: 1.0 };
    const path = findBidirectionalFloorPath(
      { x: 0, z: 0 },
      { x: 4, z: 0 },
      [obstacle],
      { cellSize: 0.25, margin: 1.5 }
    );
    expect(path).not.toBeNull();
    expect(path!.length).toBeGreaterThanOrEqual(2);
    // Should detour off the direct x-axis through the box
    const maxAbsZ = Math.max(...path!.map((p) => Math.abs(p.z)));
    expect(maxAbsZ).toBeGreaterThan(0.9);
    // No waypoint deep inside obstacle
    for (const p of path!) {
      const deep =
        p.x > obstacle.minX + 0.1 &&
        p.x < obstacle.maxX - 0.1 &&
        p.z > obstacle.minZ + 0.1 &&
        p.z < obstacle.maxZ - 0.1;
      expect(deep).toBe(false);
    }
  });

  test('collectCableObstacles builds AABB from racks and floor devices', () => {
    const obs = collectCableObstacles(
      {
        racks: [{ x: 2, y: 3, width: 0.6, depth: 1.0, rotation: 0, devices: [{ id: 'a' }] }],
        devices: [{ id: 'b', x: 5, y: 1, width: 0.8, depth: 0.6 }],
      },
      ['a']
    );
    // Rack with excluded device skipped; floor device kept
    expect(obs).toHaveLength(1);
    expect(obs[0].minX).toBeLessThan(5);
    expect(obs[0].maxX).toBeGreaterThan(5);
  });

  test('cableDisplayColor varies by lane', () => {
    expect(cableDisplayColor(true, 0)).not.toBe(cableDisplayColor(true, 1));
    expect(cableDisplayColor(false, 0)).not.toBe(cableDisplayColor(false, 1));
  });
});

describe('pairing free-port filter', () => {
  const pdu = {
    id: 'pdu-1',
    assetModel: { powerInputs: 1, powerOutlets: 2, networkPorts: 0 },
  };
  const server = {
    id: 'srv-1',
    assetModel: { powerInputs: 2, powerOutlets: 0, networkPorts: 2 },
  };

  test('hides device with no free compatible ports', () => {
    // Both PDU outlets already used
    const conns = [
      { sourceDeviceId: 'pdu-1', sourcePort: 'Outlet 1', targetDeviceId: 'x', targetPort: 'Power Input 1' },
      { sourceDeviceId: 'pdu-1', sourcePort: 'Outlet 2', targetDeviceId: 'y', targetPort: 'Power Input 1' },
    ];
    expect(deviceHasFreeCompatiblePort(pdu, 'INPUT', conns)).toBe(false);
    expect(deviceHasFreeCompatiblePort(server, 'OUTLET', conns)).toBe(true);
  });

  test('NET pairing requires free Port N', () => {
    const conns = [
      { sourceDeviceId: 'srv-1', sourcePort: 'Port 1', targetDeviceId: 'z', targetPort: 'Port 1' },
    ];
    // still has Port 2 free
    expect(deviceHasFreeCompatiblePort(server, 'NET', conns)).toBe(true);
    const full = [
      ...conns,
      { sourceDeviceId: 'a', sourcePort: 'Port 1', targetDeviceId: 'srv-1', targetPort: 'Port 2' },
    ];
    expect(deviceHasFreeCompatiblePort(server, 'NET', full)).toBe(false);
  });
});

describe('device lookup', () => {
  const rooms = [
    {
      id: 'r1',
      name: 'Room',
      devices: [{ id: 'floor-1', name: 'UPS', rackId: null, x: 1, y: 2 }],
      racks: [
        {
          id: 'rack-1',
          name: 'R1',
          devices: [{ id: 'rack-dev', name: 'Server', rackId: 'rack-1', uPosition: 5 }],
        },
      ],
    },
  ];

  test('finds freestanding and rack devices', () => {
    expect(findDeviceWithContext(rooms, 'floor-1')?.device.name).toBe('UPS');
    expect(findDeviceWithContext(rooms, 'rack-dev')?.rack?.name).toBe('R1');
  });

  test('listDevicesInRoom includes both placements', () => {
    const list = listDevicesInRoom(rooms[0]);
    expect(list).toHaveLength(2);
    expect(list.some(d => d.placement === 'FLOOR')).toBe(true);
    expect(list.some(d => d.placement === 'RACK')).toBe(true);
  });
});

describe('upstream topology', () => {
  const index = new Map([
    ['srv', { name: 'Server', type: 'SERVER' }],
    ['pdu', { name: 'PDU-1', type: 'PDU' }],
    ['ups', { name: 'UPS-A', type: 'UPS' }],
    ['sw', { name: 'SW-Core', type: 'SWITCH' }],
  ]);

  const conns = [
    {
      sourceDeviceId: 'pdu',
      sourcePort: 'Outlet 1',
      targetDeviceId: 'srv',
      targetPort: 'Power Input 1',
    },
    {
      sourceDeviceId: 'ups',
      sourcePort: 'Outlet 2',
      targetDeviceId: 'pdu',
      targetPort: 'Power Input 1',
    },
    {
      sourceDeviceId: 'srv',
      sourcePort: 'Port 1',
      targetDeviceId: 'sw',
      targetPort: 'Port 10',
    },
  ];

  test('traces power Server ← PDU ← UPS', () => {
    const chains = tracePowerUpstream('srv', conns, index);
    expect(chains.length).toBeGreaterThanOrEqual(1);
    const longest = chains.reduce((a, b) => (a.length >= b.length ? a : b), []);
    expect(longest.map(h => h.deviceName)).toEqual(['PDU-1', 'UPS-A']);
  });

  test('lists network neighbors', () => {
    const hops = traceNetworkNeighbors('srv', conns, index);
    expect(hops).toHaveLength(1);
    expect(hops[0].deviceName).toBe('SW-Core');
    expect(hops[0].viaLocalPort).toBe('Port 1');
  });

  test('buildDeviceNameIndex covers floor and rack', () => {
    const map = buildDeviceNameIndex([
      {
        devices: [{ id: 'a', name: 'A', assetModel: { type: 'UPS' } }],
        racks: [{ devices: [{ id: 'b', name: 'B', assetModel: { type: 'SERVER' } }] }],
      },
    ]);
    expect(map.get('a')?.type).toBe('UPS');
    expect(map.get('b')?.name).toBe('B');
  });
});

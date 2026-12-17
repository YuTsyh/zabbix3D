import { Matrix4, Vector3 } from 'three';
import { plugMatrices } from '../components/scene/SocketPanel';
import { expect, test } from 'vitest';
import { deviceDimensions, devicePort, hasDuplexFace, occupiedPorts, socketCenter, worldPort } from './devicePorts';
import { buildCableControlPoints } from './cableGeometry';
import type { DeviceData } from '../components/Device3D';

const bank: DeviceData = {
  id: 'bank', name: 'Duplex', uPosition: null, x: 1.5, y: 2, z: .21,
  zabbixHostId: null, zabbixHostName: null, assetModel: {
    type: 'PDU', glbPath: null, name: 'Strip', heightU: 1, width: 1.48, depth: .3, height: .2,
    powerOutlets: 12, powerInputs: 1, networkPorts: 0,
    portLayout: JSON.stringify({ powerOutlets: { face: 'front', rows: 1 } }),
  },
};

test('front outlets run left to right in six pairs with a separate rear input', () => {
  const { width, height } = deviceDimensions(bank);
  let previous = -width / 2;
  for (let i = 1; i <= 12; i += 2) {
    const left = devicePort(bank, 'Outlet ' + i);
    const right = devicePort(bank, 'Outlet ' + (i + 1));
    expect(left.duplex && right.duplex).toBe(true);
    expect(left.x).toBeGreaterThan(previous);
    expect(right.x).toBeGreaterThan(left.x);
    expect(right.x).toBeLessThan(width / 2);
    expect(right.x - left.x).toBeLessThan(left.x - previous);
    expect(left.y).toBeCloseTo(height / 2);
    expect(right.y).toBeCloseTo(left.y);
    expect(left.bend).toBeLessThan(0);
    expect(right.bend).toBe(-left.bend);
    previous = right.x;
  }
  expect(devicePort(bank, 'Power Input 1')).toMatchObject({ face: 'rear', duplex: false, bend: 0 });
});

test('preserves vertical and rear layouts, non-strip devices and custom models', () => {
  const m = bank.assetModel;
  for (const changes of [{ type: 'UPS' }, { powerOutlets: 8 }, { glbPath: 'custom.glb' },
    { portLayout: JSON.stringify({ powerOutlets: { face: 'front', rows: 12 } }) },
    { portLayout: JSON.stringify({ powerOutlets: { face: 'rear', rows: 1 } }) }]) {
    expect(hasDuplexFace({ ...m, ...changes })).toBe(false);
  }
});

test('rotation and height offsets preserve the exact endpoints of a cable', () => {
  const a = { ...bank, width: 1.8, height: .24 };
  const p = devicePort(a, 'Outlet 3');
  const start = worldPort(a, 'Outlet 3', { x: 2, y: 3, z: .21, rotation: 90 });
  expect(start.x).toBeCloseTo(2 + p.z);
  expect(start.z).toBeCloseTo(3 - p.x);
  expect(start.y).toBeCloseTo(.21 + p.y);
  const end = { x: 5, y: 1.1, z: 3.5 };
  const path = buildCableControlPoints(start, end, 0, 1, start.outward, { x: -1, z: 0 }, { sourceBend: start.bend });
  expect(path[0]).toEqual({ x: start.x, y: start.y, z: start.z });
  expect(path.at(-1)).toEqual(end);
  expect(path[1].x).toBeGreaterThan(start.x);
  expect(path[1].z).toBeCloseTo(start.z);
  expect(path[2].z).toBeGreaterThan(start.z);
});

test('occupied ports include both ends once without requiring selection', () => {
  const link = { sourceDeviceId: 'bank', sourcePort: 'Outlet 5', targetDeviceId: 'd', targetPort: 'Power Input 1' };
  const used = occupiedPorts([link, link, { sourceDeviceId: 'missing' }]);
  expect(used.get('bank')).toEqual(new Set(['Outlet 5']));
  expect(used.get('d')).toEqual(new Set(['Power Input 1']));
  expect(used.has('missing')).toBe(false);
  expect(occupiedPorts([]).size).toBe(0);
});

test('both legacy layouts anchor each lead at the centre of its painted socket', () => {
  for (const rows of [1, 2]) {
    const portLayout = JSON.stringify({ powerOutlets: { face: 'front', rows, cols: 12 / rows } });
    const d = { ...bank, width: 1.8, height: .25, assetModel: { ...bank.assetModel, portLayout } };
    for (let i = 1; i <= 12; i++) {
      const p = devicePort(d, 'Outlet ' + i);
      expect(p.duplex).toBe(true);
      expect(p.x / d.width + .5).toBeCloseTo(socketCenter(i).u);
      expect(1 - p.y / d.height).toBeCloseTo(socketCenter(i).v);
    }
  }
});

test('instanced markers follow chassis rotation and elevation at every physical socket', () => {
  for (const uPosition of [null, 1, 17]) {
    const device = {...bank, uPosition};
    const {height} = deviceDimensions(device);
    const base = ((uPosition ?? 1) - 1) * .05;
    for (let rotation = 0; rotation < 360; rotation += 15) {
      const origin = {x: 1.3, y: 2.4, z: .22, rotation};
      const chassis = new Matrix4().makeRotationY(rotation * Math.PI / 180)
        .setPosition(origin.x, origin.z + base + height / 2, origin.y);
      for (const name of ['Outlet 1', 'Outlet 12', 'Power Input 1']) {
        const {body, ring} = plugMatrices(device, name);
        const end = worldPort(device, name, origin);
        const point = new Vector3(end.x, end.y, end.z);
        const normal = new Vector3(end.outward.x, 0, end.outward.z);
        const tip = new Vector3(0,.5,0).applyMatrix4(body).applyMatrix4(chassis);
        const collar = new Vector3().applyMatrix4(ring).applyMatrix4(chassis);
        expect(tip.distanceTo(point)).toBeLessThan(1e-9);
        expect(collar.distanceTo(point.addScaledVector(normal,.0005))).toBeLessThan(1e-9);
      }
    }
  }
});

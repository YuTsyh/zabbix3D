import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dashboardFeed } from './dashboardFeed.js';

test('only the selected device carries item data, once per host, and status changes do not invalidate geometry', () => {
  const readings = { cpu: 11, items: [{ key: 'cpu' }], interfaces: [{ label: 'eth0' }] };
  const device = { id: 'a', status: 'OK', name: 'Source', metrics: {
    ...readings, linkedHosts: [{ hostId: '1', metrics: readings }], virtualMachines: [],
  } };
  const rooms = [{ devices: [device], racks: [] }];
  const initial = dashboardFeed(rooms);
  assert.equal(JSON.stringify(initial).includes('"items":'), false);
  assert.equal(JSON.stringify(initial).includes('"interfaces":'), false);
  device.status = 'WARNING';
  const selected = dashboardFeed(rooms, 'a');
  assert.equal(selected.layoutVersion, initial.layoutVersion);
  assert.equal(selected.telemetry[0].status, 'WARNING');
  assert.equal(JSON.stringify(selected).match(/"items":/g)?.length, 1);
  device.name = 'Updated';
  assert.notEqual(dashboardFeed(rooms).layoutVersion, initial.layoutVersion);
});

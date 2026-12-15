import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enrichDeviceWithStatus } from './metrics.js';

test('same event text on two VMs keeps both sources and deduplicates repeated rows on each', () => {
  const alarm = { name: 'High load', clock: 100, severity: 4 };
  const devices = new Map(['2', '3'].map(hostId => [hostId, {
    hostId, status: 'CRITICAL', metrics: JSON.stringify({ problems: [alarm, alarm] }),
  }]));
  const { metrics } = enrichDeviceWithStatus({ zabbixHostId: '1,2,3', zabbixHostName: 'main;;db;;web' }, devices);
  assert.deepEqual(metrics.problems.map((p: { _hostName: string }) => p._hostName), ['db', 'web']);
});

test('a single host keeps commas in its visible name', () => {
  const device = { zabbixHostId: '1', zabbixHostName: 'Storage, zone 1' };
  assert.equal(enrichDeviceWithStatus(device, new Map()).metrics.linkedHosts[0].hostName, 'Storage, zone 1');
});

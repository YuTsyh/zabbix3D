import { test } from 'node:test';
import assert from 'node:assert/strict';
import { networkTotals, sumTraffic } from './networkTotals.js';
import { ZabbixClient } from './zabbix.js';
import { demoMetrics } from './demoTelemetry.js';

function port(label: string) {
  return { label, netIn: { key: label + '.in', units: 'Bps', value: 3 },
    netOut: { key: label + '.out', units: 'Kbps', value: 2 } };
}

test('separates directions, converts byte units and excludes recognized secondary counters', () => {
  const first = port('eth1/0/1'), next = port('eth1/0/2');
  assert.equal(networkTotals([first]), undefined);
  const selection = networkTotals([first, next, first, ...['Vlan99','eth1.3','lo','Port-channel1','bond0','br0'].map(port)]);
  assert.deepEqual(selection?.total, { netIn: 48, netOut: 4000, ports: 2, inbound: 2, outbound: 2 });
  assert.equal(selection?.counters.length, 4);
  assert.equal(networkTotals([first, { label: 'port2', netOut: next.netOut }])?.total.inbound, 1);
});

test('custom sources keep their own adapter instead of the default total', () => {
  const demo = demoMetrics('demo:switch-b', {});
  assert.ok('networkTotal' in demo);
  assert.equal(demo.networkTotal?.ports, 2);
  const explicit = demoMetrics('demo:switch-b', { sourceRules: { netIn: { key: 'net.if.in[eth1]', mode: 'raw' } } });
  assert.ok('networkTotal' in explicit);
  assert.equal(explicit.networkTotal, undefined);
});

test('averages per counter before summing; missing directions are not synthetic zeroes', () => {
  const counters = new Map(networkTotals([port('a'), port('b')])!.counters.map(c => [c.key,c]));
  const result = sumTraffic(counters, [
    { itemid: 'a.in', clock: 50, value: 3 }, { itemid: 'a.in', clock: 70, value: 5 },
    { itemid: 'b.in', clock: 122, value: 9 }, { itemid: 'a.out', clock: 400, value: 2 },
    { itemid: 'other', clock: 100, value: 99 },
  ], 300);
  assert.deepEqual(result.incoming, [[0, 104]]);
  assert.deepEqual(result.outgoing, [[300, 2000]]);
  assert.ok(result.truncated);
});

test('32 interfaces use three requests and never include unrelated host data', async t => {
  const ports = Array.from({ length: 32 }, (_, i) => port('eth1/0/' + i));
  const keys = networkTotals(ports)!.counters.map(c => c.key);
  const current = 1735700400;
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (_: string, init: RequestInit) => {
    const { method, params } = JSON.parse(String(init.body));
    calls.push(method);
    const result = method === 'item.get' ? [...keys.map((key_, i) =>
      ({ key_, itemid: String(i + 1), value_type: '3', hostid: '5' })),
      { key_: keys[0], itemid: '999', hostid: '8', value_type: '3' }]
      : params.itemids.map((itemid: string) => method === 'trend.get'
        ? { itemid, clock: current - 3600, num: '10', value_avg: '2' }
        : { itemid, clock: current, value: '1' });
    if (params.itemids) {
      assert.equal(params.itemids.length, 64);
      assert.ok(!params.itemids.includes('999'));
    }
    return new Response(JSON.stringify({ result }), { headers: { date: new Date((current + 600) * 1000).toUTCString() } });
  });
  const client = new ZabbixClient({ url: 'https://monitor.example.invalid/', token: 'test' });
  const data = await client.networkHistory('5', ports, 24);
  assert.deepEqual(calls, ['item.get','trend.get','history.get']);
  assert.deepEqual(data?.incoming, [[current - 3600, 512], [current, 256]]);
  assert.deepEqual(data?.outgoing, [[current - 3600, 64000], [current, 32000]]);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resourceForecast } from './resourceForecast.js';
import { ZabbixClient } from './zabbix.js';

const now = Date.parse('2026-03-12T16:00:00Z');
const hour = 3600;
const cpu = { key: 'cpu.util', mode: 'percent', units: '%' };
const memory = { key: 'memory.free', mode: 'inverse', units: '%' };
const disk = { key: 'disk.used', mode: 'raw', units: '%' };
function request(sources: object, hostId = '42', age = 0) {
  const row = {
    hostId, status: 'OK', updatedAt: new Date(now - age),
    metrics: JSON.stringify({ cpu: 70, memory: 80, disk: 90, hostName: 'private.example.invalid', sources }),
  };
  return { device: { zabbixHostId: hostId }, slot: 1, cache: new Map([[hostId, row]]), now, intervalSec: 30 };
}

function series(sample: (hoursAgo: number) => number, n = 168) {
  return Array.from({ length: n }, (_, i) => [now / 1000 - i * hour, sample(i)]);
}

async function project(points: number[][], truncated = false) {
  const client = { history: async () => ({ points, count: points.length, truncated }) };
  const [result] = await resourceForecast({ ...request({ cpu }), client });
  return result;
}

test('a single linked VM forecasts utilization from its own weekly readings and discloses no identifiers', async () => {
  const calls: unknown[][] = [];
  const client = {
    async history(host: string, key: string, hours: number) {
      calls.push([host, key, hours]);
      const points = series(i => key === cpu.key ? 65 - i / 4 : key === memory.key ? 20 + i / 4 : 90 - i / 4);
      return { points, count: points.length, truncated: false };
    },
  };
  const result = await resourceForecast({
    ...request({ cpu, memory, disk }), device: { zabbixHostId: '8，42' }, slot: 2, client,
  });
  assert.deepEqual(calls.sort(), [['42', cpu.key, 168], ['42', disk.key, 168], ['42', memory.key, 168]]);
  assert.deepEqual(result.map(r => [r.metric, r.samples, r.current, r.slopePerDay, r.criticalHours, r.fullHours]), [
    ['cpu', 168, 65, 6, 120, null], ['memory', 168, 80, 6, 60, null], ['disk', 168, 90, 6, 20, 40],
  ]);
  assert.ok(result.every(r => r.quality === 'ready' && !r.demo && !r.anomaly && r.observedAt === now));
  assert.doesNotMatch(JSON.stringify(result), /private\.example|cpu\.util|memory\.free|disk\.used|hostId/);
});

test('one prior spike does not skew a linear trend and a sudden jump is an anomaly, not future growth', async () => {
  const steady = await project(series(i => i === 20 ? 100 : 80 - i / 8));
  assert.equal(steady.criticalHours, 120);
  assert.equal(steady.baseline, 80);
  const spike = await project(series(i => i ? 30 : 88));
  assert.equal(spike.anomaly, true);
  assert.equal(spike.baseline, 30);
  assert.equal(spike.quality, 'noisy');
  assert.equal(spike.criticalHours, null);
});

test('flat, falling, oscillating and slow trends cannot promise an exhaustion date', async () => {
  for (const points of [series(() => 0), series(i => 56 + i / 8), series(i => 55 - i / 24)]) {
    const result = await project(points);
    assert.equal(result.quality, 'ready');
    assert.equal(result.criticalHours, null);
  }
  const volatile = await project(series(i => i % 2 ? 90 : 10));
  assert.equal(volatile.quality, 'noisy');
  assert.equal(volatile.criticalHours, null);
});

test('observations respect UTC hour, deduplication, valid percentages, freshness and coverage', async () => {
  const readings = series(i => 90 - i / 4);
  const sparse = await project([...readings.slice(0, 47), [now / 1000, 80], [now / 1000 + hour, 100],
    [now / 1000 - 47 * hour, 101], [now / 1000 - 48 * hour, -1], [now / 1000 - 49 * hour, NaN]]);
  assert.equal(sparse.samples, 47);
  assert.equal(sparse.current, 85);
  assert.equal(sparse.quality, 'sparse');
  assert.equal(sparse.criticalHours, null);
  const stale = await project(readings.slice(3));
  assert.equal(stale.quality, 'stale');
  assert.equal(stale.current, null);
  assert.equal(stale.criticalHours, null);
  for (const incomplete of [readings.filter((_, i) => i < 30 || i > 33), readings.filter((_, i) => i % 3)]) {
    const result = await project(incomplete);
    assert.equal(result.quality, 'gap');
    assert.equal(result.criticalHours, null);
  }
  assert.equal((await project(readings, true)).quality, 'gap');
});

test('stale bindings, missing hosts and ambiguous units never query the upstream', async () => {
  let calls = 0;
  const client = { history: async () => { calls++; return null; } };
  const input = request({ cpu: { ...cpu, units: 'Hz' }, memory: { ...memory, mode: 'available', total: 100 },
    disk: { ...disk, units: '' } });
  const unsupported = await resourceForecast({ ...input, client });
  assert.ok(unsupported.every(r => r.quality === 'unsupported'));
  const stale = await resourceForecast({ ...request({ cpu }, '42', 90001), client });
  assert.ok(stale.every(r => r.quality === 'stale'));
  assert.ok((await resourceForecast({ ...input, slot: 2, client })).every(r => r.quality === 'missing'));
  assert.ok((await resourceForecast(request({ cpu }))).every(r => r.quality === 'unavailable'));
  assert.equal(calls, 0);
});

test('history timeouts and failed fields leave independent readings available', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const client = {
    async history(_host: string, key: string) {
      if (key === cpu.key) return new Promise<never>(() => {});
      if (key === memory.key) throw Error('unavailable');
      return { points: series(() => 100), count: 168, truncated: false };
    },
  };
  const pending = resourceForecast({ ...request({ cpu, memory, disk }), client });
  t.mock.timers.tick(7000);
  const result = await pending;
  assert.deepEqual(result.map(r => r.quality), ['unavailable', 'unavailable', 'ready']);
  assert.equal(result[2].criticalHours, 0);
  assert.equal(result[2].fullHours, 0);
});

test('Demo Lab uses labeled sample history without live calls', async () => {
  let calls = 0;
  const client = { history: async () => { calls++; return null; } };
  const result = await resourceForecast({ ...request({}, 'demo:storage-b'), client });
  assert.equal(calls, 0);
  assert.ok(result.every(r => r.demo && r.samples === 168));
  assert.equal(result[2].criticalHours, 0);
});

test('weekly Zabbix history rejects a different item owner before reading usage', async t => {
  const methods: string[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    methods.push(JSON.parse(String(init.body)).method);
    return Response.json({ result: [{ hostid: '41', itemid: '12', key_: cpu.key, value_type: '0' }] });
  });
  const client = new ZabbixClient({ url: 'https://monitor.example.invalid/', token: 'test' });
  const [result] = await resourceForecast({ ...request({ cpu }), client });
  assert.equal(result.quality, 'missing');
  assert.deepEqual(methods, ['item.get']);
});

test('Zabbix trend averages and a partial current hour lead to a disk exhaustion estimate', async t => {
  const clock = now / 1000;
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const { method, params } = JSON.parse(String(init.body));
    const result = method === 'item.get' && params.hostids[0] === '42' && params.filter.key_ === disk.key
      ? [{ hostid: '42', itemid: '100', key_: disk.key, value_type: '0' }]
      : method === 'trend.get' && params.itemids[0] === '100'
        ? Array.from({ length: 167 }, (_, i) => ({
          clock: clock - (i + 1) * hour, value_avg: 90 - (i + 1) / 8, num: 60, itemid: '100',
        }))
        : method === 'history.get' && params.itemids[0] === '100'
          ? [{ clock, value: 89 }, { clock: clock + 900, value: 91 }]
          : [];
    return Response.json({ result }, { headers: { date: new Date(now + 900000).toUTCString() } });
  });
  const client = new ZabbixClient({ url: 'https://monitor.example.invalid/', token: 'test' });
  const result = await resourceForecast({ ...request({ disk }, '42', -900000), now: now + 900000, client });
  assert.equal(result[2].samples, 168);
  assert.equal(result[2].current, 90);
  assert.equal(result[2].observedAt, now);
  assert.equal(result[2].criticalHours, 40);
  assert.equal(result[2].fullHours, 80);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hostSummary } from './hostSummary.js';
import { demoMetrics, demoHistory, demoDirectory } from './demoTelemetry.js';

test('demo hosts have unique addresses, groups and tags, and no live IDs', () => {
  assert.equal(demoDirectory.length, 18);
  assert.equal(new Set(demoDirectory.map(h => h.interfaces[0].ip)).size, 18);
  assert.equal(new Set(demoDirectory.map(h => h.hostgroups[0].name)).size, 4);
  assert.ok(demoDirectory.every(h => h.hostid.startsWith('demo:') && h.tags.length === 3));
  assert.equal(demoHistory('10001','system.cpu.util',1), null);
  assert.equal(demoHistory('demo:api-a','unavailable',24), null);
});
test('sample metrics agree with history, preserve severity and never mutate stored values', () => {
  const now = 1800000000;
  const source = { problems: [{ name: 'low disk', severity: 4 }] };
  const result = demoMetrics('demo:storage-b', source, now);
  assert.ok('items' in result);
  assert.equal(source.problems.length, 1);
  assert.equal(result.problems.length, 2);
  assert.ok(result.disk > 90);
  for (const item of result.items) for (const hours of [1,24,168]) {
    const history = demoHistory('demo:storage-b', item.key, hours, now)!;
    assert.equal(history.points[0][0], now - hours * 3600);
    assert.deepEqual(history.points.at(-1), [now, Number(item.value)]);
    if (item.units === 'B') assert.ok(history.points.every(p => p[1] === Number(item.value)));
    else assert.ok(history.points.some(p => p[1] !== Number(item.value)));
  }
});

test('custom selection of one network direction follows its own peer on a VM', () => {
  const sample = demoMetrics('demo:demo-web', { sourceRules: { netIn: { key: 'net.if.in[eth1]', mode: 'raw' } } });
  assert.ok('items' in sample);
  assert.equal(sample.sources.netOut?.key, 'net.if.out[eth1]');
  assert.equal(sample.interfaces?.length, 2);
});

test('an unmapped custom network counter remains selectable without inheriting another NIC', () => {
  const rows = ['net.if.in[eth0]', 'net.if.out[eth0]', 'special.rx', 'special.tx'].map(key_ => ({
    key_, name: key_, lastvalue: '10', units: 'bps', value_type: '3',
  }));
  const netIn = { key: 'special.rx', mode: 'raw' } as const;
  const single = hostSummary(rows, { cpu: '', memory: '', disk: '' }, { netIn });
  assert.equal(single.netOut, null);
  assert.equal(single.sources.netOut, undefined);
  assert.equal(single.interfaces?.length, 2);
  const both = hostSummary(rows, { cpu: '', memory: '', disk: '' }, { netIn, netOut: { key: 'special.tx', mode: 'raw' } });
  assert.equal(both.interfaces?.[0].netOut?.key, 'special.tx');
  assert.equal(both.interfaces?.[1].netOut?.key, 'net.if.out[eth0]');
});

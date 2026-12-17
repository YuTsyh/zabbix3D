import { test } from 'node:test';
import assert from 'node:assert';
import { usageReading, parseZabbixItemsToMetrics, sanitizeMetricPercent } from './parseZabbixMetrics.js';

test('parses classic Linux keys', () => {
  const m = parseZabbixItemsToMetrics([
    { key_: 'system.cpu.util', lastvalue: '12.5', units: '%' },
    { key_: 'vm.memory.size[pused]', lastvalue: '45', units: '%' },
    { key_: 'vfs.fs.size[/,pused]', lastvalue: '30', units: '%' },
    { key_: 'net.if.in[eth0]', lastvalue: '1000' },
    { key_: 'net.if.out[eth0]', lastvalue: '2000' },
  ]);
  assert.strictEqual(m.cpu, 12.5);
  assert.strictEqual(m.memory, 45);
  assert.strictEqual(m.disk, 30);
  assert.strictEqual(m.netIn, 1000);
  assert.strictEqual(m.netOut, 2000);
});

test('parses memory from used/total bytes', () => {
  const m = parseZabbixItemsToMetrics([
    { key_: 'vm.memory.size[used]', lastvalue: '4000', units: 'B' },
    { key_: 'vm.memory.size[total]', lastvalue: '8000', units: 'B' },
  ]);
  assert.ok(m.memory != null && Math.abs(m.memory - 50) < 0.01);
});

test('parses pavailable as inverse memory util', () => {
  const m = parseZabbixItemsToMetrics([
    { key_: 'vm.memory.size[pavailable]', lastvalue: '40', units: '%' },
  ]);
  assert.strictEqual(m.memory, 60);
});

test('pused wins over pavailable when both present', () => {
  const m = parseZabbixItemsToMetrics([
    { key_: 'vm.memory.size[pavailable]', lastvalue: '8.26', units: '%' },
    { key_: 'vm.memory.size[pused]', lastvalue: '91.74', units: '%' },
  ]);
  assert.ok(m.memory != null && Math.abs(m.memory - 91.74) < 0.01);
});

test('pavailable only still inverts (used bar)', () => {
  const m = parseZabbixItemsToMetrics([
    { key_: 'vm.memory.size[pavailable]', lastvalue: '8.26', units: '%' },
  ]);
  assert.ok(m.memory != null && Math.abs(m.memory - 91.74) < 0.01);
});

test('does not treat available memory name as used %', () => {
  const m = parseZabbixItemsToMetrics([
    { key_: 'custom.mem', name: 'Available memory in %', lastvalue: '8.26', units: '%' },
  ]);
  assert.ok(m.memory != null && Math.abs(m.memory - 91.74) < 0.01);
});

test('parses Windows-style CPU name', () => {
  const m = parseZabbixItemsToMetrics([
    { key_: 'perf_counter[\\Processor(_Total)\\% Processor Time]', lastvalue: '22', units: '%' },
  ]);
  assert.strictEqual(m.cpu, 22);
});

test('does not treat VMware CPU usage Hz as percent', () => {
  const m = parseZabbixItemsToMetrics([
    {
      key_: 'vmware.hv.cpu.usage[{$URL},{HOST.HOST}]',
      name: 'CPU usage',
      lastvalue: '1039000000',
      units: 'Hz',
    },
  ]);
  assert.ok(m.cpu == null || m.cpu <= 100.5);
  assert.notStrictEqual(m.cpu, 1039000000);
});

test('prefers cpu util percent over VMware Hz', () => {
  const m = parseZabbixItemsToMetrics([
    {
      key_: 'vmware.hv.cpu.usage[{$URL},{HOST.HOST}]',
      name: 'CPU usage',
      lastvalue: '1039000000',
      units: 'Hz',
    },
    {
      key_: 'vmware.hv.cpu.usage.perf[{$URL},{HOST.HOST}]',
      name: 'CPU usage in percent',
      lastvalue: '5.2',
      units: '%',
    },
  ]);
  assert.ok(m.cpu != null && Math.abs(m.cpu - 5.2) < 0.01);
});

test('low CPU percent with units % is not treated as fraction (Landesk case)', () => {
  // Regression: asPercent(1.4) used to become 140 → clamp drop → bar 0 while item list shows 1.4%
  const m = parseZabbixItemsToMetrics([
    { key_: 'system.cpu.util', name: 'CPU utilization', lastvalue: '1.4', units: '%' },
    { key_: 'vm.memory.util', name: 'Memory utilization', lastvalue: '50.8', units: '%' },
    { key_: 'vfs.fs.size[C:,pused]', name: 'C: Space utilization', lastvalue: '52.1', units: '%' },
  ]);
  assert.ok(m.cpu != null && Math.abs(m.cpu - 1.4) < 0.01, `cpu=${m.cpu}`);
  assert.ok(m.memory != null && Math.abs(m.memory - 50.8) < 0.01);
  assert.ok(m.disk != null && Math.abs(m.disk - 52.1) < 0.01);
});

test('unitless value in (0,1] still treated as fraction', () => {
  const m = parseZabbixItemsToMetrics([
    { key_: 'system.cpu.util', name: 'CPU utilization', lastvalue: '0.25' },
  ]);
  assert.ok(m.cpu != null && Math.abs(m.cpu - 25) < 0.01, `cpu=${m.cpu}`);
});

test('system.cpu.util still works without units field', () => {
  const m = parseZabbixItemsToMetrics([
    { key_: 'system.cpu.util[,avg1]', lastvalue: '12.5' },
    {
      key_: 'vmware.hv.cpu.usage[x,y]',
      name: 'CPU usage',
      lastvalue: '1039000000',
      units: 'Hz',
    },
  ]);
  assert.strictEqual(m.cpu, 12.5);
});

test('Node B memory used/total bytes', () => {
  const m = parseZabbixItemsToMetrics([
    { key_: 'vmware.hv.memory.used[{$URL},{HOST.HOST}]', lastvalue: '11360000000', units: 'B' },
    { key_: 'vmware.hv.memory.size[{$URL},{HOST.HOST}]', lastvalue: '100000000000', units: 'B' },
  ]);
  assert.ok(m.memory != null && Math.abs(m.memory - 11.36) < 0.1);
});

test('units % alone with CPU utilization name', () => {
  const m = parseZabbixItemsToMetrics([
    { key_: 'custom.cpu', name: 'CPU utilization', lastvalue: '5.2', units: '%' },
  ]);
  assert.ok(m.cpu != null && Math.abs(m.cpu - 5.2) < 0.01);
});

test('bare CPU usage without units and huge value is ignored', () => {
  const m = parseZabbixItemsToMetrics([
    { key_: 'something.cpu.usage', name: 'CPU usage', lastvalue: '1039000000' },
  ]);
  assert.ok(m.cpu == null || m.cpu <= 100.5);
});

test('bare CPU usage without units but percent-sized value is accepted', () => {
  // Root fix: monitoring exists with name "CPU usage" and value 5.2, units empty
  const m = parseZabbixItemsToMetrics([
    { key_: 'custom.cpu.usage', name: 'CPU usage', lastvalue: '5.2' },
  ]);
  assert.ok(m.cpu != null && Math.abs(m.cpu - 5.2) < 0.01);
});

test('VMware Hz + cores × freq converts to percent', () => {
  // 1.039e9 Hz / (64 cores × 2.5e9 Hz) ≈ 0.649%
  const m = parseZabbixItemsToMetrics([
    {
      key_: 'vmware.hv.cpu.usage[{$URL},{HOST.HOST}]',
      name: 'CPU usage',
      lastvalue: '1039000000',
      units: 'Hz',
    },
    { key_: 'vmware.hv.hw.cpu.num[{$URL},{HOST.HOST}]', lastvalue: '64', units: '' },
    { key_: 'vmware.hv.hw.cpu.freq[{$URL},{HOST.HOST}]', lastvalue: '2500000000', units: 'Hz' },
  ]);
  assert.ok(m.cpu != null && m.cpu > 0 && m.cpu < 5);
  assert.ok(Math.abs(m.cpu! - (1039000000 / (64 * 2500000000)) * 100) < 0.1);
});

test('prefers system.cpu.util over weaker CPU name', () => {
  const m = parseZabbixItemsToMetrics([
    { key_: 'weak.cpu', name: 'CPU usage', lastvalue: '99', units: '%' },
    { key_: 'system.cpu.util', lastvalue: '12.5', units: '%' },
  ]);
  assert.strictEqual(m.cpu, 12.5);
});

test('re-parse from cached item shape (key/value fields)', () => {
  const m = parseZabbixItemsToMetrics([
    { key: 'system.cpu.util', value: '8.1', units: '%', name: 'CPU utilization' } as any,
    { key: 'vm.memory.size[pused]', value: '42', units: '%', name: 'Memory used' } as any,
  ]);
  assert.ok(m.cpu != null && Math.abs(m.cpu - 8.1) < 0.01);
  assert.ok(m.memory != null && Math.abs(m.memory - 42) < 0.01);
});

test('sanitizeMetricPercent drops absurd and keeps valid', () => {
  assert.strictEqual(sanitizeMetricPercent(1039000000), null);
  assert.strictEqual(sanitizeMetricPercent(-1), null);
  assert.strictEqual(sanitizeMetricPercent(null), null);
  assert.ok(sanitizeMetricPercent(12.5) === 12.5);
  assert.ok(sanitizeMetricPercent(100) === 100);
});

test('Linux agent memory pused without units still works', () => {
  const m = parseZabbixItemsToMetrics([
    { key_: 'vm.memory.size[pused]', lastvalue: '67.3' },
  ]);
  assert.ok(m.memory != null && Math.abs(m.memory - 67.3) < 0.01);
});

test('network metrics keep the units of the chosen interface and their original case', () => {
  const result = parseZabbixItemsToMetrics([
    { key_: 'net.if.in[eth0]', lastvalue: '5000000', units: 'bps' },
    { key_: 'net.if.in[eth1]', lastvalue: '3000', units: 'Bps' },
    { key_: 'net.if.out[eth0]', lastvalue: '4000', units: 'Bps' },
  ]);
  assert.strictEqual(result.netInUnits, 'bps');
  assert.strictEqual(result.netOutUnits, 'Bps');
});

test('summary history follows winning items and only matching volumes and interfaces', () => {
  const { sources } = parseZabbixItemsToMetrics([
    { key: 'vm.memory.size[pavailable]', value: '25', units: '%' },
    { key: 'vm.memory.size[total]', value: '8000', units: 'B' },
    { key: 'vfs.fs.size[/data,pused]', value: '80', units: '%' },
    { key: 'vfs.fs.size[/,pused]', value: '10', units: '%' },
    { key: 'vfs.fs.size[/data,total]', value: '800', units: 'B' },
    { key: 'vfs.fs.size[/,total]', value: '400', units: 'B' },
    { key: 'net.if.in.errors[eth0]', value: '3' },
    { key: 'net.if.in[ifHCInOctets.3]', value: '200', units: 'bps' },
    { key: 'net.if.speed[ifHighSpeed.3]', value: '1000', units: 'bps' },
    { key: 'net.if.out[eth2]', value: '400', units: 'bps' },
  ]);
  assert.equal(sources.memory?.total, 8000);
  assert.equal(usageReading(sources.memory!, 35), 65);
  assert.equal(sources.disk?.key, 'vfs.fs.size[/,pused]');
  assert.equal(sources.disk?.total, 400);
  assert.equal(sources.netIn?.total, 1000);
  assert.equal(sources.netOut?.total, undefined);
});

test('VMs retain raw CPU without capacity and guest memory uses actual configured total', () => {
  const m = parseZabbixItemsToMetrics([
    { key: 'vmware.vm.cpu.usage[x]', value: '900000000', units: 'Hz' },
    { key: 'vmware.vm.memory.size[x]', value: '8000', units: 'B' },
    { key: 'vmware.vm.memory.size.usage.guest[x]', value: '2000', units: 'B' },
    { key: 'vmware.vm.memory.size.shared[x]', value: '1500', units: 'B' },
  ]);
  assert.equal(m.sources.cpu?.rawValue, 900000000);
  assert.equal(m.cpu, null);
  assert.equal(m.memory, 25);
  assert.equal(usageReading(m.sources.memory!, 4000), 50);
});

test('space beats disk busy time and VMware can omit the total mode', () => {
  const busy = { key: 'vfs.dev.util[sda]', name: 'Disk utilization', units: '%', value: '2' };
  const m = parseZabbixItemsToMetrics([busy,
    { key: 'vfs.fs.size[/data,pused]', units: '%', value: '63' },
    { key: 'vfs.fs.size[/data,total]', units: 'B', value: '8000' },
  ]);
  assert.equal(m.disk, 63);
  assert.equal(m.sources.disk?.total, 8000);
  const vm = parseZabbixItemsToMetrics([busy,
    { key: 'vmware.hv.datastore.size[a,b,pfree]', units: '%', value: '25' },
    { key: 'vmware.hv.datastore.size[a,b]', name: 'Total size', units: 'B', value: '5000' },
  ]);
  assert.equal(vm.disk, 75);
  assert.equal(vm.sources.disk?.total, 5000);
});

test('volume selectors isolate drives, raw byte ratios and physical I/O counters', () => {
  const m = parseZabbixItemsToMetrics([
    { key: 'vfs.dev.util[sdb]', value: '29', units: '%' },
    { key: 'vfs.dev.util[sda]', value: '7', units: '%' },
    { key: 'vfs.fs.size[/data,used]', value: '200', units: 'B' },
    { key: 'vfs.fs.size[/data,total]', value: '800', units: 'B' },
    { key: 'vfs.fs.size[/,pfree]', value: '46', units: '%' },
    { key: 'vfs.fs.size[/,total]', value: '8000', units: 'B' },
    { key: 'vfs.fs.size[/,used]', value: '4444', units: 'B' },
    { key: 'vmware.vm.vfs.fs.size[url,vm,C:,pused]', value: '77', units: '%' },
  ]);
  assert.equal(m.disk, 54);
  assert.equal(m.volumes?.length, 5);
  assert.equal(m.volumes?.find(v => v.label === 'C:')?.value, 77);
  assert.equal(m.volumes?.find(v => v.label === 'I/O · sda')?.value, 7);
  assert.equal(m.volumes?.find(v => v.label === '/data')?.value, 25);
  assert.equal(m.volumes?.find(v => v.label === '/')?.total, 8000);
});

test('datastore display names follow the exact source, keep stable keys and disambiguate duplicates', () => {
  const ds = (id: string) => 'vmware.hv.datastore.size[url,host,' + id;
  const a = '00112233-44556677-8899-aabbcc111111';
  const b = '00112233-44556677-8899-aabbcc222222';
  const c = '00112233-44556677-8899-aabbcc333333';
  const d = '00112233-44556677-8899-aabbcc444444';
  const items = [a,b,c,d].map(id => ({
    key: ds(id) + ',pfree]', units: '%', value: '40',
    name: id === d ? 'Free space on datastore [' + id + ']' : id === c ? 'Free' : 'Free space on datastore [Archive] (percentage)',
  }));
  const m = parseZabbixItemsToMetrics([{ key: ds(c) + ']', units: 'B', value: '2000', name: 'Total size of datastore [Shared pool]' }, ...items]);
  const volumes = new Map(m.volumes?.map(v => [v.datastoreId,v]));
  assert.equal(volumes.get(a)?.label,'Archive · 111111');
  assert.equal(volumes.get(b)?.label,'Archive · 222222');
  assert.equal(volumes.get(c)?.label,'Shared pool');
  assert.equal(volumes.get(c)?.total,2000);
  assert.equal(volumes.get(d)?.label,'Datastore · 444444');
  assert.equal(m.sources.disk?.key,ds(a) + ',pfree]');
  assert.equal(m.disk,60);
});

test('traffic pairs SNMP by ifIndex, retains port names and speed, never borrows another direction', () => {
  const m = parseZabbixItemsToMetrics([
    { key: 'net.if.in[ifHCInOctets.10]', value: '50', units: 'bps', name: 'Interface Gi1/10(): Bits received' },
    { key: 'net.if.out[ifHCOutOctets.2]', value: '30', units: 'bps', name: 'Interface Gi1/2(uplink): Bits sent' },
    { key: 'net.if.in[ifHCInOctets.2]', value: '0', units: 'bps', name: 'Interface Gi1/2(uplink): Bits received' },
    { key: 'net.if.speed[ifHighSpeed.2]', value: '1000000', units: 'bps' },
    { key: 'net.if.out.errors[ifHCOutOctets.10]', value: '9', units: 'bps' },
  ]);
  assert.equal(m.netIn, 0);
  assert.equal(m.netOut, 30);
  assert.deepEqual(m.interfaces?.map(n => n.label), ['Gi1/2(uplink)', 'Gi1/10']);
  assert.equal(m.interfaces?.[0].speed, 1e6);
  assert.equal(m.interfaces?.[1].netOut, undefined);
});

test('Windows aliases, VMware adapters and quoted names remain distinct', () => {
  const m = parseZabbixItemsToMetrics([
    { key: 'net.if.in["LAN 1"]', value: '12', units: 'bps' },
    { key: 'net.if.out["LAN 1",bytes]', value: '15', units: 'Bps' },
    { key: 'vmware.vm.net.if.in[url,vm,4000,bps]', name: 'Network interface [Backup]: Incoming network traffic', value: '200', units: 'Bps' },
    { key: 'vmware.vm.net.if.out[url,vm,4000,bps]', value: '100', units: 'Bps' },
    { key: 'vmware.vm.net.if.in[url,vm,4000,pps]', value: '50', units: '' },
  ]);
  assert.equal(m.interfaces?.length,2);
  assert.equal(m.interfaces?.find(n => n.label === 'LAN 1')?.netOut?.value,15);
  assert.equal(m.interfaces?.find(n => n.label === 'Backup')?.netIn?.value,200);
});

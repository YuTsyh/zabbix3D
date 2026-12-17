import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RackPlacementError, validateRackPlacement } from './rackPlacement.js';
import { enrichDeviceWithStatus, resolveStatusSeverity } from './metrics.js';
import { parseZabbixItemsToMetrics } from './parseZabbixMetrics.js';
import { filterZabbixItems, hasUsableZabbixValue } from './filterZabbixItems.js';
import { parsePinnedMetricKeys, serializePinnedMetricKeys } from './pinnedMetrics.js';
import { joinHostNames, splitHostIds } from './hostIds.js';

test('placement agrees with explicit slot occupancy, including nested spans, ties and either order', () => {
  for (let h = 1; h <= 6; h++) {
    const spans = Array.from({length: (h+2)*4}, (_, i) => ({
      name: String(i), uPosition: i >> 2, heightU: i%4+1,
    }));
    for (const a of spans) for (const b of spans) {
      const occupied = [a,b].flatMap(d => Array.from({length:d.heightU}, (_,i) => d.uPosition+i));
      const legal = occupied.every(u => u >= 1 && u <= h) && new Set(occupied).size === occupied.length;
      const check = () => validateRackPlacement('R', h, [a,b]);
      if (legal) check();
      else assert.throws(check, RackPlacementError);
    }
  }
  const max = Number.MAX_SAFE_INTEGER;
  assert.throws(() => validateRackPlacement('R', max, [{name:'overflow',uPosition:max,heightU:2}]), RackPlacementError);
  for (const n of [0, -1, NaN, 1.1, Infinity, 2**53]) {
    assert.throws(() => validateRackPlacement('R', n, []), RackPlacementError);
  }
});

const states = ['OK','UNKNOWN','WARNING','CRITICAL'] as const;
test('health aggregation is associative, commutative, idempotent and never loses an alarm', () => {
  const max = resolveStatusSeverity;
  for (const a of states) for (const b of states) for (const c of states) {
    assert.equal(max(a,a), a);
    assert.equal(max(a,b), max(b,a));
    assert.equal(max(a,max(b,c)), max(max(a,b),c));
    assert.equal(max(a,max(b,c)), [...states].reverse().find(s => [a,b,c].includes(s)));
  }
});

test('missing or malformed cache entries never turn healthy or mask a valid alert', () => {
  for (const bad of ['unexpected', 'toString', 'constructor', '']) {
    for (const other of states) {
      const cache = new Map([
        ['1', {hostId:'1',status:bad,metrics:'{}'}],
        ['2', {hostId:'2',status:other,metrics:'{}'}],
      ]);
      const device = enrichDeviceWithStatus({zabbixHostId:'1,2'}, cache);
      assert.equal(device.metrics.linkedHosts[0].status, 'UNKNOWN');
      assert.equal(device.status, other === 'OK' ? 'UNKNOWN' : other);
    }
  }
});

test('VM events are unique per host and retain aligned names, peaks and primary readings', () => {
  for (let n = 1; n <= 20; n++) {
    const ids = Array.from({length:n}, (_,i) => String(i+1));
    const names = ids.map(id => Number(id)%3 ? 'VM, '+id : '');
    const cache = new Map(ids.map((hostId, i) => {
      const problem = {eventid:'same', clock:10, severity:3, name:'disk'};
      return [hostId,{hostId, status:'WARNING', metrics:JSON.stringify({cpu:i, problems:[problem,problem]})}];
    }));
    const input = { zabbixHostId: ids.join(n%2 ? ' ， ' : ' , '), zabbixHostName: joinHostNames(names) };
    assert.deepEqual(splitHostIds(input.zabbixHostId),ids);
    const {metrics} = enrichDeviceWithStatus(input,cache);
    assert.deepEqual(metrics.problems.map((p:any) => p._hostId),ids);
    assert.deepEqual(metrics.linkedHosts.map((h:any) => h.hostName),names.map((name,i)=>name||ids[i]));
    assert.equal(metrics.virtualMachines.length,n-1);
    assert.equal(metrics.cpu,0);
    assert.equal(metrics.peakCpu,n-1);
  }
});

test('disabled, unsupported, missing and uncollected items partition the input once and preserve zero', () => {
  const rows = Array.from({length:16}, (_,i) => ({
    status:i&1, state:(i>>1)&1, lastclock:i&4 ? '0' : '10', lastvalue:i&8 ? 'N/A' : '0',
  }));
  for (let start=0; start<rows.length; start++) {
    const all = [...rows.slice(start), ...rows.slice(0,start)];
    const {usable,skipped,counts} = filterZabbixItems(all);
    assert.deepEqual(usable,[rows[0]]);
    assert.deepEqual(skipped,all.filter(r=>r!==rows[0]));
    assert.deepEqual(usable,all.filter(hasUsableZabbixValue));
    assert.deepEqual(counts,{total:16,usable:1,skipped:15,disabled:8,notSupported:4,neverCollected:2,emptyValue:1});
  }
});

test('storage and paired NIC readings survive row permutations without borrowing another source', () => {
  for (let i=1; i<=50; i++) {
    const rows = [
      {key:'vfs.dev.util[sda]',value:'99',units:'%'},
      {key:'vfs.fs.size[/data,used]',value:String(i*2),units:'B'},
      {key:'vfs.fs.size[/data,total]',value:'200',units:'B'},
      {key:'vfs.fs.size[/other,total]',value:'500',units:'B'},
      {key:'net.if.in[ifHCInOctets.2]',value:'0',units:'bps'},
      {key:'net.if.out[ifHCOutOctets.2]',value:String(i),units:'Bps'},
      {key:'net.if.out[ifHCOutOctets.10]',value:'700',units:'bps'},
      {key:'system.cpu.util',value:String(i/100),units:'%'},
    ];
    const shift = i%rows.length;
    const order = [...rows.slice(shift),...rows.slice(0,shift)];
    for (const input of [order, [...order].reverse()]) {
      const m = parseZabbixItemsToMetrics(input);
      assert.equal(m.netIn,0);
      assert.equal(m.netOut,i);
      assert.equal(m.sources.netOut?.units,'Bps');
      assert.equal(m.cpu,i/100);
      assert.ok(Math.abs(m.disk! - i) < 1e-8);
      assert.equal(m.sources.disk?.total,200);
    }
  }
});

test('pinned keys are a stable bounded set after serialization', () => {
  for (let n=0; n<=60; n++) {
    const keys = Array.from({length:n}, (_,i)=>'metric.'+i);
    const raw = [null,42,'','x'.repeat(257), ...keys.flatMap(k=>[' '+k+' ',k])];
    const encoded = serializePinnedMetricKeys(raw);
    assert.deepEqual(parsePinnedMetricKeys(encoded),keys.slice(0,40));
    assert.equal(serializePinnedMetricKeys(encoded),encoded);
  }
});

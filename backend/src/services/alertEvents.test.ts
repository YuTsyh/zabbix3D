import test from 'node:test';
import assert from 'node:assert/strict';
import { alertTimeline } from './alertEvents.js';
import { ZabbixClient } from './zabbix.js';

const devices = [
  { id: 'rack', zabbixHostId: '42,43' },
  { id: 'other', zabbixHostId: '43，43' },
  { id: 'sample', zabbixHostId: 'demo:demo-queue' },
  { id: 'invalid', zabbixHostId: 'bogus' },
];
const incident = { eventid: '7', objectid: '11', name: 'Storage', clock: '300', severity: '4' };
const cache = new Map([
  ['42', { metrics: JSON.stringify({ problems: [{ ...incident, maintenance: true }, null] }) }],
  ['43', { metrics: JSON.stringify({ problems: [incident] }) }],
  ['44', { metrics: JSON.stringify({ problems: [{ ...incident, eventid: '8', name: 'Unbound' }] }) }],
  ['demo:demo-queue', { metrics: JSON.stringify({ problems: [{ ...incident, eventid: 'demo:queue' }] }) }],
]);
const history = { ...incident, hosts: [{hostid:'42'}, {hostid:'43'}], r_eventid:'0', acknowledged:'1' };

test('joins only linked hosts, keeps acknowledged and recovered events, deduplicates shared alarms', async t => {
  const queries: any[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const { method, params } = JSON.parse(String(init.body));
    queries.push({method, params});
    return Response.json({result: params.value === 1
      ? [history, { ...history, eventid: '6', r_eventid: '9', clock:'100' }]
      : [{ eventid: '9', clock: '210' }]});
  });
  const client = new ZabbixClient({url:'https://example.invalid/api'});
  const earliest = Math.floor(Date.now()/1000) - 7 * 86400;
  const output = await alertTimeline(devices, cache, client);
  assert.equal(output.source, 'history');
  assert.equal(output.truncated, false);
  assert.deepEqual(queries.map(q=>q.method), ['event.get','event.get']);
  assert.ok(queries[0].params.time_from >= earliest && queries[0].params.time_from <= Math.floor(Date.now()/1000) - 7*86400);
  assert.equal(queries[1].params.time_from,undefined);
  for (const q of queries) assert.deepEqual(q.params.hostids, ['42','43']);
  assert.deepEqual(queries[1].params.eventids, ['9']);
  const real = output.events.filter(e => !e.demo);
  assert.equal(output.events.length, 3);
  assert.equal(real.length, 2);
  assert.deepEqual(real[0].deviceIds, ['rack','other']);
  assert.equal(real[0].acknowledged, true);
  assert.equal(real[0].maintenance, true);
  assert.equal(real[0].repeats, 2);
  assert.equal(real[0].recoveredAt, null);
  assert.equal(real[1].startedAt, 100000);
  assert.equal(real[1].recoveredAt, 210000);
  assert.equal(real[1].recovered, true);
  assert.equal(real[1].maintenance, false);
});

test('failed or denied history keeps active cache, and demo never sends a host query', async () => {
  let calls = 0;
  const provider = {
    recentEvents: async () => { calls++; throw Error('upstream'); },
    recoveryClocks: async () => new Map<string, number>(),
  };
  const output = await alertTimeline(devices, cache, provider);
  assert.equal(output.source, 'cached');
  assert.equal(output.events.find(e=>!e.demo)?.cachedAt, 0);
  assert.equal(output.events.length, 2);
  assert.ok(output.events.every(e => !e.recovered));
  const sample = await alertTimeline(devices.slice(2), cache, provider);
  assert.equal(sample.source, 'demo');
  assert.equal(sample.events.length, 1);
  assert.equal(sample.events[0].acknowledged, true);
  assert.equal(calls, 1);
});

test('caches from a previous endpoint and unrelated hosts never appear in the current snapshot', async () => {
  const old = new Map(cache);
  old.set('42', {metrics:JSON.stringify({interfaceAliasScope:'previous', problems:[incident]})});
  old.set('43', {metrics:'malformed'});
  const out = await alertTimeline(devices.slice(0, 2), old, undefined, 'current');
  assert.equal(out.source, 'cached');
  assert.deepEqual(out.events, []);
});

test('never invents a recovery time when the recovery event is missing or predates the problem', async () => {
  for (const recoveryClocks of [async () => { throw Error('denied'); }, async () => new Map([['9', 20]])]) {
    const output = await alertTimeline(devices, cache, {
      recentEvents: async () => [{...history, r_eventid:'9'}], recoveryClocks,
    });
    const event = output.events.find(e=>!e.demo)!;
    assert.equal(event.recovered, true);
    assert.equal(event.recoveredAt, null);
    assert.equal(event.maintenance, false);
  }
});

test('retains older ongoing problems ahead of a flood of recovered events', async () => {
  const result = await alertTimeline(devices, cache, {
    recentEvents: async () => Array.from({length:201}, (_,i) => ({
      ...history, eventid:String(100+i), clock:String(1000+i), r_eventid:'55',
    })),
    recoveryClocks: async () => new Map<string, number>(),
  });
  assert.equal(result.truncated, true);
  assert.equal(result.events.length, 200);
  assert.equal(result.events.filter(e=>!e.recovered).length, 2);
  assert.equal(result.events[0].startedAt, 1200000);
  assert.equal(result.events[0].repeats, 199);
});

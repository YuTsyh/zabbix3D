import { expect, test } from 'vitest';
import { isSimulatableCable, simulateFault } from './faultSimulation';

function wire(id: string, sourceDeviceId: string, targetDeviceId: string, power = false) {
  return { id, sourceDeviceId, targetDeviceId,
    sourcePort: power ? 'Outlet 1' : 'Port 1', targetPort: power ? 'Power Input 1' : 'Port 2' };
}

test('loss of shared power cascades through a switch while an independent supply survives', () => {
  const cables = [
    wire('1', 'ups', 'pdu-a', true), wire('2', 'ups', 'pdu-b', true),
    wire('3', 'pdu-a', 'switch', true), wire('4', 'pdu-b', 'switch', true),
    wire('5', 'pdu-a', 'host', true), wire('6', 'other', 'host', true),
    wire('7', 'switch', 'db'), wire('8', 'switch', 'gateway'), wire('9', 'gateway', 'storage'),
    wire('10', 'unrelated', 'spare'),
  ];
  expect(Object.fromEntries(simulateFault(cables, { kind: 'device', id: 'ups' }))).toEqual({
    ups: 'failed', 'pdu-a': 'power', 'pdu-b': 'power', switch: 'power', host: 'alternate',
    db: 'network', gateway: 'network', storage: 'network',
  });
  expect(Object.fromEntries(simulateFault(cables, { kind: 'device', id: 'pdu-a' }))).toEqual({
    'pdu-a': 'failed', switch: 'alternate', host: 'alternate',
  });
});

test('cutting a reversed power cable does not turn its disconnected load into a new source', () => {
  const cables = [
    { ...wire('feed', 'pdu', 'ups'), sourcePort: 'Power Input 1', targetPort: 'Outlet 1' },
    wire('load', 'pdu', 'server', true), wire('net', 'server', 'switch'),
  ];
  expect(Object.fromEntries(simulateFault(cables, { kind: 'cable', id: 'feed' }))).toEqual({
    pdu: 'power', server: 'power', switch: 'network',
  });
});

test('rootless power loops remain uncertain and do not trigger speculative network loss', () => {
  const loop = [wire('1', 'a', 'b', true), wire('2', 'b', 'a', true),
    wire('3', 'b', 'switch', true), wire('4', 'switch', 'server')];
  expect(Object.fromEntries(simulateFault(loop, { kind: 'device', id: 'a' }))).toEqual({
    a: 'failed', b: 'uncertain', switch: 'uncertain',
  });
  expect(Object.fromEntries(simulateFault([...loop, wire('5', 'supply', 'a', true)],
    { kind: 'cable', id: '5' }))).toEqual({
    a: 'power', b: 'power', switch: 'power', server: 'network',
  });
});

test('one cable cut respects parallel links, cycles and the original snapshot', () => {
  const link = Object.freeze(wire('1', 'a', 'b'));
  const parallel = Object.freeze({ ...wire('2', 'a', 'b'), sourcePort: 'Port 2', targetPort: 'Port 1' });
  const cables = Object.freeze([link, parallel, wire('3', 'b', 'c')]);
  const cut = { kind: 'cable', id: '1' } as const;
  expect(Object.fromEntries(simulateFault(cables, cut))).toEqual({ a: 'alternate', b: 'alternate' });
  expect(Object.fromEntries(simulateFault([link, wire('3', 'b', 'c'), wire('4', 'c', 'a')], cut)))
    .toEqual({ a: 'alternate', b: 'alternate' });
  expect(Object.fromEntries(simulateFault(cables, { kind: 'cable', id: '3' })))
    .toEqual({ a: 'network', b: 'network', c: 'network' });
});

test('multiple unpowered devices in one network are removed in the same scenario', () => {
  const cables = [wire('1', 'supply', 'a', true), wire('2', 'supply', 'b', true),
    wire('3', 'a', 'host'), wire('4', 'a', 'gateway'), wire('5', 'b', 'host'), wire('6', 'b', 'gateway')];
  expect(Object.fromEntries(simulateFault(cables, { kind: 'device', id: 'a' })))
    .toEqual({ a: 'failed', host: 'alternate', gateway: 'alternate' });
  expect(Object.fromEntries(simulateFault(cables, { kind: 'device', id: 'supply' })))
    .toEqual({ supply: 'failed', a: 'power', b: 'power', host: 'network', gateway: 'network' });
});

test('a lost leaf has no known alternate and does not partition remaining peers', () => {
  const cables = [wire('1', 'host', 'switch'), wire('2', 'switch', 'gateway')];
  expect(Object.fromEntries(simulateFault(cables, { kind: 'device', id: 'host' })))
    .toEqual({ host: 'failed', switch: 'uncertain' });
});

test('two disconnected lost leaves do not create an alternate path between switches', () => {
  const cables = [wire('1', 'pdu', 'a', true), wire('2', 'pdu', 'b', true),
    wire('3', 'a', 's1'), wire('4', 'b', 's2'), wire('5', 's1', 's2')];
  expect(Object.fromEntries(simulateFault(cables, { kind: 'device', id: 'pdu' })))
    .toEqual({ pdu: 'failed', a: 'power', b: 'power', s1: 'uncertain', s2: 'uncertain' });
});

test('network partition takes priority over a surviving feed, one power cut still leaves a path', () => {
  const cables = [wire('1', 'pdu', 'a', true), wire('2', 'pdu', 'b', true),
    wire('3', 'a', 'b'), wire('4', 'other', 'b', true)];
  expect(Object.fromEntries(simulateFault(cables, { kind: 'device', id: 'pdu' })))
    .toEqual({ pdu: 'failed', a: 'power', b: 'network' });
  expect(Object.fromEntries(simulateFault(cables, { kind: 'cable', id: '2' })))
    .toEqual({ b: 'alternate' });
});

test('unsupported, missing and stale cable selections have no impact', () => {
  const valid = wire('1', 'a', 'b');
  expect(isSimulatableCable(valid)).toBe(true);
  for (const row of [wire('2', 'a', 'a'), { ...valid, id: undefined }, { ...valid, targetPort: 'Outlet 1' },
    { ...valid, sourceDeviceId: '' }, { ...valid, targetPort: undefined }]) {
    expect(isSimulatableCable(row)).toBe(false);
    expect(simulateFault([row], { kind: 'cable', id: row.id ?? '' }).size).toBe(0);
  }
  expect(simulateFault([valid], { kind: 'cable', id: 'deleted' }).size).toBe(0);
  expect(Object.fromEntries(simulateFault([], { kind: 'device', id: 'standalone' })))
    .toEqual({ standalone: 'failed' });
});

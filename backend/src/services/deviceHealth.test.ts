import assert from 'node:assert/strict';
import { test } from 'node:test';
import { healthRows } from './deviceHealth.js';

const now = Date.parse('2026-12-31T16:00:00Z');
const device = { id: 'device', zabbixHostId: '1', contractEndDate: '2027-01-01' };
function host(hostId: string, values: Record<string, unknown> = {}, status = 'OK', age = 0) {
  return {
    hostId, status, updatedAt: new Date(now - age),
    metrics: JSON.stringify({ cpu: 0, memory: 12, disk: 24, ...values }),
  };
}
function rows(hosts: ReturnType<typeof host>[], ids = '1', configured = true, interval = 30) {
  return healthRows([{ ...device, zabbixHostId: ids }], new Map(hosts.map(h => [h.hostId, h])), now, interval, configured)[0];
}

test('peak usage per resource across VMs, with inclusive thresholds and distinct alarm IDs', () => {
  const heat = { severity: 4, name: 'Heat', clock: 32, eventid: '5' };
  const other = { ...heat, eventid: '6', severity: 2 };
  const physical = host('1', { cpu: 80, problems: [heat, { severity: 1 }] }, 'CRITICAL');
  const vm = host('2', { memory: 90, disk: 95, problems: [heat, other, other] }, 'CRITICAL');
  const result = rows([physical, vm], '1，2,1');
  assert.deepEqual(result, {
    id: 'device', score: 25, status: 'CRITICAL', issue: null, demo: false, dueInDays: 0,
    cpu: 80, memory: 90, disk: 95, alarms: 2, penalties: { alert: 45, cpu: 5, memory: 10, disk: 15 },
  });
  assert.deepEqual(rows([physical, vm], '2,1'), result);
});

test('healthy zero readings are scored, alarm penalties saturate and ignore information', () => {
  assert.equal(rows([host('1', { memory: 79.99 })]).score, 100);
  for (const [severity, score] of [100, 100, 85, 75, 60, 50].entries()) {
    assert.equal(rows([host('1', { problems: [{ severity }] })]).score, score);
  }
  const problems = Array.from({ length: 20 }, (_, i) => ({ eventid: String(i + 1), severity: 5 }));
  assert.equal(rows([host('1', { cpu: 99, memory: 99, disk: 99, problems }, 'CRITICAL')]).score, 0);
});

test('unlinked, unavailable and incomplete readings do not produce a misleading score', () => {
  for (const [row, issue] of [
    [rows([], ''), 'unlinked'], [rows([]), 'missing'], [rows([host('1')], '1', false), 'missing'],
    [rows([host('1', { monitoringIssue: 'disabled' }, 'UNKNOWN')]), 'missing'],
    [rows([host('1', { cpu: null })]), 'partial'], [rows([host('1', { disk: 999 })]), 'partial'],
    [rows([host('1'), host('2', { disk: null })], '1,2'), 'partial'],
    [rows([host('1')], '1,2'), 'partial'],
  ] as const) {
    assert.equal(row.issue, issue);
    assert.equal(row.score, null);
  }
});

test('outdated caches are not counted as live metrics or alarms, including on a single VM', () => {
  const expired = host('2', { cpu: 99, problems: [{ severity: 5 }] }, 'CRITICAL', 90001);
  const row = rows([host('1'), expired], '1,2');
  assert.equal(row.issue, 'stale');
  assert.equal(row.score, null);
  assert.equal(row.alarms, 0);
  assert.equal(row.cpu, 0);
  assert.equal(rows([host('1', {}, 'OK', 90000)]).score, 100);
  assert.equal(rows([host('1', {}, 'OK', 120000)], '1', true, 40).score, 100);
  assert.equal(rows([host('1', {}, 'OK', 120001)], '1', true, 40).issue, 'stale');
});

test('recent cache refresh cannot revive an expired sample with a fixed polling schedule', () => {
  function sample(age: number, delay: string) {
    const items = [{ key: 'cpu', lastclock: now / 1000 - age, delay }];
    return rows([host('1', { sources: { cpu: { key: 'cpu' } }, items })]);
  }
  assert.equal(sample(901, '1m').issue, 'stale');
  assert.equal(sample(901, '1m').cpu, null);
  assert.equal(sample(900, '1m').score, 100);
  assert.equal(sample(1000, '10m').score, 100);
  assert.equal(sample(1000, '1m;0/6-7,00:00-24:00').score, 100);
});

test('synthetic readings stay live without a configured server', () => {
  const id = 'demo:storage-b';
  const result = rows([host(id, {}, 'OK', 86400000)], id, false);
  assert.equal(result.demo, true);
  assert.equal(result.issue, null);
  assert.ok(result.score !== null && result.score < 100);
});

test('cached status sets a severity floor without inventing alarms or reviving unavailable fields', () => {
  const warning = rows([host('1', {}, 'WARNING')]);
  assert.equal(warning.score, 85);
  assert.equal(warning.alarms, 0);
  const retired = rows([host('1', { unavailable: ['memory'] }, 'CRITICAL')]);
  assert.equal(retired.status, 'CRITICAL');
  assert.equal(retired.issue, 'partial');
  assert.equal(retired.memory, null);
  assert.equal(retired.score, null);
  const broken = { ...host('1'), metrics: 'invalid' };
  assert.equal(rows([broken]).issue, 'missing');
  assert.equal(rows([{ ...host('1'), updatedAt: new Date(NaN) }]).issue, 'stale');
});

test('contract calendar rolls over at Taipei midnight and survives missing telemetry', () => {
  const devices = ['2026-12-31', '2027-01-01', '2027-01-02', '2027-02-29', null]
    .map(contractEndDate => ({ ...device, contractEndDate, zabbixHostId: null }));
  assert.deepEqual(healthRows(devices, new Map(), now, 30, false).map(d => d.dueInDays), [-1, 0, 1, null, null]);
  assert.equal(healthRows(devices, new Map(), now - 1, 30, false)[0].dueInDays, 0);
});

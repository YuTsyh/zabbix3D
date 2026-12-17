import { fitRoom } from '../components/scene/cameraTypes';
import { expect, test } from 'vitest';
import { syncClock, buildOperations, deviceView, handoverText, searchOperations, monitoringGaps } from './operations';
import type { DeviceData } from '../components/Device3D';
import type { RoomData } from '../components/scene/roomTypes';

const day = Date.parse('2026-12-14') / 86400000;
const base: DeviceData = {
  id: 'a', name: 'Alpha', status: 'OK', zabbixHostId: '1', zabbixHostName: 'host-a',
  assetModel: { name: 'Blade', type: 'SERVER', heightU: 2, glbPath: null }, uPosition: 9,
};
const devices: DeviceData[] = [
  { ...base, notes: 'private note', contractEndDate: '2026-12-21', metrics: {
    cpu: null, memory: null, disk: 55, netIn: 0, netOut: 0,
    problems: [{ severity: 3, name: 'Memory high', clock: 500 },
      { severity: 5, name: 'RAID degraded', clock: 100, _hostName: 'vm1' }],
  } },
  { ...base, id: 'b', uPosition: 12, name: 'Power', zabbixHostId: null, status: 'UNKNOWN' },
  { ...base, id: 'c', uPosition: 14, name: 'Backup', contractEndDate: '2026-12-13' },
];
const rooms: RoomData[] = [
  { id: 'east', name: 'East', width: 8, depth: 6, racks: [
    { id: 'r', name: 'Rack A', x: 4, y: 2, rotation: 90, width: .6, depth: 1, heightU: 42, devices },
  ] },
  { id: 'west', name: 'West', width: 7, depth: 5, racks: [], devices: [
    { ...base, id: 'd', name: 'Storage', status: 'WARNING', uPosition: null, x: 2, y: 5, z: .3, height: 1.4 },
  ] },
];
const build = () => buildOperations(rooms, day, 7, { a: 'CRITICAL' });

test('deduplicates priority rows while preserving due dates and the highest alarm across hosts', () => {
  const { lists, counts } = build();
  expect(counts).toEqual({ ok: 1, warning: 1, critical: 1, unknown: 0 });
  expect(lists.priority.map(row => row.id)).toEqual(['a', 'd', 'c']);
  expect(lists.priority[0].alarm?.name).toBe('RAID degraded');
  expect(lists.contracts.map(row => row.remaining)).toEqual([-1, 7]);
  expect(lists.gaps).toHaveLength(0);
  expect(searchOperations(build().inventory, 'Power')[0].id).toBe('b');
  expect(buildOperations(rooms, day, 6, {}).lists.contracts).toHaveLength(1);
});

test('detects incomplete monitoring on a secondary host even during another alert', () => {
  expect(monitoringGaps({ ...devices[0], status: 'CRITICAL', metrics: { ...devices[0].metrics!, linkedHosts: [
    { hostId: '1', status: 'CRITICAL', metrics: {} },
    { hostId: '2', hostName: 'VM2', status: 'UNKNOWN', metrics: { monitoringIssue: 'disabled' } },
  ] } })).toEqual([{ host: 'VM2', reason: 'disabled' }]);
});

test('cross-room search supports multiple keywords, model and full width U position', () => {
  const { lists } = build();
  expect(searchOperations(lists.all, 'EAST RAID Ｕ９').map(row => row.id)).toEqual(['a']);
  expect(searchOperations(lists.all, 'blade', 'west')[0].id).toBe('d');
  expect(searchOperations(lists.all, 'missing')).toHaveLength(0);
});

test('3D camera targets the center of the correct rack units and elevated floor equipment', () => {
  const { byId } = build();
  const rackView = deviceView(byId.get('a')!);
  expect(rackView.target).toEqual([4, .45, 2]);
  expect(rackView.position[0]).toBeGreaterThan(4);
  expect(rackView.position[2]).toBeCloseTo(2);
  expect(deviceView(byId.get('d')!).target).toEqual([2, 1, 5]);
});

test('handover includes a stale warning, host, rack and contract, excludes arbitrary notes', () => {
  const data = build();
  const report = handoverText(data, false, 'Stale data', 7, Date.parse('2026-12-14T01:00Z'));
  for (const text of ['Stale data', 'Rack A', '09:00', 'vm1', 'RAID degraded', '1d overdue']) {
    expect(report).toContain(text);
  }
  expect(report).not.toContain('private note');
  expect(report).not.toContain('without a linked host');
  expect(handoverText(data, true, '等待同步', 7, 0)).toContain('等待同步');
});

test('room overview centers the room and increases camera distance for narrow screens', () => {
  const desktop = fitRoom(9, 5, 3, 1.7);
  const phone = fitRoom(9, 5, 3, .6);
  expect(desktop.target).toEqual([4.5, 1.5, 2.5]);
  expect(phone.position[2]).toBeGreaterThan(desktop.position[2]);
});

test('inspection uses descending rack units and explicit order, independent of alerts', () => {
  const custom = structuredClone(rooms);
  expect(build().lists.all.map(r => r.id)).toEqual(['c', 'a', 'd']);
  custom[1].devices![0].inspectionRank = 0;
  custom[0].racks[0].devices[1].contractEndDate = '2026-12-15';
  const changed = buildOperations(custom, day, 7, { c: 'CRITICAL', b: 'WARNING' });
  expect(changed.lists.all.map(r => r.id)).toEqual(['d', 'c', 'a']);
  expect(changed.lists.contracts.some(row => row.id === 'b')).toBe(true);
  expect(changed.lists.WARNING.map(row => row.id)).toEqual(['d']);
});

test('last successful sync tracks elapsed time despite application server clock drift', () => {
  const now = Date.parse('2026-01-02T00:05:00Z');
  for (const delta of [4300000, -4300000, 0]) {
    const clock = syncClock(new Date(now + delta - 150000).toISOString(),delta);
    expect(Date.parse(clock.last!)).toEqual(now - 150000);
    expect(clock.warning).toEqual(delta ? expect.stringContaining(delta > 0 ? '快' : '慢') : undefined);
  }
  expect(syncClock(null, 4300000).last).toBeUndefined();
  expect(syncClock(new Date(now).toISOString(), NaN).last).toBe(new Date(now).toISOString());
});

test('inspection order is independent of alarms and each priority device occurs once', () => {
  for (let mask=0; mask<64; mask++) {
    const rows = Array.from({length:6}, (_,i) => ({
      ...base, id:String(i), inspectionRank:5-i, uPosition:1+2*i,
      contractEndDate:i%2 ? '2026-12-21' : undefined,
      status:mask & (1<<i) ? 'CRITICAL' as const : 'OK' as const,
    }));
    const expected = rows.filter((_,i) => i%2 || (mask & (1<<i))).map(r=>r.id);
    const ops = buildOperations([{...rooms[0], racks:[], devices:rows}], day, 7, {});
    expect(ops.lists.priority.map(r=>r.id).sort()).toEqual(expected);
    expect(ops.inventory.map(r=>r.id)).toEqual(['5','4','3','2','1','0']);
    expect(ops.counts.ok+ops.counts.critical).toEqual(rows.length);
  }
});

test('sync ages are invariant to server time shifts of at least one minute in either direction', () => {
  const now = Date.UTC(2026, 4, 20);
  for (let minutes=-24*60; minutes<=24*60; minutes+=30) {
    const offset = minutes * 60000;
    const clock = syncClock(new Date(now+offset).toISOString(), offset);
    expect(clock.last).toEqual(new Date(now).toISOString());
    expect(Boolean(clock.warning)).toBe(minutes!==0);
  }
});

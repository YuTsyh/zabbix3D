import { test, expect } from 'vitest';
import { planHosts } from './hostPlan';
import { filterZabbixHostsBySearch } from './zabbixHostSearch';

test('bulk preview protects links, outlets, ambiguous matches and disabled hosts', () => {
  const hosts = ['APP','DB','queue','outlet','existing','dns','Web','Backup'].map((name, i) => ({
    hostid: String(i + 1), name, host: i === 5 ? 'APP' : '', status: i === 6 ? '1' : '0',
  }));
  const rooms = [{ devices: [
    { id: 'one', name: 'app' }, { id: 'two', name: 'db' },
    { id: 'three', name: 'outlet', assetModel: { type: 'PDU' } },
    { id: 'four', name: 'existing', zabbixHostId: '15,8' },
  ], racks: [] }];
  expect(planHosts(hosts, rooms).map(r => [r.name,r.deviceId])).toEqual([['DB','two'],['queue',undefined]]);
});
test('host search includes interface, tag and group information', () => {
  const hosts = [{ hostid: '1', interfaces: [{ ip: '192.0.2.17' }], tags: [{ tag: 'site', value: 'Lab' }], hostgroups: [{ name: 'Storage' }] }];
  expect(filterZabbixHostsBySearch(hosts, '192.0.2.17 storage lab')).toEqual(hosts);
});

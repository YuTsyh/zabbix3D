import { parseZabbixItemsToMetrics, type Volume } from '../utils/parseZabbixMetrics.js';
import { applyRules, type Rules } from './hostSummary.js';
// Stateless and deterministic. Live data and user-created hosts never enter this model.
const roles = ['Switch', 'Compute', 'API', 'Worker', 'Storage'];
const samples = [...['A','B','C'].flatMap(rack => roles.map(role => role + '-' + rack)),
  'Demo-Web', 'Demo-Queue', 'Demo-Cache'];

export const demoDirectory = samples.map((name, index) => {
  const vm = index >= 15;
  const role = vm ? name.slice(5) : name.split('-')[0];
  const rack = vm ? 'A' : name.slice(-1);
  const group = vm ? 'Virtual machines' : role === 'Switch' ? 'Network' : role === 'Storage' ? 'Storage' : 'Servers';
  return {
    sample: true, hostid: 'demo:' + name.toLowerCase(), host: name.toLowerCase() + '.example.invalid',
    name, status: '0', hostgroups: [{ name: 'Demo / ' + group }],
    tags: [{ tag: 'rack', value: rack }, { tag: 'role', value: role }, { tag: 'env', value: rack === 'C' ? 'test' : 'lab' }],
    interfaces: [{ ip: '192.0.2.' + (index + 10), dns: name.toLowerCase() + '.example.invalid' }],
  };
});
const hosts = new Map(demoDirectory.map((h, i) => [h.hostid, i]));
const specs = [
  ['system.cpu.util', 'CPU utilization', '%'],
  ['vm.memory.size[pused]', 'Memory utilization', '%'],
  ['vfs.fs.size[/,pused]', 'Disk utilization', '%'],
  ['net.if.in[eth0]', 'Network traffic in', 'bps'],
  ['net.if.out[eth0]', 'Network traffic out', 'bps'],
  ['sensor.temp', 'Inlet temperature', '°C'],
  ['vfs.fs.size[/data,pused]', 'Data usage', '%'],
  ['vfs.fs.size[/backup,pused]', 'Backup usage', '%'],
  ['vmware.hv.datastore.size[{$VMWARE.URL},{$VMWARE.HV.UUID},demo-a]', 'Datastore A: Total capacity', 'B'],
  ['vmware.hv.datastore.size[{$VMWARE.URL},{$VMWARE.HV.UUID},demo-a,pfree]', 'Datastore A: Free space', '%'],
  ['vmware.hv.datastore.size[{$VMWARE.URL},{$VMWARE.HV.UUID},demo-b]', 'Datastore B: Total capacity', 'B'],
  ['vmware.hv.datastore.size[{$VMWARE.URL},{$VMWARE.HV.UUID},demo-b,pfree]', 'Datastore B: Free space', '%'],
  ['net.if.in[eth1]', 'Interface eth1 (Backup): Bits received', 'bps'],
  ['net.if.out[eth1]', 'Interface eth1 (Backup): Bits sent', 'bps'],
];

export const demoTick = () => Math.floor(Date.now() / 30000) * 30;
function reading(i: number, metric: number, t: number) {
  const phase = i * 17 + metric * 13;
  const wave = .59 * Math.sin(t * Math.PI / 43200 + phase / 12) + .2 * Math.cos(t / 2200 - phase)
    + .14 * Math.sin(t / 490 + phase) + .07 * Math.sin(t / 80 + phase / 2);
  const value = [
    24 + i % 6 * 6 + wave * 21,
    i === 16 ? 89 + wave * 3 : 35 + i % 5 * 8 + wave * 7,
    i === 9 ? 96 + wave : 28 + i % 6 * 9 + wave * 1.6,
    (i % 5 + 1) * (26 + 19 * wave) * 1e6,
    (i % 3 + 1) * (15 + 10 * wave) * 1e6,
    21 + i % 3 + wave * 2,
    63 + wave * 13, 40 + wave * 5,
    3 * 2 ** 40, 35 + wave * 6, 10 * 2 ** 40, 87 + wave * 3,
    (12 + wave * 8) * 1e6, (60 + wave * 22) * 1e6,
  ][metric];
  return metric >= 8 ? Number(value.toFixed(4)) : Math.round(value * 10) / 10;
}

export function demoMetrics(host: string, cached: { sourceRules?: Rules; problems?: Record<string, unknown>[] }, now = demoTick()) {
  const index = hosts.get(host);
  if (index == null) return cached;
  const values = specs.map((_, id) => reading(index, id, now));
  const items = specs.map(([key, name, units], id) => ({
    name, key, units, numeric: true, value: String(values[id]),
  })).filter((_,id) => id < 8 || id >= 12 || (index % 5 === 4 && index < 15));
  const problems: Record<string, unknown>[] = (cached.problems ?? []).map(p => ({ ...p, acknowledged: index === 16 }));
  if (index === 9) problems.push({ name: 'Demo · Scheduled storage check', severity: 1, clock: now - 600,
    eventid: host + '-maintenance', maintenance: true, suppressed: true, acknowledged: false });
  const vm = index >= 15;
  const source = (i: number, total: number, capacityUnit: string) => ({
    key: items[i].key, mode: 'raw' as const, units: items[i].units, total, capacityUnit,
  });
  const sources = {
    cpu: source(0, vm ? 4 : 16, 'cores'), memory: source(1, (vm ? 8 : 64) * 2 ** 30, 'B'),
    disk: source(2, (vm ? 128 : 512) * 2 ** 30, 'B'),
    netIn: source(3, 1e9, 'bps'), netOut: source(4, 1e9, 'bps'),
  };
  const volumes: Volume[] = [2, 6, 7].map((id, index) => ({
    ...source(id, [vm ? 128 : 512, 1024, 2048][index] * 2 ** 30, 'B'),
    label: ['/', '/data', '/backup'][index], value: values[id],
  }));
  const parsed = parseZabbixItemsToMetrics(items);
  volumes.push(...(parsed.volumes ?? []).filter(v => v.datastoreId));
  const interfaces = parsed.interfaces?.map(nic => ({ ...nic, speed: 1e9 }));
  const summary = applyRules({ sources, volumes, interfaces, cpu: values[0], memory: values[1], disk: values[2],
    netIn: values[3], netOut: values[4], netInUnits: 'bps', netOutUnits: 'bps' }, items, cached.sourceRules ?? {});
  return { ...cached, sample: true, ...summary, disk: summary.disk!,
    items, problems, itemsTotal: items.length, itemsUsable: items.length, itemsStored: items.length };
}

export function demoHistory(host: string, key: string, hours: number, end = demoTick()) {
  const index = hosts.get(host);
  const metric = specs.findIndex(([name]) => name === key);
  if (index == null || metric < 0 || (metric >= 8 && metric < 12 && (index >= 15 || index % 5 !== 4))) return null;
  const intervals = hours === 1 ? 120 : hours === 24 ? 288 : 336;
  const points = Array.from({ length: intervals + 1 }, (_, i) => {
    const clock = end - (intervals - i) * (hours * 3600 / intervals);
    return [clock, reading(index, metric, clock)];
  });
  return { points, sample: true, truncated: false, count: points.length };
}

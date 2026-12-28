import { prisma } from '../prisma.js';
import { splitHostIds } from '../utils/hostIds.js';
import { summarizeAlerts } from './assistantAlerts.js';
import { linkedStatusCache } from './linkedStatusCache.js';

type Device = { id: string; zabbixHostId: string | null };
type Signal = 'local' | 'shared' | 'earlier' | 'coincident' | 'multiple' | 'matching';
type Link = 'power' | 'network';
export type Cause = {
  deviceId: string; slot: number; relation: 'host' | 'vm' | Link;
  category: string; severity: number; startedAt: number | null; title: string; demo: boolean;
  signals: Signal[]; related: number;
};
export type Diagnosis = { candidates: Cause[]; checked: number; missing: number; truncated: boolean };
type Alarm = Omit<Cause, 'signals' | 'related'> & { eventId?: string; hostId: string };
type Sample = { status: string; metrics: string; updatedAt: Date };

const maxLinks = 64;
const maxHosts = 32;
const maxAlerts = 16;
const maxResults = 5;

async function neighbors(id: string, roomId: string) {
  const inRoom = { OR: [{ roomId, rackId: null }, { rack: { roomId } }] };
  const wires = await prisma.deviceConnection.findMany({
    where: { OR: [{ sourceDeviceId: id, targetDevice: inRoom }, { targetDeviceId: id, sourceDevice: inRoom }] },
    select: { sourceDeviceId: true, targetDeviceId: true, sourcePort: true, targetPort: true },
    orderBy: { id: 'asc' }, take: maxLinks + 1,
  });
  const links = new Map<string, Set<Link>>();
  for (const wire of wires.slice(0, maxLinks)) {
    const forward = wire.sourceDeviceId === id;
    const peer = forward ? wire.targetDeviceId : wire.sourceDeviceId;
    const local = forward ? wire.sourcePort : wire.targetPort;
    const remote = forward ? wire.targetPort : wire.sourcePort;
    if (peer === id) continue;
    const kinds = links.get(peer) ?? new Set<Link>();
    if (local.startsWith('Power Input') && remote.startsWith('Outlet')) kinds.add('power');
    if (local.startsWith('Port') && remote.startsWith('Port')) kinds.add('network');
    if (kinds.size) links.set(peer, kinds);
  }
  const peers = links.size ? await prisma.device.findMany({
    where: { ...inRoom, id: { in: [...links.keys()] } }, select: { id: true, zabbixHostId: true }, orderBy: { id: 'asc' },
  }) : [];
  return { peers, links, truncated: wires.length > maxLinks };
}

function problems(sample: Sample | undefined, demo: boolean, now: number, intervalSec: number, scope: string): unknown[] | undefined {
  if (!sample) return;
  if (!demo) {
    const age = now - sample.updatedAt.getTime();
    if (scope === 'offline' || !Number.isFinite(age) || Math.abs(age) > Math.max(90, intervalSec * 3) * 1000) return;
  }
  try {
    const row = JSON.parse(sample.metrics);
    if (!demo && row.interfaceAliasScope !== scope) return;
    if (row.monitoringIssue === 'disabled' || row.monitoringIssue === 'unavailable') return;
    if (Array.isArray(row.problems)) {
      if (!row.problems.length && (sample.status === 'UNKNOWN' || row.monitoringIssue)) return;
      return row.problems;
    }
    if (sample.status === 'OK' && !row.monitoringIssue && row.problems === undefined) return [];
  } catch { return; }
}

function activeAlert(item: unknown, now: number) {
  if (!item || typeof item !== 'object') return;
  const p = item as Record<string, unknown>;
  if (typeof p.name !== 'string' || !p.name.trim() || typeof p.severity !== 'number' || p.maintenance || p.suppressed) return;
  const title = p.name.trim().slice(0, 350);
  const { fields } = summarizeAlerts('', [{ name: title, severity: p.severity }], [], () => null, false, true);
  const incident = fields.incidents?.[0];
  if (!incident) return;
  const start = Number(p.clock) * 1000;
  const startedAt = Number.isSafeInteger(start) && start > 0 && start <= now ? start : null;
  const eventId = typeof p.eventid === 'string' && p.eventid && p.eventid !== '0' ? p.eventid : undefined;
  return { eventId, title, startedAt, category:incident.category, severity:incident.severity };
}

function compatible(source: Alarm, symptom: Alarm) {
  if (source.relation === 'network' || source.relation === 'power') {
    const affected = ['availability', 'network', 'monitoring_agent'].includes(symptom.category);
    return source.relation === 'network'
      ? affected && ['network', 'availability', 'power'].includes(source.category)
      : (affected || symptom.category === 'power') && ['power', 'availability'].includes(source.category);
  }
  if (source.category !== 'other' && source.category === symptom.category) return true;
  return source.relation === 'host' && ['power','network','cpu','memory','storage','temperature','availability'].includes(source.category)
    && ['availability','monitoring_agent','service'].includes(symptom.category);
}

function rank(alarms: Alarm[], id: string) {
  const local = alarms.filter(alert => alert.deviceId === id);
  const ranked: { cause: Cause; priority: number }[] = [];
  for (const alarm of alarms) {
    const { hostId, eventId, ...evidence } = alarm;
    const signals = new Set<Signal>();
    if (alarm.deviceId === id) signals.add('local');
    const matches = new Set<string>();
    for (const symptom of local) {
      if (hostId === symptom.hostId || symptom.demo !== alarm.demo) continue;
      const shared = eventId && eventId === symptom.eventId;
      const delay = alarm.startedAt && symptom.startedAt ? symptom.startedAt - alarm.startedAt : null;
      const earlier = delay !== null && delay > 0 && delay <= 900_000;
      const coincident = delay !== null && Math.abs(delay) <= 120_000;
      const matching = compatible(alarm, symptom);
      if (!shared && !(matching && (earlier || coincident))) continue;
      matches.add(symptom.hostId);
      if (shared) signals.add('shared');
      if (earlier) signals.add('earlier');
      if (coincident) signals.add('coincident');
      if (matching) signals.add('matching');
    }
    if (!signals.size) continue;
    if (matches.size > 1) signals.add('multiple');
    const priority = Number(signals.has('shared')) * 8 + Number(signals.has('multiple')) * 4
      + Number(signals.has('earlier')) * 2 + Number(signals.has('coincident'));
    ranked.push({ cause: { ...evidence, signals: [...signals], related: matches.size }, priority });
  }
  ranked.sort((a,b) => b.priority - a.priority || b.cause.severity - a.cause.severity
    || (b.cause.startedAt ?? 0) - (a.cause.startedAt ?? 0));
  return ranked.map(item => item.cause);
}

export async function rootCauses(device: Device, now: number, intervalSec: number, scope: string, roomId: string): Promise<Diagnosis> {
  const { peers, links, truncated: limited } = await neighbors(device.id, roomId);
  let truncated = limited;
  const slots = splitHostIds(device.zabbixHostId);
  if (slots.length > maxHosts) truncated = true;
  const devices = [
    { id:device.id, ids:slots.slice(0, maxHosts) },
    ...peers.map(row => ({ id:row.id, ids:splitHostIds(row.zabbixHostId).slice(0, 1) })),
  ];
  const cache = await linkedStatusCache(devices.map(row => ({ zabbixHostId: row.ids.join(',') })));
  const alarms: Alarm[] = [];
  const seen = new Set<string>();
  let missing = 0;
  for (const { id, ids } of devices) {
    let incomplete = !ids.length;
    for (const [i, hostId] of ids.entries()) {
      const demo = hostId.startsWith('demo:');
      const list = problems(cache.get(hostId), demo, now, intervalSec, scope);
      if (!list) { incomplete = true; continue; }
      if (seen.has(hostId)) continue;
      seen.add(hostId);
      if (list.length > maxAlerts) truncated = true;
      const distinct = new Set<string>();
      for (const item of list.slice(0, maxAlerts)) {
        const alert = activeAlert(item, now);
        if (!alert) continue;
        const key = alert.eventId ?? JSON.stringify([alert.title,alert.startedAt]);
        if (distinct.has(key)) continue;
        distinct.add(key);
        const paths = links.get(id);
        const relation = !paths ? (i ? 'vm' : 'host')
          : paths.has('power') && (!paths.has('network') || alert.category === 'power') ? 'power' : 'network';
        alarms.push({ ...alert, deviceId:id, slot:i+1, relation, demo, hostId });
      }
    }
    if (incomplete) missing++;
  }
  const candidates = rank(alarms, device.id);
  return { candidates: candidates.slice(0, maxResults), checked:devices.length, missing, truncated:truncated || candidates.length > maxResults };
}

import { prisma } from '../prisma.js';
import { splitHostIds } from '../utils/hostIds.js';
import { enrichDeviceWithStatus } from '../utils/metrics.js';
import { linkedStatusCache } from './linkedStatusCache.js';

const fields = ['cpu', 'memory', 'disk'] as const;
type Field = typeof fields[number];
type Device = { id: string; zabbixHostId: string | null; contractEndDate: string | null };
type StatusCache = Awaited<ReturnType<typeof linkedStatusCache>>;
type Reading = Record<Field, number | null> & {
  monitoringIssue?: string;
  unavailable?: string[];
  sources?: Partial<Record<Field, { key: string }>>;
  items?: Array<{ key: string; delay?: string; lastclock?: number }>;
};

export type HealthRow = Record<Field, number | null> & {
  id: string;
  score: number | null;
  issue: 'unlinked' | 'stale' | 'missing' | 'partial' | null;
  status: 'OK' | 'WARNING' | 'CRITICAL' | 'UNKNOWN';
  penalties: Record<Field | 'alert', number>;
  alarms: number;
  dueInDays: number | null;
  demo: boolean;
};

const day = 86_400_000;
function remaining(end: string | null, today: number) {
  if (!end || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return null;
  const date = new Date(end + 'T00:00:00Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== end) return null;
  return date.getTime() / day - today;
}

function expired(reading: Reading, field: Field, now: number) {
  const key = reading.sources?.[field]?.key;
  if (!key || !Array.isArray(reading.items)) return false;
  const item = reading.items.find(item => item?.key === key);
  if (!item?.lastclock) return false;
  const match = /^(\d+)([smhdw]?)$/.exec(item.delay ?? '');
  if (!match) return false;
  const seconds = Number(match[1]) * ({ s: 1, m: 60, h: 3600, d: 86400, w: 604800 }[match[2]] ?? 1);
  return seconds > 0 && now / 1000 - item.lastclock > Math.max(900, seconds * 3);
}

function deduction(value: number | null) {
  if (value === null || value < 80) return 0;
  return value >= 95 ? 15 : value >= 90 ? 10 : 5;
}

export function freshStatus(device: Pick<Device,'zabbixHostId'>, cache: StatusCache, now: number, intervalSec: number, configured: boolean) {
  const maxAge = Math.max(90, 3 * intervalSec) * 1000;
  const ids = splitHostIds(device.zabbixHostId);
  const fresh: StatusCache = new Map();
  let stale = false;
  for (const id of ids) {
    const entry = cache.get(id);
    if (!entry) continue;
    if (!id.startsWith('demo:')) {
      if (!configured) continue;
      const age = now - entry.updatedAt.getTime();
      if (!Number.isFinite(age) || Math.abs(age) > maxAge) {
        stale = true;
        continue;
      }
    }
    fresh.set(id, entry);
  }
  const { status, metrics } = enrichDeviceWithStatus(device, fresh);
  return { ids, stale, status, metrics };
}

export function healthRows(devices: Device[], cache: StatusCache, now: number, intervalSec: number, configured: boolean): HealthRow[] {
  const today = Math.floor((now + 8 * 3600_000) / day);
  return devices.map(device => {
    const reading = freshStatus(device,cache,now,intervalSec,configured);
    const { ids, metrics } = reading;
    let stale = reading.stale;
    const hosts: { status: HealthRow['status']; metrics: Reading }[] = metrics.linkedHosts;
    const peaks: Record<Field, number | null> = { cpu: null, memory: null, disk: null };
    let missing = false;
    let severity = 0;
    for (const host of hosts) {
      if (host.status === 'CRITICAL') severity = Math.max(severity, 4);
      if (host.status === 'WARNING') severity = Math.max(severity, 2);
      if (host.status === 'UNKNOWN' || host.metrics.monitoringIssue) {
        missing = true;
        continue;
      }
      for (const field of fields) {
        const value = host.metrics[field];
        const unavailable = host.metrics.unavailable;
        if (value == null || (Array.isArray(unavailable) && unavailable.includes(field))) {
          missing = true;
        } else if (expired(host.metrics, field, now)) {
          stale = true;
        } else {
          peaks[field] = Math.max(peaks[field] ?? 0, value);
        }
      }
    }

    const seen = new Set<string>();
    let alarms = 0;
    for (const problem of Array.isArray(metrics.problems) ? metrics.problems : []) {
      if (!Number.isInteger(problem.severity) || problem.severity < 2 || problem.severity > 5) continue;
      severity = Math.max(severity, problem.severity);
      if (problem.eventid && seen.has(problem.eventid)) continue;
      if (problem.eventid) seen.add(problem.eventid);
      alarms++;
    }
    const issue = !ids.length ? 'unlinked' : stale ? 'stale'
      : fields.every(field => peaks[field] === null) ? 'missing' : missing ? 'partial' : null;
    const penalties = {
      alert: Math.min(55, [0, 0, 15, 25, 40, 50][severity] + Math.max(0, alarms - 1) * 5),
      cpu: deduction(peaks.cpu), memory: deduction(peaks.memory), disk: deduction(peaks.disk),
    };
    return {
      id: device.id, demo: ids.some(id => id.startsWith('demo:')),
      status: severity >= 4 ? 'CRITICAL' : severity >= 2 ? 'WARNING' : issue ? 'UNKNOWN' : 'OK',
      score: issue ? null : 100 - penalties.alert - penalties.cpu - penalties.memory - penalties.disk,
      issue, ...peaks, penalties, alarms, dueInDays: remaining(device.contractEndDate, today),
    };
  });
}

export async function healthSnapshot(now: number, intervalSec: number, configured: boolean, scope?:string): Promise<HealthRow[]> {
  const devices = await prisma.device.findMany({ select: { id: true, zabbixHostId: true, contractEndDate: true } });
  return healthRows(devices, await scopedStatusCache(devices,scope), now, intervalSec, configured);
}

export async function scopedStatusCache(devices: Pick<Device,'zabbixHostId'>[], scope?: string) {
  const cache = await linkedStatusCache(devices);
  if (scope) for (const [id,entry] of cache) {
    if (id.startsWith('demo:')) continue;
    try {
      const origin = JSON.parse(entry.metrics).interfaceAliasScope;
      if (origin && origin !== scope) cache.delete(id);
    } catch { cache.delete(id); }
  }
  return cache;
}

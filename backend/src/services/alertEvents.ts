import { splitHostIds } from '../utils/hostIds.js';
import { demoMetrics } from './demoTelemetry.js';
import type { ZabbixClient } from './zabbix.js';

type Binding = { id: string; zabbixHostId: string | null };
type Feed = Pick<ZabbixClient, 'recentEvents' | 'recoveryClocks'>;
type Alert = {
  id: string; name: string; severity: number; startedAt: number;
  recoveredAt: number | null; recovered: boolean;
  acknowledged: boolean; suppressed: boolean; maintenance: boolean;
  deviceIds: string[]; repeats: number; demo: boolean; cachedAt?: number;
};
const limit = 200;
const validId = /^[1-9]\d*$/;
const enabled = (value: unknown) => value === true || value === 1 || value === '1';
const validTime = (ms: number) => Number.isSafeInteger(ms) && ms > 0 && ms <= 8640000000000000;

export async function alertTimeline(
  devices: Binding[], cache: ReadonlyMap<string, { metrics: string; updatedAt?: Date }>, provider?: Feed, scope?: string,
) {
  const bindings = new Map<string, Set<string>>();
  for (const device of devices) {
    for (const host of splitHostIds(device.zabbixHostId)) {
      if (!validId.test(host) && !host.startsWith('demo:')) continue;
      const ids = bindings.get(host) ?? new Set<string>();
      ids.add(device.id);
      bindings.set(host, ids);
    }
  }
  const hosts = [...bindings.keys()].filter(host => validId.test(host));
  const alerts = new Map<string, Alert>();
  const triggers = new Map<string, string>();
  function add(item: Record<string, unknown>, linked: string[], history = false, recovery?: number) {
    if (typeof item?.name !== 'string' || !/^[0-5]$/.test(String(item.severity))) return;
    const start = Number(item.clock) * 1000;
    if (!validTime(start)) return;
    const demo = linked[0]?.startsWith('demo:') === true;
    const deviceIds = new Set(linked.flatMap(host => [...(bindings.get(host) ?? [])]));
    if (!deviceIds.size) return;
    const remoteId = typeof item.eventid === 'string' ? item.eventid : '';
    const id = validId.test(remoteId) && !demo ? remoteId
      : JSON.stringify([linked[0], remoteId || item.name.slice(0, 350), start]);
    const previous = alerts.get(id);
    previous?.deviceIds.forEach(device => deviceIds.add(device));
    const recovered = history && validId.test(String(item.r_eventid));
    const end = Number(recovery) * 1000;
    alerts.set(id, {
      id, name: item.name.slice(0, 350), severity: Number(item.severity), startedAt: start,
      recovered, recoveredAt: recovered && validTime(end) && end >= start ? end : null,
      acknowledged: enabled(item.acknowledged ?? previous?.acknowledged),
      suppressed: enabled(item.suppressed ?? (!recovered && previous?.suppressed)),
      maintenance: !recovered && (enabled(item.maintenance) || !!previous?.maintenance),
      deviceIds: [...deviceIds], demo, repeats: 1,
      cachedAt: history || demo ? undefined : cache.get(linked[0])?.updatedAt?.getTime() || 0,
    });
    if (!demo && validId.test(String(item.objectid))) triggers.set(id, String(item.objectid));
  }
  for (const host of bindings.keys()) {
    const snapshot = cache.get(host);
    if (!snapshot) continue;
    try {
      const reading = JSON.parse(snapshot.metrics);
      if (scope && reading.interfaceAliasScope && reading.interfaceAliasScope !== scope) continue;
      const metrics = host.startsWith('demo:') ? demoMetrics(host, reading) : reading;
      if (Array.isArray(metrics?.problems)) {
        for (const item of metrics.problems) add(item, [host]);
      }
    } catch { continue; }
  }

  let source: 'demo' | 'cached' | 'history' = !hosts.length && bindings.size ? 'demo' : 'cached';
  let truncated = false;
  if (provider && hosts.length) {
    const since = Math.floor(Date.now() / 1000) - 7 * 86400;
    const rows = await provider.recentEvents(hosts, limit + 1, since).catch(() => null);
    if (rows) {
      source = 'history';
      truncated = rows.length > limit;
      const ids = [...new Set<string>(rows.map(row => String(row.r_eventid)).filter(id => validId.test(id)))];
      const clocks = ids.length ? await provider.recoveryClocks(hosts, ids).catch(() => null) : null;
      for (const row of rows) {
        add(row, row.hosts.map((host: {hostid: string}) => host?.hostid).filter((id:string) => validId.test(id)),
          true, clocks?.get(String(row.r_eventid)));
      }
    }
  }
  const latest = (a: Alert, b: Alert) => b.startedAt - a.startedAt || b.id.localeCompare(a.id);
  const events = [...alerts.values()].sort((a, b) => Number(a.recovered) - Number(b.recovered) || latest(a, b))
    .slice(0, limit).sort(latest);
  const totals = new Map<string, number>();
  for (const event of events) {
    const trigger = triggers.get(event.id);
    if (trigger) totals.set(trigger, (totals.get(trigger) ?? 0) + 1);
  }
  for (const event of events) event.repeats = totals.get(triggers.get(event.id) ?? '') ?? 1;
  return { source, asOf: Date.now(), truncated: truncated || alerts.size > limit, events };
}

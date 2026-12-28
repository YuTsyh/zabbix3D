import type { CapacityRow } from '../hooks/useCapacity';
import type { OperationRow, Operations, QueueFilter } from './operations';

export type DailySource = 'live' | 'stale' | 'offline' | 'pending' | 'demo';
export type DailySummary = ReturnType<typeof dailySummary>;
export type PanelFilter = QueueFilter | keyof DailySummary['lists'];
type Host = NonNullable<NonNullable<OperationRow['device']['metrics']>['linkedHosts']>[number];
type Issue = 'stale' | 'offline' | 'pending' | 'missing';
type Projection = CapacityRow['forecasts'][number];

function cacheIssue(host: Host, source: DailySource, now: number, maxAge: number): Issue | undefined {
  if (source === 'demo') {
    if (!host.hostId.startsWith('demo:')) return 'offline';
  } else if (source === 'live') {
    if (host.cachedAt == null || !Number.isFinite(host.cachedAt)) return 'missing';
    if (Math.abs(now - host.cachedAt) > maxAge * 1000) return 'stale';
  } else return source;
}

function projectedHours(point: Projection) {
  const { criticalHours, current, quality } = point;
  if (current === null || criticalHours === null) return;
  if (criticalHours === 0 && current >= 95 && ['ready', 'sparse', 'gap', 'noisy'].includes(quality)) return 0;
  if (quality === 'ready' && criticalHours > 0 && criticalHours <= 168) return criticalHours;
}

export function dailySummary(data: Operations, source: DailySource, now: number, maxAge: number,
  pins: string[], capacity: ReadonlyMap<string, CapacityRow>) {
  const issues = new Map<string, Issue>();
  const alerts = new Map<string, { status: 'WARNING' | 'CRITICAL'; name?: string }>();
  const primaryMissing = new Set<string>();
  const available = source === 'live' || source === 'demo';
  for (const row of data.lists.all) {
    const hosts = row.device.metrics?.linkedHosts ?? [];
    if (!hosts.length) {
      issues.set(row.id, source === 'live' || source === 'demo' ? 'missing' : source);
      primaryMissing.add(row.id);
    }
    hosts.forEach((host, index) => {
      const expired = cacheIssue(host, source, now, maxAge);
      const issue = expired ?? (host.status === 'UNKNOWN' || host.metrics?.monitoringIssue ? 'missing' : undefined);
      if (issue) {
        if (!index) primaryMissing.add(row.id);
        if (!issues.has(row.id) || issue === 'stale') issues.set(row.id, issue);
      }
      if (!expired && (host.status === 'WARNING' || host.status === 'CRITICAL')) {
        const own = hosts.length === 1 || row.alarm?._hostId === host.hostId;
        if (own || !alerts.has(row.id) || alerts.get(row.id)?.status === 'WARNING' && host.status === 'CRITICAL') {
          alerts.set(row.id, { status: host.status, name: own ? row.alarm?.name : undefined });
        }
      }
    });
  }
  const pinned = pins.flatMap(id => {
    const row = data.byId.get(id);
    return row?.monitored ? [row] : [];
  });
  const crossings = new Map<string, { metric: Projection['metric']; hours: number }>();
  const incomplete = new Set<string>();
  let loading = 0;
  for (const row of pinned) {
    const result = capacity.get(row.id);
    if (primaryMissing.has(row.id)) {
      incomplete.add(row.id);
      continue;
    }
    if (!result || result.binding !== row.device.zabbixHostId) {
      loading++;
      continue;
    }
    if (result.forecasts.length < 3 || result.forecasts.some(f => f.quality !== 'ready' || f.current === null)) {
      incomplete.add(row.id);
    }
    for (const point of result.forecasts) {
      const hours = projectedHours(point);
      if (hours !== undefined && hours < (crossings.get(row.id)?.hours ?? Infinity)) {
        crossings.set(row.id, { metric: point.metric, hours });
      }
    }
  }
  const priority = (row: OperationRow) => alerts.get(row.id)?.status === 'CRITICAL' ? 0 : 1;
  const attention = data.lists.all.filter(row => alerts.has(row.id))
    .sort((a, b) => priority(a) - priority(b) || (b.alarm?.severity ?? 0) - (a.alarm?.severity ?? 0));
  const alertsKnown = available && (attention.length > 0 || issues.size < data.lists.all.length);
  const lists = {
    priority: [...attention, ...data.lists.contracts.filter(row => !alerts.has(row.id))],
    attention,
    issues: data.lists.all.filter(row => issues.has(row.id)),
    capacity: pinned.filter(row => crossings.has(row.id))
      .sort((a,b) => crossings.get(a.id)!.hours - crossings.get(b.id)!.hours),
    pins: pinned,
  };
  return { lists, issues, alerts, crossings, available, alertsKnown, loading, incomplete };
}

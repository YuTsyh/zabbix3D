import { demoMetrics } from '../services/demoTelemetry.js';
/**
 * Shared metrics utilities for device status enrichment.
 * Consolidates logic previously duplicated across assets.ts and status.ts.
 */

import { splitHostIds, splitHostNames } from './hostIds.js';
import { parseZabbixItemsToMetrics, sanitizeMetricPercent } from './parseZabbixMetrics.js';

export const DEFAULT_UNKNOWN_METRICS = {
  cpu: null as number | null,
  memory: null as number | null,
  disk: null as number | null,
  netIn: null as number | null,
  netOut: null as number | null
};

type StatusSeverity = 'OK' | 'WARNING' | 'CRITICAL' | 'UNKNOWN';

const SEVERITY_RANK: Record<StatusSeverity, number> = {
  OK: 0,
  UNKNOWN: 1,
  WARNING: 2,
  CRITICAL: 3
};

/**
 * Resolves the higher-severity status between two statuses.
 */
export function resolveStatusSeverity(current: StatusSeverity, incoming: StatusSeverity): StatusSeverity {
  return SEVERITY_RANK[incoming] > SEVERITY_RANK[current] ? incoming : current;
}

function maxNullable(a: number | null | undefined, b: number | null | undefined): number | null {
  const aa = sanitizeMetricPercent(a);
  const bb = sanitizeMetricPercent(b);
  if (aa == null && bb == null) return null;
  if (aa == null) return bb;
  if (bb == null) return aa;
  return Math.max(aa, bb);
}

/**
 * Enriches a device object with status and metrics from the Zabbix cache.
 * Handles comma-separated zabbixHostId / zabbixHostName (multiple hosts / VMs).
 *
 * Order of IDs is preserved: first host is primary (main telemetry bars),
 * remaining hosts appear under metrics.linkedHosts / virtualMachines.
 */
export function enrichDeviceWithStatus<T extends {
  zabbixHostId: string | null;
  zabbixHostName?: string | null;
}>(
  device: T,
  cacheMap: Map<string, { hostId: string; status: string; metrics: string; parsed?: object; updatedAt?: Date }>,
  aliases?: ReadonlyMap<string, string>
): T & { status: string; metrics: any } {
  if (!device.zabbixHostId) {
    return {
      ...device,
      status: 'UNKNOWN',
      metrics: { ...DEFAULT_UNKNOWN_METRICS, linkedHosts: [], virtualMachines: [] }
    };
  }

  // Support ASCII and full-width commas; keep empty name slots so index stays aligned with IDs
  const hostIds = splitHostIds(device.zabbixHostId);
  const hostNamesRaw = hostIds.length === 1
    ? [device.zabbixHostName?.trim()] : splitHostNames(device.zabbixHostName);

  // Preserve user order; include missing cache as UNKNOWN host slots
  const linkedHosts = hostIds.map((hId, idx) => {
    const c = cacheMap.get(hId);
    let parsed: any = { ...DEFAULT_UNKNOWN_METRICS };
    let status: StatusSeverity = 'UNKNOWN';
    if (c) {
      status = Object.hasOwn(SEVERITY_RANK, c.status) ? c.status as StatusSeverity : 'UNKNOWN';
      try {
        parsed = c.parsed ? { ...c.parsed } : JSON.parse(c.metrics);
        if (hId.startsWith('demo:')) parsed = demoMetrics(hId, parsed);
      } catch {
        if (status === 'OK') status = 'UNKNOWN';
        parsed = { ...DEFAULT_UNKNOWN_METRICS };
      }
      // Sanitize top-level bars (old cache may store VMware Hz as "cpu")
      let cpu = sanitizeMetricPercent(parsed?.cpu);
      let memory = sanitizeMetricPercent(parsed?.memory);
      let disk = sanitizeMetricPercent(parsed?.disk);

      // Only legacy caches need a reparse. New snapshots were scored before the item cap.
      if (!parsed?.sources && Array.isArray(parsed?.items) && parsed.items.length > 0) {
        const derived = parseZabbixItemsToMetrics(parsed.items);
        parsed.sources = derived.sources;
        for (const field of ['cpu', 'memory', 'disk']) {
          // Legacy snapshots don't record the configured key for an override.
          if (parsed.mapped?.[field] != null) delete parsed.sources[field];
        }
        for (const field of ['netIn', 'netOut'] as const) {
          if (derived.sources[field]) {
            parsed[field] = derived[field];
            parsed[field + 'Units'] = derived.sources[field]?.units;
          }
        }
        const dCpu = sanitizeMetricPercent(derived.cpu);
        const dMem = sanitizeMetricPercent(derived.memory);
        const dDisk = sanitizeMetricPercent(derived.disk);
        if (dCpu != null) cpu = dCpu;
        if (dMem != null) memory = dMem;
        if (dDisk != null) disk = dDisk;
      }

      cpu = sanitizeMetricPercent(parsed?.mapped?.cpu) ?? cpu;
      memory = sanitizeMetricPercent(parsed?.mapped?.memory) ?? memory;
      disk = sanitizeMetricPercent(parsed?.mapped?.disk) ?? disk;
      parsed = { ...parsed, cpu, memory, disk };
    }
    // Prefer device field (same index as host id), then name embedded in cache by sync
    const nameFromDevice = hostNamesRaw[idx] && hostNamesRaw[idx].length > 0 ? hostNamesRaw[idx] : null;
    const nameFromCache =
      (typeof parsed?.hostName === 'string' && parsed.hostName.trim())
      || (typeof parsed?.hostname === 'string' && parsed.hostname.trim())
      || (typeof parsed?.name === 'string' && parsed.name.trim())
      || null;
    const alias = aliases?.get(hId);
    return {
      hostId: hId,
      cachedAt: hId.startsWith('demo:') ? undefined : c?.updatedAt?.getTime(),
      hostName: alias || nameFromDevice || nameFromCache || hId,
      ...(alias && { originalHostName: nameFromCache || nameFromDevice || hId }),
      status,
      isPrimary: idx === 0,
      metrics: parsed
    };
  });

  if (linkedHosts.length === 0) {
    return {
      ...device,
      status: 'UNKNOWN',
      metrics: { ...DEFAULT_UNKNOWN_METRICS, linkedHosts: [], virtualMachines: [] }
    };
  }

  const finalStatus = linkedHosts.reduce<StatusSeverity>(
    (status, host) => resolveStatusSeverity(status, host.status), 'OK',
  );

  const primary = linkedHosts[0];
  const mainMetrics = primary?.metrics || DEFAULT_UNKNOWN_METRICS;

  // Peak util across all linked hosts (useful for multi-VM physical hosts)
  let peakCpu: number | null = null;
  let peakMem: number | null = null;
  let peakDisk: number | null = null;
  for (const h of linkedHosts) {
    peakCpu = maxNullable(peakCpu, h.metrics?.cpu ?? null);
    peakMem = maxNullable(peakMem, h.metrics?.memory ?? null);
    peakDisk = maxNullable(peakDisk, h.metrics?.disk ?? null);
  }

  // Merge problems from all hosts (dedupe by name+clock when present)
  const allProblems: any[] = [];
  const seen = new Set<string>();
  for (const h of linkedHosts) {
    const list = Array.isArray(h.metrics?.problems) ? h.metrics.problems : [];
    for (const p of list) {
      const k = JSON.stringify([h.hostId, p?.name || '', p?.clock ?? '', p?.eventid ?? '']);
      if (seen.has(k)) continue;
      seen.add(k);
      allProblems.push({ ...p, _hostId: h.hostId, _hostName: h.hostName });
    }
  }

  allProblems.sort((a, b) => b.severity - a.severity || b.clock - a.clock);
  const secondary = linkedHosts.slice(1);

  return {
    ...device,
    status: finalStatus,
    metrics: {
      ...mainMetrics,
      // Prefer primary host bars; surface peaks for multi-host at-a-glance
      cpu: mainMetrics.cpu ?? peakCpu,
      memory: mainMetrics.memory ?? peakMem,
      disk: mainMetrics.disk ?? peakDisk,
      problems: allProblems.length > 0 ? allProblems : (mainMetrics.problems || []),
      hostCount: linkedHosts.length,
      peakCpu,
      peakMemory: peakMem,
      peakDisk,
      linkedHosts,
      // Back-compat: secondary hosts as "virtualMachines"
      virtualMachines: secondary.map(h => ({
        hostId: h.hostId,
        hostName: h.hostName,
        ...(h.originalHostName && { originalHostName: h.originalHostName }),
        status: h.status,
        metrics: h.metrics
      }))
    }
  };
}

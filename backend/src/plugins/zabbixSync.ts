import { FastifyInstance } from 'fastify';
import { connectionInfo, defaults, loadOptions, type Options } from '../services/zabbixSettings.js';
import fp from 'fastify-plugin';
import { ZabbixClient } from '../services/zabbix.js';
import { prisma } from '../prisma.js';
import { splitHostIds } from '../utils/hostIds.js';
import { filterZabbixItems } from '../utils/filterZabbixItems.js';
import { parseZabbixItemsToMetrics } from '../utils/parseZabbixMetrics.js';

declare module 'fastify' {
  interface FastifyInstance {
    zabbixSync: () => Promise<void>;
    syncOptions: () => Options;
    rescheduleSync: (options: Options) => void;
  }
}

/** Cap raw items stored per host in SQLite (parsing still uses full fetch). */
const MAX_STORED_ITEMS_PER_HOST = 80;

export type ZabbixSyncStatus = {
  ok: boolean;
  lastSuccessAt: string | null;
  lastAttemptAt: string | null;
  lastError: string | null;
  hostCount: number;
  durationMs: number | null;
};

let activeSync: Promise<void> | undefined;
let syncStatus: ZabbixSyncStatus = {
  ok: true,
  lastSuccessAt: null,
  lastAttemptAt: null,
  lastError: null,
  hostCount: 0,
  durationMs: null,
};

export function getZabbixSyncStatus(): ZabbixSyncStatus {
  return { ...syncStatus };
}

async function recordSyncTransition(healthy: boolean) {
  await prisma.$transaction(async tx => {
    const previous = await tx.systemLog.findFirst({
      where: { category: 'monitoring', action: { in: ['sync.failed', 'sync.recovered'] } }, orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
      select: { action: true }
    });
    if (healthy === (previous?.action !== 'sync.failed')) return;
    await tx.systemLog.create({ data: {
      category: 'monitoring', action: healthy ? 'sync.recovered' : 'sync.failed'
    } });
  });
}

// Both scheduled and manual requests observe the same completion or failure.
export function performSync(options = defaults()): Promise<void> {
  activeSync ??= runSync(options).finally(() => { activeSync = undefined; });
  return activeSync;
}

async function runSync(options: Options) {
  let hostCount = 0;
  const t0 = Date.now();
  syncStatus = {
    ...syncStatus,
    lastAttemptAt: new Date().toISOString(),
  };
  try {
    const client = new ZabbixClient({ timeoutMs: options.timeoutMs });

    const devices = await prisma.device.findMany({
      where: { zabbixHostId: { not: null } },
      select: { zabbixHostId: true },
    });

    const hostIds = Array.from(
      new Set(devices.flatMap((d) => splitHostIds(d.zabbixHostId)))
    );

    if (hostIds.length === 0) {
      syncStatus = {
        ok: true,
        lastSuccessAt: new Date().toISOString(),
        lastAttemptAt: syncStatus.lastAttemptAt,
        lastError: null,
        hostCount: 0,
        durationMs: Date.now() - t0,
      };
      return;
    }

    hostCount = hostIds.length;
    const problems = await client.fetchProblemsWithHosts(hostIds);
    const items = await client.fetchItems(hostIds, options.batchSize);
    const hostNameById = new Map<string, string>();
    const disabled = new Set<string>();
    let inventoryAvailable = false;
    try {
      for (const host of await client.fetchHosts(hostIds)) {
        if (String(host.status) === '1') disabled.add(String(host.hostid));
        hostNameById.set(String(host.hostid), String(host.name || host.host || host.hostid));
      }
      inventoryAvailable = true;
    } catch {
      // A missing display name must not discard valid metrics.
    }

    type Problem = { eventid?: string; name: string; severity: number; clock: number };
    const problemsByHost = new Map<string, Problem[]>();
    for (const problem of problems) {
      const summary = {
        eventid: problem.eventid,
        name: problem.name,
        severity: Number(problem.severity || 0),
        clock: Number(problem.clock || 0)
      };
      for (const id of new Set<string>(problem.hostIds)) {
        const group = problemsByHost.get(id) ?? [];
        group.push(summary);
        problemsByHost.set(id, group);
      }
    }

    const hostItemsMap: Record<string, any[]> = Object.create(null);
    for (const item of items) {
      if (!hostItemsMap[item.hostid]) {
        hostItemsMap[item.hostid] = [];
      }
      hostItemsMap[item.hostid].push(item);
    }

    const upsertPromises = hostIds.map((hostId) => {
      const hostProblems = problemsByHost.get(hostId) ?? [];
      const severity = hostProblems.reduce((highest, problem) => Math.max(highest, problem.severity), 0);

      const hostItems = hostItemsMap[hostId] || [];
      // Drop empty / not-supported / disabled / never-collected before parse + store
      const { usable: usableItems, counts: itemFilterCounts } = filterZabbixItems(hostItems);
      // Parse from usable set only (still full usable list, not the capped store list)
      const { cpu, memory, disk, netIn, netOut, netInUnits, netOutUnits } = parseZabbixItemsToMetrics(usableItems);

      // Store capped list for UI key browser (only items with real values).
      // Pin telemetry-critical keys first so re-parse from cache can recover bars.
      const itemScore = (it: any): number => {
        const k = String(it.key_ || '').toLowerCase();
        const u = String(it.units || '').toLowerCase();
        let s = 0;
        if (k.includes('system.cpu.util')) s += 200;
        if (k.includes('cpu.usage.perf') || k.includes('cpu.utilization')) s += 190;
        if (k.includes('system.cpu.usage')) s += 185;
        if (k.includes('vm.memory.size[pused]') || k.includes('[pused]')) s += 180;
        if (k.includes('vm.memory.size[pavailable]')) s += 170;
        if (k.includes('vm.memory.util')) s += 165;
        if (k.includes('vmware.hv.memory.used') || k.includes('vmware.hv.memory.size')) s += 160;
        if (k.includes('vm.memory.size[used]') || k.includes('vm.memory.size[total]')) s += 155;
        if (k.includes('vfs.fs.size') && k.includes('pused')) s += 150;
        // Capacity helpers so re-parse can turn Hz → %
        if (k.includes('hw.cpu.num') || k.includes('system.cpu.num')) s += 145;
        if (k.includes('hw.cpu.freq') || k.includes('cpu.freq')) s += 145;
        if (k.includes('perf_counter') && k.includes('processor')) s += 140;
        if (u === '%' || u.includes('%')) s += 40;
        if (String(it.lastvalue ?? '').length > 0) s += 5;
        // Keep raw VMware Hz (with capacity keys) but below percent keys
        if (
          (k.includes('vmware.hv.cpu.usage') || k.includes('vmware.vm.cpu.usage'))
          && !k.includes('perf')
        ) {
          s += 30; // still store for Hz/% conversion; percent keys score higher
        }
        return s;
      };
      const sortedItems = usableItems
        .map(item => ({ item, score: itemScore(item) }))
        .sort((a, b) => b.score - a.score);
      const rawItems = sortedItems.slice(0, MAX_STORED_ITEMS_PER_HOST).map(({ item }) => ({
        name: item.name,
        key: item.key_,
        value: item.lastvalue,
        units: item.units,
      }));

      const hostName = hostNameById.get(String(hostId)) || null;
      // Absence of active triggers alone is insufficient evidence of a healthy host.
      // A failed optional host lookup must not invalidate usable item data.
      const monitoringIssue = inventoryAvailable && !hostName ? 'unavailable'
        : disabled.has(hostId) ? 'disabled'
        : !usableItems.length ? 'no_values' : null;
      const status = severity >= 4 ? 'CRITICAL' : severity >= 2 ? 'WARNING'
        : monitoringIssue ? 'UNKNOWN' : 'OK';
      const metricsPayload = {
        monitoringIssue,
        cpu,
        memory,
        disk,
        netIn,
        netOut,
        netInUnits,
        netOutUnits,
        problems: hostProblems,
        items: rawItems,
        /** All items returned for this host before usability filter */
        itemsTotal: hostItems.length,
        /** Items with a real value (after filter, before 80-cap) */
        itemsUsable: usableItems.length,
        /** Stored in cache for UI (≤ MAX_STORED) */
        itemsStored: rawItems.length,
        /** Skipped as empty / not supported / disabled / never collected */
        itemsSkipped: itemFilterCounts.skipped,
        itemsSkipReasons: {
          emptyValue: itemFilterCounts.emptyValue,
          notSupported: itemFilterCounts.notSupported,
          disabled: itemFilterCounts.disabled,
          neverCollected: itemFilterCounts.neverCollected,
        },
        hostName,
      };

      const metrics = JSON.stringify(metricsPayload);
      return prisma.zabbixStatusCache.upsert({
        where: { hostId },
        create: { hostId, status, metrics },
        update: { status, metrics },
      });
    });

    await prisma.$transaction(upsertPromises);
    await recordSyncTransition(true);

    syncStatus = {
      ok: true,
      lastSuccessAt: new Date().toISOString(),
      lastAttemptAt: syncStatus.lastAttemptAt,
      lastError: null,
      hostCount: hostIds.length,
      durationMs: Date.now() - t0,
    };
  } catch (err) {
    syncStatus = {
      ...syncStatus, ok: false, hostCount, durationMs: Date.now() - t0,
      lastError: 'Unable to refresh Zabbix data'
    };
    await recordSyncTransition(false);
    throw err;
  }
}

async function zabbixSyncPlugin(app: FastifyInstance) {
  let options = defaults();
  let timer: ReturnType<typeof setInterval> | undefined;
  function schedule(next: Options) {
    clearInterval(timer);
    options = { ...next };
    if (!connectionInfo().configured || process.env.NODE_ENV === 'test') return;
    timer = setInterval(() => {
      void performSync(options).catch(() => app.log.error('Zabbix background sync failed'));
    }, options.intervalSec * 1000);
  }
  app.decorate('syncOptions', () => ({ ...options }));
  app.decorate('rescheduleSync', schedule);
  app.decorate('zabbixSync', () => performSync(options));
  if (process.env.NODE_ENV !== 'test') {
    schedule(await loadOptions());
  }
  app.addHook('onClose', async () => {
    clearInterval(timer);
    await activeSync?.catch(() => undefined);
  });
}

export default fp(zabbixSyncPlugin as any);

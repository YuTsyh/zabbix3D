import type { FastifyInstance } from 'fastify';
import { splitHostIds } from '../utils/hostIds.js';
import { prisma } from '../prisma.js';
import { interfaceSourceScope } from './zabbixConnection.js';

type Bindings = readonly { zabbixHostId: string | null }[];
type Reading = { hostId: string; status: string; metrics: string; updatedAt: Date; parsed?: object };

export function monitoringSite(app: FastifyInstance) {
  return app.monitoring.info().configured ? interfaceSourceScope(app.monitoring.get()) : 'offline';
}

// Only read caches referenced by the devices in this response. Prior bindings may
// leave cached metrics in SQLite for a long time; they don't belong on this path.
export async function linkedStatusCache(devices: Bindings) {
  const ids = [...new Set(devices.flatMap(device => splitHostIds(device.zabbixHostId)))];
  const cacheMap = new Map<string, Reading>();
  // Keep comfortably below SQLite's bound-variable limit for large inventories.
  for (let offset = 0; offset < ids.length; offset += 500) {
    const rows = await prisma.zabbixStatusCache.findMany({
      where: { hostId: { in: ids.slice(offset, offset + 500) } },
      select: { hostId: true, status: true, metrics: true, updatedAt: true },
    });
    for (const row of rows) cacheMap.set(row.hostId, row);
  }
  return cacheMap;
}

export async function scopedStatusCache(devices: Bindings, site: string | undefined) {
  const cache = await linkedStatusCache(devices);
  for (const [id, row] of cache) {
    if (id.startsWith('demo:')) continue;
    try {
      const parsed = JSON.parse(row.metrics);
      const matches = site === 'offline' ? parsed.interfaceAliasScope === undefined
        : site && parsed.interfaceAliasScope === site;
      if (matches && typeof parsed === 'object' && !Array.isArray(parsed)) {
        row.parsed = parsed;
        continue;
      }
    } catch {}
    cache.delete(id);
  }
  return cache;
}

import { splitHostIds } from '../utils/hostIds.js';
import { prisma } from '../prisma.js';

// Only read caches referenced by the devices in this response. Prior bindings may
// leave cached metrics in SQLite for a long time; they don't belong on this path.
export async function linkedStatusCache(devices: readonly { zabbixHostId: string | null }[]) {
  const ids = [...new Set(devices.flatMap(device => splitHostIds(device.zabbixHostId)))];
  const cacheMap = new Map<string, { hostId: string; status: string; metrics: string; updatedAt: Date }>();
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

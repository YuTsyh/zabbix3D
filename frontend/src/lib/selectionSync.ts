/**
 * Keep dashboard selection stable when rooms poll refreshes.
 *
 * Critical: always re-bind from `prev.id` inside functional setState — never close over
 * an outer `selectedDevice` when rooms updates. A rooms effect scheduled while Node A was
 * selected can run *after* the user clicked Node B and would otherwise force-select Node A
 * again (flicker then jump back).
 */

type IdDevice = {
  id: string;
  status?: string | null;
  metrics?: unknown;
};

type IdRoom = {
  id: string;
  racks?: Array<{ devices?: IdDevice[] }>;
  devices?: IdDevice[];
};

export function findDeviceInRooms<R extends IdRoom>(
  rooms: readonly R[],
  deviceId: string
): { room: R; device: NonNullable<R['devices']>[number] | NonNullable<NonNullable<R['racks']>[number]['devices']>[number] } | null {
  for (const room of rooms) {
    for (const rack of room.racks || []) {
      for (const dev of rack.devices || []) {
        if (dev.id === deviceId) {
          return { room, device: dev as NonNullable<NonNullable<R['racks']>[number]['devices']>[number] };
        }
      }
    }
    for (const dev of room.devices || []) {
      if (dev.id === deviceId) {
        return { room, device: dev as NonNullable<R['devices']>[number] };
      }
    }
  }
  return null;
}

/** Prefer fresh rooms metrics; keep skip counts if poll omitted them. */
export function mergeDeviceMetrics(fromRooms: unknown, prev: unknown): unknown {
  if (fromRooms == null) return prev ?? null;
  if (prev == null || typeof prev !== 'object' || typeof fromRooms !== 'object') {
    return fromRooms;
  }
  const next = fromRooms as Record<string, unknown>;
  const old = prev as Record<string, unknown>;
  if (next.interfaceAliasScope !== old.interfaceAliasScope) return next;
  if (Array.isArray(next.linkedHosts) && Array.isArray(old.linkedHosts)) {
    const prior = old.linkedHosts;
    if (next.linkedHosts.some((host,i) =>
      host?.metrics?.interfaceAliasScope !== prior[i]?.metrics?.interfaceAliasScope)) return next;
  }
  // A poll that started before selection can contain only the summary.
  // Keep the separately loaded details until the next selected-host response.
  if (next.summaryOnly && !old.summaryOnly) return prev;
  return {
    ...next,
    itemsSkipped: next.itemsSkipped ?? old.itemsSkipped,
    itemsTotal: next.itemsTotal ?? old.itemsTotal,
    itemsUsable: next.itemsUsable ?? old.itemsUsable,
    itemsStored: next.itemsStored ?? old.itemsStored,
    itemsSkipReasons: next.itemsSkipReasons ?? old.itemsSkipReasons,
  };
}

/**
 * Merge latest rooms payload into the currently selected device.
 * Uses `prev.id` only — safe under concurrent user clicks + rooms poll.
 */
export function mergeSelectedDeviceFromRooms<D extends IdDevice>(
  prev: D | null,
  rooms: readonly IdRoom[],
  devicesStatus: Record<string, string | undefined> = {}
): D | null {
  if (!prev) return null;
  const found = findDeviceInRooms(rooms, prev.id);
  if (!found) return null;
  const fromRooms = found.device as D;
  const status =
    (fromRooms.status as string | undefined)
    || devicesStatus[fromRooms.id]
    || (prev.status as string | undefined)
    || 'UNKNOWN';
  const sameBinding = ('zabbixHostId' in fromRooms ? fromRooms.zabbixHostId : null)
    === ('zabbixHostId' in prev ? prev.zabbixHostId : null);
  const metrics = mergeDeviceMetrics(fromRooms.metrics, sameBinding ? prev.metrics : undefined);
  return {
    ...fromRooms,
    status,
    metrics,
  };
}

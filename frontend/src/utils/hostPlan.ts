import { normalizeSearchText } from './zabbixHostSearch';
import { splitHostIds } from './hostIds';

export type DirectoryHost = {
  hostid: string; name?: string; host?: string; status: string;
  hostgroups?: { name: string }[]; groups?: { name: string }[];
  tags?: { tag: string; value: string }[];
  interfaces?: { ip?: string; dns?: string }[];
};
export const groups = (h: DirectoryHost) => (h.hostgroups ?? h.groups ?? []).map(g => g.name);
export const tags = (h: DirectoryHost) => (h.tags ?? []).map(t => t.tag + (t.value ? '=' + t.value : ''));

export function planHosts(hosts: DirectoryHost[], rooms: any[]) {
  const devices = rooms.flatMap(room => [
    ...(room.devices ?? []), ...room.racks.flatMap((rack: any) => rack.devices),
  ]);
  const bound = new Set(devices.flatMap(d => splitHostIds(d.zabbixHostId)));
  const byName = new Map<string, any[]>();
  for (const device of devices) {
    const key = normalizeSearchText(device.name);
    const list = byName.get(key) ?? [];
    list.push(device);
    byName.set(key, list);
  }
  const claims = new Map<string, number>();
  const rows = hosts.map(h => {
    const name = h.name || h.host || '';
    const matches = [...new Set([h.name, h.host].filter(Boolean).flatMap(n => byName.get(normalizeSearchText(n!)) || []))];
    const match = matches[0];
    const blocked = bound.has(h.hostid) || String(h.status) !== '0' || !name.trim() || name.length > 128
      || name.includes(';;') || matches.length > 1 || match?.assetModel?.type === 'PDU' || !!splitHostIds(match?.zabbixHostId).length;
    if (match && !blocked) claims.set(match.id, (claims.get(match.id) || 0) + 1);
    return { hostId: h.hostid, name, deviceId: match?.id as string | undefined, target: match?.name, blocked };
  });
  return rows.filter(row => !row.blocked && (!row.deviceId || claims.get(row.deviceId) === 1));
}

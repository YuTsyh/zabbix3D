import type { CameraViewState } from '../components/scene/cameraTypes';
import type { DeviceData } from '../components/Device3D';
import type { RackData } from '../components/Rack3D';
import type { RoomData } from '../components/scene/roomTypes';
import { remainingContractDays } from '../utils/contractReminder';
import { splitHostIds } from '../utils/hostIds';

export type Health = NonNullable<DeviceData['status']>;
export type QueueFilter = Health | 'priority' | 'contracts' | 'gaps' | 'all';
export type Gap = { reason: 'pending' | 'disabled' | 'unavailable' | 'no_values'; host?: string };
type Problem = NonNullable<NonNullable<DeviceData['metrics']>['problems']>[number];
export interface OperationRow {
  id: string;
  name: string;
  device: DeviceData;
  room: RoomData;
  rack?: RackData;
  uPosition: number | null;
  status: Health;
  monitored: boolean;
  remaining: number | null;
  alarm?: Problem;
  alarmCount: number;
  gaps: Gap[];
  searchText: string;
}

export function monitoringGaps(device: DeviceData): Gap[] {
  if (!splitHostIds(device.zabbixHostId).length) return [];
  const hosts = device.metrics?.linkedHosts ?? [];
  if (!hosts.length) {
    if (device.status === 'UNKNOWN' || !device.status) return [{ reason: 'pending', host: device.zabbixHostName || undefined }];
    return [];
  }
  const gaps: Gap[] = [];
  for (const host of hosts) {
    const reason = host.metrics?.monitoringIssue;
    const name = host.hostName || host.hostId;
    if (reason === 'unavailable' || reason === 'disabled' || reason === 'no_values') {
      gaps.push({ reason, host: name });
    } else if (host.status === 'UNKNOWN') {
      gaps.push({ reason: 'pending', host: name });
    }
  }
  return gaps;
}

const compare = new Intl.Collator('zh-TW', { numeric: true }).compare;
export function byLocation(a: OperationRow, b: OperationRow) {
  return compare(a.room.name, b.room.name) || compare(a.room.id, b.room.id)
    || Number(!a.rack) - Number(!b.rack) || compare(a.rack?.name ?? '', b.rack?.name ?? '')
    || (b.uPosition ?? 0) - (a.uPosition ?? 0)
    || (a.device.y ?? 0) - (b.device.y ?? 0) || (a.device.x ?? 0) - (b.device.x ?? 0)
    || compare(a.name, b.name) || a.id.localeCompare(b.id);
}

export function buildOperations(
  rooms: RoomData[], day: number, days: number, statuses: Record<string, Health>,
) {
  const rows: OperationRow[] = [];
  const counts = { ok: 0, warning: 0, critical: 0, unknown: 0 };
  const byId = new Map<string, OperationRow>();
  function add(room: RoomData, device: DeviceData, rack?: RackData) {
    if (byId.has(device.id)) return;
    const monitored = splitHostIds(device.zabbixHostId).length > 0;
    const status = monitored ? statuses[device.id] ?? device.status ?? 'UNKNOWN' : 'UNKNOWN';
    const problems = monitored ? device.metrics?.problems ?? [] : [];
    const alarm = problems.reduce<Problem | undefined>((best, item) => {
      if (item.severity < 2) return best;
      return !best || item.severity > best.severity
        || (item.severity === best.severity && item.clock > best.clock) ? item : best;
    }, undefined);
    const row: OperationRow = {
      id: device.id, name: device.name, device, rack, room, status, monitored, uPosition: device.uPosition,
      remaining: remainingContractDays(device.contractEndDate, day, days),
      alarm, alarmCount: problems.filter(p => p.severity >= 2).length,
      gaps: monitoringGaps(device),
      searchText: [device.name, device.assetModel.name, room.name, rack?.name,
        device.uPosition ? 'U' + device.uPosition : '', device.zabbixHostName,
        ...device.metrics?.linkedHosts?.map(host => host.hostName) ?? [],
        ...problems.map(p => p.name)].filter(Boolean).join(' ').normalize('NFKC').toLowerCase(),
    };
    if (monitored) counts[status.toLowerCase() as keyof typeof counts]++;
    rows.push(row);
    byId.set(row.id, row);
  }
  for (const room of rooms) {
    for (const rack of room.racks) for (const device of rack.devices) add(room, device, rack);
    for (const device of room.devices ?? []) add(room, device);
  }
  const order: Record<Health, number> = { CRITICAL: 0, WARNING: 1, UNKNOWN: 2, OK: 3 };
  const byInspection = (a: OperationRow, b: OperationRow) =>
    (a.device.inspectionRank ?? Infinity) - (b.device.inspectionRank ?? Infinity) || byLocation(a, b);
  const byRisk = (a: OperationRow, b: OperationRow) => order[a.status] - order[b.status]
    || (b.alarm?.severity ?? 0) - (a.alarm?.severity ?? 0) || byInspection(a, b);
  const contracts = rows.filter(r => r.remaining !== null)
    .sort((a, b) => a.remaining! - b.remaining! || byRisk(a, b));
  const alarms = rows.filter(r => r.status === 'WARNING' || r.status === 'CRITICAL').sort(byRisk);
  const priority = [...alarms, ...contracts.filter(r => r.status !== 'WARNING' && r.status !== 'CRITICAL')];
  const inventory = rows.sort(byInspection);
  const all = inventory.filter(r => r.monitored);
  const gaps = all.filter(r => r.gaps.length);
  const lists: Record<QueueFilter, OperationRow[]> = {
    priority, contracts, gaps, all,
    OK: all.filter(r => r.status === 'OK'), UNKNOWN: all.filter(r => r.status === 'UNKNOWN'),
    CRITICAL: alarms.filter(r => r.status === 'CRITICAL'), WARNING: alarms.filter(r => r.status === 'WARNING'),
  };
  return { byId, counts, lists, inventory };
}
export type Operations = ReturnType<typeof buildOperations>;

export function searchOperations(all: OperationRow[], query: string, currentRoomId?: string) {
  const words = query.normalize('NFKC').trim().toLowerCase().split(/\s+/);
  return all.filter(row => words.every(word => row.searchText.includes(word)))
    .sort((a, b) => Number(b.room.id === currentRoomId) - Number(a.room.id === currentRoomId));
}

export function gapLabel(gap: Gap, zh: boolean): string {
  const labels = {
    unavailable: ['找不到主機或無權讀取', 'Host missing or inaccessible'],
    disabled: ['主機監控已停用', 'Host monitoring disabled'],
    no_values: ['沒有可用監控值', 'No usable readings'],
    pending: ['等候監控資料', 'Waiting for readings'],
  };
  return [labels[gap.reason][zh ? 0 : 1], gap.host].filter(Boolean).join(' · ');
}

export function contractLabel(days: number, zh: boolean): string {
  if (days < 0) return zh ? `已逾期 ${-days} 天` : `${-days}d overdue`;
  if (days === 0) return zh ? '今天到期' : 'Due today';
  return zh ? `${days} 天後到期` : `Exp ${days}d`;
}

export function locationLabel(row: OperationRow, zh: boolean) {
  const { device, room, rack } = row;
  const end = (device.uPosition ?? 1) + device.assetModel.heightU - 1;
  return rack
    ? `${room.name} · ${rack.name} · U${device.uPosition}${device.assetModel.heightU > 1 ? '–' + end : ''}`
    : `${room.name} · ${zh ? '地板' : 'Floor'} (${device.x ?? 0}, ${device.y ?? 0})`;
}

export function deviceView({ rack, device }: Pick<OperationRow, 'rack' | 'device'>): CameraViewState {
  const model = device.assetModel;
  const rackHeight = (model.heightU || 1) * 0.05;
  const height = rack ? rackHeight : (device.height || model.height || rackHeight);
  const x = rack?.x ?? device.x ?? 0;
  const z = rack?.y ?? device.y ?? 0;
  const y = (rack ? ((device.uPosition ?? 1) - 1) * 0.05 : device.z ?? 0) + height / 2;
  const yaw = ((rack?.rotation ?? device.rotation ?? 0) * Math.PI) / 180;
  const distance = rack ? Math.max(2.05, height * 1.7) : Math.max(
    2.15, height * 1.7, (device.width || model.width || 0.6) * 1.6, (device.depth || model.depth || 0.8) * 1.35,
  );
  return {
    target: [x, y, z],
    position: [x + Math.sin(yaw) * distance, y + (rack ? 0.18 : 0.6), z + Math.cos(yaw) * distance],
  };
}

export function taipeiTime(iso: string | number, date = false) {
  const value = new Date(iso);
  if (!Number.isFinite(value.getTime())) return '—';
  const local = new Date(value.getTime() + 8 * 3600000).toISOString();
  return date ? local.slice(0, 16).replace('T', ' ') : local.slice(11, 19);
}

// Only translate timestamps from this application's clock, never Zabbix sample times.
export function syncClock(last: string | null | undefined, offset = 0, zh = true) {
  const raw = last ? Date.parse(last) : NaN;
  if (!Number.isFinite(raw)) return {};
  const drift = Number.isFinite(offset) && Math.abs(offset) >= 60000 ? offset : 0;
  const minutes = Math.round(Math.abs(drift) / 60000);
  const warning = !drift ? undefined : zh
    ? '應用伺服器比本機' + (drift > 0 ? '快' : '慢') + '約 ' + minutes + ' 分鐘'
    : 'App server is ~' + minutes + ' min ' + (drift > 0 ? 'ahead of' : 'behind') + ' this device';
  const title = (zh ? '應用伺服器上次成功同步 Zabbix 的時間 ' : 'Last successful Zabbix sync on the app server ')
    + taipeiTime(raw, true) + ' (UTC+8)' + (drift ? (zh ? '，畫面已依本機時鐘換算。' : '. Display adjusted to this device’s clock.') : '');
  return { last: new Date(raw - drift).toISOString(), warning, title };
}

export function handoverText(data: Operations, zh: boolean, snapshot: string, days: number, time: number) {
  const { lists, counts } = data;
  const lines = [
    (zh ? '機房交班摘要' : 'Operations handover') + ' · ' + taipeiTime(time, true) + ' (UTC+8)',
    snapshot,
    zh ? `監控 ${lists.all.length} 台，嚴重 ${counts.critical}、警告 ${counts.warning}、未知 ${counts.unknown}、正常 ${counts.ok}`
       : `${lists.all.length} monitored devices · ${counts.critical} critical · ${counts.warning} warnings · ${counts.unknown} unknown · ${counts.ok} OK`,
  ];
  const label = (r: OperationRow) => r.name + ' · ' + locationLabel(r, zh);
  const section = (title: string, rows: OperationRow[], describe: (row: OperationRow) => string) => {
    lines.push('', title + ' (' + rows.length + ')');
    for (const r of rows) lines.push('• ' + [label(r), describe(r)].filter(Boolean).join(' · ').replace(/[\r\n]+/g, ' '));
  };
  section(zh ? '告警設備' : 'Alarmed devices', [...lists.CRITICAL, ...lists.WARNING], r =>
    [r.status, r.alarm?._hostName, r.alarm?.name, r.alarmCount > 1 ? '+' + (r.alarmCount - 1) : ''].filter(Boolean).join(' · '));
  section(zh ? `合約已逾期或 ${days} 天內到期` : `Overdue or due within ${days} days`, lists.contracts, r =>
    r.device.contractEndDate + ' · ' + contractLabel(r.remaining!, zh));
  section(zh ? '已綁定但監控不完整' : 'Linked devices with monitoring gaps',
    lists.gaps,
    r => r.gaps.map(gap => gapLabel(gap, zh)).join(' / '));
  return lines.join('\n');
}

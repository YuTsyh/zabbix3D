import { dashboardText } from '../i18n/dashboard';
import {displayTime,zoneLabel} from './displayTime';
export {displayTime as taipeiTime} from './displayTime';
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
        ...device.metrics?.linkedHosts?.flatMap(host => [host.hostName, host.originalHostName]) ?? [],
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

const gapNames = {
  unavailable: dashboardText.message('operations.hostMissingOrInaccessible'),
  disabled: dashboardText.message('operations.hostMonitoringDisabled'),
  no_values: dashboardText.message('operations.noUsableReadings'),
  pending: dashboardText.message('operations.waitingForReadings'),
};
export function gapLabel(gap: Gap, lang: string): string {
  return [gapNames[gap.reason](lang), gap.host].filter(Boolean).join(' · ');
}

export function contractLabel(days: number, lang: string): string {
  if (days < 0) return dashboardText(lang, 'operations.contractOverdue', { days: -days });
  if (days === 0) return dashboardText(lang, 'operations.dueToday');
  return dashboardText(lang, 'operations.contractRemaining', { days });
}

export function locationLabel(row: OperationRow, lang: string) {
  const { device, room, rack } = row;
  const end = (device.uPosition ?? 1) + device.assetModel.heightU - 1;
  return rack
    ? `${room.name} · ${rack.name} · U${device.uPosition}${device.assetModel.heightU > 1 ? '–' + end : ''}`
    : `${room.name} · ${dashboardText(lang, 'dashboardView.floor')} (${device.x ?? 0}, ${device.y ?? 0})`;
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

// Only translate timestamps from this application's clock, never Zabbix sample times.
export function syncClock(last: string | null | undefined, offset = 0, lang = 'zh') {
  const raw = last ? Date.parse(last) : NaN;
  if (!Number.isFinite(raw)) return {};
  const drift = Number.isFinite(offset) && Math.abs(offset) >= 60000 ? offset : 0;
  const minutes = Math.round(Math.abs(drift) / 60000);
  const warning = !drift ? undefined : dashboardText(lang, drift > 0 ? 'clock.ahead' : 'clock.behind', { minutes });
  const title = (dashboardText(lang, 'operations.lastSuccessfulZabbixSyncOnTheApp'))
    + displayTime(raw, true) + ' ('+zoneLabel+')' + (drift ? (dashboardText(lang, 'operations.displayAdjustedToThisDeviceSClock')) : '');
  return { last: new Date(raw - drift).toISOString(), warning, title };
}

export function handoverText(data: Operations, lang: string, snapshot: string, days: number, time: number) {
  const { lists, counts } = data;
  const lines = [
    (dashboardText(lang, 'operations.operationsHandover')) + ' · ' + displayTime(time, true) + ' ('+zoneLabel+')',
    snapshot,
    dashboardText(lang, 'operations.statusSummary', { all: lists.all.length, critical: counts.critical, warning: counts.warning, unknown: counts.unknown, ok: counts.ok }),
  ];
  const label = (r: OperationRow) => r.name + ' · ' + locationLabel(r, lang);
  const section = (title: string, rows: OperationRow[], describe: (row: OperationRow) => string) => {
    lines.push('', title + ' (' + rows.length + ')');
    for (const r of rows) lines.push('• ' + [label(r), describe(r)].filter(Boolean).join(' · ').replace(/[\r\n]+/g, ' '));
  };
  section(dashboardText(lang, 'operations.alarmedDevices'), [...lists.CRITICAL, ...lists.WARNING], r =>
    [r.status, r.alarm?._hostName, r.alarm?.name, r.alarmCount > 1 ? '+' + (r.alarmCount - 1) : ''].filter(Boolean).join(' · '));
  section(dashboardText(lang, 'operations.dueWindow', { count: days }), lists.contracts, r =>
    r.device.contractEndDate + ' · ' + contractLabel(r.remaining!, lang));
  section(dashboardText(lang, 'operations.linkedDevicesWithMonitoringGaps'),
    lists.gaps,
    r => r.gaps.map(gap => gapLabel(gap, lang)).join(' / '));
  return lines.join('\n');
}

import { systemLogText } from '../i18n/systemLog';
import { displayTime, timeZone } from '../lib/displayTime';

const labels: Record<string, [string, string]> = {
  access: systemLogText.tuple('systemLogData.access'), assets: systemLogText.tuple('systemLogData.assets'), import: systemLogText.tuple('systemLogData.import'), monitoring: systemLogText.tuple('systemLogData.monitoring'),
  'account.create': systemLogText.tuple('systemLogData.createdAccount'), 'account.role': systemLogText.tuple('systemLogData.changedRole'),
  'account.disable': systemLogText.tuple('systemLogData.disabledAccount'), 'account.enable': systemLogText.tuple('systemLogData.enabledAccount'),
  'account.reset': systemLogText.tuple('systemLogData.resetPassword'), 'account.password': systemLogText.tuple('systemLogData.changedPassword'),
  login: systemLogText.tuple('systemLogData.signedIn'), 'delete.room': systemLogText.tuple('systemLogData.deletedRoom'), 'delete.rack': systemLogText.tuple('systemLogData.deletedRack'),
  'device.create':systemLogText.tuple('systemLogData.addedDevice'), 'device.update':systemLogText.tuple('systemLogData.updatedDevice'),
  'device.connect':systemLogText.tuple('systemLogData.connected'), 'device.disconnect':systemLogText.tuple('systemLogData.disconnected'),
  'device.contract':systemLogText.tuple('systemLogData.updatedContract'),
  'delete.device': systemLogText.tuple('systemLogData.deletedDevice'), 'delete.assetModel': systemLogText.tuple('systemLogData.deletedModel'),
  'import.replace': systemLogText.tuple('systemLogData.replacedInventory'), 'import.merge': systemLogText.tuple('systemLogData.mergedInventory'),
  'assets.importHosts': systemLogText.tuple('systemLogData.importedZabbixHosts'),
  'sync.mapping': systemLogText.tuple('systemLogData.updatedMetricMapping'),
  'sync.connection': systemLogText.tuple('systemLogData.updatedZabbixConnection'),
  'sync.disconnect': systemLogText.tuple('systemLogData.disconnectedZabbix'),
  'sync.settings': systemLogText.tuple('systemLogData.updatedSyncSettings'),
  'sync.failed': systemLogText.tuple('systemLogData.zabbixSyncFailed'), 'sync.recovered': systemLogText.tuple('systemLogData.zabbixSyncRecovered')
};
export interface LogRow {
  id: number; occurredAt: string; category: string; action: string; username: string | null; ip: string | null; detail: string | null;
}

export function label(key: string, zh: boolean) {
  return labels[key]?.[zh ? 0 : 1] ?? key;
}

function describe(row: LogRow, zh: boolean): string {
  const raw = row.detail || '';
  if (raw && (row.category === 'import' || row.action.startsWith('device.'))) {
    try {
      const data = JSON.parse(raw);
      if (typeof data?.text === 'string') return data.text;
      if (row.category === 'import' && [data.rooms, data.racks, data.devices, data.connections].every(Number.isInteger)) {
        return systemLogText(zh, 'systemLogData.importSummary', { rooms: data.rooms, racks: data.racks, devices: data.devices, connections: data.connections });
      }
    } catch { /* Older records contain plain text. */ }
  }
  return raw;
}

export function formatEvent(row: LogRow, zh: boolean) {
  const day = displayTime(row.occurredAt, true).slice(0, 10);
  const time = displayTime(row.occurredAt);
  const user = row.username ?? (systemLogText(zh, 'systemLogData.system'));
  const action = label(row.action, zh);
  const category = label(row.category, zh);
  const detail = describe(row, zh);
  const search = [day, time, user, row.ip, action, category, detail, row.action].join(' ').toLowerCase();
  return { ...row, day, time, user, actionLabel: action, categoryLabel: category, detail, search };
}

export type LogEvent = ReturnType<typeof formatEvent>;

// Subtract calendar days from the displayed date, including through DST changes.
export function dayOffset(day: string, delta: number) {
  const date = new Date(day + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}

export function groupEvents(rows: LogEvent[], query: string, since: string, today: string, zh: boolean) {
  const days = new Map<string, { date: string; title: string; events: LogEvent[]; failures: number }>();
  const yesterday = dayOffset(today, -1);
  const dateFormat = new Intl.DateTimeFormat(zh ? 'zh-TW' : 'en-GB', {
    timeZone, month: 'short', day: 'numeric', weekday: 'short', year: 'numeric'
  });
  const tokens = query.split(/\s+/);
  let count = 0;
  for (const row of rows) {
    if (row.day < since) break;
    if (!tokens.every(token => row.search.includes(token))) continue;
    let group = days.get(row.day);
    if (!group) {
      const prefix = row.day === today ? (systemLogText(zh, 'systemLog.today')) : row.day === yesterday ? (systemLogText(zh, 'systemLogData.yesterday')) : '';
      const date = dateFormat.format(new Date(row.occurredAt));
      group = { date: row.day, title: prefix ? prefix + ' · ' + date : date, events: [], failures: 0 };
      days.set(row.day, group);
    }
    group.events.push(row);
    if (row.action === 'sync.failed') group.failures++;
    count++;
  }
  return { groups: Array.from(days.values()), count };
}

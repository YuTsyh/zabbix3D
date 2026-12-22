import { locale } from '../i18n/runtime';
import { systemLogText } from '../i18n/systemLog';
import { displayTime, timeZone } from '../lib/displayTime';

const labels: Record<string, (language: string) => string> = {
  access: systemLogText.message('systemLogData.access'), assets: systemLogText.message('systemLogData.assets'), import: systemLogText.message('systemLogData.import'), monitoring: systemLogText.message('systemLogData.monitoring'),
  'account.create': systemLogText.message('systemLogData.createdAccount'), 'account.role': systemLogText.message('systemLogData.changedRole'),
  'account.disable': systemLogText.message('systemLogData.disabledAccount'), 'account.enable': systemLogText.message('systemLogData.enabledAccount'),
  'account.reset': systemLogText.message('systemLogData.resetPassword'), 'account.password': systemLogText.message('systemLogData.changedPassword'),
  login: systemLogText.message('systemLogData.signedIn'), 'delete.room': systemLogText.message('systemLogData.deletedRoom'), 'delete.rack': systemLogText.message('systemLogData.deletedRack'),
  'device.create':systemLogText.message('systemLogData.addedDevice'), 'device.update':systemLogText.message('systemLogData.updatedDevice'),
  'device.connect':systemLogText.message('systemLogData.connected'), 'device.disconnect':systemLogText.message('systemLogData.disconnected'),
  'device.contract':systemLogText.message('systemLogData.updatedContract'),
  'delete.device': systemLogText.message('systemLogData.deletedDevice'), 'delete.assetModel': systemLogText.message('systemLogData.deletedModel'),
  'import.replace': systemLogText.message('systemLogData.replacedInventory'), 'import.merge': systemLogText.message('systemLogData.mergedInventory'),
  'assets.importHosts': systemLogText.message('systemLogData.importedZabbixHosts'),
  'sync.mapping': systemLogText.message('systemLogData.updatedMetricMapping'),
  'assistant.settings': systemLogText.message('systemLogData.assistantSettings'),
  'sync.connection': systemLogText.message('systemLogData.updatedZabbixConnection'),
  'sync.disconnect': systemLogText.message('systemLogData.disconnectedZabbix'),
  'sync.settings': systemLogText.message('systemLogData.updatedSyncSettings'),
  'sync.failed': systemLogText.message('systemLogData.zabbixSyncFailed'), 'sync.recovered': systemLogText.message('systemLogData.zabbixSyncRecovered')
};
export interface LogRow {
  id: number; occurredAt: string; category: string; action: string; username: string | null; ip: string | null; detail: string | null;
}

export function label(key: string, lang: string) {
  return labels[key]?.(lang) ?? key;
}

function describe(row: LogRow, lang: string): string {
  const raw = row.detail || '';
  if (raw && (row.category === 'import' || row.action.startsWith('device.'))) {
    try {
      const data = JSON.parse(raw);
      if (typeof data?.text === 'string') return data.text;
      if (row.category === 'import' && [data.rooms, data.racks, data.devices, data.connections].every(Number.isInteger)) {
        return systemLogText(lang, 'systemLogData.importSummary', { rooms: data.rooms, racks: data.racks, devices: data.devices, connections: data.connections });
      }
    } catch { /* Older records contain plain text. */ }
  }
  return raw;
}

export function formatEvent(row: LogRow, lang: string) {
  const day = displayTime(row.occurredAt, true).slice(0, 10);
  const time = displayTime(row.occurredAt);
  const user = row.username ?? (systemLogText(lang, 'systemLogData.system'));
  const action = label(row.action, lang);
  const category = label(row.category, lang);
  const detail = describe(row, lang);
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

export function groupEvents(rows: LogEvent[], query: string, since: string, today: string, lang: string) {
  const days = new Map<string, { date: string; title: string; events: LogEvent[]; failures: number }>();
  const yesterday = dayOffset(today, -1);
  const dateFormat = new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : locale(lang), {
    timeZone, month: 'short', day: 'numeric', weekday: 'short', year: 'numeric'
  });
  const tokens = query.split(/\s+/);
  let count = 0;
  for (const row of rows) {
    if (row.day < since) break;
    if (!tokens.every(token => row.search.includes(token))) continue;
    let group = days.get(row.day);
    if (!group) {
      const prefix = row.day === today ? (systemLogText(lang, 'systemLog.today')) : row.day === yesterday ? (systemLogText(lang, 'systemLogData.yesterday')) : '';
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

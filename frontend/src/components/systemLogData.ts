import { displayTime, timeZone } from '../lib/displayTime';

const labels: Record<string, [string, string]> = {
  access: ['登入與帳號', 'Access'], assets: ['資產', 'Assets'], import: ['匯入', 'Import'], monitoring: ['監控', 'Monitoring'],
  'account.create': ['新增帳號', 'Created account'], 'account.role': ['變更權限', 'Changed role'],
  'account.disable': ['停用帳號', 'Disabled account'], 'account.enable': ['啟用帳號', 'Enabled account'],
  'account.reset': ['重設密碼', 'Reset password'], 'account.password': ['變更密碼', 'Changed password'],
  login: ['登入成功', 'Signed in'], 'delete.room': ['刪除機房', 'Deleted room'], 'delete.rack': ['刪除機櫃', 'Deleted rack'],
  'device.create':['新增設備','Added device'], 'device.update':['變更設備','Updated device'],
  'device.connect':['接線','Connected'], 'device.disconnect':['拆線','Disconnected'],
  'device.contract':['合約變更','Updated contract'],
  'delete.device': ['刪除設備', 'Deleted device'], 'delete.assetModel': ['刪除型號', 'Deleted model'],
  'import.replace': ['覆蓋匯入', 'Replaced inventory'], 'import.merge': ['合併匯入', 'Merged inventory'],
  'assets.importHosts': ['批次匯入主機', 'Imported Zabbix hosts'],
  'sync.mapping': ['更新監控項目對應', 'Updated metric mapping'],
  'sync.connection': ['更新 Zabbix 連線', 'Updated Zabbix connection'],
  'sync.disconnect': ['解除 Zabbix 連線', 'Disconnected Zabbix'],
  'sync.settings': ['更新同步設定', 'Updated sync settings'],
  'sync.failed': ['Zabbix 同步中斷', 'Zabbix sync failed'], 'sync.recovered': ['Zabbix 同步恢復', 'Zabbix sync recovered']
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
        return zh ? `匯入後共 ${data.rooms} 機房、${data.racks} 機櫃、${data.devices} 設備、${data.connections} 連線`
          : `After import: ${data.rooms} rooms, ${data.racks} racks, ${data.devices} devices, ${data.connections} connections`;
      }
    } catch { /* Older records contain plain text. */ }
  }
  return raw;
}

export function formatEvent(row: LogRow, zh: boolean) {
  const day = displayTime(row.occurredAt, true).slice(0, 10);
  const time = displayTime(row.occurredAt);
  const user = row.username ?? (zh ? '系統' : 'System');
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
      const prefix = row.day === today ? (zh ? '今天' : 'Today') : row.day === yesterday ? (zh ? '昨天' : 'Yesterday') : '';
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

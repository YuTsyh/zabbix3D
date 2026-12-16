import { prisma } from '../prisma.js';

export const settingsKey = 'zabbix.sync.v1';
export const limits = {
  intervalSec: [10, 3600], timeoutMs: [1000, 120000], batchSize: [1, 100],
} as const;
export type Options = Record<keyof typeof limits, number>;
const fields = Object.keys(limits) as (keyof Options)[];
function valid(key: keyof Options, n: number) {
  return Number.isSafeInteger(n) && n >= limits[key][0] && n <= limits[key][1];
}
export function validOptions(value: unknown): value is Options {
  return !!value && typeof value === 'object' && Object.keys(value).length === fields.length
    && fields.every(key => valid(key, (value as Options)[key]));
}
export function defaults(): Options {
  const timeoutMs = Number(process.env.ZABBIX_TIMEOUT_MS);
  return { intervalSec: 30, timeoutMs: valid('timeoutMs', timeoutMs) ? timeoutMs : 25000, batchSize: 25 };
}
export async function loadOptions(): Promise<Options> {
  const stored = await prisma.appSetting.findUnique({ where: { key: settingsKey } });
  if (stored) {
    try {
      const parsed: unknown = JSON.parse(stored.value);
      if (validOptions(parsed)) return parsed;
    } catch { /* ignore invalid overrides */ }
  }
  return defaults();
}

// Environment overrides expose only the origin. Never return the token, query or userinfo.
export function connectionInfo() {
  let origin = '';
  try {
    const url = new URL(process.env.ZABBIX_URL || '');
    if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) origin = url.origin;
  } catch { /* not configured */ }
  const hasToken = !!process.env.ZABBIX_API_TOKEN?.trim();
  return { origin, hasToken, configured: !!origin && hasToken };
}

export const metricMapKey = 'zabbix.mapping.v1';
export const metricFields = ['cpu', 'memory', 'disk'] as const;
export type MetricMap = Record<typeof metricFields[number], string>;
export function validMap(value: unknown): value is MetricMap {
  return !!value && typeof value === 'object' && Object.keys(value).length === metricFields.length &&
    metricFields.every(k => {
      const v = (value as MetricMap)[k];
      return typeof v === 'string' && v.length <= 512 && v === v.trim() && !/[\r\n]/.test(v);
    });
}
export async function metricMap(): Promise<MetricMap> {
  const row = await prisma.appSetting.findUnique({ where: { key: metricMapKey } });
  if (row) {
    try { const map = JSON.parse(row.value); if (validMap(map)) return map; } catch { /* Use automatic detection. */ }
  }
  return { cpu: '', memory: '', disk: '' };
}

export function overrideMetrics(map: MetricMap, items: { key_?: string; lastvalue?: string; units?: string }[]) {
  const mapped: Partial<Record<keyof MetricMap, number>> = {};
  for (const field of metricFields) {
    if (!map[field]) continue;
    const item = items.find(it => it.key_ === map[field]);
    if (!item || !String(item.lastvalue ?? '').trim() || (item.units && item.units !== '%')) continue;
    const n = Number(item.lastvalue);
    if (n >= 0 && n <= 100) mapped[field] = n;
  }
  return mapped;
}

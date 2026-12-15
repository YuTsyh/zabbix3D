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

// Only server operators choose the target. Never return the token, query or userinfo.
export function connectionInfo() {
  let origin = '';
  try {
    const url = new URL(process.env.ZABBIX_URL || '');
    if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) origin = url.origin;
  } catch { /* not configured */ }
  const hasToken = !!process.env.ZABBIX_API_TOKEN?.trim();
  return { origin, hasToken, configured: !!origin && hasToken };
}

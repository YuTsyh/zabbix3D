import { type NetworkPort } from './networkPorts.js';

export type UsageSource = {
  key: string;
  itemId?: string;
  mode: 'percent' | 'inverse' | 'ratio' | 'available' | 'load' | 'raw';
  units?: string;
  total?: number;
  capacityUnit?: string;
  rawValue?: number;
  label?: string;
};
export type UsageField = 'cpu' | 'memory' | 'disk' | 'netIn' | 'netOut' | 'custom';

export type ParsedHostMetrics = {
  custom?: number | null;
  volumes?: Volume[];
  interfaces?: NetworkPort[];
  sources: Partial<Record<UsageField, UsageSource>>;
  cpu: number | null;
  memory: number | null;
  disk: number | null;
  netInUnits?: string;
  netOutUnits?: string;
  netIn: number | null;
  netOut: number | null;
};

export type Volume = UsageSource & { label: string; value: number; datastoreId?: string };

export type ItemRow = {
  itemid?: string;
  key_?: string;
  key?: string;
  name?: string;
  lastvalue?: string;
  value?: string;
  units?: string;
  value_type?: string | number;
};

export type Candidate = { value: number; score: number; source: UsageSource };

export function itemKey(item: ItemRow): string {
  return String(item.key_ ?? item.key ?? '');
}

export function parseVal(item: ItemRow): number | null {
  const raw = item.lastvalue ?? item.value ?? '';
  const v = parseFloat(String(raw));
  return Number.isFinite(v) ? v : null;
}

export function unitsOf(item: ItemRow): string {
  return String(item.units ?? '').trim().toLowerCase();
}

/**
 * Normalize a raw Zabbix number into 0–100 percent.
 *
 * Important: `system.cpu.util` with units `%` and lastvalue `1.4` means **1.4%**,
 * not a fraction. The old rule `val <= 1.5 → ×100` turned 1.4% into 140% then
 * clampPct dropped it → CPU bar stuck at 0 while the item list still showed 1.4%.
 *
 * - units include `%`: value is already percent; only scale VMware centipercent (101–10000)
 * - otherwise: (0, 1] as fraction → ×100; integer 101–10000 → /100; else leave as-is
 */
export function asPercent(val: number, units: string = ''): number {
  if (isPercentUnit(units)) {
    if (val > 100 && val <= 10000 && Number.isInteger(val)) return val / 100;
    return val;
  }
  if (val > 0 && val <= 1) return val * 100;
  if (val > 100 && val <= 10000 && Number.isInteger(val)) return val / 100;
  return val;
}

/** Accept only bar-safe percent. */
export function clampPct(val: number): number | null {
  if (!Number.isFinite(val)) return null;
  if (val < 0 || val > 100.5) return null;
  return Math.min(100, Math.max(0, val));
}

/** Drop absurd cached values so UI never receives billion-% bars. */
export function sanitizeMetricPercent(val: unknown): number | null {
  if (val == null || typeof val !== 'number' || !Number.isFinite(val)) return null;
  return clampPct(val);
}

export function isPercentUnit(units: string): boolean {
  return units === '%' || units === 'percent' || units.includes('%');
}

export function isHzUnit(units: string): boolean {
  return units === 'hz' || units === 'mhz' || units === 'ghz';
}

export function isByteUnit(units: string): boolean {
  if (isHzUnit(units) || units.includes('bit') || units.includes('bps')) return false;
  return (
    units === 'b'
    || units === 'byte'
    || units === 'bytes'
    || units === 'kb'
    || units === 'mb'
    || units === 'gb'
    || units === 'tb'
    || units === 'kib'
    || units === 'mib'
    || units === 'gib'
    || units.endsWith('b')
  );
}

export function attachCapacity(source: UsageSource, item: ItemRow) {
  const total = parseVal(item);
  if (total && total > 0) Object.assign(source, { total, capacityUnit: item.units });
}

// Summary charts use the same conversion as the bar. The item browser stays raw.
export function usageReading(source: UsageSource, value: number): number | null {
  switch (source.mode) {
    case 'raw': return value;
    case 'percent': return clampPct(asPercent(value, source.units));
    case 'inverse': return clampPct(100 - asPercent(value, source.units));
    case 'load': return clampPct(Math.min(100, value * 50));
    case 'ratio':
    case 'available': {
      if (!source.total || source.total <= 0) return null;
      const pct = value / source.total * 100;
      return clampPct(source.mode === 'available' ? 100 - pct : pct);
    }
  }
}

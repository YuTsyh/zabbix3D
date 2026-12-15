/**
 * Drop Zabbix items that are clearly missing / unusable for UI + metrics.
 *
 * Typical noise in item.get:
 * - never collected (empty lastvalue, lastclock 0)
 * - not supported (state = 1)
 * - disabled (status = 1)
 * - placeholder text (N/A, -, unknown, …)
 */

export type ZabbixItemLike = {
  key_?: string;
  key?: string;
  name?: string;
  lastvalue?: string | number | null;
  value?: string | number | null;
  units?: string;
  /** 0 = normal, 1 = not supported */
  state?: string | number;
  /** 0 = enabled, 1 = disabled */
  status?: string | number;
  /** Unix seconds of last data; 0 = never */
  lastclock?: string | number;
  error?: string;
  hostid?: string;
  itemid?: string;
  value_type?: string | number;
};

const PLACEHOLDER_VALUES = new Set([
  '',
  '-',
  '--',
  '---',
  'n/a',
  'na',
  'n.a.',
  'none',
  'null',
  'undefined',
  'unknown',
  'not supported',
  'not available',
  'no data',
  'nodata',
  'unavailable',
  '*unknown*',
]);

function rawValue(item: ZabbixItemLike): string {
  const v = item.lastvalue ?? item.value;
  if (v == null) return '';
  return String(v).trim();
}

/** True if item is disabled in Zabbix. */
export function isZabbixItemDisabled(item: ZabbixItemLike): boolean {
  return Number(item.status) === 1;
}

/** True if item is in "not supported" state. */
export function isZabbixItemNotSupported(item: ZabbixItemLike): boolean {
  return Number(item.state) === 1;
}

/** True if lastvalue is empty or a known placeholder. */
export function isMissingZabbixValue(item: ZabbixItemLike): boolean {
  const s = rawValue(item);
  if (s.length === 0) return true;
  const lower = s.toLowerCase();
  if (PLACEHOLDER_VALUES.has(lower)) return true;
  // Bare error / unresolved LLD macro text
  if (lower.startsWith('error:') || lower.startsWith('cannot ')) return true;
  if (s.startsWith('{#') || s.includes('{#HOST') || s.includes('{$')) {
    // Unexpanded Zabbix macros are not real values
    if (!/^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(s)) return true;
  }
  return false;
}

/** True if lastclock is present and indicates never collected. */
export function isNeverCollected(item: ZabbixItemLike): boolean {
  if (item.lastclock == null || item.lastclock === '') return false;
  const n = Number(item.lastclock);
  return Number.isFinite(n) && n <= 0;
}

/**
 * Item has a real value we can show / parse.
 * Does not require a numeric parse — text items with content are kept.
 */
export function hasUsableZabbixValue(item: ZabbixItemLike): boolean {
  if (isZabbixItemDisabled(item)) return false;
  if (isZabbixItemNotSupported(item)) return false;
  if (isNeverCollected(item)) return false;
  if (isMissingZabbixValue(item)) return false;
  return true;
}

export type FilterZabbixItemsResult<T extends ZabbixItemLike> = {
  usable: T[];
  skipped: T[];
  counts: {
    total: number;
    usable: number;
    skipped: number;
    emptyValue: number;
    notSupported: number;
    disabled: number;
    neverCollected: number;
  };
};

/**
 * Split items into usable vs skipped. Order of usable is stable (same as input).
 */
export function filterZabbixItems<T extends ZabbixItemLike>(
  items: T[]
): FilterZabbixItemsResult<T> {
  const usable: T[] = [];
  const skipped: T[] = [];
  let emptyValue = 0;
  let notSupported = 0;
  let disabled = 0;
  let neverCollected = 0;

  for (const item of items) {
    if (isZabbixItemDisabled(item)) {
      skipped.push(item);
      disabled += 1;
      continue;
    }
    if (isZabbixItemNotSupported(item)) {
      skipped.push(item);
      notSupported += 1;
      continue;
    }
    if (isNeverCollected(item)) {
      skipped.push(item);
      neverCollected += 1;
      continue;
    }
    if (isMissingZabbixValue(item)) {
      skipped.push(item);
      emptyValue += 1;
      continue;
    }
    usable.push(item);
  }

  return {
    usable,
    skipped,
    counts: {
      total: items.length,
      usable: usable.length,
      skipped: skipped.length,
      emptyValue,
      notSupported,
      disabled,
      neverCollected,
    },
  };
}

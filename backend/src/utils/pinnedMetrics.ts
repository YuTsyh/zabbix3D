/**
 * Device pinned Zabbix item keys (custom telemetry bars in the device panel).
 * Stored in DB as JSON string array; export/import as string[].
 */

export const MAX_PINNED_KEYS = 40;
export const MAX_KEY_LEN = 256;

export function parsePinnedMetricKeys(raw: unknown): string[] {
  if (raw == null) return [];
  let list: unknown[] = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === 'string') {
    const s = raw.trim();
    if (!s) return [];
    try {
      const parsed = JSON.parse(s);
      if (Array.isArray(parsed)) list = parsed;
      else return [];
    } catch {
      return [];
    }
  } else {
    return [];
  }
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const k = item.trim();
    if (!k || k.length > MAX_KEY_LEN || seen.has(k)) continue;
    seen.add(k);
    out.push(k);
    if (out.length >= MAX_PINNED_KEYS) break;
  }
  return out;
}

/** Serialize for SQLite column; null when empty. */
export function serializePinnedMetricKeys(keys: unknown): string | null {
  const list = parsePinnedMetricKeys(keys);
  return list.length === 0 ? null : JSON.stringify(list);
}

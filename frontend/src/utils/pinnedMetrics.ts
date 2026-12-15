/** Parse device.pinnedMetricKeys from API (JSON string or string[]). */
export function parsePinnedMetricKeys(raw: unknown): string[] {
  if (raw == null) return [];
  if (Array.isArray(raw)) {
    return raw
      .filter((k): k is string => typeof k === 'string')
      .map((k) => k.trim())
      .filter(Boolean);
  }
  if (typeof raw === 'string') {
    const s = raw.trim();
    if (!s) return [];
    try {
      const p = JSON.parse(s);
      return parsePinnedMetricKeys(p);
    } catch {
      return [];
    }
  }
  return [];
}

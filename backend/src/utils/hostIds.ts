/**
 * Split multi-host Zabbix ID / name fields.
 * Accepts ASCII and full-width commas so overview / sync / UI stay consistent.
 *
 * Host **names** may contain commas — prefer `joinHostNames` / `splitHostNames`
 * with the `;;` delimiter for new writes. Comma split remains as legacy fallback.
 */

/** Multi-name separator (unlikely in Zabbix visible names; safer than comma). */
export const HOST_NAME_SEP = ';;';

export function splitHostIds(raw: string | null | undefined): string[] {
  if (raw == null) return [];
  return String(raw)
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function joinHostIds(ids: Array<string | number | null | undefined>): string {
  return ids
    .map((id) => (id == null ? '' : String(id).trim()))
    .filter(Boolean)
    .join(',');
}

/**
 * Parallel name list (keeps empty slots so index aligns with IDs when possible).
 * Prefer `;;` delimiter; fall back to comma for older data.
 */
export function splitHostNames(raw: string | null | undefined): string[] {
  if (raw == null) return [];
  const s = String(raw);
  if (s.includes(HOST_NAME_SEP)) {
    return s.split(HOST_NAME_SEP).map((part) => part.trim());
  }
  return s.split(/[,，]/).map((part) => part.trim());
}

export function joinHostNames(names: Array<string | null | undefined>): string {
  return names.map((n) => (n == null ? '' : String(n).trim())).join(HOST_NAME_SEP);
}

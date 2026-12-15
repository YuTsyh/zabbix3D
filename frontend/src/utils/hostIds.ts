/**
 * Split multi-host Zabbix ID / name fields (ASCII + full-width comma).
 * Keep in sync with backend/src/utils/hostIds.ts
 */

/** Multi-name separator (safer than comma when visible names contain commas). */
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

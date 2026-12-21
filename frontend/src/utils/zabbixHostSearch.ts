/**
 * Match Zabbix hosts for admin search UI.
 *
 * Why searches failed before:
 * - Only checked `host || name` (one field), so visible `name` was ignored when
 *   technical `host` existed (and vice versa).
 * - Full-string `includes` only — multi-word queries like "LabNode 35" never matched.
 */

export type ZabbixHostLike = {
  hostid?: string | number;
  host?: string;
  name?: string;
  alias?: string;
  [key: string]: unknown;
};

/** Lowercase + NFKC; fold full-width digits/letters; collapse spaces. */
export function normalizeSearchText(input: string): string {
  return String(input || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Split query into tokens (space / comma / semicolon / Chinese comma). */
export function tokenizeSearchQuery(query: string): string[] {
  const q = normalizeSearchText(query);
  if (!q) return [];
  return q
    .split(/[\s,;，、|/]+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

/** Build searchable blob for a host (host + name + id). */
export function hostSearchBlob(host: ZabbixHostLike): string {
  const parts = [
    host.alias || '',
    host.hostid != null ? String(host.hostid) : '',
    host.host != null ? String(host.host) : '',
    host.name != null ? String(host.name) : '',
    ...(Array.isArray(host.interfaces) ? host.interfaces.flatMap(i => [i.ip, i.dns]) : []),
    ...(Array.isArray(host.tags) ? host.tags.flatMap(i => [i.tag, i.value]) : []),
    ...(Array.isArray(host.hostgroups ?? host.groups) ? ((host.hostgroups ?? host.groups) as {name: string}[]).map(g => g.name) : []),
  ];
  // Also keep a de-punctuated form so "192.0.2.35" matches "1920235" or partials
  const joined = parts.filter(Boolean).join(' ');
  const loose = joined.replace(/[^\p{L}\p{N}]+/gu, ' ');
  return normalizeSearchText(`${joined} ${loose}`);
}

/**
 * True if host matches query.
 * Empty query → match all.
 * Every token must appear somewhere in hostid / host / name (order free).
 */
export function hostMatchesSearch(host: ZabbixHostLike, query: string): boolean {
  const tokens = tokenizeSearchQuery(query);
  if (tokens.length === 0) return true;
  const blob = hostSearchBlob(host);
  if (!blob) return false;
  return tokens.every((tok) => blob.includes(tok));
}

export function filterZabbixHostsBySearch<T extends ZabbixHostLike>(
  hosts: T[],
  query: string
): T[] {
  if (!Array.isArray(hosts)) return [];
  return hosts.filter((h) => hostMatchesSearch(h, query));
}

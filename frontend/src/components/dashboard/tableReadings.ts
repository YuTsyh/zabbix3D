import { monitoringText } from '../../i18n/monitoring';
import { byteLikeScale } from './deviceMetricUtils';

export type Item = { originalName?: string; datastore?: string; key: string; name: string; value: string; units: string };
type Ref = { key: string };
export type Reading = { value: string; units: string } | null;
export type Table<T> = { title: string; digits: number; headers: string[]; rows: T[][] };
export type Draft = Table<string>;
export type Definition = Table<(string | Ref)[]>;
export type Snapshot = Table<(string | Reading)[]>;
export type Issue = 'invalid' | 'host' | 'unknown' | 'empty' | 'size';

export const expression = (key: string) => '{?last(//' + key + ')}';
export function draft(table: Definition): Draft {
  return { ...table, rows: table.rows.map(row => row.map(cell =>
    cell.map(part => typeof part === 'string' ? part : expression(part.key)).join(''))) };
}

// Parse only literal text and last(/host/item-key). Quoted key parameters can contain closing delimiters.
export function parseCell(input: string, aliases: string[], allowed: Set<string>) {
  let index = 0;
  const parts: (string | Ref)[] = [];
  while (index < input.length) {
    const start = input.indexOf('{?', index);
    if (start < 0) { parts.push(input.slice(index)); break; }
    if (start > index) parts.push(input.slice(index, start));
    const match = /^\{\?last\(\/([^/\r\n]*)\//.exec(input.slice(start));
    if (!match) return 'invalid';
    if (match[1] && !aliases.includes(match[1])) return 'host';
    const from = start + match[0].length;
    let end = from, quoted = false, depth = 0;
    for (; end < input.length; end++) {
      const ch = input[end];
      if (quoted && ch === '\\') { end++; continue; }
      if (ch === '"') quoted = !quoted;
      if (quoted) continue;
      if (ch === '[') depth++;
      if (ch === ']') depth--;
      if (depth === 0 && input.startsWith(')}', end)) break;
    }
    if (end >= input.length || end === from) return 'invalid';
    const key = input.slice(from, end);
    if (!allowed.has(key)) return 'unknown';
    parts.push({ key });
    index = end + 2;
  }
  if (parts.length > 33 || parts.some(part => typeof part === 'string' && part.length > 4096)) return 'size';
  return parts;
}

export function compile(drafts: Draft[], aliases: string[], items: Item[], saved: Definition[]) {
  const allowed = new Set(items.map(i => i.key));
  for (const table of saved) for (const part of table.rows.flat(2)) if (typeof part !== 'string') allowed.add(part.key);
  const issues: { table: number; row: number; col: number; reason: Issue }[] = [];
  const tables = drafts.map((d, table) => {
    let refs = 0;
    const rows = d.rows.map((cells, row) => cells.map((text, col) => {
      const result = parseCell(text, aliases, allowed);
      if (typeof result === 'string') {
        issues.push({ table, row, col, reason: result });
        return [];
      }
      refs += result.filter(part => typeof part !== 'string').length;
      return result;
    }));
    if (!d.title.trim() || (!refs && !issues.some(i => i.table === table))) {
      issues.push({ table, row: 0, col: 0, reason: 'empty' });
    }
    return { ...d, rows };
  });
  return { tables, issues };
}

export function formatReading(item: Reading, digits: number) {
  if (!item || !item.value.trim() || !Number.isFinite(Number(item.value))) return '—';
  let n = Number(item.value), suffix = item.units;
  const scale = byteLikeScale(suffix);
  if (scale) {
    let i = 0;
    while (i < scale.labels.length - 1 && Math.abs(n) >= scale.base) { n /= scale.base; i++; }
    suffix = scale.labels[i];
  }
  return Number(n.toFixed(digits)).toString() + (suffix ? ' ' + suffix : '');
}

export function itemLabel(item: Item, lang: string) {
  if (!item.datastore) return item.name;
  const mode = item.key.match(/,(p?used|p?free)\]$/i)?.[1]?.toLowerCase();
  const suffix = mode === 'pfree' ? (monitoringText(lang, 'tableReadings.free'))
    : mode === 'pused' ? (monitoringText(lang, 'tableReadings.used'))
    : mode === 'free' ? (monitoringText(lang, 'tableReadings.freeSpace'))
    : mode === 'used' ? (monitoringText(lang, 'tableReadings.usedSpace'))
    : monitoringText(lang, 'tableReadings.capacity');
  return item.datastore + ' · ' + suffix;
}

export function presets(items: Item[], lang: string): Draft[] {
  const byKey = new Map(items.map(i => [i.key, i]));
  const pools: string[][] = [], mounts: string[] = [], values: string[] = [];
  for (const item of items) {
    const ds = /^(vmware\.hv\.datastore\.size\[.+),pfree\]$/i.exec(item.key);
    if (ds) {
      const total = byKey.get(ds[1] + ']') ?? byKey.get(ds[1] + ',total]');
      const name = total?.name || item.name;
      const label = item.datastore || name.match(/datastore\s*\[([^\]]+)\]/i)?.[1]
        || name.replace(/:\s*(?:total|free|remaining|available|總容量|剩餘).*$/i, '');
      pools.push([label.slice(0, 64), total ? expression(total.key) : '—', expression(item.key)]);
    }
    const fs = /^(?:vmware\.vm\.)?vfs\.fs\.size\[.*?("[^"]+"|[^,]+),pused\]$/i.exec(item.key);
    if (fs) {
      const mount = fs[1].replace(/^"|"$/g, '');
      mounts.push((mount === '/' ? 'root' : mount).slice(0, 64));
      values.push(expression(item.key));
    }
  }
  const result: Draft[] = [];
  for (let i = 0; i < pools.length; i += 64) {
    result.push({ title: (monitoringText(lang, 'tableReadings.datastores')) + (i ? ' ' + (i / 64 + 1) : ''), digits: 4,
      headers: [monitoringText(lang, 'tableReadings.datastore'), monitoringText(lang, 'tableReadings.capacity'), monitoringText(lang, 'tableReadings.free2')], rows: pools.slice(i, i + 64) });
  }
  for (let i = 0; i < mounts.length; i += 16) {
    result.push({ title: (monitoringText(lang, 'tableReadings.partitionUsage')) + (i ? ' ' + (i / 16 + 1) : ''), digits: 4,
      headers: mounts.slice(i, i + 16), rows: [values.slice(i, i + 16)] });
  }
  return result;
}

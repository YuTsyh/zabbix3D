import type { DirectoryHost } from './hostPlan';
import { normalizeSearchText } from './zabbixHostSearch';

// Accept UTF-8 comma-separated, one host per line. If more than one identifier
// is provided, every value must match the same unique directory entry.
function parseLine(line: string) {
  const fields: string[] = [];
  let value = '', quoted = false, closed = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted && ch === '"' && line[i + 1] === '"') { value += '"'; i++; }
    else if (ch === '"') {
      if (quoted) { quoted = false; closed = true; }
      else if (!value && !closed) quoted = true;
      else throw Error('quotes');
    } else if (!quoted && ch === ',') {
      fields.push(value.trim()); value = ''; closed = false;
    } else if (!closed || !ch.trim()) value += ch;
    else throw Error('field');
  }
  if (quoted) throw Error('quotes');
  return [...fields, value.trim()];
}

export function matchCSV(text: string, directory: DirectoryHost[]) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const header = parseLine(lines.shift() || '').map(f => f.toLowerCase());
  if (lines.length > 10002 || !header.some(key => ['hostid','name','host','ip'].includes(key))
    || new Set(header).size !== header.length) throw Error('header');
  const index = new Map<string, Set<string>>();
  function add(field: string, value: string | undefined, id: string) {
    if (!value) return;
    const key = field + ':' + normalizeSearchText(value);
    if (!index.has(key)) index.set(key, new Set());
    index.get(key)!.add(id);
  }
  for (const h of directory) {
    add('hostid', h.hostid, h.hostid);
    add('name', h.name, h.hostid);
    add('host', h.host, h.hostid);
    for (const n of h.interfaces ?? []) add('ip', n.ip, h.hostid);
  }
  const ids = new Set<string>();
  const skipped: number[] = [];
  lines.forEach((line, i) => {
    if (!line.trim()) return;
    const values = parseLine(line);
    if (values.length !== header.length) throw Error('width');
    const matches: Set<string>[] = [];
    header.forEach((field, j) => {
      if (!values[j] || !['hostid','name','host','ip'].includes(field)) return;
      matches.push(index.get(field + ':' + normalizeSearchText(values[j])) ?? new Set());
    });
    const candidates = [...(matches[0] ?? [])].filter(id => matches.every(group => group.has(id)));
    if (candidates.length === 1 && !ids.has(candidates[0])) ids.add(candidates[0]);
    else skipped.push(i + 2);
  });
  return { ids, skipped };
}

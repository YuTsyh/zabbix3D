import { networkTotals } from './networkTotals.js';
import { overrideMetrics, type MetricMap } from './zabbixSettings.js';
import { networkSource, parseZabbixItemsToMetrics, usageReading, type NetworkPort, type ParsedHostMetrics, type UsageSource, type UsageField } from '../utils/parseZabbixMetrics.js';

export type Choice = { key: string; name: string; units: string; value: string; numeric: boolean };
type Rule = { key: string; mode: 'used' | 'free' | 'ratio' | 'available' | 'raw'; totalKey?: string; label?: string };
type Table = {
  title: string; digits: number; headers: string[];
  rows: (string | { key: string })[][][];
};
export type Rules = Partial<Record<UsageField, Rule>> & { tables?: Table[] };
export const fields = ['cpu', 'memory', 'disk', 'netIn', 'netOut', 'custom'] as const;
export const rulesKey = (host: string) => 'zabbix.sources.v1.' + host;
const validKey = (v: unknown) => typeof v === 'string' && v.length > 0 && v.length <= 2048 && !/[\r\n]/.test(v);
function validTables(input: unknown): input is Table[] {
  const text = (value: unknown, length: number) => typeof value === 'string' && value.length <= length;
  return Array.isArray(input) && input.length <= 8 && input.every((table: Table) =>
    table && Object.keys(table).every(k => ['title','digits','headers','rows'].includes(k))
    && text(table.title, 80) && table.title.trim()
    && Number.isInteger(table.digits) && table.digits >= 0 && table.digits <= 6
    && Array.isArray(table.headers) && table.headers.length > 0 && table.headers.length <= 16
    && table.headers.every(h => text(h, 64))
    && Array.isArray(table.rows) && table.rows.length > 0 && table.rows.length <= 64
    && table.rows.every(row => Array.isArray(row) && row.length === table.headers.length
      && row.every(cell => Array.isArray(cell) && cell.length <= 33 && cell.every(part =>
        text(part, 4096) || (part && typeof part === 'object' && Object.keys(part).length === 1 && validKey(part.key)))))
    && table.rows.some(row => row.some(cell => cell.some(part => typeof part !== 'string'))));
}

export function tableKeys(rules: Rules) {
  return new Set(rules.tables?.flatMap(t => t.rows.flat(2).flatMap(part => typeof part === 'string' ? [] : [part.key])));
}

// Resolve prevalidated references from this host's numeric snapshot. Keep free and used values in native units.
function renderTables(rules: Rules, items: Map<string, Choice>) {
  return (rules.tables ?? []).map(({ title, digits, headers, rows }) => ({
    title, digits, headers,
    rows: rows.map(row => row.map(cell => cell.map(part => {
      if (typeof part === 'string') return part;
      const item = items.get(part.key);
      return item ? { value: item.value, units: item.units } : null;
    }))),
  }));
}

export function validRules(input: unknown): input is Rules {
  return !!input && typeof input === 'object' && !Array.isArray(input) &&
    Object.entries(input).every(([field, rule]) => field === 'tables' ? validTables(rule) : fields.includes(field as UsageField)
      && rule && typeof rule === 'object' && !Array.isArray(rule)
      && Object.keys(rule).every(k => ['key','mode','totalKey','label'].includes(k))
      && validKey(rule.key) && ['used','free','ratio','available','raw'].includes(rule.mode)
      && (rule.totalKey === undefined || (validKey(rule.totalKey) && rule.totalKey !== rule.key))
      && (rule.label === undefined || (field === 'custom' && typeof rule.label === 'string' && rule.label.length <= 32)));
}

export function readRules(value?: string): Rules {
  try {
    const rules = JSON.parse(value ?? '{}');
    if (validRules(rules)) return rules;
  } catch { /* Fall back to host defaults. */ }
  return {};
}

export function choices(rows: {itemid?: string; key_?: string; name?: string; units?: string; lastvalue?: string; value_type?: string | number}[]): Choice[] {
  return rows.filter(row => validKey(row.key_) && ['0','3'].includes(String(row.value_type))
    && String(row.lastvalue ?? '').trim() && Number.isFinite(Number(row.lastvalue)))
    .map(row => ({ key: row.key_!, name: row.name || row.key_!, units: (row.units || '').trim(), value: String(row.lastvalue), numeric: true }));
}

function resolve(field: UsageField, rule: Rule, items: Map<string, Choice>, defaults: ParsedHostMetrics) {
  const item = items.get(rule.key);
  if (!item) return;
  const { key, units } = item;
  const n = Number(item.value);
  if (!Number.isFinite(n)) return;
  if (field === 'custom') {
    if (rule.mode !== 'raw' || rule.totalKey) return;
    return { key, units, mode: 'raw', label: rule.label?.trim() || item.name, rawValue: n } satisfies UsageSource;
  }
  const total = rule.totalKey ? items.get(rule.totalKey) : undefined;
  if (rule.totalKey && (!total || !(Number(total.value) > 0))) return;
  const base = defaults.volumes?.find(v => v.key === key) ?? defaults.sources[field];
  const capacity = total ? { total: Number(total.value), capacityUnit: total.units }
    : base?.key === key ? { total: base.total, capacityUnit: base.capacityUnit } : {};
  if (field === 'netIn' || field === 'netOut') {
    if (rule.mode !== 'raw' || n < 0 || !/^([KMGT]?[bB]ps|bits?\/s|bytes?\/s)$/.test(units) || (total && total.units !== 'bps')) return;
    return { key, units, mode: 'raw', ...capacity } satisfies UsageSource;
  }
  if (rule.mode === 'raw') return;
  if (rule.mode === 'ratio' || rule.mode === 'available') {
    if (!total || total.units !== units || n < 0 || n > Number(total.value)) return;
    return { key, units, mode: rule.mode, ...capacity } satisfies UsageSource;
  }
  if ((units && units !== '%') || n < 0 || n > 100 || (total && total.units === '%')) return;
  // Explicit percentages are never guesses about fractions, even without a unit.
  return { key, units: '%', mode: rule.mode === 'free' ? 'inverse' : 'raw', ...capacity } satisfies UsageSource;
}

export function applyRules(defaults: ParsedHostMetrics, choices: Choice[], rules: Rules) {
  const items = new Map(choices.map(i => [i.key, i]));
  const networkTotal = !rules.netIn && !rules.netOut ? networkTotals(defaults.interfaces)?.total : undefined;
  const result = { ...defaults, networkTotal, sources: { ...defaults.sources }, unavailable: [] as UsageField[], tables: renderTables(rules, items) };
  if (!Object.keys(rules).length) return result;
  for (const field of fields) {
    const rule = rules[field];
    if (!rule) continue;
    const source = resolve(field, rule, items, defaults);
    if (!source) { result.unavailable.push(field); continue; }
    result.sources[field] = source;
    result[field] = usageReading(source, Number(items.get(rule.key)!.value));
    if (field === 'netIn') result.netInUnits = source.units;
    if (field === 'netOut') result.netOutUnits = source.units;
  }
  // One explicit source also selects its own peer. Never borrow the previous adapter's traffic.
  const active = (['netIn','netOut'] as const).filter(f => rules[f] && !result.unavailable.includes(f));
  let custom: NetworkPort | undefined;
  for (const field of active) {
    const key = rules[field]!.key;
    const nic = defaults.interfaces?.find(i => i[field]?.key === key);
    if (!nic) {
      const item = items.get(key)!;
      custom ??= { label: item.name };
      custom[field] = { key, value: Number(item.value), units: item.units };
      if (custom.label !== item.name) custom.label += ' / ' + item.name;
      result.interfaces = [custom, ...(defaults.interfaces ?? [])];
    } else if (!rules[field]?.totalKey) {
      result.sources[field] = networkSource(nic[field]!, nic.speed);
    }
    if (active.length !== 1) continue;
    const other = field === 'netIn' ? 'netOut' : 'netIn';
    const peer = nic?.[other];
    result[other] = peer?.value ?? null;
    result[other === 'netIn' ? 'netInUnits' : 'netOutUnits'] = peer?.units;
    if (peer) result.sources[other] = networkSource(peer, nic?.speed);
    else delete result.sources[other];
  }
  return result;
}

export function hostSummary(rows: Parameters<typeof choices>[0], map: MetricMap, rules: Rules) {
  const mapped = overrideMetrics(map, rows);
  const defaults = { ...parseZabbixItemsToMetrics(rows), ...mapped };
  for (const field of ['cpu','memory','disk'] as const) {
    if (mapped[field] != null) defaults.sources[field] = { key: map[field], mode: 'raw', units: '%' };
  }
  const result = applyRules(defaults, Object.keys(rules).length ? choices(rows) : [], rules);
  // Resolve after overrides so custom disk and network sources can also be named.
  // The 80-row preview is incomplete and cannot be used for identity lookup.
  const named: Array<{ key: string; itemId?: string } | undefined> = [result.sources.disk, ...(result.volumes ?? []),
    ...(result.interfaces ?? []).flatMap(port => [port.netIn, port.netOut])];
  const ids = new Map<string, string | undefined>();
  for (const source of named) if (source) ids.set(source.key, undefined);
  if (ids.size) {
    for (const row of rows) {
      if (row.key_ && ids.has(row.key_) && row.itemid) ids.set(row.key_, row.itemid);
    }
    for (const source of named) {
      const itemId = source && ids.get(source.key);
      if (source && itemId && /^\d{1,20}$/.test(itemId)) source.itemId = itemId;
    }
  }
  // Only keep inherited global overrides in the legacy mapped values.
  for (const field of ['cpu','memory','disk'] as const) {
    if (rules[field] && !result.unavailable.includes(field)) delete mapped[field];
  }
  return { ...result, mapped };
}

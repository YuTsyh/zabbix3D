import { overrideMetrics, type MetricMap } from './zabbixSettings.js';
import { parseZabbixItemsToMetrics, usageReading, type ParsedHostMetrics, type UsageSource, type UsageField } from '../utils/parseZabbixMetrics.js';

export type Choice = { key: string; name: string; units: string; value: string; numeric: boolean };
type Rule = { key: string; mode: 'used' | 'free' | 'ratio' | 'available' | 'raw'; totalKey?: string; label?: string };
export type Rules = Partial<Record<UsageField, Rule>>;
export const fields = ['cpu', 'memory', 'disk', 'netIn', 'netOut', 'custom'] as const;
export const rulesKey = (host: string) => 'zabbix.sources.v1.' + host;
const validKey = (v: unknown) => typeof v === 'string' && v.length > 0 && v.length <= 2048 && !/[\r\n]/.test(v);
export function validRules(input: unknown): input is Rules {
  return !!input && typeof input === 'object' && !Array.isArray(input) &&
    Object.entries(input).every(([field, rule]) => fields.includes(field as UsageField)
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

export function choices(rows: {key_?: string; name?: string; units?: string; lastvalue?: string; value_type?: string | number}[]): Choice[] {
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
  const result = { ...defaults, sources: { ...defaults.sources }, unavailable: [] as UsageField[] };
  if (!Object.keys(rules).length) return result;
  const items = new Map(choices.map(i => [i.key, i]));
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
  return result;
}

export function hostSummary(rows: Parameters<typeof choices>[0], map: MetricMap, rules: Rules) {
  const mapped = overrideMetrics(map, rows);
  const defaults = { ...parseZabbixItemsToMetrics(rows), ...mapped };
  for (const field of ['cpu','memory','disk'] as const) {
    if (mapped[field] != null) defaults.sources[field] = { key: map[field], mode: 'raw', units: '%' };
  }
  const result = applyRules(defaults, Object.keys(rules).length ? choices(rows) : [], rules);
  // Only keep inherited global overrides in the legacy mapped values.
  for (const field of ['cpu','memory','disk'] as const) {
    if (rules[field] && !result.unavailable.includes(field)) delete mapped[field];
  }
  return { ...result, mapped };
}

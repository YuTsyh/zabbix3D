import { type UsageSource, type Volume, type ItemRow, type Candidate, itemKey, parseVal, unitsOf, isByteUnit, attachCapacity, usageReading } from './metricValues.js';

const opaqueId = /^(?:[a-f\d]{8}-[a-f\d-]{20,}|[a-f\d]{32,}|\d{6,})$/i;

function datastoreName(id: string, ...items: (ItemRow | undefined)[]) {
  for (const item of items) {
    const name = item?.name?.trim();
    if (!name) continue;
    // VMware templates put the discovery name in brackets, not in the key.
    const label = (name.match(/(?:datastore|儲存空間|資料存放區)\s*\[([^\]]+)\]/i)?.[1]
      ?? name.match(/^(?:VMware:\s*)?(.+?):\s*(?:total (?:size|capacity|space)|free space|remaining space|space (?:used|free)|總容量|剩餘空間)/i)?.[1])?.trim();
    if (label && !opaqueId.test(label) && !label.includes('{#') && !label.includes('{$') && (!opaqueId.test(id) || !label.includes(id))) return label;
  }
  return opaqueId.test(id) ? 'Datastore' : id;
}

// Group only by full stem, including VM, datastore or mount point. This runs before the browser's item cap.
export function diskVolumes(items: ItemRow[], candidates: Candidate[]): Volume[] {
  const rows = new Map(items.map(row => [itemKey(row), row]));
  const volumes = new Map<string, Volume>();
  const pattern = /^(.*(?:vfs\.fs|datastore)\.size\[.+),(p?used|p?free)\]$/i;
  function add(source: UsageSource, value: number) {
    const parts = pattern.exec(source.key);
    if (!parts || volumes.has(parts[1])) return;
    const stem = parts[1];
    const implicit = rows.get(stem + ']');
    const total = rows.get(stem + ',total]') ??
      (implicit && /total|capacity|總容量/i.test(implicit.name || '') ? implicit : undefined);
    const label = stem.match(/(?:\[|,)("[^"]+"|[^,]+)$/)?.[1].replace(/^"|"$/g, '') || rows.get(source.key)?.name || stem;
    const volume: Volume = { ...source, label, value };
    if (/datastore\.size\[/i.test(stem)) {
      volume.datastoreId = label;
      volume.label = datastoreName(label, rows.get(source.key), total, implicit);
    }
    if (total && isByteUnit(unitsOf(total))) attachCapacity(volume, total);
    volumes.set(stem, volume);
  }
  for (const c of candidates) {
    const physical = /^vfs\.dev\.util\[(.+)\]$/i.exec(c.source.key);
    if (physical) {
      volumes.set(c.source.key, { ...c.source, label: 'I/O · ' + physical[1], value: c.value });
    } else add(c.source, c.value);
  }
  for (const [key, item] of rows) {
    const match = pattern.exec(key);
    if (!match || volumes.has(match[1]) || match[2].startsWith('p')) continue;
    const total = rows.get(match[1] + ',total]');
    if (!total || !isByteUnit(unitsOf(item)) || unitsOf(total) !== unitsOf(item)) continue;
    const raw = parseVal(item), size = parseVal(total);
    if (raw == null || !size || size <= 0 || raw < 0 || raw > size) continue;
    const source: UsageSource = { key, mode: match[2] === 'used' ? 'ratio' : 'available', total: size, capacityUnit: total.units };
    add(source, usageReading(source, raw)!);
  }
  const list = [...volumes.values()];
  const groups = new Map<string, Volume[]>();
  for (const v of list) {
    if (!v.datastoreId) continue;
    const key = v.label.toLowerCase();
    const group = groups.get(key) ?? [];
    group.push(v);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    if (group.length === 1 && group[0].label !== 'Datastore') continue;
    // Use just enough of the ID to distinguish equal names even when their suffixes match.
    const ids = group.map(v => v.datastoreId!);
    const length = [6, 10, 16].find(n => new Set(ids.map(id => id.slice(-n))).size === ids.length);
    group.forEach((v,i) => { v.label += ' · ' + (length ? ids[i].slice(-length) : String(i+1)); });
  }
  return list.sort((a,b) => a.label.localeCompare(b.label, 'en', { numeric: true }));
}

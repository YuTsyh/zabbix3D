/**
 * Map Zabbix item rows → cpu / memory / disk / net metrics for UI bars.
 *
 * Root cause of "bars vanished while monitoring exists":
 * - Treating raw VMware Hz as % produced 1e9% → UI hid bars.
 * - Over-strict rejection then nulled *all* CPU usage keys, including real 0–100 values.
 * - First-match wins picked a weak item and never upgraded to a better one.
 *
 * Strategy:
 * 1. Prefer Zabbix **units** (`%`, `Hz`, `B`) over name guessing.
 * 2. Collect scored **candidates**; pick the best (never first-wins).
 * 3. UI bars = used percent 0–100 (higher = fuller). Invert pavailable / free.
 * 4. Never emit raw Hz or values > 100.5 as percent.
 * 5. If only VMware usage Hz exists, derive % from cores × frequency when possible.
 */

export type UsageSource = {
  key: string;
  itemId?: string;
  mode: 'percent' | 'inverse' | 'ratio' | 'available' | 'load' | 'raw';
  units?: string;
  total?: number;
  capacityUnit?: string;
  rawValue?: number;
  label?: string;
};
export type UsageField = 'cpu' | 'memory' | 'disk' | 'netIn' | 'netOut' | 'custom';

export type ParsedHostMetrics = {
  custom?: number | null;
  volumes?: Volume[];
  interfaces?: NetworkPort[];
  sources: Partial<Record<UsageField, UsageSource>>;
  cpu: number | null;
  memory: number | null;
  disk: number | null;
  netInUnits?: string;
  netOutUnits?: string;
  netIn: number | null;
  netOut: number | null;
};

export type Volume = UsageSource & { label: string; value: number; datastoreId?: string };

type ItemRow = {
  itemid?: string;
  key_?: string;
  key?: string;
  name?: string;
  lastvalue?: string;
  value?: string;
  units?: string;
  value_type?: string | number;
};

type Candidate = { value: number; score: number; source: UsageSource };

function itemKey(item: ItemRow): string {
  return String(item.key_ ?? item.key ?? '');
}

function parseVal(item: ItemRow): number | null {
  const raw = item.lastvalue ?? item.value ?? '';
  const v = parseFloat(String(raw));
  return Number.isFinite(v) ? v : null;
}

function unitsOf(item: ItemRow): string {
  return String(item.units ?? '').trim().toLowerCase();
}

/**
 * Normalize a raw Zabbix number into 0–100 percent.
 *
 * Important: `system.cpu.util` with units `%` and lastvalue `1.4` means **1.4%**,
 * not a fraction. The old rule `val <= 1.5 → ×100` turned 1.4% into 140% then
 * clampPct dropped it → CPU bar stuck at 0 while the item list still showed 1.4%.
 *
 * - units include `%`: value is already percent; only scale VMware centipercent (101–10000)
 * - otherwise: (0, 1] as fraction → ×100; integer 101–10000 → /100; else leave as-is
 */
export function asPercent(val: number, units: string = ''): number {
  if (isPercentUnit(units)) {
    if (val > 100 && val <= 10000 && Number.isInteger(val)) return val / 100;
    return val;
  }
  if (val > 0 && val <= 1) return val * 100;
  if (val > 100 && val <= 10000 && Number.isInteger(val)) return val / 100;
  return val;
}

/** Accept only bar-safe percent. */
export function clampPct(val: number): number | null {
  if (!Number.isFinite(val)) return null;
  if (val < 0 || val > 100.5) return null;
  return Math.min(100, Math.max(0, val));
}

/** Drop absurd cached values so UI never receives billion-% bars. */
export function sanitizeMetricPercent(val: unknown): number | null {
  if (val == null || typeof val !== 'number' || !Number.isFinite(val)) return null;
  return clampPct(val);
}

function isPercentUnit(units: string): boolean {
  return units === '%' || units === 'percent' || units.includes('%');
}

function isHzUnit(units: string): boolean {
  return units === 'hz' || units === 'mhz' || units === 'ghz';
}

function isByteUnit(units: string): boolean {
  if (isHzUnit(units) || units.includes('bit') || units.includes('bps')) return false;
  return (
    units === 'b'
    || units === 'byte'
    || units === 'bytes'
    || units === 'kb'
    || units === 'mb'
    || units === 'gb'
    || units === 'tb'
    || units === 'kib'
    || units === 'mib'
    || units === 'gib'
    || units.endsWith('b')
  );
}

function looksLikeCpu(keyL: string, nameL: string): boolean {
  return (
    keyL.includes('cpu')
    || keyL.includes('processor')
    || nameL.includes('cpu')
    || nameL.includes('processor')
  );
}

function looksLikeMemory(keyL: string, nameL: string): boolean {
  return (
    keyL.includes('memory')
    || keyL.includes('mem.')
    || keyL.includes('vm.memory')
    || keyL.includes('hv.memory')
    || nameL.includes('memory')
    || nameL.includes('記憶體')
    || nameL.includes('内存')
  );
}

function looksLikeDisk(keyL: string, nameL: string): boolean {
  return (
    keyL.startsWith('vfs.dev.util[')
    || keyL.includes('vfs.fs')
    || keyL.includes('disk')
    || nameL.includes('disk')
    || nameL.includes('space utilization')
    || nameL.includes('filesystem')
  );
}

/** VMware aggregated CPU usage counters in Hz (not percent). */
function isVmwareCpuHzKey(keyL: string): boolean {
  if (keyL.includes('usage.perf') || keyL.includes('utilization') || keyL.includes('.util')) {
    return false;
  }
  return (
    keyL.includes('vmware.hv.cpu.usage')
    || keyL.includes('vmware.vm.cpu.usage')
  );
}

function pushCandidate(list: Candidate[], value: number | null, score: number, source: UsageSource): void {
  if (value == null || !Number.isFinite(value) || score <= 0) return;
  const pct = clampPct(value);
  if (pct == null) return;
  list.push({ value: pct, score, source });
}

function bestCandidate(list: Candidate[]): Candidate | null {
  if (list.length === 0) return null;
  let best = list[0];
  for (let i = 1; i < list.length; i++) {
    if (list[i].score > best.score) best = list[i];
  }
  return best;
}

export function parseZabbixItemsToMetrics(hostItems: ItemRow[]): ParsedHostMetrics {
  const cpuCandidates: Candidate[] = [];
  const memCandidates: Candidate[] = [];
  const diskCandidates: Candidate[] = [];

  const sources: ParsedHostMetrics['sources'] = {};
  let cpuKey = '', cpuUnits = '', usedKey = '', availableKey = '';
  let usedUnit = '', availableUnit = '', memoryUnit = '';
  let cpuHzUsage: number | null = null;
  let cpuHzTotal: number | null = null;
  let cpuCoreNum: number | null = null;
  let cpuCoreFreq: number | null = null;

  let memUsedBytes: number | null = null;
  let memTotalBytes: number | null = null;
  let memAvailBytes: number | null = null;

  for (const item of hostItems) {
    const key = itemKey(item);
    const keyL = key.toLowerCase();
    const name = String(item.name || '');
    const nameL = name.toLowerCase();
    const units = unitsOf(item);
    const val = parseVal(item);
    if (val == null || (item.value_type != null && !['0', '3'].includes(String(item.value_type)))) continue;

    // ─────────── CPU ───────────
    if (looksLikeCpu(keyL, nameL)) {
      // Hardware capacity (for Hz → % conversion)
      if (
        keyL.includes('hw.cpu.num')
        || keyL.includes('cpu.num')
        || keyL.includes('system.cpu.num')
        || (nameL.includes('number of cpu') && val > 0 && val < 10000 && !isPercentUnit(units))
      ) {
        if (val > 0 && val < 10000 && Number.isFinite(val)) cpuCoreNum = val;
      }
      if (
        keyL.includes('hw.cpu.freq')
        || keyL.includes('cpu.freq')
        || (nameL.includes('cpu frequency') && isHzUnit(units))
      ) {
        if (val > 1000) cpuCoreFreq = val;
      }
      if (
        keyL.includes('usage.max')
        || keyL.includes('cpu.capacity')
        || (keyL.includes('cpu') && keyL.includes('max') && isHzUnit(units))
      ) {
        if (val > 100) cpuHzTotal = val;
      }

      const isHz =
        isVmwareCpuHzKey(keyL)
        || (isHzUnit(units) && !keyL.includes('usage.perf') && !keyL.includes('.util'));

      if (isHz) {
        // Raw usage Hz — never as %
        if (
          val >= 0
          && keyL.includes('usage')
          && !keyL.includes('max')
          && !keyL.includes('freq')
          && !keyL.includes('num')
        ) {
          cpuHzUsage = val;
          cpuKey = key;
          cpuUnits = item.units || 'Hz';
        }
      } else {
        // Percent-like CPU — score by confidence
        let score = 0;

        if (keyL.includes('system.cpu.util')) score = 100;
        else if (keyL.includes('usage.perf') || keyL.includes('cpu.utilization')) score = 95;
        else if (keyL.includes('system.cpu.usage')) score = 90;
        else if (keyL.includes('perf_counter') || keyL.includes('% processor')) score = 88;
        else if (nameL.includes('utilization') || nameL.includes('util')) score = 80;
        else if (nameL.includes('cpu usage') || nameL.includes('processor time')) score = 70;
        else if (keyL.includes('cpu.usage') || keyL.includes('cpu.util')) score = 65;
        else if (isPercentUnit(units) && looksLikeCpu(keyL, nameL)) score = 50;
        else score = 0;

        // Boost when Zabbix declares %
        if (score > 0 && isPercentUnit(units)) score += 15;

        // Empty units: only accept percent-sized values (rejects bare 1e9 "CPU usage")
        if (score > 0 && !isPercentUnit(units) && !isHzUnit(units) && !isByteUnit(units)) {
          if (val < 0 || val > 100.5) score = 0;
          else score = Math.max(1, score - 10); // slightly lower confidence without units
        }

        // Units % with absurd value after asPercent → clampPct drops
        if (score > 0) {
          // Skip idle / free CPU metrics
          if (nameL.includes('idle') || keyL.includes('idle')) score = 0;
          else pushCandidate(cpuCandidates, asPercent(val, units), score, { key, units, mode: 'percent' });
        }
      }
    }

    // ─────────── Memory ───────────
    // VMware reports shared, ballooned and host overhead independently of guest usage.
    const otherVmMemory = /^vmware\.vm\.memory\.size\.(?!usage\.guest\[)/.test(keyL)
      || /^vmware\.hv\.memory\.size\./.test(keyL);
    if (!otherVmMemory && looksLikeMemory(keyL, nameL)) {
      const isAvail =
        keyL.includes('pavailable')
        || keyL.includes('[available]')
        || keyL.includes('[free]')
        || keyL.includes('[pavailable]')
        || nameL.includes('available')
        || nameL.includes('free memory')
        || nameL.includes('memory free');

      const isPused =
        keyL.includes('pused')
        || keyL.includes('[pused]')
        || keyL.includes('vm.memory.util');

      const isUsedName =
        isPused
        || nameL.includes('utilization')
        || nameL.includes('% committed')
        || nameL.includes('used memory')
        || nameL.includes('memory used')
        || (nameL.includes('usage') && !isAvail)
        || (nameL.includes('used') && !isAvail);

      // Percent memory
      if (isPercentUnit(units) || isPused || keyL.includes('pavailable') || keyL.includes('vm.memory.util')) {
        if (isPused) {
          pushCandidate(memCandidates, asPercent(val, units), 100 + (isPercentUnit(units) ? 10 : 0), { key, units, mode: 'percent' });
        } else if (isAvail && (isPercentUnit(units) || keyL.includes('pavailable'))) {
          // Invert free → used for the bar
          pushCandidate(memCandidates, 100 - asPercent(val, units), 70, { key, units, mode: 'inverse' });
        } else if (isUsedName && !isAvail) {
          pushCandidate(memCandidates, asPercent(val, units), 85 + (isPercentUnit(units) ? 10 : 0), { key, units, mode: 'percent' });
        } else if (!isAvail && val >= 0 && val <= 100.5 && (nameL.includes('util') || nameL.includes('usage'))) {
          pushCandidate(memCandidates, asPercent(val, units), 60, { key, units, mode: 'percent' });
        }
      } else if (
        isByteUnit(units)
        || keyL.includes('vm.memory.size')
        || keyL.includes('hv.memory')
        || keyL.includes('vmware.hv.memory')
      ) {
        if (
          keyL.startsWith('vmware.vm.memory.size.usage.guest[')
          || keyL.includes('[used]')
          || keyL.includes('memory.used')
          || keyL.includes('hv.memory.used')
          || (nameL.includes('used') && !isAvail)
        ) {
          memUsedBytes = val;
          usedKey = key;
          usedUnit = item.units || 'B';
        } else if (
          keyL.includes('[available]')
          || keyL.includes('[free]')
          || keyL.includes('memory.free')
          || isAvail
        ) {
          memAvailBytes = val;
          availableKey = key;
          availableUnit = item.units || 'B';
        } else if (
          keyL.includes('[total]')
          || /^vmware\.(vm|hv)\.memory\.size(\[|$)/.test(keyL)
          || nameL.includes('total memory')
          || nameL === 'memory size'
        ) {
          memTotalBytes = val;
          memoryUnit = item.units || 'B';
        }
      } else if (val >= 0 && val <= 100.5) {
        // No units — percent-sized
        if (isPused) pushCandidate(memCandidates, asPercent(val, units), 90, { key, units, mode: 'percent' });
        else if (keyL.includes('pavailable')) pushCandidate(memCandidates, 100 - asPercent(val, units), 65, { key, units, mode: 'inverse' });
        else if (nameL.includes('memory utilization') || nameL.includes('memory usage')) {
          if (!isAvail) pushCandidate(memCandidates, asPercent(val, units), 55, { key, units, mode: 'percent' });
        }
      }
    }

    // ─────────── Disk ───────────
    if ((looksLikeDisk(keyL, nameL) || keyL.startsWith('vmware.hv.datastore.size['))
        && !keyL.includes('vfs.fs.inode')) {
      const io = keyL.startsWith('vfs.dev.util[');
      const volume = /(?:vfs\.fs|datastore)\.size\[/.test(keyL);
      const root = /[,\[]\s*"?(?:\/|c:)"?,p(?:used|free)\]$/.test(keyL);
      // A disk's busy time can be the first percentage returned, but is not space usage.
      const score = io ? 10 : volume ? (root ? 110 : 85) : 50;
      if (keyL.includes('pfree') || (!keyL.includes('pused') && isPercentUnit(units) && nameL.includes('free'))) {
        pushCandidate(diskCandidates, 100 - asPercent(val, units), score, { key, units, mode: 'inverse' });
      } else if (keyL.includes('pused') || (isPercentUnit(units) && (io || nameL.includes('util') || nameL.includes('used')))) {
        pushCandidate(diskCandidates, asPercent(val, units), score, { key, units, mode: 'percent' });
      }
    }
  }

  // Memory from bytes (medium confidence)
  if (memUsedBytes != null && memTotalBytes != null && memTotalBytes > 0 && usedUnit === memoryUnit) {
    pushCandidate(memCandidates, (memUsedBytes / memTotalBytes) * 100, 75, { key: usedKey, mode: 'ratio', total: memTotalBytes, capacityUnit: memoryUnit });
  } else if (memAvailBytes != null && memTotalBytes != null && memTotalBytes > 0 && availableUnit === memoryUnit) {
    pushCandidate(memCandidates, ((memTotalBytes - memAvailBytes) / memTotalBytes) * 100, 72, { key: availableKey, mode: 'available', total: memTotalBytes, capacityUnit: memoryUnit });
  }

  // CPU from Hz / capacity
  if (cpuHzUsage != null) {
    let total = cpuHzTotal;
    if ((total == null || total <= 0) && cpuCoreNum != null && cpuCoreFreq != null && cpuCoreNum > 0) {
      total = cpuCoreNum * cpuCoreFreq;
    }
    if (total != null && total > 0) {
      pushCandidate(cpuCandidates, (cpuHzUsage / total) * 100, 40, { key: cpuKey, mode: 'ratio', total, capacityUnit: cpuUnits });
    }
  }

  // Load average fallback (low confidence)
  if (cpuCandidates.length === 0) {
    for (const item of hostItems) {
      const keyL = itemKey(item).toLowerCase();
      if (keyL.includes('system.cpu.load') && keyL.includes('avg1')) {
        const val = parseVal(item);
        if (val != null) {
          pushCandidate(cpuCandidates, Math.min(100, val * 50), 20, { key: itemKey(item), mode: 'load' });
          break;
        }
      }
    }
  }

  const cpu = bestCandidate(cpuCandidates), memory = bestCandidate(memCandidates), disk = bestCandidate(diskCandidates);
  if (cpu) {
    sources.cpu = cpu.source;
    if (cpu.source.mode === 'percent' && cpuCoreNum) {
      Object.assign(sources.cpu, { total: cpuCoreNum, capacityUnit: 'cores' });
    }
  } else if (cpuHzUsage != null) {
    // A VM may expose only frequency. Keep the native measurement instead of guessing a %.
    sources.cpu = { key: cpuKey, mode: 'raw', rawValue: cpuHzUsage, units: cpuUnits };
  }
  if (memory) {
    sources.memory = memory.source;
    if (memTotalBytes && memTotalBytes > 0) {
      Object.assign(sources.memory, { total: memTotalBytes, capacityUnit: memoryUnit });
    }
  } else if (memUsedBytes != null && memUsedBytes >= 0) {
    sources.memory = { key: usedKey, mode: 'raw', rawValue: memUsedBytes, units: usedUnit };
  }
  if (disk) sources.disk = disk.source;
  const volumes = diskVolumes(hostItems, diskCandidates);
  // Keep a physical busy-time counter separate from the filesystem's space usage.
  const match = volumes.find(v => v.key === disk?.source.key);
  if (match) sources.disk = match;
  if (!disk || disk.score <= 10) {
    const space = volumes.find(v => !v.key.startsWith('vfs.dev.util['));
    if (space) sources.disk = space;
  }
  const { ports, best } = networkPorts(hostItems);
  if (best?.netIn) sources.netIn = networkSource(best.netIn, best.speed);
  if (best?.netOut) sources.netOut = networkSource(best.netOut, best.speed);

  return {
    sources,
    cpu: cpu?.value ?? null,
    memory: memory?.value ?? null,
    volumes,
    disk: volumes.find(v => v.key === sources.disk?.key)?.value ?? disk?.value ?? null,
    interfaces: ports,
    netIn: best?.netIn?.value ?? null, netInUnits: sources.netIn?.units,
    netOut: best?.netOut?.value ?? null, netOutUnits: sources.netOut?.units,
  };
}

function attachCapacity(source: UsageSource, item: ItemRow) {
  const total = parseVal(item);
  if (total && total > 0) Object.assign(source, { total, capacityUnit: item.units });
}

// Summary charts use the same conversion as the bar. The item browser stays raw.
export function usageReading(source: UsageSource, value: number): number | null {
  switch (source.mode) {
    case 'raw': return value;
    case 'percent': return clampPct(asPercent(value, source.units));
    case 'inverse': return clampPct(100 - asPercent(value, source.units));
    case 'load': return clampPct(Math.min(100, value * 50));
    case 'ratio':
    case 'available': {
      if (!source.total || source.total <= 0) return null;
      const pct = value / source.total * 100;
      return clampPct(source.mode === 'available' ? 100 - pct : pct);
    }
  }
}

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
function diskVolumes(items: ItemRow[], candidates: Candidate[]): Volume[] {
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

export type NetworkReading = { key: string; units: string; value: number; itemId?: string };
export type NetworkPort = { label: string; netIn?: NetworkReading; netOut?: NetworkReading; speed?: number };

// Match by the adapter parameter (or SNMP ifIndex), never by display text or row order.
function networkPorts(items: ItemRow[]) {
  type Pair = NetworkPort & { score: number; port: string; priority: number };
  const groups = new Map<string, Pair>();
  for (const row of items) {
    const key = itemKey(row), name = String(row.name ?? '').trim();
    const match = /^(.*?(?:net\.if|network))\.(in|out|speed)(?:\[(.*)\])?$/i.exec(key);
    const named = /(?:^|\s)Interface\s+(.+?):\s*(?:bits?|bytes?)\s+(received|sent)\b/i.exec(name);
    if (!match && !named && !/(?:bits (?:received|sent)|(?:incoming|outgoing) network traffic)/i.test(name)) continue;
    if (row.value_type != null && !['0','3'].includes(String(row.value_type))) continue;
    const value = parseVal(row), units = String(row.units ?? '').trim();
    if (value == null || value < 0 || !key || (units && !/^(?:[kmgt]?bps|bits?\/s|bytes?\/s)$/i.test(units))) continue;
    if (/net\.if\.(?:in|out)\.|,(?:packets|pps|errors|dropped|discarded)\s*\]$/i.test(key)
        || /\b(?:packets|errors|drops|discards)\b/i.test(name)) continue;
    const family = match?.[1].toLowerCase();
    const direction = match?.[2].toLowerCase() ?? (/received|incoming/i.test(name) ? 'in' : 'out');
    const params = (match?.[3] || '').trim().replace(/,\s*(?:bps|bytes|bits|octets)$/i, '');
    const snmp = /^if(?:(?:HC)?(?:In|Out)Octets|HighSpeed|Speed)\.(\d+)$/i.exec(params);
    const raw = params.replace(/^"(.*)"$/, '$1');
    const iface = raw.includes(',') && family?.startsWith('vmware.') ? raw.split(',').at(-1)!.replaceAll('"','').trim() : raw;
    const aggregate = family?.startsWith('vmware.') && family.endsWith('.network');
    const fallback = snmp ? 'ifIndex ' + snmp[1] : aggregate ? 'VMware' : iface || 'Network';
    const id = match ? JSON.stringify([family, snmp ? '#' + snmp[1] : raw])
      : named ? 'named:' + named[1] : 'single:' + key;
    const pair: Pair = groups.get(id) ?? { label: fallback, score: 0, port: snmp?.[1] || iface, priority: 0 };
    groups.set(id, pair);
    if (direction === 'speed') {
      if (units === 'bps' && value > 0) pair.speed = value;
      continue;
    }
    const field = direction === 'in' ? 'netIn' : 'netOut';
    const previous = pair[field];
    if (previous && (previous.units || !units) && !/ifHC(?:In|Out)Octets\./i.test(key)) continue;
    pair[field] = { key, units, value, ...(/^\d{1,20}$/.test(row.itemid ?? '') ? { itemId: row.itemid } : {}) };
    const candidate = named?.[1] ?? name.match(/(?:network interface|interface|adapter)\s*\[([^\]]+)\]/i)?.[1];
    const label = candidate?.replace(/\(\s*\)$/, '').trim();
    const priority = direction === 'in' ? 2 : 1;
    if (label && !/\{[#\$]|\$\d/.test(label) && priority > pair.priority) {
      pair.label = label;
      pair.priority = priority;
    }
    const preference = /^(?:eth0$|ens|eno)/i.test(iface) ? 50
      : /^(?:em|ethernet)/i.test(iface) || /, *bps\]$/i.test(key) ? 40 : /vmnic/i.test(iface) ? 35 : 10;
    pair.score = Math.max(pair.score, preference);
  }
  const ports: NetworkPort[] = [];
  const labels = new Map<string, number>();
  let best: NetworkPort | undefined, bestScore = -1;
  for (const { netIn, netOut, speed, label, score, port } of groups.values()) {
    if (!netIn && !netOut) continue;
    const available = Number(!!netIn?.units) + Number(!!netOut?.units);
    const rank = available * 100 + score + (speed ? 1 : 0);
    const entry: NetworkPort = { label, netIn, netOut, speed };
    if (rank > bestScore) { best = entry; bestScore = rank; }
    if (!available) continue;
    const number = labels.get(label) ?? 0;
    labels.set(label, number + 1);
    if (number) entry.label += ' · ' + (/^\d+$/.test(port) ? port : number + 1);
    if (!netIn?.units) delete entry.netIn;
    if (!netOut?.units) delete entry.netOut;
    ports.push(entry);
  }
  ports.sort((a,b) => a.label.localeCompare(b.label, 'en', { numeric: true }));
  return { ports, best };
}

export function networkSource(reading: NetworkReading, speed?: number): UsageSource {
  return { key: reading.key, mode: 'raw', units: reading.units || undefined,
    ...(speed && { total: speed, capacityUnit: 'bps' }) };
}

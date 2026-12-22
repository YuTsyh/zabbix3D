import { type UsageSource, type ParsedHostMetrics, type ItemRow, type Candidate, itemKey, parseVal, unitsOf, asPercent, clampPct, isPercentUnit, isHzUnit, isByteUnit } from './metricValues.js';
import { networkPorts, networkSource } from './networkPorts.js';
import { diskVolumes } from './diskVolumes.js';

export { sanitizeMetricPercent, usageReading, type UsageSource, type UsageField, type ParsedHostMetrics, type Volume } from './metricValues.js';
export { networkSource, type NetworkReading, type NetworkPort } from './networkPorts.js';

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

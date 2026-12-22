import { type UsageSource, type ItemRow, itemKey, parseVal } from './metricValues.js';

export type NetworkReading = { key: string; units: string; value: number; itemId?: string };
export type NetworkPort = { label: string; netIn?: NetworkReading; netOut?: NetworkReading; speed?: number };

// Match by the adapter parameter (or SNMP ifIndex), never by display text or row order.
export function networkPorts(items: ItemRow[]) {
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

import type { NetworkPort } from '../utils/parseZabbixMetrics.js';

type Direction = 'netIn' | 'netOut';
export type Counter = { field: Direction; key: string; factor: number };
type Sample = { itemid: string; clock: string | number; value?: string | number; value_avg?: string | number };

function factor(units: string) {
  if (/^bits?\/s$/i.test(units)) return 1;
  if (/^bytes?\/s$/i.test(units)) return 8;
  const match = /^([KMGT]?)([bB])ps$/i.exec(units);
  return match ? (match[2] === 'B' ? 8 : 1) * 1000 ** ('KMGT'.indexOf(match[1].toUpperCase() || '-') + 1) : 0;
}

// Use the original adapter labels, never display aliases. Logical interfaces
// often account for the same traffic already measured on member ports.
export function networkTotals(ports: NetworkPort[] = []) {
  if (ports.length < 2) return;
  const counters: Counter[] = [];
  const seen = new Set<string>();
  const total = { netIn: 0, netOut: 0, ports: 0, inbound: 0, outbound: 0 };
  for (const port of ports) {
    const label = port.label.trim().split(/[\s(]/)[0];
    if (/^(?:lo\d*$|loopback|vlan|vlanif|br(?:idge|[-\d])|virbr|docker|veth|tun(?:nel)?|tap\d|bond|team|lag|port-?channel|po\d|eth-?trunk|trunk|bridge-aggregation|bagg|ae\d|irb|vxlan|vmk\d|vSwitch|vEthernet|virtual|aggregate|total|network$|vmware$)/i.test(label)
        || /\d\.\d+$/.test(label)) continue;
    let added = false;
    for (const field of ['netIn', 'netOut'] as const) {
      const rate = port[field];
      if (!rate?.key || !Number.isFinite(rate.value) || rate.value < 0) continue;
      const multiplier = factor(rate.units);
      const id = rate.itemId && 'id:' + rate.itemId;
      if (!multiplier || seen.has(rate.key) || (id && seen.has(id))) continue;
      seen.add(rate.key);
      if (id) seen.add(id);
      total[field] += rate.value * multiplier;
      total[field === 'netIn' ? 'inbound' : 'outbound']++;
      counters.push({ key: rate.key, field, factor: multiplier });
      added = true;
    }
    if (added) total.ports++;
  }
  if (total.ports < 2 || !total.inbound || !total.outbound || counters.length > 1024) return;
  return { total, counters };
}

// Average each counter separately before summing. A faster poll interval
// must not give an interface more weight. Missing samples are never zeros.
export function sumTraffic(counters: Map<string, Counter>, rows: Sample[], interval: number, partial = false) {
  const buckets = new Map<number, Map<string, { sum: number; n: number }>>();
  for (const row of rows) {
    const value = Number(row.value_avg ?? row.value);
    const clock = Math.floor(Number(row.clock) / interval) * interval;
    if (!counters.has(row.itemid) || !Number.isFinite(clock) || !Number.isFinite(value) || value < 0) continue;
    const bucket = buckets.get(clock) ?? new Map<string, { sum: number; n: number }>();
    const reading = bucket.get(row.itemid) ?? { sum: 0, n: 0 };
    reading.sum += value;
    reading.n++;
    bucket.set(row.itemid, reading);
    buckets.set(clock, bucket);
  }
  const incoming: number[][] = [], outgoing: number[][] = [];
  for (const [clock, bucket] of [...buckets].sort(([a], [b]) => a - b)) {
    const sums: Partial<Record<Direction, number>> = {};
    for (const [id, { sum, n }] of bucket) {
      const { field, factor } = counters.get(id)!;
      sums[field] = (sums[field] ?? 0) + sum / n * factor;
    }
    if (bucket.size < counters.size) partial = true;
    if (sums.netIn != null) incoming.push([clock, sums.netIn]);
    if (sums.netOut != null) outgoing.push([clock, sums.netOut]);
  }
  return { incoming, outgoing, interval, count: buckets.size, truncated: partial };
}

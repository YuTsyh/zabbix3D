import { networkTotals, sumTraffic, type Counter } from './networkTotals.js';
import type { NetworkPort } from '../utils/parseZabbixMetrics.js';
// A zero last value is only a candidate. Require a full day at a consistent cadence,
// including the edges. Gaps, invalid samples and sparse counters remain visible.
function silentDay(times: number[], start: number, end: number) {
  if (times.length < 96) return false;
  times.sort((a,b) => a-b);
  const gaps = times.slice(1).map((t,i) => t - times[i]).sort((a,b) => a-b);
  const step = gaps[Math.floor(gaps.length / 2)];
  if (step <= 0 || step > 900) return false;
  const tolerance = step * 1.4;
  return times[0] - start <= tolerance && end - times[times.length - 1] <= tolerance
    && gaps[gaps.length - 1] <= tolerance;
}

// A nonzero reading must always keep the interface visible, even when an
// earlier idle check for the same host is still cached.
export function idleCandidatePairs(ports: NetworkPort[]) {
  return ports.flatMap(p => p.netIn?.value === 0 && p.netOut?.value === 0 && p.netIn.key !== p.netOut.key
    ? [[p.netIn.key, p.netOut.key]] : []);
}

export class ZabbixTimeout extends Error {}


export type HistorySource = {
  timeoutMs: number;
  request: (method: string, params: unknown, clock?: { end: number }, timeout?: number) => Promise<any[]>;
};

export async function readHistory(client: HistorySource, hostId: string, key: string, hours: number) {
  const clock = { end: 0 };
  const items = await client.request('item.get', {
    output: ['itemid', 'hostid', 'key_', 'value_type'], hostids: [hostId], filter: { key_: key }, limit: 1,
  }, clock);
  const item = items[0];
  if (!item || String(item.hostid) !== hostId || item.key_ !== key || !['0','3'].includes(String(item.value_type))
      || !/^\d+$/.test(String(item.itemid))) return null;
  if (hours === 168) return weeklyHistory(client, item.itemid, Number(item.value_type), clock.end);
  const end = clock.end, start = end - hours * 3600;
  const history = await client.request('history.get', {
    history: Number(item.value_type), itemids: [item.itemid], time_from: start, time_till: end,
    output: ['clock', 'value'], sortfield: 'clock', sortorder: 'DESC', limit: 12001,
  });
  const points = history.slice(0, 12000).reverse().map(p => [Number(p.clock), Number(p.value)])
    .filter(([clock, v]) => clock >= start && clock <= end && Number.isFinite(v));
  // Keep both extrema per time bucket so short spikes remain visible.
  const step = Math.ceil(points.length / 240);
  const samples: number[][] = [];
  for (let i = 0; i < points.length; i += step) {
    const bucket = points.slice(i, i + step);
    const lo = bucket.reduce((a, b) => a[1] <= b[1] ? a : b);
    const hi = bucket.reduce((a, b) => a[1] >= b[1] ? a : b);
    samples.push(...(lo === hi ? [lo] : [lo, hi].sort((a, b) => a[0] - b[0])));
  }
  return { points: samples, truncated: history.length > 12000, count: points.length };
}

async function weeklyHistory(client: HistorySource, itemId: string, history: number, end: number) {
  const hour = 3600;
  const current = Math.floor(end / hour) * hour;
  const start = current - 167 * hour;
  const deadline = Date.now() + client.timeoutMs;
  const buckets = new Map<number, { avg: number; count: number }>();
  // A trend clock is the start of a UTC hour. Only use completed hours.
  const trends = await client.request('trend.get', {
    itemids: [itemId], output: ['itemid', 'clock', 'num', 'value_avg'],
    time_from: start, time_till: current - 1, limit: 168,
  }).catch(error => {
    if (error instanceof Error && error.message === 'Zabbix rejected trend.get') return [];
    throw error;
  });
  for (const row of trends) {
    const time = Number(row.clock);
    if (time >= start && time < current) buckets.set(time, { avg: Number(row.value_avg), count: Number(row.num) });
  }

  // Trends may lag by an hour. Without trend retention, read at most one day
  // at a time, sharing one timeout budget across all seven requests.
  const hasTrends = buckets.size > 0;
  const latest = hasTrends ? Math.max(...buckets.keys()) : 0;
  const from = hasTrends ? Math.max(latest + hour, current - hour) : start;
  let truncated = false;
  for (let to = end; to >= from;) {
    const since = Math.max(from, Math.floor(to / hour) * hour - 23 * hour);
    try {
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new ZabbixTimeout('Zabbix weekly query timed out');
      const rows = await client.request('history.get', {
        history, itemids: [itemId], time_from: since, time_till: to, output: ['clock', 'value'],
        sortfield: 'clock', sortorder: 'DESC', limit: 12001,
      }, undefined, hasTrends ? Math.min(3000, remaining) : remaining);
      truncated ||= rows.length > 12000;
      for (const row of rows.slice(0, 12000)) {
        const time = Number(row.clock);
        if (time < since || time > to) continue;
        const key = Math.floor(time / hour) * hour;
        const bucket = buckets.get(key) ?? { avg: 0, count: 0 };
        bucket.count++;
        bucket.avg += (Number(row.value) - bucket.avg) / bucket.count;
        buckets.set(key, bucket);
      }
    } catch (error) {
      if (!buckets.size) throw error;
      truncated = true;
      break;
    }
    to = since - 1;
  }
  const points = [...buckets].sort(([a], [b]) => a - b).map(([time, bucket]) => [time, bucket.avg]);
  const count = [...buckets.values()].reduce((sum, bucket) => sum + bucket.count, 0);
  return { points, count, hourly: true, truncated };
}

export async function networkHistory(client: HistorySource, hostId: string, ports: NetworkPort[], hours: number) {
  const selection = networkTotals(ports);
  if (!selection) return null;
  const byKey = new Map(selection.counters.map(c => [c.key, c]));
  const clock = { end: 0 };
  const deadline = Date.now() + client.timeoutMs;
  const items = await client.request('item.get', {
    hostids: [hostId], filter: { key_: [...byKey.keys()], status: 0, state: 0 },
    output: ['hostid', 'itemid', 'key_', 'value_type'],
  }, clock);
  const counters = new Map<string, Counter>();
  const types = new Map<number, string[]>([[0, []], [3, []]]);
  for (const item of items) {
    const counter = byKey.get(item.key_);
    const ids = types.get(Number(item.value_type));
    if (!counter || !ids || item.hostid !== hostId || !/^\d+$/.test(item.itemid)) continue;
    counters.set(item.itemid, counter);
    ids.push(item.itemid);
    byKey.delete(item.key_);
  }
  if (!counters.size) return null;
  const interval = hours === 1 ? 300 : 3600;
  const current = Math.floor(clock.end / 3600) * 3600;
  const start = hours === 1 ? clock.end - 3600 : current - (hours - 1) * 3600;
  const rows = [];
  let partial = byKey.size > 0;
  const remaining = () => {
    const ms = deadline - Date.now();
    if (ms <= 0) throw new ZabbixTimeout('Network history timed out');
    return ms;
  };
  // One multi-item query for completed hours, then at most one hour
  // of raw values per numeric type, regardless of adapter count.
  if (hours !== 1) {
    const trends = await client.request('trend.get', {
      itemids: [...counters.keys()], output: ['itemid', 'clock', 'num', 'value_avg'],
      time_from: start, time_till: current - 1, limit: counters.size * (hours - 1),
    }, undefined, remaining()).catch(error => {
      if (error instanceof Error && error.message === 'Zabbix rejected trend.get') return [];
      throw error;
    });
    for (const row of trends) if (+row.clock >= start && +row.clock < current) rows.push(row);
    if (rows.length < counters.size * (hours - 1)) partial = true;
  }
  const since = hours === 1 ? start : current;
  for (const [history, ids] of types) {
    if (!ids.length) continue;
    try {
      const recent = await client.request('history.get', {
        history, itemids: ids, time_from: since, time_till: clock.end,
        output: ['itemid', 'clock', 'value'], sortfield: 'clock', sortorder: 'DESC', limit: 60001,
      }, undefined, rows.length && hours !== 1 ? Math.min(remaining(), 3000) : remaining());
      if (recent.length > 60000) partial = true;
      const allowed = new Set(ids);
      for (const row of recent) {
        if (allowed.has(row.itemid) && +row.clock >= since && +row.clock <= clock.end) rows.push(row);
      }
    } catch (error) {
      if (!rows.length) throw error;
      partial = true;
    }
  }
  return sumTraffic(counters, rows, interval, partial);
}

export async function idleInterfaces(client: HistorySource, hostId: string, ports: NetworkPort[]) {
  const pairs = idleCandidatePairs(ports);
  if (!pairs.length) return [];
  const keys = new Set(pairs.flat());
  const clock = { end: 0 };
  const rows = await client.request('item.get', {
    hostids: [hostId], filter: { key_: [...keys], status: 0, state: 0 },
    output: ['hostid','itemid','key_','value_type','lastvalue','lastclock'],
  }, clock);
  const end = clock.end, start = end - 86400;
  const quiet = new Set<string>();
  for (const type of [0,3]) {
    const items = rows.filter(i => i.hostid === hostId && keys.has(i.key_) && /^\d+$/.test(i.itemid)
      && String(i.value_type) === String(type) && /^0(?:\.0+)?$/.test(i.lastvalue)
      && +i.lastclock >= end - 900 && +i.lastclock <= end);
    // Batch counters, not one API call per port. Truncated or absent series fail the coverage check.
    for (let i = 0; i < items.length; i += 24) {
      const chunk = items.slice(i,i+24);
      const history = await client.request('history.get', {
        history: type, itemids: chunk.map(item => item.itemid), output: ['itemid','clock','value'],
        time_from: start, time_till: end, sortfield: 'clock', sortorder: 'DESC', limit: 36001,
      });
      if (history.length >= 36001) continue;
      const samples = new Map(chunk.map(item => [String(item.itemid), [] as number[]]));
      for (const point of history) {
        const id = String(point.itemid), t = Number(point.clock);
        if (!/^0(?:\.0+)?$/.test(point.value) || !Number.isSafeInteger(t) || t < start || t > end) samples.delete(id);
        else samples.get(id)?.push(t);
      }
      for (const item of chunk) {
        const times = samples.get(String(item.itemid));
        if (times && silentDay(times, start, end) && times[times.length-1] >= Number(item.lastclock)) quiet.add(item.key_);
      }
    }
  }
  return pairs.filter(([rx,tx]) => quiet.has(rx) && quiet.has(tx));
}

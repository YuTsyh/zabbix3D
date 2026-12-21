import { networkTotals, sumTraffic, type Counter } from './networkTotals.js';
import type { NetworkPort } from '../utils/parseZabbixMetrics.js';
import { webPost } from './zabbixTransport.js';

interface ZabbixConfig {
  web?: boolean;
  url?: string;
  token?: string;
  /** Request timeout ms (default 25000) */
  timeoutMs?: number;
}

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

export class ZabbixClient {
  private url: string;
  private web: boolean;
  private token: string;
  private timeoutMs: number;

  constructor(config: ZabbixConfig = {}) {
    this.web = config.web === true;
    this.url = config.url || process.env.ZABBIX_URL || '';
    this.token = config.token || process.env.ZABBIX_API_TOKEN || '';
    const timeout = config.timeoutMs ?? Number(process.env.ZABBIX_TIMEOUT_MS);
    this.timeoutMs = Number.isSafeInteger(timeout) && timeout > 0 && timeout <= 2147483647 ? timeout : 25000;
  }

  private async request(method: string, params: any, clock?: { end: number }, timeout = this.timeoutMs) {
    if (!this.url) {
      throw new Error('Zabbix URL is not configured');
    }

    // Zabbix 6.4+ / 7.x uses HTTP Authorization header (Bearer token).
    // In Zabbix 7.x, top-level 'auth' in the JSON-RPC request body causes a strict validation error (-32600).
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (this.token && method !== 'apiinfo.version') {
      headers.Authorization = `Bearer ${this.token}`;
    }

    const body: Record<string, any> = {
      jsonrpc: '2.0',
      method,
      params,
      id: Date.now(),
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    let response: Response;
    try {
      response = this.web ? await webPost(this.url, headers, JSON.stringify(body), controller.signal) : await fetch(this.url, {
        method: 'POST',
        redirect: 'error',
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(`Zabbix request failed with status ${response.status}`);
      }

      // Anchor each history window to its own item lookup. Avoid sharing clocks across concurrent requests.
      if (clock) {
        const upstream = Date.parse(response.headers?.get?.('date') ?? '');
        clock.end = Math.floor((Number.isFinite(upstream) ? upstream : Date.now()) / 1000);
      }
      const data = await response.json() as { error?: unknown; result?: unknown };
      if (data?.error) throw new Error(`Zabbix rejected ${method}`);
      if (method === 'apiinfo.version' && typeof data?.result === 'string' && /^\d+\.\d+(?:\.\d+)?$/.test(data.result))
        return [{ version: data.result }];
      if (!Array.isArray(data?.result)) throw new Error(`Invalid result for ${method}`);
      const trendIds = method === 'trend.get' ? new Set(params.itemids) : undefined;
      for (const row of data.result) {
        if (method === 'trend.get') {
          if (!trendIds?.has(row?.itemid) || !/^\d+$/.test(String(row.clock)) || Number(row.clock) % 3600
            || !Number.isSafeInteger(Number(row.num)) || Number(row.num) <= 0
            || !['number', 'string'].includes(typeof row.value_avg) || !String(row.value_avg).trim()
            || !Number.isFinite(Number(row.value_avg))) throw Error('Invalid trend');
          continue;
        }
        if (method === 'history.get') {
          if (!row || !Number.isFinite(Number(row.clock)) || !Number.isFinite(Number(row.value))) throw Error('Invalid history');
          continue;
        }
        const id = method === 'problem.get' ? row?.objectid : method === 'trigger.get' ? row?.triggerid : row?.hostid;
        if (typeof id !== 'string' || !id.trim()
          || (method === 'problem.get' && !/^[0-5]$/.test(String(row.severity)))
          || (method === 'trigger.get' && (!Array.isArray(row.hosts)
            || row.hosts.some((host: any) => typeof host?.hostid !== 'string' || !host.hostid)))
          || (method === 'item.get' && typeof row.key_ !== 'string')) {
          throw new Error(`Invalid row for ${method}`);
        }
      }
      return data.result;
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        throw new ZabbixTimeout(`Zabbix request timed out after ${timeout}ms`);
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  async diagnose() {
    const methods = ['apiinfo.version', 'host.get', 'item.get', 'trigger.get', 'problem.get'] as const;
    return Promise.all(methods.map(async method => {
      try {
        const result = await this.request(method, method === 'apiinfo.version' ? {}
          : method === 'trigger.get' ? { output: ['triggerid'], selectHosts: ['hostid'], limit: 1 }
          : method === 'problem.get' ? { output: ['objectid', 'severity'], limit: 1 }
          : { output: method === 'host.get' ? ['hostid'] : ['hostid', 'key_'], limit: 1 });
        return { method, state: method === 'apiinfo.version' ? result[0].version : result.length ? 'ok' : 'empty' };
      } catch (error) {
        return { method, state: error instanceof Error && /rejected|401|403/.test(error.message) ? 'denied' : 'failed' };
      }
    }));
  }

  async history(hostId: string, key: string, hours: number) {
    const clock = { end: 0 };
    const items = await this.request('item.get', {
      output: ['itemid', 'hostid', 'key_', 'value_type'], hostids: [hostId], filter: { key_: key }, limit: 1,
    }, clock);
    const item = items[0];
    if (!item || String(item.hostid) !== hostId || item.key_ !== key || !['0','3'].includes(String(item.value_type))
        || !/^\d+$/.test(String(item.itemid))) return null;
    if (hours === 168) return this.weeklyHistory(item.itemid, Number(item.value_type), clock.end);
    const end = clock.end, start = end - hours * 3600;
    const history = await this.request('history.get', {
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

  private async weeklyHistory(itemId: string, history: number, end: number) {
    const hour = 3600;
    const current = Math.floor(end / hour) * hour;
    const start = current - 167 * hour;
    const deadline = Date.now() + this.timeoutMs;
    const buckets = new Map<number, { avg: number; count: number }>();
    // A trend clock is the start of a UTC hour. Only use completed hours.
    const trends = await this.request('trend.get', {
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
        const rows = await this.request('history.get', {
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

  async networkHistory(hostId: string, ports: NetworkPort[], hours: number) {
    const selection = networkTotals(ports);
    if (!selection) return null;
    const byKey = new Map(selection.counters.map(c => [c.key, c]));
    const clock = { end: 0 };
    const deadline = Date.now() + this.timeoutMs;
    const items = await this.request('item.get', {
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
      const trends = await this.request('trend.get', {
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
        const recent = await this.request('history.get', {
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

  async idleInterfaces(hostId: string, ports: NetworkPort[]) {
    const pairs = idleCandidatePairs(ports);
    if (!pairs.length) return [];
    const keys = new Set(pairs.flat());
    const clock = { end: 0 };
    const rows = await this.request('item.get', {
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
        const history = await this.request('history.get', {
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

  async checkAccess() {
    const hosts = await this.request('host.get', { output: ['hostid'], limit: 1 });
    return hosts.length > 0;
  }

  async directory() {
    const params = {
      output: ['hostid', 'host', 'name', 'status', 'maintenance_status'],
      selectTags: ['tag', 'value'], selectInterfaces: ['ip', 'dns'],
    };
    try {
      return await this.request('host.get', { ...params, selectHostGroups: ['name'] });
    } catch (error) {
      if (!(error instanceof Error) || !error.message.includes('rejected')) throw error;
      // Older servers expose groups under the legacy selector.
      try { return await this.request('host.get', { ...params, selectGroups: ['name'] }); }
      catch (legacy) {
        if (!(legacy instanceof Error) || !legacy.message.includes('rejected')) throw legacy;
        return this.fetchHosts();
      }
    }
  }

  async fetchHosts(hostIds?: string[]) {
    return this.request('host.get', {
      ...(hostIds ? { hostids: hostIds } : {}),
      output: ['hostid', 'host', 'name', 'status', 'maintenance_status'],
    });
  }

  async fetchProblems(params: any = {}) {
    return this.request('problem.get', {
      output: ['eventid', 'objectid', 'severity', 'name', 'clock', 'acknowledged', 'suppressed'],
      source: 0,
      object: 0,
      ...params,
    });
  }

  /**
   * Fetch enabled items for hosts. Batches hostids to avoid huge single item.get payloads.
   */
  async fetchItems(hostIds: string[], batchSize = 25) {
    if (hostIds.length === 0) return [];
    const output = [
      'itemid',
      'hostid',
      'name',
      'key_',
      'lastvalue',
      'value_type',
      'units',
      // state: 0 normal / 1 not supported; status: 0 enabled / 1 disabled
      'state',
      'status',
      'lastclock',
      'delay',
      'error',
    ];
    const size = Math.max(1, batchSize);
    const all: any[] = [];
    for (let i = 0; i < hostIds.length; i += size) {
      const chunk = hostIds.slice(i, i + size);
      const part = await this.request('item.get', {
        output,
        hostids: chunk,
        // Only enabled items from Zabbix (disabled still filtered client-side as safety)
        filter: { status: 0 },
      });
      all.push(...part);
    }
    return all;
  }

  async fetchProblemsWithHosts(hostIds?: string[]) {
    const problemParams: any = {};
    if (hostIds && hostIds.length > 0) {
      problemParams.hostids = hostIds;
    }
    const problems = await this.fetchProblems(problemParams);
    const triggerIds = Array.from(
      new Set(problems.map((p: any) => p.objectid).filter(Boolean))
    );

    const triggerToHostMap: Record<string, string[]> = Object.create(null);
    if (triggerIds.length > 0) {
      // monitored: true ensures Zabbix returns ONLY enabled triggers that belong
      // to monitored hosts and contain ONLY enabled items.
      const triggers = await this.request('trigger.get', {
        triggerids: triggerIds,
        monitored: true,
        output: ['triggerid', 'status'],
        selectHosts: ['hostid'],
      });

      for (const t of triggers) {
        if (Number(t.status) === 1) continue;
        if (t.hosts && Array.isArray(t.hosts)) {
          triggerToHostMap[t.triggerid] = t.hosts.map((h: any) => h.hostid);
        }
      }
    }

    // Only retain problems for actively monitored, enabled triggers and items
    return problems
      .filter((p: any) => Boolean(triggerToHostMap[p.objectid]?.length))
      .map((p: any) => ({
        ...p,
        hostIds: triggerToHostMap[p.objectid] || [],
      }));
  }
}


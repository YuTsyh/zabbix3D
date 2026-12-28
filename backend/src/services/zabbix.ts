import { readHistory, networkHistory, idleInterfaces, ZabbixTimeout } from './zabbixHistory.js';
export { idleCandidatePairs, ZabbixTimeout } from './zabbixHistory.js';
import type { NetworkPort } from '../utils/parseZabbixMetrics.js';
import { webPost } from './zabbixTransport.js';

interface ZabbixConfig {
  web?: boolean;
  url?: string;
  token?: string;
  /** Request timeout ms (default 25000) */
  timeoutMs?: number;
}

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
        if (method === 'event.get') {
          if (params.value === 0) {
            if (!params.eventids.includes(row?.eventid) || !/^\d+$/.test(row.clock))
              throw Error('Invalid recovery event');
            continue;
          }
          if (!/^\d+$/.test(row?.eventid) || !/^[0-5]$/.test(row.severity) || !/^\d+$/.test(row.clock)
            || typeof row.name !== 'string' || !Array.isArray(row.hosts) || !/^\d+$/.test(row.r_eventid)
            || !row.hosts.some((host: any) => typeof host?.hostid==='string' && params.hostids.includes(host.hostid)))
            throw Error('Invalid trigger event');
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

  private historySource() {
    return { request: this.request.bind(this), timeoutMs: this.timeoutMs };
  }

  history(hostId: string, key: string, hours: number) {
    return readHistory(this.historySource(), hostId, key, hours);
  }

  networkHistory(hostId: string, ports: NetworkPort[], hours: number) {
    return networkHistory(this.historySource(), hostId, ports, hours);
  }

  idleInterfaces(hostId: string, ports: NetworkPort[]) {
    return idleInterfaces(this.historySource(), hostId, ports);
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

  async recentEvents(hostids: string[], limit:number, since?:number) {
    // Zabbix treats an empty host filter as unrestricted. Never send it.
    if (!hostids.length || hostids.some(id=>!/^\d+$/.test(id))) return [];
    return this.request('event.get', {
      source:0, object:0, value:1, hostids, selectHosts:['hostid'],
      ...(since === undefined ? {} : {time_from:since}),
      output:['eventid','objectid','clock','name','severity','r_eventid','acknowledged','suppressed'],
      sortfield:['clock','eventid'], sortorder:'DESC', limit,
    });
  }

  async recoveryClocks(hostids: string[], eventids: string[]) {
    const times = new Map<string, number>();
    if (!hostids.length || !eventids.length || [...hostids, ...eventids].some(id => !/^[1-9]\d*$/.test(id))) return times;
    const rows = await this.request('event.get', {
      source: 0, object: 0, value: 0, hostids, eventids,
      output: ['eventid', 'clock'], limit: eventids.length,
    });
    for (const row of rows) times.set(row.eventid, Number(row.clock));
    return times;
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


interface ZabbixConfig {
  url?: string;
  token?: string;
  /** Request timeout ms (default 25000) */
  timeoutMs?: number;
}

export class ZabbixClient {
  private url: string;
  private token: string;
  private timeoutMs: number;

  constructor(config: ZabbixConfig = {}) {
    this.url = config.url || process.env.ZABBIX_URL || '';
    this.token = config.token || process.env.ZABBIX_API_TOKEN || '';
    const timeout = config.timeoutMs ?? Number(process.env.ZABBIX_TIMEOUT_MS);
    this.timeoutMs = Number.isSafeInteger(timeout) && timeout > 0 && timeout <= 2147483647 ? timeout : 25000;
  }

  private async request(method: string, params: any) {
    if (!this.url) {
      throw new Error('Zabbix URL is not configured');
    }

    // Zabbix 6.4+ / 7.x uses HTTP Authorization header (Bearer token).
    // In Zabbix 7.x, top-level 'auth' in the JSON-RPC request body causes a strict validation error (-32600).
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    }

    const body: Record<string, any> = {
      jsonrpc: '2.0',
      method,
      params,
      id: Date.now(),
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let response: Response;
    try {
      response = await fetch(this.url, {
        method: 'POST',
        redirect: 'error',
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(`Zabbix request failed with status ${response.status}`);
      }

      const data = await response.json() as { error?: unknown; result?: unknown };
      if (data?.error) throw new Error(`Zabbix rejected ${method}`);
      if (!Array.isArray(data?.result)) throw new Error(`Invalid result for ${method}`);
      for (const row of data.result) {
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
        throw new Error(`Zabbix request timed out after ${this.timeoutMs}ms`);
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  async checkAccess() {
    const hosts = await this.request('host.get', { output: ['hostid'], limit: 1 });
    return hosts.length > 0;
  }

  async fetchHosts(hostIds?: string[]) {
    return this.request('host.get', {
      ...(hostIds ? { hostids: hostIds } : {}),
      output: ['hostid', 'host', 'name', 'status'],
    });
  }

  async fetchProblems(params: any = {}) {
    return this.request('problem.get', {
      output: ['eventid', 'objectid', 'severity', 'name', 'clock'],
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


import { networkTotals, sumTraffic } from '../services/networkTotals.js';
import { hostAliases, hostAliasScope, registerHostAliases } from '../services/hostAliases.js';
import { registerInterfaceAliases } from '../services/interfaceAliases.js';
import {siteLinks,browserEndpoint} from '../services/siteLinks.js';
import { parseZabbixItemsToMetrics, usageReading, type NetworkPort, type UsageSource } from '../utils/parseZabbixMetrics.js';
import { filterZabbixItems } from '../utils/filterZabbixItems.js';
import { choices, hostSummary, readRules, rulesKey, validRules, tableKeys, type Choice } from '../services/hostSummary.js';
import { demoDirectory, demoHistory, demoMetrics, demoTick } from '../services/demoTelemetry.js';
import { FastifyInstance } from 'fastify';
import { prisma } from '../prisma.js';
import { idleCandidatePairs, ZabbixClient, ZabbixTimeout } from '../services/zabbix.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { DEFAULT_UNKNOWN_METRICS, enrichDeviceWithStatus, resolveStatusSeverity } from '../utils/metrics.js';
import { splitHostIds } from '../utils/hostIds.js';
import { getZabbixSyncStatus } from '../plugins/zabbixSync.js';
import { candidate, connectionKey, sealConnection, serverManaged } from '../services/zabbixConnection.js';
import { metricMap, metricMapKey, validMap, defaults, limits, settingsKey, validOptions } from '../services/zabbixSettings.js';

function probeFailure(error: unknown) {
  const message = error instanceof Error ? error.message : '';
  return message.includes('timed out') ? 'timeout'
    : /rejected|status (401|403)/.test(message) ? 'denied' : 'unreachable';
}

export default async function statusRoutes(app: FastifyInstance) {

  registerInterfaceAliases(app);
  registerHostAliases(app);
  const access = { preHandler: requireAdmin };
  const monitoring = () => new ZabbixClient({ ...app.monitoring.get(), timeoutMs: app.syncOptions().timeoutMs });
  app.post('/api/admin/zabbix/diagnose', access, async (_, reply) => {
    if (!app.monitoring.info().configured) return reply.code(409).send({ error: 'offline' });
    return monitoring().diagnose();
  });

  app.get('/api/admin/zabbix/mapping', access, () => metricMap());
  app.put('/api/admin/zabbix/mapping', access, async (request, reply) => {
    if (!validMap(request.body)) return reply.code(400).send({ error: 'invalid' });
    const key = metricMapKey, value = JSON.stringify(request.body);
    await prisma.$transaction([
      prisma.appSetting.upsert({ where: { key }, create: { key, value }, update: { value } }),
      prisma.systemLog.create({ data: { category: 'monitoring', action: 'sync.mapping',
        userId: request.user.id, username: request.user.username, ip: request.ip } }),
    ]);
    return request.body;
  });

  // The item catalog is loaded only when an administrator opens the source editor.
  for (const method of ['GET', 'PUT'] as const) {
    app.route({ method, url: '/api/admin/devices/:id/sources/:host', ...access, bodyLimit: 262144,
      async handler(request, reply) {
        reply.header('Cache-Control', 'no-store');
        const { id, host } = request.params as { id: string; host: string };
        const device = await prisma.device.findUnique({ where: { id }, select: { zabbixHostId: true } });
        if (!splitHostIds(device?.zabbixHostId).includes(host)) return reply.code(404).send({ error: 'unknown' });
        const row = await prisma.zabbixStatusCache.findUnique({ where: { hostId: host } });
        if (!row) return reply.code(404).send({ error: 'unknown' });
        const cache = JSON.parse(row.metrics);
        const demo = host.startsWith('demo:');
        const key = rulesKey(host);
        const setting = await prisma.appSetting.findUnique({ where: { key } });
        const saved = readRules(setting?.value);
        const rules = method === 'PUT' ? request.body : saved;
        if (!validRules(rules)) return reply.code(400).send({ error: 'invalid' });
        if (method === 'PUT' && !rules.tables && saved.tables?.length) rules.tables = saved.tables;
        const aliases = new Set<string>([host]);
        let catalog: Choice[];
        let summary;
        let defaults;
        if (demo) {
          const sample = demoMetrics(host, { sourceRules: rules });
          if (!('items' in sample)) return reply.code(404).send({ error: 'unknown' });
          const entry = demoDirectory.find(d => d.hostid === host);
          if (entry) { aliases.add(entry.host); aliases.add(entry.name); }
          catalog = sample.items;
          summary = sample;
          const automatic = demoMetrics(host, {});
          if ('sources' in automatic) defaults = automatic.sources;
        } else {
          if (!/^\d+$/.test(host) || !app.monitoring.info().configured) return reply.code(409).send({ error: 'offline' });
          const client = monitoring();
          const [rows, inventory] = await Promise.all([
            client.fetchItems([host]).catch(() => null),
            method === 'GET' ? client.fetchHosts([host]).catch(() => []) : [],
          ]);
          const identity = inventory.find(h => String(h.hostid) === host);
          if (identity?.host) aliases.add(identity.host);
          if (identity?.name) aliases.add(identity.name);
          if (!rows) return reply.code(502).send({ error: 'unavailable' });
          const { usable } = filterZabbixItems(rows.filter(item => String(item.hostid) === host));
          catalog = choices(usable);
          const map = await metricMap();
          summary = hostSummary(usable, map, rules);
          if (method === 'GET') defaults = Object.keys(rules).length ? hostSummary(usable, map, {}).sources : summary.sources;
        }
        if (method === 'GET') {
          // Link capacity and percentage items by the entire datastore stem, never by row order.
          const names = new Map<string,string>();
          for (const volume of summary.volumes ?? []) {
            if ('datastoreId' in volume && volume.datastoreId) {
              names.set(volume.key.replace(/,p?(?:used|free)\]$/i, ']'), volume.label);
            }
          }
          const items = catalog.map(item => {
            const datastore = names.get(item.key.replace(/,(?:total|p?used|p?free)\]$/i, ']'));
            return datastore ? { ...item, datastore } : item;
          });
          return { rules, items, aliases: [...aliases], sources: defaults, unavailable: summary.unavailable };
        }
        // Older clients editing only the six summary fields must not erase newer tables.
        if (rules.tables?.length === 0) delete rules.tables;
        const existing = tableKeys(saved);
        const allowed = new Set(catalog.map(i => i.key));
        for (const ref of tableKeys(rules)) {
          if (!allowed.has(ref) && !existing.has(ref)) return reply.code(400).send({ error: 'unknownItem' });
        }
        if (summary.unavailable.length) return reply.code(400).send({ error: 'incompatible', fields: summary.unavailable });
        const value = JSON.stringify(rules);
        const selected = new Set(Object.values(summary.sources).map(source => source.key));
        const updates = catalog.filter(item => selected.has(item.key));
        const items = [...updates, ...(cache.items ?? []).filter((item: Choice) => !selected.has(item.key))].slice(0, 80);
        const next = demo ? { ...cache, sourceRules: rules } : { ...cache, custom: null, ...summary, items, itemsStored: items.length };
        const stored = await prisma.$transaction(async tx => {
          const current = await tx.device.findUnique({ where: { id }, select: { zabbixHostId: true } });
          if (!splitHostIds(current?.zabbixHostId).includes(host)) return false;
          const changed = await tx.zabbixStatusCache.updateMany({
            where: { hostId: host, metrics: row.metrics }, data: { metrics: JSON.stringify(next), updatedAt: row.updatedAt },
          });
          if (!changed.count) return false;
          if (!Object.keys(rules).length) await tx.appSetting.deleteMany({ where: { key } });
          else await tx.appSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
          await tx.systemLog.create({ data: { category: 'monitoring', action: 'sync.mapping',
            userId: request.user.id, username: request.user.username, ip: request.ip } });
          return true;
        });
        if (!stored) return reply.code(409).send({ error: 'changed' });
        return { rules };
      },
    });
  }

  // Only check a linked host on demand. Coalesce simultaneous viewers and bound the cache lifetime.
  const idleChecks = new Map<string, { candidates: string; until: number; task: Promise<string[][]> }>();
  let idleConnectionRevision = 0;
  function clearIdleChecks() {
    idleConnectionRevision++;
    idleChecks.clear();
  }
  app.post('/api/devices/:id/idle-interfaces', { preHandler: requireAuth }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const host = (request.body as { hostId?: string })?.hostId;
    if (typeof host !== 'string' || !/^\d+$/.test(host)) return reply.code(400).send({ error: 'invalid' });
    const device = await prisma.device.findUnique({ where: { id }, select: { zabbixHostId: true } });
    if (!splitHostIds(device?.zabbixHostId).includes(host)) return reply.code(404).send({ error: 'unknown' });
    if (!app.monitoring.info().configured) return reply.code(409).send({ error: 'offline' });
    const row = await prisma.zabbixStatusCache.findUnique({ where: { hostId: host } });
    const ports: NetworkPort[] = row ? JSON.parse(row.metrics).interfaces ?? [] : [];
    const pairs = ports.length < 2 ? [] : idleCandidatePairs(ports);
    if (!pairs.length) {
      idleChecks.delete(host);
      return { idle: [] };
    }
    const candidates = JSON.stringify(pairs);
    const connectionRevision = idleConnectionRevision;
    const now = performance.now();
    for (const [id, job] of idleChecks) if (job.until <= now) idleChecks.delete(id);
    let job = idleChecks.get(host);
    if (job?.candidates !== candidates) {
      const pending = { candidates, until: Infinity, task: monitoring().idleInterfaces(host, ports) };
      pending.task = pending.task.then(result => {
        pending.until = performance.now() + 60000;
        return result;
      }, error => {
        if (idleChecks.get(host) === pending) idleChecks.delete(host);
        throw error;
      });
      job = pending;
      idleChecks.set(host, pending);
    }
    try {
      const idle = await job.task;
      if (connectionRevision !== idleConnectionRevision) return reply.code(409).send({ error: 'changed' });
      // A refreshed inventory may change the candidates during the request.
      if (idleChecks.get(host) !== job) return reply.code(409).send({ error: 'changed' });
      return { idle };
    }
    catch { return reply.code(502).send({ error: 'unavailable' }); }
  });

  app.post('/api/devices/:id/history', { preHandler: requireAuth }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = request.body as { key?: string; hours?: number; hostId?: string; metric?: string };
    const key = body?.key, hours = body?.hours;
    if (typeof key !== 'string' || !hours || ![1,24,168].includes(hours)) return reply.code(400).send({ error: 'invalid' });
    const device = await prisma.device.findUnique({ where: { id }, select: { zabbixHostId: true } });
    const hosts = splitHostIds(device?.zabbixHostId);
    const host = body.hostId === undefined ? hosts[0] : body.hostId;
    if (typeof host !== 'string' || !hosts.includes(host)) return reply.code(404).send({ error: 'unknown' });
    const metric = body.metric;
    if (metric !== undefined && !['cpu', 'memory', 'disk', 'netIn', 'netOut', 'custom', 'networkTotal'].includes(metric)) {
      return reply.code(400).send({ error: 'invalid' });
    }
    const demo = host.startsWith('demo:');
    if (!demo && (!/^\d+$/.test(host) || !app.monitoring.info().configured)) return reply.code(409).send({ error: 'offline' });
    const row = await prisma.zabbixStatusCache.findUnique({ where: { hostId: host } });
    if (!row) return reply.code(404).send({ error: 'unknown' });
    const cache = JSON.parse(row.metrics);
    const cached = demo ? demoMetrics(host, cache) : cache;
    if (metric === 'networkTotal') {
      // Only a bound host's own cached selection is allowed, never caller-supplied item IDs.
      if (key !== '@network-total' || !cached.networkTotal) return reply.code(404).send({ error: 'unknown' });
      try {
        if (demo) {
          const selection = networkTotals(cached.interfaces);
          if (!selection) return reply.code(404).send({ error: 'unknown' });
          const end = demoTick();
          const rows = selection.counters.flatMap(c =>
            (demoHistory(host, c.key, hours, end)?.points ?? []).map(([clock, value]) => ({ itemid: c.key, clock, value })));
          return { ...sumTraffic(new Map(selection.counters.map(c => [c.key, c])), rows, hours === 1 ? 300 : 3600), sample: true };
        }
        const total = await monitoring().networkHistory(host, cached.interfaces, hours);
        return total ?? reply.code(404).send({ error: 'unknown' });
      } catch (error) {
        if (error instanceof ZabbixTimeout) return reply.code(504).send({ error: 'timeout' });
        return reply.code(502).send({ error: 'unavailable' });
      }
    }
    const sources = metric && (cached.sources ?? parseZabbixItemsToMetrics(cached.items ?? []).sources);
    const source: UsageSource | undefined = metric && sources[metric]?.key === key ? sources[metric]
      : metric === 'disk' ? cached.volumes?.find((v: UsageSource) => v.key === key)
      : (metric === 'netIn' || metric === 'netOut') &&
        cached.interfaces?.some((nic: NetworkPort) => nic[metric]?.key === key)
          ? { key, mode: 'raw' } : undefined;
    // Validate the exact host and direction before reading history beyond the item browser cap.
    if (metric ? !source : !cached.items?.some((item: Choice) => item.key === key)) return reply.code(404).send({ error: 'unknown' });
    try {
      const data = demo ? demoHistory(host, key, hours) : await monitoring().history(host, key, hours);
      if (!data) return reply.code(404).send({ error: 'unknown' });
      if (!source || source.mode === 'raw') return data;
      const points = data.points.flatMap(([time, raw]) => {
        const value = usageReading(source, raw);
        return value === null ? [] : [[time, value]];
      });
      return { ...data, points };
    } catch (error) {
      if (error instanceof ZabbixTimeout) return reply.code(504).send({ error: 'timeout' });
      return reply.code(502).send({ error: 'unavailable' });
    }
  });

  function settings() {
    return { ...app.monitoring.info(), options: app.syncOptions(), defaults: defaults(), limits };
  }
  app.get('/api/admin/zabbix', access, async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
    return settings();
  });

  // A new destination always requires a new token. Never send stored credentials to a draft URL.
  const path = '/api/admin/zabbix/connection';
  const webAccess = { ...access, bodyLimit: 4096 };
  for (const method of ['POST', 'PUT'] as const) {
    app.route({ url: path, method, ...webAccess, async handler(request, reply) {
      reply.header('Cache-Control', 'no-store');
      if (serverManaged()) return reply.code(409).send({ error: 'managed' });
      const body = request.body as { url?: unknown; token?: unknown; options?: unknown };
      const next = candidate(body?.url, body?.token);
      const options = body?.options;
      if (!next || !validOptions(options)) return reply.code(400).send({ error: 'invalid' });
      const started = Date.now();
      let visible;
      try {
        visible = await new ZabbixClient({ ...next, timeoutMs: options.timeoutMs }).checkAccess();
      } catch (error) {
        return reply.code(502).send({ error: probeFailure(error) });
      }
      const probe = { visible, durationMs: Date.now() - started };
      if (method === 'POST') return probe;
      const encrypted = sealConnection(next);
      const saved = await app.changeConnection(next, options, () => prisma.$transaction(async tx => {
        for (const [key, value] of [[connectionKey, encrypted], [settingsKey, JSON.stringify(options)]]) {
          await tx.appSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
        }
        await tx.systemLog.create({ data: { category: 'monitoring', action: 'sync.connection',
          userId: request.user.id, username: request.user.username, ip: request.ip } });
      }));
      if (!saved) return reply.code(409).send({ error: 'busy' });
      clearIdleChecks();
      return { ...settings(), ...probe };
    } });
  }
  app.delete(path, access, async (request, reply) => {
    if (serverManaged()) return reply.code(409).send({ error: 'managed' });
    const saved = await app.changeConnection(undefined, app.syncOptions(), () => prisma.$transaction(async tx => {
      await tx.appSetting.deleteMany({ where: { key: connectionKey } });
      await tx.systemLog.create({ data: { category: 'monitoring', action: 'sync.disconnect',
        userId: request.user.id, username: request.user.username, ip: request.ip } });
    }));
    if (!saved) return reply.code(409).send({ error: 'busy' });
    clearIdleChecks();
    return settings();
  });

  // This probe never starts a sync, returns host data, or accepts a client-supplied URL.
  app.post('/api/admin/zabbix/test', access, async (request, reply) => {
    const body = request.body as { timeoutMs?: number } | null;
    const probe = { ...app.syncOptions(), timeoutMs: body?.timeoutMs ?? app.syncOptions().timeoutMs };
    if ((body != null && (typeof body !== 'object' || Array.isArray(body)
      || Object.keys(body).some(k => k !== 'timeoutMs'))) || !validOptions(probe)) {
      return reply.code(400).send({ error: 'Invalid probe settings' });
    }
    if (!app.monitoring.info().configured) return reply.code(409).send({ error: 'Not configured' });
    const started = Date.now();
    try {
      const visible = await new ZabbixClient({ ...app.monitoring.get(), timeoutMs: probe.timeoutMs }).checkAccess();
      return { visible, durationMs: Date.now() - started };
    } catch (error) {
      return reply.code(502).send({ error: probeFailure(error) });
    }
  });

  app.put('/api/admin/zabbix', access, async (request, reply) => {
    const options = request.body;
    if (!validOptions(options)) return reply.code(400).send({ error: 'Invalid sync settings' });
    const value = JSON.stringify(options);
    await prisma.$transaction(async tx => {
      await tx.appSetting.upsert({ where: { key: settingsKey }, create: { key: settingsKey, value }, update: { value } });
      await tx.systemLog.create({ data: { category: 'monitoring', action: 'sync.settings',
        userId: request.user.id, username: request.user.username, ip: request.ip,
        detail: options.intervalSec + ' s · ' + options.timeoutMs + ' ms · ' + options.batchSize + ' hosts' } });
    });
    app.rescheduleSync(options);
    return settings();
  });

  // GET /api/zabbix/hosts - Fetches all Zabbix hosts for mapping selection
  app.get('/api/zabbix/hosts', access, async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const scope = hostAliasScope(app);
    const directory = async (hosts: { hostid: string }[]) => {
      const names = await hostAliases(scope);
      return { scope, hosts: hosts.map(host => ({ ...host, alias: names.get(String(host.hostid)) })) };
    };
    try {
      if (!app.monitoring.info().configured) {
        const devices = await prisma.device.findMany({ where: { zabbixHostId: { contains: 'demo:' } },
          select: { zabbixHostId: true } });
        const ids = new Set(devices.flatMap(d => splitHostIds(d.zabbixHostId)));
        return await directory(demoDirectory.filter(host => ids.has(host.hostid)));
      }
      const client = new ZabbixClient({ ...app.monitoring.get(), timeoutMs: app.syncOptions().timeoutMs });
      const hosts = await client.directory();
      return await directory(hosts);
    } catch (err: any) {
      request.log.error({ err }, 'Zabbix host lookup failed');
      return reply.code(502).send({ error: 'Could not retrieve Zabbix hosts' });
    }
  });

  // GET /api/status/overview - Summarizes devices in different statuses
  app.get('/api/status/overview', { preHandler: requireAuth as any }, async (request, reply) => {
    const devices = await prisma.device.findMany({
      select: { zabbixHostId: true }
    });
    const caches = await prisma.zabbixStatusCache.findMany({
      select: { hostId: true, status: true }
    });
    const cacheMap = new Map(caches.map(c => [c.hostId, c.status as any]));

    let ok = 0;
    let warning = 0;
    let critical = 0;
    let unknown = 0;

    for (const d of devices) {
      const hostIds = splitHostIds(d.zabbixHostId);
      if (!hostIds.length) continue;

      let finalStatus: 'OK' | 'WARNING' | 'CRITICAL' | 'UNKNOWN' = 'OK';

      for (const hId of hostIds) {
        finalStatus = resolveStatusSeverity(finalStatus, cacheMap.get(hId) ?? 'UNKNOWN');
      }

      if (finalStatus === 'OK') {
        ok++;
      } else if (finalStatus === 'WARNING') {
        warning++;
      } else if (finalStatus === 'CRITICAL') {
        critical++;
      } else {
        unknown++;
      }
    }

    return { ok, warning, critical, unknown };
  });

  // GET /api/devices/:id/status - Retrieve status and metrics for a specific device
  app.get('/api/devices/:id/status', { preHandler: requireAuth as any }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const device = await prisma.device.findUnique({
      where: { id }
    });

    if (!device) {
      return reply.code(404).send({ error: 'Device not found' });
    }

    if (!device.zabbixHostId) {
      return {
        status: 'UNKNOWN',
        metrics: DEFAULT_UNKNOWN_METRICS
      };
    }

    const caches = await prisma.zabbixStatusCache.findMany({
      where: { hostId: { in: splitHostIds(device.zabbixHostId) } }
    });
    const cacheMap = new Map(caches.map(c => [c.hostId, c]));

    const enriched = enrichDeviceWithStatus(device, cacheMap, await hostAliases(hostAliasScope(app)));
    return {
      status: enriched.status,
      metrics: enriched.metrics
    };
  });

  // GET /api/sync/zabbix/status — last sync success / error (ops diagnostics)
  app.get('/api/sync/zabbix/status', { preHandler: requireAuth as any }, async () => {
    const web=app.monitoring.info().configured ?
      browserEndpoint(app.monitoring.get()?.url || process.env.ZABBIX_URL,process.env.ZABBIX_WEB_URL):undefined;
    const sites=siteLinks(process.env.TWIN_SITES);
    return { ...getZabbixSyncStatus(), web, sites, serverTime: Date.now(), intervalSec: app.syncOptions().intervalSec, configured: app.monitoring.info().configured };
  });

  // POST /api/sync/zabbix - Trigger immediate sync job
  app.post('/api/sync/zabbix', { preHandler: requireAdmin as any }, async (request, reply) => {
    try {
      if (!app.monitoring.info().configured) return reply.code(409).send({ error: 'Zabbix is not configured' });
      await app.zabbixSync();
      return { status: 'success', sync: { ...getZabbixSyncStatus(), serverTime: Date.now() } };
    } catch (err: any) {
      request.log.error({ err }, 'Manual sync failed');
      return reply.code(502).send({
        error: 'Unable to refresh Zabbix data',
        sync: getZabbixSyncStatus(),
      });
    }
  });

  app.get('/api/version', async () => ({ name: 'digital-twin-backend', exportFormatVersion: '3.0' }));
}

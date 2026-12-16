import { parseZabbixItemsToMetrics, usageReading, type UsageSource } from '../utils/parseZabbixMetrics.js';
import { demoDirectory, demoHistory } from '../services/demoTelemetry.js';
import { FastifyInstance } from 'fastify';
import { prisma } from '../prisma.js';
import { ZabbixClient } from '../services/zabbix.js';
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
    if (metric !== undefined && !['cpu', 'memory', 'disk', 'netIn', 'netOut'].includes(metric)) {
      return reply.code(400).send({ error: 'invalid' });
    }
    if (host?.startsWith('demo:')) {
      const data = demoHistory(host, key, hours);
      if (!data || !await prisma.zabbixStatusCache.findUnique({ where: { hostId: host }, select: { hostId: true } }))
        return reply.code(404).send({ error: 'unknown' });
      return data;
    }
    if (!host || !/^\d+$/.test(host) || !app.monitoring.info().configured) return reply.code(409).send({ error: 'offline' });
    const row = await prisma.zabbixStatusCache.findUnique({ where: { hostId: host } });
    const cached = row && JSON.parse(row.metrics);
    if (!cached?.items?.some((item: { key: string }) => item.key === key)) return reply.code(404).send({ error: 'unknown' });
    // Legacy cache entries may predate source metadata. Reuse the UI resolver until the next sync.
    const sources = metric && (cached.sources ?? parseZabbixItemsToMetrics(cached.items).sources);
    const source: UsageSource | undefined = metric ? sources[metric] : undefined;
    if (metric && source?.key !== key) return reply.code(404).send({ error: 'unknown' });
    try {
      const data = await monitoring().history(host, key, hours);
      if (!data) return reply.code(404).send({ error: 'unknown' });
      if (!source || source.mode === 'raw') return data;
      const points = data.points.flatMap(([time, raw]) => {
        const value = usageReading(source, raw);
        return value === null ? [] : [[time, value]];
      });
      return { ...data, points };
    } catch { return reply.code(502).send({ error: 'unavailable' }); }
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
    try {
      if (!app.monitoring.info().configured) {
        const devices = await prisma.device.findMany({ where: { zabbixHostId: { contains: 'demo:' } },
          select: { zabbixHostId: true } });
        const ids = new Set(devices.flatMap(d => splitHostIds(d.zabbixHostId)));
        return { hosts: demoDirectory.filter(host => ids.has(host.hostid)) };
      }
      const client = new ZabbixClient({ ...app.monitoring.get(), timeoutMs: app.syncOptions().timeoutMs });
      const hosts = await client.directory();
      return { hosts };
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

    const enriched = enrichDeviceWithStatus(device, cacheMap);
    return {
      status: enriched.status,
      metrics: enriched.metrics
    };
  });

  // GET /api/sync/zabbix/status — last sync success / error (ops diagnostics)
  app.get('/api/sync/zabbix/status', { preHandler: requireAuth as any }, async () => {
    return { ...getZabbixSyncStatus(), intervalSec: app.syncOptions().intervalSec, configured: app.monitoring.info().configured };
  });

  // POST /api/sync/zabbix - Trigger immediate sync job
  app.post('/api/sync/zabbix', { preHandler: requireAdmin as any }, async (request, reply) => {
    try {
      if (!app.monitoring.info().configured) return reply.code(409).send({ error: 'Zabbix is not configured' });
      await app.zabbixSync();
      return { status: 'success', sync: getZabbixSyncStatus() };
    } catch (err: any) {
      request.log.error({ err }, 'Manual sync failed');
      return reply.code(502).send({
        error: 'Unable to refresh Zabbix data',
        sync: getZabbixSyncStatus(),
      });
    }
  });

  app.get('/api/version', async () => ({ name: 'digital-twin-backend', exportFormatVersion: '2.0' }));
}

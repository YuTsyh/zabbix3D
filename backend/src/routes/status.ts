import { FastifyInstance } from 'fastify';
import { prisma } from '../prisma.js';
import { ZabbixClient } from '../services/zabbix.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { DEFAULT_UNKNOWN_METRICS, enrichDeviceWithStatus, resolveStatusSeverity } from '../utils/metrics.js';
import { splitHostIds } from '../utils/hostIds.js';
import { getZabbixSyncStatus } from '../plugins/zabbixSync.js';
import { connectionInfo, defaults, limits, settingsKey, validOptions } from '../services/zabbixSettings.js';
export default async function statusRoutes(app: FastifyInstance) {

  const access = { preHandler: requireAdmin };
  function settings() {
    return { ...connectionInfo(), options: app.syncOptions(), defaults: defaults(), limits };
  }
  app.get('/api/admin/zabbix', access, async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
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
    if (!connectionInfo().configured) return reply.code(409).send({ error: 'Not configured' });
    const started = Date.now();
    try {
      const visible = await new ZabbixClient({ timeoutMs: probe.timeoutMs }).checkAccess();
      return { visible, durationMs: Date.now() - started };
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      const code = message.includes('timed out') ? 'timeout'
        : /rejected|status (401|403)/.test(message) ? 'denied' : 'unreachable';
      return reply.code(502).send({ error: code });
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
  app.get('/api/zabbix/hosts', { preHandler: requireAuth as any }, async (request, reply) => {
    try {
      if (!connectionInfo().configured) return { hosts: [] };
      const client = new ZabbixClient({ timeoutMs: app.syncOptions().timeoutMs });
      const hosts = await client.fetchHosts();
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
    return { ...getZabbixSyncStatus(), intervalSec: app.syncOptions().intervalSec, configured: connectionInfo().configured };
  });

  // POST /api/sync/zabbix - Trigger immediate sync job
  app.post('/api/sync/zabbix', { preHandler: requireAdmin as any }, async (request, reply) => {
    try {
      if (!connectionInfo().configured) return reply.code(409).send({ error: 'Zabbix is not configured' });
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

import { networkTotals, sumTraffic } from '../services/networkTotals.js';
import { parseZabbixItemsToMetrics, usageReading, type NetworkPort, type UsageSource } from '../utils/parseZabbixMetrics.js';
import { type Choice } from '../services/hostSummary.js';
import { demoHistory, demoMetrics, demoTick } from '../services/demoTelemetry.js';
import { FastifyInstance } from 'fastify';
import { prisma } from '../prisma.js';
import { idleCandidatePairs, ZabbixClient, ZabbixTimeout } from '../services/zabbix.js';
import { requireAuth } from '../middleware/auth.js';
import { splitHostIds } from '../utils/hostIds.js';
import { monitoringSite, scopedStatusCache } from '../services/linkedStatusCache.js';

export function registerTelemetryQueries(app: FastifyInstance, monitoring: () => ZabbixClient) {
  // Only check a linked host on demand. Coalesce simultaneous viewers and bound the cache lifetime.
  const idleChecks = new Map<string, { candidates: string; until: number; task: Promise<string[][]> }>();
  let idleConnectionRevision = 0;
  function clearIdleChecks() {
    idleConnectionRevision++;
    idleChecks.clear();
  }
  app.post('/api/devices/:id/idle-interfaces', { preHandler: requireAuth }, async (request, reply) => {
    const site = monitoringSite(app);
    const { id } = request.params as { id: string };
    const host = (request.body as { hostId?: string })?.hostId;
    if (typeof host !== 'string' || !/^\d+$/.test(host)) return reply.code(400).send({ error: 'invalid' });
    const device = await prisma.device.findUnique({ where: { id }, select: { zabbixHostId: true } });
    if (!splitHostIds(device?.zabbixHostId).includes(host)) return reply.code(404).send({ error: 'unknown' });
    if (!site || site === 'offline') return reply.code(409).send({ error: 'offline' });
    const row = (await scopedStatusCache([{zabbixHostId:host}],site)).get(host);
    if (site !== monitoringSite(app)) return reply.code(409).send({error:'changed'});
    if (!row) return reply.code(404).send({error:'unknown'});
    const ports: NetworkPort[] = (row.parsed ?? JSON.parse(row.metrics)).interfaces ?? [];
    const pairs = ports.length < 2 ? [] : idleCandidatePairs(ports);
    if (!pairs.length) {
      idleChecks.delete(host);
      return { idle: [] };
    }
    const candidates = JSON.stringify([site,pairs]);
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
      if (connectionRevision !== idleConnectionRevision || site !== monitoringSite(app)) return reply.code(409).send({ error: 'changed' });
      // A refreshed inventory may change the candidates during the request.
      if (idleChecks.get(host) !== job) return reply.code(409).send({ error: 'changed' });
      return { idle };
    }
    catch { return reply.code(502).send({ error: 'unavailable' }); }
  });

  app.post('/api/devices/:id/history', { preHandler: requireAuth }, async (request, reply) => {
    const site = monitoringSite(app);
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
    if (!demo && (!/^\d+$/.test(host) || !site || site === 'offline')) return reply.code(409).send({ error: 'offline' });
    const row = (await scopedStatusCache([{zabbixHostId:host}],site)).get(host);
    if (site !== monitoringSite(app)) return reply.code(409).send({error:'changed'});
    if (!row) return reply.code(404).send({ error: 'unknown' });
    const cache = row.parsed ?? JSON.parse(row.metrics);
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
        if (site !== monitoringSite(app)) return reply.code(409).send({error:'changed'});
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
      if (site !== monitoringSite(app)) return reply.code(409).send({error:'changed'});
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

  return clearIdleChecks;
}

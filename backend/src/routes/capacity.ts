import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { requireAuth } from '../middleware/auth.js';
import { prisma } from '../prisma.js';
import { monitoringSite, scopedStatusCache } from '../services/linkedStatusCache.js';
import { resourceForecast } from '../services/resourceForecast.js';
import { ZabbixClient } from '../services/zabbix.js';
import { splitHostIds } from '../utils/hostIds.js';

export function dashboardWorkspace(account: string, site: string | undefined) {
  if (site) return createHash('sha256').update(JSON.stringify([account, site])).digest('hex');
}

function deviceIds(raw: unknown): string[] | undefined {
  if (typeof raw !== 'string' || raw.length > 1024) return;
  let ids: unknown;
  try { ids = JSON.parse(raw); } catch { return; }
  if (Array.isArray(ids) && ids.length >= 1 && ids.length <= 3 && new Set(ids).size === ids.length &&
      ids.every(id => typeof id === 'string' && id.trim() && id.length <= 128)) return ids;
}

async function capacityBatch(app: FastifyInstance, site: string, ids: string[]) {
  const client = site === 'offline' ? undefined : new ZabbixClient({ ...app.monitoring.get(), timeoutMs: 3000 });
  const bindings = () => prisma.device.findMany({
    where: { id: { in:ids } }, select: { id:true, zabbixHostId:true },
  });
  const devices = await bindings();
  const targets = devices.flatMap(({ id, zabbixHostId }) => {
    const host = splitHostIds(zabbixHostId)[0];
    return host && zabbixHostId ? [{ id, binding:zabbixHostId, host }] : [];
  });
  const hosts = [...new Set(targets.map(target => target.host))];
  const cache = await scopedStatusCache(hosts.map(zabbixHostId => ({ zabbixHostId })), site);
  const rows = [];
  for (const host of hosts) {
    if (monitoringSite(app) !== site) return;
    const forecasts = await resourceForecast({
      device:{ zabbixHostId:host }, slot:1, cache, now:Date.now(), intervalSec:app.syncOptions().intervalSec, client,
    });
    const summary = forecasts.map(({ metric, quality, current, criticalHours }) =>
      ({ metric, quality, current, criticalHours }));
    for (const target of targets) {
      if (target.host === host) rows.push({ id:target.id, binding:target.binding, forecasts:summary });
    }
  }
  const latest = await bindings();
  if (monitoringSite(app) !== site || rows.some(row =>
    !latest.some(device => device.id === row.id && device.zabbixHostId === row.binding))) return;
  return rows;
}

export function registerCapacity(app: FastifyInstance) {
  const attempts = new Map<string, number[]>();
  const active = new Map<string, ReturnType<typeof capacityBatch>>();
  app.get<{ Querystring:{ workspace?:string; ids?:string } }>('/api/operations/capacity',
    { preHandler:requireAuth }, async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      const ids = deviceIds(request.query.ids);
      const { workspace } = request.query;
      if (!ids || typeof workspace !== 'string' || !/^[a-f0-9]{64}$/.test(workspace)) {
        return reply.code(400).send({ error:'invalid' });
      }
      const account = request.user.id;
      const site = monitoringSite(app);
      if (!site || workspace !== dashboardWorkspace(account, site)) return reply.code(409).send({ error:'changed' });

      const now = Date.now();
      for (const [key, times] of attempts) {
        if (times[times.length - 1] <= now - 60000) attempts.delete(key);
      }
      const recent = (attempts.get(account) ?? []).filter(time => time > now - 60000);
      const key = JSON.stringify([workspace, ids.sort()]);
      let pending = active.get(key);
      if (recent.length >= 8 || (!pending && active.size >= 2)) {
        const seconds = recent.length >= 8 ? Math.ceil((recent[0] + 60000 - now) / 1000) : 5;
        return reply.header('Retry-After', seconds).code(429).send({ error:'busy' });
      }
      attempts.set(account, [...recent, now]);
      if (!pending) {
        pending = capacityBatch(app, site, ids).finally(() => active.delete(key));
        active.set(key, pending);
      }
      const rows = await pending;
      if (!rows) return reply.code(409).send({ error:'changed' });
      return { workspace, rows };
    });
}

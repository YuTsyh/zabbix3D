import type { FastifyInstance } from 'fastify';
import { requireAuth } from '../middleware/auth.js';
import { prisma } from '../prisma.js';
import { alertTimeline } from '../services/alertEvents.js';
import { monitoringSite, scopedStatusCache } from '../services/linkedStatusCache.js';
import { ZabbixClient } from '../services/zabbix.js';
import type { WebConnection } from '../services/zabbixConnection.js';

export default async function eventRoutes(app: FastifyInstance) {
  let recent: {
    key: string; connection?: WebConnection; until: number; result: ReturnType<typeof alertTimeline>;
  } | undefined;
  app.get('/api/operations/events', { preHandler: requireAuth }, async (_, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    const site = monitoringSite(app);
    if (!site) return reply.code(503).send({error:'Monitoring source unavailable'});
    const connection = app.monitoring.get();
    const devices = await prisma.device.findMany({
      where: {zabbixHostId: {not:null}}, select: {id:true, zabbixHostId:true}, orderBy: {id:'asc'},
    });
    const changed = () => app.monitoring.get() !== connection || monitoringSite(app) !== site;
    if (changed()) return reply.code(409).send({error:'Monitoring source changed'});
    const key = JSON.stringify([site,devices]);
    if (!recent || recent.connection !== connection || recent.key !== key || recent.until <= Date.now()) {
      const provider = app.monitoring.info().configured
        ? new ZabbixClient({...connection, timeoutMs:Math.min(app.syncOptions().timeoutMs, 5500)}) : undefined;
      recent = {
        key, connection, until: Date.now() + 15000,
        result: scopedStatusCache(devices,site).then(cache => alertTimeline(devices, cache, provider, site)),
      };
    }
    const output = await recent.result;
    if (changed()) return reply.code(409).send({error: 'Monitoring source changed'});
    return output;
  });
}

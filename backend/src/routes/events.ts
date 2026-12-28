import type { FastifyInstance } from 'fastify';
import { requireAuth } from '../middleware/auth.js';
import { prisma } from '../prisma.js';
import { alertTimeline } from '../services/alertEvents.js';
import { linkedStatusCache } from '../services/linkedStatusCache.js';
import { ZabbixClient } from '../services/zabbix.js';
import { interfaceSourceScope, type WebConnection } from '../services/zabbixConnection.js';

export default async function eventRoutes(app: FastifyInstance) {
  let recent: {
    key: string; connection?: WebConnection; until: number; result: ReturnType<typeof alertTimeline>;
  } | undefined;
  app.get('/api/operations/events', { preHandler: requireAuth }, async (_, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    const devices = await prisma.device.findMany({
      where: {zabbixHostId: {not:null}}, select: {id:true, zabbixHostId:true}, orderBy: {id:'asc'},
    });
    const connection = app.monitoring.get();
    const key = JSON.stringify(devices);
    if (!recent || recent.connection !== connection || recent.key !== key || recent.until <= Date.now()) {
      const provider = app.monitoring.info().configured
        ? new ZabbixClient({...connection, timeoutMs:Math.min(app.syncOptions().timeoutMs, 5500)}) : undefined;
      const scope = interfaceSourceScope(connection);
      recent = {
        key, connection, until: Date.now() + 15000,
        result: linkedStatusCache(devices).then(cache => alertTimeline(devices, cache, provider, scope)),
      };
    }
    const output = await recent.result;
    if (app.monitoring.get() !== connection) return reply.code(409).send({error: 'Monitoring source changed'});
    return output;
  });
}

import type { FastifyInstance } from 'fastify';
import { prisma } from '../prisma.js';
import { requireAuth } from '../middleware/auth.js';
import { splitHostIds } from '../utils/hostIds.js';
import { parsePinnedMetricKeys } from '../utils/pinnedMetrics.js';

export const vmPrefix = 'vm.pins.v1.';
export function validPins(keys: unknown): keys is string[] {
  return Array.isArray(keys) && JSON.stringify(keys) === JSON.stringify(parsePinnedMetricKeys(keys));
}

export async function vmPinsForRooms() {
  const rows = await prisma.appSetting.findMany({ where: { key: { startsWith: vmPrefix } } });
  const byHost = new Map(rows.map(r => [r.key.slice(vmPrefix.length), parsePinnedMetricKeys(r.value)]));
  return (ids: string | null) => Object.fromEntries(splitHostIds(ids).slice(1)
    .filter(id => byHost.has(id)).map(id => [id, byHost.get(id)!]));
}

// Same shared pin policy as the primary host. Never accept an unrelated host ID.
export function registerVmPins(app: FastifyInstance) {
  app.patch<{ Params: { id: string }; Body: { host: string; keys: string[] } }>(
    '/api/devices/:id/vm-pins', { preHandler: requireAuth, bodyLimit: 65536 }, async (req, reply) => {
      const { host, keys } = req.body ?? {};
      if (typeof host !== 'string' || !host || !validPins(keys)) return reply.code(400).send({error:'Invalid pins'});
      const saved = await prisma.$transaction(async tx => {
        const device = await tx.device.findUnique({ where:{id:req.params.id}, select:{zabbixHostId:true} });
        if (!device || !splitHostIds(device.zabbixHostId).slice(1).includes(host)) return false;
        const key = vmPrefix + host, value = JSON.stringify(keys);
        await tx.appSetting.upsert({where:{key},create:{key,value},update:{value}});
        return true;
      });
      if (!saved) return reply.code(404).send({error:'VM not linked'});
      return { host, keys };
    });
}

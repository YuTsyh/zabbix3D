import type { FastifyInstance } from 'fastify';
import { requireAdmin } from '../middleware/auth.js';
import { prisma } from '../prisma.js';
import { splitHostIds } from '../utils/hostIds.js';
import { ZabbixClient } from '../services/zabbix.js';

const normalize = (s: string) => s.normalize('NFKC').trim().toLowerCase();
type Choice = { hostId: string; name: string; deviceId?: string };

export default async function bulkRoutes(app: FastifyInstance) {
  app.post('/api/admin/zabbix/import', { preHandler: requireAdmin }, async (request, reply) => {
    const body = request.body as { rows?: Choice[]; room?: string; heightU?: number };
    const rows = body?.rows;
    const room = typeof body?.room === 'string' ? body.room.trim() : '';
    const heightU = body?.heightU ?? 1;
    if (!Array.isArray(rows) || !rows.length || rows.length > 100 || rows.some(r =>
      typeof r?.hostId !== 'string' || !/^\d{1,20}$/.test(r.hostId) || typeof r.name !== 'string' ||
      !r.name.trim() || r.name.length > 128 || r.name.includes(';;') ||
      (r.deviceId !== undefined && (typeof r.deviceId !== 'string' || !r.deviceId))) ||
      new Set(rows.map(r => r.hostId)).size !== rows.length ||
      (rows.some(r => !r.deviceId) && (!room || room.length > 80 || ![1, 2, 4].includes(heightU)))) {
      return reply.code(400).send({ error: 'invalid' });
    }
    if (!app.monitoring.info().configured) return reply.code(409).send({ error: 'offline' });
    const connection = app.monitoring.get();
    const client = new ZabbixClient({ ...connection, timeoutMs: app.syncOptions().timeoutMs });
    let hosts;
    try { hosts = await client.fetchHosts(rows.map(r => r.hostId)); }
    catch { return reply.code(502).send({ error: 'unavailable' }); }
    if (connection !== app.monitoring.get()) return reply.code(409).send({ error: 'changed' });
    const directory = new Map(hosts.map(h => [String(h.hostid), h]));
    const result = await prisma.$transaction(async tx => {
      const devices = await tx.device.findMany({ select: { id: true, name: true, zabbixHostId: true,
        assetModel: { select: { type: true } } } });
      const taken = new Set(devices.flatMap(d => splitHostIds(d.zabbixHostId)));
      const linked = new Set<string>();
      for (const row of rows) {
        const h = directory.get(row.hostId);
        if (!h || String(h.status) !== '0' || (h.name || h.host) !== row.name || taken.has(row.hostId)) return 'changed';
        if (!row.deviceId) continue;
        const d = devices.find(d => d.id === row.deviceId);
        if (!d || d.assetModel.type === 'PDU' || splitHostIds(d.zabbixHostId).length || linked.has(d.id)
          || ![h.name, h.host].some(n => n && normalize(n) === normalize(d.name))) return 'changed';
        linked.add(d.id);
      }
      const fresh = rows.filter(r => !r.deviceId);
      if (fresh.length) {
        if (await tx.room.findFirst({ where: { name: room } })) return 'room';
        const capacity = Math.floor(42 / heightU);
        const count = Math.ceil(fresh.length / capacity);
        const name = 'Zabbix Server ' + heightU + 'U';
        const model = await tx.assetModel.upsert({ where: { name }, update: {}, create: { name, heightU, type: 'SERVER' } });
        if (model.heightU !== heightU || model.type !== 'SERVER') return 'model';
        const width = Math.max(6, count * 1.2 + 2);
        const created = await tx.room.create({ data: { name: room, width, depth: 5, height: 3 } });
        for (let i = 0; i < count; i++) {
          const rack = await tx.rack.create({ data: { roomId: created.id, name: 'Rack ' + (i + 1),
            x: width / 2 + (i - (count - 1) / 2) * 1.2, y: 2.5, heightU: 42 } });
          const data = fresh.slice(i * capacity, (i + 1) * capacity).map((r, index) => ({
            name: r.name, rackId: rack.id, assetModelId: model.id, uPosition: 43 - (index + 1) * heightU,
            zabbixHostId: r.hostId, zabbixHostName: r.name,
          }));
          await tx.device.createMany({ data });
        }
      }
      for (const r of rows) if (r.deviceId) {
        await tx.device.update({ where: { id: r.deviceId }, data: { zabbixHostId: r.hostId, zabbixHostName: r.name } });
      }
      await tx.systemLog.create({ data: { category: 'assets', action: 'assets.importHosts',
        userId: request.user.id, username: request.user.username, ip: request.ip,
        detail: fresh.length + ' new · ' + linked.size + ' linked' } });
      return { created: fresh.length, linked: linked.size };
    }, { timeout: 15000 });
    if (typeof result === 'string') return reply.code(409).send({ error: result });
    return result;
  });
}

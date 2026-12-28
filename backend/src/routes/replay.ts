import type { FastifyInstance } from 'fastify';
import { requireAuth } from '../middleware/auth.js';
import { prisma, resolveSqliteDatabaseUrl } from '../prisma.js';
import { freshStatus, scopedStatusCache } from '../services/deviceHealth.js';
import { replayInterval, roomHistory, saveReplay, type Snapshot } from '../services/replay.js';
import { interfaceSourceScope } from '../services/zabbixConnection.js';

const codes = new Map([['OK','O'], ['WARNING','W'], ['CRITICAL','C']]);

export default async function replay(app: FastifyInstance) {
  const source = () => app.monitoring.info().configured ? interfaceSourceScope(app.monitoring.get()) : 'offline';
  const file = (site: string) => resolveSqliteDatabaseUrl().slice(5) + '.replay-' + site + '.json';

  async function capture(site: string, roomId?: string): Promise<Snapshot> {
    const at = Date.now();
    const devices = await prisma.device.findMany({
      where: roomId ? { OR: [{ roomId, rackId: null }, { rack: { roomId } }] } : undefined,
      select: { id: true, roomId: true, rack: { select: { roomId: true } }, zabbixHostId: true },
      orderBy: { id: 'asc' },
    });
    const cache = await scopedStatusCache(devices, site);
    const { intervalSec } = app.syncOptions();
    return {
      at,
      roomIds: devices.map(device => device.rack?.roomId ?? device.roomId ?? ''),
      deviceIds: devices.map(device => device.id),
      states: devices.map(device => {
        const { status } = freshStatus(device, cache, at, intervalSec, site !== 'offline');
        return codes.get(status) ?? 'U';
      }).join(''),
    };
  }

  let failed: string | undefined;
  if (process.env.NODE_ENV !== 'test') {
    let timer: ReturnType<typeof setTimeout>;
    let running: Promise<void> | undefined;
    let closing = false;
    function schedule(delay: number) {
      if (!closing) timer = setTimeout(() => { running = record(); }, delay).unref();
    }
    async function record() {
      const site = source();
      try {
        if (!site) return;
        const snapshot = await capture(site);
        if (site !== source()) return;
        await saveReplay(file(site), snapshot);
        failed = undefined;
      } catch {
        failed = site;
        app.log.warn('Replay archive unavailable. Retrying in five minutes.');
      } finally {
        schedule(replayInterval);
      }
    }
    app.addHook('onListen', async () => { schedule(app.monitoring.info().configured ? 60_000 : 0); });
    app.addHook('onClose', async () => {
      closing = true;
      clearTimeout(timer);
      await running;
    });
  }

  app.get<{ Querystring: { roomId?: string } }>('/api/operations/replay', { preHandler: requireAuth }, async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    const { roomId } = request.query;
    if (typeof roomId !== 'string' || !roomId.trim()) return reply.code(400).send({ error: 'Missing room' });
    const site = source();
    if (!site) return reply.code(503).send({ error: 'Monitoring source unavailable' });
    const room = await prisma.room.findUnique({ where: { id: roomId }, select: { id: true } });
    if (!room) return reply.code(404).send({ error: 'Unknown room' });
    const { at, states, deviceIds } = await capture(site, roomId);
    let unavailable = failed === site;
    const frames = await roomHistory(file(site), roomId, deviceIds, at).catch(() => {
      unavailable = true;
      return [];
    });
    if (source() !== site) return reply.code(409).send({ error: 'Monitoring source changed' });
    return { intervalSec: replayInterval / 1000, unavailable, deviceIds, frames: [...frames, { at, states }] };
  });
}

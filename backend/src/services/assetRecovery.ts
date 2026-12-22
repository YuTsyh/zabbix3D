import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { prisma } from '../prisma.js';
import type { Prisma } from '../generated/prisma/client.js';
import { requireAdmin } from '../middleware/auth.js';
import { snackPrefix } from '../utils/kuai.js';
import { clearDeviceAliases, devicePrefix } from './interfaceAliases.js';
import { reconcileBags } from './snackLayout.js';
import { checksum, readInventory } from './inventorySnapshot.js';

type Tx = Prisma.TransactionClient;
type Kind = 'room' | 'rack' | 'device';
const revision = async (tx: Tx) => checksum(await readInventory(tx, false));

// Capture just the affected rows, including connections across room boundaries.
// Never accept a client-supplied snapshot or replace unrelated rows.
async function capture(tx: Tx, kind: Kind, id: string) {
  const room = kind === 'room' ? await tx.room.findUniqueOrThrow({ where: { id } }) : null;
  const racks = kind === 'device' ? [] : await tx.rack.findMany({
    where: room ? { roomId: id } : { id },
  });
  const devices = await tx.device.findMany({ where: kind === 'device' ? { id }
    : kind === 'rack' ? { rackId: id } : { OR: [{ roomId: id }, { rack: { roomId: id } }] } });
  const ids = devices.map(d => d.id);
  const cables = await tx.deviceConnection.findMany({ where: {
    OR: [{ sourceDeviceId: { in: ids } }, { targetDeviceId: { in: ids } }],
  } });
  const roomId = room?.id ?? racks[0]?.roomId ?? devices[0]?.roomId ??
    (devices[0]?.rackId ? (await tx.rack.findUnique({ where: { id: devices[0].rackId } }))?.roomId : undefined);
  const snackKey = roomId ? snackPrefix + roomId : undefined;
  const settings = snackKey ? await tx.appSetting.findMany({ where: { key: snackKey } }) : [];
  for (let i = 0; i < ids.length; i += 100) {
    settings.push(...await tx.appSetting.findMany({ where: {
      OR: ids.slice(i, i + 100).map(key => ({ key: { startsWith: devicePrefix(key) } })),
    } }));
  }
  return { room, racks, devices, cables, settings, snackKey, kind, id };
}

type Snapshot = Awaited<ReturnType<typeof capture>>;
type Entry = { snapshot: Snapshot; owner: string; expected: string; expires: number; bytes: number };

async function restore(tx: Tx, data: Snapshot) {
  if (data.room) await tx.room.create({ data: data.room });
  if (data.racks.length) await tx.rack.createMany({ data: data.racks });
  if (data.devices.length) await tx.device.createMany({ data: data.devices });
  if (data.cables.length) await tx.deviceConnection.createMany({ data: data.cables });
  for (const setting of data.settings) {
    if (setting.key === data.snackKey) {
      await tx.appSetting.upsert({ where: { key: setting.key }, create: setting, update: { value: setting.value } });
    } else await tx.appSetting.create({ data: setting });
  }
}

export function registerAssetRecovery(app: FastifyInstance) {
  // Same lifetime as the in-memory editing session. Tokens are single-use.
  const history = new Map<string, Entry>();
  const limit = 32 * 1024 * 1024;
  function prune() {
    let size = 0;
    for (const [key, entry] of history) {
      if (entry.expires <= Date.now()) history.delete(key);
      else size += entry.bytes;
    }
    for (const [key, entry] of history) {
      if (history.size <= 100 && size <= limit) break;
      history.delete(key);
      size -= entry.bytes;
    }
  }
  const timer = setInterval(prune, 60000);
  timer.unref();
  app.addHook('onClose', async () => { clearInterval(timer); history.clear(); });

  for (const kind of ['room', 'rack', 'device'] as const) {
    app.delete<{ Params: { id: string } }>('/api/' + kind + 's/:id', { preHandler: requireAdmin }, async (req, reply) => {
      const { id } = req.params;
      const tracked = req.headers['x-asset-history'] === 'capture';
      const result = await prisma.$transaction(async tx => {
        const snapshot = tracked ? await capture(tx, kind, id) : null;
        const bytes = snapshot ? Buffer.byteLength(JSON.stringify(snapshot)) : 0;
        if (bytes > limit) return 'large';
        const ids = snapshot ? snapshot.devices.map(d => d.id) : kind === 'device' ? [id] :
          (await tx.device.findMany({ where: kind === 'room'
            ? { OR: [{ roomId: id }, { rack: { roomId: id } }] } : { rackId: id }, select: { id: true } })).map(d => d.id);
        await clearDeviceAliases(tx, ids);
        if (kind === 'room') await tx.appSetting.deleteMany({ where: { key: snackPrefix + id } });
        const removed = kind === 'room' ? await tx.room.delete({ where: { id } })
          : kind === 'rack' ? await tx.rack.delete({ where: { id } }) : await tx.device.delete({ where: { id } });
        if ('roomId' in removed) await reconcileBags(tx, [removed.roomId]);
        await tx.systemLog.create({ data: { category: 'assets', action: 'delete.' + kind,
          detail: removed.name, userId: req.user.id, username: req.user.username, ip: req.ip } });
        return snapshot ? { snapshot, expected: await revision(tx), bytes } : null;
      });
      if (result === 'large') return reply.code(413).send({ error: 'Undo snapshot too large' });
      if (!result) return { status: 'ok' };
      const undoToken = randomUUID();
      history.set(undoToken, { ...result, owner: req.user.id, expires: Date.now() + 30 * 60_000 });
      prune();
      return { status: 'ok', undoToken };
    });
  }
  app.post<{ Body: { token: string } }>('/api/assets/restore', { preHandler: requireAdmin }, async (req, reply) => {
    const token = req.body?.token;
    const entry = history.get(token);
    const conflict = () => reply.code(409).send({ error: 'Layout changed or undo expired' });
    if (!entry || entry.owner !== req.user.id || entry.expires <= Date.now()) return conflict();
    const done = await prisma.$transaction(async tx => {
      if (entry.expected !== await revision(tx)) return false;
      await restore(tx, entry.snapshot);
      await tx.systemLog.create({ data: { category: 'assets', action: 'restore.' + entry.snapshot.kind,
        detail: entry.snapshot.id, userId: req.user.id, username: req.user.username, ip: req.ip } });
      return true;
    });
    if (!done) return conflict();
    history.delete(token);
    return { status: 'ok' };
  });
}

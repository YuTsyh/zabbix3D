import { dashboardFeed } from '../services/dashboardFeed.js';
import { hasMatchingValidator } from '../utils/hasMatchingValidator.js';
import { hostAliases, hostAliasScope } from '../services/hostAliases.js';
import { vmPinsForRooms } from '../services/vmPins.js';
import { reconcileBags, snackLayout } from '../services/snackLayout.js';
import { bagBox, supported, sceneBoxes, isPose, roomSolids, readSnacks, snackPrefix, settleBags } from '../utils/kuai.js';
import { demoTick } from '../services/demoTelemetry.js';
import { splitHostIds } from '../utils/hostIds.js';
import { validateStoredRacks } from '../utils/rackPlacement.js';
import { createHash, randomUUID } from 'node:crypto';
import { FastifyInstance } from 'fastify';
import { prisma } from '../prisma.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { enrichDeviceWithStatus } from '../utils/metrics.js';
import { monitoringSite, scopedStatusCache } from '../services/linkedStatusCache.js';
import { dashboardWorkspace, registerCapacity } from './capacity.js';
import type { AssetRevisions } from './assets.js';

const roomPostSchema = {
  body: {
    type: 'object',
    required: ['name', 'width', 'depth', 'height'],
    properties: {
      name: { type: 'string', minLength: 1 },
      width: { type: 'number', minimum: 0.01 },
      depth: { type: 'number', minimum: 0.01 },
      height: { type: 'number', minimum: 0.01 }
    }
  }
};

const roomPatchSchema = {
  body: {
    type: 'object',
    properties: {
      name: { type: 'string', minLength: 1 },
      width: { type: 'number', minimum: 0.01 },
      depth: { type: 'number', minimum: 0.01 },
      height: { type: 'number', minimum: 0.01 }
    }
  }
};

const rackPostSchema = {
  body: {
    type: 'object',
    required: ['roomId', 'name', 'x', 'y'],
    properties: {
      roomId: { type: 'string', minLength: 1 },
      name: { type: 'string', minLength: 1 },
      x: { type: 'number' },
      y: { type: 'number' },
      width: { type: 'number', minimum: 0 },
      depth: { type: 'number', minimum: 0 },
      heightU: { type: 'integer', minimum: 1 },
      rotation: { type: 'integer', enum: [0, 90, 180, 270] }
    }
  }
};

const rackPatchSchema = {
  body: {
    type: 'object',
    properties: {
      roomId: { type: 'string', minLength: 1 },
      name: { type: 'string', minLength: 1 },
      x: { type: 'number' },
      y: { type: 'number' },
      width: { type: 'number', minimum: 0 },
      depth: { type: 'number', minimum: 0 },
      heightU: { type: 'integer', minimum: 1 },
      rotation: { type: 'integer', enum: [0, 90, 180, 270] }
    }
  }
};


export function registerRooms(app: FastifyInstance, revisions: AssetRevisions) {
  registerCapacity(app);
  const reminderKey = 'contractReminderDays';
  app.put<{ Body: { days: number } }>('/api/settings/contract-reminder', {
    preHandler: requireAdmin as any,
    schema: { body: { type: 'object', required: ['days'], additionalProperties: false,
      properties: { days: { type: 'integer', enum: [7, 14, 30, 60, 90] } } } }
  }, async request => {
    const value = String(request.body.days);
    await prisma.appSetting.upsert({ where: { key: reminderKey },
      create: { key: reminderKey, value }, update: { value } });
    return { days: request.body.days };
  });

  const orderKey = 'inspectionOrder';
  app.put<{ Body: { ids: string[] } }>('/api/settings/inspection-order', {
    preHandler: requireAdmin as any,
    schema: { body: { type: 'object', required: ['ids'], additionalProperties: false,
      properties: { ids: { type: 'array', uniqueItems: true, maxItems: 5000,
        items: { type: 'string', minLength: 1, maxLength: 128 } } } } }
  }, async (request, reply) => {
    const { ids } = request.body;
    const value = JSON.stringify(ids);
    const saved = await prisma.$transaction(async tx => {
      if (ids.length) {
        const devices = await tx.device.findMany({ select: { id: true, zabbixHostId: true } });
        const linked = new Set(devices.filter(d => splitHostIds(d.zabbixHostId).length).map(d => d.id));
        if (ids.length !== linked.size || ids.some(id => !linked.has(id))) return false;
      }
      await tx.appSetting.upsert({ where: { key: orderKey },
        create: { key: orderKey, value }, update: { value } });
      return true;
    });
    if (!saved) return reply.code(409).send({ error: 'Monitored devices changed' });
    return { ids };
  });

  let samples = false;
  let cachedSummary: { etag: string; days: string; feed: ReturnType<typeof dashboardFeed> } | undefined;
  const instanceId = randomUUID();
  app.get('/api/rooms', { preHandler: requireAuth as any }, async (request, reply) => {
    const query = request.query as { view?: string; layout?: string; detail?: string };
    const compact = query.view === 'dashboard';
    const detail = typeof query.detail === 'string' ? query.detail : undefined;
    const revision = revisions.database();
    const wiring = compact && revisions.wiring(revision);
    if (wiring) reply.header('X-Twin-Wiring', wiring);
    const site = monitoringSite(app);
    const workspace = compact ? dashboardWorkspace(request.user.id, site) : undefined;
    if (workspace) reply.header('X-Twin-Workspace', workspace);
    const variant = compact ? 'dash-' + createHash('sha256').update(JSON.stringify([workspace, detail])).digest('hex').slice(0, 16) + '-' : '';
    const scope = hostAliasScope(app);
    const tag = (tick: number) => `W/"${variant}${instanceId}-${scope ?? ''}-${revision}-${tick}"`;
    const etag = tag(samples ? demoTick() : 0);
    reply.header('Cache-Control', 'private, no-store').header('ETag', etag);
    if (hasMatchingValidator(request.headers['if-none-match'], etag)) return reply.code(304).send();
    const forClient = (feed: ReturnType<typeof dashboardFeed>) =>
      query.layout === feed.layoutVersion ? { ...feed, rooms: undefined } : feed;
    if (compact && !detail && cachedSummary?.etag === etag) {
      reply.header('X-Contract-Reminder-Days', cachedSummary.days);
      return forClient(cachedSummary.feed);
    }

    const settings = await prisma.appSetting.findMany({ where: { key: { in: [reminderKey, orderKey] } } });
    const days = settings.find(s => s.key === reminderKey)?.value ?? '30';
    reply.header('X-Contract-Reminder-Days', days);
    const ranks = new Map<string, number>();
    try {
      const order: unknown = JSON.parse(settings.find(s => s.key === orderKey)?.value ?? '[]');
      if (Array.isArray(order) && order.every(id => typeof id === 'string')) {
        order.forEach((id, i) => ranks.set(id, i));
      }
    } catch {
      request.log.warn('Invalid inspection order, using location order');
    }

    const rooms = await prisma.room.findMany({
      include: {
        devices: {
          where: { rackId: null },
          include: {
            assetModel: true
          }
        },
        racks: {
          include: {
            devices: {
              include: {
                assetModel: true
              }
            }
          }
        }
      }
    });

    const pinsFor = await vmPinsForRooms();
    const snackRows = await prisma.appSetting.findMany({ where:{ key:{ in:rooms.map(room => snackPrefix + room.id) } } });
    const snacks = new Map(snackRows.map(row => [row.key,readSnacks(row.value)]));
    const aliases = await hostAliases(scope);
    const cacheMap = await scopedStatusCache(rooms.flatMap(room =>
      [...room.devices, ...room.racks.flatMap(rack => rack.devices)]), site);
    if (site !== monitoringSite(app)) return reply.code(409).send({error:'changed'});

    const hasSamples = [...cacheMap.keys()].some(hostId => hostId.startsWith('demo:'));
    const currentTag = tag(hasSamples ? demoTick() : 0);
    reply.header('ETag', currentTag);
    const stable = revisions.database() === revision;
    if (stable) samples = hasSamples;
    const enriched = rooms.map(room => ({
      ...room,
      snacks: (() => {
        const state=snacks.get(snackPrefix+room.id) ?? readSnacks();
        return state.items.length ? {...state,items:settleBags(room,state.items)} : state;
      })(),
      devices: (room.devices || []).map(device => enrichDeviceWithStatus({ ...device, vmPins:pinsFor(device.zabbixHostId), inspectionRank: ranks.get(device.id) ?? null }, cacheMap, aliases)),
      racks: room.racks.map(rack => ({
        ...rack,
        devices: rack.devices.map(device => enrichDeviceWithStatus({ ...device, vmPins:pinsFor(device.zabbixHostId), inspectionRank: ranks.get(device.id) ?? null }, cacheMap, aliases))
      }))
    }));
    if (!compact) return enriched;
    const feed = dashboardFeed(enriched, detail);
    if (!detail && stable) cachedSummary = { etag: currentTag, days, feed };
    return forClient(feed);
  });

  app.put<{ Params: { id: string } }>('/api/rooms/:id/snacks', { preHandler: requireAdmin }, async (req, reply) => {
    const input = req.body as { id?: string; revision?: string; pose?: unknown } | null;
    if (!input || typeof input.revision !== 'string' || (input.id !== undefined && typeof input.id !== 'string')
      || (input.pose === null ? !input.id : !isPose(input.pose))) return reply.code(400).send({ error:'invalid' });
    const key = snackPrefix + req.params.id;
    const result = await prisma.$transaction(async tx => {
      const room = await tx.room.findUnique({ where:{ id:req.params.id }, include:snackLayout });
      if (!room) return 'missing';
      const current = readSnacks((await tx.appSetting.findUnique({ where:{ key } }))?.value);
      const items = settleBags(room,current.items).filter(s => s.id !== input.id);
      if (input.revision !== current.revision || (input.id !== undefined && items.length === current.items.length)) return 'stale';
      if (isPose(input.pose)) {
        const landing=supported(room,[...sceneBoxes(roomSolids(room)),...items.map(bagBox)],input.pose);
        if(!landing)return 'collision';
        const { x,y,z,rotation,q } = landing;
        items.push({ id:input.id ?? randomUUID(), x,y,z,rotation, ...(q?{q}:{}), ...(input.pose.flat ? {flat:true} : {}) });
      }
      const next = { revision:randomUUID(), items:settleBags(room,items) };
      const value = JSON.stringify(next);
      await tx.appSetting.upsert({ where:{ key }, create:{ key,value }, update:{ value } });
      return next;
    });
    if (typeof result === 'string') return reply.code(result === 'missing' ? 404 : 409).send({ error:result });
    return result;
  });

  app.post('/api/rooms', { preHandler: requireAdmin as any, schema: roomPostSchema }, async (request, reply) => {
    const { name, width, depth, height } = request.body as any;
    const room = await prisma.room.create({
      data: { name, width, depth, height }
    });
    return reply.code(201).send(room);
  });

  app.patch('/api/rooms/:id', { preHandler: requireAdmin as any, schema: roomPatchSchema }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const { name, width, depth, height } = request.body as any;
    const room = await prisma.room.update({
      where: { id },
      data: { name, width, depth, height }
    });
    return room;
  });



  // --- RACKS ENDPOINTS ---
  app.get('/api/racks', { preHandler: requireAuth as any }, async (request, reply) => {
    const site = monitoringSite(app);
    const racks = await prisma.rack.findMany({
      include: {
        devices: {
          include: {
            assetModel: true
          }
        }
      }
    });
    const aliases = await hostAliases(hostAliasScope(app));
    const cacheMap = await scopedStatusCache(racks.flatMap(rack => rack.devices), site);
    if (site !== monitoringSite(app)) return reply.code(409).send({error:'changed'});

    return racks.map(rack => ({
      ...rack,
      devices: rack.devices.map(device => enrichDeviceWithStatus(device, cacheMap, aliases))
    }));
  });

  app.post('/api/racks', { preHandler: requireAdmin as any, schema: rackPostSchema }, async (request, reply) => {
    const { roomId, name, x, y, width, depth, heightU, rotation } = request.body as any;
    const rack = await prisma.rack.create({
      data: { roomId, name, x, y, width, depth, heightU, rotation }
    });
    return reply.code(201).send(rack);
  });

  app.patch('/api/racks/:id', { preHandler: requireAdmin as any, schema: rackPatchSchema }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const { roomId, name, x, y, width, depth, heightU, rotation } = request.body as any;
    return prisma.$transaction(async tx => {
      const rack = await tx.rack.update({
        where: { id },
        data: { roomId, name, x, y, width, depth, heightU, rotation }
      });
      if (heightU !== undefined) await validateStoredRacks(tx, { id });
      if (roomId !== undefined) {
        await tx.device.updateMany({ where: { rackId: id }, data: { roomId: rack.roomId } });
      }
      await reconcileBags(tx,roomId ? undefined : [rack.roomId]);
      return rack;
    });
  });
}

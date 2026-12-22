import { recordWire } from '../services/deviceHistory.js';
import { createHash } from 'node:crypto';
import { FastifyInstance } from 'fastify';
import { prisma } from '../prisma.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';

function hasMatchingValidator(header: string | undefined, etag: string) {
  if (!header) return false;
  if (header.trim() === '*') return true;
  // GET uses weak comparison. An opaque tag may contain a comma, so don't
  // split the header on commas without respecting its quoted strings.
  for (const [, tag] of header.matchAll(/(?:^|,)\s*(?:W\/)?("[\x21\x23-\x7e\x80-\xff]*")\s*(?=,|$)/g)) {
    if (tag === etag.slice(2)) return true;
  }
  return false;
}


export function registerConnections(app: FastifyInstance, databaseRevision: () => number) {
  // --- DEVICE CONNECTIONS ENDPOINTS ---
  let cableSnapshot: { revision: number; body: string; etag: string } | undefined;
  app.get('/api/device-connections', { preHandler: requireAuth as any }, async (request, reply) => {
    const { sourceDeviceId, targetDeviceId } = request.query as { sourceDeviceId?: string; targetDeviceId?: string };
    const where: any = {};
    if (sourceDeviceId) where.sourceDeviceId = sourceDeviceId;
    if (targetDeviceId) where.targetDeviceId = targetDeviceId;

    // Only retain the full graph, not an unbounded map of filtered requests.
    const full = !sourceDeviceId && !targetDeviceId;
    const revision = full ? databaseRevision() : -1;
    const sendSnapshot = ({ body, etag }: NonNullable<typeof cableSnapshot>) => {
      reply.header('Cache-Control', 'private, no-store').header('ETag', etag);
      if (hasMatchingValidator(request.headers['if-none-match'], etag)) return reply.code(304).send();
      return reply.type('application/json; charset=utf-8').send(body);
    };
    if (full && cableSnapshot?.revision === revision) return sendSnapshot(cableSnapshot);

    const connections = await prisma.deviceConnection.findMany({
      where,
      // Byte-stable across unrelated inventory and telemetry writes.
      orderBy: full ? [{ createdAt: 'asc' }, { id: 'asc' }] : undefined,
      include: {
        sourceDevice: { select: { id: true, name: true } },
        targetDevice: { select: { id: true, name: true } }
      }
    });
    if (!full) return connections;
    const body = JSON.stringify(connections);
    const etag = `W/"links-${createHash('sha256').update(body).digest('base64url')}"`;
    const snapshot = { revision, body, etag };
    // A commit during the read must not become a cached snapshot for a newer
    // version. Recalculate on the next request rather than guessing.
    if (databaseRevision() === revision) cableSnapshot = snapshot;
    return sendSnapshot(snapshot);
  });

  app.post('/api/device-connections', {
    preHandler: requireAdmin as any,
    schema: {
      body: {
        type: 'object',
        required: ['sourceDeviceId', 'targetDeviceId', 'sourcePort', 'targetPort'],
        properties: {
          sourceDeviceId: { type: 'string', minLength: 1 },
          targetDeviceId: { type: 'string', minLength: 1 },
          sourcePort: { type: 'string', minLength: 1 },
          targetPort: { type: 'string', minLength: 1 },
          portLabel: { type: 'string' }
        }
      }
    }
  }, async (request, reply) => {
    const { sourceDeviceId, targetDeviceId, sourcePort, targetPort, portLabel } = request.body as any;
    const srcPort = String(sourcePort || '').trim();
    const tgtPort = String(targetPort || '').trim();

    if (sourceDeviceId === targetDeviceId) {
      return reply.code(400).send({ error: 'Cannot connect a device to itself' });
    }
    if (!srcPort || !tgtPort) {
      return reply.code(400).send({ error: 'sourcePort and targetPort are required' });
    }

    const [srcDev, tgtDev] = await Promise.all([
      prisma.device.findUnique({
        where: { id: sourceDeviceId },
        include: { assetModel: true },
      }),
      prisma.device.findUnique({
        where: { id: targetDeviceId },
        include: { assetModel: true },
      }),
    ]);
    if (!srcDev) {
      return reply.code(400).send({ error: 'Source device not found' });
    }
    if (!tgtDev) {
      return reply.code(400).send({ error: 'Target device not found' });
    }

    // Soft port-type compatibility (same rules as UI)
    const portKind = (p: string): 'input' | 'outlet' | 'net' | 'other' => {
      if (/^power\s*input/i.test(p) || /^input/i.test(p)) return 'input';
      if (/^outlet/i.test(p)) return 'outlet';
      if (/^port\s*\d+/i.test(p) || /^eth/i.test(p) || /^net/i.test(p)) return 'net';
      return 'other';
    };
    const sk = portKind(srcPort);
    const tk = portKind(tgtPort);
    if (sk !== 'other' && tk !== 'other') {
      const ok =
        (sk === 'input' && tk === 'outlet')
        || (sk === 'outlet' && tk === 'input')
        || (sk === 'net' && tk === 'net');
      if (!ok) {
        return reply.code(400).send({
          error: `Incompatible ports: ${srcPort} cannot connect to ${tgtPort}`,
        });
      }
    }

    // Port already used on either device (any link involving that device+port)
    const connection = await prisma.$transaction(async tx => {
      const portBusy = await tx.deviceConnection.findFirst({
        where: {
          OR: [
            { sourceDeviceId, sourcePort: srcPort },
            { targetDeviceId: sourceDeviceId, targetPort: srcPort },
            { sourceDeviceId: targetDeviceId, sourcePort: tgtPort },
            { targetDeviceId, targetPort: tgtPort },
          ],
        },
        select: { id: true },
      });
      if (portBusy) return null;
      const wire=await tx.deviceConnection.create({
        data: {
          sourceDeviceId,
          targetDeviceId,
          sourcePort: srcPort,
          targetPort: tgtPort,
          portLabel: portLabel || `${srcPort} ➔ ${tgtPort}`,
        },
      });
      await recordWire(tx,request,wire,true);
      return wire;
    });
    if (!connection) {
      return reply.code(409).send({ error: 'One or both ports are already connected' });
    }
    return reply.code(201).send(connection);
  });

  app.delete('/api/device-connections/:id', { preHandler: requireAdmin as any }, async (request, reply) => {
    const { id } = request.params as { id: string };
    await prisma.$transaction(async tx=>{
      const wire=await tx.deviceConnection.delete({where:{id}});
      await recordWire(tx,request,wire,false);
    });
    return { status: 'ok' };
  });
}

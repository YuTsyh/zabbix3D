import { reconcileBags } from '../services/snackLayout.js';
import { validateStoredRacks } from '../utils/rackPlacement.js';
import { FastifyInstance } from 'fastify';
import { prisma } from '../prisma.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';

const assetModelPostSchema = {
  body: {
    type: 'object',
    required: ['name', 'type', 'heightU'],
    properties: {
      name: { type: 'string', minLength: 1 },
      type: { type: 'string', enum: ['SERVER', 'SWITCH', 'ROUTER', 'UPS', 'PDU', 'OTHER'] },
      heightU: { type: 'integer', minimum: 1 },
      glbPath: { type: ['string', 'null'] },
      authorAttribution: { type: ['string', 'null'] },
      width: { type: 'number', minimum: 0.01 },
      depth: { type: 'number', minimum: 0.01 },
      height: { type: 'number', minimum: 0.01 },
      powerInputs: { type: 'integer', minimum: 0 },
      powerOutlets: { type: 'integer', minimum: 0 },
      networkPorts: { type: 'integer', minimum: 0 },
      portLayout: { type: ['string', 'null'] }
    }
  }
};

const assetModelPatchSchema = {
  body: {
    type: 'object',
    properties: {
      name: { type: 'string', minLength: 1 },
      type: { type: 'string', enum: ['SERVER', 'SWITCH', 'ROUTER', 'UPS', 'PDU', 'OTHER'] },
      heightU: { type: 'integer', minimum: 1 },
      glbPath: { type: ['string', 'null'] },
      authorAttribution: { type: ['string', 'null'] },
      width: { type: 'number', minimum: 0.01 },
      depth: { type: 'number', minimum: 0.01 },
      height: { type: 'number', minimum: 0.01 },
      powerInputs: { type: 'integer', minimum: 0 },
      powerOutlets: { type: 'integer', minimum: 0 },
      networkPorts: { type: 'integer', minimum: 0 },
      portLayout: { type: ['string', 'null'] }
    }
  }
};


export function registerAssetModels(app: FastifyInstance) {
  // --- ASSET MODELS ENDPOINTS ---
  app.get('/api/asset-models', { preHandler: requireAuth as any }, async (request, reply) => {
    const models = await prisma.assetModel.findMany();
    return models;
  });

  app.post('/api/asset-models', { preHandler: requireAdmin as any, schema: assetModelPostSchema }, async (request, reply) => {
    const { name, type, heightU, glbPath, authorAttribution, width, depth, height, powerInputs, powerOutlets, networkPorts, portLayout } = request.body as any;
    const model = await prisma.assetModel.create({
      data: { name, type, heightU, glbPath, authorAttribution, width, depth, height, powerInputs, powerOutlets, networkPorts, portLayout: portLayout ?? null }
    });
    return reply.code(201).send(model);
  });

  app.patch('/api/asset-models/:id', { preHandler: requireAdmin as any, schema: assetModelPatchSchema }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const { name, type, heightU, glbPath, authorAttribution, width, depth, height, powerInputs, powerOutlets, networkPorts, portLayout } = request.body as any;
    return prisma.$transaction(async tx => {
      const model = await tx.assetModel.update({
        where: { id },
        data: { name, type, heightU, glbPath, authorAttribution, width, depth, height, powerInputs, powerOutlets, networkPorts, ...(portLayout !== undefined ? { portLayout } : {}) }
      });
      if (heightU !== undefined) {
        await validateStoredRacks(tx, { devices: { some: { assetModelId: id } } });
      }
      if([width,depth,height,heightU].some(v=>v!==undefined)) await reconcileBags(tx);
      return model;
    });
  });

  app.delete('/api/asset-models/:id', { preHandler: requireAdmin as any }, async (request, reply) => {
    const { id } = request.params as { id: string };
    await prisma.$transaction(async tx => {
      const removed = await tx.assetModel.delete({ where: { id }, select: { name: true } });
      await tx.systemLog.create({ data: {
        category: 'assets', action: 'delete.assetModel', detail: removed.name,
        userId: request.user.id, username: request.user.username, ip: request.ip
      } });
    });
    return { status: 'ok' };
  });
}

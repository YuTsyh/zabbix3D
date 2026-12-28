import { randomBytes } from 'node:crypto';
import fastify, { FastifyServerOptions } from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import authRoutes from './routes/auth.js';
import { Prisma } from './generated/prisma/client.js';
import assetRoutes from './routes/assets.js';
import zabbixSyncPlugin from './plugins/zabbixSync.js';
import bulkRoutes from './routes/bulk.js';
import statusRoutes from './routes/status.js';
import importExportRoutes from './routes/importExport.js';
import guideRoutes from './routes/guide.js';
import assistantRoutes from './routes/assistant.js';
import events from './routes/events.js';
import inspections from './routes/inspections.js';
import replay from './routes/replay.js';

export async function buildApp(opts: FastifyServerOptions = {}) {
  const secret = (key: string) => {
    if (process.env.NODE_ENV === 'test') return randomBytes(32).toString('hex');
    const value = process.env[key];
    if (!value || value.length < 32) throw new Error('Run npm run setup or set ' + key + ' (32+ characters)');
    return value;
  };
  if (process.env.NODE_ENV !== 'test' && process.env.JWT_SECRET === process.env.COOKIE_SECRET) {
    throw new Error('Use distinct signing keys. Run npm run setup.');
  }

  const app = fastify({
    trustProxy: process.env.TRUSTED_PROXY_IPS?.split(',').map(ip => ip.trim()).filter(Boolean) ?? false,
    logger: opts.logger ?? (process.env.NODE_ENV !== 'test'),
    ...opts
  });

  // Global Prisma and general error handler
  app.setErrorHandler((error: any, request, reply) => {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2025') {
        return reply.code(404).send({ error: 'Record not found' });
      }
      if (error.code === 'P2002') {
        return reply.code(409).send({ error: 'Unique constraint violation: record already exists' });
      }
      if (error.code === 'P2003') {
        return reply.code(400).send({ error: 'Foreign key constraint violation: invalid reference' });
      }
    }

    // Default handler fallback
    if (error.validation) {
      return reply.code(400).send({ error: error.message });
    }

    const status = error.statusCode || 500;
    if (status >= 500) {
      request.log.error({ err: error }, 'Request failed');
      return reply.code(status).send({ error: 'Internal Server Error' });
    }
    return reply.code(status).send({ error: error.message });
  });

  // Register cookie support
  await app.register(cookie, {
    secret: secret('COOKIE_SECRET')
  });

  // Register JWT support
  await app.register(jwt, {
    secret: secret('JWT_SECRET')
  });

  // Health check route
  app.get('/health', async (request, reply) => {
    return { status: 'ok' };
  });

  // Register auth routes
  await app.register(authRoutes);

  // Register asset routes
  await app.register(assetRoutes);

  // Register Zabbix background sync plugin
  await app.register(zabbixSyncPlugin);
  await app.register(events);
  await app.register(inspections);
  await app.register(replay);

  // Register status routes
  await app.register(statusRoutes);
  await app.register(bulkRoutes);

  // Register import/export routes
  await app.register(importExportRoutes);

  // Operator guide overrides (DB-backed)
  await app.register(guideRoutes);
  await app.register(assistantRoutes);

  return app;
}

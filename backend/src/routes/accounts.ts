import type { FastifyInstance, FastifyRequest } from 'fastify';
import { prisma } from '../prisma.js';
import { requireAdmin, requireAuth } from '../middleware/auth.js';
import { hashPassword, verifyPassword } from '../utils/crypto.js';
import type { Prisma } from '../generated/prisma/client.js';

const fields = { id: true, username: true, role: true, disabled: true, sessionVersion: true } as const;
type Input = Record<string, unknown>;
function body(value: unknown): value is Input {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function validPassword(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length >= 14 && value.length <= 256;
}
const validRole = (value: unknown): value is string => value === 'ADMIN' || value === 'VIEWER';

async function audit(tx: Prisma.TransactionClient, req: FastifyRequest, action: string, detail: string) {
  await tx.systemLog.create({ data: {
    action: 'account.' + action, category: 'access', detail, userId: req.user.id,
    username: req.user.username, ip: req.ip
  } });
}

// Recheck after password hashing and serialize the authority check with the write.
// The acting administrator must stay active and cannot change their own role or status.
async function activeAdmin(tx: Prisma.TransactionClient, req: FastifyRequest) {
  return tx.user.findFirst({ where: {
    id: req.user.id, sessionVersion: req.user.sessionVersion, role: 'ADMIN', disabled: false
  }, select: { id: true } });
}

export default async function accountRoutes(app: FastifyInstance) {
  const path = '/api/admin/accounts';
  app.get(path, { preHandler: requireAdmin }, async (_, reply) => {
    reply.header('Cache-Control', 'no-store');
    const users = await prisma.user.findMany({ select: fields, orderBy: { username: 'asc' } });
    const logins = await prisma.systemLog.groupBy({
      by: ['userId'], where: { category: 'access', action: 'login' }, _max: { occurredAt: true }
    });
    const last = new Map(logins.map(row => [row.userId, row._max.occurredAt]));
    return users.map(user => ({ ...user, lastLogin: last.get(user.id) ?? null }));
  });

  app.post(path, { preHandler: requireAdmin }, async (req, reply) => {
    if (!body(req.body)) return reply.code(400).send({ error: 'invalid' });
    const { username, role = 'VIEWER', password } = req.body;
    if (typeof username !== 'string' || !username || username.length > 80 ||
        /[\s\p{Cc}\p{Cf}]/u.test(username) || !validRole(role) || !validPassword(password)) {
      return reply.code(400).send({ error: 'invalid' });
    }
    const passwordHash = await hashPassword(password);
    const status = await prisma.$transaction(async tx => {
      if (!await activeAdmin(tx, req)) return 401;
      if (await tx.user.findUnique({ where: { username }, select: { id: true } })) return 409;
      await tx.user.create({ data: { username, role, passwordHash }, select: { id: true } });
      await audit(tx, req, 'create', username + ' · ' + role);
      return 201;
    });
    return reply.code(status).send(status === 201 ? { ok: true } : { error: status === 409 ? 'duplicate' : 'expired' });
  });

  app.patch<{ Params: { id: string } }>(path + '/:id', { preHandler: requireAdmin }, async (req, reply) => {
    const id = req.params.id;
    if (id === req.user.id) return reply.code(403).send({ error: 'self' });
    if (!body(req.body) || Object.keys(req.body).length !== 2 ||
        typeof req.body.sessionVersion !== 'number' || !Number.isSafeInteger(req.body.sessionVersion)) {
      return reply.code(400).send({ error: 'invalid' });
    }
    const { sessionVersion, role, disabled, password } = req.body;
    let data: Prisma.UserUpdateInput;
    let action: string;
    if (validRole(role)) {
      data = { role };
      action = 'role';
    } else if (typeof disabled === 'boolean') {
      data = { disabled };
      action = disabled ? 'disable' : 'enable';
    } else if (validPassword(password)) {
      data = { passwordHash: await hashPassword(password) };
      action = 'reset';
    } else return reply.code(400).send({ error: 'invalid' });

    const status = await prisma.$transaction(async tx => {
      if (!await activeAdmin(tx, req)) return 401;
      const target = await tx.user.findUnique({ where: { id }, select: fields });
      if (!target || target.sessionVersion !== sessionVersion) return 409;
      if (role === target.role || disabled === target.disabled) return 200;
      await tx.user.update({ where: { id }, data: { ...data, sessionVersion: { increment: 1 } }, select: { id: true } });
      await audit(tx, req, action, target.username + (validRole(role) ? ' · ' + target.role + ' → ' + role : ''));
      return 200;
    });
    return reply.code(status).send(status === 200 ? { ok: true } : { error: 'stale' });
  });

  app.put('/api/auth/password', { preHandler: requireAuth }, async (req, reply) => {
    if (!body(req.body)) return reply.code(400).send({ error: 'invalid' });
    const { currentPassword, password } = req.body;
    if (typeof currentPassword !== 'string' || !validPassword(password) || password === currentPassword) {
      return reply.code(400).send({ error: 'invalid' });
    }
    const { id, sessionVersion } = req.user;
    const user = await prisma.user.findUnique({ where: { id }, select: { passwordHash: true } });
    if (!user || !await verifyPassword(currentPassword, user.passwordHash)) {
      return reply.code(403).send({ error: 'current' });
    }
    const passwordHash = await hashPassword(password);
    const saved = await prisma.$transaction(async tx => {
      const result = await tx.user.updateMany({
        where: { id, sessionVersion, disabled: false, passwordHash: user.passwordHash },
        data: { passwordHash, sessionVersion: { increment: 1 } }
      });
      if (!result.count) return false;
      await audit(tx, req, 'password', req.user.username);
      return true;
    });
    if (!saved) return reply.code(401).send({ error: 'expired' });
    return { ok: true };
  });
}

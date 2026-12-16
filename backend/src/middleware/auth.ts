import { prisma } from '../prisma.js';
import { FastifyReply, FastifyRequest } from 'fastify';

declare module '@fastify/jwt' {
  interface FastifyJWT {
    user: {
      id: string;
      username: string;
      role: string;
      sessionVersion: number;
    };
  }
}

export async function requireAuth(request: FastifyRequest, reply: FastifyReply) {
  const token = request.cookies.token;
  if (!token) {
    return reply.code(401).send({ error: 'Unauthorized' });
  }
  let decoded: FastifyRequest['user'];
  try {
    decoded = request.server.jwt.verify(token) as FastifyRequest['user'];
    if (!decoded?.id) return reply.code(401).send({ error: 'Unauthorized' });
  } catch (err) {
    return reply.code(401).send({ error: 'Unauthorized' });
  }
  // Deleted accounts and changed roles invalidate existing cookies immediately.
  const user = await prisma.user.findUnique({
    where: { id: decoded.id }, select: { id: true, username: true, role: true, disabled: true, sessionVersion: true }
  });
  if (!user || user.disabled || user.sessionVersion !== (decoded.sessionVersion ?? 0) ||
      user.role !== decoded.role || user.username !== decoded.username) {
    return reply.code(401).send({ error: 'Session expired' });
  }
  const { id, username, role, sessionVersion } = user;
  request.user = { id, username, role, sessionVersion };
}

export async function requireAdmin(request: FastifyRequest, reply: FastifyReply) {
  await requireAuth(request, reply);
  if (reply.sent) return;

  if (request.user?.role !== 'ADMIN') {
    return reply.code(403).send({ error: 'Forbidden' });
  }
}

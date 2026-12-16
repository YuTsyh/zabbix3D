import accountRoutes from './accounts.js';
import { FastifyInstance } from 'fastify';
import { prisma } from '../prisma.js';
import { verifyPassword } from '../utils/crypto.js';
import { requireAdmin, requireAuth } from '../middleware/auth.js';

// Secure cookies require HTTPS. Local Docker (http://localhost) must set COOKIE_SECURE=false.
const cookieSecure =
  process.env.COOKIE_SECURE === 'true' ||
  (process.env.NODE_ENV === 'production' && process.env.COOKIE_SECURE !== 'false');

const COOKIE_OPTIONS = {
  path: '/',
  httpOnly: true,
  secure: cookieSecure,
  sameSite: 'lax' as const // lax: works with Vite proxy / same-site navigations better than strict
};

export default async function authRoutes(app: FastifyInstance) {
  await app.register(accountRoutes);
  app.get<{ Querystring: { before?: number; category?: string } }>('/api/admin/system-logs', {
    preHandler: requireAdmin,
    schema: { querystring: { type: 'object', properties: {
      before: { type: 'integer', minimum: 1 },
      category: { type: 'string', enum: ['access', 'assets', 'import', 'monitoring'] }
    } } }
  }, async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const { before, category } = request.query;
    const rows = await prisma.systemLog.findMany({
      where: { category },
      ...(before ? { cursor: { id: before }, skip: 1 } : {}),
      select: { id: true, occurredAt: true, category: true, action: true, username: true, ip: true, detail: true },
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }], take: 51
    });
    return { events: rows.slice(0, 50), nextBefore: rows.length > 50 ? rows[49].id : null };
  });

  app.post(
    '/api/auth/login',
    {
      schema: {
        body: {
          type: 'object',
          required: ['username', 'password'],
          properties: {
            username: { type: 'string', minLength: 1 },
            password: { type: 'string', minLength: 1 }
          }
        }
      }
    },
    async (request, reply) => {
      const { username, password } = request.body as any;

      const user = await prisma.user.findUnique({
        where: { username }
      });

      if (!user) {
        return reply.code(401).send({ error: 'Invalid username or password' });
      }

      const match = await verifyPassword(password, user.passwordHash);
      if (!match || user.disabled) {
        return reply.code(401).send({ error: 'Invalid username or password' });
      }

      const token = app.jwt.sign({
        id: user.id,
        username: user.username,
        role: user.role,
        sessionVersion: user.sessionVersion
      }, { expiresIn: '24h' });

      try {
        await prisma.systemLog.create({
          data: { category: 'access', action: 'login', userId: user.id, username: user.username, ip: request.ip }
        });
      } catch (err) {
        request.log.error({ err }, 'Could not record successful login');
        return reply.code(503).send({ error: 'Login temporarily unavailable' });
      }

      reply.setCookie('token', token, {
        ...COOKIE_OPTIONS,
        maxAge: 86400
      });

      return {
        username: user.username,
        role: user.role
      };
    });

  app.post('/api/auth/logout', async (request, reply) => {
    reply.setCookie('token', '', {
      ...COOKIE_OPTIONS,
      maxAge: 0
    });

    return { status: 'ok' };
  });

  app.get('/api/auth/me', { preHandler: requireAuth }, async (request) => {
    const { username, role } = request.user;
    return { username, role };
  });
}

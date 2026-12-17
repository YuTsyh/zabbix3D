import { FastifyInstance } from 'fastify';
import { prisma } from '../prisma.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';

export const GUIDE_OVERRIDES_KEY = 'user_guide_overrides';
const BUG_STATUSES = new Set(['open', 'in_progress', 'resolved', 'closed']);

export function validGuide(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.values(value).every(entry =>
    entry && typeof entry === 'object' && !Array.isArray(entry)
    && Object.entries(entry).every(([field, content]) =>
      ['pointsZh', 'pointsEn'].includes(field)
        ? Array.isArray(content) && content.every(point => typeof point === 'string')
        : ['titleZh', 'titleEn', 'controlZh', 'controlEn'].includes(field) && typeof content === 'string'
    )
  );
}

const bugFields = {
  title: { type: 'string', minLength: 1 },
  description: { type: 'string' },
  area: { type: 'string' },
};

export default async function guideRoutes(app: FastifyInstance) {
  // GET /api/guide/overrides — any authenticated user can read
  app.get('/api/guide/overrides', { preHandler: requireAuth as any }, async (_request, reply) => {
    const row = await prisma.appSetting.findUnique({ where: { key: GUIDE_OVERRIDES_KEY } });
    if (!row?.value) {
      return { overrides: {} };
    }
    const overrides = JSON.parse(row.value);
    if (!validGuide(overrides)) throw new Error('Invalid guide data in AppSetting');
    return { overrides };
  });

  // PUT /api/guide/overrides — admin writes full overrides map
  // No strict body schema: overrides is a free-form map of feature id → fields
  app.put('/api/guide/overrides', {
    preHandler: requireAdmin as any,
  }, async (request, reply) => {
    const body = (request.body || {}) as { overrides?: unknown };
    const overrides = body.overrides;
    if (!validGuide(overrides)) {
      return reply.code(400).send({ error: 'Invalid guide overrides' });
    }
    const value = JSON.stringify(overrides);
    await prisma.appSetting.upsert({
      where: { key: GUIDE_OVERRIDES_KEY },
      create: { key: GUIDE_OVERRIDES_KEY, value },
      update: { value }
    });
    return { status: 'ok', overrides };
  });

  // DELETE /api/guide/overrides — admin clears customizations
  app.delete('/api/guide/overrides', { preHandler: requireAdmin as any }, async () => {
    await prisma.appSetting.deleteMany({ where: { key: GUIDE_OVERRIDES_KEY } });
    return { status: 'ok', overrides: {} };
  });

  // ——— Bug reports (operator guide tab) ———

  // GET /api/guide/bugs
  app.get('/api/guide/bugs', { preHandler: requireAuth as any }, async () => {
    const bugs = await prisma.bugReport.findMany({
      orderBy: { createdAt: 'desc' },
    });
    return { bugs };
  });

  // POST /api/guide/bugs — any logged-in user can file a bug
  app.post('/api/guide/bugs', {
    preHandler: requireAuth,
    schema: { body: { type: 'object', required: ['title'], properties: bugFields } },
  }, async (request, reply) => {
    const body = (request.body || {}) as {
      title?: string;
      description?: string;
      area?: string;
    };
    const title = (body.title || '').trim();
    if (!title) {
      return reply.code(400).send({ error: 'title is required' });
    }
    const bug = await prisma.bugReport.create({
      data: {
        title,
        description: (body.description || '').trim(),
        area: (body.area || 'general').trim() || 'general',
        status: 'open',
        createdBy: request.user?.username || '',
      },
    });
    return reply.code(201).send(bug);
  });

  // PATCH /api/guide/bugs/:id — admin can update status / fields
  app.patch('/api/guide/bugs/:id', {
    preHandler: requireAdmin,
    schema: { body: {
      type: 'object', properties: { ...bugFields, status: { type: 'string', enum: [...BUG_STATUSES] } },
    } },
  }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body || {}) as {
      title?: string;
      description?: string;
      status?: string;
      area?: string;
    };
    const data: Record<string, string> = {};
    if (body.title !== undefined) {
      const t = body.title.trim();
      if (!t) return reply.code(400).send({ error: 'title cannot be empty' });
      data.title = t;
    }
    if (body.description !== undefined) data.description = body.description.trim();
    if (body.area !== undefined) data.area = body.area.trim() || 'general';
    if (body.status !== undefined) data.status = body.status;
    if (!Object.keys(data).length) return reply.code(400).send({ error: 'No fields to update' });
    return prisma.bugReport.update({ where: { id }, data });
  });

  // DELETE /api/guide/bugs/:id — admin
  app.delete('/api/guide/bugs/:id', { preHandler: requireAdmin as any }, async (request, reply) => {
    const { id } = request.params as { id: string };
    await prisma.bugReport.delete({ where: { id } });
    return { status: 'ok' };
  });
}

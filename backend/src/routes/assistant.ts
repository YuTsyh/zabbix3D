import { randomUUID } from 'node:crypto';
import { messages, question, snapshot } from '../services/assistantSnapshot.js';
import type { Message } from '../services/assistantProvider.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { requireAdmin, requireAuth } from '../middleware/auth.js';
import { prisma } from '../prisma.js';
import { AssistantError, assistantKey, complete, configure, connection, listModels, readProvider, seal, type Provider } from '../services/assistantProvider.js';

function present(config: Provider | undefined, admin: boolean, revision: string) {
  if (!config || (!config.enabled && !admin)) return { enabled: false, revision };
  const { apiKey, ...fields } = config;
  return { enabled: config.enabled, origin: new URL(config.endpoint).origin, model: config.model, historyTurns: config.historyTurns,
    revision, ...(admin ? { ...fields, hasKey: !!apiKey } : {}) };
}

export default async function assistantRoutes(app: FastifyInstance) {
  const admin = '/api/admin/assistant';
  const settings = { preHandler: requireAdmin, bodyLimit: 8192 };
  let revision = randomUUID();
  const active = new Map<string, AbortController>();
  const threads = new Map<string, { owner: string; scope: string; expires: number; turns: Message[] }>();
  const cleanup = setInterval(() => {
    for (const [id, thread] of threads) if (thread.expires <= Date.now()) threads.delete(id);
  }, 60000).unref();
  app.addHook('onClose', async () => { clearInterval(cleanup); threads.clear(); });
  const attempts = new Map<string, number[]>();
  app.addHook('onRequest', async (_, reply) => { reply.header('Cache-Control', 'private, no-store'); });
  app.setErrorHandler((error, _, reply) => {
    if (error instanceof AssistantError) return reply.code(error.status).send({ error: error.code });
    throw error;
  });

  async function limited<T>(req: FastifyRequest, seconds: number, work: (signal: AbortSignal) => Promise<T>) {
    const user = req.user.id;
    const now = Date.now();
    for (const [id, timestamps] of attempts) {
      if (timestamps[timestamps.length - 1] < now - 60000) attempts.delete(id);
    }
    const recent = (attempts.get(user) ?? []).filter(ts => ts > now - 60000);
    if (recent.length >= 10 || active.has(user) || active.size >= 6) throw new AssistantError('busy', 429);
    attempts.set(user, [...recent, now]);
    const controller = new AbortController();
    const abort = () => controller.abort();
    active.set(user, controller);
    const socket = req.raw.socket;
    socket.once('close', abort);
    try { return await work(AbortSignal.any([controller.signal, AbortSignal.timeout(seconds * 1000)])); }
    finally {
      socket.removeListener('close', abort);
      active.delete(user);
    }
  }

  async function save(req: FastifyRequest, config?: Provider) {
    const key = assistantKey;
    const value = config && seal(config);
    await prisma.$transaction([
      value ? prisma.appSetting.upsert({ where: { key }, create: { key, value }, update: { value } })
        : prisma.appSetting.deleteMany({ where: { key } }),
      prisma.systemLog.create({ data: { category: 'monitoring', action: 'assistant.settings',
        userId: req.user.id, username: req.user.username, ip: req.ip, detail: config?.enabled ? 'ON' : 'OFF' } }),
    ]);
    revision = randomUUID();
    threads.clear();
    for (const request of active.values()) request.abort();
    return present(config, true, revision);
  }

  app.get('/api/assistant', { preHandler: requireAuth }, async () => present(await readProvider(), false, revision));
  app.get(admin, settings, async () => present(await readProvider(), true, revision));
  app.put(admin, settings, async req => save(req, configure(req.body, await readProvider())));
  app.delete(admin, settings, async req => save(req));
  app.post(admin + '/models', settings, async req => {
    const target = connection(req.body, await readProvider());
    return limited(req, 12, signal => listModels(target, signal));
  });
  app.post(admin + '/test', settings, async req => {
    const config = configure(req.body, await readProvider());
    await limited(req, config.timeoutSeconds, signal => complete(config, [{ role: 'user', content: 'Reply only with OK.' }], signal, true));
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>('/api/assistant/chat/:id', { preHandler: requireAuth }, async (req, reply) => {
    if (threads.get(req.params.id)?.owner === req.user.id) threads.delete(req.params.id);
    return reply.code(204).send();
  });
  app.post('/api/assistant/chat', { preHandler: requireAuth, bodyLimit: 8192 }, async req => {
    const started = revision;
    const config = await readProvider();
    if (!config?.enabled) throw new AssistantError('disabled', 409);
    const q = question(req.body);
    if (q.revision !== started || started !== revision) throw new AssistantError('changed', 409);
    return limited(req, config.timeoutSeconds, async signal => {
      const conversation = q.conversation || randomUUID();
      const thread = threads.get(conversation);
      const owner = req.user.id;
      if (q.conversation && (!thread || thread.owner !== owner || thread.expires <= Date.now()))
        throw new AssistantError('expired', 409);
      const { data, devices, fingerprint } = await snapshot(q);
      const scope = JSON.stringify([q.roomId, q.deviceId, fingerprint]);
      if (thread && thread.scope !== scope) throw new AssistantError('expired', 409);
      const prior = thread?.turns ?? [];
      const answer = await complete(config, messages(q, data, prior, config.guidance), signal);
      if (signal.aborted || revision !== started || (thread && !threads.has(conversation)))
        throw new AssistantError('expired', 409);
      threads.delete(conversation);
      if (threads.size >= 128) threads.delete(threads.keys().next().value!);
      const turns: Message[] = config.historyTurns === 0 ? [] : [
        ...prior, { role: 'user', content: q.question }, { role: 'assistant', content: answer.slice(0, 2000) },
      ];
      threads.set(conversation, { scope, owner, expires: Date.now() + 15 * 60000,
        turns: turns.slice(-2 * config.historyTurns) });
      return { answer, conversation, devices, observed: data.observed, total: data.total };
    });
  });
}

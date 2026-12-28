import type { FastifyInstance } from 'fastify';
import { requireAuth } from '../middleware/auth.js';
import { prisma, resolveSqliteDatabaseUrl } from '../prisma.js';
import { healthSnapshot } from '../services/deviceHealth.js';
import { archive, capture, hour, periods } from '../services/inspections.js';
import { monitoringSite } from '../services/linkedStatusCache.js';

export default async function inspections(app: FastifyInstance) {
  const site = () => monitoringSite(app);
  const file = (source: string | undefined) => resolveSqliteDatabaseUrl().slice(5) + '.inspections-' + source + '.json';
  let current: { source?: string; at:number; read: ReturnType<typeof read> } | undefined;
  let failed: string | undefined;
  async function read(at: number) {
    const [rows, setting] = await Promise.all([
      healthSnapshot(at, app.syncOptions().intervalSec, app.monitoring.info().configured, site()),
      prisma.appSetting.findUnique({where:{key:'contractReminderDays'},select:{value:true}}),
    ]);
    const n = Number(setting?.value);
    return { rows, sample:capture(rows, at, [7,14,30,60,90].includes(n) ? n : 30) };
  }
  function latest(source: string | undefined) {
    const at = Date.now();
    if (!current || current.source !== source || at - current.at >= 5000 ||
        Math.floor(at/hour) !== Math.floor(current.at/hour)) {
      current = { source, at, read: read(at) };
    }
    return current.read;
  }

  let timer: ReturnType<typeof setTimeout>;
  let closing = false;
  let running: Promise<void> | undefined;
  function schedule(delay: number) {
    if (!closing) timer = setTimeout(() => { running = record(); },delay).unref();
  }
  async function record() {
    const source = site();
    try {
      if (!source) return;
      const { sample } = await latest(source);
      if (site() !== source) return;
      await archive(file(source), sample);
      failed = undefined;
    } catch {
      failed = file(source);
      app.log.warn('Inspection archive unavailable. Retrying in five minutes.');
    } finally {
      schedule(failed || source !== site() ? 300000 : hour - Date.now() % hour + 30000);
    }
  }
  if (process.env.NODE_ENV !== 'test') {
    app.addHook('onListen', async () => { schedule(app.monitoring.info().configured ? 60000 : 0); });
    app.addHook('onClose', async () => {
      closing = true;
      clearTimeout(timer);
      await running;
    });
  }
  app.get('/api/operations/inspections', {preHandler:requireAuth}, async (_request,reply) => {
    reply.header('Cache-Control','private, no-store');
    const source = site();
    if (!source) return reply.code(503).send({error:'Monitoring source unavailable'});
    const { rows, sample } = await latest(source);
    const path = file(source);
    let unavailable = failed === path;
    const saved = await archive(path).catch(() => { unavailable = true; return Array<typeof sample>(); });
    if (source !== site()) return reply.code(409).send({error:'Monitoring source changed'});
    const preview = !saved.length || Math.floor(saved.at(-1)!.at/hour) < Math.floor(sample.at/hour);
    if (preview) saved.push(sample);
    return { asOf:sample.at, rows, preview, unavailable, ...periods(saved) };
  });
}

import { investigate } from '../services/assistantTools.js';
import { diagnose, diagnosisMessages, diagnosisQuery, subject } from '../services/diagnosis.js';
import { monitoringSite } from '../services/linkedStatusCache.js';
import { clearHistory, readHistory, saveHistory } from '../services/assistantHistory.js';
import { eventList } from '../services/assistantEvents.js';
import { resolveScope, shortMessage, type Focus } from '../services/assistantScope.js';
import { ZabbixClient } from '../services/zabbix.js';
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
  const active = new Map<string | symbol, AbortController>();
  const previews = new Map<string, {
    owner:string; expires:number; target:ReturnType<typeof diagnosisQuery>;
    site:string; binding:string|null; endpoint:string; model:string; messages:Message[];
  }>();
  const threads = new Map<string, { owner: string; roomId:string; deviceId?:string; site:string; fingerprint:string; focus:Focus; expires: number; turns: Message[] }>();
  const cleanup = setInterval(() => {
    for (const [id, preview] of previews) if (preview.expires <= Date.now()) previews.delete(id);
    for (const [id, thread] of threads) if (thread.expires <= Date.now()) threads.delete(id);
  }, 60000).unref();
  app.addHook('onClose', async () => { clearInterval(cleanup); threads.clear(); previews.clear(); });
  const attempts = new Map<string, number[]>();
  app.addHook('onRequest', async (_, reply) => { reply.header('Cache-Control', 'private, no-store'); });
  app.setErrorHandler((error, _, reply) => {
    if (error instanceof AssistantError) {
      if(error.retryAfter)reply.header('Retry-After',String(error.retryAfter));
      return reply.code(error.status).send({error:error.code});
    }
    throw error;
  });

  async function limited<T>(req: FastifyRequest, seconds: number, work: (signal: AbortSignal) => Promise<T>) {
    const user = req.user.id;
    const now = Date.now();
    for (const [id, timestamps] of attempts) {
      if (timestamps[timestamps.length - 1] < now - 60000) attempts.delete(id);
    }
    const route = req.routeOptions.url;
    const requestKey = route === '/api/operations/diagnosis' ? Symbol() : user;
    const bucket = user + (route === '/api/operations/diagnosis' ? ':diagnosis'
      : route === '/api/assistant/chat' || route === '/api/assistant/diagnosis' ? ':chat' : ':setup');
    const recent = (attempts.get(bucket) ?? []).filter(ts => ts > now - 60000);
    if (active.has(requestKey)) throw new AssistantError('inProgress',429);
    if (active.size >= 6) throw new AssistantError('busy',429);
    if (recent.length >= 10) throw new AssistantError('localLimit',429,Math.ceil((recent[0]+60000-now)/1000));
    attempts.set(bucket, [...recent, now]);
    const controller = new AbortController();
    const abort = () => controller.abort();
    active.set(requestKey, controller);
    const socket = req.raw.socket;
    socket.once('close', abort);
    try { return await work(AbortSignal.any([controller.signal, AbortSignal.timeout(seconds * 1000)])); }
    finally {
      socket.removeListener('close', abort);
      active.delete(requestKey);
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
    previews.clear();
    threads.clear();
    for (const request of active.values()) request.abort();
    return present(config, true, revision);
  }

  // Fetch the signed-in user's transcript with settings, once when opening AI.
  // No client-supplied account identifier or provider request is involved.
  async function describe(req:FastifyRequest, isAdmin:boolean) {
    const info=present(await readProvider(),isAdmin,revision);
    const {roomId}=req.query as {roomId?:unknown};
    if(roomId===undefined) return info;
    if(typeof roomId!=='string' || !roomId || roomId.length>128)throw new AssistantError('invalid');
    try { return {...info,history:await readHistory(req.user.id,roomId)}; }
    catch { return {...info,historyUnavailable:true}; }
  }
  app.get('/api/assistant', { preHandler: requireAuth }, req => describe(req,false));
  app.get('/api/operations/diagnosis', { preHandler:requireAuth }, async req => {
    const target = diagnosisQuery(req.query);
    const started = revision;
    return limited(req,12,async signal => {
      const { site, binding, report } = await diagnose(app,target);
      if (!report.candidates.length && !report.forecasts.some(row => row.current !== null)) {
        return { ...report, ai:'insufficient' };
      }
      const config = await readProvider().catch(() => undefined);
      if (!config?.enabled) return { ...report, ai:'disabled' };
      if (signal.aborted || started !== revision) throw new AssistantError('changed',409);
      const token = randomUUID();
      const messages = diagnosisMessages(report,target);
      const { endpoint, model } = config;
      const expires = Date.now()+300000;
      if (previews.size >= 128) previews.delete(previews.keys().next().value!);
      previews.set(token,{ owner:req.user.id, expires, target, site, binding, endpoint, model, messages });
      return { ...report, ai:'ready', preview:{ token, expires, origin:new URL(endpoint).origin, model, messages } };
    });
  });
  app.post('/api/assistant/diagnosis', { preHandler:requireAuth, bodyLimit:512 }, async req => {
    const body = req.body as { token?:unknown };
    if (!body || typeof body.token !== 'string' || Object.keys(body).length !== 1) throw new AssistantError('invalid');
    const token = body.token;
    const preview = previews.get(token);
    if (!preview || preview.owner !== req.user.id || preview.expires <= Date.now()) throw new AssistantError('expired',409);
    const config = await readProvider();
    if (!config?.enabled || config.endpoint !== preview.endpoint || config.model !== preview.model) {
      throw new AssistantError('changed',409);
    }
    return limited(req,config.timeoutSeconds,async signal => {
      const device = await subject(preview.target);
      if (preview.site !== monitoringSite(app) || preview.binding !== device.zabbixHostId ||
          preview.expires <= Date.now() || !previews.delete(token)) throw new AssistantError('expired',409);
      const answer = await complete(config,preview.messages,signal);
      if (signal.aborted || preview.site !== monitoringSite(app)) throw new AssistantError('changed',409);
      return { answer };
    });
  });
  app.get(admin, settings, req => describe(req,true));
  app.delete<{Params:{roomId:string}}>('/api/assistant/history/:roomId',{preHandler:requireAuth},async(req,reply)=>{
    const {roomId}=req.params, user=req.user.id;
    if(active.has(user))throw new AssistantError('inProgress',429);
    // Serialize with in-flight writes, including ones started in another tab.
    active.set(user,new AbortController());
    try {
      await clearHistory(user,roomId);
      for(const [id,thread] of threads)if(thread.owner===user && thread.roomId===roomId)threads.delete(id);
      return reply.code(204).send();
    } finally { active.delete(user); }
  });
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
    const site = monitoringSite(app);
    if (!site) throw new AssistantError('unavailable',503);
    const checkSite = () => {
      if (monitoringSite(app) !== site) throw new AssistantError('changed',409);
    };
    const config = await readProvider();
    if (!config?.enabled) throw new AssistantError('disabled', 409);
    const q = question(req.body);
    if (q.revision !== started || started !== revision) throw new AssistantError('changed', 409);
    const {id:owner}=req.user;
    const respond = async (signal:AbortSignal) => {
      const conversation = q.conversation || randomUUID();
      const thread = threads.get(conversation);
      if (q.conversation && (!thread || thread.owner !== owner || thread.expires <= Date.now()))
        throw new AssistantError('expired', 409);
      if (thread && (thread.site !== site || thread.roomId !== q.roomId || thread.deviceId !== q.deviceId)) throw new AssistantError('expired',409);
      const basic = { conversation:q.conversation, observed:new Date().toISOString(), total:0, devices:[], answer:'' };
      const small = shortMessage(q.question);
      if (small === 'test') {
        await complete(config,[{role:'user',content:'Reply only with OK.'}],signal,true);
        return {...basic,kind:'test'};
      }
      if (small) return {...basic,kind:small};

      const last = config.historyTurns ? thread?.focus : undefined;
      const selection = {...await resolveScope(q,last),site,checkSite};
      checkSite();
      const { fingerprint, focus, question:text } = selection;
      if (thread && thread.fingerprint !== fingerprint) throw new AssistantError('expired',409);
      if (selection.unmatched) return {...basic,kind:'noMatch'};
      const historyTurns=config.historyTurns;
      function remember(turns:Message[]) {
        checkSite();
        if (signal.aborted || revision !== started || (thread && !threads.has(conversation)))
          throw new AssistantError('expired',409);
        threads.delete(conversation);
        if (threads.size >= 128) threads.delete(threads.keys().next().value!);
        threads.set(conversation,{owner,roomId:q.roomId,deviceId:q.deviceId,site:selection.site,fingerprint,focus,
          expires:Date.now()+15*60000,turns:historyTurns ? turns.slice(-2*historyTurns) : []});
      }

      const timeline=(scope:typeof selection)=>{
        checkSite();
        const client=app.monitoring.info().configured ?
          new ZabbixClient({...app.monitoring.get(),timeoutMs:Math.min(18000,config.timeoutSeconds*1000,app.syncOptions().timeoutMs ?? 18000)}) : undefined;
        return eventList(scope,client);
      };
      const analysis=/分析|比較|為何|為什麼|可能|原因|關聯|影響|建議|如何處理|瓶頸|變慢|不穩|卡頓|卡住|slow|bottleneck|unstable|troubleshoot|analy[sz]|why|compare|correlat|cause|impact|recommend/i.test(text);
      // Skip the model for exact event lists. Raw alert titles stay in the UI.
      if (focus.topics.includes('events') && (!analysis || config.modelRouting===false)) {
        const feed=await timeline(selection);
        remember([]);
        return {...basic,...feed,kind:'events',conversation};
      }
      const narrow = !!q.deviceId || !!focus.targets.length;
      // An explicit request for active critical alerts is a hard boundary. Even when
      // the model asks for more evidence, only matching devices can be inspected.
      const critical=focus.criticalOnly && focus.topics.includes('alerts')
        ? await snapshot({...selection,focus:{...focus,topics:['alerts']}},narrow) : undefined;
      if (critical && !critical.devices.length) {
        remember([]);
        return {...basic,kind:'noCritical',conversation};
      }
      const scoped=critical ? {...selection,rows:selection.rows.filter(row=>critical.devices.some(d=>d.id===row.id))} : selection;
      const sameTarget = last && JSON.stringify(last.targets)===JSON.stringify(focus.targets);
      const sameTopics = last?.topics.join()===focus.topics.join();
      const prior = sameTarget && !!focus.criticalOnly===!!last?.criticalOnly && (sameTopics || analysis && /^(?:那|它|這|再|為何|為什麼|why|and |what about|how )/i.test(text))
        ? thread?.turns ?? [] : [];
      const keepAnswer=(answer:string)=>remember([...prior,{role:'user',content:text},{role:'assistant',content:answer.slice(0,2000)}]);
      const query={...q,question:text};
      const complex=analysis || focus.topics.length!==1 || focus.topics[0]==='overview';
      let limitedBy:AssistantError|undefined;
      if (complex && config.modelRouting!==false) {
        try {
          const turns=messages(query,critical?.data,prior,config.guidance,true);
          const result=await investigate(config,scoped,turns,signal,timeline,narrow,critical);
          if ('kind' in result) return {...basic,kind:'clarify'};
          focus.topics=result.topics;
          keepAnswer(result.answer);
          return {...result,conversation};
        } catch(error) {
          if (!(error instanceof AssistantError)) throw error;
          if(error.code==='formatAfterRead')throw new AssistantError('format',502);
          if (error.code==='providerLimit') limitedBy=error;
          else if(!['model','planner','format'].includes(error.code))throw error;
          if (!focus.topics.length) {
            if(limitedBy)throw limitedBy;
            return {...basic,kind:'unsupported'};
          }
        }
      }
      if (focus.topics.includes('events')) {
        const feed=await timeline(selection);
        remember([]);
        return {...basic,...feed,kind:'events',conversation};
      }
      if (!focus.topics.length) return {...basic,kind:'clarify'};
      const {data,devices,localAlerts}=critical && focus.topics.length===1 ? critical : await snapshot(selection,narrow);
      const result = { conversation, devices, localAlerts, observed:data.observed, total:data.total, topics:focus.topics };
      try {
        if(limitedBy)throw limitedBy;
        checkSite();
        const answer=await complete(config,messages(query,data,prior,config.guidance),signal);
        keepAnswer(answer);
        return {...result,answer};
      } catch(error) {
        if (!(error instanceof AssistantError) || error.code!=='providerLimit') throw error;
        req.log.warn({code:'assistant.providerLimit',retryAfter:error.retryAfter},'Model rate limit, showing cached values');
        remember(prior);
        return {...result,answer:'',kind:'limited',retryAfter:error.retryAfter,readings:data.devices.slice(0,5)};
      }
    };
    return limited(req,config.timeoutSeconds,async signal=>{
      const scope=q.deviceId
        ? await prisma.device.findFirst({where:{id:q.deviceId,OR:[{roomId:q.roomId,rackId:null},{rack:{roomId:q.roomId}}]},select:{name:true}})
        : await prisma.room.findUnique({where:{id:q.roomId},select:{name:true}});
      if(!scope)throw new AssistantError('empty',404);
      const result=await respond(signal);
      checkSite();
      if(signal.aborted || revision!==started)throw new AssistantError('expired',409);
      const {conversation,...display}=result;
      try {
        await saveHistory(owner,q.roomId,{...display,question:q.question,scope:q.deviceId?'device':'room',scopeName:scope.name});
      } catch {
        req.log.warn({code:'assistant.historyUnavailable'},'Could not save assistant history');
        return {...result,historyUnavailable:true};
      }
      return result;
    });
  });
}

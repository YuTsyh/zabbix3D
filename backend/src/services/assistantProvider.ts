import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { blocked, guardedLookup } from './outbound.js';
import { prisma } from '../prisma.js';

export const assistantKey = 'assistant.connection.v1';
export type Provider = {
  endpoint: string; apiKey: string; model: string; enabled: boolean;
  maxTokens: number; legacyTokens: boolean; guidance: string;
  modelRouting?: boolean; temperature?: number; timeoutSeconds: number; historyTurns: number;
};
export type Message = { role: 'system' | 'user' | 'assistant'; content: string };
export class AssistantError extends Error {
  constructor(readonly code: string, readonly status = 400, readonly retryAfter?:number) { super(code); }
}

function endpointFor(input: unknown) {
  if (typeof input !== 'string' || input.length > 512 || /[\s\\?#@%]/.test(input) ||
    !/^https?:\/\//i.test(input) || input.includes('..')) return;
  let url: URL;
  try { url = new URL(input); } catch { return; }
  if (!/^\/[a-z0-9_~./-]*$/i.test(url.pathname)) return;
  const origins = (process.env.LLM_ALLOWED_ORIGINS ?? '').split(',').map(v => v.trim()).filter(Boolean);
  const explicit = origins.includes(url.origin);
  if ((origins.length || url.protocol !== 'https:') && !explicit) return;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  // A server operator may explicitly opt in to a local inference server.
  const local = explicit && ['127.0.0.1', '::1'].includes(host);
  if (!local && (/(^|\.)localhost\.?$/i.test(host) || (isIP(host) && blocked(host)))) return;
  const path = url.pathname.replace(/\/+$/, '');
  url.pathname = path.endsWith('/chat/completions') ? path : (path || '/v1') + '/chat/completions';
  return url.href;
}

const modelName = /^[\w.:/@+-]{1,150}$/;

export function connection(data: unknown, prior?: Provider) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new AssistantError('invalid');
  const { endpoint, apiKey = '', clearKey = false } = data as Record<string, unknown>;
  const url = endpointFor(endpoint);
  if (!url) throw new AssistantError('endpoint');
  if (typeof clearKey !== 'boolean' || typeof apiKey !== 'string' ||
      !/^[\x21-\x7e]{0,2048}$/.test(apiKey) || (clearKey && apiKey)) throw new AssistantError('invalid');
  if (prior?.apiKey && !apiKey && !clearKey && url !== prior.endpoint) throw new AssistantError('newKey');
  return { endpoint: url, apiKey: clearKey ? '' : apiKey || prior?.apiKey || '' };
}

const defaults = { timeoutSeconds: 45, historyTurns: 3 };

export function configure(data: unknown, prior?: Provider): Provider {
  const target = connection(data, prior);
  const { model, enabled, maxTokens = 900, legacyTokens = false, guidance = '', temperature, modelRouting = true,
    timeoutSeconds = defaults.timeoutSeconds, historyTurns = defaults.historyTurns } = data as Record<string, unknown>;
  if (typeof model !== 'string' || !modelName.test(model) ||
    typeof modelRouting !== 'boolean' || typeof enabled !== 'boolean' || typeof legacyTokens !== 'boolean' ||
    typeof maxTokens !== 'number' || !Number.isInteger(maxTokens) || maxTokens < 128 || maxTokens > 4096 ||
    typeof timeoutSeconds !== 'number' || !Number.isInteger(timeoutSeconds) || timeoutSeconds < 10 || timeoutSeconds > 120 ||
    typeof historyTurns !== 'number' || !Number.isInteger(historyTurns) || historyTurns < 0 || historyTurns > 3 ||
    (temperature !== undefined && (typeof temperature !== 'number' || !Number.isFinite(temperature) || temperature < 0 || temperature > 2)) ||
    typeof guidance !== 'string' || guidance.length > 400) throw new AssistantError('invalid');
  return { ...target, model, modelRouting, enabled, maxTokens, legacyTokens, guidance: guidance.trim(),
    timeoutSeconds, historyTurns, temperature };
}

function key(purpose:string) {
  const secret = process.env.LLM_ENCRYPTION_KEY || process.env.COOKIE_SECRET;
  if (!secret || secret.length < 32) throw new AssistantError('locked', 503);
  return Buffer.from(hkdfSync('sha256', secret, 'digital-twin', purpose, 32));
}

export function seal(config: Provider) {
  return sealData(assistantKey, config);
}

export function sealData(purpose:string, value:unknown) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(purpose), iv);
  const bytes = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), bytes]).toString('base64');
}

export function openData(purpose:string, value:string) {
  try {
    const data = Buffer.from(value, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', key(purpose), data.subarray(0,12));
    decipher.setAuthTag(data.subarray(12,28));
    return JSON.parse(Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString());
  } catch { throw new AssistantError('locked', 503); }
}

export async function readProvider() {
  const row = await prisma.appSetting.findUnique({ where: { key: assistantKey } });
  if (!row) return;
  return { ...defaults, ...openData(assistantKey, row.value) } as Provider;
}

// No redirect following or forwarding of browser headers. Never relay upstream diagnostics.
async function providerJson(target: Pick<Provider, 'endpoint' | 'apiKey'>, signal: AbortSignal, body?: string) {
  const { endpoint, apiKey } = target;
  if (endpointFor(endpoint) !== endpoint) throw new AssistantError('endpoint');
  const listing = body === undefined;
  const url = listing ? endpoint.replace(/\/chat\/completions$/, '/models') : endpoint;
  const transport = endpoint.startsWith('https:') ? https : http;
  try {
    return await new Promise<unknown>((resolve, reject) => {
      const options: https.RequestOptions & { autoSelectFamily: boolean } = {
        method: listing ? 'GET' : 'POST', signal, agent: false, autoSelectFamily: false, lookup: guardedLookup,
        headers: { Accept: 'application/json',
          ...(body && { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }),
          ...(apiKey && { Authorization: 'Bearer ' + apiKey }) },
      };
      const req = transport.request(url, options, res => {
        const code = res.statusCode;
        if (code !== 200) {
          res.destroy();
          if(code===429) {
            const raw = res.headers['retry-after']?.trim() ?? '';
            const wait = /^\d+$/.test(raw) ? Number(raw) : Math.ceil((Date.parse(raw)-Date.now())/1000);
            reject(new AssistantError('providerLimit',502, Number.isSafeInteger(wait) && wait>0 && wait<=86400 ? wait : undefined));
            return;
          }
          reject(new AssistantError(code === 401 || code === 403 ? 'denied'
            : listing ? 'catalog' : code === 400 || code === 404 || code === 422 ? 'model' : 'unavailable', 502));
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('error', reject);
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > (listing ? 2048 : 256) * 1024) res.destroy(new AssistantError(listing ? 'catalog' : 'format', 502));
          else chunks.push(chunk);
        });
        res.on('end', () => {
          try { resolve(JSON.parse(Buffer.concat(chunks).toString())); }
          catch { reject(new AssistantError(listing ? 'catalog' : 'format', 502)); }
        });
      });
      req.on('error', reject);
      req.end(body);
    });
  } catch (error) {
    if (error instanceof AssistantError) throw error;
    throw signal.aborted ? new AssistantError('timeout', 504) : new AssistantError('unavailable', 502);
  }
}

export async function listModels(target: ReturnType<typeof connection>, signal: AbortSignal) {
  const result = await providerJson(target, signal) as { data?: unknown; has_more?: boolean };
  const items = Array.isArray(result) ? result : result?.data;
  if (!Array.isArray(items)) throw new AssistantError('catalog', 502);
  const ids = new Set<string>();
  for (const item of items) {
    const id = typeof item === 'string' ? item : item?.id;
    if (typeof id === 'string' && modelName.test(id) && !(target.apiKey && id.includes(target.apiKey))) ids.add(id);
  }
  return { models: [...ids].sort(), partial: result?.has_more === true };
}

export type Call = { id:string; type:'function'; function:{name:string;arguments:string} };
export type Turn = Message | { role:'assistant'; content:null; tool_calls:Call[] }
  | { role:'tool'; tool_call_id:string; content:string };

// Retain only the fields the tool protocol needs. Never echo provider diagnostics,
// reasoning traces, or text from an intermediate tool call to the user.
export async function modelTurn(config:Provider, messages:Turn[], signal:AbortSignal,
  tools?:object[], probe=false): Promise<{answer:string; calls?:never}|{calls:Call[]; answer?:never}> {
  const { apiKey, model, legacyTokens, temperature } = config;
  const body = JSON.stringify({model,messages,stream:false,temperature,
    ...(tools?.length && {tools,tool_choice:'auto'}),
    [legacyTokens ? 'max_tokens' : 'max_completion_tokens']: probe ? 128 : config.maxTokens });
  const result = await providerJson(config,signal,body) as {
    choices?: {message?:{content?:unknown;tool_calls?:unknown;function_call?:unknown};finish_reason?:string}[];
  };
  const choice=result?.choices?.[0], message=choice?.message;
  const calls=message?.tool_calls;
  if (Array.isArray(calls) && calls.length) {
    if(!tools?.length || calls.length>5)throw new AssistantError('planner',502);
    return {calls:calls.map(call=>{
      const fn=call?.function;
      if(call?.type!=='function' || typeof call.id!=='string' || !/^[\w.:-]{1,160}$/.test(call.id) ||
        typeof fn?.name!=='string' || !/^[a-z_]{1,48}$/.test(fn.name) ||
        typeof fn.arguments!=='string' || fn.arguments.length>768)throw new AssistantError('planner',502);
      return {id:call.id,type:'function',function:{name:fn.name,arguments:fn.arguments}};
    })};
  }
  const text=message?.content;
  if(typeof text!=='string'||!text.trim()||message?.function_call)throw new AssistantError('format',502);
  const answer=apiKey?text.replaceAll(apiKey,'[redacted]'):text;
  return {answer:answer.trim().slice(0,12000)+(choice?.finish_reason==='length'||answer.length>12000?' …':'')};
}

export async function complete(config:Provider, messages:Message[], signal:AbortSignal, probe=false) {
  const result=await modelTurn(config,messages,signal,undefined,probe);
  if(result.calls)throw new AssistantError('format',502);
  return result.answer;
}

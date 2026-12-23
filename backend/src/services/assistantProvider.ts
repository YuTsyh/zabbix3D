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
  temperature?: number; timeoutSeconds: number; historyTurns: number;
};
export type Message = { role: 'system' | 'user' | 'assistant'; content: string };
export class AssistantError extends Error {
  constructor(readonly code: string, readonly status = 400) { super(code); }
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
  const { model, enabled, maxTokens = 900, legacyTokens = false, guidance = '', temperature,
    timeoutSeconds = defaults.timeoutSeconds, historyTurns = defaults.historyTurns } = data as Record<string, unknown>;
  if (typeof model !== 'string' || !modelName.test(model) ||
    typeof enabled !== 'boolean' || typeof legacyTokens !== 'boolean' ||
    typeof maxTokens !== 'number' || !Number.isInteger(maxTokens) || maxTokens < 128 || maxTokens > 4096 ||
    typeof timeoutSeconds !== 'number' || !Number.isInteger(timeoutSeconds) || timeoutSeconds < 10 || timeoutSeconds > 120 ||
    typeof historyTurns !== 'number' || !Number.isInteger(historyTurns) || historyTurns < 0 || historyTurns > 3 ||
    (temperature !== undefined && (typeof temperature !== 'number' || !Number.isFinite(temperature) || temperature < 0 || temperature > 2)) ||
    typeof guidance !== 'string' || guidance.length > 400) throw new AssistantError('invalid');
  return { ...target, model, enabled, maxTokens, legacyTokens, guidance: guidance.trim(),
    timeoutSeconds, historyTurns, temperature };
}

function key() {
  const secret = process.env.LLM_ENCRYPTION_KEY || process.env.COOKIE_SECRET;
  if (!secret || secret.length < 32) throw new AssistantError('locked', 503);
  return Buffer.from(hkdfSync('sha256', secret, 'digital-twin', assistantKey, 32));
}

export function seal(config: Provider) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const bytes = Buffer.concat([cipher.update(JSON.stringify(config)), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), bytes]).toString('base64');
}

export async function readProvider() {
  const row = await prisma.appSetting.findUnique({ where: { key: assistantKey } });
  if (!row) return;
  try {
    const data = Buffer.from(row.value, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', key(), data.subarray(0,12));
    decipher.setAuthTag(data.subarray(12,28));
    return { ...defaults, ...JSON.parse(Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString()) } as Provider;
  } catch { throw new AssistantError('locked', 503); }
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
          reject(new AssistantError(code === 401 || code === 403 ? 'denied' : code === 429 ? 'busy'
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

export async function complete(config: Provider, messages: Message[], signal: AbortSignal, probe = false) {
  const { apiKey, model, legacyTokens, temperature } = config;
  const body = JSON.stringify({ model, messages, stream: false, temperature,
    [legacyTokens ? 'max_tokens' : 'max_completion_tokens']: probe ? 128 : config.maxTokens });
  const result = await providerJson(config, signal, body) as {
    choices?: { message?: { content?: unknown; tool_calls?: unknown; function_call?: unknown }; finish_reason?: string }[];
  };
  const choice = result?.choices?.[0];
  const message = choice?.message;
  const text = message?.content;
  if (typeof text !== 'string' || !text.trim() || message?.tool_calls || message?.function_call)
    throw new AssistantError('format', 502);
  const answer = apiKey ? text.replaceAll(apiKey, '[redacted]') : text;
  return answer.trim().slice(0, 12000) + (choice?.finish_reason === 'length' || answer.length > 12000 ? ' …' : '');
}

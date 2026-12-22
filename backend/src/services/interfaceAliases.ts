import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Prisma } from '../generated/prisma/client.js';
import { requireAdmin, requireAuth } from '../middleware/auth.js';
import { prisma } from '../prisma.js';
import { splitHostIds } from '../utils/hostIds.js';
import { demoMetrics } from './demoTelemetry.js';
import { interfaceSourceScope } from './zabbixConnection.js';

// Preserve existing settings and API field names when upgrading from network-only aliases.
export const aliasPrefix = 'network.aliases.v1.';
const ALIAS_LIMIT = 48;
const MAX_ALIASES = 512;
const keyLimit = 2048;
const tokenPattern = /^[a-zA-Z0-9_-]{43}$/;
const itemIdPattern = /^(?:disk:)?(?:item:[0-9]{1,20}|demo:[a-zA-Z0-9_-]{43})$/;
const hostPattern = /^(?:\d{1,20}|demo:[a-zA-Z0-9_-]{1,80})$/;
const digest = (value: string) => createHash('sha256').update(value).digest('base64url');
const encode = (value: string) => Buffer.from(value, 'utf8').toString('base64url');
const decode = (value: string) => Buffer.from(value, 'base64url').toString('utf8');
export const devicePrefix = (device: string) => aliasPrefix + encode(device) + '.';
const settingKey = (device: string, host: string, scope: string) => devicePrefix(device) + encode(host) + '.' + scope;
const noAliases = () => ({ aliases: {}, interfaceIds: {}, editable: false });

type Alias = { items: string[]; alias: string };
type AliasTarget = { keys: string[]; items: string[]; id: string };
type Tx = Prisma.TransactionClient;
const validKey = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= keyLimit && value === value.trim() && !/[\r\n]/.test(value);
const validAlias = (value: unknown): value is string =>
  typeof value === 'string' && value === value.trim() && value.length > 0 && Array.from(value).length <= ALIAS_LIMIT &&
  !/[\p{Cc}\p{Cf}]/u.test(value);

function aliasRecords(value: unknown): value is Alias[] {
  if (!Array.isArray(value) || value.length > MAX_ALIASES) return false;
  const ids = new Set<string>();
  return value.every(record => record && typeof record === 'object' && Object.keys(record).length === 2 &&
    validAlias(record.alias) && Array.isArray(record.items) && record.items.length >= 1 && record.items.length <= 2 &&
    record.items.every((id: unknown) => {
      if (typeof id !== 'string' || !itemIdPattern.test(id) || ids.has(id) || (id.startsWith('disk:') && record.items.length !== 1)) return false;
      ids.add(id);
      return true;
    }));
}

export function validAliasSetting(key: string, value: unknown): boolean {
  const [device, host, scope, extra] = key.slice(aliasPrefix.length).split('.');
  return !!device && device.length <= 700 && encode(decode(device)) === device &&
    !!host && host.length <= 128 && hostPattern.test(decode(host)) && encode(decode(host)) === host &&
    !!scope && (scope === 'demo' ? decode(host).startsWith('demo:') : !decode(host).startsWith('demo:') && tokenPattern.test(scope)) &&
    extra === undefined && aliasRecords(value);
}

export async function clearDeviceAliases(tx: Tx, ids: readonly string[]) {
  for (let offset = 0; offset < ids.length; offset += 100) {
    await tx.appSetting.deleteMany({ where: { OR: ids.slice(offset, offset + 100).map(id =>
      ({ key: { startsWith: devicePrefix(id) } })) } });
  }
}

function loadRecords(raw?: string) {
  try {
    const value: unknown = JSON.parse(raw ?? '[]');
    return aliasRecords(value) ? value : [];
  } catch { return []; }
}

function readTargets(cache: unknown, device: string, host: string, scope: string): AliasTarget[] {
  if (!cache || typeof cache !== 'object') return [];
  const payload = cache as {
    interfaces?: unknown; volumes?: unknown; sources?: { disk?: { key?: string } };
    interfaceAliasScope?: unknown; sourceRules?: Parameters<typeof demoMetrics>[1]['sourceRules'];
  };
  const demo = scope === 'demo';
  // A previous Zabbix connection can leave stale host IDs in the shared cache.
  // Never read or write an alias against a live snapshot from another source.
  if (!demo && payload.interfaceAliasScope !== scope) return [];
  const metrics = demo ? demoMetrics(host, { sourceRules: payload.sourceRules }) : payload;
  const targets: AliasTarget[] = [];
  const keyCounts = new Map<string, number>();
  const itemCounts = new Map<string, number>();
  function add(readings: { key?: unknown; itemId?: unknown }[], prefix = '') {
    const keys: string[] = [];
    const items: string[] = [];
    for (const reading of readings) {
      if (!reading || !validKey(reading.key)) continue;
      const id = demo ? 'demo:' + digest(reading.key)
        : typeof reading.itemId === 'string' && /^\d{1,20}$/.test(reading.itemId) ? 'item:' + reading.itemId : undefined;
      if (!id) continue;
      const item = prefix + id;
      keys.push(reading.key);
      items.push(item);
      keyCounts.set(reading.key, (keyCounts.get(reading.key) ?? 0) + 1);
      itemCounts.set(item, (itemCounts.get(item) ?? 0) + 1);
    }
    if (items.length) {
      items.sort();
      targets.push({ keys, items, id: digest(JSON.stringify([device, host, scope, items])) });
    }
  }
  if ('interfaces' in metrics && Array.isArray(metrics.interfaces)) {
    for (const port of metrics.interfaces) if (port) add([port.netIn, port.netOut]);
  }
  const volumes = 'volumes' in metrics && Array.isArray(metrics.volumes) ? metrics.volumes : [];
  for (const volume of volumes) add([volume], 'disk:');
  // The primary disk can be a custom item outside the discovered volumes.
  const disk = 'sources' in metrics ? metrics.sources?.disk : undefined;
  if (disk && !volumes.some(volume => volume?.key === disk.key)) add([disk], 'disk:');
  return targets.filter(target => target.keys.every(key => keyCounts.get(key) === 1) &&
    target.items.every(item => itemCounts.get(item) === 1));
}

function matchingRecords(records: Alias[], target: AliasTarget) {
  return records.filter(record => record.items.some(item => target.items.includes(item)));
}

function present(records: Alias[], targets: AliasTarget[]) {
  const aliases = [];
  const interfaceIds = [];
  const active = new Map(targets.flatMap(target => target.items.map(item => [item, target] as const)));
  const byItem = new Map(records.flatMap(record => record.items.map(item => [item, record] as const)));
  for (const target of targets) {
    const matches = new Set(target.items.map(item => byItem.get(item)).filter(record => record !== undefined));
    // Never silently choose between distinct aliases or show the same old
    // alias on two different targets if a formerly paired source splits.
    const record = matches.size === 1 ? [...matches][0] : undefined;
    if (record && record.items.every(item => !active.has(item) || active.get(item) === target))
      for (const key of target.keys) aliases.push([key, record.alias]);
    for (const key of target.keys) interfaceIds.push([key, target.id]);
  }
  return { aliases: Object.fromEntries(aliases), interfaceIds: Object.fromEntries(interfaceIds), editable: targets.length > 0 };
}

export function registerInterfaceAliases(app: FastifyInstance) {
  const route = '/api/devices/:id/interface-aliases';
  function currentScope(host: string) {
    if (host.startsWith('demo:')) return 'demo';
    return app.monitoring.info().configured ? interfaceSourceScope(app.monitoring.get()) : undefined;
  }
  async function context(tx: Tx, id: string, host: string, scope: string | undefined) {
    const device = await tx.device.findUnique({ where: { id }, select: {
      zabbixHostId: true,
    } });
    if (!device || !splitHostIds(device.zabbixHostId).includes(host)) return null;
    const row = scope && await tx.zabbixStatusCache.findUnique({ where: { hostId: host }, select: { metrics: true } });
    if (!row || !scope) return { targets: [], records: [], key: '' };
    let cache: unknown;
    try { cache = JSON.parse(row.metrics); } catch { return { targets: [], records: [], key: '' }; }
    const targets = readTargets(cache, id, host, scope);
    if (!targets.length) return { targets, records: [], key: '' };
    const key = settingKey(id, host, scope);
    const setting = await tx.appSetting.findUnique({ where: { key } });
    return { targets, records: loadRecords(setting?.value), key };
  }
  app.get<{ Params: { id: string }; Querystring: { hostId?: string } }>(route,
    { preHandler: requireAuth }, async (req, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      const host = req.query?.hostId;
      if (typeof host !== 'string' || !hostPattern.test(host)) return reply.code(400).send({error:'invalid'});
      const scope = currentScope(host);
      const state = await prisma.$transaction(tx => context(tx, req.params.id, host, scope));
      return state && scope === currentScope(host) ? present(state.records, state.targets) : noAliases();
    });
  app.patch<{ Params: { id: string }; Body: { hostId?: unknown; key?: unknown; identity?: unknown; alias?: unknown } }>(
    route, { preHandler: requireAdmin, bodyLimit: 8192 }, async (req, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      const { hostId, key, alias, identity } = req.body ?? {};
      const name = typeof alias === 'string' ? alias.trim() : alias;
      if (typeof hostId !== 'string' || !hostPattern.test(hostId) || !validKey(key) ||
        typeof identity !== 'string' || !tokenPattern.test(identity) || (name !== null && !validAlias(name)))
        return reply.code(400).send({error:'invalid'});
      const scope = currentScope(hostId);
      const state = await prisma.$transaction(async tx => {
        const current = await context(tx, req.params.id, hostId, scope);
        if (!current) return 'unknown';
        const target = current.targets.find(p => p.keys.includes(key) && p.id === identity);
        if (!target || scope !== currentScope(hostId)) return 'changed';
        const matches = matchingRecords(current.records, target);
        const remaining = current.records.filter(record => !matches.includes(record));
        if (name !== null) {
          if (remaining.length >= MAX_ALIASES) return 'limit';
          // Preserve a previously paired direction while it is temporarily missing.
          const previous = matches.length === 1 ? matches[0].items.filter(item =>
            !current.targets.some(other => other !== target && other.items.includes(item))) : [];
          const union = [...new Set([...target.items, ...previous])].sort();
          remaining.push({ items: union.length <= 2 ? union : target.items, alias: name });
        }
        if (remaining.length === 0) await tx.appSetting.deleteMany({ where: { key: current.key } });
        else {
          const value = JSON.stringify(remaining);
          await tx.appSetting.upsert({ where: { key: current.key }, create: { key: current.key, value }, update: { value } });
        }
        return present(remaining, current.targets);
      });
      if (state === 'unknown') return reply.code(404).send({error:state});
      if (typeof state === 'string') return reply.code(409).send({error:state});
      return state;
    });
}

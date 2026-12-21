import type { FastifyInstance } from 'fastify';
import { requireAdmin } from '../middleware/auth.js';
import { prisma } from '../prisma.js';
import { demoDirectory } from './demoTelemetry.js';
import { interfaceSourceScope } from './zabbixConnection.js';
import { ZabbixClient } from './zabbix.js';

export const hostAliasPrefix = 'host.alias.v1.';
const validId = (scope: string, id: string) => scope === 'demo'
  ? demoDirectory.some(host => host.hostid === id)
  : /^[\w-]{43}$/.test(scope) && /^\d{1,20}$/.test(id);
const validName = (value: unknown): value is string => typeof value === 'string' &&
  value === value.trim() && value.length > 0 && value.length <= 80 && !/[\p{Cc}\p{Cf}]/u.test(value);

export function validHostAliasSetting(key: string, value: unknown) {
  const [scope, id, extra] = key.slice(hostAliasPrefix.length).split('.');
  return !!id && extra === undefined && validId(scope, id) && validName(value);
}

export function hostAliasScope(app: FastifyInstance) {
  return app.monitoring.info().configured ? interfaceSourceScope(app.monitoring.get()) : 'demo';
}

// Scope aliases to the same endpoint as the directory, never to a device
// or a mutable display name. Different installations can reuse host IDs.
export async function hostAliases(scope: string | undefined) {
  const aliases = new Map<string, string>();
  if (!scope) return aliases;
  const prefix = hostAliasPrefix + scope + '.';
  const settings = await prisma.appSetting.findMany({ where: { key: { startsWith: prefix } }, select: { key: true, value: true } });
  for (const { key, value } of settings) {
    if (!key.startsWith(prefix)) continue;
    try {
      const name = JSON.parse(value);
      if (validHostAliasSetting(key, name)) aliases.set(key.slice(prefix.length), name);
    } catch { /* Ignore malformed legacy settings. */ }
  }
  return aliases;
}

export function registerHostAliases(app: FastifyInstance) {
  app.put('/api/admin/zabbix/host-alias', { preHandler: requireAdmin, bodyLimit: 2048 }, async (request, reply) => {
    const { hostId, alias, scope } = (request.body ?? {}) as Record<string, unknown>;
    if (!scope || typeof scope !== 'string' || scope !== hostAliasScope(app)) return reply.code(409).send({ error: 'source_changed' });
    if (typeof hostId !== 'string' || !validId(scope, hostId) || (alias !== '' && !validName(alias))) {
      return reply.code(400).send({ error: 'invalid' });
    }
    if (scope !== 'demo') {
      const client = new ZabbixClient({ ...app.monitoring.get(), timeoutMs: app.syncOptions().timeoutMs });
      try {
        const hosts = await client.fetchHosts([hostId]);
        if (!hosts.some((h: { hostid: string }) => String(h.hostid) === hostId)) return reply.code(404).send({ error: 'unknown' });
      } catch { return reply.code(502).send({ error: 'unavailable' }); }
      if (scope !== hostAliasScope(app)) return reply.code(409).send({ error: 'source_changed' });
    }
    const key = hostAliasPrefix + scope + '.' + hostId;
    if (!alias) await prisma.appSetting.deleteMany({ where: { key } });
    else {
      const value = JSON.stringify(alias);
      await prisma.appSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
    }
    return { hostId, alias, scope };
  });
}

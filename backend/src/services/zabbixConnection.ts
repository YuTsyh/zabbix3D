import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';
import { prisma } from '../prisma.js';
import { connectionInfo } from './zabbixSettings.js';
import { webEndpoint } from './zabbixTransport.js';

export const connectionKey = 'zabbix.connection.v1';
export type WebConnection = { url: string; token: string; web: true };

// Identify the Zabbix endpoint without propagating its URL or token into a
// snapshot or portable alias settings.
export function interfaceSourceScope(connection?: WebConnection) {
  try {
    const url = new URL(connection?.url || process.env.ZABBIX_URL || '');
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return;
    url.hash = '';
    return createHash('sha256').update(url.href).digest('base64url');
  } catch { return undefined; }
}

export function candidate(url: unknown, token: unknown): WebConnection | undefined {
  const endpoint = webEndpoint(url);
  if (!endpoint || typeof token !== 'string' || !/^[a-zA-Z0-9._~-]{1,512}$/.test(token)) return;
  return { url: endpoint, token, web: true };
}

function encryptionKey() {
  const secret = process.env.ZABBIX_ENCRYPTION_KEY || process.env.COOKIE_SECRET;
  if (!secret || secret.length < 32) throw Error('Missing monitoring encryption key');
  return Buffer.from(hkdfSync('sha256', secret, 'digital-twin', connectionKey, 32));
}

export function sealConnection({ url, token }: WebConnection) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const data = Buffer.concat([cipher.update(JSON.stringify([url, token]), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
}

export function serverManaged() {
  return Boolean(process.env.ZABBIX_URL?.trim() || process.env.ZABBIX_API_TOKEN?.trim());
}

// Keep the decrypted value local to this app. Environment credentials always win as a pair.
export async function loadConnection(readStored = true) {
  let current: WebConnection | undefined;
  let unreadable = false;
  if (readStored && !serverManaged()) {
    const row = await prisma.appSetting.findUnique({ where: { key: connectionKey } });
    if (row) {
      try {
        const bytes = Buffer.from(row.value, 'base64');
        const cipher = createDecipheriv('aes-256-gcm', encryptionKey(), bytes.subarray(0, 12));
        cipher.setAuthTag(bytes.subarray(12, 28));
        const [url, token] = JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString());
        current = candidate(url, token);
      } catch { /* A changed key must not prevent local inventory access. */ }
      unreadable = !current;
    }
  }
  return {
    get: () => serverManaged() ? undefined : current,
    set(next?: WebConnection) { current = next; unreadable = false; },
    info() {
      if (serverManaged()) return { ...connectionInfo(), source: 'environment' };
      return {
        source: current || unreadable ? 'web' : 'none', unreadable,
        endpoint: current?.url ?? '', origin: current ? new URL(current.url).origin : '',
        configured: Boolean(current), hasToken: Boolean(current),
      };
    },
  };
}

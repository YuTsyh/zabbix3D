import https from 'node:https';
import { BlockList, isIP } from 'node:net';
import { lookup } from 'node:dns';

// Internal Zabbix servers are supported. Exclude local services, link-local
// addresses (including instance metadata), and non-unicast destinations.
const excluded = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['127.0.0.0', 8], ['169.254.0.0', 16], ['224.0.0.0', 3],
  ['::', 96], ['fe80::', 10], ['ff00::', 8], ['64:ff9b::', 96],
] as const) excluded.addSubnet(address, prefix, address.includes(':') ? 'ipv6' : 'ipv4');

function blocked(address: string) {
  return excluded.check(address, isIP(address) === 6 ? 'ipv6' : 'ipv4');
}

export function webEndpoint(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 1024 || /[\s\\?#@%]/.test(value)) return;
  try {
    const url = new URL(value);
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (url.protocol !== 'https:' || !/^https:\/\//i.test(value) || url.username || url.password
      || !/^\/(?:[a-z0-9_.~-]+\/)*api_jsonrpc\.php$/i.test(url.pathname)
      || /(^|\.)localhost\.?$/i.test(host) || (isIP(host) && blocked(host))) return;
    const allowed = process.env.ZABBIX_ALLOWED_ORIGINS?.trim();
    if (allowed && !allowed.split(',').some(item => item.trim() === url.origin)) return;
    return url.href;
  } catch { return; }
}

// Check the actual DNS answer used for each new socket. No second resolution,
// redirects, proxy inheritance, or fallback to an unvalidated address.
export async function webPost(url: string, headers: Record<string, string>, body: string, signal: AbortSignal) {
  if (webEndpoint(url) !== url) throw Error('Invalid monitoring endpoint');
  return new Promise<Response>((resolve, reject) => {
    const options: https.RequestOptions & { autoSelectFamily: boolean } = {
      method: 'POST', headers, signal, agent: false, autoSelectFamily: false, rejectUnauthorized: true,
      lookup(hostname, options, done) {
        lookup(hostname, { ...options, all: false }, (error, address, family) => {
          if (error || blocked(address)) return done(error ?? new Error('Invalid destination'), '', 0);
          done(null, address, family);
        });
      },
    };
    const req = https.request(url, options, res => {
      const status = res.statusCode || 502;
      res.on('error', reject);
      if (status !== 200) {
        res.destroy();
        reject(Error('Zabbix request failed with status ' + status));
        return;
      }
      const chunks: Buffer[] = [];
      let bytes = 0;
      res.on('data', (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > 64 * 1024 * 1024) res.destroy(Error('Response too large'));
        else chunks.push(chunk);
      });
      res.on('end', () => resolve(new Response(Buffer.concat(chunks), { headers: res.headers.date ? { date: res.headers.date } : {} })));
    });
    req.on('error', reject);
    req.end(body);
  });
}

import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { prompt } from './prompt.js';
import { ZabbixClient } from '../src/services/zabbix.js';
import { randomUUID } from 'node:crypto';

const previous = readFileSync('.env', 'utf8');
const url = new URL((await prompt('Zabbix HTTPS API URL: ')).trim());
if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
  throw new Error('Use HTTPS without embedded credentials, query or fragment');
}
const token = (await prompt('Read-only API token (hidden): ', true)).trim();
if (!/^[a-zA-Z0-9._~-]+$/.test(token)) throw new Error('Enter a valid token');
try {
  const visible = await new ZabbixClient({ url: url.href, token }).checkAccess();
  console.log(visible ? 'Connected. Host access confirmed.' : 'Connected. No hosts visible.');
} catch { throw new Error('Could not verify host access. Settings unchanged.'); }
if ((await prompt('Replace local Zabbix settings? [y/N] ')).trim().toLowerCase() === 'y') {
  const kept = previous.split(/\r?\n/).filter(line => !/^\s*(?:export\s+)?ZABBIX_(URL|API_TOKEN)\s*=/.test(line));
  if (previous !== readFileSync('.env', 'utf8')) throw new Error('File changed. Please try again.');
  const file = '.env.' + randomUUID();
  writeFileSync(file, [...kept, 'ZABBIX_URL=' + url.href, 'ZABBIX_API_TOKEN=' + token, ''].join('\n'),
    { flag: 'wx', mode: 0o600 });
  renameSync(file, '.env');
  console.log('Restart the backend. Process environment variables take precedence.');
}

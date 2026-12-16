import { createDemoRoom } from '../src/services/demoRoom.js';
import { existsSync, writeFileSync, mkdirSync, closeSync, openSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { resolveSqliteDatabaseUrl } from '../src/utils/sqliteUrl.js';

const envFile = process.env.TWIN_ENV_FILE || '.env';
if (process.env.NODE_ENV !== 'test' && !existsSync(envFile)) {
  const key = () => randomBytes(48).toString('hex');
  writeFileSync(envFile, [
    'JWT_SECRET=' + key(), 'COOKIE_SECRET=' + key(), 'ZABBIX_ENCRYPTION_KEY=' + key(), 'ZABBIX_URL=', 'ZABBIX_API_TOKEN=', '',
  ].join('\n'), { mode: 0o600, flag: 'wx' });
}
await import('../src/env.js');
const url = resolveSqliteDatabaseUrl();
if (!url.startsWith('file:')) throw new Error('Expected a SQLite file URL');
const path = url.slice(5);
mkdirSync(dirname(path), { recursive: true });
closeSync(openSync(path, 'a', 0o600));
execFileSync(process.execPath, [resolve('node_modules/prisma/build/index.js'), 'db', 'push'], {
  env: { ...process.env, DATABASE_URL: url }, stdio: 'inherit',
});
const { prisma } = await import('../src/prisma.js');
const { hashPassword } = await import('../src/utils/crypto.js');
try {
  const name = process.env.INITIAL_ADMIN_NAME?.trim() || 'admin';
  if (!await prisma.user.findFirst({ where: { role: 'ADMIN' } })) {
    const password = process.env.INITIAL_ADMIN_PASSWORD || randomBytes(20).toString('base64url');
    if (password.length < 14) throw new Error('Set an initial password of at least 14 characters');
    const passwordHash = await hashPassword(password);
    const loginFile = !process.env.INITIAL_ADMIN_PASSWORD && process.env.TWIN_LOGIN_FILE;
    if (loginFile) writeFileSync(loginFile, password + '\n', { mode: 0o600, flag: 'wx' });
    const demo = await prisma.$transaction(async tx => {
      const firstAccount = await tx.user.count() === 0;
      await tx.user.create({ data: { username: name, role: 'ADMIN', passwordHash } });
      if (!firstAccount || process.env.TWIN_EMPTY === 'true' || process.argv.includes('--empty') || process.env.ZABBIX_URL?.trim()
        || process.env.ZABBIX_API_TOKEN?.trim()) return false;
      return createDemoRoom(tx);
    }, { timeout: 15000 });
    if (demo) console.log('Demo Lab created with local sample metrics.');
    console.log('Created administrator:', name);
    if (!loginFile && !process.env.INITIAL_ADMIN_PASSWORD) console.log('Save this generated password now. It is only shown once:', password);
  } else console.log('Existing accounts preserved.');
} finally { await prisma.$disconnect(); }

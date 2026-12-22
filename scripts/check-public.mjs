import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, lstatSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('../', import.meta.url));
process.chdir(cwd);
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
const files = git('ls-files', '-z', '--cached', '--others', '--exclude-standard').split('\0').filter(Boolean);
const allowed = /^(?:scripts\/(?:bench-pairing\.mts|prove\.py)|frontend\/src\/i18n\/[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*\/[a-zA-Z]+\.json|frontend\/scripts\/(?:check-i18n\.mjs|bench-scene\.mjs|scene-fixture\.jsx)|docs\/verification\.md|LICENSE|CONTRIBUTING\.md|README\.zh-TW\.md|docs\/operations\.md|compose\.yaml|Dockerfile|\.dockerignore|nginx\.conf|README\.md|SECURITY\.md|\.gitignore|\.github\/workflows\/check\.yml|scripts\/check-public\.mjs|(?:backend|frontend)\/(?:\.env\.example|package(?:-lock)?\.json|tsconfig\.json|src\/[\w./-]+\.(?:tsx?|css))|backend\/(?:prisma\.config\.ts|prisma\/(?:schema\.prisma|seed\.ts)|scripts\/[\w-]+\.ts)|frontend\/(?:e2e\/[\w-]+\.mjs|index\.html|vite\.config\.ts))$/;
// Only visually reviewed, metadata-free captures from an isolated Demo Lab.
const screenshots = new Map([
  ['docs/images/overview-zh.png', '8a06be62331d16a0b2434dba6c0d7f14a3a913839cceaf8351c669e25c0b71c8'],
  ['docs/images/overview.png', '91b84336d0067719b5ed54852c6b1f60a6a573d497644183c277ae45bda79c5f'],
  ['docs/images/topology.png', 'cd3ca69118767ec8feaeecf7150d230903b452c048afa9d04088e03dfc91375b'],
  ['docs/images/traffic.png', '57d71174129f742d89d4b4d000b3df37a90750426cac18a7d7be794c7ca37d52'],
  ['docs/images/virtual-machines.png', '8cd176661325d8e0ff0cd8d21616861654b092f074caacd3680f2a392612298a'],
]);
const patterns = [
  /\b(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b/,
  /(?:[a-z]:[\\/]+users[\\/]|\/(?:home|users)\/[^/\s]+\/|[\w.+-]+@[\w.-]+\.[a-z]{2,})/i,
  /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----|(?:gh[pousr]_|github_pat_|AKIA)[a-zA-Z0-9_]{16,}/,
  /^[ \t]*(?:JWT_SECRET|COOKIE_SECRET|ZABBIX_ENCRYPTION_KEY|ZABBIX_API_TOKEN)[ \t]*=[ \t]*\S+/m,
  /https?:\/\/[^/\s]+:[^/\s]+@/,
];
const tracked = new Set(git('ls-files', '-z', '--cached').split('\0'));
let failed = false;
for (const path of files) {
  if (screenshots.has(path)) {
    const verify = bytes => createHash('sha256').update(bytes).digest('hex') === screenshots.get(path);
    if (!lstatSync(path).isFile() || !verify(readFileSync(path)) ||
        (tracked.has(path) && !verify(execFileSync('git', ['show', ':' + path], { maxBuffer: 2 * 1024 * 1024 })))) {
      console.error('Review demo screenshot', path);
      failed = true;
    }
    continue;
  }
  if (!allowed.test(path) || /\/generated\//.test(path) || !lstatSync(path).isFile()) {
    console.error('Review file', path);
    failed = true;
    continue;
  }
  const versions = [readFileSync(path, 'utf8')];
  if (tracked.has(path)) versions.push(git('show', ':' + path));
  for (const text of new Set(versions)) {
    if (text.includes('\0') || patterns.some(p => p.test(text))) {
      console.error('Review private data in', path);
      failed = true;
    }
  }
}
if (!files.length || failed) process.exitCode = 1;
else console.log('Publication check passed for', files.length, 'files');

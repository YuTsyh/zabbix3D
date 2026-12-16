import { execFileSync } from 'node:child_process';
import { readFileSync, lstatSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('../', import.meta.url));
process.chdir(cwd);
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
const files = git('ls-files', '-z', '--cached', '--others', '--exclude-standard').split('\0').filter(Boolean);
const allowed = /^(?:compose\.yaml|Dockerfile|\.dockerignore|nginx\.conf|README\.md|SECURITY\.md|\.gitignore|\.github\/workflows\/check\.yml|scripts\/check-public\.mjs|(?:backend|frontend)\/(?:\.env\.example|package(?:-lock)?\.json|tsconfig\.json|src\/[\w./-]+\.(?:tsx?|css))|backend\/(?:prisma\.config\.ts|prisma\/(?:schema\.prisma|seed\.ts)|scripts\/[\w-]+\.ts)|frontend\/(?:index\.html|vite\.config\.ts))$/;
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

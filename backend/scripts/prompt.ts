import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';

export async function prompt(label: string, hidden = false) {
  if (!process.stdin.isTTY) throw new Error('Use an interactive terminal');
  const silent = new Writable({ write(_chunk, _encoding, next) { next(); } });
  const input = createInterface({ input: process.stdin, output: hidden ? silent : process.stdout, terminal: true });
  process.stdout.write(label);
  try {
    return await input.question('', { signal: AbortSignal.timeout(180000) });
  } finally {
    input.close();
    if (hidden) process.stdout.write('\n');
  }
}

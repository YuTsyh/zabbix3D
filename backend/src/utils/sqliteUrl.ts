/**
 * Resolve SQLite file: URLs for Prisma 7 better-sqlite3 adapter.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/**
 * - Supports classic `file:./dev.db` (→ backend/prisma/dev.db)
 * - Supports `file:./prisma/dev.db` when cwd is backend/
 * - Supports absolute paths
 */
export function resolveSqliteDatabaseUrl(raw?: string | null): string {
  const input = (raw && raw.trim()) || process.env.DATABASE_URL || 'file:./dev.db';
  if (!input.startsWith('file:')) {
    return input;
  }
  let filePath = input.slice('file:'.length);
  if (filePath.startsWith('///')) {
    filePath = filePath.slice(2);
  } else if (filePath.startsWith('//')) {
    filePath = filePath.replace(/^\/\/[^/]*/, '');
  }

  if (!path.isAbsolute(filePath)) {
    const rel = filePath.replace(/^\.\//, '');
    // The documented default must resolve identically from the CLI and the daemon.
    // An unrelated backend/dev.db can otherwise silently shadow the actual database.
    if (rel === 'dev.db' || rel === 'prisma/dev.db') {
      return `file:${path.resolve(backendRoot, 'prisma', 'dev.db')}`;
    }
    const candidates = [
      path.resolve(process.cwd(), rel),
      path.resolve(backendRoot, rel),
      path.resolve(backendRoot, 'prisma', rel),
      path.resolve(process.cwd(), 'prisma', rel),
    ];
    const hit = candidates.find((p) => fs.existsSync(p));
    if (hit) {
      filePath = hit;
    } else {
      filePath = path.resolve(backendRoot, rel);
    }
  }

  return `file:${filePath}`;
}

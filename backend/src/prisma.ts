/**
 * Prisma 7 client — SQLite via better-sqlite3 driver adapter.
 * Lazy init so tests can force-reset the DB file before first connection.
 */
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { PrismaClient } from './generated/prisma/client.js';
import { resolveSqliteDatabaseUrl } from './utils/sqliteUrl.js';

function createClient(): PrismaClient {
  if (!process.env.DATABASE_URL) {
    process.env.DATABASE_URL = 'file:./dev.db';
  }
  const sqliteUrl = resolveSqliteDatabaseUrl(process.env.DATABASE_URL);
  const adapter = new PrismaBetterSqlite3({ url: sqliteUrl });
  return new PrismaClient({ adapter });
}

let prismaInstance: PrismaClient | null = null;

function getClient(): PrismaClient {
  if (!prismaInstance) {
    prismaInstance = createClient();
  }
  return prismaInstance;
}

/** Drop open connection (e.g. after test DB force-reset). Next use re-opens. */
export async function resetPrismaClient(): Promise<void> {
  if (prismaInstance) {
    await prismaInstance.$disconnect().catch(() => {});
    prismaInstance = null;
  }
}

/**
 * Proxy so existing `import { prisma }` keeps working with lazy init.
 */
export const prisma: PrismaClient = new Proxy({} as PrismaClient, {
  get(_target, prop, receiver) {
    const client = getClient();
    const value = Reflect.get(client as object, prop, receiver);
    return typeof value === 'function' ? (value as Function).bind(client) : value;
  },
});

export { resolveSqliteDatabaseUrl } from './utils/sqliteUrl.js';

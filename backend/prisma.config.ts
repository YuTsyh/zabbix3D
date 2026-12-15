import './src/env.ts';
import { defineConfig } from 'prisma/config';
import { resolveSqliteDatabaseUrl } from './src/utils/sqliteUrl.ts';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  datasource: { url: resolveSqliteDatabaseUrl() },
});

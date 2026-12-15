import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { resolveSqliteDatabaseUrl } from './sqliteUrl.js';

test('default and explicit Prisma paths agree and absolute custom DB paths remain intact', () => {
  const expected = 'file:' + fileURLToPath(new URL('../../prisma/dev.db', import.meta.url));
  assert.equal(resolveSqliteDatabaseUrl('file:./dev.db'), expected);
  assert.equal(resolveSqliteDatabaseUrl('file:./prisma/dev.db'), expected);
  const custom = 'file:' + fileURLToPath(new URL('../../other/dev.db', import.meta.url));
  assert.equal(resolveSqliteDatabaseUrl(custom), custom);
  assert.ok(resolveSqliteDatabaseUrl('file:./other/dev.db').endsWith('other/dev.db'.replace('/', process.platform === 'win32' ? '\\' : '/')));
});

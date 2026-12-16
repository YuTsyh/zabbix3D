import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { prisma, resetPrismaClient } from '../prisma.js';
import { performSync } from '../plugins/zabbixSync.js';

test('fresh setup offers an editable isolated lab, explicit blank setup and safe reruns', async t => {
  const temp = mkdtempSync(join(tmpdir(), 'twin-setup-'));
  const demo = join(temp, 'demo.db');
  const original = process.env.DATABASE_URL;
  process.env.DATABASE_URL = 'file:' + demo;
  t.after(async () => {
    await resetPrismaClient();
    if (original === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = original;
    rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
  });
  const setup = (file: string, args: string[] = [], endpoint = '') => {
    execFileSync(process.execPath, ['--import', 'tsx', 'scripts/setup.ts', ...args], {
      stdio: 'pipe',
      env: { ...process.env, NODE_ENV: 'test', INITIAL_ADMIN_PASSWORD: randomBytes(20).toString('hex'),
        ZABBIX_URL: endpoint, ZABBIX_API_TOKEN: '', DATABASE_URL: 'file:' + file },
    });
  };
  setup(demo);
  const rooms = await prisma.room.findMany();
  assert.equal(rooms.length, 1);
  assert.equal(await prisma.rack.count(), 3);
  assert.equal(await prisma.device.count(), 17);
  const links = await prisma.deviceConnection.findMany();
  assert.equal(links.length, 29);
  const ends = links.flatMap(c => [c.sourceDeviceId + c.sourcePort, c.targetDeviceId + c.targetPort]);
  assert.equal(new Set(ends).size, ends.length);
  const snapshot = await prisma.zabbixStatusCache.findMany();
  assert.equal(snapshot.length, 18);
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => { calls++; throw new Error('unexpected network'); });
  await performSync();
  assert.equal(calls, 0);
  assert.deepEqual(await prisma.zabbixStatusCache.findMany(), snapshot);
  await prisma.room.update({ where: { id: rooms[0].id }, data: { name: 'Modified' } });
  const admin = await prisma.user.findFirst();
  await resetPrismaClient();
  setup(demo);
  assert.equal((await prisma.room.findFirst())?.name, 'Modified');
  assert.equal(await prisma.room.count(), 1);
  assert.deepEqual(await prisma.user.findFirst(), admin);
  for (const blank of [true, false]) {
    const file = join(temp, blank ? 'blank.db' : 'configured.db');
    setup(file, blank ? ['--empty'] : [], blank ? '' : 'https://monitor.example.invalid/api_jsonrpc.php');
    const db = new Database(file, { readonly: true });
    try {
      assert.equal(db.prepare('SELECT count(*) FROM Room').pluck().get(), 0);
      assert.equal(db.prepare('SELECT count(*) FROM User').pluck().get(), 1);
    } finally { db.close(); }
  }
});

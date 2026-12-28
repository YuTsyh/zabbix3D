import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import fastify from 'fastify';
import inspections from './inspections.js';
import { resetPrismaClient } from '../prisma.js';
import { archive } from '../services/inspections.js';

test('a listening API archives without a browser or a database write', async t => {
  const dir = await mkdtemp(join(tmpdir(),'twin-reports-'));
  const path = join(dir,'fresh.db');
  const saved = path+'.inspections-offline.json';
  process.env.DATABASE_URL = 'file:'+path;
  process.env.NODE_ENV = 'production';
  const db = new Database(path);
  db.exec(`
    CREATE TABLE Device (id TEXT PRIMARY KEY, zabbixHostId TEXT, contractEndDate TEXT);
    INSERT INTO Device VALUES ('unit-a',NULL,NULL);
    CREATE TABLE AppSetting (key TEXT PRIMARY KEY, value TEXT);
    INSERT INTO AppSetting VALUES ('contractReminderDays','14');
  `);
  db.close();
  const before = await readFile(path);
  const app = fastify();
  t.after(async () => {
    await app.close();
    await resetPrismaClient();
    await rm(dir, {recursive:true,force:true});
  });
  app.decorate('syncOptions', () => ({intervalSec:30,timeoutMs:1000,batchSize:10}));
  app.decorate('monitoring', {info:() => ({configured:false})} as any);
  await app.register(inspections);
  await app.listen({host:'127.0.0.1',port:0});
  for (let attempt=0; attempt<100 && !(await archive(saved)).length; attempt++) await delay(50);
  const samples = await archive(saved);
  assert.equal(samples.length,1);
  assert.equal(samples[0].reminder,14);
  assert.equal(samples[0].unlinked,1);
  assert.deepEqual(await readFile(path),before);
});

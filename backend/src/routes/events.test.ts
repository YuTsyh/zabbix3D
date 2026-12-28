import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { unlinkSync, writeFileSync } from 'node:fs';
import { buildApp } from '../app.js';
import { prisma, resetPrismaClient } from '../prisma.js';

test('event center requires a live session, shares reads and invalidates changed bindings', async t => {
  process.env.NODE_ENV = 'test';
  const file = './events-' + randomUUID() + '.test.db';
  process.env.DATABASE_URL = 'file:' + file;
  process.env.ZABBIX_URL = 'https://example.invalid/api';
  process.env.ZABBIX_API_TOKEN = randomBytes(16).toString('hex');
  writeFileSync(file, '', { flag:'wx' });
  t.after(async () => {
    await resetPrismaClient();
    unlinkSync(file);
  });
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'db', 'push'], {stdio:'pipe'});
  const app = await buildApp();
  t.after(() => app.close());
  const user = await prisma.user.create({
    data: {username:'reader', role:'VIEWER', passwordHash:'disabled'},
    select: {id:true, username:true, role:true, sessionVersion:true},
  });
  const device = await prisma.device.create({
    data: {name:'Machine', zabbixHostId:'43', assetModel:{create:{name:'1U', type:'SERVER', heightU:1}}},
  });
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    requests++;
    return Response.json({result:[{
      eventid:'17', clock:'100', name:'Local event', severity:'4', hosts:[{hostid:'43'}], r_eventid:'0',
    }]});
  });
  const url = '/api/operations/events';
  assert.equal((await app.inject({ url })).statusCode, 401);
  assert.equal(requests, 0);
  const read = () => app.inject({ url, cookies:{token:app.jwt.sign(user)} });
  const [first, second] = await Promise.all([read(), read()]);
  assert.equal(first.statusCode, 200);
  assert.equal(first.headers['cache-control'], 'private, no-store');
  assert.deepEqual(first.json().events[0].deviceIds, [device.id]);
  assert.equal(first.body, second.body);
  assert.ok(!first.body.includes(process.env.ZABBIX_API_TOKEN));
  assert.equal(requests, 1);
  const inspections = await app.inject({ url:'/api/operations/inspections', cookies:{token:app.jwt.sign(user)} });
  assert.equal(inspections.statusCode, 200);
  assert.equal(inspections.headers['cache-control'], 'private, no-store');
  assert.equal(inspections.json().rows[0].id, device.id);
  assert.equal(inspections.json().days[0].total, 1);
  assert.equal(inspections.json().weeks[0].samples, 1);
  assert.equal(inspections.json().preview, true);
  await prisma.device.update({where:{id:device.id}, data:{zabbixHostId:null}});
  assert.deepEqual((await read()).json().events, []);
  assert.equal(requests, 1);
  await prisma.user.update({where:{id:user.id},data:{disabled:true}});
  assert.equal((await read()).statusCode, 401);
});

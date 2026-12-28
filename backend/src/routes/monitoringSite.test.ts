import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../app.js';
import { prisma, resetPrismaClient } from '../prisma.js';
import { interfaceSourceScope } from '../services/zabbixConnection.js';
import { ZabbixClient } from '../services/zabbix.js';

test('changing sites isolates the same host ID across inventory, events and on-demand telemetry', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'site-switch-'));
  await writeFile(join(folder, 'test.db'), '', {flag:'wx'});
  process.env.DATABASE_URL = 'file:' + join(folder, 'test.db');
  process.env.NODE_ENV = 'test';
  delete process.env.ZABBIX_URL;
  delete process.env.ZABBIX_API_TOKEN;
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'db', 'push'], { stdio:'pipe' });
  const app = await buildApp();
  t.after(async () => {
    await app.close();
    await resetPrismaClient();
    await rm(folder, { recursive: true, force: true });
  });
  const reader = await prisma.user.create({
    data: { username: 'reader', role: 'VIEWER', passwordHash: 'disabled' },
    select: { id:true, username:true, role:true, sessionVersion:true },
  });
  const room = await prisma.room.create({data:{name:'Room',width:5,depth:5,height:3}});
  const rack = await prisma.rack.create({data:{name:'Rack',roomId:room.id,x:2,y:2}});
  const hostId = '42';
  const device = await prisma.device.create({data:{
    rackId:rack.id, uPosition:1, name:'Node', zabbixHostId:hostId,
    assetModelId:(await prisma.assetModel.create({data:{name:'Server',type:'SERVER',heightU:1}})).id,
  }});
  const first = { url:'https://first.example.invalid/api', token:randomBytes(16).toString('hex'), web:true as const };
  const second = { ...first, url:'https://second.example.invalid/api' };
  const clock = Math.floor(Date.now()/1000);
  const key = 'cpu.load';
  const reading = (site?: typeof first) => JSON.stringify({
    interfaceAliasScope:site && interfaceSourceScope(site), cpu:87, items:[{key}],
    problems:[{eventid:'57',name:'First site alert',severity:4,clock}],
  });
  await prisma.zabbixStatusCache.create({data:{hostId,status:'CRITICAL',metrics:reading(first)}});
  const cookies = {token:app.jwt.sign(reader)};
  const get = (url:string) => app.inject({url,cookies});
  const path = '/api/devices/'+device.id;
  const history = () => app.inject({url:path+'/history',method:'POST',cookies,payload:{hours:1,key}});
  let reads = 0;
  t.mock.method(ZabbixClient.prototype, 'recentEvents', async () => []);
  t.mock.method(ZabbixClient.prototype, 'history', async () => {
    reads++;
    app.monitoring.set(second);
    return {points:[[clock,87]]};
  });
  app.monitoring.set(first);
  const dashboard = '/api/rooms?view=dashboard';
  const original = await get(dashboard);
  assert.equal(original.json().telemetry[0].metrics.cpu,87);
  assert.equal((await get('/api/operations/events')).json().events.length,1);
  assert.equal((await history()).statusCode,409);
  const switched = await app.inject({url:dashboard,cookies,headers:{'if-none-match':original.headers.etag}});
  assert.equal(switched.statusCode,200);
  assert.equal(switched.json().telemetry[0].status,'UNKNOWN');
  assert.equal((await get('/api/racks')).json()[0].devices[0].status,'UNKNOWN');
  assert.equal((await get('/api/devices')).json()[0].status,'UNKNOWN');
  assert.equal((await get(path+'/status')).json().metrics.cpu,null);
  assert.deepEqual((await get('/api/status/overview')).json(),{ok:0,warning:0,critical:0,unknown:1});
  assert.deepEqual((await get('/api/operations/events')).json().events,[]);
  assert.equal((await app.inject({url:path+'/idle-interfaces',method:'POST',cookies,payload:{hostId}})).statusCode,404);
  assert.equal((await history()).statusCode,404);
  assert.equal(reads,1);
  app.monitoring.set();
  assert.equal((await get(path+'/status')).json().status,'UNKNOWN');
  await prisma.zabbixStatusCache.update({where:{hostId},data:{metrics:reading()}});
  assert.equal((await get(path+'/status')).json().status,'CRITICAL');
  app.monitoring.set(second);
  assert.equal((await get(path+'/status')).json().status,'UNKNOWN');
  assert.equal((await history()).statusCode,404);
  assert.equal(reads,1);
});

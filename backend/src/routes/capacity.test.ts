import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { buildApp } from '../app.js';
import { prisma, resetPrismaClient } from '../prisma.js';
import { ZabbixClient } from '../services/zabbix.js';
import { interfaceSourceScope } from '../services/zabbixConnection.js';

test('daily capacity is confined to the current account, site and requested primary hosts', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'daily-capacity-'));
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

  async function login(username: string) {
    const user = await prisma.user.create({
      data: { username, role: 'VIEWER', passwordHash: 'disabled' },
      select: { id:true, username:true, role:true, sessionVersion:true },
    });
    return { token:app.jwt.sign(user) };
  }
  const viewer = await login('first');
  const other = await login('second');
  const room = await prisma.room.create({data:{name:'Room', width:5, depth:5, height:3}});
  const model = await prisma.assetModel.create({data:{name:'Server', type:'SERVER', heightU:1}});
  const add = (name:string, zabbixHostId?:string) => prisma.device.create({
    data:{name, roomId:room.id, assetModelId:model.id, zabbixHostId},
  });
  const demo = await add('Sample', 'demo:storage-b');
  const node = await add('Node', '42,43');
  const spare = await add('Spare');
  await prisma.zabbixStatusCache.create({data:{hostId:'demo:storage-b', status:'OK', metrics:'{}'}});
  const dashboard = (cookies = viewer, etag?:string) => app.inject({
    url:'/api/rooms?view=dashboard', cookies, headers:etag ? {'if-none-match':etag} : {},
  });
  const endpoint = '/api/operations/capacity';
  const query = (workspace:string, ids:unknown) => endpoint + '?' + new URLSearchParams({workspace, ids:JSON.stringify(ids)});
  const get = (workspace:string, ids:unknown, cookies = viewer) => app.inject({url:query(workspace, ids), cookies});
  const header = 'x-twin-workspace';
  const initial = await dashboard();
  const offline = String(initial.headers[header]);
  assert.match(offline,/^[a-f0-9]{64}$/);
  const reloaded = await dashboard(viewer,initial.headers.etag);
  assert.equal(reloaded.statusCode,304);
  assert.equal(reloaded.headers[header],offline);
  const alternate = String((await dashboard(other,initial.headers.etag)).headers[header]);
  assert.notEqual(alternate,offline);
  assert.equal((await app.inject({url:query(offline,[demo.id])})).statusCode,401);
  assert.equal((await get(offline,[demo.id],other)).statusCode,409);
  assert.equal((await app.inject({url:endpoint+'?ids=invalid&workspace='+offline,cookies:viewer})).statusCode,400);
  for (const ids of [[], [1], [' '], [demo.id,demo.id], ['1','2','3','4'], ['x'.repeat(129)]]) {
    assert.equal((await get(offline,ids)).statusCode,400);
  }
  const sample = await get(offline,[demo.id,spare.id,'deleted']);
  assert.equal(sample.statusCode,200);
  assert.match(String(sample.headers['cache-control']),/no-store/);
  const {workspace, rows} = sample.json();
  assert.equal(workspace,offline);
  assert.deepEqual(rows.map((r:{id:string})=>r.id),[demo.id]);
  const disk = rows[0].forecasts.find((f:{metric:string})=>f.metric==='disk');
  assert.equal(disk.criticalHours,0);
  assert.deepEqual(Object.keys(disk).sort(),['criticalHours','current','metric','quality']);

  const first = { url:'https://first.example.invalid/api', token:randomBytes(16).toString('hex'), web:true as const };
  const second = { ...first, url:'https://second.example.invalid/api' };
  const metrics = JSON.stringify({
    interfaceAliasScope:interfaceSourceScope(first), cpu:92,
    sources:{cpu:{key:'cpu.load',mode:'raw',units:'%'}},
  });
  await prisma.zabbixStatusCache.createMany({data:['42','43','44'].map(hostId => ({hostId,status:'OK',metrics}))});
  const reads:string[] = [];
  let duringRead = async () => {};
  t.mock.method(ZabbixClient.prototype, 'history', async (host:string) => {
    reads.push(host);
    await duringRead();
    return {points:[[Math.floor(Date.now()/1000),96]]};
  });
  app.monitoring.set(first);
  const site = String((await dashboard()).headers[header]);
  assert.notEqual(site,offline);
  assert.equal((await get(offline,[node.id])).statusCode,409);
  const result = await get(site,[node.id]);
  assert.equal(result.statusCode,200);
  assert.equal(result.json().rows[0].binding,'42,43');
  assert.equal(result.json().rows[0].forecasts[0].current,96);
  assert.deepEqual(reads,['42']);
  duringRead = async () => { app.monitoring.set(second); };
  assert.equal((await get(site,[node.id])).statusCode,409);
  const switched = String((await dashboard()).headers[header]);
  const missing = await get(switched,[node.id]);
  assert.equal(missing.json().rows[0].forecasts[0].quality,'missing');
  assert.deepEqual(reads,['42','42']);
  app.monitoring.set(first);
  await t.test('three stalled histories finish within 21 seconds of virtual time', async clock => {
    const secondNode = await add('Other', '43');
    const thirdNode = await add('Third', '44');
    clock.mock.timers.enable({apis:['setTimeout']});
    let elapsed = 0;
    duringRead = () => new Promise<void>(() => {
      queueMicrotask(() => {
        elapsed += 7000;
        clock.mock.timers.tick(7000);
      });
    });
    const stalled = await get(site,[node.id,secondNode.id,thirdNode.id]);
    assert.equal(stalled.statusCode,200);
    assert.equal(elapsed,21000);
    const {rows} = stalled.json();
    assert.equal(rows.length,3);
    for (const row of rows) {
      assert.equal(row.forecasts[0].quality,'unavailable');
      assert.equal(row.forecasts[0].criticalHours,null);
    }
  });
  duringRead = async () => { await prisma.device.update({where:{id:node.id},data:{zabbixHostId:'43'}}); };
  assert.equal((await get(site,[node.id])).statusCode,409);

  app.monitoring.set();
  for (let i=0;i<8;i++) assert.equal((await get(alternate,[spare.id],other)).statusCode,200);
  const limited = await get(alternate,[spare.id],other);
  assert.equal(limited.statusCode,429);
  assert.ok(Number(limited.headers['retry-after'])>0);
  assert.equal((await get(offline,[spare.id])).statusCode,200);
});

import { randomBytes } from 'node:crypto';
const fixturePassword = randomBytes(24).toString('hex');
process.env.FIXTURE_PASSWORD = fixturePassword;
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'file:./assets.test.db';
import { test } from 'node:test';
import assert from 'node:assert';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import { prisma, resetPrismaClient } from '../prisma.js';

async function loginAs(app: any, username: string) {
  const loginRes = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { username, password: fixturePassword }
  });
  const cookies = loginRes.headers['set-cookie'];
  const cookieHeader = Array.isArray(cookies) ? cookies[0] : cookies;
  return cookieHeader ? cookieHeader.split(';')[0] : '';
}

test('Asset REST APIs', async (t) => {
  let app: any;

  t.before(async () => {
    try {
      fs.closeSync(fs.openSync(process.env.DATABASE_URL!.slice(7), 'a'));
      execSync('npx prisma db push --force-reset --accept-data-loss', {
        env: { ...process.env, DATABASE_URL: 'file:./assets.test.db' },
        stdio: 'pipe'
      });
      execSync('node --import tsx prisma/seed.ts', {
        env: { ...process.env, DATABASE_URL: 'file:./assets.test.db' },
        stdio: 'pipe'
      });
      await resetPrismaClient();
      const { buildApp } = await import('../app.js');
      app = await buildApp();
    } catch (err: any) {
      console.error('Test database setup failed:', err.stdout?.toString() || err.message);
      throw err;
    }
  });

  t.after(async () => {
    if (app) await app.close();
    await resetPrismaClient();
    try {
      if (fs.existsSync('assets.test.db')) fs.unlinkSync('assets.test.db');
      if (fs.existsSync('assets.test.db-journal')) fs.unlinkSync('assets.test.db-journal');
    } catch {}
  });

  let adminCookie = '';
  let viewerCookie = '';

  t.beforeEach(async () => {
    adminCookie = await loginAs(app, 'admin');
    viewerCookie = await loginAs(app, 'viewer');
  });

  await t.test('Dashboard polls reuse layout, respect 304 and still expose the legacy rooms array', async () => {
    const read = (query = '', etag = '') => app.inject({ url: '/api/rooms' + query,
      headers: { cookie: viewerCookie, ...(etag ? { 'if-none-match': etag } : {}) } });
    const old = (await read()).json();
    assert.ok(Array.isArray(old));
    const result = await read('?view=dashboard');
    const first = result.json();
    assert.ok(first.layoutVersion);
    assert.deepEqual(first.rooms.map((room: any) => room.id), old.map(room => room.id));
    const delta = (await read('?view=dashboard&layout=' + first.layoutVersion)).json();
    assert.equal(delta.rooms, undefined);
    assert.ok(Array.isArray(delta.telemetry));
    assert.equal((await read('?view=dashboard', result.headers.etag)).statusCode, 304);
    assert.equal((await read('', result.headers.etag)).statusCode, 200);

    const poll = (etag: string) => read('?view=dashboard&layout=' + first.layoutVersion, etag);
    const unchanged = await poll(`"older,version", ${result.headers.etag.slice(2)}`);
    assert.equal(unchanged.statusCode, 304, `Unchanged poll sent ${unchanged.rawPayload.length} bytes`);
    assert.equal(unchanged.body, '');
    assert.equal(unchanged.headers.etag, result.headers.etag);
    assert.equal((await poll('*')).statusCode, 304);
    const device = first.telemetry[0];
    const selected = await read('?view=dashboard&detail=' + device.id, result.headers.etag);
    assert.equal(selected.json().telemetry[0].metrics.summaryOnly, false);
    assert.equal((await poll(selected.headers.etag)).json().telemetry[0].metrics.summaryOnly, true);

    const key = 'contractReminderDays';
    await prisma.appSetting.create({ data: { key, value: '7' } });
    try {
      const changed = await poll(result.headers.etag);
      assert.equal(changed.statusCode, 200);
      assert.equal(changed.headers['x-contract-reminder-days'], '7');
      assert.equal(changed.json().rooms, undefined);
      const reload = await read('?view=dashboard');
      assert.equal(reload.headers['x-contract-reminder-days'], '7');
      assert.deepEqual(reload.json(), first);
    } finally {
      await prisma.appSetting.delete({ where: { key } });
    }
  });

  await t.test('Undo restores the original rack, device and wire exactly once, scoped to its administrator', async () => {
    const room = await prisma.room.create({ data: { name: 'Recovery', width: 6, depth: 4, height: 3 } });
    const rack = await prisma.rack.create({ data: { name: 'R1', roomId: room.id, x: 1, y: 1, heightU: 42 } });
    const model = await prisma.assetModel.create({ data: { name: 'Restore test', heightU: 1, type: 'SERVER' } });
    const src = await prisma.device.create({ data: { rackId: rack.id, uPosition: 1, assetModelId: model.id, name: 'Unit', notes: 'Keep me' } });
    const dst = await prisma.device.create({ data: { roomId: room.id, assetModelId: model.id, name: 'Peer' } });
    const wire = await prisma.deviceConnection.create({ data: { sourceDeviceId: src.id, sourcePort: 'A', targetDeviceId: dst.id, targetPort: 'B' } });
    const remove = () => app.inject({ method: 'DELETE', url: '/api/racks/' + rack.id,
      headers: { cookie: adminCookie, 'x-asset-history': 'capture' } });
    const undo = (token: string, cookie = adminCookie) => app.inject({ method: 'POST', url: '/api/assets/restore',
      headers: { cookie }, payload: { token } });
    try {
      const token = (await remove()).json().undoToken;
      assert.ok(token);
      assert.equal((await undo(token, viewerCookie)).statusCode, 403);
      assert.equal((await undo(token)).statusCode, 200);
      assert.equal((await undo(token)).statusCode, 409);
      const list = await app.inject({ url: '/api/rooms', headers: { cookie: viewerCookie } });
      const unit = list.json().find((r: any) => r.id === room.id).racks[0].devices[0];
      assert.equal(unit.id, src.id);
      assert.equal(unit.notes, 'Keep me');
      const links = await app.inject({ url: '/api/device-connections', headers: { cookie: adminCookie } });
      assert.ok(links.json().some((link: any) => link.id === wire.id));
      const stale = (await remove()).json().undoToken;
      await prisma.device.update({ where: { id: dst.id }, data: { name: 'New edit' } });
      assert.equal((await undo(stale)).statusCode, 409);
    } finally {
      await prisma.room.delete({ where: { id: room.id } });
      await prisma.assetModel.delete({ where: { id: model.id } });
    }
  });

  await t.test('Full cable graph validators ignore unrelated writes but reflect authoritatively changed connections', async () => {
    const room = await prisma.room.create({ data: { name: 'Cable graph', width: 5, depth: 5, height: 3 } });
    const model = await prisma.assetModel.create({ data: { name: 'Cable graph', heightU: 1, type: 'SERVER' } });
    const src = await prisma.device.create({ data: { roomId: room.id, assetModelId: model.id, name: 'Source' } });
    const dst = await prisma.device.create({ data: { roomId: room.id, assetModelId: model.id, name: 'Destination' } });
    const url = '/api/device-connections';
    const get = (etag?: string, query = '', cookie = viewerCookie) => app.inject({ url: url + query,
      headers: { cookie, ...(etag ? { 'if-none-match': etag } : {}) } });
    const initial = await get();
    const dashboard = (etag?: string) => app.inject({ url: '/api/rooms?view=dashboard',
      headers: { cookie: viewerCookie, ...(etag ? { 'if-none-match': etag } : {}) } });
    const beforeWire = await dashboard();
    const etag = initial.headers.etag;
    assert.equal(initial.statusCode, 200);
    assert.match(etag, /^W\/"links-/);
    assert.equal((await get(etag, '', '')).statusCode, 401);
    const unchanged = await get(`"another,tag", ${etag.slice(2)}`);
    assert.equal(unchanged.statusCode, 304);
    assert.equal(unchanged.body, '');
    assert.equal((await get('*')).statusCode, 304);
    assert.equal((await get(etag, `?sourceDeviceId=${src.id}`)).statusCode, 200);
    const wire = await prisma.deviceConnection.create({ data: { sourceDeviceId: src.id, targetDeviceId: dst.id,
      sourcePort: 'Port 1', targetPort: 'Port 2' } });
    const added = await get(etag);
    assert.equal((await dashboard(beforeWire.headers.etag)).statusCode, 200,
      'a cable-only change must signal dashboards to reload the connection graph');
    assert.equal(added.statusCode, 200);
    assert.ok(added.json().some((c: any) => c.id === wire.id));
    assert.deepEqual((await get(undefined, `?sourceDeviceId=${src.id}`)).json(), added.json().filter((c: any) => c.sourceDeviceId === src.id));
    await prisma.zabbixStatusCache.create({ data: { hostId: 'unrelated-graph-host', status: 'OK', metrics: '{}' } });
    assert.equal((await get(added.headers.etag)).statusCode, 304);
    await prisma.room.update({ where: { id: room.id }, data: { name: 'Unrelated room rename' } });
    assert.equal((await get(added.headers.etag)).statusCode, 304);
    await prisma.device.update({ where: { id: dst.id }, data: { name: 'Current destination name' } });
    const renamed = await get(added.headers.etag);
    assert.equal(renamed.statusCode, 200);
    assert.equal(renamed.json().find((c: any) => c.id === wire.id)?.targetDevice.name, 'Current destination name');
    await prisma.deviceConnection.delete({ where: { id: wire.id } });
    const removed = await get(renamed.headers.etag);
    assert.equal(removed.statusCode, 200);
    assert.equal(removed.body, initial.body);
    assert.equal(removed.headers.etag, etag);
    await prisma.room.delete({ where: { id: room.id } });
  });

  await t.test('Room snacks are shared, collision checked, versioned and admin-only', async () => {
    const room=await prisma.room.create({data:{name:'Snack test',width:4,depth:4,height:3}});
    const rack=await prisma.rack.create({data:{roomId:room.id,name:'Test rack',x:2,y:2,rotation:45}});
    const model=await prisma.assetModel.create({data:{name:'Test snack 2U',heightU:2,type:'SERVER'}});
    for(const uPosition of [1,4]) await prisma.device.create({data:{
      rackId:rack.id,assetModelId:model.id,uPosition,name:'Test server '+uPosition
    }});
    const place=(cookie:string,body:object)=>app.inject({method:'PUT',url:'/api/rooms/'+room.id+'/snacks',headers:{cookie},payload:body});
    const pose={x:2,y:2,z:2.192,rotation:45};
    const request={revision:'',pose};
    assert.equal((await place(viewerCookie,request)).statusCode,403);
    assert.equal((await place(adminCookie,{...request,pose:{...pose,z:0}})).statusCode,409);
    assert.equal((await place(adminCookie,{...request,pose:{...pose,z:2.9}})).statusCode,409);
    assert.equal((await place(adminCookie,{...request,pose:{...pose,x:.01}})).statusCode,409);
    const result=await place(adminCookie,request);
    assert.equal(result.statusCode,200);
    const {revision,items}=result.json();
    const backup=await app.inject({url:'/api/export/json',headers:{cookie:adminCookie}});
    assert.deepEqual(backup.json().rooms.find((r:any)=>r.id===room.id).snacks,items);
    const list=await app.inject({url:'/api/rooms',headers:{cookie:viewerCookie}});
    assert.deepEqual(list.json().find((r:any)=>r.id===room.id).snacks, result.json());
    assert.equal((await place(adminCookie,{...request,pose:{...pose,x:1}})).statusCode,409);
    assert.equal((await place(adminCookie,{revision,pose})).statusCode,409);
    const id=items[0].id;
    const moved=await place(adminCookie,{revision,id,pose:{...pose,x:.5,y:.5,z:0}});
    assert.equal(moved.statusCode,200);
    const remove=await place(adminCookie,{revision:moved.json().revision,id,pose:null});
    assert.deepEqual(remove.json().items,[]);
    const empty=remove.json().revision;
    for(const z of [.003,.053,.097,.153,.203]){
      const denied=await place(adminCookie,{revision:empty,pose:{...pose,flat:true,z}});
      assert.equal(denied.statusCode,409);
    }
    const flat={...pose,flat:true,z:.103};
    const slot=await place(adminCookie,{revision:empty,pose:flat});
    assert.equal(slot.statusCode,200);
    assert.equal(slot.json().items[0].flat,true);
    assert.ok(Math.abs(slot.json().items[0].z-.1)<1e-6);
    assert.equal((await place(adminCookie,{revision:slot.json().revision,pose:flat})).statusCode,409);
    const snapshot=await app.inject({url:'/api/export/json',headers:{cookie:adminCookie}});
    assert.equal(snapshot.json().rooms.find((r:any)=>r.id===room.id).snacks[0].flat,true);
    const extra=await place(adminCookie,{revision:slot.json().revision,pose:{x:.8,y:.8,z:1,rotation:0,q:[0,0,0,1]}});
    assert.equal(extra.statusCode,200);
    assert.equal(extra.json().items[1].z,0);
    const one=await prisma.assetModel.create({data:{name:'Snack replacement',type:'SERVER',heightU:1}});
    const add=(data:object)=>app.inject({method:'POST',url:'/api/devices',headers:{cookie:adminCookie},
      payload:{assetModelId:one.id,name:'Fill slot',...data}});
    const persisted=async()=>JSON.parse((await prisma.appSetting.findUniqueOrThrow({where:{key:'room.snacks.'+room.id}})).value);
    assert.equal((await add({rackId:rack.id,uPosition:1})).statusCode,400);
    assert.equal((await persisted()).items.length,2);
    const created=await add({rackId:rack.id,uPosition:3});
    assert.equal(created.statusCode,201);
    const history = (cookie:string)=>app.inject({url:'/api/admin/devices/'+created.json().id+'/history',headers:{cookie}});
    assert.equal((await history(viewerCookie)).statusCode,403);
    assert.equal((await history(adminCookie)).json()[0].action,'device.create');
    const contract=await app.inject({method:'PATCH',url:'/api/devices/'+created.json().id+'/contract',
      headers:{cookie:adminCookie},payload:{contractEndDate:'2030-01-01',contractNotes:'omitted note'}});
    assert.equal(contract.statusCode,200);
    const log=(await history(adminCookie)).json();
    assert.equal(log[0].action,'device.contract');
    assert.ok(log[0].detail.includes('2030-01-01'));
    assert.ok(!log[0].detail.includes('omitted note'));
    assert.deepEqual((await persisted()).items,[extra.json().items[1]]);
    assert.equal((await place(adminCookie,{revision:extra.json().revision,pose:flat})).statusCode,409);
    assert.equal((await app.inject({method:'DELETE',url:'/api/devices/'+created.json().id,headers:{cookie:adminCookie}})).statusCode,200);
    assert.equal((await persisted()).items.length,1);
    assert.equal((await add({roomId:room.id,x:.8,y:.8})).statusCode,201);
    assert.equal((await persisted()).items.length,0);
    await app.inject({method:'DELETE',url:'/api/rooms/'+room.id,headers:{cookie:adminCookie}});
    assert.equal(await prisma.appSetting.findUnique({where:{key:'room.snacks.'+room.id}}),null);
    await prisma.assetModel.delete({where:{id:model.id}});
    await prisma.assetModel.delete({where:{id:one.id}});
  });

  await t.test('Inventory joins only current host bindings, preserving demo refresh and batched hosts', async () => {
    const room = await prisma.room.create({data:{name:'Cache fixture',width:6,depth:4,height:3}});
    const model = await prisma.assetModel.findFirstOrThrow();
    const rack = await prisma.rack.create({data:{roomId:room.id,name:'Cache rack',x:2,y:2}});
    const ids = Array.from({length:504}, (_, i) => String(71000 + i));
    const last = ids.at(-1)!;
    const asset = await prisma.device.create({
      data:{name:'Cache fixture server',rackId:rack.id,assetModelId:model.id,uPosition:1,
        zabbixHostId:ids[0]+'，'+ids.slice(1).join(',')},
    });
    const demoId = 'demo:cache-fixture';
    const cacheIds = [ids[0], last, demoId];
    const originalNow = Date.now;
    let now = originalNow();
    try {
      await prisma.zabbixStatusCache.createMany({ data: [
        {hostId:ids[0],status:'OK',metrics:'{"cpu":12}'},
        {hostId:last,status:'WARNING',metrics:'{"cpu":42}'},
        {hostId:demoId,status:'OK',metrics:'{}'},
      ] });
      const get = (url:string, etag?:string) => app.inject({url,headers:{
        cookie:viewerCookie, ...(etag ? {'if-none-match':etag} : {}),
      }});
      for (const [url, devices] of [
        ['/api/rooms', (rows:any[]) => rows.flatMap(r => r.racks.flatMap((k:any) => k.devices))],
        ['/api/racks', (rows:any[]) => rows.flatMap(r => r.devices)],
        ['/api/devices', (rows:any[]) => rows],
      ] as const) {
        const response = await get(url);
        assert.equal(response.statusCode,200,response.body);
        const row=devices(response.json()).find((d:any)=>d.id===asset.id);
        assert.equal(row.status,'WARNING');
        assert.deepEqual(row.metrics.linkedHosts.map((h:any)=>h.hostId),ids);
        assert.equal(row.metrics.linkedHosts[1].status,'UNKNOWN');
        assert.equal(row.metrics.linkedHosts.at(-1).metrics.cpu,42);
      }
      Date.now = () => now;
      const cached = await get('/api/rooms');
      now += 31000;
      assert.equal((await get('/api/rooms',cached.headers.etag)).statusCode,304,
        'an unbound demo cache should not invalidate the room every 30 seconds');
      await prisma.device.update({where:{id:asset.id},data:{zabbixHostId:demoId}});
      const withDemo = await get('/api/rooms',cached.headers.etag);
      assert.equal(withDemo.statusCode,200);
      assert.equal((await get('/api/rooms',withDemo.headers.etag)).statusCode,304);
      now += 31000;
      assert.equal((await get('/api/rooms',withDemo.headers.etag)).statusCode,200,
        'a current demo binding must keep refreshing');
    } finally {
      Date.now = originalNow;
      await prisma.zabbixStatusCache.deleteMany({where:{hostId:{in:cacheIds}}});
      await prisma.room.delete({where:{id:room.id}});
    }
  });

  await t.test('History returns 50 exact matches over candidate pages and skips legacy entries', async () => {
    const id='audit-fixture-a';
    const occurredAt=new Date('2030-01-01T12:00:00Z');
    const prefix={category:'assets',action:'device.update',occurredAt};
    const valid=Array.from({length:55}, (_,i)=>({...prefix,detail:JSON.stringify({
      ids:[id], text:'Change '+i,
    })}));
    const unrelated=Array.from({length:72}, ()=>({...prefix,detail:JSON.stringify({
      ids:['audit-fixture-b'], historicalReference:id, text:'Other device',
    })}));
    const legacy={...prefix,detail:'Legacy entry for '+JSON.stringify(id)};
    try {
      await prisma.systemLog.createMany({data:[...valid,...unrelated,legacy]});
      const res=await app.inject({url:'/api/admin/devices/'+id+'/history', headers:{cookie:adminCookie}});
      assert.equal(res.statusCode,200,res.body);
      const events=res.json();
      assert.equal(events.length,50);
      assert.deepEqual(events.map((e:any)=>e.detail),Array.from({length:50},(_,i)=>'Change '+(54-i)));
      assert.ok(events.every((e:any)=>!e.detail.includes('historicalReference')));
    } finally {
      await prisma.systemLog.deleteMany({where:{occurredAt, action:prefix.action}});
    }
  });

  await t.test('Host aliases are admin-only, scoped to a directory and reversible without rebinding', async context => {
    const { ZabbixClient } = await import('../services/zabbix.js');
    const hostId = '87102';
    const original = { hostid: hostId, host: 'node.example.invalid', name: 'Compute' };
    context.mock.method(ZabbixClient.prototype, 'directory', async () => [original]);
    context.mock.method(ZabbixClient.prototype, 'fetchHosts', async () => [original]);
    const site = { url: 'https://a.example.invalid/api_jsonrpc.php', token: 'sample', web: true };
    const directory = async () => (await app.inject({ url: '/api/zabbix/hosts', headers: { cookie: adminCookie } })).json();
    app.monitoring.set(site);
    try {
      const { scope } = await directory();
      const set = (alias: string, cookie = adminCookie, id = hostId) => app.inject({
        method: 'PUT', url: '/api/admin/zabbix/host-alias', headers: { cookie }, payload: { hostId: id, alias, scope }
      });
      assert.equal((await set('Restricted', viewerCookie)).statusCode, 403);
      assert.equal((await set(' ', adminCookie)).statusCode, 400);
      assert.equal((await set('x'.repeat(81))).statusCode, 400);
      assert.equal((await set('other', adminCookie, '719')).statusCode, 404);
      assert.equal((await set('業務主機')).statusCode, 200);
      assert.deepEqual((await directory()).hosts, [{ ...original, alias: '業務主機' }]);
      app.monitoring.set({ ...site, url: 'https://b.example.invalid/api_jsonrpc.php' });
      assert.equal((await set('Wrong site')).statusCode, 409);
      assert.deepEqual((await directory()).hosts, [original]);
      app.monitoring.set(site);
      assert.equal((await set('')).statusCode, 200);
      assert.deepEqual((await directory()).hosts, [original]);
    } finally {
      app.monitoring.set(undefined);
    }
  });

  await t.test('Disk and network aliases are local, validated and scoped by device, Zabbix source and counter identity', async () => {
    const { interfaceSourceScope } = await import('../services/zabbixConnection.js');
    const { parseZabbixItemsToMetrics } = await import('../utils/parseZabbixMetrics.js');
    const { aliasPrefix } = await import('../services/interfaceAliases.js');
    const model = await prisma.assetModel.create({data:{name:'Switch alias fixture',type:'SWITCH',heightU:1}});
    const room = await prisma.room.create({data:{name:'Alias lab',width:8,depth:5,height:3}});
    const rack = await prisma.rack.create({data:{roomId:room.id,name:'Alias rack',x:3,y:2}});
    const host='70061';
    const demo='demo:switch-a';
    const bind=host+','+demo;
    const one=await prisma.device.create({data:{name:'Alias switch A',assetModelId:model.id,rackId:rack.id,uPosition:1,zabbixHostId:bind}});
    const computer=await prisma.assetModel.create({data:{name:'Server alias fixture',type:'SERVER',heightU:1}});
    const two=await prisma.device.create({data:{name:'Alias server B',assetModelId:computer.id,rackId:rack.id,uPosition:2,zabbixHostId:bind}});
    const server=await prisma.device.findFirstOrThrow({where:{id:{notIn:[one.id,two.id]}}});
    const siteA={url:'https://fixture-a.example.invalid/zabbix/api_jsonrpc.php',token:'sample-a',web:true} as const;
    const siteB={url:'https://fixture-b.example.invalid/zabbix/api_jsonrpc.php',token:'sample-b',web:true} as const;
    const rx='net.if.in[ifHCInOctets.8]', tx='net.if.out[ifHCOutOctets.8]';
    const liveCache=(scope:string|undefined, item='5001', label='eth 1/1/8', txValue=true)=>{
      const rows=[
        {key_:rx,itemid:item, name:'Interface '+label+': Bits received',units:'bps',lastvalue:'23'},
        ...(txValue ? [{key_:tx,itemid:String(Number(item)+1),name:'Interface '+label+': Bits sent',units:'bps',lastvalue:'18'}] : []),
      ];
      const metrics = JSON.stringify({...parseZabbixItemsToMetrics(rows),interfaceAliasScope:scope});
      return prisma.zabbixStatusCache.upsert({where:{hostId:host},create:{hostId:host,status:'OK',metrics},update:{metrics}});
    };
    const url=(id:string)=>'/api/devices/'+id+'/interface-aliases';
    const get=(id=one.id, source=host, cookie=viewerCookie)=>app.inject({url:url(id)+'?hostId='+source,headers:{cookie}});
    const set=(identity:string, alias:unknown, options:{id?:string; host?:string; key?:string; cookie?:string}={})=>
      app.inject({method:'PATCH',url:url(options.id??one.id),headers:{cookie:options.cookie??adminCookie},
        payload:{hostId:options.host??host,key:options.key??rx,identity,alias}});
    const backup=async()=> (await app.inject({url:'/api/export/json',headers:{cookie:adminCookie}})).json();
    try {
      app.monitoring.set(siteA);
      await liveCache(undefined);
      assert.deepEqual((await get()).json(),{aliases:{},interfaceIds:{},editable:false});
      const original=await liveCache(interfaceSourceScope(siteA));
      const initial=await get();
      assert.equal(initial.statusCode,200);
      const key=initial.json().interfaceIds[rx];
      assert.match(key,/^[a-zA-Z0-9_-]{43}$/);
      assert.equal(initial.json().interfaceIds[tx],key);
      assert.equal((await set(key,'Blocked',{cookie:viewerCookie})).statusCode,403);
      assert.equal((await set(key,'x'.repeat(49))).statusCode,400);
      assert.equal((await set(key,'line\nbreak')).statusCode,400);
      assert.equal((await set(key,'Server',{id:server.id})).statusCode,404);
      assert.equal((await set(key,'Unknown',{host:'70062'})).statusCode,404);
      assert.equal((await set(key,'Other device',{id:two.id})).statusCode,409);
      const saved=await set(key,'  核心上聯  ',{key:tx});
      assert.equal(saved.statusCode,200,saved.body);
      assert.deepEqual(saved.json().aliases,{[rx]:'核心上聯',[tx]:'核心上聯'});
      assert.deepEqual((await get()).json().aliases,saved.json().aliases);
      assert.deepEqual((await get(two.id)).json().aliases,{});
      assert.equal((await prisma.zabbixStatusCache.findUniqueOrThrow({where:{hostId:host}})).metrics,original.metrics);

      await liveCache(interfaceSourceScope(siteA),'5001','new original label',false);
      assert.deepEqual((await get()).json().aliases,{[rx]:'核心上聯'});
      await liveCache(interfaceSourceScope(siteA),'5001','new original label');
      assert.equal((await get()).json().interfaceIds[rx],key);
      app.monitoring.set(siteB);
      assert.deepEqual((await get()).json(),{aliases:{},interfaceIds:{},editable:false});
      assert.equal((await set(key,'Wrong site')).statusCode,409);
      await liveCache(interfaceSourceScope(siteB));
      assert.deepEqual((await get()).json().aliases,{});
      assert.notEqual((await get()).json().interfaceIds[rx],key);
      app.monitoring.set(siteA);
      await liveCache(interfaceSourceScope(siteA),'5011');
      assert.deepEqual((await get()).json().aliases,{});
      assert.equal((await set(key,'Rediscovered port')).statusCode,409);
      await liveCache(interfaceSourceScope(siteA));
      assert.equal((await get()).json().aliases[tx],'核心上聯');

      const demoMetric='net.if.in[eth0]';
      await prisma.zabbixStatusCache.create({data:{hostId:demo,status:'OK',metrics:'{}'}});
      const sample=await get(one.id,demo);
      assert.equal(sample.json().editable,true);
      const demoSaved=await set(sample.json().interfaceIds[demoMetric],'示範上聯',{host:demo,key:demoMetric});
      assert.equal(demoSaved.statusCode,200,demoSaved.body);
      assert.equal(demoSaved.json().aliases[demoMetric],'示範上聯');

      const { hostSummary } = await import('../services/hostSummary.js');
      const disk = 'vfs.fs.size[/data,pused]';
      const custom = 'custom.capacity';
      const network = 'custom.traffic';
      async function serverCache(itemid: string) {
        const rows = [
          { key_: disk, itemid, lastvalue: '72', units: '%', value_type: '0' },
          { key_: custom, itemid: '8201', lastvalue: '33', units: '%', value_type: '0' },
          { key_: network, itemid: '8202', lastvalue: '100', units: 'bps', value_type: '3' },
        ];
        const data = hostSummary(rows, {cpu:'',memory:'',disk:''}, {
          disk: { key: custom, mode: 'used' }, netIn: { key: network, mode: 'raw' },
        });
        await prisma.zabbixStatusCache.update({where:{hostId:host},data:{
          metrics:JSON.stringify({...data,interfaceAliasScope:interfaceSourceScope(siteA)})}});
      }
      await serverCache('8200');
      const ids = (await get(two.id)).json().interfaceIds;
      for (const metric of [disk, custom, network]) {
        const options = { id:two.id, key:metric };
        assert.match(ids[metric], /^[a-zA-Z0-9_-]{43}$/);
        assert.equal((await set(ids[metric], 'denied', {...options, cookie:viewerCookie})).statusCode,403);
        assert.equal((await set(ids[metric], 'local '+ids[metric].slice(0,4), options)).statusCode,200);
      }
      const names = (await get(two.id)).json().aliases;
      assert.equal(Object.keys(names).length,3);
      assert.deepEqual((await get(one.id)).json().aliases,{});
      await serverCache('8299');
      assert.equal((await get(two.id)).json().aliases[disk],undefined);
      assert.equal((await set(ids[disk], 'stale', {id:two.id,key:disk})).statusCode,409);
      await serverCache('8200');
      const snap=await backup();
      assert.equal(snap.settings.filter((setting:any)=>setting.key.startsWith(aliasPrefix)).length,3);
      assert.equal((await set(ids[disk], null, {id:two.id,key:disk})).json().aliases[disk],undefined);
      await liveCache(interfaceSourceScope(siteA));
      assert.equal(JSON.stringify(snap).includes(siteA.url),false);
      assert.equal((await set(key,null)).statusCode,200);
      assert.deepEqual((await get()).json().aliases,{});
      const restore=await app.inject({method:'POST',url:'/api/import/json',headers:{cookie:adminCookie},
        payload:{...snap,mode:'replace'}});
      assert.equal(restore.statusCode,200,restore.body);
      assert.equal(restore.json().imported.verified,true);
      assert.equal((await backup()).checksum,snap.checksum);
      assert.equal((await get()).json().aliases[rx],'核心上聯');
      assert.equal((await get(one.id,demo)).json().aliases[demoMetric],'示範上聯');
      await serverCache('8200');
      assert.deepEqual((await get(two.id)).json().aliases,names);

      await prisma.device.update({where:{id:one.id},data:{zabbixHostId:demo}});
      assert.deepEqual((await get()).json(),{aliases:{},interfaceIds:{},editable:false});
      assert.equal((await set(key,null)).statusCode,404);
      const deleted=await app.inject({method:'DELETE',url:'/api/racks/'+rack.id,headers:{cookie:adminCookie}});
      assert.equal(deleted.statusCode,200,deleted.body);
      assert.equal(await prisma.appSetting.count({where:{key:{startsWith:aliasPrefix}}}),0);
    } finally {
      app.monitoring.set(undefined);
      await prisma.appSetting.deleteMany({where:{key:{startsWith:aliasPrefix}}});
      await prisma.zabbixStatusCache.deleteMany({where:{hostId:{in:[host,demo]}}});
      await prisma.room.deleteMany({where:{id:room.id}});
      await prisma.assetModel.deleteMany({where:{id:{in:[model.id,computer.id]}}});
    }
  });

  await t.test('Authentication check - blocks unauthenticated requests', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/rooms'
    });
    assert.strictEqual(res.statusCode, 401);
  });

  await t.test('RBAC - VIEWER can GET but cannot write', async () => {
    // VIEWER can get rooms
    const getRes = await app.inject({
      method: 'GET',
      url: '/api/rooms',
      headers: { cookie: viewerCookie }
    });
    assert.strictEqual(getRes.statusCode, 200);

    // VIEWER is forbidden to create a room
    const postRes = await app.inject({
      method: 'POST',
      url: '/api/rooms',
      headers: { cookie: viewerCookie },
      payload: { name: 'Forbidden Room', width: 10, depth: 10, height: 3 }
    });
    assert.strictEqual(postRes.statusCode, 403);
  });

  await t.test('RBAC - ADMIN can GET and write (Rooms)', async () => {
    // Create room as ADMIN
    const postRes = await app.inject({
      method: 'POST',
      url: '/api/rooms',
      headers: { cookie: adminCookie },
      payload: { name: 'Admin Room', width: 20.5, depth: 15.0, height: 3.5 }
    });
    assert.strictEqual(postRes.statusCode, 201);
    const createdRoom = JSON.parse(postRes.body);
    assert.strictEqual(createdRoom.name, 'Admin Room');
    assert.ok(createdRoom.id);

    // Update room as ADMIN
    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/rooms/${createdRoom.id}`,
      headers: { cookie: adminCookie },
      payload: { name: 'Admin Room Updated' }
    });
    assert.strictEqual(patchRes.statusCode, 200);
    const updatedRoom = JSON.parse(patchRes.body);
    assert.strictEqual(updatedRoom.name, 'Admin Room Updated');

    // GET rooms list
    const getRes = await app.inject({
      method: 'GET',
      url: '/api/rooms',
      headers: { cookie: adminCookie }
    });
    assert.strictEqual(getRes.statusCode, 200);
    const rooms = JSON.parse(getRes.body);
    assert.ok(rooms.some((r: any) => r.id === createdRoom.id));

    // DELETE room as ADMIN
    const deleteRes = await app.inject({
      method: 'DELETE',
      url: `/api/rooms/${createdRoom.id}`,
      headers: { cookie: adminCookie }
    });
    assert.strictEqual(deleteRes.statusCode, 200);
  });

  await t.test('Guide updates reject invalid fields and preserve the previous version', async () => {
    const url = '/api/guide/overrides';
    const save = (cookie: string, overrides: unknown) =>
      app.inject({ method: 'PUT', url, headers: { cookie }, payload: { overrides } });
    const valid = { overview: { titleZh: '指南', pointsEn: ['Search'] } };
    assert.equal((await save(viewerCookie, valid)).statusCode, 403);
    assert.equal((await save(adminCookie, valid)).statusCode, 200);
    assert.equal((await save(adminCookie, { overview: { pointsEn: 'wrong' } })).statusCode, 400);
    const read = await app.inject({ url, headers: { cookie: viewerCookie } });
    assert.deepEqual(read.json().overrides, valid);
  });

  await t.test('Bug reports validate inputs and reserve status changes for admins', async () => {
    const url = '/api/guide/bugs';
    const headers = { cookie: viewerCookie };
    const invalid = await app.inject({ method: 'POST', url, headers, payload: { title: {} } });
    assert.equal(invalid.statusCode, 400);
    const created = await app.inject({ method: 'POST', url, headers, payload: { title: 'Display issue' } });
    assert.equal(created.statusCode, 201);
    assert.equal(created.json().status, 'open');
    const update = (cookie: string, status: string) => app.inject({
      method: 'PATCH', url: url + '/' + created.json().id, headers: { cookie }, payload: { status }
    });
    assert.equal((await update(viewerCookie, 'resolved')).statusCode, 403);
    assert.equal((await update(adminCookie, 'invalid')).statusCode, 400);
    for (const status of ['in_progress', 'resolved', 'closed']) {
      assert.equal((await update(adminCookie, status)).json().status, status);
    }
  });

  await t.test('Only admin can set the contract reminder window returned to every viewer', async () => {
    const save = (cookie: string, days: number) => app.inject({
      method: 'PUT', url: '/api/settings/contract-reminder', headers: { cookie }, payload: { days }
    });
    assert.equal((await save(viewerCookie, 7)).statusCode, 403);
    assert.equal((await save(adminCookie, 15)).statusCode, 400);
    assert.equal((await save(adminCookie, 14)).statusCode, 200);
    const rooms = await app.inject({ url: '/api/rooms', headers: { cookie: viewerCookie } });
    assert.equal(rooms.headers['x-contract-reminder-days'], '14');
  });

  await t.test('Shared inspection order requires admin and a current device list', async () => {
    const save = (cookie: string, ids: string[]) => app.inject({
      method: 'PUT', url: '/api/settings/inspection-order', headers: { cookie }, payload: { ids }
    });
    const rooms = async () => (await app.inject({ method: 'GET', url: '/api/rooms',
      headers: { cookie: viewerCookie } })).json().flatMap((room: any) =>
        [...room.devices, ...room.racks.flatMap((rack: any) => rack.devices)]);
    const ids = (await rooms()).filter((d: any) => d.zabbixHostId).map((d: any) => d.id).reverse();
    assert.ok(ids.length > 0);
    assert.equal((await save(viewerCookie, ids)).statusCode, 403);
    assert.equal((await save(adminCookie, [...ids, ids[0]])).statusCode, 400);
    assert.equal((await save(adminCookie, [...ids, 'removed'])).statusCode, 409);
    assert.equal((await save(adminCookie, ids)).statusCode, 200);
    for (const device of await rooms()) {
      assert.equal(device.inspectionRank, device.zabbixHostId ? ids.indexOf(device.id) : null);
    }
    assert.equal((await save(adminCookie, [])).statusCode, 200);
    assert.ok((await rooms()).every((device: any) => device.inspectionRank === null));
  });

  await t.test('Device Slot Validation - Bounds and Overlap', async () => {
    // 1. Setup a room and rack and asset model first
    const roomRes = await app.inject({
      method: 'POST',
      url: '/api/rooms',
      headers: { cookie: adminCookie },
      payload: { name: 'Datacenter', width: 10, depth: 10, height: 3 }
    });
    const room = JSON.parse(roomRes.body);

    const rackRes = await app.inject({
      method: 'POST',
      url: '/api/racks',
      headers: { cookie: adminCookie },
      payload: { roomId: room.id, name: 'Rack A1', x: 1.0, y: 1.0, heightU: 42 }
    });
    const rack = JSON.parse(rackRes.body);

    const modelRes = await app.inject({
      method: 'POST',
      url: '/api/asset-models',
      headers: { cookie: adminCookie },
      payload: { name: 'SuperServer 2U', type: 'SERVER', heightU: 2 }
    });
    const model2U = JSON.parse(modelRes.body);

    // 2. Valid device placement
    const dev1Res = await app.inject({
      method: 'POST',
      url: '/api/devices',
      headers: { cookie: adminCookie },
      payload: { rackId: rack.id, assetModelId: model2U.id, name: 'Server 1', uPosition: 10 }
    });
    assert.strictEqual(dev1Res.statusCode, 201);
    const dev1 = JSON.parse(dev1Res.body);

    // Resizes must roll back before an existing placement becomes invalid.
    for (const [url, heightU] of [
      [`/api/racks/${rack.id}`, 10], [`/api/asset-models/${model2U.id}`, 34],
    ] as const) {
      const rejected = await app.inject({
        method: 'PATCH', url, headers: { cookie: adminCookie }, payload: { heightU },
      });
      assert.strictEqual(rejected.statusCode, 400);
      assert.match(rejected.json().error, /out of bounds/);
    }
    const snapshot = await app.inject({ method: 'GET', url: '/api/rooms', headers: { cookie: adminCookie } });
    const savedRack = snapshot.json().find((r: any) => r.id === room.id).racks[0];
    assert.equal(savedRack.heightU, 42);
    assert.equal(savedRack.devices[0].assetModel.heightU, 2);

    // 3. Out of bounds checking (lower bound: uPosition < 1)
    const outRes1 = await app.inject({
      method: 'POST',
      url: '/api/devices',
      headers: { cookie: adminCookie },
      payload: { rackId: rack.id, assetModelId: model2U.id, name: 'Out 1', uPosition: 0 }
    });
    assert.strictEqual(outRes1.statusCode, 400);

    // 4. Out of bounds checking (upper bound: uPosition + heightU - 1 > rack.heightU)
    const outRes2 = await app.inject({
      method: 'POST',
      url: '/api/devices',
      headers: { cookie: adminCookie },
      payload: { rackId: rack.id, assetModelId: model2U.id, name: 'Out 2', uPosition: 42 } // ends at 43
    });
    assert.strictEqual(outRes2.statusCode, 400);

    // 5. Overlap checking (trying to overlap with dev1 which occupies 10 and 11)
    const overlapRes = await app.inject({
      method: 'POST',
      url: '/api/devices',
      headers: { cookie: adminCookie },
      payload: { rackId: rack.id, assetModelId: model2U.id, name: 'Overlap Server', uPosition: 11 } // occupies 11 and 12 (overlaps 11)
    });
    assert.strictEqual(overlapRes.statusCode, 400);
    const body = JSON.parse(overlapRes.body);
    assert.ok(body.error.toLowerCase().includes('overlap'));
  });

  await t.test('Cascade deletes - deleting room deletes child rack and devices', async () => {
    // 1. Setup room, rack, device
    const roomRes = await app.inject({
      method: 'POST',
      url: '/api/rooms',
      headers: { cookie: adminCookie },
      payload: { name: 'Transient Room', width: 5, depth: 5, height: 3 }
    });
    const room = JSON.parse(roomRes.body);

    const rackRes = await app.inject({
      method: 'POST',
      url: '/api/racks',
      headers: { cookie: adminCookie },
      payload: { roomId: room.id, name: 'Rack T1', x: 2.0, y: 2.0, heightU: 42 }
    });
    const rack = JSON.parse(rackRes.body);

    const modelRes = await app.inject({
      method: 'POST',
      url: '/api/asset-models',
      headers: { cookie: adminCookie },
      payload: { name: 'Simple Router', type: 'ROUTER', heightU: 1 }
    });
    const model = JSON.parse(modelRes.body);

    const deviceRes = await app.inject({
      method: 'POST',
      url: '/api/devices',
      headers: { cookie: adminCookie },
      payload: { rackId: rack.id, assetModelId: model.id, name: 'Core Router', uPosition: 1 }
    });
    const device = JSON.parse(deviceRes.body);

    // Verify they exist in DB
    const dbDeviceBefore = await prisma.device.findUnique({ where: { id: device.id } });
    assert.ok(dbDeviceBefore);
    const dbRackBefore = await prisma.rack.findUnique({ where: { id: rack.id } });
    assert.ok(dbRackBefore);

    // Delete room
    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/rooms/${room.id}`,
      headers: { cookie: adminCookie }
    });
    assert.strictEqual(delRes.statusCode, 200);

    // Verify rack and device are deleted (cascade)
    const dbDeviceAfter = await prisma.device.findUnique({ where: { id: device.id } });
    assert.strictEqual(dbDeviceAfter, null);
    const dbRackAfter = await prisma.rack.findUnique({ where: { id: rack.id } });
    assert.strictEqual(dbRackAfter, null);
  });

  await t.test('Error handling - update/delete non-existent record returns 404', async () => {
    // Delete non-existent room
    const delRes = await app.inject({
      method: 'DELETE',
      url: '/api/rooms/non-existent-uuid-12345',
      headers: { cookie: adminCookie }
    });
    assert.strictEqual(delRes.statusCode, 404);

    // Update non-existent room
    const patchRes = await app.inject({
      method: 'PATCH',
      url: '/api/rooms/non-existent-uuid-12345',
      headers: { cookie: adminCookie },
      payload: { name: 'New Name' }
    });
    assert.strictEqual(patchRes.statusCode, 404);
  });

  await t.test('Error handling - invalid payload inputs return 400', async () => {
    // Create a room first
    const roomRes = await app.inject({
      method: 'POST',
      url: '/api/rooms',
      headers: { cookie: adminCookie },
      payload: { name: 'Valid Room', width: 10, depth: 10, height: 3 }
    });
    const room = JSON.parse(roomRes.body);

    // Try posting a rack with invalid rotation 45
    const rackRes1 = await app.inject({
      method: 'POST',
      url: '/api/racks',
      headers: { cookie: adminCookie },
      payload: { roomId: room.id, name: 'Rack X', x: 1, y: 1, rotation: 45 }
    });
    assert.strictEqual(rackRes1.statusCode, 400);

    // Try posting a rack with invalid type for heightU (string instead of integer)
    const rackRes2 = await app.inject({
      method: 'POST',
      url: '/api/racks',
      headers: { cookie: adminCookie },
      payload: { roomId: room.id, name: 'Rack Y', x: 1, y: 1, heightU: 'forty-two' }
    });
    assert.strictEqual(rackRes2.statusCode, 400);
  });

  await t.test('Error handling - unique constraint conflicts return 409', async () => {
    // Create first asset model
    const res1 = await app.inject({
      method: 'POST',
      url: '/api/asset-models',
      headers: { cookie: adminCookie },
      payload: { name: 'UniqueModel1', type: 'SERVER', heightU: 2 }
    });
    assert.strictEqual(res1.statusCode, 201);

    // Try creating duplicate asset model name
    const res2 = await app.inject({
      method: 'POST',
      url: '/api/asset-models',
      headers: { cookie: adminCookie },
      payload: { name: 'UniqueModel1', type: 'ROUTER', heightU: 1 }
    });
    assert.strictEqual(res2.statusCode, 409);
  });

  await t.test('Free-standing devices and structured connections placement APIs', async () => {
    // 1. Create a room
    const roomRes = await app.inject({
      method: 'POST',
      url: '/api/rooms',
      headers: { cookie: adminCookie },
      payload: { name: 'Free Room', width: 10, depth: 10, height: 3 }
    });
    const room = JSON.parse(roomRes.body);

    // 2. Create an asset model with custom ports and sizes
    const modelRes = await app.inject({
      method: 'POST',
      url: '/api/asset-models',
      headers: { cookie: adminCookie },
      payload: {
        name: 'Floor UPS Model',
        type: 'UPS',
        heightU: 20,
        width: 1.2,
        depth: 1.2,
        height: 2.0,
        powerInputs: 2,
        powerOutlets: 12,
        networkPorts: 2
      }
    });
    const model = JSON.parse(modelRes.body);
    assert.strictEqual(model.powerOutlets, 12);
    assert.strictEqual(model.width, 1.2);

    // portLayout: face + rows configuration for 3D port placement
    const layoutPayload = JSON.stringify({
      powerInputs: { face: 'rear', rows: 1 },
      powerOutlets: { face: 'left', rows: 2 },
      networkPorts: { face: 'front', rows: 2 }
    });
    const patchLayoutRes = await app.inject({
      method: 'PATCH',
      url: `/api/asset-models/${model.id}`,
      headers: { cookie: adminCookie },
      payload: { portLayout: layoutPayload }
    });
    assert.strictEqual(patchLayoutRes.statusCode, 200);
    const patchedModel = JSON.parse(patchLayoutRes.body);
    assert.strictEqual(patchedModel.portLayout, layoutPayload);

    // 3. Create a free-standing device on the floor
    const devRes = await app.inject({
      method: 'POST',
      url: '/api/devices',
      headers: { cookie: adminCookie },
      payload: {
        roomId: room.id,
        assetModelId: model.id,
        name: 'Main UPS Floor Device',
        x: 4.5,
        y: 3.2,
        z: 0.1,
        rotation: 90,
        width: 1.3
      }
    });
    assert.strictEqual(devRes.statusCode, 201);
    const dev = JSON.parse(devRes.body);
    assert.strictEqual(dev.rackId, null);
    assert.strictEqual(dev.roomId, room.id);
    assert.strictEqual(dev.x, 4.5);
    assert.strictEqual(dev.width, 1.3);

    // 4. Create another target server device
    const targetDevRes = await app.inject({
      method: 'POST',
      url: '/api/devices',
      headers: { cookie: adminCookie },
      payload: {
        roomId: room.id,
        assetModelId: model.id,
        name: 'Target Floor Server',
        x: 1.5,
        y: 1.2
      }
    });
    const targetDev = JSON.parse(targetDevRes.body);

    // 5. Create structured port connection
    const connRes = await app.inject({
      method: 'POST',
      url: '/api/device-connections',
      headers: { cookie: adminCookie },
      payload: {
        sourceDeviceId: dev.id,
        targetDeviceId: targetDev.id,
        sourcePort: 'Outlet 3',
        targetPort: 'Power Input 1'
      }
    });
    assert.strictEqual(connRes.statusCode, 201);
    const conn = JSON.parse(connRes.body);
    assert.strictEqual(conn.sourcePort, 'Outlet 3');
    assert.strictEqual(conn.targetPort, 'Power Input 1');
    assert.strictEqual(conn.portLabel, 'Outlet 3 ➔ Power Input 1');

    // Duplicate exact connection rejected
    const dupRes = await app.inject({
      method: 'POST',
      url: '/api/device-connections',
      headers: { cookie: adminCookie },
      payload: {
        sourceDeviceId: dev.id,
        targetDeviceId: targetDev.id,
        sourcePort: 'Outlet 3',
        targetPort: 'Power Input 1'
      }
    });
    assert.strictEqual(dupRes.statusCode, 409);

    // Busy port rejected
    const busyRes = await app.inject({
      method: 'POST',
      url: '/api/device-connections',
      headers: { cookie: adminCookie },
      payload: {
        sourceDeviceId: dev.id,
        targetDeviceId: targetDev.id,
        sourcePort: 'Outlet 3',
        targetPort: 'Power Input 2'
      }
    });
    assert.strictEqual(busyRes.statusCode, 409);

    // Incompatible port types rejected
    const badRes = await app.inject({
      method: 'POST',
      url: '/api/device-connections',
      headers: { cookie: adminCookie },
      payload: {
        sourceDeviceId: dev.id,
        targetDeviceId: targetDev.id,
        sourcePort: 'Outlet 1',
        targetPort: 'Outlet 2'
      }
    });
    assert.strictEqual(badRes.statusCode, 400);
  });

  await t.test('PATCH rack A→B then undo-style body with rotation null is accepted', async () => {
    const suffix = Date.now().toString(36);
    const roomRes = await app.inject({
      method: 'POST',
      url: '/api/rooms',
      headers: { cookie: adminCookie },
      payload: { name: `RackMoveRoom-${suffix}`, width: 10, depth: 10, height: 3 }
    });
    assert.strictEqual(roomRes.statusCode, 201, roomRes.body);
    const room = JSON.parse(roomRes.body);
    const rackARes = await app.inject({
      method: 'POST',
      url: '/api/racks',
      headers: { cookie: adminCookie },
      payload: { roomId: room.id, name: `RackA-${suffix}`, x: 1, y: 1, heightU: 42 }
    });
    assert.strictEqual(rackARes.statusCode, 201, rackARes.body);
    const rackBRes = await app.inject({
      method: 'POST',
      url: '/api/racks',
      headers: { cookie: adminCookie },
      payload: { roomId: room.id, name: `RackB-${suffix}`, x: 3, y: 1, heightU: 42 }
    });
    assert.strictEqual(rackBRes.statusCode, 201, rackBRes.body);
    const rackA = JSON.parse(rackARes.body);
    const rackB = JSON.parse(rackBRes.body);
    const modelRes = await app.inject({
      method: 'POST',
      url: '/api/asset-models',
      headers: { cookie: adminCookie },
      payload: { name: `MoveSrv-${suffix}`, type: 'SERVER', heightU: 1 }
    });
    assert.strictEqual(modelRes.statusCode, 201, modelRes.body);
    const model = JSON.parse(modelRes.body);
    const devRes = await app.inject({
      method: 'POST',
      url: '/api/devices',
      headers: { cookie: adminCookie },
      payload: { rackId: rackA.id, assetModelId: model.id, name: `MoveMe-${suffix}`, uPosition: 5 }
    });
    assert.strictEqual(devRes.statusCode, 201, devRes.body);
    const dev = JSON.parse(devRes.body);

    // Move A → B
    const toB = await app.inject({
      method: 'PATCH',
      url: `/api/devices/${dev.id}`,
      headers: { cookie: adminCookie },
      payload: { rackId: rackB.id, uPosition: 5 }
    });
    assert.strictEqual(toB.statusCode, 200, toB.body);
    assert.strictEqual(JSON.parse(toB.body).rackId, rackB.id);

    // Undo-style body that previously failed schema: rotation:null with enum
    const undo = await app.inject({
      method: 'PATCH',
      url: `/api/devices/${dev.id}`,
      headers: { cookie: adminCookie },
      payload: {
        rackId: rackA.id,
        uPosition: 5,
        rotation: null,
        x: null,
        y: null,
        z: null,
      }
    });
    assert.strictEqual(
      undo.statusCode,
      200,
      `undo-style patch should accept rotation:null, got ${undo.statusCode} ${undo.body}`
    );
    assert.strictEqual(JSON.parse(undo.body).rackId, rackA.id);
  });

  await t.test('PATCH /api/devices/:id/notes — viewer and admin can save notes', async () => {
    const roomsRes = await app.inject({
      method: 'GET',
      url: '/api/rooms',
      headers: { cookie: adminCookie },
    });
    assert.strictEqual(roomsRes.statusCode, 200);
    const rooms = JSON.parse(roomsRes.body);
    const device =
      rooms[0]?.racks?.[0]?.devices?.[0]
      || rooms[0]?.devices?.[0];
    assert.ok(device?.id, 'seed should provide a device');

    const asViewer = await app.inject({
      method: 'PATCH',
      url: `/api/devices/${device.id}/notes`,
      headers: { cookie: viewerCookie },
      payload: { notes: 'viewer-note-text' },
    });
    assert.strictEqual(asViewer.statusCode, 200, asViewer.body);
    assert.strictEqual(JSON.parse(asViewer.body).notes, 'viewer-note-text');

    const asAdmin = await app.inject({
      method: 'PATCH',
      url: `/api/devices/${device.id}/notes`,
      headers: { cookie: adminCookie },
      payload: { notes: 'admin-note-text' },
    });
    assert.strictEqual(asAdmin.statusCode, 200, asAdmin.body);
    assert.strictEqual(JSON.parse(asAdmin.body).notes, 'admin-note-text');

    // Full device PATCH still admin-only
    const fullPatchViewer = await app.inject({
      method: 'PATCH',
      url: `/api/devices/${device.id}`,
      headers: { cookie: viewerCookie },
      payload: { notes: 'should-fail' },
    });
    assert.strictEqual(fullPatchViewer.statusCode, 403);
  });

  await t.test('PATCH pinned-metrics + export includes pinnedMetricKeys', async () => {
    const roomsRes = await app.inject({
      method: 'GET',
      url: '/api/rooms',
      headers: { cookie: adminCookie },
    });
    const rooms = JSON.parse(roomsRes.body);
    const device =
      rooms[0]?.racks?.[0]?.devices?.[0]
      || rooms[0]?.devices?.[0];
    assert.ok(device?.id);

    const pinRes = await app.inject({
      method: 'PATCH',
      url: `/api/devices/${device.id}/pinned-metrics`,
      headers: { cookie: viewerCookie },
      payload: { keys: ['system.cpu.util', 'vm.memory.size[pused]'] },
    });
    assert.strictEqual(pinRes.statusCode, 200, pinRes.body);
    const pinBody = JSON.parse(pinRes.body);
    assert.deepStrictEqual(pinBody.pinnedMetricKeys, ['system.cpu.util', 'vm.memory.size[pused]']);

    for (const keys of [['x'.repeat(257)], ['cpu', 'cpu'], Array.from({ length: 41 }, (_, i) => 'metric.' + i)]) {
      const invalid = await app.inject({
        method: 'PATCH', url: '/api/devices/' + device.id + '/pinned-metrics',
        headers: { cookie: viewerCookie }, payload: { keys },
      });
      assert.strictEqual(invalid.statusCode, 400, 'invalid request must not overwrite saved pins');
    }

    const exp = await app.inject({
      method: 'GET',
      url: '/api/export/json',
      headers: { cookie: adminCookie },
    });
    assert.strictEqual(exp.statusCode, 200);
    const snap = JSON.parse(exp.body);
    let foundPins: string[] | null = null;
    for (const room of snap.rooms || []) {
      for (const d of room.devices || []) {
        if (d.id === device.id) foundPins = d.pinnedMetricKeys;
      }
      for (const rk of room.racks || []) {
        for (const d of rk.devices || []) {
          if (d.id === device.id) foundPins = d.pinnedMetricKeys;
        }
      }
    }
    assert.ok(Array.isArray(foundPins));
    assert.deepStrictEqual(foundPins, pinBody.pinnedMetricKeys);
  });
});

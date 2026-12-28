import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import Database from 'better-sqlite3';

const dir = mkdtempSync(join(tmpdir(), 'twin-wiring-'));
const file = join(dir, 'fixture.db');
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'file:' + file;
delete process.env.ZABBIX_URL;
delete process.env.ZABBIX_API_TOKEN;
const {buildApp} = await import('../dist/app.js');
const {prisma,resetPrismaClient} = await import('../dist/prisma.js');
let app, db;
try {
  writeFileSync(file,'',{flag:'wx'});
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js','db','push'], {stdio:'pipe'});
  app = await buildApp();
  const {id,username,role,sessionVersion} = await prisma.user.create({
    data: {username:'bench',passwordHash:'disabled',role:'VIEWER'},
  });
  const cookies = {token:app.jwt.sign({id,username,role,sessionVersion})};
  const room = await prisma.room.create({data:{name:'Lab',width:40,depth:40,height:4}});
  const model = await prisma.assetModel.create({data:{name:'Blade',type:'SERVER',heightU:1,networkPorts:8}});
  db = new Database(file);
  const add = db.prepare('INSERT INTO Device(id,roomId,assetModelId,name,zabbixHostId) VALUES (?,?,?,?,?)');
  const link = db.prepare('INSERT INTO DeviceConnection(id, sourceDeviceId, targetDeviceId, sourcePort, targetPort) VALUES (?,?,?,?,?)');
  const reading = db.prepare('INSERT INTO ZabbixStatusCache(hostId,status,metrics,updatedAt) VALUES (?,?,?,?)');
  db.transaction(() => {
    for (let i=0;i<1000;i++) {
      add.run('d'+i,room.id,model.id,'Node '+i,String(i+1));
      reading.run(String(i+1),'OK','{"cpu":1}',new Date().toISOString());
    }
    for (let i=0;i<1000;i++) {
      link.run('a'+i,'d'+i,'d'+((i+1)%1000),'Port 1','Port 2');
      link.run('b'+i,'d'+i,'d'+((i+9)%1000),'Port 3','Port 4');
    }
  })();
  const delegate = prisma.deviceConnection;
  const find = delegate.findMany.bind(delegate);
  let reads=0;
  delegate.findMany = (...args) => { reads++; return find(...args); };
  let layout, version, etag, links;
  const events = [];
  async function poll(kind) {
    const before = reads;
    const start = performance.now();
    const inventory = await app.inject({url:'/api/rooms?view=dashboard'+(layout?'&layout='+layout:''),cookies});
    assert.equal(inventory.statusCode,200);
    const feed = inventory.json();
    assert.equal(feed.telemetry.length,1000);
    layout = feed.layoutVersion;
    const next = inventory.headers['x-twin-wiring'];
    const check = !next || next !== version;
    version = next;
    const polled = performance.now();
    let bytes=0, status=0;
    if (check) {
      const response = await app.inject({url:'/api/device-connections',cookies,headers:etag?{'if-none-match':etag}:{}});
      status = response.statusCode;
      assert.equal(status,kind==='telemetry'?304:200);
      bytes = response.rawPayload.length;
      if (status === 200) {
        etag = response.headers.etag;
        links = response.json();
      }
    }
    const end = performance.now();
    assert.equal(links.length,2000);
    events.push({kind, check, status, reads:reads-before, bytes,
      graphMs:+(end-polled).toFixed(2), totalMs:+(end-start).toFixed(2)});
  }
  await poll('initial');
  assert.equal(reads,1);
  const tick = db.prepare('UPDATE ZabbixStatusCache SET metrics=?, updatedAt=?');
  const move = db.prepare('UPDATE DeviceConnection SET targetDeviceId=?,targetPort=? WHERE id=?');
  for (let i=0;i<5;i++) {
    tick.run(JSON.stringify({cpu:i+2}),new Date().toISOString());
    await poll('telemetry');
    const target='d'+(20+i);
    move.run(target,'Port 6','a0');
    await poll('rewire');
    assert.equal(links.find(w=>w.id==='a0').targetDeviceId,target);
  }
  db.prepare("UPDATE Device SET name='Renamed' WHERE id='d0'").run();
  await poll('rename');
  assert.equal(links.find(w=>w.id==='a0').sourceDevice.name,'Renamed');
  assert(events.filter(e=>e.kind==='rewire').every(e=>e.check && e.reads===1));
  const telemetry = events.filter(e=>e.kind==='telemetry');
  assert(telemetry.every(e=>e.bytes===0 && e.reads===(version ? 0 : 1)));
  console.log(JSON.stringify({devices:1000,wires:links.length,versioned:!!version,events}));
} finally {
  db?.close();
  await app?.close();
  await resetPrismaClient();
  rmSync(dir,{recursive:true,force:true});
}

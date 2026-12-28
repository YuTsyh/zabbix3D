import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import Database from 'better-sqlite3';
import { resetPrismaClient } from '../prisma.js';
import { rootCauses } from './rootCauses.js';

const now = Date.parse('2026-08-09T08:00:00Z');
const sensor = { id:'server', zabbixHostId:'100,101,102' };
function alarm(name:string, age:number, eventid:string, severity = 4) {
  return { name, severity, clock:now/1000 - age, eventid };
}

test('investigating a device uses only recorded links and fresh in-room active alerts', async t => {
  const dir = await mkdtemp(join(tmpdir(),'diagnosis-'));
  const path = join(dir,'sample.sqlite');
  process.env.DATABASE_URL = 'file:' + path;
  const db = new Database(path);
  t.after(async () => {
    db.close();
    await resetPrismaClient();
    await rm(dir, { recursive:true, force:true });
  });
  db.exec(`
    CREATE TABLE Rack (id TEXT PRIMARY KEY, roomId TEXT);
    INSERT INTO Rack VALUES ('r1','a'), ('r2','b');
    CREATE TABLE Device (id TEXT PRIMARY KEY, roomId TEXT, rackId TEXT, zabbixHostId TEXT);
    INSERT INTO Device VALUES ('server',NULL,'r1','100,101,102'), ('switch',NULL,'r1','200,201'),
      ('supply','a',NULL,'300'), ('consumer','a',NULL,'400'), ('far',NULL,'r2','500');
    CREATE TABLE DeviceConnection (id TEXT PRIMARY KEY, sourceDeviceId TEXT, targetDeviceId TEXT, sourcePort TEXT, targetPort TEXT);
    INSERT INTO DeviceConnection VALUES
      ('1','server','switch','Port 1','Port 4'), ('2','switch','server','Port 5','Port 2'),
      ('3','supply','server','Outlet 1','Power Input 1'), ('4','server','consumer','Outlet 2','Power Input 3'),
      ('5','server','far','Port 3','Port 1');
    CREATE TABLE ZabbixStatusCache (hostId TEXT PRIMARY KEY, status TEXT, metrics TEXT, updatedAt DATETIME);
  `);
  function cache(id:string, problems:unknown[], scope = 'site', age = 0) {
    const data = { interfaceAliasScope:scope, hostName:'internal-label', problems };
    db.prepare('INSERT OR REPLACE INTO ZabbixStatusCache VALUES(?,?,?,?)')
      .run(id, problems.length ? 'CRITICAL' : 'OK', JSON.stringify(data), new Date(now-age).toISOString());
  }
  const diagnose = (device = sensor, scope = 'site') => rootCauses(device,now,30,scope,'a');
  const outage = alarm('Host unreachable', 300, '1');
  const earlier = alarm('Power supply issue', 480, '2');
  cache('100',[outage]);
  cache('101',[alarm('Zabbix agent unavailable',270,'3')]);
  cache('102',[]);
  cache('200',[alarm('Link down',345,'4')]);
  cache('201',[alarm('Link down',420,'5',5)]);
  cache('300',[earlier]);
  cache('400',[earlier]);
  cache('500',[alarm('Link down',420,'6',5)]);

  await t.test('the earlier compatible network and power observations rank above isolated local symptoms', async () => {
    const before = await readFile(path);
    const result = await diagnose();
    assert.equal(result.checked,3);
    assert.equal(result.missing,0);
    assert.equal(result.truncated,false);
    assert.deepEqual(result.candidates.map(item => item.relation), ['network','power','host','vm']);
    assert.equal(result.candidates[0].deviceId,'switch');
    assert.equal(result.candidates[0].slot,1);
    assert.equal(result.candidates[0].category,'network');
    assert.equal(result.candidates[0].startedAt,now-345000);
    assert.equal(result.candidates[0].related,2);
    assert.deepEqual(result.candidates[0].signals,['earlier','coincident','matching','multiple']);
    assert.equal(result.candidates[1].deviceId,'supply');
    assert.equal(result.candidates[3].slot,2);
    assert.doesNotMatch(JSON.stringify(result), /internal-label|eventId|hostId/);
    assert.deepEqual(await readFile(path),before);
  });

  await t.test('a shared event survives missing clocks but repetitions on a single slot count only once', async () => {
    const disk = { ...alarm('Disk space low', 30, '7'), clock:null };
    cache('100',[disk,disk]);
    cache('101',[disk]);
    const result = await diagnose();
    assert.equal(result.candidates.length,2);
    assert.deepEqual(result.candidates[0].signals,['local','shared','matching']);
    assert.equal(result.candidates[1].related,1);
    assert.equal(result.candidates[1].startedAt,null);
    assert.equal(result.candidates[1].category,'storage');
  });

  await t.test('unrelated or out-of-window neighbors do not explain a current alert', async () => {
    cache('100',[outage]);
    cache('101',[]);
    cache('200',[alarm('Memory pressure',345,'9'), alarm('Packet loss',1201,'10')]);
    cache('300',[alarm('Power failure',179,'11')]);
    const result = await diagnose();
    assert.equal(result.candidates.length,1);
    assert.deepEqual(result.candidates[0].signals,['local']);
    assert.equal(result.candidates[0].relation,'host');
  });

  await t.test('insufficient evidence for suppressed, maintenance, low severity, stale and cross-site signals', async () => {
    cache('100',[{...outage,suppressed:true}, {...outage,maintenance:true}, {...outage,severity:1}]);
    cache('101',[outage],'other');
    cache('102',[outage],'site',90001);
    cache('300',[earlier]);
    assert.deepEqual(await diagnose(), {candidates:[],checked:3,missing:1,truncated:false});
    assert.deepEqual(await diagnose(sensor,'offline'), {candidates:[],checked:3,missing:3,truncated:false});
    cache('100',[outage],'site',90000);
    assert.equal((await diagnose()).candidates[0].relation,'power');
  });

  await t.test('a second binding to the same monitored host is not independent evidence', async () => {
    const result = await diagnose({ id:'server', zabbixHostId:'300,300' });
    assert.equal(result.candidates.length,1);
    assert.equal(result.candidates[0].related,0);
    assert.deepEqual(result.candidates[0].signals,['local']);
  });

  await t.test('demo samples are labeled and never correlated with live wiring', async () => {
    cache('demo:unit',[outage],'',3600000);
    const result = await diagnose({ id:'server', zabbixHostId:'demo:unit' });
    assert.equal(result.candidates.length,1);
    assert.equal(result.candidates[0].demo,true);
    assert.equal(result.candidates[0].related,0);
  });

  await t.test('a bounded result advertises omissions', async () => {
    cache('100',Array.from({length:20},(_,i) => alarm('CPU load',i+1,String(i+10))));
    const result = await diagnose();
    assert.equal(result.candidates.length,5);
    assert.equal(result.truncated,true);
  });

  await t.test('missing, damaged and disabled samples never become active evidence', async () => {
    const blocked = JSON.stringify({ interfaceAliasScope:'site', monitoringIssue:'disabled', problems:[outage] });
    db.prepare('UPDATE ZabbixStatusCache SET metrics=? WHERE hostId=?').run(blocked,'100');
    db.prepare('UPDATE ZabbixStatusCache SET metrics=? WHERE hostId=?').run('{','101');
    const unknown = JSON.stringify({ interfaceAliasScope:'site', monitoringIssue:'no_values', problems:[] });
    db.prepare('UPDATE ZabbixStatusCache SET metrics=? WHERE hostId=?').run(unknown,'102');
    const result = await diagnose();
    assert.deepEqual(result, {candidates:[],checked:3,missing:1,truncated:false});
    assert.equal((await diagnose({id:'server',zabbixHostId:'102'})).missing,1);
  });
});

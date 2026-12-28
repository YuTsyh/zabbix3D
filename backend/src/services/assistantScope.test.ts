import {test} from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { ZabbixClient } from './zabbix.js';
import { chooseFocus, type Selection } from './assistantScope.js';
import { eventList } from './assistantEvents.js';

test('scope recognizes event counts and preserves only explicit follow-up targets',()=>{
  for(const value of ['最近五個事件','最新 5 筆告警','last five events','最近五筆','最近十五個事件']) {
    const focus=chooseFocus(value,[]);
    assert.equal(focus.limit,value.includes('十五')?15:5);
  }
  assert.equal(chooseFocus('latest 49 events',[]).limit,20);
  assert.deepEqual(chooseFocus('哪項資源最吃緊？',[]).topics,['cpu','memory','disk']);
  assert.deepEqual(chooseFocus('最近五個事件',[]).topics,['events']);
  assert.deepEqual(chooseFocus('網路流量',[]).topics,['network']);
  const prev=chooseFocus('CPU',['D3']);
  assert.deepEqual(chooseFocus('那記憶體呢？',[],prev).targets,['D3']);
  assert.deepEqual(chooseFocus('那全機房呢？',[],prev).targets,[]);
});

test('Zabbix event list is newest first, deduplicated, scoped to linked hosts, and carries recovery status',async t=>{
  let calls=0;
  let query:any;
  const server=createServer(async(req,res)=>{
    let raw='';
    for await (const part of req) raw+=part;
    calls++;
    query=JSON.parse(raw);
    res.writeHead(200,{'Content-Type':'application/json'});
    const row=(id:string,clock:string)=>({eventid:id,clock,name:'Local alert',severity:'4',
      hosts:[{hostid:'42'}],r_eventid:id==='1'?'0':'99'});
    res.end(JSON.stringify({result:[row('1','100'),row('2','102'),row('2','102'),row('3','101')]}));
  });
  await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
  t.after(()=>{server.close();});
  const address=server.address();
  assert.ok(address && typeof address!=='string');
  const client=new ZabbixClient({url:'http://127.0.0.1:'+address.port, token:'test'});
  assert.deepEqual(await client.recentEvents([],5),[]);
  assert.equal(calls,0);
  const scope:Selection={site:'test',checkSite:()=>{},fingerprint:'x',question:'最近五個事件',focus:chooseFocus('最近五個事件',[]),unmatched:false,
    rows:[{id:'local-id',name:'local',assetModel:{type:'SERVER'},contractEndDate:null,zabbixHostName:null,
      zabbixHostId:'42,43',ref:'D1'}]};
  const out=await eventList(scope,client);
  assert.equal(calls,1);
  assert.equal(query.method,'event.get');
  assert.equal(query.params.limit,5);
  assert.deepEqual(query.params.hostids,['42','43']);
  assert.equal(query.params.value,1);
  assert.deepEqual(query.params.sortfield,['clock','eventid']);
  assert.equal(out.feed,'history');
  assert.deepEqual(out.events.map(e=>e.clock),[102,101,100]);
  assert.deepEqual(out.events.map(e=>e.recovered),[true,true,false]);
  assert.deepEqual(out.devices,[{id:'local-id',ref:'D1'}]);
});

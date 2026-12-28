import { splitHostIds } from '../utils/hostIds.js';
import { enrichDeviceWithStatus } from '../utils/metrics.js';
import { scopedStatusCache } from './linkedStatusCache.js';
import type { Selection } from './assistantScope.js';
import type { ZabbixClient } from './zabbix.js';

type Event = { ref:string; name:string; clock:number; severity:number; recovered?:boolean; demo?:boolean };
type Feed = Pick<ZabbixClient,'recentEvents'>;

// Event titles may include IPs, names or macros. Render them locally only.
export async function eventList(scope:Selection, client?:Feed) {
  const {rows,focus} = scope;
  const hosts = new Map<string,string>();
  for(const row of rows) for(const id of splitHostIds(row.zabbixHostId)) {
    if (/^\d+$/.test(id) && !hosts.has(id))hosts.set(id,row.ref);
  }
  const entries=new Map<string,Event>();
  const onlyActive=/未恢復|未解決|仍在|當前|目前|活躍|active|unresolved|open events/i.test(scope.question);
  let history=false;
  if (!onlyActive && hosts.size && client) {
    try {
      const result = await client.recentEvents([...hosts.keys()],focus.limit);
      for(const item of result) {
        const ref = item.hosts.map((h:{hostid:string})=>hosts.get(h.hostid)).find(Boolean);
        if(!ref)continue;
        entries.set(item.eventid,{ref,clock:Number(item.clock),severity:Number(item.severity),
          name:item.name.slice(0,350),recovered:String(item.r_eventid)!=='0'});
      }
      history=true;
    } catch {
      // Missing event.get permission or a temporary Zabbix outage: clearly label the fallback.
      entries.clear();
    }
  }
  const remaining=history ? rows.filter(row=>splitHostIds(row.zabbixHostId).some(id=>id.startsWith('demo:'))) : rows;
  if(remaining.length) {
    const cache=await scopedStatusCache(remaining,scope.site);
    for(const row of remaining){
      const {metrics}=enrichDeviceWithStatus(row,cache);
      for(const host of metrics.linkedHosts){
        const demo=host.hostId.startsWith('demo:');
        if(history && !demo)continue;
        for(const p of Array.isArray(host.metrics?.problems) ? host.metrics.problems : []){
          if(!p || typeof p.name!=='string' || !Number.isSafeInteger(Number(p.clock)) || Number(p.clock)<=0 ||
              !/^[0-5]$/.test(String(p.severity)))continue;
          const key=String(p.eventid || [host.hostId,p.name,p.clock].join(':'));
          if(!entries.has(key))entries.set(key,{ref:row.ref,name:p.name.slice(0,350),clock:Number(p.clock),
            severity:Number(p.severity),demo});
        }
      }
    }
  }
  const events=[...entries.values()].sort((a,b)=>b.clock-a.clock).slice(0,focus.limit);
  const refs=new Set(events.map(item=>item.ref));
  return { events, feed:history?'history':onlyActive?'active':'cached',
    devices:rows.filter(row=>refs.has(row.ref)).map(({id,ref})=>({id,ref})), total:rows.length };
}

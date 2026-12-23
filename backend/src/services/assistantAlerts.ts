// Alert text and host names belong only to the authenticated local UI. Model
// input is built separately from a fixed vocabulary, numbers and booleans.
type Problem = {
  eventid?:string; severity?:number; suppressed?:boolean; maintenance?:boolean;
  name?:string; clock?:number; acknowledged?:boolean; _hostId?:string; _hostName?:string;
};
type Host = {hostId:string};
export type AlertDetail = {
  ref:string; title:string; host?:string; severity:number; acknowledged?:boolean;
  startedAt:string|null; cachedAt:string|null; ageMinutes:number|null; maintenance:boolean;
};
const categories: [string,RegExp][] = [
  ['time_sync',/clock|time sync|out of sync|ntp|時間同步|時鐘/i],
  ['certificate',/certificate|憑證|证书/i],
  ['memory',/swap|memory|\bram\b|記憶體|内存/i],
  ['cpu',/\bcpu\b|processor|load average|處理器/i],
  ['storage',/filesystem|disk|datastore|storage|磁碟|硬碟|儲存|空間不足/i],
  ['temperature',/temperature|溫度|過熱/i],
  ['power',/power supply|power failure|電源|供電/i],
  ['network',/packet loss|interface|link down|網路|封包|網卡/i],
  ['monitoring_agent',/zabbix agent|snmp|監控代理/i],
  ['backup',/backup|備份/i],
  ['service',/service|daemon|process is not running|服務|服务/i],
  ['availability',/unreachable|unavailable|ping|無法連線/i],
];

export function summarizeAlerts<H extends Host>(ref:string, problems:Problem[], hosts:H[],
  sample:(host:H)=>string|null, criticalOnly:boolean, details:boolean) {
  const seen = new Set<string>();
  const active = problems.filter(p=>{
    if(!p || p.suppressed || !Number.isInteger(p.severity) || p.severity! < (criticalOnly?4:2) || p.severity! > 5) return false;
    if (!p.eventid) return true;
    if (seen.has(p.eventid))return false;
    seen.add(p.eventid);
    return true;
  });
  // enrichDeviceWithStatus orders the merged problems by severity and start time.
  const critical = active.filter(p=>p.severity!>=4).length;
  const local:AlertDetail[]=[];
  const incidents = details ? active.slice(0,criticalOnly?5:3).map(p=>{
    const slot=hosts.findIndex(host=>host.hostId===p._hostId);
    const cachedAt=slot<0 ? null : sample(hosts[slot]);
    const start=Number(p.clock);
    const startedAt=Number.isSafeInteger(start) && start>0 && start<253402300800 ? new Date(start*1000).toISOString() : null;
    const minutes=startedAt && cachedAt ? Math.floor((Date.parse(cachedAt)-start*1000)/60000) : -1;
    const ageMinutes=minutes>=0 ? minutes : null;
    const title=typeof p.name==='string' ? p.name.trim().slice(0,350) : '';
    const host=typeof p._hostName==='string' && p._hostName!==p._hostId ? p._hostName.slice(0,150) : undefined;
    const base={severity:p.severity!,startedAt,cachedAt,ageMinutes,
      acknowledged:typeof p.acknowledged==='boolean' ? p.acknowledged : undefined,maintenance:p.maintenance===true};
    local.push({...base,ref,title,host});
    return {...base,slot:slot<0?undefined:slot+1,category:categories.find(([,re])=>re.test(title))?.[0] ?? 'other'};
  }) : undefined;
  const fields={activeAlerts:active.length,criticalAlerts:critical,
    ...(!criticalOnly && {warningAlerts:active.length-critical}),
    maxSeverity:active.reduce((max,p)=>Math.max(max,p.severity!),0),incidents};
  return {fields,local};
}

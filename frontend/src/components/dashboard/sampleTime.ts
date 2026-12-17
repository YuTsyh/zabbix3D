import {displayTime,zoneLabel} from '../../lib/displayTime';
// Allow three polling periods, with a 15 minute floor. A flexible Zabbix
// schedule is not predictable from the base delay, so show the timestamp only.
export function sampleTime(item: {lastclock?:number; delay?:string} | undefined, zh:boolean, now=Date.now()) {
  if (!item?.lastclock) return;
  const m = /^(\d+)([smhdw]?)$/.exec(item.delay ?? '');
  const seconds = m ? Number(m[1]) * ({s:1,m:60,h:3600,d:86400,w:604800}[m[2]] ?? 1) : 0;
  const age = now/1000 - item.lastclock;
  const stale = seconds > 0 && age > Math.max(900, seconds*3);
  const time = displayTime(item.lastclock*1000,true)+' '+zoneLabel;
  return {stale, text:(stale ? (zh?'資料可能過期 · ':'Possibly stale · '):'')+(zh?'採集時間 ':'Sampled ')+time};
}

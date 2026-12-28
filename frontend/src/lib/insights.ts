import { defineCatalog } from '../i18n/runtime';
import zh from '../i18n/zh-TW/insights.json';
import en from '../i18n/en/insights.json';

export const insightsText = defineCatalog('insights', zh, en);
export type Label = keyof typeof zh;
export type Alert = {
  id:string; name:string; severity:number; startedAt:number; recoveredAt:number|null; recovered:boolean;
  acknowledged:boolean; suppressed:boolean; maintenance:boolean; deviceIds:string[]; repeats:number; demo:boolean; cachedAt?:number;
};
export type Timeline = {asOf:number; source:'history'|'cached'|'demo'; truncated:boolean; events:Alert[]};
type Utilization = Record<'cpu'|'memory'|'disk',number|null>;
export type HealthReading = Utilization & {
  id:string; score:number|null; issue:'unlinked'|'missing'|'stale'|'partial'|null;
  penalties:Record<'alert'|keyof Utilization,number>; alarms:number; demo:boolean;
};
export type Inspection = Utilization & {
  start:string; first:number; at:number; samples:number; total:number; demo:number; average:number|null;
  scored:number; alerting:number; critical:number; peakAlerting:number; gaps:number; unlinked:number;
  due:number; expired:number; reminder:number; attention:{id:string;score:number|null;rank:number}[];
};
export type Inspections = {
  asOf:number; rows:HealthReading[]; days:Inspection[]; weeks:Inspection[]; preview:boolean; unavailable:boolean;
};
export const percent = (value:number|null) => value === null ? '—' : Number(value.toFixed(1)) + '%';
export function duration(event:Alert, asOf:number, lang:string) {
  const end = event.recovered ? event.recoveredAt : event.cachedAt ?? asOf;
  if (!end || end < event.startedAt) return '—';
  const seconds = Math.floor((end-event.startedAt)/1000);
  const units = [['days',86400],['hours',3600],['minutes',60],['seconds',1]] as const;
  const index = units.findIndex(([,scale]) => seconds >= scale);
  const first = index < 0 ? 3 : index;
  return units.slice(first, first+2).map(([key,scale], i) => {
    const n = Math.floor((i ? seconds % units[first][1] : seconds)/scale);
    return i && !n ? '' : n + insightsText(lang,key);
  }).filter(Boolean).join(' ');
}

export function matchesEvent(row:Alert, filter:string) {
  switch (filter) {
    case 'active': return !row.recovered && row.cachedAt===undefined;
    case 'cacheOnly': return row.cachedAt!==undefined;
    case 'recovered': return row.recovered;
    case 'high': return row.severity >= 4;
    case 'repeat': return row.repeats > 1;
    case 'pending': return !row.recovered && !row.acknowledged && row.cachedAt===undefined;
    default: return true;
  }
}

export function downloadText(file:string, text:string) {
  const link = document.createElement('a');
  const url = URL.createObjectURL(new Blob(['\uFEFF',text], { type:'text/plain;charset=utf-8' }));
  link.download = file;
  link.href = url;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

import {useEffect,useMemo,useState} from 'react';
import type {RoomData} from '../scene/roomTypes';
import type {OperationRow,Operations} from '../../lib/operations';
import {occupiedPorts,type Wire} from '../../lib/devicePorts';
import {capacity} from './capacity';
import {taipeiTime} from '../../lib/operations';
import css from './ViewTools.module.css';

export type Insights={operations:Operations;wires?:Wire[];days:number;admin:boolean};
type Props=Insights & {room:RoomData;row?:OperationRow;zh:boolean};
type Entry={id:number;username:string;occurredAt:string;action:string;detail:string};
const events:Record<string,string[]>={'device.create':['新增','Added'],'device.update':['變更','Updated'],
  'device.contract':['合約','Contract'],'device.connect':['接線','Connected'],'device.disconnect':['拆線','Disconnected']};
function History({id,zh}:{id:string;zh:boolean}){
  const [data,set]=useState<Entry[]>();
  const [error,fail]=useState(false);
  const [retry,refresh]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    fetch('/api/admin/devices/'+encodeURIComponent(id)+'/history',{signal:controller.signal})
      .then(r=>{if(!r.ok)throw Error();return r.json()})
      .then(rows=>{if(!controller.signal.aborted)set(rows)})
      .catch(()=>{if(!controller.signal.aborted)fail(true)});
    return ()=>controller.abort();
  },[id,retry]);
  if(error)return <button onClick={()=>{fail(false);refresh(retry+1)}}>{zh?'讀取失敗，重試':'Unavailable · Retry'}</button>;
  if(!data)return <small role="status">{zh?'載入中…':'Loading…'}</small>;
  return data.length ? <ol>{data.map(r=><li key={r.id}>
    <small>{taipeiTime(r.occurredAt,true)} · {r.username}</small><br/>
    {events[r.action]?.[zh?0:1]} · {r.detail}
  </li>)}</ol>:<small>{zh?'尚無異動紀錄':'No recorded changes'}</small>;
}
export function RackInsights({room,row,zh,wires,operations,days,admin}:Props){
  const [selected,select]=useState(row?.rack?.id);
  const [history,show]=useState(false);
  const rack=room.racks.find(r=>r.id===selected)??room.racks[0];
  const c=useMemo(()=>rack && capacity(rack,occupiedPorts(wires??[]),operations,days),[rack,wires,operations,days]);
  return <>
    {c && <details className={css.insight}>
      <summary data-tour="rack-capacity">{zh?'機櫃容量':'Rack capacity'} · {rack.name} · {c.free}U {zh?'可用':'free'}</summary>
      {room.racks.length>1 && <select aria-label={zh?'機櫃':'Rack'} value={rack.id} onChange={e=>select(e.target.value)}>
        {room.racks.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}
      </select>}
      <div>{zh?'使用':'Used'} {c.used}/{rack.heightU}U · {zh?'最大連續空間':'Largest gap'} {c.largest}U {c.largest>0 && `(U${c.start}–${c.start+c.largest-1})`}</div>
      <meter min={0} max={rack.heightU} value={c.used} aria-label={zh?'已用 U 數':'Occupied units'}/>
      <div>{wires ? `${zh?'已接網路埠':'Network ports used'} ${c.connected}/${c.network} · ${zh?'已接插座':'Outlets used'} ${c.powered}/${c.outlets}` : zh?'線路資料尚不可用':'Cabling unavailable'}</div>
      <div>{zh?'告警設備':'Alerting'} {c.alerts} · {zh?'合約到期提醒':'Contracts due'} {c.due}</div>
    </details>}
    {row && admin && <details className={css.insight} onToggle={e=>show(e.currentTarget.open)}>
      <summary>{zh?'設備異動紀錄 · 最近 50 筆':'Device history · Last 50'}</summary>
      {history && <History key={row.id} id={row.id} zh={zh}/>}
    </details>}
  </>;
}

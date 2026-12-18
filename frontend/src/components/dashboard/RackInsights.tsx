import {useEffect,useMemo,useState} from 'react';
import type { RackData } from '../Rack3D';
import { contractLabel } from '../../lib/operations';
import ops from './OperationsPanel.module.css';
import type {OperationRow,Operations} from '../../lib/operations';
import {occupiedPorts,type Wire} from '../../lib/devicePorts';
import {capacity} from './capacity';
import {taipeiTime} from '../../lib/operations';
import css from './ViewTools.module.css';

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
export function DeviceHistory({id,zh}:{id:string;zh:boolean}) {
  const [history,show]=useState(false);
  return <details className={css.insight} onToggle={e=>show(e.currentTarget.open)}>
    <summary>{zh?'設備異動紀錄 · 最近 50 筆':'Device history · Last 50'}</summary>
    {history && <History key={id} id={id} zh={zh}/>}
  </details>;
}

type Props = {
  rack: RackData; racks: RackData[]; operations: Operations; wires?: Wire[]; days: number; zh: boolean;
  onBack: () => void; onRack: (id: string) => void; onLocate: () => void;
  onOpen: (row: OperationRow, ids: string[]) => void;
};
const range = (start: number, end: number) => start === end ? 'U' + start : 'U' + start + '–' + end;

export function RackInsights({ rack, racks, operations, wires, days, zh, onBack, onRack, onLocate, onOpen }: Props) {
  const [filter, setFilter] = useState<'all' | 'free' | 'alerts' | 'due'>('all');
  const ports = useMemo(() => occupiedPorts(wires ?? []), [wires]);
  const c = useMemo(() => capacity(rack, ports, operations, days), [rack, ports, operations, days]);
  const rows = rack.devices.flatMap(d => {
    const row = operations.byId.get(d.id);
    return row ? [row] : [];
  }).sort((a, b) => (b.uPosition ?? 0) - (a.uPosition ?? 0));
  const due = (row: OperationRow) => row.remaining != null && row.remaining <= days;
  const isAlert = (row: OperationRow) => row.status === 'WARNING' || row.status === 'CRITICAL';
  const visible = filter === 'free' ? [] : rows.filter(row =>
    filter === 'alerts' ? isAlert(row) : filter === 'due' ? due(row) : true);
  const list = [
    ...visible.map(row => ({ start: row.uPosition ?? 0, row })),
    ...(filter === 'free' || filter === 'all' ? c.gaps : []),
  ].sort((a, b) => b.start - a.start);
  const tabs = [
    ['all', zh ? '設備' : 'Devices', rows.length],
    ['free', zh ? '可用' : 'Free', c.free + 'U'],
    ['alerts', zh ? '告警' : 'Alerts', c.alerts],
    ['due', zh ? '合約提醒' : 'Due', c.due],
  ] as const;
  const portCount = (used: number, total: number) => total
    ? (zh ? '剩 ' : 'Free ') + Math.max(0, total - used) + ' / ' + total : '—';
  return <section className={ops.panel} data-tour="rack-panel" aria-label={zh ? '機櫃資訊' : 'Rack details'}>
    <div className={ops.actions}>
      <button type="button" onClick={onBack} data-tour="ops-back">{zh ? '← 總覽' : '← List'}</button>
      <button type="button" onClick={onLocate}>{zh ? '定位機櫃' : 'Locate rack'}</button>
    </div>
    <div className={css.rackTitle}>
      <select value={rack.id} aria-label={zh ? '機櫃' : 'Rack'} onChange={e => onRack(e.target.value)}>
        {racks.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
      </select>
      <span>{zh ? '已用' : 'Used'} {c.used}/{rack.heightU}U</span>
    </div>
    <meter className={css.usage} min={0} max={rack.heightU} value={c.used} aria-label={zh ? '已用 U 數' : 'Occupied units'} />
    <div className={css.space}>{c.free ? <>
      {zh ? '最大連續空間' : 'Largest gap'} <b>{c.largest}U</b> · {range(c.start, c.start + c.largest - 1)}
    </> : zh ? '機櫃已滿' : 'Rack full'}</div>
    <div className={css.ports}>{wires ? <>
      <span>{zh ? '網路埠' : 'Network'} <b>{portCount(c.connected, c.network)}</b></span>
      <span>{zh ? '插座' : 'Outlets'} <b>{portCount(c.powered, c.outlets)}</b></span>
    </> : <span role="status">{zh ? '線路資料尚不可用' : 'Cabling unavailable'}</span>}</div>
    <div className={ops.tabs} role="group" aria-label={zh ? '機櫃篩選' : 'Rack filters'}>
      {tabs.map(([id, label, count]) => <button type="button" key={id} aria-pressed={filter === id}
        onClick={() => setFilter(id)}>{label}<strong>{count}</strong></button>)}
    </div>
    <ul className={css.slots}>
      {list.map(entry => {
        if (!('row' in entry)) return <li key={'gap-' + entry.start} className={css.vacant}>
          <span>{range(entry.start, entry.end)}</span>
          {zh ? '可用' : 'Free'} {entry.size}U
        </li>;
        const { row, start } = entry;
        return <li key={row.id}>
          <button className={ops.row} type="button" data-status={row.status} data-device={row.id}
            onClick={() => onOpen(row, visible.map(r => r.id))}>
            <span className={css.slot}>
              <span>{start ? range(start, start + (row.device.assetModel.heightU || 1) - 1) : '—'}</span>
              <strong>{row.name}</strong>
              {isAlert(row) && <span className={ops.badge}>{row.status === 'CRITICAL'
                ? (zh ? '嚴重' : 'Critical') : (zh ? '警告' : 'Warning')}</span>}
            </span>
            {isAlert(row) && row.alarm && <span className={ops.alarm}>{row.alarm.name}</span>}
            {due(row) && <span className={ops.due}>{contractLabel(row.remaining!, zh)}</span>}
          </button>
        </li>;
      })}
    </ul>
    {!list.length && <p role="status">{filter === 'free' ? (zh ? '沒有可用空間' : 'No free units')
      : filter === 'alerts' ? (zh ? '目前沒有告警設備' : 'No alerting devices')
      : (zh ? '目前沒有到期提醒' : 'No contracts due')}</p>}
  </section>;
}

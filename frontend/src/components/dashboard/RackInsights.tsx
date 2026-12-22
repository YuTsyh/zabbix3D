import { commonText } from '../../i18n/common';
import { dashboardText } from '../../i18n/dashboard';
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
const events:Record<string,string[]>={'device.create':dashboardText.tuple('rackInsights.added'),'device.update':dashboardText.tuple('rackInsights.updated'),
  'device.contract':dashboardText.tuple('rackInsights.contract'),'device.connect':dashboardText.tuple('rackInsights.connected'),'device.disconnect':dashboardText.tuple('rackInsights.disconnected')};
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
  if(error)return <button onClick={()=>{fail(false);refresh(retry+1)}}>{dashboardText(zh, 'rackInsights.unavailableRetry')}</button>;
  if(!data)return <small role="status">{dashboardText(zh, 'rackInsights.loading')}</small>;
  return data.length ? <ol>{data.map(r=><li key={r.id}>
    <small>{taipeiTime(r.occurredAt,true)} · {r.username}</small><br/>
    {events[r.action]?.[zh?0:1]} · {r.detail}
  </li>)}</ol>:<small>{dashboardText(zh, 'rackInsights.noRecordedChanges')}</small>;
}
export function DeviceHistory({id,zh}:{id:string;zh:boolean}) {
  const [history,show]=useState(false);
  return <details className={css.insight} onToggle={e=>show(e.currentTarget.open)}>
    <summary>{dashboardText(zh, 'rackInsights.deviceHistoryLast50')}</summary>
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
    ['all', commonText(zh, 'tabDevices'), rows.length],
    ['free', dashboardText(zh, 'rackInsights.free'), c.free + 'U'],
    ['alerts', dashboardText(zh, 'rackInsights.alerts'), c.alerts],
    ['due', dashboardText(zh, 'rackInsights.due'), c.due],
  ] as const;
  const portCount = (used: number, total: number) => total
    ? (dashboardText(zh, 'rackInsights.free2')) + Math.max(0, total - used) + ' / ' + total : '—';
  return <section className={ops.panel} data-tour="rack-panel" aria-label={dashboardText(zh, 'rackInsights.rackDetails')}>
    <div className={ops.actions}>
      <button type="button" onClick={onBack} data-tour="ops-back">{dashboardText(zh, 'operationsPanel.list')}</button>
      <button type="button" onClick={onLocate}>{dashboardText(zh, 'rackInsights.locateRack')}</button>
    </div>
    <div className={css.rackTitle}>
      <select value={rack.id} aria-label={dashboardText(zh, 'rackInsights.rack')} onChange={e => onRack(e.target.value)}>
        {racks.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
      </select>
      <span>{dashboardText(zh, 'rackInsights.used')} {c.used}/{rack.heightU}U</span>
    </div>
    <meter className={css.usage} min={0} max={rack.heightU} value={c.used} aria-label={dashboardText(zh, 'rackInsights.occupiedUnits')} />
    <div className={css.space}>{c.free ? <>
      {dashboardText(zh, 'rackInsights.largestGap')} <b>{c.largest}U</b> · {range(c.start, c.start + c.largest - 1)}
    </> : dashboardText(zh, 'rackInsights.rackFull')}</div>
    <div className={css.ports}>{wires ? <>
      <span>{dashboardText(zh, 'rackInsights.network')} <b>{portCount(c.connected, c.network)}</b></span>
      <span>{dashboardText(zh, 'rackInsights.outlets')} <b>{portCount(c.powered, c.outlets)}</b></span>
    </> : <span role="status">{dashboardText(zh, 'rackInsights.cablingUnavailable')}</span>}</div>
    <div className={ops.tabs} role="group" aria-label={dashboardText(zh, 'rackInsights.rackFilters')}>
      {tabs.map(([id, label, count]) => <button type="button" key={id} aria-pressed={filter === id}
        onClick={() => setFilter(id)}>{label}<strong>{count}</strong></button>)}
    </div>
    <ul className={css.slots}>
      {list.map(entry => {
        if (!('row' in entry)) return <li key={'gap-' + entry.start} className={css.vacant}>
          <span>{range(entry.start, entry.end)}</span>
          {dashboardText(zh, 'rackInsights.free')} {entry.size}U
        </li>;
        const { row, start } = entry;
        return <li key={row.id}>
          <button className={ops.row} type="button" data-status={row.status} data-device={row.id}
            onClick={() => onOpen(row, visible.map(r => r.id))}>
            <span className={css.slot}>
              <span>{start ? range(start, start + (row.device.assetModel.heightU || 1) - 1) : '—'}</span>
              <strong>{row.name}</strong>
              {isAlert(row) && <span className={ops.badge}>{row.status === 'CRITICAL'
                ? (dashboardText(zh, 'mobileRoom.critical')) : (dashboardText(zh, 'operationsPanel.warning'))}</span>}
            </span>
            {isAlert(row) && row.alarm && <span className={ops.alarm}>{row.alarm.name}</span>}
            {due(row) && <span className={ops.due}>{contractLabel(row.remaining!, zh)}</span>}
          </button>
        </li>;
      })}
    </ul>
    {!list.length && <p role="status">{filter === 'free' ? (dashboardText(zh, 'rackInsights.noFreeUnits'))
      : filter === 'alerts' ? (dashboardText(zh, 'rackInsights.noAlertingDevices'))
      : (dashboardText(zh, 'rackInsights.noContractsDue'))}</p>}
  </section>;
}

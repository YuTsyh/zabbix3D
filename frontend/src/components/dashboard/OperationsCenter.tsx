import { useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { displayTime, zoneLabel } from '../../lib/displayTime';
import { duration, insightsText as text, matchesEvent, percent, type Label, type Timeline, type Inspections } from '../../lib/insights';
import { locationLabel, type Operations, type OperationRow } from '../../lib/operations';
import { withDeadline } from '../../lib/request';
import { usePanelDialog } from '../usePanelDialog';
import InspectionReports from './InspectionReports';
import DiagnosisPanel from './DiagnosisPanel';
import s from './OperationsCenter.module.css';

const sections = ['events','diagnosis','health','reports'] as const;
type Section = typeof sections[number];
type Props = { lang:string; data:Operations; locate:(row:OperationRow) => void; close:() => void };
type Context = Omit<Props,'close'>;
const severity = ['other','info','warning','average','higher','disaster'] as const;

function matchesAsset(row:OperationRow|undefined,term:string) {
  if (!row) return false;
  return [row.name,row.room.name,row.rack?.name,row.device.zabbixHostName,
    ...row.device.metrics?.linkedHosts?.map(host=>host.hostName) ?? []]
    .some(value => value?.normalize('NFKC').toLowerCase().includes(term));
}

function Locate({id,data,lang,locate}:Context & {id:string}) {
  const row = data.byId.get(id);
  return row ? <button className={s.locate} data-locate onClick={() => locate(row)}
    title={text(lang,'location')} aria-label={text(lang,'location') + ' · ' + row.name}>
    <span>{row.name}</span> <span aria-hidden="true">↗</span>
  </button> : <small>{text(lang,'removed')}</small>;
}

function Filter({lang,labels,filter,setFilter,query,setQuery,events=false}:{
  lang:string; labels:readonly Label[]; filter:string; setFilter:(x:string)=>void;
  query:string; setQuery:(x:string)=>void; events?:boolean;
}) {
  const placeholder = text(lang,events ? 'search' : 'find');
  return <div className={s.tools}>
    <input type="search" value={query} placeholder={placeholder} aria-label={placeholder}
      onChange={e => setQuery(e.target.value)} />
    <select aria-label={text(lang,'filters')} value={filter} onChange={e => setFilter(e.target.value)}>
      {labels.map(label => <option key={label} value={label}>{text(lang,label)}</option>)}
    </select>
  </div>;
}

function Stats({lang,items}:{lang:string; items:[Label,number][]}) {
  return <dl className={s.stats}>{items.map(([key,value]) => <div key={key}>
    <dt>{text(lang,key)}</dt><dd>{value}</dd>
  </div>)}</dl>;
}

function useList() {
  const [query,setQuery] = useState('');
  const [filter,setFilter] = useState('all');
  const [limit,setLimit] = useState(30);
  return { limit, more:() => setLimit(n => n+30), term:query.trim().normalize('NFKC').toLowerCase(),
    controls:{query,filter,setFilter:(v:string) => { setFilter(v); setLimit(30); },
      setQuery:(v:string) => { setQuery(v); setLimit(30); }} };
}

function Events({feed,investigate,...ctx}:Context & {feed:Timeline; investigate:(id:string)=>void}) {
  const { lang,data } = ctx;
  const { limit,more,term,controls } = useList();
  const rows = feed.events.filter(event => matchesEvent(event,controls.filter) && (!term ||
    event.name.normalize('NFKC').toLowerCase().includes(term) || event.deviceIds.some(id => matchesAsset(data.byId.get(id),term))));
  const active = feed.events.filter(e => matchesEvent(e,'active'));
  const cached = feed.events.filter(e => e.cachedAt!==undefined).length;
  return <>
    <Stats lang={lang} items={[['total',feed.events.length],['active',active.length],
      cached ? ['cacheOnly',cached] : ['pending',active.filter(e=>!e.acknowledged).length],
      ['recovered',feed.events.length-active.length-cached]]} />
    <Filter lang={lang} labels={['all','active','pending','recovered','high','repeat','cacheOnly']} {...controls} events />
    <p className={feed.source === 'cached' ? s.warn : s.muted}>
      {text(lang,feed.source)} · {zoneLabel} {feed.truncated && text(lang,'limit')}
    </p>
    {!rows.length && <p className={s.empty}>{text(lang,'empty')}</p>}
    <ol className={s.list}>
      {rows.slice(0,limit).map(event => <li key={event.id} data-event-row className={s.event}
        data-tone={event.recovered ? 'good' : event.severity>=4 ? 'bad' : event.severity>=2 ? 'warn' : 'info'}>
        <div className={s.when}>
          <time>{displayTime(event.startedAt,true)}</time>
          <strong>{text(lang,event.cachedAt!==undefined?'cacheOnly':event.recovered?'recovered':'active')}</strong>
          {!!event.cachedAt && <span>{displayTime(event.cachedAt,true)}</span>}
          {event.recovered && <span>{event.recoveredAt ? displayTime(event.recoveredAt,true) : text(lang,'unknownEnd')}</span>}
          <span>{text(lang,'elapsed')} {duration(event,feed.asOf,lang)}</span>
        </div>
        <div>
          <div className={s.tags}>
            <b>{text(lang,severity[event.severity])} · {event.severity}</b>
            {event.acknowledged && <span>{text(lang,'ack')}</span>}
            {event.suppressed && <span>{text(lang,'suppress')}</span>}
            {event.maintenance && <span>{text(lang,'maintain')}</span>}
            {event.demo && <span>{text(lang,'demo')}</span>}
            {event.repeats>1 && <span>{text(lang,'repeats',{n:event.repeats})}</span>}
          </div>
          <h3>{event.name}</h3>
          <div className={s.links}>{event.deviceIds.map(id => <Locate key={id} id={id} {...ctx} />)}
            {!event.recovered && event.deviceIds.length===1 && data.byId.get(event.deviceIds[0])?.monitored &&
              <button type="button" data-investigate="" onClick={() => investigate(event.deviceIds[0])}>{text(lang,'investigate')}</button>}
          </div>
        </div>
      </li>)}
    </ol>
    {rows.length>limit && <button className={s.more} onClick={more}>{text(lang,'more')} · {limit}/{rows.length}</button>}
  </>;
}

function Health({feed,...ctx}:Context & {feed:Inspections}) {
  const { lang,data } = ctx;
  const { limit,more,term,controls } = useList();
  const scored = feed.rows.filter(row=>row.score!==null);
  const risks = scored.filter(row=>row.score!<80);
  const source = controls.filter==='atRisk' ? risks : controls.filter==='unscored' ? feed.rows.filter(row=>row.issue) : feed.rows;
  const rows = source.filter(row => !term || matchesAsset(data.byId.get(row.id),term))
    .sort((a,b)=>(a.score??101)-(b.score??101) || b.alarms-a.alarms || a.id.localeCompare(b.id));
  return <>
    <Stats lang={lang} items={[['units',feed.rows.length],['scored',scored.length],['atRisk',risks.length],
      ['unscored',feed.rows.length-scored.length]]} />
    <Filter lang={lang} labels={['all','atRisk','unscored']} {...controls}/>
    <details className={s.explain}><summary>{text(lang,'formula')} · {text(lang,'low')}</summary>
      <p>{text(lang,'rule')}</p></details>
    {!rows.length && <p className={s.empty}>{text(lang,'empty')}</p>}
    <ol className={s.list}>
      {rows.slice(0,limit).map(row => {
        const asset = data.byId.get(row.id);
        const score = row.score;
        return <li key={row.id} data-health-row data-score={score??undefined} className={s.health}
          data-tone={score===null ? 'info' : score<60 ? 'bad' : score<80 ? 'warn' : 'good'}>
          <div className={s.score} aria-label={text(lang,'score')}>
            <strong>{score??'—'}</strong>
            <meter aria-label={text(lang,'score')} min={0} max={100} value={score??0} hidden={score===null} />
          </div>
          <div className={s.asset}>
            <Locate id={row.id} {...ctx} />
            {asset && <small>{locationLabel(asset,lang)}</small>}
            {row.issue && <small className={s.warn}>{text(lang,row.issue)}</small>}
            {row.demo && <small>{text(lang,'demo')}</small>}
          </div>
          <dl className={s.metrics}>{(['alert','cpu','memory','disk'] as const).map(k =>
            <div key={k}><dt>{text(lang,k)}</dt>
              <dd>{k==='alert' ? row.alarms : percent(row[k])}
                {score!==null && row.penalties[k]>0 && <span>−{row.penalties[k]}</span>}</dd></div>)}</dl>
        </li>;
      })}
    </ol>
    {rows.length>limit && <button className={s.more} onClick={more}>{text(lang,'more')} · {limit}/{rows.length}</button>}
  </>;
}

export default function OperationsCenter({close,initialDevice,...ctx}:Props & {initialDevice?:string}) {
  const { lang } = ctx;
  const { dialog, dismiss } = usePanelDialog(close);
  const { expireSession } = useAuth();
  const [section,setSection] = useState<Section>(initialDevice ? 'diagnosis' : 'events');
  const [target,setTarget] = useState(initialDevice);
  const [timeline,setTimeline] = useState<Timeline>();
  const [inspection,setInspection] = useState<Inspections>();
  const [reload,setReload] = useState(0);
  const [failed,setFailed] = useState(false);
  const [busy,setBusy] = useState(false);
  const api = section==='diagnosis' ? undefined : section==='events' ? 'events' : 'inspections';
  useEffect(() => {
    if (!api) return;
    let disposed=false;
    let timer:number;
    let active:AbortController | undefined;
    async function load() {
      if (document.hidden || active || disposed) return;
      window.clearTimeout(timer);
      active = new AbortController();
      setBusy(true);
      try {
        const next = await withDeadline(async signal => {
          const res = await fetch('/api/operations/'+api,{signal,cache:'no-store'});
          if (res.status===401) { if (!disposed) expireSession(); return; }
          if (!res.ok) throw Error('Unavailable');
          return res.json();
        },active);
        if (!disposed && next) {
          if (api==='events') setTimeline(next);
          else setInspection(next);
          setFailed(false);
        }
      } catch {
        if (!disposed) setFailed(true);
      } finally {
        active=undefined;
        if (!disposed) {
          setBusy(false);
          timer=window.setTimeout(load,30000);
        }
      }
    }
    setFailed(false);
    void load();
    document.addEventListener('visibilitychange', load);
    return () => {
      disposed=true;
      active?.abort();
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', load);
    };
  },[api,reload,expireSession]);
  const at = api==='events' ? timeline?.asOf : api ? inspection?.asOf : undefined;
  return <dialog ref={dialog} data-tour="ops-dialog" className={s.dialog} aria-labelledby="ops-title"
    onCancel={e => {e.preventDefault();close();}}>
    <header className={s.header}>
      <h2 id="ops-title">{text(lang,'center')}</h2>
      <small>{at && text(lang,'current')+' '+displayTime(at)}</small>
      <button disabled={!!api && busy} onClick={()=>setReload(n=>n+1)}>{text(lang,'refresh')}</button>
      <button onClick={e => e.detail ? dismiss() : close()} aria-label={text(lang,'close')}>×</button>
    </header>
    <nav className={s.tabs} aria-label={text(lang,'center')}>
      {sections.map(key=><button key={key} data-section={key} aria-pressed={section===key}
        onClick={()=>setSection(key)}>{text(lang,key)}</button>)}
    </nav>
    <div className={s.body} key={section} aria-busy={!!api && busy}>
      {api && failed && <p role="alert" className={s.warn}>{text(lang,'failed')}</p>}
      {api && !at && !failed && <p role="status" className={s.empty}>{text(lang,'loading')}</p>}
      {section==='events' && timeline && <Events feed={timeline} {...ctx} investigate={id=>{
        setTarget(id);
        setSection('diagnosis');
      }}/>}
      {section==='diagnosis' && <DiagnosisPanel {...ctx} target={target} reload={reload} select={setTarget}/>}
      {section==='health' && inspection && <Health feed={inspection} {...ctx}/>}
      {section==='reports' && inspection && <InspectionReports feed={inspection} {...ctx}/>}
    </div>
  </dialog>;
}

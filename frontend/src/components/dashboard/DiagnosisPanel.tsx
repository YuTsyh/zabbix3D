import { useEffect, useRef, useState } from 'react';
import { RequestError, requestJson } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { assistantText } from '../../i18n/assistant';
import { defineCatalog } from '../../i18n/runtime';
import zh from '../../i18n/zh-TW/diagnosis.json';
import en from '../../i18n/en/diagnosis.json';
import { displayTime, zoneLabel } from '../../lib/displayTime';
import { type Operations, type OperationRow, locationLabel } from '../../lib/operations';
import { withDeadline } from '../../lib/request';
import { splitHostIds } from '../../utils/hostIds';
import { failure } from './assistantApi';
import ForecastCards, { type Forecast } from './ForecastCards';
import s from './DiagnosisPanel.module.css';

const t = defineCatalog('diagnosis',zh,en);
type Cause = {
  deviceId:string; slot:number; title:string; category:string; severity:number; startedAt:number|null; demo:boolean;
  relation:'host'|'vm'|'power'|'network'; related:number;
  signals:('local'|'shared'|'earlier'|'coincident'|'multiple'|'matching')[];
};
type Preview = {
  token:string; expires:number; model:string; origin:string;
  messages:{role:'system'|'user'; content:string}[];
};
type Report = {
  asOf:number; candidates:Cause[]; checked:number; missing:number; truncated:boolean;
  forecasts:Forecast[]; ai:'disabled'|'insufficient'|'ready'; preview?:Preview;
};
type Context = { lang:string; data:Operations; locate:(row:OperationRow)=>void };
type Props = Context & { target?:string; reload:number; select:(id:string)=>void };

function advice(cause:Cause) {
  if (cause.relation==='power' || cause.category==='power') return 'checkPower';
  if (cause.relation==='network' || cause.category==='network') return 'checkLink';
  if (cause.relation==='vm') return 'checkVm';
  if (cause.category==='storage') return 'checkDisk';
  if (cause.category==='memory' || cause.category==='cpu') return 'checkLoad';
  return 'checkHost';
}

function Lead({lang,data,locate,cause,rank}:Context & { cause:Cause; rank:number }) {
  const row = data.byId.get(cause.deviceId);
  const peer = cause.relation==='vm' ? t(lang,'vm',{n:cause.slot-1}) : t(lang,cause.relation);
  const name = row?.device.metrics?.linkedHosts?.[cause.slot-1]?.hostName;
  return <article className={s.lead} data-lead={rank}>
    <div className={s.line}>
      <b className={s.ref}>C{rank}</b>
      <strong>{peer}</strong>
      <span className={s.severity} data-critical={cause.severity>=4}>S{cause.severity}</span>
      {cause.demo && <small>{t(lang,'demo')}</small>}
      <small>{cause.startedAt ? displayTime(cause.startedAt,true)+' '+zoneLabel : t(lang,'unknown')}</small>
      {row && <button type="button" className={s.jump} data-lead-location="" onClick={()=>locate(row)}
        title={t(lang,'location')}>{row.name} ↗</button>}
    </div>
    <h4>{cause.title || t(lang,'noName')}{name && <small> · {name}</small>}</h4>
    <div className={s.signals}>{cause.signals.map(signal=><span key={signal}>{t(lang,signal)}</span>)}
      {cause.related>0 && <span>{t(lang,'related',{n:cause.related})}</span>}
    </div>
    <p><b>{t(lang,'advice')}</b>　{t(lang,advice(cause))}</p>
  </article>;
}

function Review({lang,report}:{lang:string; report:Report}) {
  const {expireSession} = useAuth();
  const {preview} = report;
  const [answer,setAnswer] = useState('');
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(()=>()=>pending.current?.abort(),[]);
  async function send() {
    if (!preview || pending.current) return;
    if (Date.now() >= preview.expires) { setError(t(lang,'expired')); return; }
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    try {
      const result = await requestJson<{answer:string}>('/api/assistant/diagnosis',{
        method:'POST',body:JSON.stringify({token:preview.token}),signal:controller.signal,
      });
      setAnswer(result.answer);
    } catch (err) {
      if (controller.signal.aborted) return;
      if (err instanceof RequestError && err.status===401) expireSession();
      setError(err instanceof RequestError && err.status===409 ? t(lang,'expired')
        : assistantText(lang,failure(err))+' '+t(lang,'expired'));
    } finally { setBusy(false); }
  }
  return <section className={s.review} data-review={report.ai}>
    <h3>{t(lang,'review')}</h3>
    {!preview ? <p>{t(lang,report.ai==='disabled'?'disabled':'insufficient')}</p> : <>
      <p>{t(lang,'destination')} · {preview.origin} · {preview.model}</p>
      {answer ? <>
        <div className={s.answer} role="status">{answer}</div>
        <p>{t(lang,'notice')}</p>
      </> : error ? <p role="alert">{error}</p> : <>
        <p>{t(lang,'privacy')}</p>
        <details>
          <summary>{t(lang,'preview')}</summary>
          {preview.messages.map(m=><div key={m.role}>
            <strong>{t(lang,m.role==='system'?'system':'facts')}</strong>
            <pre>{m.content}</pre>
          </div>)}
          <p>{t(lang,'expires',{time:displayTime(preview.expires)+' '+zoneLabel})}</p>
          <button type="button" className={s.confirm} data-confirm="" disabled={busy} onClick={send}>
            {t(lang,busy?'sending':'confirm')}
          </button>
        </details>
      </>}
    </>}
  </section>;
}

function Findings({row,slot,...ctx}:Context & {row:OperationRow;slot:number}) {
  const {lang} = ctx;
  const {expireSession} = useAuth();
  const [report,setReport] = useState<Report>();
  const [error,setError] = useState('');
  const roomId = row.room.id, deviceId = row.id;
  useEffect(()=>{
    const controller = new AbortController();
    let disposed = false;
    const query = new URLSearchParams({deviceId,roomId,slot:String(slot),language:lang==='zh'?'zh':'en'});
    const timer = window.setTimeout(() => {
      void withDeadline(signal=>requestJson<Report>('/api/operations/diagnosis?'+query,{signal,cache:'no-store'}),controller)
        .then(result=>{if(!disposed) setReport(result);})
        .catch(err=>{
          if (disposed) return;
          if (err instanceof RequestError && err.status===401) expireSession();
          setError(err instanceof RequestError ? assistantText(lang,failure(err)) : t(lang,'loadingError'));
        });
    },160);
    return ()=>{disposed=true; window.clearTimeout(timer); controller.abort();};
  },[lang,deviceId,roomId,slot,expireSession]);
  if (error) return <p role="alert">{error}</p>;
  if (!report) return <p role="status">{t(lang,'loading')}</p>;
  const [first,...others] = report.candidates;
  return <>
    <section className={s.evidence}>
      <div className={s.line}>
        <h3>{t(lang,'title')}</h3>
        <small>{t(lang,'checked',{n:report.checked})} · {t(lang,'missing',{n:report.missing})}</small>
        <small>{t(lang,'sample')} {displayTime(report.asOf)} {zoneLabel}</small>
      </div>
      <p>{t(lang,'current')}</p>
      {report.truncated && <p role="status">{t(lang,'truncated')}</p>}
      {first ? <Lead {...ctx} cause={first} rank={1}/> : <p className={s.none}>{t(lang,'none')}</p>}
      {others.length>0 && <details><summary>{t(lang,'show',{n:others.length})}</summary>
        {others.map((cause,i)=><Lead key={i} {...ctx} cause={cause} rank={i+2}/>)}
      </details>}
    </section>
    <ForecastCards lang={lang} rows={report.forecasts}/>
    <Review lang={lang} report={report}/>
  </>;
}

export default function DiagnosisPanel({target,reload,select,...ctx}:Props) {
  const {lang,data,locate} = ctx;
  const [slot,setSlot] = useState(1);
  const [query,setQuery] = useState('');
  const [initial] = useState(() => target ?? data.lists.CRITICAL[0]?.id ?? data.lists.WARNING[0]?.id ?? data.lists.all[0]?.id);
  const id = target ?? initial;
  const row = id ? data.byId.get(id) : undefined;
  const hosts = splitHostIds(row?.device.zabbixHostId);
  const position = slot<=hosts.length ? slot : 1;
  const candidates = data.lists.all.filter(r=>r.id===id || r.searchText.includes(query.trim().normalize('NFKC').toLowerCase()));
  if (!data.lists.all.length) return <p>{t(lang,'empty')}</p>;
  return <div data-diagnosis="" className={s.panel}>
    <div className={s.controls}>
      <input type="search" aria-label={t(lang,'search')} placeholder={t(lang,'search')} value={query}
        onChange={e=>setQuery(e.target.value)}/>
      <select data-diagnostic-device="" aria-label={t(lang,'device')} value={row?.monitored ? row.id : ''}
        onChange={e=>{select(e.target.value);setSlot(1);setQuery('');}}>
        <option value="" disabled>{t(lang,'choose')}</option>
        {candidates.map(r=><option value={r.id} key={r.id}>{r.name} · {r.room.name}</option>)}
      </select>
    </div>
    {row?.monitored && <>
      <div className={s.line}>
        <button type="button" className={s.jump} onClick={()=>locate(row)}>{locationLabel(row,lang)} ↗</button>
        <label>{t(lang,'slot')}
          <select data-diagnostic-host="" value={position} onChange={e=>setSlot(Number(e.target.value))}>
            {hosts.map((host,i)=>{
              const name = row.device.metrics?.linkedHosts?.find(h=>h.hostId===host)?.hostName;
              return <option value={i+1} key={i}>{i===0 ? t(lang,'primary') : t(lang,'vm',{n:i})}{name ? ' · '+name : ''}</option>;
            })}
          </select>
        </label>
      </div>
      <Findings key={JSON.stringify([row.room.id,row.id,hosts,position,lang,reload])} slot={position} row={row} {...ctx}/>
    </>}
  </div>;
}

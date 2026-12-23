import { useEffect, useRef, useState } from 'react';
import { requestJson } from '../../api/client';
import { assistantText, type AssistantKey } from '../../i18n/assistant';
import { displayTime, zoneLabel } from '../../lib/displayTime';
import { locale } from '../../i18n/runtime';
import { adminPath, chatPath, failure, forget, type Result, type Settings, type Translate } from './assistantApi';
import AssistantSettings from './AssistantSettings';
import css from './AssistantPanel.module.css';

type Target = { id: string; name: string };
type CameraAngle = 'room' | 'front' | 'rear' | 'top' | 'rack';
export type AssistantContext = {
  admin: boolean; device?: Target; deviceName: (id: string) => string | undefined;
  hasRack?: (id:string)=>boolean;
  camera?: (angle: CameraAngle, id?: string) => void;
};
type Props = AssistantContext & { requestId?:number; autoSend?:boolean; visible?:boolean; room?: Target; lang: string; initial: string; close: () => void; locate: (id: string) => void };
type Turn = Result & { scope: 'room'|'device'; scopeName: string };
type Opening = Settings & { history?:Turn[]; historyUnavailable?:boolean };

// Normalize common model citation styles. Only the local reference map can
// turn a token into a link, including for camera controls.
const citation=/(?<![A-Za-z0-9_])(?:\*\*)?\[?(D[1-9]\d*)\]?(?:\*\*)?(?![A-Za-z0-9_])/gi;
function citedRefs(text:string){
  return new Set(Array.from(text.matchAll(citation),match=>match[1].toUpperCase()));
}

function duration(minutes:number, t:Translate){
  const hours=Math.floor(minutes/60);
  return [hours ? hours+t('hours') : '', minutes%60 || !hours ? (minutes%60)+t('minutes') : ''].filter(Boolean).join(' ');
}

function CurrentAlerts({items,t,link}:{
  items:NonNullable<Result['localAlerts']>; t:Translate;
  link:(ref:string,key:string|number)=>React.ReactNode;
}) {
  const row=(entry:typeof items[number], index:number)=><li key={index} data-critical={entry.severity>=4}>
    <div className={css.alertHead}>
      <b>{entry.severity>=4?t('critical'):t('warning')} · S{entry.severity}</b>
      {entry.acknowledged!=null && <span>{t(entry.acknowledged?'acknowledged':'pendingAck')}</span>}
      {entry.maintenance && <span>{t('maintenance')}</span>}
    </div>
    <strong>{entry.title || t('topic.alerts')}</strong>
    <div>{link(entry.ref,index)} {entry.host && <span>{t('sourceHost')} · {entry.host}</span>}</div>
    <small>
      {entry.startedAt && <time dateTime={entry.startedAt}>{t('started')} {displayTime(entry.startedAt,true)} · {zoneLabel}</time>}
      {entry.ageMinutes!=null && <> · {t('elapsed')} {duration(entry.ageMinutes,t)}</>}
    </small>
  </li>;
  return <div className={css.alertFacts}>
    <ul>{items.slice(0,1).map(row)}</ul>
    {items.length>1 && <details className={css.sources}>
      <summary>{t('moreAlerts')} · {items.length-1}</summary>
      <ul>{items.slice(1).map(row)}</ul>
    </details>}
  </div>;
}

// A reply can cite local references only. No model-generated commands or coordinates.
function CameraActions({result,deviceName,camera,hasRack,t}:Pick<Props,'deviceName'|'camera'|'hasRack'> & {result:Result;t:Translate}) {
  const refs=citedRefs(result.answer);
  for(const alert of result.localAlerts ?? []) refs.add(alert.ref);
  const options = result.devices.filter(({ref,id})=>(refs.has(ref) || result.total===1) && deviceName(id));
  const [picked,setPicked]=useState('');
  const target=options.find(d=>d.id===picked) ?? options[0];
  if (!camera) return null;
  return <div className={css.camera} role="group" aria-label={t('camera')}>
    {target && options.length > 1 && <select aria-label={t('device')} value={target.id} onChange={e=>setPicked(e.target.value)}>
      {options.map(({id,ref})=><option key={id} value={id}>{ref} · {deviceName(id)}</option>)}
    </select>}
    {target && (['front','rear','top','rack'] as const).map(angle=>angle==='rack' && !hasRack?.(target.id) ? null :
      <button type="button" key={angle} onClick={()=>camera(angle,target.id)}>{t(angle)}</button>)}
    <button type="button" onClick={()=>camera('room')}>{t('roomView')}</button>
  </div>;
}

const suggestions = ['priority','pressure','contracts','memory','check'] as const;
function useQuestionHint(active:boolean) {
  const [index,setIndex] = useState(0);
  const [fading,setFading] = useState(false);
  useEffect(()=>{
    if (!active) { setFading(false); return; }
    const motion=window.matchMedia?.('(prefers-reduced-motion: reduce)');
    let timer:number | undefined;
    const cycle=()=>{
      window.clearTimeout(timer);
      setFading(false);
      if(motion?.matches || document.hidden)return;
      timer=window.setTimeout(()=>{
        setFading(true);
        timer=window.setTimeout(()=>{
          setIndex(n=>(n+1)%suggestions.length);
          cycle();
        },180);
      },3100);
    };
    cycle();
    document.addEventListener('visibilitychange',cycle);
    motion?.addEventListener('change',cycle);
    return ()=>{
      window.clearTimeout(timer);
      motion?.removeEventListener('change',cycle);
      document.removeEventListener('visibilitychange',cycle);
    };
  },[active]);
  return {key:suggestions[index], fading};
}

function Answer({ result, reuse, t, deviceName, locate, camera, hasRack }: Pick<Props,'deviceName'|'locate'|'camera'|'hasRack'> & { result: Turn; t: Translate; reuse: (question:string)=>void }) {
  const sources = new Map(result.devices.map(d => [d.ref, d.id]));
  const [expanded, setExpanded] = useState(false);
  const link = (ref: string, key: string | number) => {
    const id = sources.get(ref);
    const name = id && deviceName(id);
    return id && name ? <button key={key} className={css.link} type="button"
      onClick={() => locate(id)}>{name} · {ref}</button> : <span key={key}>[{ref}]</span>;
  };
  const pct=(label:string,main?:number,peak?:number)=>{
    if(main==null && peak==null)return;
    const values=main==null ? '' : label+' '+main+'%';
    const highest=peak!=null && (main==null || peak>main) ? t('hostPeak')+' '+peak+'%' : '';
    return [values || label,highest].filter(Boolean).join(' / ');
  };
  const kind=result.kind;
  const prompt=<div className={css.user}><span>{result.question}</span>
    <small>{t(result.scope)} · {result.scopeName} · <time dateTime={result.observed}>{displayTime(result.observed,true)}</time></small>
  </div>;
  if(kind && kind!=='limited' && kind!=='events') return <article>
    {prompt}<div className={css.answer}>{t(('reply.'+kind) as AssistantKey)}</div>
    {kind==='test' && <small>{t('noInventory')}</small>}
  </article>;
  if(kind==='events') return <article>
    {prompt}<div className={css.feedTitle}>{t(result.feed==='history'?'eventHistory':result.feed==='active'?'eventCurrent':'eventCached')} · {zoneLabel}</div>
    {!result.events?.length && <small>{t('eventNone')}</small>}
    <ol className={css.events}>{result.events?.map((event,i)=><li key={i}>
      <div><time>{displayTime(event.clock*1000,true)}:{displayTime(event.clock*1000).slice(-2)}</time>
        <span data-high={!event.recovered && event.severity>=4}>S{event.severity} · {t(event.recovered?'eventRecovered':'eventOpen')}</span>
        {event.demo && <span>{t('eventDemo')}</span>}</div>
      {link(event.ref,i)} {event.name}
    </li>)}</ol>
  </article>;
  const topics=result.topics?.map(item=>t(('topic.'+item) as AssistantKey)).join(' / ');
  return <article>
    {prompt}
    {!!result.localAlerts?.length && <CurrentAlerts items={result.localAlerts} t={t} link={link}/>}
    {kind==='limited' ? <>
      <small className={css.warning}>{t('localFallback')} {result.retryAfter && t('retryTime')+' '+displayTime(Date.parse(result.observed)+result.retryAfter*1000)}</small>
      {!result.readings?.length && <p>{t('noValues')}</p>}
      {result.readings?.map(r=><div className={css.reading} key={r.ref}>{link(r.ref,r.ref)} {[
        pct('CPU',r.cpuPct,r.peakPct?.cpu),
        pct(t('topic.memory'),r.memoryPct,r.peakPct?.memory),
        pct(t('topic.disk'),r.diskPct,r.peakPct?.disk),
        r.rxBps!=null && '↓ '+r.rxBps.toLocaleString()+' bps',
        r.txBps!=null && '↑ '+r.txBps.toLocaleString()+' bps',
        r.activeAlerts!=null && t('topic.alerts')+' '+r.activeAlerts,
        r.contractDaysUTC!=null && t('daysLeft')+' '+r.contractDaysUTC,
      ].filter(Boolean).join(' · ') || '—'}</div>)}
      <button type="button" className={css.link} onClick={()=>reuse(result.question)}>{t('reuse')}</button>
    </> : <div className={css.answer}>{result.answer.split(citation).map((part,i) =>
      i % 2 ? link(part.toUpperCase(),i) : part)}</div>}
    <CameraActions {...{result,deviceName,camera,hasRack,t}}/>
    <details className={css.sources} onToggle={e => setExpanded(e.currentTarget.open)}>
      <summary>{topics || t('sources')} · {result.devices.length}/{result.total}</summary>
      {expanded && <div>{result.devices.map(({ref}) => link(ref,ref))}</div>}
    </details>
  </article>;
}

export default function AssistantPanel({requestId,autoSend=false,visible=true,admin, device, deviceName, locate, camera, hasRack, room, lang, initial, close}: Props) {
  const t: Translate = key => assistantText(lang,key);
  const auto = useRef(autoSend);
  const lastRequest = useRef(requestId);
  const [config, setConfig] = useState<Settings>();
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [reload, setReload] = useState(0);
  const [draft, setDraft] = useState(() => initial.slice(0,1000));
  // A device is an explicit scope choice, independent of what the 3D camera follows.
  const [target, setTarget] = useState<Target>();
  const [error, setError] = useState<AssistantKey>();
  const [waiting, setWaiting] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [folded, setFolded] = useState(0);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [archiveError, setArchiveError] = useState<AssistantKey>();
  const empty = folded===turns.length;
  const hint = useQuestionHint(visible && !!config && !editing && !waiting && !draft && empty);
  const example = !draft && empty ? t(hint.key) : '';
  const conversation = useRef<string | undefined>(undefined);
  const pending = useRef<AbortController | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const endContext = () => {
    pending.current?.abort();
    pending.current = null;
    forget(conversation.current);
    conversation.current = undefined;
    setError(undefined); setWaiting(false); setSaved(false);
  };
  const reset = () => {
    endContext();
    setFolded(turns.length);
    setConfirmClear(false);
    setTarget(undefined);
  };
  const clearArchive = async () => {
    if(!room || pending.current || clearing) return;
    const controller=pending.current=new AbortController();
    setClearing(true);
    try {
      await requestJson('/api/assistant/history/'+encodeURIComponent(room.id),{method:'DELETE',signal:controller.signal});
      if(controller.signal.aborted)return;
      conversation.current=undefined;
      setTurns([]);setFolded(0);setArchiveError(undefined);setError(undefined);
      setConfirmClear(false);
      box.current?.focus({preventScroll:true});
    } catch(e) {
      if(!controller.signal.aborted)setArchiveError(failure(e)==='error.inProgress'?'error.inProgress':'historyClearFailed');
    } finally {
      if(pending.current===controller){pending.current=null;setClearing(false);}
    }
  };
  useEffect(() => {
    const controller = new AbortController();
    const url=(admin ? adminPath : '/api/assistant')+(room ? '?roomId='+encodeURIComponent(room.id) : '');
    void requestJson<Opening>(url, { signal: controller.signal }).then(({history,historyUnavailable,...value}) => {
      if (!controller.signal.aborted) {
        if(history){setTurns(history);setFolded(0);}
        setArchiveError(historyUnavailable?'historyReadFailed':undefined);
        setConfig(value);
        setEditing(false);
      }
    }).catch(e => { if (!controller.signal.aborted) setError(failure(e)); });
    return () => {
      controller.abort();
      pending.current?.abort();
      forget(conversation.current);
      conversation.current = undefined;
    };
  }, [admin, reload, room?.id]);
  useEffect(() => {
    if (visible && config && !editing) box.current?.focus({preventScroll:true});
    if (!visible) {setEditing(false);setConfirmClear(false);}
  }, [config, editing, visible]);
  useEffect(() => {
    const area = log.current;
    if (area) area.scrollTop = waiting ? area.scrollHeight : (area.lastElementChild as HTMLElement | null)?.offsetTop ?? 0;
  }, [turns, waiting, visible]);

  const send = async (input=draft) => {
    const question = input.trim();
    if (!config?.enabled || !room || !question || pending.current || editing) return;
    const controller = pending.current = new AbortController();
    setError(undefined); setWaiting(true); setSaved(false);setConfirmClear(false);
    try {
      const result = await requestJson<Result>(chatPath, { method:'POST', signal:controller.signal,
        body: JSON.stringify({ question, roomId:room.id, deviceId:target?.id,
          language:locale(lang), revision:config.revision, conversation:conversation.current }) });
      if (controller.signal.aborted) return;
      conversation.current = result.conversation;
      if(result.historyUnavailable)setArchiveError('historySaveFailed');
      if(turns.length>=20)setFolded(n=>Math.max(0,n-1));
      setTurns(list => [...list.slice(-19), { ...result, question,
        scope:target ? 'device' : 'room', scopeName:(target ?? room).name }]);
      setDraft(current=>current.trim()===question ? '' : current);
    } catch(e) {
      if (!controller.signal.aborted) setError(failure(e));
    } finally {
      if (pending.current === controller) { pending.current = null; setWaiting(false); }
    }
  };

  // Receive another search without remounting the panel or replaying on reopen.
  useEffect(()=>{
    if (lastRequest.current===requestId) return;
    lastRequest.current=requestId;
    setDraft(initial.slice(0,1000));
    auto.current=autoSend && !pending.current && !editing;
  },[requestId,initial,autoSend,editing]);

  // Only the explicit Enter on a no-match search can schedule a single send.
  // Opening settings, retrying a failed load or re-enabling AI must never replay it.
  useEffect(()=>{
    if (!auto.current || (!config && !error && visible)) return;
    auto.current=false;
    if (config?.enabled && visible && !error) void send(initial);
  }, [config, error, visible, requestId, initial]);

  useEffect(()=>{
    if(!saved)return;
    const timer=window.setTimeout(()=>setSaved(false),2000);
    return ()=>window.clearTimeout(timer);
  },[saved]);

  const refresh = () => { reset(); setConfig(undefined); setRemoving(false); setReload(n => n + 1); };
  const removeLocked = async () => {
    if (!removing) { setRemoving(true); return; }
    setWaiting(true);
    try {
      const off = await requestJson<Settings>(adminPath,{method:'DELETE'});
      setConfig(off); setError(undefined);
    } catch(e) { setError(failure(e)); }
    finally { setWaiting(false); setRemoving(false); }
  };
  const errors = error && <div className={css.error} role="alert">{t(error)}
    {(!config || ['error.changed','error.disabled'].includes(error)) &&
      <button disabled={waiting} onClick={refresh}>{t(removing ? 'cancel' : 'retry')}</button>}
    {admin && !config && error === 'error.locked' &&
      <button disabled={waiting} onClick={() => void removeLocked()}>{t(removing ? 'confirm' : 'remove')}</button>}
    {error === 'error.expired' && <button onClick={reset}>{t('reset')}</button>}
  </div>;

  const fill=()=>{ setDraft(example);box.current?.focus({preventScroll:true}); };
  const back=()=>editing ? setEditing(false) : close();
  return <section className={css.panel} aria-label={t('title')} onKeyDown={e=>{
    if(e.key==='Escape' && !e.nativeEvent.isComposing && e.keyCode!==229) {
      e.preventDefault();e.stopPropagation();
      if(confirmClear){setConfirmClear(false);box.current?.focus();}else back();
    }
  }}>
    {(!config || editing || !room) && <header className={css.head}>
      <strong>{t(editing?'settings':'title')}</strong>
      <button type="button" onClick={back} aria-label={t('back')}>×</button>
    </header>}
    {!config ? errors || <p role="status">{t('loading')}</p> :
      editing && admin ? <AssistantSettings config={config} t={t} back={() => setEditing(false)}
        saved={value => {reset();setConfig(value);setEditing(false);setSaved(true);}}/> : <>
        {room && <form className={css.composer} onSubmit={e=>{e.preventDefault();void send();}}>
          <span className={css.spark} aria-hidden="true">
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor">
              <path d="M9 4Q10 12 18 13Q10 14 9 22Q8 14 0 13Q8 12 9 4M18 0Q19 5 24 6Q19 7 18 12Q17 7 12 6Q17 5 18 0"/>
            </svg>
          </span>
          <textarea aria-label={t('question')} placeholder={example || t('draft')} rows={1} maxLength={1000}
            value={draft} readOnly={waiting} ref={box} onChange={e=>setDraft(e.target.value)}
            data-fading={hint.fading} onKeyDown={e=>{
              if(e.nativeEvent.isComposing || e.keyCode===229 || waiting)return;
              if(e.key==='Tab' && example && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
                e.preventDefault();if(!e.repeat)fill();
              }
              if(e.key==='Enter' && !e.shiftKey) {
                e.preventDefault();e.stopPropagation();if(!e.repeat)void send();
              }
            }}/>
          {example && !waiting && <button type="button" className={css.tab} aria-label={t('example')+' · Tab'} onClick={fill}>Tab</button>}
          {waiting ? <button type="button" className={css.stop} onClick={()=>{
            pending.current?.abort();pending.current=null;setWaiting(false);
          }}>{t('stop')}</button> :
            draft.trim() && <button type="submit" className={css.send} aria-label={t('send')} disabled={!config.enabled}>
              <svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M10 16V4M4 10l6-6 6 6"/>
              </svg>
            </button>}
          <button type="button" className={css.dismiss} onClick={close} aria-label={t('close')}>×</button>
        </form>}
        <div className={css.scope}>
          {room && <select aria-label={t('scope')} disabled={(!device && !target) || waiting || clearing} value={target?.id ?? ''}
            onChange={e=>{endContext();setTarget(e.target.value ? device : undefined);}}>
            <option value="">{t('room')} · {room.name}</option>
            {target && target.id!==device?.id && <option value={target.id}>{t('device')} · {target.name}</option>}
            {device && <option value={device.id}>{t('device')} · {device.name}</option>}
          </select>}
          {config.enabled && <details className={css.policy}>
            <summary aria-label={t('service')}>{config.model}</summary>
            <small>{config.origin} · {t('disclosure')} {t('notice')}</small>
          </details>}
          {!empty && <button disabled={waiting || clearing} onClick={()=>{reset();setDraft('');box.current?.focus();}}>{t('new')}</button>}
          {(turns.length>0 || archiveError) && <button type="button" disabled={waiting || clearing}
            aria-label={t('clearHistory')} aria-expanded={confirmClear} onClick={()=>setConfirmClear(!confirmClear)}>
            <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 5h14M8 5V2.5h4V5M5 5l1 12h8l1-12M8.5 8v6M11.5 8v6"/>
            </svg>
          </button>}
          {admin && <button type="button" aria-label={t('settings')} disabled={waiting || clearing} onClick={()=>{setConfirmClear(false);setSaved(false);setEditing(true);}}>
            <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
              <path d="M2 6h3m4 0h9M2 14h9m4 0h3"/><circle cx="7" cy="6" r="2"/><circle cx="13" cy="14" r="2"/>
            </svg>
          </button>}
        </div>
        {confirmClear && room && <div className={css.clearHistory} role="group" aria-label={t('clearHistory')}>
          <strong>{room.name}</strong><span>{t('confirmHistory')}</span>
          <button disabled={clearing} onClick={()=>{setConfirmClear(false);box.current?.focus();}}>{t('cancel')}</button>
          <button disabled={clearing} onClick={()=>void clearArchive()}>{t(clearing?'saving':'clearHistory')}</button>
        </div>}
        {archiveError && <small role="alert" className={css.warning}>{t(archiveError)}</small>}
        {folded>0 && <button className={css.previous} type="button" onClick={()=>{setFolded(0);if(log.current)log.current.scrollTop=0;}}>{t('previous')} · {folded}</button>}
        {saved && <small role="status">{t('saved')}</small>}
        {!config.enabled && <small>{t(admin?'off':'unconfigured')}</small>}
        {!room && <small>{t('noRoom')}</small>}
        {config.enabled && config.origin?.startsWith('http:') && <small className={css.warning}>{t('http')}</small>}
        {(!empty || waiting) && <div className={css.history} role="log" aria-live="polite" ref={log}>
          {turns.slice(folded).map((result,i)=><Answer reuse={text=>{setDraft(text);box.current?.focus();}} key={result.observed+i} {...{result,t,deviceName,locate,camera,hasRack}}/>)}
          {waiting && <p role="status" className={css.wait}>{t('thinking')}</p>}
        </div>}
        {errors}
      </>}
  </section>;
}

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { requestJson } from '../../api/client';
import { assistantText, type AssistantKey } from '../../i18n/assistant';
import { locale } from '../../i18n/runtime';
import { OrderDialog } from '../OrderDialog';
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
type Props = AssistantContext & { room?: Target; lang: string; initial: string; close: () => void; locate: (id: string) => void };

// A reply can cite local references only. No model-generated commands or coordinates.
function CameraActions({result,deviceName,camera,hasRack,t}:Pick<Props,'deviceName'|'camera'|'hasRack'> & {result:Result;t:Translate}) {
  const refs = new Set(Array.from(result.answer.matchAll(/\[(D\d+)\]/g),match=>match[1]));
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
function Suggestions({t,choose}:{t:Translate;choose:(value:string)=>void}) {
  const [index,setIndex] = useState(0);
  const [paused,setPaused] = useState(false);
  const [hovered,setHovered] = useState(false);
  const [focused,setFocused] = useState(false);
  useEffect(()=>{
    if (paused || hovered || focused) return;
    const motion=window.matchMedia?.('(prefers-reduced-motion: reduce)');
    let timer: number | undefined;
    const schedule=()=>{
      window.clearInterval(timer);
      if (!motion?.matches && !document.hidden) timer=window.setInterval(()=>setIndex(n=>(n+1)%suggestions.length),6500);
    };
    schedule();
    document.addEventListener('visibilitychange',schedule);
    motion?.addEventListener('change',schedule);
    return ()=>{
      window.clearInterval(timer);
      motion?.removeEventListener('change',schedule);
      document.removeEventListener('visibilitychange',schedule);
    };
  },[hovered,focused,paused]);
  return <section className={css.starters} onPointerEnter={e=>{if(e.pointerType==='mouse')setHovered(true);}}
    onPointerLeave={()=>setHovered(false)} onFocus={()=>setFocused(true)}
    onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))setFocused(false);}}>
    <h3>{t('intro')}</h3>
    <button type="button" className={css.suggestion} onClick={()=>choose(t(suggestions[index]))}>
      {suggestions.map((key,i)=><span key={key} aria-hidden={i!==index}>{t(key)}</span>)}
      <i aria-hidden="true">↗</i>
    </button>
    <div className={css.dots}>
      {suggestions.map((key,i)=><button key={key} type="button" aria-label={t('example')+' '+(i+1)}
        aria-current={index===i} onClick={()=>setIndex(i)}/>)}
      <button type="button" className={css.pause} aria-label={t(paused?'play':'pause')}
        onClick={()=>setPaused(!paused)}>{paused?'▷':'Ⅱ'}</button>
    </div>
    <small>{t('local')}</small>
  </section>;
}

function Answer({ result, lang, t, deviceName, locate, camera, hasRack }: Pick<Props,'lang'|'deviceName'|'locate'|'camera'|'hasRack'> & { result: Result; t: Translate }) {
  const sources = new Map(result.devices.map(d => [d.ref, d.id]));
  const [expanded, setExpanded] = useState(false);
  const link = (ref: string, key: string | number) => {
    const id = sources.get(ref);
    const name = id && deviceName(id);
    return id && name ? <button key={key} className={css.link} type="button"
      onClick={() => locate(id)}>{ref} · {name}</button> : <span key={key}>[{ref}]</span>;
  };
  return <article>
    <div className={css.user}>{result.question}</div>
    <div className={css.answer}>{result.answer.split(/(\[D\d+\])/g).map((part,i) =>
      i % 2 ? link(part.slice(1,-1),i) : part)}</div>
    <CameraActions {...{result,deviceName,camera,hasRack,t}}/>
    <details className={css.sources} onToggle={e => setExpanded(e.currentTarget.open)}>
      <summary>{t('sources')} · {result.devices.length}/{result.total} · {new Date(result.observed).toLocaleTimeString(locale(lang))}</summary>
      {expanded && <div>{result.devices.map(({ref}) => link(ref,ref))}</div>}
    </details>
  </article>;
}

export default function AssistantPanel({admin, device, deviceName, locate, camera, hasRack, room, lang, initial, close}: Props) {
  const t: Translate = key => assistantText(lang,key);
  const [config, setConfig] = useState<Settings>();
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [reload, setReload] = useState(0);
  const [draft, setDraft] = useState(() => initial.slice(0,1000));
  const [deviceOnly, setDeviceOnly] = useState(!!device);
  const [error, setError] = useState<AssistantKey>();
  const [waiting, setWaiting] = useState(false);
  const [turns, setTurns] = useState<Result[]>([]);
  const conversation = useRef<string | undefined>(undefined);
  const pending = useRef<AbortController | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const reset = () => {
    pending.current?.abort();
    pending.current = null;
    forget(conversation.current);
    conversation.current = undefined;
    setError(undefined); setTurns([]); setWaiting(false); setSaved(false);
  };
  useEffect(() => {
    const controller = new AbortController();
    void requestJson<Settings>(admin ? adminPath : '/api/assistant', { signal: controller.signal }).then(value => {
      if (!controller.signal.aborted) {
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
  }, [admin, reload]);
  useEffect(() => {
    if (config?.enabled && !editing) box.current?.focus({preventScroll:true});
  }, [config, editing]);
  useEffect(() => {
    const area = log.current;
    if (area) area.scrollTop = waiting ? area.scrollHeight : (area.lastElementChild as HTMLElement | null)?.offsetTop ?? 0;
  }, [turns, waiting]);

  const send = async () => {
    const question = draft.trim();
    if (!config?.enabled || !room || !question || pending.current || editing) return;
    const controller = pending.current = new AbortController();
    setError(undefined); setWaiting(true); setSaved(false);
    try {
      const result = await requestJson<Result>(chatPath, { method:'POST', signal:controller.signal,
        body: JSON.stringify({ question, roomId:room.id, deviceId:deviceOnly ? device?.id : undefined,
          language:locale(lang), revision:config.revision, conversation:conversation.current }) });
      if (controller.signal.aborted) return;
      conversation.current = result.conversation;
      setTurns(list => [...list.slice(-19), { ...result, question }]);
      setDraft('');
    } catch(e) {
      if (!controller.signal.aborted) setError(failure(e));
    } finally {
      if (pending.current === controller) { pending.current = null; setWaiting(false); box.current?.focus({preventScroll:true}); }
    }
  };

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
  const tools = !editing && config && <>
    {turns.length > 0 && <button disabled={waiting} onClick={() => {reset();setDraft('');box.current?.focus();}}>{t('new')}</button>}
    {admin && <button type="button" disabled={waiting} onClick={() => { setSaved(false); setEditing(true); }}>{t('settings')}</button>}
  </>;
  const errors = error && <div className={css.error} role="alert">{t(error)}
    {(!config || ['error.changed','error.disabled'].includes(error)) &&
      <button disabled={waiting} onClick={refresh}>{t(removing ? 'cancel' : 'retry')}</button>}
    {admin && !config && error === 'error.locked' &&
      <button disabled={waiting} onClick={() => void removeLocked()}>{t(removing ? 'confirm' : 'remove')}</button>}
    {error === 'error.expired' && <button onClick={reset}>{t('reset')}</button>}
  </div>;

  return createPortal(<OrderDialog title={t(editing ? 'settings' : 'title')} close={close} tools={tools}>
    {!config ? errors || <p role="status">{t('loading')}</p> :
      editing && admin ? <AssistantSettings config={config} t={t} back={() => setEditing(false)}
        saved={value => {reset();setConfig(value);setEditing(false);setSaved(true);}}/> : <>
        {saved && <small role="status">{t('saved')}</small>}
        {!config.enabled && <p>{t(admin ? 'off' : 'unconfigured')}</p>}
        {!room ? <p>{t('noRoom')}</p> : <>
          <div className={css.scope}>
            <select aria-label={t('scope')} disabled={!device || waiting} value={deviceOnly && device ? 'device' : 'room'}
              onChange={e => { reset(); setDeviceOnly(e.target.value === 'device'); }}>
              <option value="room">{t('room')} · {room.name}</option>
              {device && <option value="device">{t('device')} · {device.name}</option>}
            </select>
            {config.enabled && <small>{config.model} · {config.origin}</small>}
          </div>
          <div className={css.history} role="log" aria-live="polite" ref={log}>
            {turns.length === 0 && !waiting && <Suggestions t={t} choose={value=>{setDraft(value);box.current?.focus();}}/>}
            {turns.map((result,i) => <Answer key={result.observed + i} {...{result,lang,t,deviceName,locate,camera,hasRack}}/>)}
            {waiting && <p role="status" className={css.wait}>{t('thinking')}</p>}
          </div>
          {errors}
          <form className={css.composer} onSubmit={e => {e.preventDefault(); void send();}}>
            <textarea aria-label={t('question')} placeholder={t('draft')} rows={2} maxLength={1000} value={draft}
              readOnly={waiting} ref={box} onChange={e => setDraft(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                  e.preventDefault(); if (!e.repeat) void send();
                }
              }}/>
            {waiting ? <button type="button" onClick={() => {
              pending.current?.abort(); pending.current=null; setWaiting(false);
            }}>{t('stop')}</button> : <button type="submit" className={css.primary} disabled={!config.enabled || !draft.trim()}>{t('send')}</button>}
          </form>
          <small>{t('disclosure')} {t('notice')}</small>
          {config.origin?.startsWith('http:') && <small className={css.warning}>{t('http')}</small>}
        </>}
      </>}
  </OrderDialog>,document.body);
}

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { requestJson } from '../../api/client';
import { adminPath, failure, type Settings, type Translate } from './assistantApi';
import css from './AssistantPanel.module.css';

type Props = { config: Settings; t: Translate; saved: (config: Settings) => void; back: () => void };
type Catalog = { models: string[]; partial: boolean };

function ModelField({ initial, catalog, t, busy, detect, onPick }: {
  initial?: string; catalog?: Catalog; t: Translate; busy: boolean; detect: () => void; onPick: () => void;
}) {
  const id = useId();
  const [value, setValue] = useState(initial ?? '');
  const [expanded, setExpanded] = useState(false);
  const [cursor, setCursor] = useState(-1);
  const input = useRef<HTMLInputElement>(null);
  const options = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const names = catalog?.models ?? [];
  const items = expanded ? names.filter(name => name.toLowerCase().includes(query)).slice(0, 50) : [];
  const open = items.length > 0;
  function browse() { setExpanded(true); setQuery(''); setCursor(-1); }
  useEffect(() => {
    if (!catalog?.models.length) { setExpanded(false); return; }
    input.current?.focus();
    input.current?.select();
    browse();
  }, [catalog]);
  useEffect(() => {
    if (cursor >= 0) options.current?.children[cursor]?.scrollIntoView?.({block:'nearest'});
  }, [cursor]);
  function pick(name: string) {
    input.current?.focus();
    setValue(name);
    onPick();
    setExpanded(false);
  }
  return <div className={css.modelField}>
    <div className={css.modelHeading}>
      <label htmlFor={id}>{t('model')}{!!names.length && ' · ' + names.length}</label>
      <button type="button" onClick={detect}>{t(busy ? 'detecting' : 'detect')}</button>
    </div>
    <input id={id} ref={input} name="model" autoComplete="off" required maxLength={150} spellCheck={false}
      placeholder={t('manual')} value={value} role="combobox" aria-expanded={open} aria-autocomplete="list"
      aria-controls={open ? id+'-list' : undefined}
      aria-activedescendant={open && cursor>=0 ? id+'-'+cursor : undefined}
      onFocus={browse} onClick={()=>{if(!expanded)browse();}}
      onBlur={()=>{setExpanded(false);setCursor(-1);}}
      onChange={e=>{setQuery(e.target.value.trim().toLowerCase()); setValue(e.target.value); setExpanded(true); setCursor(-1);}}
      onKeyDown={e=>{
        if(e.nativeEvent.isComposing || e.keyCode===229 || !names.length) return;
        if(e.key==='Escape' && expanded) {e.stopPropagation(); e.preventDefault(); setExpanded(false);}
        if(e.key==='Enter' && open && cursor>=0) {e.preventDefault(); pick(items[cursor]);}
        if(e.key==='ArrowDown' || e.key==='ArrowUp') {
          e.preventDefault();
          if(!open) {browse(); return;}
          setCursor(i=>e.key==='ArrowDown' ? Math.min(i+1, items.length-1) : Math.max(i-1,0));
        }
      }}/>
    {open && <div ref={options} className={css.modelList} role="listbox" id={id+'-list'} aria-label={t('model')}>
      {items.map((name,i)=><div key={name} id={id+'-'+i} role="option" aria-selected={cursor===i}
        onMouseDown={e=>e.preventDefault()} onClick={()=>pick(name)}>{name}</div>)}
    </div>}
    {catalog && <small role="status">{t(!names.length ? 'noModels' : catalog.partial ? 'partial' : 'catalogHint')}</small>}
  </div>;
}

export default function AssistantSettings({config, t, saved, back}: Props) {
  const [task, setTask] = useState('');
  const busy = !!task;
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState('');
  const [tested, setTested] = useState(false);
  const [catalog, setCatalog] = useState<Catalog>();
  const [clear, setClear] = useState(false);
  const [http, setHttp] = useState(config.endpoint?.startsWith('http:'));
  const pending = useRef<AbortController | null>(null);
  const secret = useRef<HTMLInputElement>(null);
  const endpoint = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const feedback = useRef<HTMLDivElement>(null);
  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => {
    if (error || tested) feedback.current?.scrollIntoView?.({block:'nearest'});
  }, [error, tested]);
  const run = async (action: string) => {
    if (pending.current || !form.current) return;
    const data = new FormData(form.current);
    const controller = pending.current = new AbortController();
    setTask(action); setError(''); setTested(false);
    const target = {
      endpoint: String(data.get('endpoint')).trim(), apiKey: String(data.get('key') || '').trim(), clearKey: clear,
    };
    try {
      if (action === 'models') {
        setCatalog(undefined);
        const result = await requestJson<Catalog>(adminPath + '/models', {
          method: 'POST', signal:controller.signal, body: JSON.stringify(target),
        });
        if (!controller.signal.aborted) setCatalog(result);
        return;
      }
      const test = action === 'test';
      const result = await requestJson<Settings>(adminPath + (test ? '/test' : ''), {
        method: confirm ? 'DELETE' : test ? 'POST' : 'PUT', signal: controller.signal,
        body: confirm ? undefined : JSON.stringify({
          ...target, model: String(data.get('model')).trim(), enabled: data.has('enabled'),
          modelRouting:data.has('routing'), legacyTokens: data.has('legacy'), maxTokens: Number(data.get('limit')), guidance: data.get('guidance'),
          timeoutSeconds: Number(data.get('timeout')), historyTurns: Number(data.get('history')),
          temperature: data.get('temperature') ? Number(data.get('temperature')) : undefined,
        }),
      });
      if (controller.signal.aborted) return;
      if (test) setTested(true);
      else saved(result);
    } catch (e) { if (!controller.signal.aborted) setError(t(failure(e))); }
    finally { pending.current = null; setTask(''); }
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void run((event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') || 'save');
  };

  return <form ref={form} className={css.settings} onSubmit={submit} onChange={() => { setError(''); setTested(false); }}
    autoComplete="off" aria-busy={busy}>
    <fieldset disabled={busy || confirm} hidden={confirm}>
      <label className={css.toggle}><input type="checkbox" name="enabled" defaultChecked={config.enabled}/>{t('enable')}</label>
      <label>{t('endpoint')}<input type="url" name="endpoint" ref={endpoint} placeholder="https://api.openai.com/v1"
        required maxLength={512} defaultValue={config.endpoint} spellCheck={false}
        onChange={e => {setHttp(e.target.value.trim().startsWith('http:'));setCatalog(undefined);}}/></label>
      {(http || window.isSecureContext === false) && <small className={css.warning}>{t('http')}</small>}
      <label>{t('key')}<input type="password" name="key" autoComplete="new-password" maxLength={2048}
        ref={secret} onChange={()=>setCatalog(undefined)} disabled={clear} placeholder={config.hasKey ? t('keep') : t('optional')}/></label>
      {config.hasKey && <label className={css.toggle}><input type="checkbox" checked={clear}
        onChange={e => { setClear(e.target.checked); setCatalog(undefined); if (secret.current) secret.current.value = ''; }}/>{t('clearKey')}</label>}
      <ModelField initial={config.model} t={t} catalog={catalog} onPick={()=>{setTested(false);setError('');}} busy={task==='models'}
        detect={()=>{if(endpoint.current?.reportValidity())void run('models');}}/>
      <details onInvalidCapture={e=>{e.currentTarget.open=true;}}>
        <summary>{t('advanced')}</summary>
        <div className={css.parameters}>
          <label>{t('limit')}<input name="limit" type="number" min={128} max={4096} required
            defaultValue={config.maxTokens ?? 900}/></label>
          <label>{t('timeout')}<input type="number" name="timeout" min={10} max={120} required
            defaultValue={config.timeoutSeconds ?? 45}/></label>
          <label>{t('temperature')}<input type="number" name="temperature" min={0} max={2} step="any"
            placeholder={t('default')} defaultValue={config.temperature}/></label>
          <label>{t('history')}<input type="number" name="history" min={0} max={3} required
            defaultValue={config.historyTurns ?? 3}/></label>
        </div>
        <small>{t('parameterHint')}</small>
        <label className={css.toggle}><input type="checkbox" name="routing" defaultChecked={config.modelRouting!==false}/>{t('routing')}</label>
        <small>{t('routingHint')}</small>
        <label className={css.toggle}><input type="checkbox" name="legacy" defaultChecked={config.legacyTokens}/>{t('legacy')}</label>
        <small>{t('legacyHint')}</small>
        <label>{t('guidance')}<textarea name="guidance" rows={2} maxLength={400} placeholder={t('preference')}
          defaultValue={config.guidance}/></label>
        <small>{t('policy')}</small>
        {config.endpoint && <button type="button" className={css.remove} onClick={() => setConfirm(true)}>{t('remove')}</button>}
      </details>
    </fieldset>
    <div ref={feedback}>
      {error ? <p role="alert" className={css.warning}>{error}</p> : !confirm &&
        <small role="status">{t(tested ? 'success' : 'probe')}</small>}
    </div>
    {confirm ? <footer>
      <button type="button" disabled={busy} onClick={() => setConfirm(false)}>{t('cancel')}</button>
      <button type="submit" className={css.remove} disabled={busy} formNoValidate>{t('confirm')}</button>
    </footer> : <footer>
      <button type="button" disabled={busy} onClick={back}>{t('back')}</button>
      <button type="submit" disabled={busy} value="test">{t(task==='test'?'saving':'test')}</button>
      <button type="submit" disabled={busy} className={css.primary}>{t(task==='save' ? 'saving' : 'save')}</button>
    </footer>}
  </form>;
}

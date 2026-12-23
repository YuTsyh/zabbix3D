import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { requestJson } from '../../api/client';
import { adminPath, failure, type Settings, type Translate } from './assistantApi';
import css from './AssistantPanel.module.css';

type Props = { config: Settings; t: Translate; saved: (config: Settings) => void; back: () => void };
type Catalog = { models: string[]; partial: boolean };

function Help({ name, children }: { name: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const native = typeof HTMLElement.prototype.showPopover === 'function';
  const trigger = useRef<HTMLButtonElement>(null);
  const note = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const box = note.current;
    const button = trigger.current;
    if (!box || !button) return;
    if (!open) {
      box.hidePopover?.();
      return;
    }
    // The top layer escapes the scroll container while remaining part of the toolbar.
    box.showPopover?.();
    const rect = button.getBoundingClientRect();
    const gap = 7, edge = 12;
    const center = rect.left + rect.width / 2;
    const left = Math.max(edge, Math.min(center - 36, window.innerWidth - box.offsetWidth - edge));
    const above = rect.top - edge - gap;
    const below = window.innerHeight - rect.bottom - edge - gap;
    const up = below < box.offsetHeight && above > below;
    box.style.maxHeight = Math.max(0, up ? above : below) + 'px';
    box.style.left = left + 'px';
    box.style.top = (up ? rect.top - gap - box.offsetHeight : rect.bottom + gap) + 'px';
    box.style.transformOrigin = (center - left) + 'px ' + (up ? 'bottom' : 'top');
    const dismiss = () => setOpen(false);
    const outside = (e: Event) => {
      if (!box.contains(e.target as Node) && !button.contains(e.target as Node)) dismiss();
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return;
      e.preventDefault();
      e.stopPropagation();
      box.dataset.instant = 'true';
      dismiss();
      button.focus({preventScroll:true});
    };
    document.addEventListener('keydown', escape, true);
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside, true);
    document.addEventListener('scroll', outside, true);
    window.addEventListener('resize', dismiss);
    return () => {
      document.removeEventListener('keydown', escape, true);
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside, true);
      document.removeEventListener('scroll', outside, true);
      window.removeEventListener('resize', dismiss);
      box.style.maxHeight = '';
    };
  }, [open]);

  return <>
    <button ref={trigger} type="button" className={css.info} aria-label={name+' · ⓘ'} aria-expanded={open}
      aria-controls={id} aria-describedby={open ? id : undefined} onClick={e=>{
        if (note.current) note.current.dataset.instant = String(e.detail === 0);
        setOpen(!open);
      }}>
      <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
        <circle cx="10" cy="10" r="8"/><path d="M10 9v5M10 5.5v1.7"/>
      </svg>
    </button>
    <small ref={note} className={css.tip} popover={native ? "manual" : undefined} id={id} role="tooltip"
      hidden={!open && !native}>{children}</small>
  </>;
}

function originOf(value:string) {
  try {
    const url=new URL(value);
    if(['http:','https:'].includes(url.protocol) && !url.username && !url.password)return url.origin;
  }catch { /* Keep the example while the address is incomplete. */ }
  return 'http://127.0.0.1:11434';
}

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
      <button type="button" onClick={detect}>
        <svg width="15" height="15" viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
          <path d="M17 8a7 7 0 0 0-12-3L3 7m0-5v5h5M3 12a7 7 0 0 0 12 3l2-2m0 5v-5h-5"/>
        </svg>
        {t(busy ? 'detecting' : 'detect')}</button>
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
    {catalog && (!names.length || catalog.partial) && <small role="status">{t(!names.length ? 'noModels' : 'partial')}</small>}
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
  const [address, setAddress] = useState(config.endpoint ?? '');
  const http=/^http:/i.test(address);
  const pending = useRef<AbortController | null>(null);
  const secret = useRef<HTMLInputElement>(null);
  const endpoint = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => () => pending.current?.abort(), []);
  useLayoutEffect(() => {
    if (busy) return;
    const target = confirm ? 'footer button[type=button]' : '[role=tab][aria-selected=true]';
    form.current?.querySelector<HTMLButtonElement>(target)?.focus({preventScroll:true});
  }, [confirm, busy]);
  const run = async (action: string) => {
    if (pending.current || !form.current) return;
    const data = new FormData(form.current);
    const controller = pending.current = new AbortController();
    setTask(action); setError(''); setTested(false);
    const apiKey = String(data.get('key') || '').trim();
    const target = {
      endpoint: String(data.get('endpoint')).trim(), apiKey, clearKey: clear && !apiKey,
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
          // Existing installations may have provider-specific overrides. Omit unset values for server defaults.
          modelRouting: config.modelRouting, legacyTokens: config.legacyTokens,
          maxTokens: Number(data.get('limit')), guidance: data.get('guidance'),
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

  const prefix = useId();
  const [page, setPage] = useState<'connection' | 'advanced'>('connection');
  const [draftKey, setDraftKey] = useState(false);
  const stored = config.hasKey && !clear && !draftKey;
  const removing = clear && !draftKey;
  const resetKey = () => {
    if (secret.current) secret.current.value = '';
    setDraftKey(false);
    setClear(!!config.hasKey && !removing);
    setError('');
    setTested(false);
    setCatalog(undefined);
    secret.current?.focus();
  };

  return <form ref={form} className={css.settings} onSubmit={submit} onChange={() => { setError(''); setTested(false); }}
    autoComplete="off" aria-label={t('settings')} aria-busy={busy}
    onKeyDown={e=>{
      if (confirm && e.key==='Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (!busy) setConfirm(false);
      }
    }}
    onInvalidCapture={e=>{
      const input = e.target as HTMLInputElement;
      const pane = input.closest<HTMLElement>('[role=tabpanel]');
      if (!pane?.hidden) return;
      e.preventDefault();
      if (input === form.current?.querySelector('input:invalid')) {
        setPage(pane.id === prefix+'advanced' ? 'advanced' : 'connection');
        requestAnimationFrame(() => { if (input.isConnected && !pane.hidden) input.reportValidity(); });
      }
    }}>
    <header className={css.settingsHead}>
      <strong>{t('settings')}</strong>
      <label className={css.access} hidden={confirm}>{t('enable')}
        <input disabled={busy} type="checkbox" name="enabled" defaultChecked={config.enabled}/>
      </label>
      <button type="button" onClick={back} aria-label={t('back')}>×</button>
    </header>
    <div className={css.nav} hidden={confirm}>
      <div role="tablist" aria-label={t('settings')} className={css.tabs}>
        {(['connection','advanced'] as const).map((tab,index)=>
          <button type="button" role="tab" key={tab} id={prefix+tab+'Tab'} aria-controls={prefix+tab}
            aria-selected={page===tab} tabIndex={page===tab ? 0 : -1} disabled={busy}
            onClick={()=>setPage(tab)} onKeyDown={e=>{
              if (!['ArrowLeft','ArrowRight','Home','End'].includes(e.key)) return;
              e.preventDefault();
              const next = e.key==='Home' ? 0 : e.key==='End' ? 1 : 1-index;
              setPage(next===0 ? 'connection' : 'advanced');
              e.currentTarget.parentElement?.querySelectorAll('button')[next].focus();
            }}>{t(tab)}</button>)}
      </div>
      {config.endpoint && page==='advanced' && <button type="button" className={css.remove} disabled={busy}
        onClick={()=>{setError('');setTested(false);setConfirm(true);}}>{t('remove')}</button>}
    </div>
    <fieldset disabled={busy || confirm} hidden={confirm}>
      <div role="tabpanel" className={css.pane} id={prefix+'connection'} aria-labelledby={prefix+'connectionTab'}
        hidden={page!=='connection'}>
        <div className={css.field}>
          <div className={css.caption}>
            <label htmlFor={prefix+'endpoint'}>{t('endpoint')}</label>
            <Help name={t('endpoint')}>{t('originHint')}<code>LLM_ALLOWED_ORIGINS={originOf(address)}</code>{t('originRestart')}</Help>
          </div>
          <input id={prefix+'endpoint'} type="url" name="endpoint" ref={endpoint} placeholder="https://api.openai.com/v1"
            required maxLength={512} defaultValue={config.endpoint} spellCheck={false}
            onChange={e => {setAddress(e.target.value.trim());setCatalog(undefined);}}/>
          {(http || window.isSecureContext === false) && <small className={css.warning}>{t(http?'http':'httpPage')}</small>}
        </div>
        <div className={css.field}>
          <div className={css.caption}>
            <label htmlFor={prefix+'key'}>{t('key')}</label>
            <small id={prefix+'keyStatus'} role="status" className={removing ? css.warning : undefined}>
              {removing ? t('pendingRemoval') : stored ? t('keep') : null}
            </small>
          </div>
          <div className={css.credential}>
            <input id={prefix+'key'} type="password" name="key" autoComplete="new-password" maxLength={2048}
              aria-describedby={prefix+'keyStatus'} data-stored={!!stored} ref={secret}
              onChange={e=>{setDraftKey(!!e.target.value.trim());setCatalog(undefined);}}
              placeholder={stored ? '••••••••••••' : t('optional')}/>
            {(draftKey || stored || removing) && <button type="button" onClick={resetKey}
              aria-label={t(removing ? 'undoKey' : 'clearKey')}>
              {removing ? t('undo') :
                <svg width="16" height="16" viewBox="0 0 16 16" stroke="currentColor" fill="none"
                  strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><path d="m4 4 8 8m0-8-8 8"/></svg>}
            </button>}
          </div>
        </div>
        <ModelField initial={config.model} t={t} catalog={catalog} onPick={()=>{setTested(false);setError('');}} busy={task==='models'}
          detect={()=>{if(endpoint.current?.reportValidity())void run('models');}}/>
      </div>
      <div role="tabpanel" className={css.pane} id={prefix+'advanced'} aria-labelledby={prefix+'advancedTab'}
        hidden={page!=='advanced'}>
        <div className={css.parameters}>
          <label className={css.field} htmlFor={prefix+'limit'}>{t('limit')}
            <span className={css.quantity}>
              <input id={prefix+'limit'} name="limit" type="number" min={128} max={4096} required defaultValue={config.maxTokens ?? 900}/>
              <span>tokens</span>
            </span>
          </label>
          <label className={css.field} htmlFor={prefix+'timeout'}>{t('timeout')}
            <span className={css.quantity}>
              <input id={prefix+'timeout'} type="number" name="timeout" min={10} max={120} required defaultValue={config.timeoutSeconds ?? 45}/>
              <span>{t('seconds')}</span>
            </span>
          </label>
          <div className={css.field}>
            <div className={css.caption}>
              <label htmlFor={prefix+'temperature'}>{t('temperature')}</label>
              <Help name={t('temperature')}>{t('parameterHint')}</Help>
            </div>
            <input id={prefix+'temperature'} type="number" name="temperature" min={0} max={2} step="any"
              placeholder={t('default')} defaultValue={config.temperature}/>
          </div>
          <div className={css.field}>
            <span id={prefix+'history'}>{t('history')}</span>
            <div role="radiogroup" className={css.turns} aria-labelledby={prefix+'history'}>
              {[0,1,2,3].map(n=><label key={n}>
                <input type="radio" name="history" value={n} defaultChecked={(config.historyTurns ?? 3)===n}/>
                <span>{n}</span>
              </label>)}
            </div>
          </div>
        </div>
        <label className={css.field}>{t('guidance')}
          <textarea name="guidance" rows={2} maxLength={400} placeholder={t('preference')} defaultValue={config.guidance}/>
        </label>
      </div>
    </fieldset>
    {confirm && <p className={css.confirm}>{t('removePrompt')}</p>}
    <div className={css.feedback} hidden={!error && !tested}>
      {error ? <p role="alert" className={css.warning}>{error}</p> : tested &&
        <small role="status">{t('success')}</small>}
    </div>
    {confirm ? <footer>
      <button type="button" disabled={busy} onClick={() => setConfirm(false)}>{t('cancel')}</button>
      <button type="submit" className={css.remove} disabled={busy} formNoValidate>{t('confirm')}</button>
    </footer> : <footer>
      <button type="button" disabled={busy} onClick={back}>{t('cancel')}</button>
      <button type="submit" disabled={busy} value="test">{t(task==='test'?'saving':'test')}</button>
      <button type="submit" disabled={busy} className={css.primary}>{t(task==='save' ? 'saving' : 'save')}</button>
    </footer>}
  </form>;
}

import { systemLogText } from '../i18n/systemLog';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { displayTime, zoneLabel } from '../lib/displayTime';
import { useLanguage } from '../context/LanguageContext';
import { CloseIcon, RefreshIcon, SearchIcon } from './Icons';
import { usePanelDialog } from './usePanelDialog';
import { dayOffset, formatEvent, groupEvents, label, type LogEvent, type LogRow } from './systemLogData';
import styles from './SystemLog.module.css';

const paths: Record<string, string> = {
  log: 'M7 3h13v18H7zM4 7h5M4 12h5M4 17h5M12 8h5M12 12h5M12 16h3',
  access: 'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21v-2a8 5 0 0 1 16 0v2',
  assets: 'M3 4h18v6H3zM3 14h18v6H3zM6 7h2M6 17h2',
  monitoring: 'M2 12h5l3-9 4 18 3-9h5',
  import: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  arrow: 'm9 6 6 6-6 6',
  calendar: 'M3 5h18v16H3zM7 3v4M17 3v4M3 10h18'
};

function Icon({ name }: { name: string }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name] ?? paths.log} /></svg>;
}

const easing = 'cubic-bezier(.23,1,.32,1)';
const animateClick = (detail:number) => detail > 0 && !!Element.prototype.animate &&
  !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

function Detail({ text, lang }: { text: string; lang: string }) {
  const line = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  const animation = useRef<Animation | null>(null);
  function toggle(detail:number) {
    const el = line.current!;
    const from = el.getBoundingClientRect().height;
    animation.current?.cancel();
    if (animateClick(detail)) {
      const to = open ? parseFloat(getComputedStyle(el).lineHeight) : el.scrollHeight;
      animation.current = el.animate([{maxHeight:from+'px'}, {maxHeight:to+'px'}],{duration:180,easing});
    }
    setOpen(current=>!current);
  }
  useLayoutEffect(() => {
    const el = line.current!;
    const measure = () => {
      if (el.dataset.open!=='true') setLong(el.scrollWidth>el.clientWidth || el.scrollHeight>el.clientHeight);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [text]);
  return <div className={styles.detail}>
    <span ref={line} data-open={open}>{text}</span>
    {(long || open) && <button aria-expanded={open} onClick={e=>toggle(e.detail)}>
      {open ? (systemLogText(lang, 'systemLog.less')) : (systemLogText(lang, 'systemLog.more'))}
    </button>}
  </div>;
}

function EventRow({ row, lang }: { row: LogEvent; lang: string }) {
  return <li className={styles.row}>
    <time dateTime={row.occurredAt}>{row.time}</time>
    <span className={styles.kind} data-kind={row.category}><Icon name={row.category} />{row.categoryLabel}</span>
    <div className={styles.event}>
      <strong data-action={row.action}>{row.actionLabel}</strong>
      {row.detail && <Detail text={row.detail} lang={lang} />}
    </div>
    <span className={styles.user}>{row.user}</span>
    <bdi className={styles.ip}>{row.ip || '—'}</bdi>
  </li>;
}

// Retain only the closing day for its brief exit. Reverse an in-flight
// animation from its current height when the operator clicks twice.
function DayRows({open, slide, events, lang}:{
  open:boolean; slide:boolean; events:LogEvent[]; lang:string;
}) {
  const list = useRef<HTMLUListElement>(null);
  const [retained,setRetained] = useState(open);
  const previous = useRef(open);
  const motion = useRef<Animation | null>(null);
  useLayoutEffect(()=>{
    if (previous.current===open) return;
    previous.current=open;
    const el=list.current;
    const running=motion.current;
    const from=running && el ? el.getBoundingClientRect().height : open ? 0 : el?.scrollHeight ?? 0;
    const opacity=running && el ? Number(getComputedStyle(el).opacity) : open ? 0 : 1;
    running?.cancel();
    motion.current=null;
    if (!slide || !el || !el.animate) {setRetained(open);return;}
    if (open) setRetained(true);
    const player=el.animate([
      {height:from+'px',opacity},
      {height:(open?el.scrollHeight:0)+'px',opacity:open?1:0}
    ],{duration:open?200:150,easing,fill:open?"none":"forwards"});
    motion.current=player;
    player.onfinish=()=>{
      if (motion.current!==player) return;
      motion.current=null;
      if(!open)setRetained(false);
    };
  },[open,slide]);
  useLayoutEffect(()=>()=>{ motion.current?.cancel();motion.current=null; },[]);
  if (!open && !retained) return null;
  return <ul className={styles.entries} ref={list} inert={!open} aria-hidden={!open}>
    {events.map(row=><EventRow key={row.id} row={row} lang={lang}/>)}
  </ul>;
}

interface Filters { category: string; days: number; query: string; lang: string }
interface Page { events: LogRow[]; nextBefore: number | null }
const batchSize = 250;

function Results({ category, days, query, lang, clear }: Filters & { clear: () => void }) {
  const [page, setPage] = useState<Page | null>(null);
  const [error, setError] = useState(false);
  const [limit, setLimit] = useState(query ? batchSize : 1);
  const [mode, setMode] = useState<'first' | 'all' | 'none'>('first');
  const [overrides, setOverrides] = useState<Record<string, boolean>>({});
  const scroll = useRef<HTMLDivElement>(null);
  const [slideDay,setSlideDay] = useState<string>();
  const today = displayTime(Date.now(), true).slice(0, 10);
  const since = days ? dayOffset(today, 1 - days) : '';
  const rows = useMemo(() => page?.events.map(row => formatEvent(row, lang)) ?? [], [page, lang]);
  const { groups, count } = useMemo(() => groupEvents(rows, query, since, today, lang), [rows, query, since, today, lang]);
  const more = page?.nextBefore != null && rows.length > 0 && rows[rows.length - 1].day >= since;


  useLayoutEffect(() => {
    setSlideDay(undefined);
    setLimit(query ? batchSize : 1);
    setMode('first');
    setOverrides({});
    setError(false);
    if (scroll.current) scroll.current.scrollTop = 0;
  }, [query, since]);

  // Search the already loaded pages first. Limit background reads on large histories.
  const busy = !error && (!page || (more && rows.length < limit));
  useEffect(() => {
    if (!busy) return;
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (category) params.set('category', category);
    if (page?.nextBefore) params.set('before', String(page.nextBefore));
    async function fetchPage() {
      try {
        const response = await fetch('/api/admin/system-logs?' + params, { signal: controller.signal, cache: 'no-store' });
        if (!response.ok) throw new Error();
        const next: Page = await response.json();
        if (controller.signal.aborted) return;
        if (next.nextBefore && (!next.events.length || next.nextBefore === page?.nextBefore)) throw new Error();
        setPage(prev => ({ events: (prev?.events ?? []).concat(next.events), nextBefore: next.nextBefore }));
      } catch {
        if (!controller.signal.aborted) setError(true);
      }
    }
    void fetchPage();
    return () => controller.abort();
  }, [busy, category, page]);

  const expanded = (date: string) => overrides[date] ?? (mode === 'all' || (mode === 'first' && date === groups[0]?.date));
  const allOpen = groups.length > 0 && groups.every(group => expanded(group.date));
  const filtered = Boolean(query || days || category);
  return <>
    <div className={styles.columns} aria-hidden="true">
      {([systemLogText(lang, 'systemLog.time'), systemLogText(lang, 'systemLog.category'), systemLogText(lang, 'systemLog.eventAndDetails'), systemLogText(lang, 'systemLog.user'), systemLogText(lang, 'systemLog.sourceIp')])
        .map(title => <span key={title}>{title}</span>)}
    </div>
    <div ref={scroll} className={styles.scroll} tabIndex={0} role="region" aria-label={systemLogText(lang, 'systemLog.logEntries')}>
      {groups.map(({ date, title, events, failures }) => {
        const open = expanded(date);
        const partial = more && date === rows[rows.length - 1].day;
        return <section key={date} data-log-day={date}>
          <h3><button className={styles.day} aria-expanded={open} onClick={event => {
            // Keep the same date in view when collapsing a sticky heading.
            const section = event.currentTarget.closest('section');
            if (open && section && scroll.current) {
              const offset = section.getBoundingClientRect().top - scroll.current.getBoundingClientRect().top;
              if (offset < 0) scroll.current.scrollTop += offset;
            }
            setSlideDay(animateClick(event.detail) ? date : undefined);
            setOverrides(prev => ({ ...prev, [date]: !(prev[date] ?? open) }));
          }}>
            <Icon name="arrow" />{title}
            <span className={styles.count}>{events.length}{partial && '+'}{systemLogText(lang, 'systemLog.events')}</span>
            {failures > 0 && <span className={styles.failure}>{systemLogText(lang, 'systemLog.outages')} {failures}</span>}
          </button></h3>
          <DayRows open={open} slide={slideDay===date} events={events} lang={lang}/>
        </section>;
      })}
      {!groups.length && !busy && !error && <div className={styles.empty}>
        <Icon name="log" />
        {more ? (systemLogText(lang, 'systemLog.noMatchesInTheEventsLoadedSo'))
          : filtered ? (systemLogText(lang, 'systemLog.noMatchingEvents')) : (systemLogText(lang, 'systemLog.noEventsYet'))}
        {filtered && <button onClick={clear}>{systemLogText(lang, 'systemLog.clearFilters')}</button>}
      </div>}
    </div>
    <footer className={styles.footer}>
      {error ? <span role="alert">{systemLogText(lang, 'systemLog.couldNotLoadEvents')}</span> :
        <span role="status">{busy ? (systemLogText(lang, 'systemLog.loading')) :
          query ? (systemLogText(lang, 'systemLog.matches', { count, rows: rows.length }))
          : (systemLogText(lang, 'systemLog.loadedCount', { amount: count }))}</span>}
      {groups.length > 0 && <button onClick={event => {
        setSlideDay(animateClick(event.detail) ? groups[0]?.date : undefined);
        setOverrides({});
        setMode(allOpen ? 'none' : 'all');
        if (scroll.current) scroll.current.scrollTop = 0;
      }}>{allOpen ? (systemLogText(lang, 'systemLog.collapseAll')) : (systemLogText(lang, 'systemLog.expandAll'))}</button>}
      {error ? <button onClick={() => setError(false)}>{systemLogText(lang, 'systemLog.retry')}</button> :
        more && <button disabled={busy} onClick={() => setLimit(rows.length + (query ? batchSize : 1))}>
          {query ? (systemLogText(lang, 'systemLog.searchOlder')) : (systemLogText(lang, 'systemLog.loadOlderEvents'))}
        </button>}
    </footer>
  </>;
}

export default function LogWindow({ close, guided }: { close: () => void; guided: boolean }) {
  const { language } = useLanguage();
  const lang = language;
  const { dialog, dismiss, onCancel } = usePanelDialog(close);
  const [category, setCategory] = useState('');
  const [days, setDays] = useState(0);
  const [input, setInput] = useState('');
  const [query, setQuery] = useState('');
  const [refresh, setRefresh] = useState(0);
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!input.trim()) { setQuery(''); return; }
    const timer = window.setTimeout(() => setQuery(input.trim().toLowerCase()), 240);
    return () => window.clearTimeout(timer);
  }, [input]);

  const clear = () => { setCategory(''); setDays(0); setInput(''); setQuery(''); };
  const prompt = systemLogText(lang, 'systemLog.searchAccountsIpsEventsOrDetails');
  return <dialog id="system-log" ref={dialog} className={styles.window} aria-labelledby="system-log-title" onCancel={onCancel}>
    <header className={styles.header}>
      <Icon name="log" />
      <h2 id="system-log-title">{systemLogText(lang, 'systemLog.systemLog')}</h2>
      <span>{zoneLabel}</span>
      <button aria-label={systemLogText(lang, 'systemLog.refresh')} onClick={() => setRefresh(n => n + 1)}><RefreshIcon /></button>
      <button aria-label={systemLogText(lang, 'systemLog.close')} onClick={dismiss}><CloseIcon size={19} /></button>
    </header>
    {guided && <p className={styles.walkthrough}>{systemLogText(lang, 'systemLog.tryAccessExpandADateThenSearch')}</p>}
    <div className={styles.categories} role="group" aria-label={systemLogText(lang, 'systemLog.logCategories')}>
      {['', 'access', 'assets', 'import', 'monitoring'].map(key => <button key={key}
        aria-pressed={category === key} onClick={() => setCategory(key)}>
        {key ? label(key, lang) : systemLogText(lang, 'systemLog.all')}
      </button>)}
    </div>
    <div className={styles.tools}>
      <div className={styles.search}>
        <SearchIcon />
        <input type="search" ref={search} value={input} aria-label={prompt} placeholder={prompt}
          autoComplete="off" spellCheck={false} onChange={e => setInput(e.target.value)} />
        {input && <button aria-label={systemLogText(lang, 'systemLog.clearSearch')} onClick={() => {
          setInput(''); search.current?.focus();
        }}><CloseIcon /></button>}
      </div>
      <div className={styles.period} role="group" aria-label={systemLogText(lang, 'systemLog.dateRange')}>
        <Icon name="calendar" />
        {[0, 1, 7, 30].map((n, i) => <button key={n} aria-pressed={days === n} onClick={() => setDays(n)}>
          {([systemLogText(lang, 'systemLog.anyTime'), systemLogText(lang, 'systemLog.today'), systemLogText(lang, 'systemLog.7Days'), systemLogText(lang, 'systemLog.30Days')])[i]}
        </button>)}
      </div>
    </div>
    <Results key={category + refresh} category={category} days={days} lang={lang} query={query} clear={clear} />
  </dialog>;
}

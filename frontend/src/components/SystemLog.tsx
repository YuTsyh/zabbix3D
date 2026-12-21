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

function Detail({ text, zh }: { text: string; zh: boolean }) {
  const line = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  useLayoutEffect(() => {
    const el = line.current!;
    const measure = () => setLong(el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [text]);
  return <div className={styles.detail}>
    <span ref={line} data-open={open}>{text}</span>
    {(long || open) && <button aria-expanded={open} onClick={() => setOpen(!open)}>
      {open ? (zh ? '收合' : 'Less') : (zh ? '展開' : 'More')}
    </button>}
  </div>;
}

function EventRow({ row, zh }: { row: LogEvent; zh: boolean }) {
  return <li className={styles.row}>
    <time dateTime={row.occurredAt}>{row.time}</time>
    <span className={styles.kind} data-kind={row.category}><Icon name={row.category} />{row.categoryLabel}</span>
    <div className={styles.event}>
      <strong data-action={row.action}>{row.actionLabel}</strong>
      {row.detail && <Detail text={row.detail} zh={zh} />}
    </div>
    <span className={styles.user}>{row.user}</span>
    <bdi className={styles.ip}>{row.ip || '—'}</bdi>
  </li>;
}

interface Filters { category: string; days: number; query: string; zh: boolean }
interface Page { events: LogRow[]; nextBefore: number | null }
const batchSize = 250;

function Results({ category, days, query, zh, clear }: Filters & { clear: () => void }) {
  const [page, setPage] = useState<Page | null>(null);
  const [error, setError] = useState(false);
  const [limit, setLimit] = useState(query ? batchSize : 1);
  const [mode, setMode] = useState<'first' | 'all' | 'none'>('first');
  const [overrides, setOverrides] = useState<Record<string, boolean>>({});
  const scroll = useRef<HTMLDivElement>(null);
  const today = displayTime(Date.now(), true).slice(0, 10);
  const since = days ? dayOffset(today, 1 - days) : '';
  const rows = useMemo(() => page?.events.map(row => formatEvent(row, zh)) ?? [], [page, zh]);
  const { groups, count } = useMemo(() => groupEvents(rows, query, since, today, zh), [rows, query, since, today, zh]);
  const more = page?.nextBefore != null && rows.length > 0 && rows[rows.length - 1].day >= since;


  useLayoutEffect(() => {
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
      {(zh ? ['時間', '分類', '事件與詳情', '使用者', '來源 IP'] : ['Time', 'Category', 'Event and details', 'User', 'Source IP'])
        .map(title => <span key={title}>{title}</span>)}
    </div>
    <div ref={scroll} className={styles.scroll} tabIndex={0} role="region" aria-label={zh ? '日誌紀錄' : 'Log entries'}>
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
            setOverrides(prev => ({ ...prev, [date]: !open }));
          }}>
            <Icon name="arrow" />{title}
            <span className={styles.count}>{events.length}{partial && '+'}{zh ? ' 筆' : ' events'}</span>
            {failures > 0 && <span className={styles.failure}>{zh ? '中斷' : 'Outages'} {failures}</span>}
          </button></h3>
          {open && <ul>{events.map(row => <EventRow key={row.id} row={row} zh={zh} />)}</ul>}
        </section>;
      })}
      {!groups.length && !busy && !error && <div className={styles.empty}>
        <Icon name="log" />
        {more ? (zh ? '目前載入的紀錄中沒有符合項目' : 'No matches in the events loaded so far')
          : filtered ? (zh ? '沒有符合條件的紀錄' : 'No matching events') : (zh ? '尚無日誌紀錄' : 'No events yet')}
        {filtered && <button onClick={clear}>{zh ? '清除篩選' : 'Clear filters'}</button>}
      </div>}
    </div>
    <footer className={styles.footer}>
      {error ? <span role="alert">{zh ? '載入失敗' : 'Could not load events'}</span> :
        <span role="status">{busy ? (zh ? '載入中…' : 'Loading…') :
          query ? (zh ? `符合 ${count} 筆 · 已查 ${rows.length} 筆` : `${count} matches · ${rows.length} checked`)
          : (zh ? `已載入 ${count} 筆` : `${count} loaded`)}</span>}
      {groups.length > 0 && <button onClick={() => {
        setOverrides({});
        setMode(allOpen ? 'none' : 'all');
        if (scroll.current) scroll.current.scrollTop = 0;
      }}>{allOpen ? (zh ? '全部收合' : 'Collapse all') : (zh ? '全部展開' : 'Expand all')}</button>}
      {error ? <button onClick={() => setError(false)}>{zh ? '重試' : 'Retry'}</button> :
        more && <button disabled={busy} onClick={() => setLimit(rows.length + (query ? batchSize : 1))}>
          {query ? (zh ? '繼續搜尋' : 'Search older') : (zh ? '載入更早紀錄' : 'Load older events')}
        </button>}
    </footer>
  </>;
}

function LogWindow({ close, guided }: { close: () => void; guided: boolean }) {
  const { language } = useLanguage();
  const zh = language === 'zh';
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
  const prompt = zh ? '搜尋帳號、IP、事件或詳情' : 'Search accounts, IPs, events or details';
  return <dialog id="system-log" ref={dialog} className={styles.window} aria-labelledby="system-log-title" onCancel={onCancel}>
    <header className={styles.header}>
      <Icon name="log" />
      <h2 id="system-log-title">{zh ? '系統日誌' : 'System log'}</h2>
      <span>{zoneLabel}</span>
      <button aria-label={zh ? '重新整理' : 'Refresh'} onClick={() => setRefresh(n => n + 1)}><RefreshIcon /></button>
      <button aria-label={zh ? '關閉' : 'Close'} onClick={dismiss}><CloseIcon size={19} /></button>
    </header>
    {guided && <p className={styles.walkthrough}>{zh
      ? '試試「登入與帳號」，點日期展開紀錄，再輸入帳號或 IP 查找登入時間。按 Esc 回到使用手冊。'
      : 'Try Access. Expand a date, then search an account or IP to see sign-in times. Press Esc to return to the guide.'}</p>}
    <div className={styles.categories} role="group" aria-label={zh ? '日誌分類' : 'Log categories'}>
      {['', 'access', 'assets', 'import', 'monitoring'].map(key => <button key={key}
        aria-pressed={category === key} onClick={() => setCategory(key)}>
        {key ? label(key, zh) : zh ? '全部' : 'All'}
      </button>)}
    </div>
    <div className={styles.tools}>
      <div className={styles.search}>
        <SearchIcon />
        <input type="search" ref={search} value={input} aria-label={prompt} placeholder={prompt}
          autoComplete="off" spellCheck={false} onChange={e => setInput(e.target.value)} />
        {input && <button aria-label={zh ? '清除搜尋' : 'Clear search'} onClick={() => {
          setInput(''); search.current?.focus();
        }}><CloseIcon /></button>}
      </div>
      <div className={styles.period} role="group" aria-label={zh ? '日期範圍' : 'Date range'}>
        <Icon name="calendar" />
        {[0, 1, 7, 30].map((n, i) => <button key={n} aria-pressed={days === n} onClick={() => setDays(n)}>
          {(zh ? ['不限', '今天', '近 7 天', '近 30 天'] : ['Any time', 'Today', '7 days', '30 days'])[i]}
        </button>)}
      </div>
    </div>
    <Results key={category + refresh} category={category} days={days} zh={zh} query={query} clear={clear} />
  </dialog>;
}

export default function SystemLog() {
  const [open, setOpen] = useState(false);
  const [guided, setGuided] = useState(false);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || !event.shiftKey || event.altKey || event.key !== 'F8' || event.repeat) return;
      event.preventDefault();
      const active = document.getElementById('system-log');
      if (active) {
        active.dispatchEvent(new Event('cancel', { cancelable: true }));
        return;
      }
      setGuided(false);
      setOpen(true);
    };
    const guide = () => { setGuided(true); setOpen(true); };
    window.addEventListener('guide:open-system-log', guide);
    window.addEventListener('keydown', shortcut);
    return () => { window.removeEventListener('keydown', shortcut); window.removeEventListener('guide:open-system-log', guide); };
  }, []);
  return open ? <LogWindow guided={guided} close={() => setOpen(false)} /> : null;
}

import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { CapacityRow } from '../../hooks/useCapacity';
import { pinLimit } from '../../hooks/useWorkspace';
import { dailyText as text } from '../../i18n/daily';
import { dailySummary, type DailySource } from '../../lib/daily';
import { insightsText } from '../../lib/insights';
import { gapLabel, locationLabel, type OperationRow, type Operations } from '../../lib/operations';
import s from './DailyOverview.module.css';

type Props = {
  lang: string;
  data: Operations;
  source: DailySource;
  pins: string[];
  capacity: ReadonlyMap<string, CapacityRow>;
  onOpen: (row: OperationRow) => void;
  onDiagnose: (id: string) => void;
  togglePin: (id: string) => void;
  clearPins: () => void;
  storageError: boolean;
  workspace?: string;
  now: number;
  maxAge: number;
};
const groups = ['attention', 'issues', 'capacity'] as const;
type Group = typeof groups[number] | 'pins';

export function Star({filled}: {filled: boolean}) {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'}
    stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
    <path d="m12 2 3 6.5 7 1-5 5 1.2 7-6.2-3.4-6.2 3.4 1.2-7-5-5 7-1z"/>
  </svg>;
}

export default function DailyOverview({lang, data, source, pins, capacity, onOpen, onDiagnose, togglePin,
  clearPins, storageError, workspace, now, maxAge}: Props) {
  const [expanded, setExpanded] = useState(true);
  const [selection, setSelection] = useState<Group>();
  const [limit, setLimit] = useState(2);
  const body = useId();
  const list = useRef<HTMLUListElement>(null);
  const pinButton = useRef<HTMLButtonElement>(null);
  const nextIndex = useRef<number | null>(null);
  const { lists, issues, alerts, crossings, available, loading, incomplete } =
    dailySummary(data, source, now, maxAge, pins, capacity);
  const active = selection ?? groups.find(key => lists[key].length) ?? (lists.pins.length ? 'pins' : 'attention');
  const rows = lists[active];
  const full = lists.pins.length >= pinLimit;

  useLayoutEffect(() => {
    if (nextIndex.current === null) return;
    const buttons = list.current?.querySelectorAll<HTMLButtonElement>('[data-daily-locate]');
    (buttons?.[Math.min(nextIndex.current, buttons.length - 1)] ?? pinButton.current)?.focus();
    nextIndex.current = null;
  }, [rows.length, limit]);

  function select(group: Group) {
    nextIndex.current = null;
    setSelection(group);
    setExpanded(true);
    setLimit(2);
  }
  function count(group: typeof groups[number]) {
    if (!data.lists.all.length || group !== 'issues' && !available) return '—';
    if (group === 'capacity' && !lists.capacity.length &&
        (!lists.pins.length || incomplete.size || loading)) return '—';
    if (group === 'attention' && !lists.attention.length && issues.size === data.lists.all.length) return '—';
    return lists[group].length;
  }
  function empty() {
    if (!data.lists.all.length) return text(lang, 'noDevices');
    if (active === 'pins' || active === 'capacity' && !lists.pins.length) return text(lang, 'noPins');
    if (active === 'issues') return text(lang, 'noIssues');
    if (active === 'capacity') return loading || incomplete.size ? null : text(lang, 'noRisk');
    return text(lang, count('attention') === '—' ? 'unknown' : 'noAlerts');
  }
  function detail(row: OperationRow) {
    const risk = crossings.get(row.id);
    if (risk && (active === 'capacity' || active === 'pins')) {
      return insightsText(lang, risk.metric) + ' · ' + (risk.hours === 0
        ? text(lang, 'reached') : text(lang, 'due', { n: risk.hours }));
    }
    const issue = issues.get(row.id);
    if (issue && (active === 'issues' || !alerts.has(row.id))) {
      const reason = issue === 'missing' && row.gaps[0] ? gapLabel(row.gaps[0], lang) : text(lang, issue);
      return row.alarm && !alerts.has(row.id) ? reason + ' · ' + text(lang, 'cached') + ' · ' + row.alarm.name : reason;
    }
    const alert = alerts.get(row.id);
    if (alert) return alert.name ?? text(lang, alert.status === 'CRITICAL' ? 'critical' : 'warning');
    if (incomplete.has(row.id)) return text(lang, 'limited');
    if (!capacity.has(row.id)) return text(lang, 'loading');
    return locationLabel(row, lang);
  }

  const message = !rows.length && empty();
  return <section className={s.daily} data-daily="" aria-label={text(lang, 'title')}>
    <div className={s.heading}>
      <button type="button" aria-expanded={expanded} aria-controls={body} onClick={() => setExpanded(!expanded)}>
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <path d={expanded ? 'm2 4 4 4 4-4' : 'm4 2 4 4-4 4'} fill="none" stroke="currentColor" strokeWidth="1.6"/>
        </svg>
        {text(lang, 'title')}
      </button>
      <span data-source={source}>{text(lang, source)}</span>
      {workspace && <button type="button" ref={pinButton} data-daily-filter="pins"
        aria-pressed={expanded && active === 'pins'} onClick={() => select('pins')}>
        <Star filled={!!lists.pins.length}/>{text(lang, 'pins')} {lists.pins.length}
      </button>}
    </div>
    <div id={body} hidden={!expanded}>
      <div className={s.groups}>
        {groups.map(group => <button type="button" key={group} data-daily-filter={group}
          title={group === 'capacity' ? text(lang, 'threshold') : undefined}
          onClick={() => select(group)} aria-pressed={active === group}>
          <strong>{count(group)}</strong>{' '}
          <span>{text(lang, group)}</span>
        </button>)}
      </div>
      {active === 'capacity' && lists.pins.length > 0 && <p>
        {text(lang, 'threshold')}
        {!!loading && <> · {text(lang, 'waiting', { n: loading })}</>}
        {!!incomplete.size && <> · {text(lang, 'coverage', { n: incomplete.size })}</>}
      </p>}
      {active === 'pins' && lists.pins.length > 0 && <div className={s.controls}>
        {text(lang, 'pinHint', { n: lists.pins.length, limit: pinLimit })}
        <button type="button" data-daily-clear="" onClick={() => { select('pins'); clearPins(); pinButton.current?.focus(); }}>
          {text(lang, 'clear')}
        </button>
      </div>}
      {storageError && <p role="status">{text(lang, 'storage')}</p>}
      {message && <p>{message}</p>}
      <ul ref={list} className={s.list}>
        {rows.slice(0, limit).map((row, index) => {
          const pinned = pins.includes(row.id);
          const pin = text(lang, pinned ? 'unpin' : full ? 'limit' : 'pin');
          const subtitle = detail(row);
          const description = body + '-detail-' + index;
          return <li key={row.id} data-daily-row={row.id} data-alert={active === 'attention' ? alerts.get(row.id)?.status : undefined}>
            <button type="button" data-daily-locate="" aria-label={text(lang, 'go') + ' · ' + row.name}
              aria-describedby={description} title={locationLabel(row, lang)} onClick={() => onOpen(row)}>
              <strong>{row.name} <span aria-hidden="true">↗</span></strong>
              <small id={description} title={subtitle}>{subtitle}</small>
            </button>
            <button type="button" data-daily-diagnose="" aria-haspopup="dialog"
              aria-label={text(lang, 'inspect') + ' · ' + row.name}
              onClick={() => onDiagnose(row.id)}>{text(lang, 'inspect')}</button>
            {workspace && <button type="button" data-daily-pin="" title={pin} disabled={full && !pinned}
              aria-label={pin + ' · ' + row.name} aria-pressed={pinned} onClick={() => {
                if (pinned && (active === 'pins' || active === 'capacity')) {
                  setSelection(active);
                  nextIndex.current = index;
                }
                togglePin(row.id);
              }}><Star filled={pinned}/></button>}
          </li>;
        })}
      </ul>
      {rows.length > limit && <button type="button" className={s.more} onClick={() => {
        nextIndex.current = limit;
        setLimit(limit + 10);
      }}>{text(lang, 'more')} · {limit}/{rows.length}</button>}
    </div>
  </section>;
}

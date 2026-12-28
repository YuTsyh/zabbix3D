import { useRef, type ReactNode } from 'react';
import type { CapacityRow } from '../../hooks/useCapacity';
import { dailyText as text } from '../../i18n/daily';
import { dashboardText } from '../../i18n/dashboard';
import type { DailySource, DailySummary, PanelFilter } from '../../lib/daily';
import type { Operations } from '../../lib/operations';
import s from './DailyOverview.module.css';

export type DailyContext = {
  source: DailySource;
  pins: string[];
  capacity: ReadonlyMap<string, CapacityRow>;
  togglePin: (id: string) => void;
  clearPins: () => void;
  storageError: boolean;
  workspace?: string;
  now: number;
  maxAge: number;
};

const groups = ['priority', 'attention', 'contracts', 'issues', 'capacity', 'all'] as const;

export function Star({filled}: {filled: boolean}) {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'}
    stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
    <path d="m12 2 3 6.5 7 1-5 5 1.2 7-6.2-3.4-6.2 3.4 1.2-7-5-5 7-1z"/>
  </svg>;
}

type Props = {
  lang: string;
  daily: DailyContext;
  data: Operations;
  summary: DailySummary;
  filter: PanelFilter;
  onFilter: (filter: PanelFilter) => void;
  scope: ReactNode;
};

export default function DailyOverview({lang, daily, data, summary, filter, onFilter, scope}: Props) {
  const pinButton = useRef<HTMLButtonElement>(null);
  const { lists, alertsKnown, available, loading, incomplete } = summary;
  const labels = {
    priority: dashboardText(lang, 'operationsPanel.priority'),
    attention: text(lang, 'attention'),
    contracts: dashboardText(lang, 'operationsPanel.due'),
    issues: text(lang, 'issues'),
    capacity: text(lang, 'capacity'),
    all: dashboardText(lang, 'operationsPanel.inspect'),
  };
  const riskUnknown = !available || !lists.pins.length || !!incomplete.size || !!loading;
  const counts = {
    priority: lists.priority.length || (alertsKnown || !data.lists.all.length ? 0 : '—'),
    attention: alertsKnown ? lists.attention.length : '—',
    contracts: data.lists.contracts.length,
    issues: lists.issues.length,
    capacity: lists.capacity.length || (riskUnknown ? '—' : 0),
    all: data.lists.all.length,
  };
  return <section className={s.daily} data-daily="" aria-label={text(lang, 'title')}>
    <div className={s.heading}>
      {scope}
      {filter === 'pins' && !!lists.pins.length && <button type="button" data-daily-clear="" onClick={() => {
        pinButton.current?.focus();
        daily.clearPins();
      }}>{text(lang, 'clear')}</button>}
      {daily.workspace && <button type="button" ref={pinButton} data-daily-filter="pins"
        aria-pressed={filter === 'pins'} onClick={() => onFilter('pins')}>
        <Star filled={!!lists.pins.length}/>{text(lang, 'pins')} {lists.pins.length}
      </button>}
    </div>
    <div className={s.groups} role="group" aria-label={dashboardText(lang, 'operationsPanel.queueFilters')} data-tour="ops-filters">
      {groups.map(key => <button type="button" key={key} data-filter={key} data-daily-filter={key}
        title={key === 'capacity' ? text(lang, 'threshold') : undefined}
        onClick={() => onFilter(key)} aria-pressed={filter === key}>
        <span>{labels[key]}</span>{' '}<strong>{counts[key]}</strong>
      </button>)}
    </div>
    {filter === 'capacity' && !!lists.pins.length && (!!loading || !!incomplete.size) && <p role="status">
      {[loading && text(lang, 'waiting', { n: loading }), incomplete.size && text(lang, 'coverage', { n: incomplete.size })]
        .filter(Boolean).join(' · ')}
    </p>}
    {daily.storageError && <p role="status">{text(lang, 'storage')}</p>}
  </section>;
}

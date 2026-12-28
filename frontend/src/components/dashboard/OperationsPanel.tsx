import { commonText } from '../../i18n/common';
import { dailyText } from '../../i18n/daily';
import { pinLimit } from '../../hooks/useWorkspace';
import DailyOverview, { Star, type DailyContext } from './DailyOverview';
import { dailySummary, type PanelFilter, type DailySummary } from '../../lib/daily';
import RoomCapacity from './RoomCapacity';
import type { ComponentProps } from 'react';
import { insightsText } from '../../lib/insights';
import { analysisText } from '../../lib/sceneAnalysis';
import { dashboardText } from '../../i18n/dashboard';
import { copyAction, quickMenu } from '../../lib/quickMenu';
import { usePanelDialog } from '../usePanelDialog';
import { InspectionOrder } from '../OrderDialog';
import { lazy, Suspense, useLayoutEffect, useRef, useState } from 'react';
import {
  contractLabel, gapLabel, handoverText, locationLabel, taipeiTime,
  type Health, type OperationRow, type Operations,
} from '../../lib/operations';
import styles from './OperationsPanel.module.css';

const OperationsCenter = lazy(() => import('./OperationsCenter'));

type Props = {
  lang: string;
  data: Operations;
  filter: PanelFilter;
  restoreId?: string | null;
  onFilter: (filter: PanelFilter) => void;
  onOpen: (row: OperationRow, rows: OperationRow[]) => void;
  onLocate?: (row: OperationRow) => void;
  daily?: DailyContext;
  planner?: Omit<ComponentProps<typeof RoomCapacity>, 'lang'>;
  days: number;
  snapshot: string;
  clock?: { title?: string; warning?: string };
  stale: boolean;
  demo: boolean;
  onReorder?: () => Promise<void>;
  onAnalyze?: () => void;
};

const categories = ['priority', 'contracts', 'gaps', 'all'] as const;
const statusNames: Record<Health, (language: string) => string> = {
  CRITICAL: dashboardText.message('mobileRoom.critical'), WARNING: dashboardText.message('operationsPanel.warning'),
  OK: commonText.message('ok'), UNKNOWN: commonText.message('unkn'),
};

function Handover({ text, lang, close }: { text: string; lang: string; close: () => void }) {
  const { dialog, dismiss, onCancel } = usePanelDialog(close);
  const output = useRef<HTMLTextAreaElement>(null);
  const [result, setResult] = useState<'copied' | 'manual'>();
  const copy = async () => {
    const field = output.current!;
    field.focus();
    field.select();
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
      else if (!document.execCommand('copy')) throw new Error();
      setResult('copied');
    } catch {
      setResult('manual');
    }
  };
  return <dialog ref={dialog} className={styles.dialog} aria-labelledby="handover-title" onCancel={onCancel}>
    <div className={styles.heading}>
      <h2 id="handover-title">{dashboardText(lang, 'operationsPanel.handover')}</h2>
      <button type="button" onClick={dismiss}>{dashboardText(lang, 'orderDialog.close')} · Esc</button>
    </div>
    <p>{dashboardText(lang, 'operationsPanel.snapshotAcrossAllRoomsIncludesDeviceAnd')}</p>
    <textarea readOnly ref={output} value={text} aria-labelledby="handover-title" />
    <div className={styles.heading}>
      <span role="status">{result === 'copied' ? (commonText(lang, 'quickMenu.copied'))
        : result === 'manual' ? (dashboardText(lang, 'operationsPanel.textSelectedCopyManually')) : ''}</span>
      <button className={styles.primary} onClick={copy} type="button">{dashboardText(lang, 'operationsPanel.copySummary')}</button>
    </div>
  </dialog>;
}

function CenterButton({lang,data,onOpen,device}:Pick<Props,'lang'|'data'> & {device?:string; onOpen:(row:OperationRow)=>void}) {
  const [center, setCenter] = useState(false);
  const centerTrigger = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    if (center) return;
    centerTrigger.current?.focus({preventScroll:true});
    centerTrigger.current = null;
  }, [center]);
  return <>
    <button type="button" className={device ? styles.diagnose : styles.center}
      data-tour={device ? 'device-diagnosis' : 'ops-center'} aria-haspopup="dialog"
      onClick={event => { centerTrigger.current = event.currentTarget; setCenter(true); }}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
        <path d="M2 12h5l3-8 4 16 3-8h5" strokeLinejoin="round" strokeLinecap="round" />
      </svg>
      {device ? insightsText(lang,'diagnosis') : dashboardText(lang,'operationsPanel.center')}
      {!device && <span aria-hidden="true">›</span>}
    </button>
    {center && <Suspense fallback={<span role="status">{dashboardText(lang,'operationsPanel.center')}…</span>}>
      <OperationsCenter lang={lang} data={data} initialDevice={device} close={() => setCenter(false)}
        locate={row => { setCenter(false); onOpen(row); }} />
    </Suspense>}
  </>;
}

function PinDevice({ lang, daily, row, beforeUnpin }: Pick<Props, 'lang' | 'daily'> & { row: OperationRow; beforeUnpin?: () => void }) {
  if (!daily?.workspace || !row.monitored) return null;
  const pinned = daily.pins.includes(row.id);
  const full = !pinned && daily.pins.length >= pinLimit;
  const label = dailyText(lang, full ? 'limit' : pinned ? 'unpin' : 'pin');
  return <button type="button" className={styles.pin} data-pin-device={row.id} title={label}
    aria-label={label + ' · ' + row.name} aria-pressed={pinned} disabled={full}
    onClick={() => { if (pinned) beforeUnpin?.(); daily.togglePin(row.id); }}><Star filled={pinned}/></button>;
}

function emptyMessage(lang: string, filter: PanelFilter, summary?: DailySummary) {
  switch (filter) {
    case 'priority':
      if (summary && !summary.alertsKnown) return dailyText(lang, 'unknown');
      return dashboardText(lang, 'operationsPanel.noWarningsCriticalAlertsOrDueContracts');
    case 'contracts': return dashboardText(lang, 'operationsPanel.noRecordedContractsWithinTheReminderWindow');
    case 'attention': return dailyText(lang, summary?.alertsKnown ? 'noAlerts' : 'unknown');
    case 'issues': return dailyText(lang, 'noIssues');
    case 'pins': return dailyText(lang, 'noPins');
    case 'capacity':
      if (!summary?.lists.pins.length) return dailyText(lang, 'noPins');
      if (summary.loading || summary.incomplete.size) return null;
      return dailyText(lang, 'noRisk');
    default: return dashboardText(lang, 'operationsPanel.noDevicesInThisCategory');
  }
}

export default function OperationsPanel({ lang, data, filter, onFilter, onOpen, onLocate, daily, planner, days, snapshot, clock, stale, demo, onReorder, onAnalyze, restoreId }: Props) {
  const [editing, setEditing] = useState(false);
  const [report, setReport] = useState('');
  const { lists } = data;
  const summary = daily && dailySummary(data, daily.source, daily.now, daily.maxAge, daily.pins, daily.capacity);
  const active = !summary && !(filter in lists) ? 'priority' : filter;
  const rows = { ...lists, ...summary?.lists }[active] ?? [];
  const [diagnose, setDiagnose] = useState<string>();
  const trigger = useRef<HTMLButtonElement | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (diagnose || !trigger.current) return;
    if (trigger.current.isConnected) trigger.current.focus({ preventScroll: true });
    else panel.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
    trigger.current = null;
  }, [diagnose]);
  const open = (row: OperationRow) => onOpen(row, rows);
  const locate = onLocate ?? open;
  const labels = {
    priority: dashboardText(lang, 'operationsPanel.priority'),
    contracts: dashboardText(lang, 'operationsPanel.due'),
    gaps: dashboardText(lang, 'operationsPanel.gaps'),
    all: dashboardText(lang, 'operationsPanel.inspect'),
  };
  const status = statusNames[filter as Health]?.(lang);
  const scope = <div className={styles.scope}>
    <span>{dashboardText(lang, 'operationsPanel.allRooms')}</span>
    <span data-source={daily?.source} title={clock?.title} className={stale ? styles.stale : undefined}>{snapshot}</span>
    {!demo && clock?.warning && <small className={styles.clockWarning} title={clock.title}>
      {clock.warning}{dashboardText(lang, 'operationsPanel.adjusted')}
    </small>}
  </div>;
  return <div ref={panel} className={styles.panel} data-tour="operations">
    <div className={styles.heading}>
      <h3>{dashboardText(lang, 'mobileRoom.operations')}</h3>
      {onReorder && lists.all.length > 1 && <button type="button" onClick={() => setEditing(true)}>
        {dashboardText(lang, 'operationsPanel.order')}
      </button>}
      {!demo && <button type="button" data-tour="handover" onClick={() =>
        setReport(handoverText(data, lang, snapshot, days, Date.now()))}>
        {dashboardText(lang, 'operationsPanel.handover')}
      </button>}
    </div>
    {!demo && <CenterButton lang={lang} data={data} onOpen={locate}/>}
    {onAnalyze && <button type="button" className={styles.center} data-tour="analysis-open" onClick={onAnalyze}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
        <path d="m12 2 10 5-10 5L2 7zM2 12l10 5 10-5M2 17l10 5 10-5" strokeLinejoin="round" strokeLinecap="round" />
      </svg>
      {analysisText(lang,'open')}
      <span aria-hidden="true">›</span>
    </button>}
    {planner && <RoomCapacity lang={lang} {...planner}/>}
    {!daily && scope}
    {daily && summary
      ? <DailyOverview lang={lang} daily={daily} data={data} summary={summary} filter={active} onFilter={onFilter} scope={scope}/>
      : <div className={styles.tabs} role="group" aria-label={dashboardText(lang, 'operationsPanel.queueFilters')} data-tour="ops-filters">
        {categories.map(key => <button key={key} data-filter={key} type="button" aria-pressed={active === key}
          onClick={() => onFilter(key)}>
          <span>{labels[key]}</span><strong>{lists[key].length}</strong>
        </button>)}
      </div>}
    {status && <div className={styles.hint} role="status">
      <strong>{status} · {rows.length}</strong>
      <button type="button" data-tour="clear-status" onClick={() => onFilter('priority')}>{dashboardText(lang, 'operationsPanel.clearFilter')}</button>
    </div>}
    {!status && !!lists.UNKNOWN.length && (active === 'issues' || !daily) && <div className={styles.hint}>
      <button type="button" onClick={() => onFilter('UNKNOWN')}>{commonText(lang,'unkn')} · {lists.UNKNOWN.length}</button>
    </div>}
    {!rows.length && <div className={styles.empty} role="status">
      {!lists.all.length && active !== 'contracts' ? dailyText(lang, 'noDevices') : emptyMessage(lang, active, summary)}
    </div>}
    <Queue key={active} rows={rows} lang={lang} filter={active} onOpen={open} restoreId={restoreId}
      daily={daily} summary={summary} onDiagnose={(row, button) => {
        trigger.current = button;
        setDiagnose(row.id);
      }}/>
    {diagnose && <Suspense fallback={<span role="status">{insightsText(lang, 'diagnosis')}…</span>}>
      <OperationsCenter lang={lang} data={data} initialDevice={diagnose} close={() => setDiagnose(undefined)}
        locate={row => { setDiagnose(undefined); locate(row); }} />
    </Suspense>}
    {editing && onReorder && <InspectionOrder devices={lists.all} lang={lang} close={() => setEditing(false)} refresh={onReorder} />}
    {report && <Handover text={report} lang={lang} close={() => setReport('')} />}
  </div>;
}

const pageSize = 50;

function Queue({rows,lang,filter,onOpen,restoreId,daily,summary,onDiagnose}: Pick<Props,'lang'|'filter'|'restoreId'|'daily'> & {
  rows: OperationRow[];
  summary?: DailySummary;
  onOpen: (row: OperationRow) => void;
  onDiagnose: (row: OperationRow, button: HTMLButtonElement) => void;
}) {
  const [limit,setLimit] = useState(() => {
    const index = restoreId ? rows.findIndex(row=>row.id===restoreId) : -1;
    return pageSize * (1 + Math.floor(Math.max(0,index) / pageSize));
  });
  const list = useRef<HTMLUListElement>(null);
  const focusFrom = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (focusFrom.current === null) return;
    const el = list.current;
    const item = el?.children[Math.min(focusFrom.current, el.children.length - 1)];
    const target = item?.querySelector<HTMLButtonElement>('[data-device]') ??
      el?.closest('[data-tour="operations"]')?.querySelector<HTMLButtonElement>('[data-daily-filter][aria-pressed="true"]');
    target?.focus();
    focusFrom.current = null;
  }, [limit, rows.length]);
  return <>
    <ul ref={list} className={styles.list} data-queue="">
      {rows.slice(0,limit).map((row,index) => {
        const due = row.remaining !== null;
        const gap = row.gaps[0];
        const issue = summary?.issues.get(row.id);
        const alert = summary?.alerts.get(row.id);
        const status = alert?.status ?? (issue ? 'UNKNOWN' : row.status);
        const alarm = !summary || (alert?.name && alert.name === row.alarm?.name) ? row.alarm : undefined;
        const risk = summary?.crossings.get(row.id);
        const issueText = issue === 'missing' && gap ? gapLabel(gap, lang) : issue ? dailyText(lang, issue) : undefined;
        const trend = risk ? insightsText(lang, risk.metric) + ' · ' + (risk.hours === 0
          ? dailyText(lang, 'reached') : dailyText(lang, 'due', {n: risk.hours}))
          : filter === 'pins' && !issue && summary?.incomplete.has(row.id) ? dailyText(lang, 'limited')
          : filter === 'pins' && !issue && !daily?.capacity.has(row.id) ? dailyText(lang, 'loading') : undefined;
        return <li key={row.id} className={styles.item} data-queue-row={row.id}>
          <button type="button" className={styles.row} data-status={status} data-device={row.id}
            onContextMenu={event => quickMenu(event, row.name, [
              { label: dashboardText(lang, 'operationsPanel.openDevice'), run: () => onOpen(row) },
              copyAction(lang, dashboardText(lang, 'operationsPanel.copyDeviceName'), row.name),
              copyAction(lang, dashboardText(lang, 'operationsPanel.copyDeviceAndLocation'), row.name + ' · ' + locationLabel(row, lang)),
              ...(alarm ? [copyAction(lang, dashboardText(lang, 'operationsPanel.copyAlert'), row.name + ' · ' + alarm.name)] : []),
            ])}
            onClick={() => onOpen(row)}>
            <span className={styles.rowHeading}>
              <strong>{row.name}</strong>{row.monitored && <span className={styles.badge}>{statusNames[status](lang)}</span>}
            </span>
            <span data-tour="ops-location" className={styles.location}>{locationLabel(row, lang)}</span>
            {alarm && <span className={styles.alarm} title={alarm.name}>{alarm.name}</span>}
            {alarm && (alarm._hostName || alarm.clock > 0 || row.alarmCount > 1) && <span className={styles.context}>
              {alarm._hostName && <span>{alarm._hostName}</span>}
              {alarm.clock > 0 && <time title={taipeiTime(alarm.clock * 1000, true)}>
                {taipeiTime(alarm.clock * 1000, true).slice(5)}
              </time>}
              {row.alarmCount > 1 && <b>+{row.alarmCount - 1}</b>}
            </span>}
            {due && <span className={styles.due}>{row.device.contractEndDate} · {contractLabel(row.remaining!, lang)}</span>}
            {issueText && <span className={styles.gap}>{issueText}
              {!alert && row.alarm && <> · {dailyText(lang, 'cached')} · {row.alarm.name}</>}
            </span>}
            {!summary && gap && (filter === 'gaps' || row.status === 'UNKNOWN') && <span className={styles.gap}>
              {gapLabel(gap, lang)}{row.gaps.length > 1 ? ` +${row.gaps.length - 1}` : ''}
            </span>}
            {trend && <span className={styles.trend}>{trend}</span>}
          </button>
          {daily && row.monitored && <div className={styles.tools}>
            <PinDevice row={row} daily={daily} lang={lang} beforeUnpin={() => {
              if (filter === 'pins' || filter === 'capacity') focusFrom.current = index;
            }}/>
            <button type="button" data-queue-diagnose="" aria-label={dailyText(lang, 'inspect') + ' · ' + row.name}
              aria-haspopup="dialog" onClick={event => onDiagnose(row, event.currentTarget)}>
              {dailyText(lang, 'inspect')}
            </button>
          </div>}
        </li>;
      })}
    </ul>
    {rows.length > limit && <button className={styles.center} type="button" onClick={()=>{
      focusFrom.current = limit;
      setLimit(limit+pageSize);
    }}>{insightsText(lang,'more')} · {limit}/{rows.length}</button>}
  </>;
}

export function DeviceNavigation({ row, lang, backToRack, onBack, onLocate, onHome, cycle, diagnosis, daily }: {
  daily?: Props['daily'];
  diagnosis?: {data:Operations; onOpen:(row:OperationRow)=>void};
  row: OperationRow; lang: string; backToRack?: boolean; onBack: () => void; onLocate: () => void; onHome: () => void;
  cycle?: { index: number; total: number; move: (step: number) => void };
}) {
  return <div className={styles.navigation}>
    <div className={styles.actions}>
      <button type="button" onClick={onBack} data-tour="ops-back">{backToRack ? (dashboardText(lang, 'operationsPanel.rack')) : (dashboardText(lang, 'operationsPanel.list'))}</button>
      <button type="button" data-tour="ops-locate" onClick={onLocate}>{dashboardText(lang, 'operationsPanel.locate')}</button>
      <button type="button" data-tour="ops-fit" onClick={onHome}>{dashboardText(lang, 'operationsPanel.fit')}</button>
      {cycle && <>
        <button type="button" title={dashboardText(lang, 'operationsPanel.previous')} aria-label={dashboardText(lang, 'operationsPanel.previous')} onClick={() => cycle.move(-1)}>‹</button>
        <span aria-live="polite">{cycle.index + 1}/{cycle.total}</span>
        <button type="button" title={dashboardText(lang, 'operationsPanel.next')} aria-label={dashboardText(lang, 'operationsPanel.next')} onClick={() => cycle.move(1)}>›</button>
      </>}
    </div>
    <div className={styles.place}>
      <div data-tour="ops-location" className={styles.location}>{locationLabel(row, lang)}</div>
      <PinDevice row={row} daily={daily} lang={lang}/>
      {diagnosis && <CenterButton key={row.id} device={row.id} lang={lang} {...diagnosis}/>}
    </div>
    {daily?.storageError && <div role="status" className={styles.gap}>{dailyText(lang,'storage')}</div>}
    {row.gaps.length === 1 && <div className={styles.gap}>{gapLabel(row.gaps[0], lang)}</div>}
    {row.gaps.length > 1 && <details className={styles.gap}>
      <summary>{dashboardText(lang, 'operationsPanel.monitoringGaps')} · {row.gaps.length}</summary>
      {row.gaps.map((gap, i) => <div key={i}>{gapLabel(gap, lang)}</div>)}
    </details>}
  </div>;
}

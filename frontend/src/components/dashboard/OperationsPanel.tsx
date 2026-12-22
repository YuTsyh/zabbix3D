import { commonText } from '../../i18n/common';
import { dashboardText } from '../../i18n/dashboard';
import { copyAction, quickMenu } from '../../lib/quickMenu';
import { usePanelDialog } from '../usePanelDialog';
import { InspectionOrder } from '../OrderDialog';
import { useRef, useState } from 'react';
import {
  contractLabel, gapLabel, handoverText, locationLabel, taipeiTime,
  type Health, type OperationRow, type Operations, type QueueFilter,
} from '../../lib/operations';
import styles from './OperationsPanel.module.css';

type Props = {
  zh: boolean;
  data: Operations;
  filter: QueueFilter;
  onFilter: (filter: QueueFilter) => void;
  onOpen: (row: OperationRow) => void;
  days: number;
  snapshot: string;
  clock?: { title?: string; warning?: string };
  stale: boolean;
  demo: boolean;
  onReorder?: () => Promise<void>;
};

const categories = ['priority', 'contracts', 'gaps', 'all'] as const;
const statusNames: Record<Health, [string, string]> = {
  CRITICAL: dashboardText.tuple('mobileRoom.critical'), WARNING: dashboardText.tuple('operationsPanel.warning'),
  OK: commonText.tuple('ok'), UNKNOWN: commonText.tuple('unkn'),
};

function Handover({ text, zh, close }: { text: string; zh: boolean; close: () => void }) {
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
      <h2 id="handover-title">{dashboardText(zh, 'operationsPanel.handover')}</h2>
      <button type="button" onClick={dismiss}>{dashboardText(zh, 'orderDialog.close')} · Esc</button>
    </div>
    <p>{dashboardText(zh, 'operationsPanel.snapshotAcrossAllRoomsIncludesDeviceAnd')}</p>
    <textarea readOnly ref={output} value={text} aria-labelledby="handover-title" />
    <div className={styles.heading}>
      <span role="status">{result === 'copied' ? (commonText(zh, 'quickMenu.copied'))
        : result === 'manual' ? (dashboardText(zh, 'operationsPanel.textSelectedCopyManually')) : ''}</span>
      <button className={styles.primary} onClick={copy} type="button">{dashboardText(zh, 'operationsPanel.copySummary')}</button>
    </div>
  </dialog>;
}

export default function OperationsPanel({ zh, data, filter, onFilter, onOpen, days, snapshot, clock, stale, demo, onReorder }: Props) {
  const [editing, setEditing] = useState(false);
  const [report, setReport] = useState('');
  const { lists } = data;
  const rows = lists[filter];
  const labels = {
    priority: dashboardText(zh, 'operationsPanel.priority'),
    contracts: dashboardText(zh, 'operationsPanel.due'),
    gaps: dashboardText(zh, 'operationsPanel.gaps'),
    all: dashboardText(zh, 'operationsPanel.inspect'),
  };
  const status = statusNames[filter as Health]?.[zh ? 0 : 1];
  const hints = {
    priority: dashboardText(zh, 'operationsPanel.highestSeverityFirstThenContractsDue'),
    contracts: dashboardText(zh, 'operationsPanel.dueWindow', { count: days }),
    gaps: dashboardText(zh, 'operationsPanel.linkedDevicesWithMissingData'),
    all: dashboardText(zh, 'operationsPanel.monitoredDevicesInInspectionOrder'),
  };
  return <div className={styles.panel} data-tour="operations">
    <div className={styles.heading}>
      <h3>{dashboardText(zh, 'mobileRoom.operations')}</h3>
      {onReorder && lists.all.length > 1 && <button type="button" onClick={() => setEditing(true)}>
        {dashboardText(zh, 'operationsPanel.order')}
      </button>}
      {!demo && <button type="button" data-tour="handover" onClick={() =>
        setReport(handoverText(data, zh, snapshot, days, Date.now()))}>
        {dashboardText(zh, 'operationsPanel.handover')}
      </button>}
    </div>
    <div className={styles.scope}>
      <span>{dashboardText(zh, 'operationsPanel.allRooms')}</span>
      <span title={clock?.title} className={stale ? styles.stale : undefined}>{snapshot}</span>
      {!demo && clock?.warning && <small className={styles.clockWarning} title={clock.title}>
        {clock.warning}{dashboardText(zh, 'operationsPanel.adjusted')}
      </small>}
    </div>
    <div className={styles.tabs} role="group" aria-label={dashboardText(zh, 'operationsPanel.queueFilters')} data-tour="ops-filters">
      {categories.map(key => <button key={key} data-filter={key} type="button" aria-pressed={filter === key}
        onClick={() => onFilter(key)}>
        <span>{labels[key]}</span><strong>{lists[key].length}</strong>
      </button>)}
    </div>
    <div className={styles.hint} data-active={!!status} role="status">
      {status ? <><strong>{status} · {rows.length}</strong>
        <button type="button" data-tour="clear-status" onClick={() => onFilter('priority')}>{dashboardText(zh, 'operationsPanel.clearFilter')}</button></>
        : hints[filter as keyof typeof hints]}
    </div>
    {!rows.length && <div className={styles.empty}>
      {filter === 'priority'
        ? (dashboardText(zh, 'operationsPanel.noWarningsCriticalAlertsOrDueContracts'))
        : filter === 'contracts'
          ? (dashboardText(zh, 'operationsPanel.noRecordedContractsWithinTheReminderWindow'))
          : (dashboardText(zh, 'operationsPanel.noDevicesInThisCategory'))}
      {filter !== 'gaps' && lists.gaps.length > 0 && <button type="button" onClick={() => onFilter('gaps')}>
        {dashboardText(zh, 'operationsPanel.reviewGaps', { count: lists.gaps.length })}
      </button>}
    </div>}
    <ul className={styles.list}>
      {rows.map(row => {
        const due = row.remaining !== null;
        const gap = row.gaps[0];
        const contractFirst = filter === 'contracts' || (filter === 'priority' && !row.alarm && due);
        return <li key={row.id}>
          <button type="button" className={styles.row} data-status={row.status} data-device={row.id}
            onContextMenu={event => quickMenu(event, row.name, [
              { label: dashboardText(zh, 'operationsPanel.openDevice'), run: () => onOpen(row) },
              copyAction(zh, dashboardText(zh, 'operationsPanel.copyDeviceName'), row.name),
              copyAction(zh, dashboardText(zh, 'operationsPanel.copyDeviceAndLocation'), row.name + ' · ' + locationLabel(row, zh)),
              ...(row.alarm ? [copyAction(zh, dashboardText(zh, 'operationsPanel.copyAlert'), row.name + ' · ' + row.alarm.name)] : []),
            ])}
            onClick={() => onOpen(row)}>
            <span className={styles.rowHeading}>
              <strong>{row.name}</strong>{row.monitored && <span className={styles.badge}>{statusNames[row.status][zh ? 0 : 1]}</span>}
            </span>
            <span data-tour="ops-location" className={styles.location}>{locationLabel(row, zh)}</span>
            {row.alarm && !contractFirst && filter !== 'gaps' && <>
              <span className={styles.alarm} title={row.alarm.name}>{row.alarm.name}</span>
              <span className={styles.context}>
                {row.alarm._hostName && <span>{row.alarm._hostName}</span>}
                {row.alarm.clock > 0 && <time title={taipeiTime(row.alarm.clock * 1000, true)}>
                  {taipeiTime(row.alarm.clock * 1000, true).slice(5)}
                </time>}
                {row.alarmCount > 1 && <b>+{row.alarmCount - 1}</b>}
              </span>
            </>}
            {due && <span className={styles.due}>{row.device.contractEndDate} · {contractLabel(row.remaining!, zh)}</span>}
            {gap && (filter === 'gaps' || row.status === 'UNKNOWN') && <span className={styles.gap}>
              {gapLabel(gap, zh)}{row.gaps.length > 1 ? ` +${row.gaps.length - 1}` : ''}
            </span>}
          </button>
        </li>;
      })}
    </ul>
    {editing && onReorder && <InspectionOrder devices={lists.all} zh={zh} close={() => setEditing(false)} refresh={onReorder} />}
    {report && <Handover text={report} zh={zh} close={() => setReport('')} />}
  </div>;
}

export function DeviceNavigation({ row, zh, backToRack, onBack, onLocate, onHome, cycle }: {
  row: OperationRow; zh: boolean; backToRack?: boolean; onBack: () => void; onLocate: () => void; onHome: () => void;
  cycle?: { index: number; total: number; move: (step: number) => void };
}) {
  return <div className={styles.navigation}>
    <div className={styles.actions}>
      <button type="button" onClick={onBack} data-tour="ops-back">{backToRack ? (dashboardText(zh, 'operationsPanel.rack')) : (dashboardText(zh, 'operationsPanel.list'))}</button>
      <button type="button" data-tour="ops-locate" onClick={onLocate}>{dashboardText(zh, 'operationsPanel.locate')}</button>
      <button type="button" data-tour="ops-fit" onClick={onHome}>{dashboardText(zh, 'operationsPanel.fit')}</button>
      {cycle && <>
        <button type="button" title={dashboardText(zh, 'operationsPanel.previous')} aria-label={dashboardText(zh, 'operationsPanel.previous')} onClick={() => cycle.move(-1)}>‹</button>
        <span aria-live="polite">{cycle.index + 1}/{cycle.total}</span>
        <button type="button" title={dashboardText(zh, 'operationsPanel.next')} aria-label={dashboardText(zh, 'operationsPanel.next')} onClick={() => cycle.move(1)}>›</button>
      </>}
    </div>
    <div data-tour="ops-location" className={styles.location}>{locationLabel(row, zh)}</div>
    {row.gaps.length === 1 && <div className={styles.gap}>{gapLabel(row.gaps[0], zh)}</div>}
    {row.gaps.length > 1 && <details className={styles.gap}>
      <summary>{dashboardText(zh, 'operationsPanel.monitoringGaps')} · {row.gaps.length}</summary>
      {row.gaps.map((gap, i) => <div key={i}>{gapLabel(gap, zh)}</div>)}
    </details>}
  </div>;
}

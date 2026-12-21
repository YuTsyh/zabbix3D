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
  CRITICAL: ['嚴重', 'Critical'], WARNING: ['警告', 'Warning'],
  OK: ['正常', 'OK'], UNKNOWN: ['未知', 'Unknown'],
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
      <h2 id="handover-title">{zh ? '交班摘要' : 'Handover'}</h2>
      <button type="button" onClick={dismiss}>{zh ? '關閉' : 'Close'} · Esc</button>
    </div>
    <p>{zh ? '全部機房的定格資料，包含設備與主機名稱。僅供內部使用。' : 'Snapshot across all rooms. Includes device and host names. Internal use only.'}</p>
    <textarea readOnly ref={output} value={text} aria-labelledby="handover-title" />
    <div className={styles.heading}>
      <span role="status">{result === 'copied' ? (zh ? '已複製' : 'Copied')
        : result === 'manual' ? (zh ? '文字已選取，請手動複製。' : 'Text selected. Copy manually.') : ''}</span>
      <button className={styles.primary} onClick={copy} type="button">{zh ? '複製摘要' : 'Copy summary'}</button>
    </div>
  </dialog>;
}

export default function OperationsPanel({ zh, data, filter, onFilter, onOpen, days, snapshot, clock, stale, demo, onReorder }: Props) {
  const [editing, setEditing] = useState(false);
  const [report, setReport] = useState('');
  const { lists } = data;
  const rows = lists[filter];
  const labels = zh
    ? { priority: '優先', contracts: '合約', gaps: '缺口', all: '巡檢' }
    : { priority: 'Priority', contracts: 'Due', gaps: 'Gaps', all: 'Inspect' };
  const status = statusNames[filter as Health]?.[zh ? 0 : 1];
  const hints = {
    priority: zh ? '依告警等級排序，再列到期合約' : 'Highest severity first, then contracts due',
    contracts: zh ? `已逾期及 ${days} 天內到期，依日期排序` : `Overdue and due within ${days} days`,
    gaps: zh ? '已綁定但缺少監控資料' : 'Linked devices with missing data',
    all: zh ? '依共用順序巡檢已監控設備' : 'Monitored devices in inspection order',
  };
  return <div className={styles.panel} data-tour="operations">
    <div className={styles.heading}>
      <h3>{zh ? '維運總覽' : 'Operations'}</h3>
      {onReorder && lists.all.length > 1 && <button type="button" onClick={() => setEditing(true)}>
        {zh ? '巡檢順序' : 'Order'}
      </button>}
      {!demo && <button type="button" data-tour="handover" onClick={() =>
        setReport(handoverText(data, zh, snapshot, days, Date.now()))}>
        {zh ? '交班摘要' : 'Handover'}
      </button>}
    </div>
    <div className={styles.scope}>
      <span>{zh ? '全部機房' : 'All rooms'}</span>
      <span title={clock?.title} className={stale ? styles.stale : undefined}>{snapshot}</span>
      {!demo && clock?.warning && <small className={styles.clockWarning} title={clock.title}>
        {clock.warning}{zh ? '，已換算' : ' · adjusted'}
      </small>}
    </div>
    <div className={styles.tabs} role="group" aria-label={zh ? '維運分類' : 'Queue filters'} data-tour="ops-filters">
      {categories.map(key => <button key={key} data-filter={key} type="button" aria-pressed={filter === key}
        onClick={() => onFilter(key)}>
        <span>{labels[key]}</span><strong>{lists[key].length}</strong>
      </button>)}
    </div>
    <div className={styles.hint} data-active={!!status} role="status">
      {status ? <><strong>{status} · {rows.length}</strong>
        <button type="button" data-tour="clear-status" onClick={() => onFilter('priority')}>{zh ? '清除篩選' : 'Clear filter'}</button></>
        : hints[filter as keyof typeof hints]}
    </div>
    {!rows.length && <div className={styles.empty}>
      {filter === 'priority'
        ? (zh ? '目前清單沒有警告、嚴重告警或到期合約。' : 'No warnings, critical alerts or due contracts in this snapshot.')
        : filter === 'contracts'
          ? (zh ? '已填日期的合約都不在提醒範圍內。' : 'No recorded contracts within the reminder window.')
          : (zh ? '此分類沒有設備。' : 'No devices in this category.')}
      {filter !== 'gaps' && lists.gaps.length > 0 && <button type="button" onClick={() => onFilter('gaps')}>
        {zh ? `檢視 ${lists.gaps.length} 台監控缺口` : `Review ${lists.gaps.length} monitoring gaps`}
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
              { label: zh ? '查看設備' : 'Open device', run: () => onOpen(row) },
              copyAction(zh, zh ? '複製設備名稱' : 'Copy device name', row.name),
              copyAction(zh, zh ? '複製設備與位置' : 'Copy device and location', row.name + ' · ' + locationLabel(row, zh)),
              ...(row.alarm ? [copyAction(zh, zh ? '複製告警' : 'Copy alert', row.name + ' · ' + row.alarm.name)] : []),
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
      <button type="button" onClick={onBack} data-tour="ops-back">{backToRack ? (zh ? '← 機櫃' : '← Rack') : (zh ? '← 總覽' : '← List')}</button>
      <button type="button" data-tour="ops-locate" onClick={onLocate}>{zh ? '定位' : 'Locate'}</button>
      <button type="button" data-tour="ops-fit" onClick={onHome}>{zh ? '全景' : 'Fit'}</button>
      {cycle && <>
        <button type="button" title={zh ? '上一台' : 'Previous'} aria-label={zh ? '上一台' : 'Previous'} onClick={() => cycle.move(-1)}>‹</button>
        <span aria-live="polite">{cycle.index + 1}/{cycle.total}</span>
        <button type="button" title={zh ? '下一台' : 'Next'} aria-label={zh ? '下一台' : 'Next'} onClick={() => cycle.move(1)}>›</button>
      </>}
    </div>
    <div data-tour="ops-location" className={styles.location}>{locationLabel(row, zh)}</div>
    {row.gaps.length === 1 && <div className={styles.gap}>{gapLabel(row.gaps[0], zh)}</div>}
    {row.gaps.length > 1 && <details className={styles.gap}>
      <summary>{zh ? '監控缺口' : 'Monitoring gaps'} · {row.gaps.length}</summary>
      {row.gaps.map((gap, i) => <div key={i}>{gapLabel(gap, zh)}</div>)}
    </details>}
  </div>;
}

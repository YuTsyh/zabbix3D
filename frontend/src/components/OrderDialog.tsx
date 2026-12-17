import { useLanguage } from '../context/LanguageContext';
import { usePanelDialog } from './usePanelDialog';
import { useState, type ReactNode } from 'react';
import { byLocation, locationLabel, type OperationRow } from '../lib/operations';
import css from './OrderDialog.module.css';

export function OrderDialog({ title, tools, close, children, wide = false, busy = false }: {
  tools?: ReactNode; title: string; close: () => void; children: ReactNode; wide?: boolean; busy?: boolean;
}) {
  const { language } = useLanguage();
  const closeLabel = language === 'zh' ? '關閉' : 'Close';
  const { dialog, dismiss, onCancel } = usePanelDialog(close, true, busy);
  return <dialog className={css.dialog} data-wide={wide} ref={dialog} aria-label={title}
    onKeyDown={event => {
      if (event.key === 'Escape' && event.target instanceof HTMLInputElement && event.target.type === 'search') {
        event.preventDefault();
        event.stopPropagation();
        dismiss();
      }
    }}
    onCancel={onCancel}>
    <header><h2>{title}</h2>{tools}<button type="button" className={css.closeButton} disabled={busy} onClick={dismiss}
      aria-label={closeLabel} aria-keyshortcuts="Escape" title={closeLabel + ' · Esc'}>×</button></header>
    {children}
  </dialog>;
}

export function moveTo<T>(rows: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || from >= rows.length || to < 0 || to >= rows.length) return rows;
  const next = [...rows];
  next.splice(to, 0, next.splice(from, 1)[0]);
  return next;
}

export function MoveButtons({ zh, name, index, length, move }: {
  zh: boolean; name: string; index: number; length: number; move: (to: number) => void;
}) {
  return <>
    <button type="button" disabled={!index} aria-label={(zh ? '上移 ' : 'Move up ') + name}
      onClick={() => move(index - 1)}>↑</button>
    <button type="button" disabled={index === length - 1} aria-label={(zh ? '下移 ' : 'Move down ') + name}
      onClick={() => move(index + 1)}>↓</button>
  </>;
}

export function InspectionOrder({ devices, zh, close, refresh }: {
  devices: OperationRow[]; zh: boolean; close: () => void; refresh: () => Promise<void>;
}) {
  const [rows, setRows] = useState(devices);
  const [reset, setReset] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/settings/inspection-order', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: reset ? [] : rows.map(r => r.id) }),
      });
      if (res.status === 409) {
        await refresh();
        setError(zh ? '設備清單已變更，請關閉後重新排序。' : 'Device list changed. Reopen to reorder.');
        return;
      }
      if (!res.ok) throw new Error();
      await refresh();
      close();
    } catch {
      setError(zh ? '無法儲存順序，請重試。' : 'Unable to save order. Please retry.');
    } finally { setBusy(false); }
  };
  return <OrderDialog title={zh ? '巡檢順序' : 'Inspection order'} close={close} busy={busy}>
    <p>{zh ? '所有人共用。可指定位置或逐台移動，優先清單仍依告警等級排序。'
      : 'Shared by everyone. Choose a position or move one step. Priority still sorts by severity.'}</p>
    <ol className={css.list}>
      {rows.map((row, i) => {
        const move = (to: number) => {
          if (busy) return;
          setRows(moveTo(rows, i, to));
          setReset(false);
          requestAnimationFrame(() => document.getElementById('inspection-' + row.id)?.scrollIntoView({ block: 'nearest' }));
        };
        return <li key={row.id} id={'inspection-' + row.id}>
          <select aria-label={(zh ? '位置 ' : 'Position ') + row.name} value={i} disabled={busy}
            onChange={event => move(Number(event.target.value))}>
            {rows.map((_, j) => <option key={j} value={j}>{j + 1}</option>)}
          </select>
          <span>{row.name}<small>{locationLabel(row, zh)}</small></span>
          <MoveButtons name={row.name} index={i} length={rows.length} move={move} zh={zh} />
        </li>;
      })}
    </ol>
    {error && <p role="alert">{error}</p>}
    <footer>
      <button type="button" disabled={busy || reset} onClick={() => { setRows([...devices].sort(byLocation)); setReset(true); }}>
        {zh ? '恢復機櫃順序' : 'Reset to location'}
      </button>
      <button type="button" className={css.save} disabled={busy} onClick={save}>
        {busy ? '…' : zh ? '儲存順序' : 'Save order'}
      </button>
    </footer>
  </OrderDialog>;
}

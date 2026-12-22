import { dashboardText } from '../i18n/dashboard';
import { useLanguage } from '../context/LanguageContext';
import { usePanelDialog } from './usePanelDialog';
import { useState, type ReactNode } from 'react';
import { byLocation, locationLabel, type OperationRow } from '../lib/operations';
import css from './OrderDialog.module.css';

export function OrderDialog({ title, tools, close, children, wide = false, busy = false }: {
  tools?: ReactNode; title: string; close: () => void; children: ReactNode; wide?: boolean; busy?: boolean;
}) {
  const { language } = useLanguage();
  const closeLabel = dashboardText(language, 'orderDialog.close');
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

export function MoveButtons({ lang, name, index, length, move }: {
  lang: string; name: string; index: number; length: number; move: (to: number) => void;
}) {
  return <>
    <button type="button" disabled={!index} aria-label={(dashboardText(lang, 'orderDialog.moveUp')) + name}
      onClick={() => move(index - 1)}>↑</button>
    <button type="button" disabled={index === length - 1} aria-label={(dashboardText(lang, 'orderDialog.moveDown')) + name}
      onClick={() => move(index + 1)}>↓</button>
  </>;
}

export function InspectionOrder({ devices, lang, close, refresh }: {
  devices: OperationRow[]; lang: string; close: () => void; refresh: () => Promise<void>;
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
        setError(dashboardText(lang, 'orderDialog.deviceListChangedReopenToReorder'));
        return;
      }
      if (!res.ok) throw new Error();
      await refresh();
      close();
    } catch {
      setError(dashboardText(lang, 'orderDialog.unableToSaveOrderPleaseRetry'));
    } finally { setBusy(false); }
  };
  return <OrderDialog title={dashboardText(lang, 'orderDialog.inspectionOrder')} close={close} busy={busy}>
    <p>{dashboardText(lang, 'orderDialog.sharedByEveryoneChooseAPositionOr')}</p>
    <ol className={css.list}>
      {rows.map((row, i) => {
        const move = (to: number) => {
          if (busy) return;
          setRows(moveTo(rows, i, to));
          setReset(false);
          requestAnimationFrame(() => document.getElementById('inspection-' + row.id)?.scrollIntoView({ block: 'nearest' }));
        };
        return <li key={row.id} id={'inspection-' + row.id}>
          <select aria-label={(dashboardText(lang, 'orderDialog.position')) + row.name} value={i} disabled={busy}
            onChange={event => move(Number(event.target.value))}>
            {rows.map((_, j) => <option key={j} value={j}>{j + 1}</option>)}
          </select>
          <span>{row.name}<small>{locationLabel(row, lang)}</small></span>
          <MoveButtons name={row.name} index={i} length={rows.length} move={move} lang={lang} />
        </li>;
      })}
    </ol>
    {error && <p role="alert">{error}</p>}
    <footer>
      <button type="button" disabled={busy || reset} onClick={() => { setRows([...devices].sort(byLocation)); setReset(true); }}>
        {dashboardText(lang, 'orderDialog.resetToLocation')}
      </button>
      <button type="button" className={css.save} disabled={busy} onClick={save}>
        {busy ? '…' : dashboardText(lang, 'orderDialog.saveOrder')}
      </button>
    </footer>
  </OrderDialog>;
}

import { commonText } from '../../i18n/common';
import { zabbixText } from '../../i18n/zabbix';
import { usePanelDialog } from '../usePanelDialog';
import { useEffect, useMemo, useState } from 'react';
import { planHosts, type DirectoryHost } from '../../utils/hostPlan';
import css from './HostImport.module.css';
import styles from '../AdminEditor.module.css';

export default function HostImport({ hosts, visible, rooms, refresh, lang }: {
  hosts: DirectoryHost[]; visible: DirectoryHost[]; rooms: any[]; refresh: () => void; lang: string;
}) {
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState<string[]>([]);
  const [name, setName] = useState('Zabbix Lab');
  const [height, setHeight] = useState(1);
  const [busy, setBusy] = useState(false);
  const { dialog, dismiss, onCancel } = usePanelDialog(() => setOpen(false), open, busy);
  const [message, setMessage] = useState('');
  const [result, setResult] = useState('');
  const rows = useMemo(() => {
    const available = new Set(visible.map(h => h.hostid));
    return planHosts(hosts, rooms).filter(r => available.has(r.hostId));
  }, [hosts, visible, rooms]);
  const picked = rows.filter(r => ids.includes(r.hostId));
  const count = picked.filter(r => !r.deviceId).length;
  const perRack = Math.floor(42 / height);
  useEffect(() => { setIds([]); setMessage(''); }, [hosts, visible]);
  async function save() {
    if (busy || !picked.length) return;
    setBusy(true); setMessage('');
    try {
      const res = await fetch('/api/admin/zabbix/import', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ room: name.trim(), heightU: height, rows: picked.map(({ name, hostId, deviceId }) => ({ name, hostId, deviceId })) }) });
      const body = await res.json();
      if (!res.ok) {
        setMessage(body.error === 'room' ? zabbixText(lang, 'hostImport.chooseADifferentRoomName')
          : zabbixText(lang, 'hostImport.checkHostAccessDevicesAndModelsThen'));
        return;
      }
      setResult(zabbixText(lang, 'hostImport.created') + body.created + zabbixText(lang, 'hostImport.linked') + body.linked);
      setIds([]); setOpen(false); refresh();
    } catch { setMessage(zabbixText(lang, 'hostImport.refreshToVerifyTheResult')); }
    finally { setBusy(false); }
  }
  return <>
    <button type="button" data-tour="host-import" className={styles.btnSmall} onClick={() => {
      setIds([]); setMessage(''); setResult(''); setOpen(true);
    }}>{zabbixText(lang, 'hostImport.bulkImport')}</button>
    {result && <p role="status">{result}</p>}
    <dialog ref={dialog} className={css.dialog} aria-labelledby="import-title" onCancel={onCancel}>
      <h3 id="import-title">{zabbixText(lang, 'hostImport.importFilteredHosts')}</h3>
      <p>{zabbixText(lang, 'hostImport.linkExactMatchesAndRackNewHosts')}</p>
      <div className={css.actions}>
        <button disabled={busy} onClick={() => setIds(rows.slice(0,100).map(r => r.hostId))}>{zabbixText(lang, 'hostImport.first') + Math.min(rows.length,100)}</button>
        <button disabled={busy} onClick={() => setIds(rows.filter(r => r.deviceId).slice(0,100).map(r => r.hostId))}>{zabbixText(lang, 'hostImport.matchesOnly')}</button>
        <button disabled={busy} onClick={() => setIds([])}>{zabbixText(lang, 'hostImport.clear')}</button>
        <span>{picked.length} / {rows.length}</span>
      </div>
      <div className={css.rows}>
        {!rows.length && <p>{zabbixText(lang, 'hostImport.noEligibleHostsInThisFilter')}</p>}
        {rows.map(r => <label key={r.hostId}>
          <input type="checkbox" checked={ids.includes(r.hostId)} disabled={busy || (ids.length >= 100 && !ids.includes(r.hostId))}
            onChange={e => setIds(e.target.checked ? [...ids, r.hostId] : ids.filter(id => id !== r.hostId))} />
          <span>{r.name} · {r.hostId}</span>
          <small>{r.deviceId ? zabbixText(lang, 'hostImport.link') + r.target : zabbixText(lang, 'hostImport.create')}</small>
        </label>)}
      </div>
      {count > 0 && <div className={css.actions}>
        <input aria-label={zabbixText(lang, 'hostImport.newRoomName')} disabled={busy} maxLength={80} value={name} onChange={e => setName(e.target.value)} />
        <select aria-label={zabbixText(lang, 'hostImport.deviceHeight')} disabled={busy} value={height} onChange={e => setHeight(Number(e.target.value))}>
          {[1,2,4].map(h => <option value={h} key={h}>{h}U</option>)}
        </select>
        <span>{Math.ceil(count / perRack)} × 42U</span>
      </div>}
      <p>{zabbixText(lang, 'hostImport.create2') + count + zabbixText(lang, 'hostImport.serversLink') + (picked.length - count)}</p>
      {message && <p role="alert">{message}</p>}
      <div className={css.actions}>
        <button disabled={busy} onClick={dismiss}>{commonText(lang, 'cancel')}</button>
        <button disabled={busy || !picked.length || (count > 0 && !name.trim())} onClick={save}>{busy ? '…' : zabbixText(lang, 'hostImport.confirmImport')}</button>
      </div>
    </dialog>
  </>;
}

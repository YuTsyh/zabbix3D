import { usePanelDialog } from '../usePanelDialog';
import { useEffect, useMemo, useState } from 'react';
import { planHosts, type DirectoryHost } from '../../utils/hostPlan';
import css from './HostImport.module.css';
import styles from '../AdminEditor.module.css';

export default function HostImport({ hosts, visible, rooms, refresh, zh }: {
  hosts: DirectoryHost[]; visible: DirectoryHost[]; rooms: any[]; refresh: () => void; zh: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState<string[]>([]);
  const [name, setName] = useState('Zabbix Lab');
  const [height, setHeight] = useState(1);
  const [busy, setBusy] = useState(false);
  const { dialog, dismiss, onCancel } = usePanelDialog(() => setOpen(false), open, busy);
  const [message, setMessage] = useState('');
  const [result, setResult] = useState('');
  const t = (a: string, b: string) => zh ? a : b;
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
        setMessage(body.error === 'room' ? t('機房名稱已存在，請更名。', 'Choose a different room name.')
          : t('無法匯入，請確認主機、設備與型號並重新整理。', 'Check host access, devices and models, then refresh.'));
        return;
      }
      setResult(t('新增 ', 'Created ') + body.created + t(' 台，綁定 ', ' · Linked ') + body.linked);
      setIds([]); setOpen(false); refresh();
    } catch { setMessage(t('無法確認結果，請重新整理。', 'Refresh to verify the result.')); }
    finally { setBusy(false); }
  }
  return <>
    <button type="button" data-tour="host-import" className={styles.btnSmall} onClick={() => {
      setIds([]); setMessage(''); setResult(''); setOpen(true);
    }}>{t('批次匯入', 'Bulk import')}</button>
    {result && <p role="status">{result}</p>}
    <dialog ref={dialog} className={css.dialog} aria-labelledby="import-title" onCancel={onCancel}>
      <h3 id="import-title">{t('匯入篩選結果', 'Import filtered hosts')}</h3>
      <p>{t('同名設備只綁定，其他主機排入新機房。略過已綁定、停用、插座及名稱有衝突的項目。每次最多 100 台。', 'Link exact matches and rack new hosts in a new room. Linked, disabled, outlet and ambiguous matches are skipped. Up to 100 hosts.')}</p>
      <div className={css.actions}>
        <button disabled={busy} onClick={() => setIds(rows.slice(0,100).map(r => r.hostId))}>{t('選取前 ', 'First ') + Math.min(rows.length,100)}</button>
        <button disabled={busy} onClick={() => setIds(rows.filter(r => r.deviceId).slice(0,100).map(r => r.hostId))}>{t('僅同名', 'Matches only')}</button>
        <button disabled={busy} onClick={() => setIds([])}>{t('清除', 'Clear')}</button>
        <span>{picked.length} / {rows.length}</span>
      </div>
      <div className={css.rows}>
        {!rows.length && <p>{t('此篩選條件沒有可匯入的主機。', 'No eligible hosts in this filter.')}</p>}
        {rows.map(r => <label key={r.hostId}>
          <input type="checkbox" checked={ids.includes(r.hostId)} disabled={busy || (ids.length >= 100 && !ids.includes(r.hostId))}
            onChange={e => setIds(e.target.checked ? [...ids, r.hostId] : ids.filter(id => id !== r.hostId))} />
          <span>{r.name} · {r.hostId}</span>
          <small>{r.deviceId ? t('綁定 ', 'Link ') + r.target : t('新增', 'Create')}</small>
        </label>)}
      </div>
      {count > 0 && <div className={css.actions}>
        <input aria-label={t('新機房名稱', 'New room name')} disabled={busy} maxLength={80} value={name} onChange={e => setName(e.target.value)} />
        <select aria-label={t('設備高度', 'Device height')} disabled={busy} value={height} onChange={e => setHeight(Number(e.target.value))}>
          {[1,2,4].map(h => <option value={h} key={h}>{h}U</option>)}
        </select>
        <span>{Math.ceil(count / perRack)} × 42U</span>
      </div>}
      <p>{t('新增 ', 'Create ') + count + t(' 台伺服器，綁定 ', ' servers · Link ') + (picked.length - count)}</p>
      {message && <p role="alert">{message}</p>}
      <div className={css.actions}>
        <button disabled={busy} onClick={dismiss}>{t('取消', 'Cancel')}</button>
        <button disabled={busy || !picked.length || (count > 0 && !name.trim())} onClick={save}>{busy ? '…' : t('確認匯入', 'Confirm import')}</button>
      </div>
    </dialog>
  </>;
}

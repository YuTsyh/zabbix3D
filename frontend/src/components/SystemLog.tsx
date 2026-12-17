import {timeZone,zoneLabel} from '../lib/displayTime';
import { usePanelDialog } from './usePanelDialog';
import { useEffect, useState } from 'react';
import { useLanguage } from '../context/LanguageContext';
import styles from './SystemLog.module.css';

const labels: Record<string, [string, string]> = {
  access: ['登入與帳號', 'Access'], assets: ['資產', 'Assets'], import: ['匯入', 'Import'], monitoring: ['監控', 'Monitoring'],
  'account.create': ['新增帳號', 'Created account'], 'account.role': ['變更權限', 'Changed role'],
  'account.disable': ['停用帳號', 'Disabled account'], 'account.enable': ['啟用帳號', 'Enabled account'],
  'account.reset': ['重設密碼', 'Reset password'], 'account.password': ['變更密碼', 'Changed password'],
  login: ['登入成功', 'Signed in'], 'delete.room': ['刪除機房', 'Deleted room'], 'delete.rack': ['刪除機櫃', 'Deleted rack'],
  'device.create':['新增設備','Added device'], 'device.update':['變更設備','Updated device'],
  'device.connect':['接線','Connected'], 'device.disconnect':['拆線','Disconnected'],
  'device.contract':['合約變更','Updated contract'],
  'delete.device': ['刪除設備', 'Deleted device'], 'delete.assetModel': ['刪除型號', 'Deleted model'],
  'import.replace': ['覆蓋匯入', 'Replaced inventory'], 'import.merge': ['合併匯入', 'Merged inventory'],
  'assets.importHosts': ['批次匯入主機', 'Imported Zabbix hosts'],
  'sync.mapping': ['更新監控項目對應', 'Updated metric mapping'],
  'sync.connection': ['更新 Zabbix 連線', 'Updated Zabbix connection'],
  'sync.disconnect': ['解除 Zabbix 連線', 'Disconnected Zabbix'],
  'sync.settings': ['更新同步設定', 'Updated sync settings'],
  'sync.failed': ['Zabbix 同步中斷', 'Zabbix sync failed'], 'sync.recovered': ['Zabbix 同步恢復', 'Zabbix sync recovered']
};
interface LogRow {
  id: number; occurredAt: string; category: string; action: string; username: string | null; ip: string | null; detail: string | null;
}
function LogWindow({ close, guided }: { close: () => void; guided: boolean }) {
  const { language } = useLanguage();
  const zh = language === 'zh';
  const label = (key: string) => labels[key]?.[zh ? 0 : 1] ?? key;
  const { dialog, dismiss, onCancel } = usePanelDialog(close);
  const [category, setCategory] = useState('');
  const [before, setBefore] = useState<number | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [rows, setRows] = useState<LogRow[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState(false);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (category) params.set('category', category);
    if (before) params.set('before', String(before));
    setBusy(true);
    setError(false);
    void (async () => {
      try {
        const response = await fetch('/api/admin/system-logs?' + params, { signal: controller.signal, cache: 'no-store' });
        if (!response.ok) throw new Error();
        const page = await response.json();
        if (controller.signal.aborted) return;
        setRows(previous => before ? [...previous, ...page.events] : page.events);
        setNext(page.nextBefore);
      } catch {
        if (!controller.signal.aborted) setError(true);
      } finally {
        if (!controller.signal.aborted) setBusy(false);
      }
    })();
    return () => controller.abort();
  }, [category, before, refresh]);

  const time = new Intl.DateTimeFormat(zh ? 'zh-TW' : 'en-GB', {
    timeZone, dateStyle: 'short', timeStyle: 'medium', hour12: false
  });
  const detail = (row: LogRow) => {
    if (row.detail && row.action.startsWith('device.')) {
      try { return JSON.parse(row.detail).text } catch { return row.detail }
    }
    if (!row.detail || row.category !== 'import') return row.detail;
    try {
      const n = JSON.parse(row.detail);
      return zh ? `匯入後共 ${n.rooms} 機房、${n.racks} 機櫃、${n.devices} 設備、${n.connections} 連線`
        : `After import: ${n.rooms} rooms, ${n.racks} racks, ${n.devices} devices, ${n.connections} connections`;
    } catch { return row.detail; }
  };
  return <dialog id="system-log" ref={dialog} className={styles.window} aria-labelledby="system-log-title" onCancel={onCancel}>
    <header><h2 id="system-log-title">{zh ? '系統日誌' : 'System log'}</h2>
      <button type="button" onClick={dismiss}>{zh ? '關閉' : 'Close'} · Esc</button></header>
    {guided && <p className={styles.walkthrough}>{zh
      ? '點選下方分類即可篩選。試試「登入與帳號」，由上往下查看最近登入的時間、帳號與來源 IP。按 Esc 回到使用手冊。'
      : 'Choose a category below. Try Access to see recent sign-ins, newest first, with time, account and source IP. Press Esc to return to the guide.'}</p>}
    <section>
      <div className={styles.categories} role="group" aria-label={zh ? '日誌分類' : 'Log categories'}>
        {['', 'access', 'assets', 'import', 'monitoring'].map(key => <button key={key} type="button"
          aria-pressed={category === key} onClick={() => {
            if (key === category) return;
            setRows([]); setNext(null); setBefore(null); setCategory(key);
          }}>{key ? label(key) : zh ? '全部' : 'All'}</button>)}
      </div>
      <button type="button" onClick={() => { setBefore(null); setRefresh(n => n + 1); }}>{zh ? '重新整理' : 'Refresh'}</button>
    </section>
    <div className={styles.scroll}>
      <table><thead><tr>{(zh ? ['時間（'+zoneLabel+'）', '分類', '事件', '使用者', '來源 IP'] : ['Time ('+zoneLabel+')', 'Category', 'Event', 'User', 'Source IP']).map(s => <th key={s}>{s}</th>)}</tr></thead>
        <tbody>{rows.map(r => <tr key={r.id}><td>{time.format(new Date(r.occurredAt))}</td><td>{label(r.category)}</td>
          <td>{label(r.action)}{r.detail && <small>{detail(r)}</small>}</td><td>{r.username ?? (zh ? '系統' : 'System')}</td><td>{r.ip ?? '—'}</td>
        </tr>)}</tbody></table>
    </div>
    {error && <p role="alert">{zh ? '日誌載入失敗，請重新整理。' : 'Could not load events. Please refresh.'}</p>}
    {busy && <p role="status">{zh ? '載入中…' : 'Loading…'}</p>}
    {!error && !busy && !rows.length && <p>{zh ? '此分類尚無紀錄。' : 'No events in this category.'}</p>}
    {next && !busy && !error && <button onClick={() => setBefore(next)}>{zh ? '載入更早紀錄' : 'Load older events'}</button>}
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

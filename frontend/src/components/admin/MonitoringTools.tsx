import { useEffect, useState } from 'react';
import styles from '../AdminEditor.module.css';
import css from './ZabbixSettings.module.css';

const fields = ['cpu', 'memory', 'disk'] as const;
type Keys = Record<typeof fields[number], string>;
type Check = { method: string; state: string };
const base = '/api/admin/zabbix/';

export default function MonitoringTools({ zh, configured }: { zh: boolean; configured: boolean }) {
  const [keys, setKeys] = useState<Keys>();
  const [checks, setChecks] = useState<Check[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [saved, setSaved] = useState(false);
  const [open, setOpen] = useState(false);
  const [retry, setRetry] = useState(0);
  const t = (a: string, b: string) => zh ? a : b;
  useEffect(() => {
    if (!open || keys) return;
    const controller = new AbortController();
    setError(false);
    fetch(base + 'mapping', { signal: controller.signal }).then(async r => {
      if (!r.ok) throw Error();
      const value = await r.json();
      if (!controller.signal.aborted) setKeys(value);
    }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [open, retry, keys]);
  async function submit(test: boolean) {
    setBusy(true); setSaved(false); setError(false);
    if (test) setChecks([]);
    try {
      const res = await fetch(base + (test ? 'diagnose' : 'mapping'), test ? { method: 'POST' } : {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.fromEntries(fields.map(f => [f, keys![f].trim()]))),
      });
      if (!res.ok) throw Error();
      const data = await res.json();
      if (test) setChecks(data);
      else { setKeys(data); setSaved(true); }
    } catch { setError(true); }
    finally { setBusy(false); }
  }
  const states: Record<string, string> = { ok: t('可讀取', 'Readable'), empty: t('無可見資料', 'No visible data'),
    failed: t('無法連線', 'Unavailable'), denied: t('請檢查權限及版本', 'Check role and version') };
  return <details className={css.box} onToggle={e => setOpen(e.currentTarget.open)}>
    <summary data-tour="monitor-tools">{t('API 診斷與指標對應', 'Diagnostics & metric keys')}</summary>
    {configured && <div className={css.actions}>
      <button className={styles.btnSmall} disabled={busy} onClick={() => submit(true)}>{t('檢查版本與權限', 'Check version and access')}</button>
    </div>}
    <div aria-live="polite">{checks.map(c => <p key={c.method}>{c.method} · {states[c.state] ?? c.state}</p>)}</div>
    <p>{t('全站套用。填入使用率項目 Key（0–100%）。留空或找不到有效數值時自動判讀。', 'Set site-wide utilization keys (0–100%). Missing or invalid readings use automatic detection.')}</p>
    {keys && <>
      {fields.map((field, i) => <label className={css.credential} key={field}>
        {['CPU', t('記憶體', 'Memory'), t('磁碟', 'Disk')][i]}
        <input className={styles.formInput} disabled={busy} value={keys[field]} maxLength={512} spellCheck={false}
          placeholder={t('自動', 'Automatic')} onChange={e => { setKeys({ ...keys, [field]: e.target.value }); setSaved(false); }} />
      </label>)}
      <div className={css.actions}>
        <button className={styles.btnSmall} disabled={busy} onClick={() => submit(false)}>{t('儲存對應', 'Save mapping')}</button>
      </div>
    </>}
    {!keys && !error || busy ? <p role="status">{t('處理中…','Working…')}</p> : null}
    {error && <p role="alert">{t('請求失敗。', 'Request failed.')}
      {!keys && <button onClick={() => setRetry(r => r + 1)}>{t('重試','Retry')}</button>}</p>}
    {saved && <p role="status">{t('已儲存，下次同步生效。', 'Saved for the next sync.')}</p>}
  </details>;
}

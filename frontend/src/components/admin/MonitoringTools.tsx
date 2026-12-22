import { commonText } from '../../i18n/common';
import { zabbixText } from '../../i18n/zabbix';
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
  const states: Record<string, string> = { ok: zabbixText(zh, 'monitoringTools.readable'), empty: zabbixText(zh, 'monitoringTools.noVisibleData'),
    failed: zabbixText(zh, 'monitoringTools.unavailable'), denied: zabbixText(zh, 'monitoringTools.checkRoleAndVersion') };
  return <details className={css.box} onToggle={e => setOpen(e.currentTarget.open)}>
    <summary data-tour="monitor-tools">{zabbixText(zh, 'monitoringTools.diagnosticsMetricKeys')}</summary>
    {configured && <div className={css.actions}>
      <button className={styles.btnSmall} disabled={busy} onClick={() => submit(true)}>{zabbixText(zh, 'monitoringTools.checkVersionAndAccess')}</button>
    </div>}
    <div aria-live="polite">{checks.map(c => <p key={c.method}>{c.method} · {states[c.state] ?? c.state}</p>)}</div>
    <p>{zabbixText(zh, 'monitoringTools.setSiteWideUtilizationKeys0100')}</p>
    {keys && <>
      {fields.map((field, i) => <label className={css.credential} key={field}>
        {['CPU', commonText(zh, 'memoryUsage'), commonText(zh, 'diskSpace')][i]}
        <input className={styles.formInput} disabled={busy} value={keys[field]} maxLength={512} spellCheck={false}
          placeholder={zabbixText(zh, 'monitoringTools.automatic')} onChange={e => { setKeys({ ...keys, [field]: e.target.value }); setSaved(false); }} />
      </label>)}
      <div className={css.actions}>
        <button className={styles.btnSmall} disabled={busy} onClick={() => submit(false)}>{zabbixText(zh, 'monitoringTools.saveMapping')}</button>
      </div>
    </>}
    {!keys && !error || busy ? <p role="status">{zabbixText(zh, 'monitoringTools.working')}</p> : null}
    {error && <p role="alert">{zabbixText(zh, 'monitoringTools.requestFailed')}
      {!keys && <button onClick={() => setRetry(r => r + 1)}>{zabbixText(zh, 'bindHostModal.retry')}</button>}</p>}
    {saved && <p role="status">{zabbixText(zh, 'monitoringTools.savedForTheNextSync')}</p>}
  </details>;
}

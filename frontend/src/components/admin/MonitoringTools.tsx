import { commonText } from '../../i18n/common';
import { zabbixText } from '../../i18n/zabbix';
import { useEffect, useState } from 'react';
import styles from '../AdminEditor.module.css';
import css from './ZabbixSettings.module.css';

const fields = ['cpu', 'memory', 'disk'] as const;
type Keys = Record<typeof fields[number], string>;
type Check = { method: string; state: string };
const base = '/api/admin/zabbix/';

export default function MonitoringTools({ lang, configured }: { lang: string; configured: boolean }) {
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
  const states: Record<string, string> = { ok: zabbixText(lang, 'monitoringTools.readable'), empty: zabbixText(lang, 'monitoringTools.noVisibleData'),
    failed: zabbixText(lang, 'monitoringTools.unavailable'), denied: zabbixText(lang, 'monitoringTools.checkRoleAndVersion') };
  return <details className={css.box} onToggle={e => setOpen(e.currentTarget.open)}>
    <summary data-tour="monitor-tools">{zabbixText(lang, 'monitoringTools.diagnosticsMetricKeys')}</summary>
    {configured && <div className={css.actions}>
      <button className={styles.btnSmall} disabled={busy} onClick={() => submit(true)}>{zabbixText(lang, 'monitoringTools.checkVersionAndAccess')}</button>
    </div>}
    <div aria-live="polite">{checks.map(c => <p key={c.method}>{c.method} · {states[c.state] ?? c.state}</p>)}</div>
    <p>{zabbixText(lang, 'monitoringTools.setSiteWideUtilizationKeys0100')}</p>
    {keys && <>
      {fields.map((field, i) => <label className={css.credential} key={field}>
        {['CPU', commonText(lang, 'memoryUsage'), commonText(lang, 'diskSpace')][i]}
        <input className={styles.formInput} disabled={busy} value={keys[field]} maxLength={512} spellCheck={false}
          placeholder={zabbixText(lang, 'monitoringTools.automatic')} onChange={e => { setKeys({ ...keys, [field]: e.target.value }); setSaved(false); }} />
      </label>)}
      <div className={css.actions}>
        <button className={styles.btnSmall} disabled={busy} onClick={() => submit(false)}>{zabbixText(lang, 'monitoringTools.saveMapping')}</button>
      </div>
    </>}
    {!keys && !error || busy ? <p role="status">{zabbixText(lang, 'monitoringTools.working')}</p> : null}
    {error && <p role="alert">{zabbixText(lang, 'monitoringTools.requestFailed')}
      {!keys && <button onClick={() => setRetry(r => r + 1)}>{zabbixText(lang, 'bindHostModal.retry')}</button>}</p>}
    {saved && <p role="status">{zabbixText(lang, 'monitoringTools.savedForTheNextSync')}</p>}
  </details>;
}

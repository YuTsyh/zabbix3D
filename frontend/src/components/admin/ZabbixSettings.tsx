import { commonText } from '../../i18n/common';
import { zabbixText } from '../../i18n/zabbix';
import { useEffect, useState } from 'react';
import styles from '../AdminEditor.module.css';
import css from './ZabbixSettings.module.css';

type Options = { intervalSec: number; timeoutMs: number; batchSize: number };
type Settings = {
  source?: 'environment' | 'web' | 'none'; endpoint?: string; unreadable?: boolean;
  origin: string; hasToken: boolean; configured: boolean;
  options: Options; defaults: Options; limits: Record<keyof Options, [number, number]>;
};
const fields = ['intervalSec', 'timeoutMs', 'batchSize'] as const;
const url = '/api/admin/zabbix';

export default function ZabbixSettings({ lang, onConnection }: { lang: string; onConnection?: (enabled: boolean) => void }) {
  const [data, setData] = useState<Settings>();
  const [draft, setDraft] = useState<Options>();
  const [address, setAddress] = useState('');
  const [token, setToken] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState<'disconnect' | 'load' | 'test' | 'save' | null>('load');
  const [feedback, setFeedback] = useState<{ error?: boolean; text: string }>();
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setBusy('load');
    setFeedback(undefined);
    fetch(url, { signal: controller.signal, cache: 'no-store' }).then(async res => {
      if (!res.ok) throw Error();
      const body = await res.json();
      if (!body?.limits || !body?.options) throw Error();
      if (!controller.signal.aborted) { setData(body); setDraft(body.options); setAddress(body.endpoint || ''); setToken(''); setConfirm(false); }
    }).catch(() => {
      if (!controller.signal.aborted) setFeedback({ error: true, text: zabbixText(lang, 'zabbixSettings.couldNotLoadSettings') });
    }).finally(() => { if (!controller.signal.aborted) setBusy(null); });
    return () => controller.abort();
  }, [reload, lang]);

  const valid = (k: keyof Options) => !!data && !!draft && Number.isInteger(draft[k])
    && draft[k] >= data.limits[k][0] && draft[k] <= data.limits[k][1];
  const managed = data?.source === 'environment';
  const secure = window.isSecureContext !== false;
  const base = address.trim().replace(/\/+$/, '');
  const endpoint = !base || base.endsWith('/api_jsonrpc.php') ? base : base + '/api_jsonrpc.php';
  const changedUrl = endpoint !== (data?.endpoint || '');
  const connecting = !managed && (changedUrl || !!token);
  const canConnect = secure && /^https:\/\/[^/\s]+\/.*$/i.test(endpoint) && !!token.trim();
  const dirty = connecting || fields.some(k => draft?.[k] !== data?.options[k]);
  const submit = async (kind: 'test' | 'save' | 'disconnect') => {
    if (!draft || busy || !data) return;
    const test = kind === 'test';
    const remove = kind === 'disconnect';
    const connection = connecting || remove;
    setBusy(kind);
    setFeedback(undefined);
    setConfirm(false);
    try {
      const payload = connecting ? { url: endpoint, token: token.trim(), options: draft }
        : test ? { timeoutMs: draft.timeoutMs } : draft;
      const res = await fetch(connection ? url + '/connection' : test ? url + '/test' : url, remove
        ? { method: 'DELETE' }
        : { method: test ? 'POST' : 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const result = await res.json();
      if (!res.ok) {
        const text = result.error === 'timeout' ? zabbixText(lang, 'zabbixSettings.timedOutCheckTheNetworkOrTimeout')
          : result.error === 'denied' ? zabbixText(lang, 'zabbixSettings.checkTheTokenAndHostReadAccess')
          : result.error === 'busy' ? zabbixText(lang, 'zabbixSettings.syncInProgressRetryShortly')
          : result.error === 'invalid' ? zabbixText(lang, 'zabbixSettings.checkTheHttpsUrlAllowedOriginsAnd')
          : result.error === 'unreachable' ? zabbixText(lang, 'zabbixSettings.checkTheApiPathTlsCertificateAnd')
          : zabbixText(lang, 'zabbixSettings.notSavedCheckSettingsAndPermissions');
        setFeedback({ error: true, text });
      } else if (test) {
        setFeedback({ text: zabbixText(lang, 'zabbixSettings.connected') + ' · ' + result.durationMs + ' ms'
          + (result.visible ? '' : zabbixText(lang, 'zabbixSettings.noVisibleHosts')) });
      } else {
        setData(result); setDraft(result.options); setAddress(result.endpoint || ''); setToken('');
        if (connection) onConnection?.(result.configured);
        setFeedback({ text: remove ? zabbixText(lang, 'zabbixSettings.disconnectedDeviceLinksRetained')
          : connecting ? zabbixText(lang, 'zabbixSettings.connectedAndSaved') + (result.visible ? '' : zabbixText(lang, 'zabbixSettings.noVisibleHosts'))
          : zabbixText(lang, 'zabbixSettings.savedForTheNextSync') });
      }
    } catch {
      setFeedback({ error: true, text: zabbixText(lang, 'zabbixSettings.noResponseReloadToCheck') });
    } finally { setBusy(null); }
  };
  const names = [zabbixText(lang, 'zabbixSettings.syncIntervalS'), zabbixText(lang, 'zabbixSettings.timeoutMs'), zabbixText(lang, 'zabbixSettings.hostsPerBatch')];
  return <details className={css.box}>
    <summary data-tour="api-settings">Zabbix API
      <span>{data ? (data.configured ? zabbixText(lang, 'zabbixSettings.configured') : zabbixText(lang, 'zabbixSettings.setupNeeded')) : '…'}</span>
    </summary>
    {data && draft && <>
      {managed ? <p>{data.origin || zabbixText(lang, 'zabbixSettings.noUrl')} · {zabbixText(lang, 'zabbixSettings.serverManagedUpdateTheUrlAndToken')}</p>
        : <>
          {data.unreadable && <p role="alert">{zabbixText(lang, 'zabbixSettings.cannotLoadTheSavedConnectionCheckThe')}</p>}
          {!secure && <p role="alert">{zabbixText(lang, 'zabbixSettings.openAdminOverHttpsOrOnLocalhost')}</p>}
          <label className={css.credential}>
            <span>{zabbixText(lang, 'zabbixSettings.zabbixUrl')}</span>
            <input type="url" data-tour="api-url" value={address} placeholder="https://monitor.example.org/zabbix"
              autoComplete="off" spellCheck={false} disabled={!!busy || !secure} className={styles.formInput}
              onChange={e => { setAddress(e.target.value); setFeedback(undefined); setConfirm(false); }} />
            <small>{address.trim() ? endpoint : zabbixText(lang, 'zabbixSettings.enterTheHttpsBaseUrlWeAppend')}</small>
          </label>
          <label className={css.credential}>
            <span>{zabbixText(lang, 'zabbixSettings.readOnlyApiToken')}</span>
            <input type="password" autoComplete="new-password" data-tour="api-token" value={token}
              placeholder={data.hasToken && !changedUrl ? zabbixText(lang, 'zabbixSettings.savedEnterANewTokenToReplace') : zabbixText(lang, 'zabbixSettings.pasteApiToken')}
              disabled={!!busy || !secure} className={styles.formInput}
              onChange={e => { setToken(e.target.value); setFeedback(undefined); setConfirm(false); }} />
          </label>
          {changedUrl && data.hasToken && <p>{zabbixText(lang, 'zabbixSettings.reEnterTheTokenForANew')}</p>}
          <p>{zabbixText(lang, 'zabbixSettings.testChecksHostAccessOnlyNewCredentials')}</p>
        </>}
      {fields.map((k, i) => <label key={k}>
        <span>{names[i]}<small>{data.limits[k].join(' – ')}</small></span>
        <input type="number" className={styles.formInput} data-tour={'api-' + k} min={data.limits[k][0]}
          max={data.limits[k][1]} value={draft[k] || ''} disabled={!!busy} aria-invalid={!valid(k)}
          onChange={e => { setDraft({ ...draft, [k]: Number(e.target.value) }); setFeedback(undefined); }} />
      </label>)}
      <div className={css.actions}>
        <button type="button" className={styles.btnSmall} data-tour="api-test"
          disabled={!!busy || (connecting ? !canConnect || !fields.every(valid) : !data.configured || !valid('timeoutMs'))} onClick={() => submit('test')}>
          {busy === 'test' ? zabbixText(lang, 'zabbixSettings.testing') : zabbixText(lang, 'zabbixSettings.testConnection')}
        </button>
        <button type="button" className={styles.btnSmall} disabled={!!busy}
          onClick={() => { setDraft(data.defaults); setFeedback(undefined); }}>{zabbixText(lang, 'zabbixSettings.defaults')}</button>
        <button type="button" className={styles.btnSmall + ' ' + styles.btnPrimary}
          disabled={!!busy || !dirty || !fields.every(valid) || (connecting && !canConnect)} onClick={() => submit('save')}>
          {busy === 'save' ? zabbixText(lang, 'zabbixSettings.saving') : connecting ? zabbixText(lang, 'zabbixSettings.verifyAndSave') : commonText(lang, 'saveChanges')}
        </button>
      </div>
      {data.source === 'web' && <div className={css.actions}>
        {confirm ? <>
          <p>{zabbixText(lang, 'zabbixSettings.removeCredentialsAndStopSyncDevicesAnd')}</p>
          <button type="button" className={styles.btnSmall} onClick={() => setConfirm(false)}>{commonText(lang, 'cancel')}</button>
          <button type="button" className={styles.btnSmall} onClick={() => submit('disconnect')}>{zabbixText(lang, 'zabbixSettings.confirmDisconnect')}</button>
        </> : <button type="button" className={styles.btnSmall} disabled={!!busy} onClick={() => setConfirm(true)}>{zabbixText(lang, 'zabbixSettings.disconnect')}</button>}
      </div>}
      {dirty && <p>{fields.every(valid) ? zabbixText(lang, 'zabbixSettings.unsavedChanges') : zabbixText(lang, 'zabbixSettings.enterWholeNumbersInRange')}</p>}
    </>}
    {feedback && <p role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
    {!data && !busy && <button type="button" className={styles.btnSmall} onClick={() => setReload(n => n + 1)}>{zabbixText(lang, 'bindHostModal.retry')}</button>}
  </details>;
}

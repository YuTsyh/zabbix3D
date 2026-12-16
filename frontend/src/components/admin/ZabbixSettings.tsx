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

export default function ZabbixSettings({ zh, onConnection }: { zh: boolean; onConnection?: (enabled: boolean) => void }) {
  const [data, setData] = useState<Settings>();
  const [draft, setDraft] = useState<Options>();
  const [address, setAddress] = useState('');
  const [token, setToken] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState<'disconnect' | 'load' | 'test' | 'save' | null>('load');
  const [feedback, setFeedback] = useState<{ error?: boolean; text: string }>();
  const [reload, setReload] = useState(0);
  const t = (a: string, b: string) => zh ? a : b;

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
      if (!controller.signal.aborted) setFeedback({ error: true, text: zh ? '讀取設定失敗' : 'Could not load settings' });
    }).finally(() => { if (!controller.signal.aborted) setBusy(null); });
    return () => controller.abort();
  }, [reload, zh]);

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
        const text = result.error === 'timeout' ? t('連線逾時，請確認網路或調整逾時。', 'Timed out. Check the network or timeout.')
          : result.error === 'denied' ? t('請確認權杖與主機讀取權限。', 'Check the token and host read access.')
          : result.error === 'busy' ? t('同步進行中，請稍後重試。', 'Sync in progress. Retry shortly.')
          : result.error === 'invalid' ? t('請檢查 HTTPS 網址、允許的站台及權杖格式。', 'Check the HTTPS URL, allowed origins and token format.')
          : result.error === 'unreachable' ? t('無法連線，請確認 API 路徑、TLS 憑證及網路。', 'Check the API path, TLS certificate and network.')
          : t('未儲存，請確認設定與登入權限。', 'Not saved. Check settings and permissions.');
        setFeedback({ error: true, text });
      } else if (test) {
        setFeedback({ text: t('連線成功', 'Connected') + ' · ' + result.durationMs + ' ms'
          + (result.visible ? '' : t(' · 無可見主機', ' · No visible hosts')) });
      } else {
        setData(result); setDraft(result.options); setAddress(result.endpoint || ''); setToken('');
        if (connection) onConnection?.(result.configured);
        setFeedback({ text: remove ? t('已解除連線，保留設備綁定。', 'Disconnected. Device links retained.')
          : connecting ? t('已連線並儲存', 'Connected and saved') + (result.visible ? '' : t(' · 無可見主機', ' · No visible hosts'))
          : t('已儲存，下一輪同步生效。', 'Saved for the next sync.') });
      }
    } catch {
      setFeedback({ error: true, text: t('無法取得回應，請重新載入確認。', 'No response. Reload to check.') });
    } finally { setBusy(null); }
  };
  const names = zh ? ['同步間隔（秒）', '請求逾時（毫秒）', '每批主機數'] : ['Sync interval (s)', 'Timeout (ms)', 'Hosts per batch'];
  return <details className={css.box}>
    <summary data-tour="api-settings">Zabbix API
      <span>{data ? (data.configured ? t('已設定', 'Configured') : t('待設定', 'Setup needed')) : '…'}</span>
    </summary>
    {data && draft && <>
      {managed ? <p>{data.origin || t('未設定網址', 'No URL')} · {t('由伺服器管理，請在環境變數更新網址與權杖。', 'Server managed. Update the URL and token in the environment.')}</p>
        : <>
          {data.unreadable && <p role="alert">{t('無法開啟已儲存的連線，請確認加密金鑰或重新設定。', 'Cannot load the saved connection. Check the encryption key or reconnect.')}</p>}
          {!secure && <p role="alert">{t('請以 HTTPS 或本機網址開啟管理頁後輸入權杖。', 'Open Admin over HTTPS or on localhost to enter a token.')}</p>}
          <label className={css.credential}>
            <span>{t('Zabbix 網址', 'Zabbix URL')}</span>
            <input type="url" data-tour="api-url" value={address} placeholder="https://monitor.example.org/zabbix"
              autoComplete="off" spellCheck={false} disabled={!!busy || !secure} className={styles.formInput}
              onChange={e => { setAddress(e.target.value); setFeedback(undefined); setConfirm(false); }} />
            <small>{address.trim() ? endpoint : t('輸入 HTTPS 網址，系統會補上 /api_jsonrpc.php。', 'Enter the HTTPS base URL. We append /api_jsonrpc.php.')}</small>
          </label>
          <label className={css.credential}>
            <span>{t('唯讀 API 權杖', 'Read-only API token')}</span>
            <input type="password" autoComplete="new-password" data-tour="api-token" value={token}
              placeholder={data.hasToken && !changedUrl ? t('已設定，輸入新權杖可更換', 'Saved. Enter a new token to replace it') : t('貼上 API 權杖', 'Paste API token')}
              disabled={!!busy || !secure} className={styles.formInput}
              onChange={e => { setToken(e.target.value); setFeedback(undefined); setConfirm(false); }} />
          </label>
          {changedUrl && data.hasToken && <p>{t('更換網址須重新輸入權杖。請確認新站台的主機 ID 與現有綁定一致。', 'Re-enter the token for a new URL. Verify existing host IDs match the new server.')}</p>}
          <p>{t('測試只檢查主機讀取權限。儲存新連線前會再驗證一次。', 'Test checks host access only. New credentials are verified again on save.')}</p>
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
          {busy === 'test' ? t('測試中…', 'Testing…') : t('測試連線', 'Test connection')}
        </button>
        <button type="button" className={styles.btnSmall} disabled={!!busy}
          onClick={() => { setDraft(data.defaults); setFeedback(undefined); }}>{t('載入預設', 'Defaults')}</button>
        <button type="button" className={styles.btnSmall + ' ' + styles.btnPrimary}
          disabled={!!busy || !dirty || !fields.every(valid) || (connecting && !canConnect)} onClick={() => submit('save')}>
          {busy === 'save' ? t('儲存中…', 'Saving…') : connecting ? t('驗證並儲存', 'Verify and save') : t('儲存', 'Save')}
        </button>
      </div>
      {data.source === 'web' && <div className={css.actions}>
        {confirm ? <>
          <p>{t('移除已儲存的權杖並停止同步？設備與最後快照會保留。', 'Remove credentials and stop sync? Devices and the last snapshot will remain.')}</p>
          <button type="button" className={styles.btnSmall} onClick={() => setConfirm(false)}>{t('取消', 'Cancel')}</button>
          <button type="button" className={styles.btnSmall} onClick={() => submit('disconnect')}>{t('確認解除', 'Confirm disconnect')}</button>
        </> : <button type="button" className={styles.btnSmall} disabled={!!busy} onClick={() => setConfirm(true)}>{t('解除連線', 'Disconnect')}</button>}
      </div>}
      {dirty && <p>{fields.every(valid) ? t('尚未儲存', 'Unsaved changes') : t('請輸入範圍內的整數。', 'Enter whole numbers in range.')}</p>}
    </>}
    {feedback && <p role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
    {!data && !busy && <button type="button" className={styles.btnSmall} onClick={() => setReload(n => n + 1)}>{t('重試', 'Retry')}</button>}
  </details>;
}

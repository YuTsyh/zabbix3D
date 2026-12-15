import { useEffect, useState } from 'react';
import styles from '../AdminEditor.module.css';
import css from './ZabbixSettings.module.css';

type Options = { intervalSec: number; timeoutMs: number; batchSize: number };
type Settings = {
  origin: string; hasToken: boolean; configured: boolean;
  options: Options; defaults: Options; limits: Record<keyof Options, [number, number]>;
};
const fields = ['intervalSec', 'timeoutMs', 'batchSize'] as const;
const url = '/api/admin/zabbix';

export default function ZabbixSettings({ zh }: { zh: boolean }) {
  const [data, setData] = useState<Settings>();
  const [draft, setDraft] = useState<Options>();
  const [busy, setBusy] = useState<'load' | 'test' | 'save' | null>('load');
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
      if (!controller.signal.aborted) { setData(body); setDraft(body.options); }
    }).catch(() => {
      if (!controller.signal.aborted) setFeedback({ error: true, text: zh ? '讀取設定失敗' : 'Could not load settings' });
    }).finally(() => { if (!controller.signal.aborted) setBusy(null); });
    return () => controller.abort();
  }, [reload, zh]);

  const valid = (k: keyof Options) => !!data && !!draft && Number.isInteger(draft[k])
    && draft[k] >= data.limits[k][0] && draft[k] <= data.limits[k][1];
  const dirty = fields.some(k => draft?.[k] !== data?.options[k]);
  const submit = async (kind: 'test' | 'save') => {
    if (!draft || busy) return;
    const test = kind === 'test';
    setBusy(kind);
    setFeedback(undefined);
    try {
      const res = await fetch(test ? url + '/test' : url, {
        method: test ? 'POST' : 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(test ? { timeoutMs: draft.timeoutMs } : draft),
      });
      const result = await res.json();
      if (!res.ok) {
        const text = result.error === 'timeout' ? t('連線逾時，請確認網路或調整逾時。', 'Timed out. Check the network or timeout.')
          : result.error === 'denied' ? t('請確認權杖與主機讀取權限。', 'Check the token and host read access.')
          : test ? t('連線失敗，請確認 API 網址及伺服器狀態。', 'Check the API URL and server status.')
          : t('未儲存，請確認設定與登入權限。', 'Not saved. Check settings and permissions.');
        setFeedback({ error: true, text });
      } else if (test) {
        setFeedback({ text: t('連線成功', 'Connected') + ' · ' + result.durationMs + ' ms'
          + (result.visible ? '' : t(' · 無可見主機', ' · No visible hosts')) });
      } else {
        setData(result); setDraft(result.options);
        setFeedback({ text: t('已儲存，下一輪同步生效。', 'Saved for the next sync.') });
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
      <p>{data.origin || t('未設定網址', 'No URL')} · {data.hasToken ? t('已設定權杖', 'Token set') : t('缺少權杖', 'No token')}</p>
      <p>{t('網址及權杖由伺服器的 ZABBIX_URL 和 ZABBIX_API_TOKEN 設定。測試只讀取主機權限，不會同步資料。',
        'Set ZABBIX_URL and ZABBIX_API_TOKEN on the server. The test only checks host access.')}</p>
      {fields.map((k, i) => <label key={k}>
        <span>{names[i]}<small>{data.limits[k].join(' – ')}</small></span>
        <input type="number" className={styles.formInput} data-tour={'api-' + k} min={data.limits[k][0]}
          max={data.limits[k][1]} value={draft[k] || ''} disabled={!!busy} aria-invalid={!valid(k)}
          onChange={e => { setDraft({ ...draft, [k]: Number(e.target.value) }); setFeedback(undefined); }} />
      </label>)}
      <div className={css.actions}>
        <button type="button" className={styles.btnSmall} data-tour="api-test"
          disabled={!!busy || !data.configured || !valid('timeoutMs')} onClick={() => submit('test')}>
          {busy === 'test' ? t('測試中…', 'Testing…') : t('測試連線', 'Test connection')}
        </button>
        <button type="button" className={styles.btnSmall} disabled={!!busy}
          onClick={() => { setDraft(data.defaults); setFeedback(undefined); }}>{t('載入預設', 'Defaults')}</button>
        <button type="button" className={styles.btnSmall + ' ' + styles.btnPrimary}
          disabled={!!busy || !dirty || !fields.every(valid)} onClick={() => submit('save')}>
          {busy === 'save' ? t('儲存中…', 'Saving…') : t('儲存', 'Save')}
        </button>
      </div>
      {dirty && <p>{fields.every(valid) ? t('尚未儲存', 'Unsaved changes') : t('請輸入範圍內的整數。', 'Enter whole numbers in range.')}</p>}
    </>}
    {feedback && <p role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
    {!data && !busy && <button type="button" className={styles.btnSmall} onClick={() => setReload(n => n + 1)}>{t('重試', 'Retry')}</button>}
  </details>;
}

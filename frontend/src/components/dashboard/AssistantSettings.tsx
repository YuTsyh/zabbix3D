import { useEffect, useRef, useState, type FormEvent } from 'react';
import { requestJson } from '../../api/client';
import { adminPath, failure, type Settings, type Translate } from './assistantApi';
import css from './AssistantPanel.module.css';

type Props = { config: Settings; t: Translate; saved: (config: Settings) => void; back: () => void };
export default function AssistantSettings({config, t, saved, back}: Props) {
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState('');
  const [tested, setTested] = useState(false);
  const [clear, setClear] = useState(false);
  const [http, setHttp] = useState(config.endpoint?.startsWith('http:'));
  const pending = useRef<AbortController | null>(null);
  const secret = useRef<HTMLInputElement>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending.current) return;
    const test = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'test';
    const data = new FormData(event.currentTarget);
    const controller = pending.current = new AbortController();
    setBusy(true); setError(''); setTested(false);
    try {
      const result = await requestJson<Settings>(adminPath + (test ? '/test' : ''), {
        method: confirm ? 'DELETE' : test ? 'POST' : 'PUT', signal: controller.signal,
        body: confirm ? undefined : JSON.stringify({
          endpoint: String(data.get('endpoint')).trim(), model: String(data.get('model')).trim(),
          apiKey: String(data.get('key') || '').trim(), clearKey: clear, enabled: data.has('enabled'),
          legacyTokens: data.has('legacy'), maxTokens: Number(data.get('limit')), guidance: data.get('guidance'),
        }),
      });
      if (test) setTested(true);
      else saved(result);
    } catch (e) { if (!controller.signal.aborted) setError(t(failure(e))); }
    finally { pending.current = null; setBusy(false); }
  };

  return <form className={css.settings} onSubmit={submit} onChange={() => { setError(''); setTested(false); }}
    autoComplete="off" aria-busy={busy}>
    <fieldset disabled={busy} hidden={confirm}>
      <label className={css.toggle}><input type="checkbox" name="enabled" defaultChecked={config.enabled}/>{t('enable')}</label>
      <label>{t('endpoint')}<input type="url" name="endpoint" placeholder="https://api.openai.com/v1"
        required={!confirm} maxLength={512} defaultValue={config.endpoint} spellCheck={false}
        onChange={e => setHttp(e.target.value.trim().startsWith('http:'))}/></label>
      {(http || window.isSecureContext === false) && <small className={css.warning}>{t('http')}</small>}
      <label>{t('model')}<input name="model" required={!confirm} maxLength={150} spellCheck={false}
        defaultValue={config.model} /></label>
      <label>{t('key')}<input type="password" name="key" autoComplete="new-password" maxLength={2048}
        ref={secret} disabled={clear} placeholder={config.hasKey ? t('keep') : t('optional')}/></label>
      {config.hasKey && <label className={css.toggle}><input type="checkbox" checked={clear}
        onChange={e => { setClear(e.target.checked); if (secret.current) secret.current.value = ''; }}/>{t('clearKey')}</label>}
      <details>
        <summary>{t('advanced')}</summary>
        <label>{t('limit')}<input name="limit" type="number" min={128} max={4096} required={!confirm}
          defaultValue={config.maxTokens ?? 900}/></label>
        <label className={css.toggle}><input type="checkbox" name="legacy" defaultChecked={config.legacyTokens}/>{t('legacy')}</label>
        <label>{t('guidance')}<textarea name="guidance" rows={2} maxLength={400} placeholder={t('preference')}
          defaultValue={config.guidance}/></label>
        <small>{t('policy')}</small>
        {config.endpoint && <button type="button" className={css.remove} onClick={() => setConfirm(true)}>{t('remove')}</button>}
      </details>
    </fieldset>
    {error && <p role="alert">{error}</p>}
    {confirm ? <footer>
      <button type="button" disabled={busy} onClick={() => setConfirm(false)}>{t('cancel')}</button>
      <button type="submit" className={css.remove} disabled={busy} formNoValidate>{t('confirm')}</button>
    </footer> : <>
      <small role="status">{tested ? t('success') : t('probe')}</small>
      <footer>
        <button type="button" disabled={busy} onClick={back}>{t('back')}</button>
        <button type="submit" disabled={busy} value="test">{t('test')}</button>
        <button type="submit" disabled={busy} className={css.primary}>{t(busy ? 'saving' : 'save')}</button>
      </footer>
    </>}
  </form>;
}

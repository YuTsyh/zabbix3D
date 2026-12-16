import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useAuth } from '../context/AuthContext';
import { OrderDialog } from './OrderDialog';
import css from './Accounts.module.css';

type Account = {
  id: string; username: string; role: 'ADMIN' | 'VIEWER';
  lastLogin: string | null; disabled: boolean; sessionVersion: number;
};
type Mode = 'list' | 'create' | 'password' | 'reset' | 'role' | 'status';
const path = '/api/admin/accounts';

export function Accounts({ zh, username, personal, close }: {
  zh: boolean; username: string; personal: boolean; close: () => void;
}) {
  const { expireSession, logout } = useAuth();
  const [mode, setMode] = useState<Mode>(personal ? 'password' : 'list');
  const [target, setTarget] = useState<Account>();
  const [rows, setRows] = useState<Account[]>([]);
  const [filter, setFilter] = useState('');
  const [loading, setLoading] = useState(!personal);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const form = useRef<HTMLFormElement>(null);
  const t = (cn: string, en: string) => zh ? cn : en;
  const roleName = (role: string) => role === 'ADMIN' ? t('管理員', 'Admin') : t('檢視者', 'Viewer');
  const statusAction = (row?: Account) => row?.disabled ? t('啟用', 'Enable') : t('停用', 'Disable');
  const titles = {
    list: t('帳號管理', 'Accounts'), create: t('新增帳號', 'Add account'),
    password: t('變更密碼', 'Change password'), reset: t('重設密碼', 'Reset password'),
    role: t('變更權限', 'Change role'), status: statusAction(target)
  };
  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(path, { signal, cache: 'no-store' });
      if (res.status === 401) return expireSession();
      if (!res.ok) throw new Error();
      setRows(await res.json());
    } catch {
      if (!signal?.aborted) {
        setRows([]);
        setError(zh ? '無法讀取帳號清單。' : 'Could not load accounts.');
      }
    } finally { if (!signal?.aborted) setLoading(false); }
  }, [expireSession, zh]);

  useEffect(() => {
    if (personal) return;
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load, personal]);
  useEffect(() => { form.current?.querySelector<HTMLElement>('input,select,button')?.focus(); }, [mode]);

  function open(next: Mode, row?: Account) {
    setError('');
    setNotice('');
    setMode(next);
    setTarget(row);
  }

  const changing = ['create', 'password', 'reset'].includes(mode);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    const password = String(data.get('password') ?? '');
    const currentPassword = data.get('currentPassword');
    const name = mode === 'create' ? String(data.get('username')).trim() : target?.username ?? username;
    if (mode === 'create' && (!name || /[\s\p{Cc}\p{Cf}]/u.test(name))) {
      return setError(t('帳號不可含空白或隱藏字元。', 'Use a username without spaces or hidden characters.'));
    }
    if (changing) {
      if (password.trim().length < 14) return setError(t('密碼至少需要 14 個字元。', 'Use at least 14 characters.'));
      if (password !== data.get('repeat')) return setError(t('兩次新密碼不同。', 'Passwords do not match.'));
      if (password === currentPassword) return setError(t('請選用不同的新密碼。', 'Choose a different password.'));
    }
    const payload = mode === 'create' ? { username: name, password, role: data.get('role') }
      : mode === 'password' ? { currentPassword, password }
      : { sessionVersion: target?.sessionVersion, ...(mode === 'reset' ? { password }
        : mode === 'role' ? { role: target?.role === 'VIEWER' ? 'ADMIN' : 'VIEWER' } : { disabled: !target?.disabled }) };
    setBusy(true);
    setError('');
    try {
      const res = await fetch(mode === 'create' ? path : mode === 'password' ? '/api/auth/password'
        : path + '/' + encodeURIComponent(target!.id), {
        method: mode === 'create' ? 'POST' : mode === 'password' ? 'PUT' : 'PATCH',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
      });
      if (res.status === 401) return expireSession();
      if (res.status === 409) {
        if (mode === 'create') return setError(t('帳號已存在。', 'Username already exists.'));
        open('list');
        setNotice(t('資料已變更，請重新確認。', 'Accounts changed. Review the refreshed list.'));
        return await load();
      }
      if (mode === 'password' && res.status === 403) return setError(t('目前密碼不正確。', 'Incorrect current password.'));
      if (!res.ok) throw new Error();
      if (mode === 'password') {
        await logout();
        close();
        return;
      }
      if (mode === 'create') setFilter('');
      open('list');
      setNotice(name + ' · ' + t('已儲存', 'Saved'));
      await load();
    } catch { setError(t('儲存失敗，請確認連線與權限後再試。', 'Save failed. Check your connection and permissions.')); }
    finally { setBusy(false); }
  }

  const matches = rows.filter(row => row.username.toLowerCase().includes(filter.trim().toLowerCase()));
  return <OrderDialog title={titles[mode]} busy={busy} close={close}>
    {mode === 'list' ? <>
      <div className={css.bar}>
        <input type="search" aria-label={t('搜尋帳號', 'Search accounts')} placeholder={t('搜尋帳號', 'Search accounts')}
          value={filter} onChange={e => setFilter(e.target.value)} />
        <button type="button" className={css.primary} onClick={() => open('create')}>{titles.create}</button>
      </div>
      {notice && <p role="status">{notice}</p>}
      {loading ? <p role="status">{t('載入中…', 'Loading…')}</p> : error ?
        <button type="button" onClick={() => void load()}>{t('重試', 'Retry')}</button>
        : !matches.length ? <p>{t('沒有符合的帳號', 'No matching accounts')}</p> :
          <ul className={css.accounts}>{matches.map(row => {
            const mine = row.username === username;
            return <li key={row.id} aria-label={row.username}>
              <div className={css.bar}>
                <strong>{row.username}{mine && t('（我）', ' (you)')}</strong>
                <span>{roleName(row.role)}</span>
                <span className={row.disabled ? css.warn : css.active}>{row.disabled ? t('已停用', 'Disabled') : t('使用中', 'Active')}</span>
              </div>
              <small>{t('上次登入 ', 'Last login ')}{row.lastLogin
                ? new Date(row.lastLogin).toLocaleString(zh ? 'zh-TW' : 'en', { dateStyle: 'medium', timeStyle: 'short' })
                : t('尚無紀錄', 'No history')}</small>
              <div className={css.actions}>
                {mine ? <button onClick={() => open('password', row)}>{titles.password}</button> : <>
                  <button onClick={() => open('role', row)}>{titles.role}</button>
                  <button onClick={() => open('reset', row)}>{titles.reset}</button>
                  <button className={row.disabled ? '' : css.warn} onClick={() => open('status', row)}>{statusAction(row)}</button>
                </>}
              </div>
            </li>;
          })}</ul>}
    </> : <form key={mode} className={css.form} onSubmit={save}>
      {mode === 'create' ? <label>{t('帳號', 'Username')}<input name="username" autoComplete="off" required maxLength={80} /></label>
        : <strong>{target?.username ?? username}</strong>}
      {mode === 'role' && <strong>{roleName(target!.role)} → {roleName(target!.role === 'VIEWER' ? 'ADMIN' : 'VIEWER')}</strong>}
      {mode === 'create' && <label>{t('權限', 'Role')}
        <select name="role" defaultValue="VIEWER">
          {['VIEWER', 'ADMIN'].map(role => <option key={role} value={role}>{roleName(role)}</option>)}
        </select>
      </label>}
      {mode === 'password' && <label>{t('目前密碼', 'Current password')}
        <input name="currentPassword" type="password" required autoComplete="current-password" /></label>}
      {changing && <>
        <label>{t('新密碼（14 至 256 個字元）', 'New password (14–256 characters)')}
          <input name="password" type="password" required autoComplete="new-password" minLength={14} maxLength={256} /></label>
        <label>{t('確認新密碼', 'Confirm new password')}
          <input name="repeat" type="password" required autoComplete="new-password" maxLength={256} /></label>
      </>}
      {mode === 'status' && <p>{target?.disabled ? t('啟用後可重新登入。', 'This account can sign in again.')
        : t('停用後將無法登入，歷史紀錄會保留。', 'Sign-in will be blocked. History will be kept.')}</p>}
      {mode === 'role' && <p>{target?.role === 'VIEWER' ? t('管理員可以管理所有帳號、設備與監控設定。', 'Admins can manage all accounts, inventory and monitoring settings.')
        : t('檢視者無法管理帳號、設備或監控設定。', 'Viewers cannot manage accounts, inventory or monitoring settings.')}</p>}
      {mode !== 'create' && !target?.disabled && <p>{mode === 'password'
        ? t('儲存後，請在所有裝置以新密碼重新登入。', 'Sign in again on all devices with the new password.')
        : t('確認後，此帳號現有的登入將失效。', 'Existing sessions for this account will expire.')}</p>}
      <footer>
        <button type="button" disabled={busy} onClick={() => personal ? close() : open('list')}>{t('取消', 'Cancel')}</button>
        <button type="submit" className={css.primary} disabled={busy}>{busy ? t('儲存中…', 'Saving…') : t('確認', 'Confirm') + ' ' + titles[mode]}</button>
      </footer>
    </form>}
    {error && <p role="alert">{error}</p>}
  </OrderDialog>;
}

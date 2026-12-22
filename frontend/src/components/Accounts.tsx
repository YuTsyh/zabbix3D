import { localTimestamp } from '../i18n/format';
import { accountsText } from '../i18n/accounts';
import { commonText } from '../i18n/common';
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
  const roleName = (role: string) => role === 'ADMIN' ? accountsText(zh, 'accounts.admin') : accountsText(zh, 'accounts.viewer');
  const statusAction = (row?: Account) => row?.disabled ? accountsText(zh, 'accounts.enable') : accountsText(zh, 'accounts.disable');
  const titles = {
    list: accountsText(zh, 'accounts.accounts'), create: accountsText(zh, 'accounts.addAccount'),
    password: accountsText(zh, 'accounts.changePassword'), reset: accountsText(zh, 'accounts.resetPassword'),
    role: accountsText(zh, 'accounts.changeRole'), status: statusAction(target)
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
        setError(accountsText(zh, 'accounts.couldNotLoadAccounts'));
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
      return setError(accountsText(zh, 'accounts.useAUsernameWithoutSpacesOrHidden'));
    }
    if (changing) {
      if (password !== data.get('repeat')) return setError(accountsText(zh, 'accounts.passwordsDoNotMatch'));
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
        if (mode === 'create') return setError(accountsText(zh, 'accounts.usernameAlreadyExists'));
        open('list');
        setNotice(accountsText(zh, 'accounts.accountsChangedReviewTheRefreshedList'));
        return await load();
      }
      if (mode === 'password' && res.status === 403) return setError(accountsText(zh, 'accounts.incorrectCurrentPassword'));
      if (!res.ok) throw new Error();
      if (mode === 'password') {
        await logout();
        close();
        return;
      }
      if (mode === 'create') setFilter('');
      open('list');
      setNotice(name + ' · ' + accountsText(zh, 'accounts.saved'));
      await load();
    } catch { setError(accountsText(zh, 'accounts.saveFailedCheckYourConnectionAndPermissions')); }
    finally { setBusy(false); }
  }

  const matches = rows.filter(row => row.username.toLowerCase().includes(filter.trim().toLowerCase()));
  return <OrderDialog title={titles[mode]} busy={busy} close={close}>
    {mode === 'list' ? <>
      <div className={css.bar}>
        <input type="search" aria-label={accountsText(zh, 'accounts.searchAccounts')} placeholder={accountsText(zh, 'accounts.searchAccounts')}
          value={filter} onChange={e => setFilter(e.target.value)} />
        <button type="button" className={css.primary} onClick={() => open('create')}>{titles.create}</button>
      </div>
      {notice && <p role="status">{notice}</p>}
      {loading ? <p role="status">{accountsText(zh, 'accounts.loading')}</p> : error ?
        <button type="button" onClick={() => void load()}>{accountsText(zh, 'accounts.retry')}</button>
        : !matches.length ? <p>{accountsText(zh, 'accounts.noMatchingAccounts')}</p> :
          <ul className={css.accounts}>{matches.map(row => {
            const mine = row.username === username;
            return <li key={row.id} aria-label={row.username}>
              <div className={css.bar}>
                <strong>{row.username}{mine && accountsText(zh, 'accounts.you')}</strong>
                <span>{roleName(row.role)}</span>
                <span className={row.disabled ? css.warn : css.active}>{row.disabled ? accountsText(zh, 'accounts.disabled') : accountsText(zh, 'accounts.active')}</span>
              </div>
              <small>{accountsText(zh, 'accounts.lastLogin')}{row.lastLogin
                ? localTimestamp(zh, row.lastLogin)
                : accountsText(zh, 'accounts.noHistory')}</small>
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
      {mode === 'create' ? <label>{accountsText(zh, 'accounts.username')}<input name="username" autoComplete="off" required maxLength={80} /></label>
        : <strong>{target?.username ?? username}</strong>}
      {mode === 'role' && <strong>{roleName(target!.role)} → {roleName(target!.role === 'VIEWER' ? 'ADMIN' : 'VIEWER')}</strong>}
      {mode === 'create' && <label>{accountsText(zh, 'accounts.role')}
        <select name="role" defaultValue="VIEWER">
          {['VIEWER', 'ADMIN'].map(role => <option key={role} value={role}>{roleName(role)}</option>)}
        </select>
      </label>}
      {mode === 'password' && <label>{accountsText(zh, 'accounts.currentPassword')}
        <input name="currentPassword" type="password" required autoComplete="current-password" /></label>}
      {changing && <>
        <label>{accountsText(zh, 'accounts.newPassword')}
          <input name="password" type="password" required autoComplete="new-password" /></label>
        <label>{accountsText(zh, 'accounts.confirmNewPassword')}
          <input name="repeat" type="password" required autoComplete="new-password" /></label>
      </>}
      {mode === 'status' && <p>{target?.disabled ? accountsText(zh, 'accounts.thisAccountCanSignInAgain')
        : accountsText(zh, 'accounts.signInWillBeBlockedHistoryWill')}</p>}
      {mode === 'role' && <p>{target?.role === 'VIEWER' ? accountsText(zh, 'accounts.adminsCanManageAllAccountsInventoryAnd')
        : accountsText(zh, 'accounts.viewersCannotManageAccountsInventoryOrMonitoring')}</p>}
      {mode !== 'create' && !target?.disabled && <p>{mode === 'password'
        ? accountsText(zh, 'accounts.signInAgainOnAllDevicesWith')
        : accountsText(zh, 'accounts.existingSessionsForThisAccountWillExpire')}</p>}
      <footer>
        <button type="button" disabled={busy} onClick={() => personal ? close() : open('list')}>{commonText(zh, 'cancel')}</button>
        <button type="submit" className={css.primary} disabled={busy}>{busy ? accountsText(zh, 'accounts.saving') : accountsText(zh, 'accounts.confirm') + ' ' + titles[mode]}</button>
      </footer>
    </form>}
    {error && <p role="alert">{error}</p>}
  </OrderDialog>;
}

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import styles from './InterfaceAliases.module.css';
import { withDeadline } from '../../lib/request';

type Directory = {
  aliases: ReadonlyMap<string, string>;
  identities: ReadonlyMap<string, string>;
  editable: boolean;
};
const empty: Directory = { aliases: new Map(), identities: new Map(), editable: false };
const identitySyntax = /^[\w-]{43}$/;
type ScopeState = { scope: string; directory: Directory; failed?: boolean };

function readDirectory(input: unknown): Directory {
  if (!input || typeof input !== 'object') throw new Error('Invalid alias response');
  const { aliases, interfaceIds, editable } = input as Record<string, unknown>;
  if (!aliasRecord(aliases) || !aliasRecord(interfaceIds) || typeof editable !== 'boolean')
    throw new Error('Invalid alias response');
  return {
    aliases: new Map(Object.entries(aliases).filter((entry): entry is [string, string] =>
      typeof entry[1] === 'string' && !!entry[1])),
    identities: new Map(Object.entries(interfaceIds).filter((entry): entry is [string, string] =>
      typeof entry[1] === 'string' && identitySyntax.test(entry[1]))),
    editable,
  };
}
const aliasRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

class AliasError extends Error {
  constructor(readonly status: number) { super('Interface alias request failed'); }
}

/** Only read owned aliases while a disk or network trend is open, never while
 * the dashboard is polling. Only a confirmed server receipt changes names. */
export function useInterfaceAliases(device: string | undefined, hostId: string | undefined, enabled: boolean) {
  const scope = enabled && device && hostId ? JSON.stringify([device, hostId]) : '';
  const url = device ? '/api/devices/' + encodeURIComponent(device) + '/interface-aliases' : '';
  const [state, setState] = useState<ScopeState>();
  const [requested, retry] = useState(0);
  const [saving, setSaving] = useState(false);
  const writing = useRef(false);
  const readEpoch = useRef(0);
  const latestScope = useRef(scope);
  latestScope.current = scope;

  useEffect(() => {
    if (!scope || !hostId) return;
    const request = new AbortController();
    const epoch = ++readEpoch.current;
    let active = true;
    const accept = () => active && epoch === readEpoch.current && latestScope.current === scope;
    // Reconfirm the editable identity each time this trend opens or a retry is requested.
    setState(undefined);
    void withDeadline(async signal => {
      const response = await fetch(url + '?hostId=' + encodeURIComponent(hostId), { signal });
      if (!response.ok) throw new AliasError(response.status);
      return readDirectory(await response.json());
    }, request).then(directory => {
      if (accept()) setState({ scope, directory });
    }).catch(() => {
      if (accept()) setState({ scope, directory: empty, failed: true });
    });
    return () => { active = false; request.abort(); };
  }, [scope, url, hostId, requested]);

  const directory = state?.scope === scope ? state.directory : empty;
  const aliases = directory.aliases;
  async function save(key: string, identity: string, alias: string | null) {
    if (!scope || !hostId || !directory.editable || directory.identities.get(key) !== identity
        || latestScope.current !== scope || writing.current) throw new AliasError(409);
    writing.current = true;
    setSaving(true);
    try {
      const confirmed = await withDeadline(async signal => {
        const response = await fetch(url, {
          method: 'PATCH', signal, headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ hostId, key, identity, alias }),
        });
        if (!response.ok) throw new AliasError(response.status);
        return readDirectory(await response.json());
      });
      if (confirmed.identities.get(key) !== identity || (confirmed.aliases.get(key) ?? null) !== alias)
        throw new AliasError(409);
      // A read started before this confirmed write cannot overwrite the new display.
      if (latestScope.current === scope) {
        readEpoch.current++;
        setState({ scope, directory: confirmed });
      }
    } finally {
      writing.current = false;
      setSaving(false);
    }
  }
  return { aliases, identity: (key: string) => directory.editable ? directory.identities.get(key) : undefined,
    save, saving, failed: !!scope && state?.scope === scope && !!state.failed, retry: () => retry(n => n + 1) };
}

export function InterfaceName({ original, alias }: { original: string; alias?: string }) {
  return <span className={styles.name}>
    <b title={alias || original}>{alias || original}</b>
    {!!alias && alias !== original && <small className={styles.original} title={original}>{original}</small>}
  </span>;
}

export function InterfaceAliasControls({ disk = false, original, alias, identity, canEdit, saving, zh, save, refresh, showName = true }: {
  disk?: boolean; original: string; alias?: string; identity?: string; canEdit: boolean; saving: boolean; zh: boolean; showName?: boolean;
  save: (identity: string, alias: string | null) => Promise<void>; refresh: () => void;
}) {
  const [editing, edit] = useState(false);
  const [draft, setDraft] = useState('');
  const [failure, setFailure] = useState<'length' | 'changed' | 'denied' | 'save'>();
  const [notice, setNotice] = useState<'saved' | 'reset'>();
  const trigger = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const errorId = useId();
  const text = zh ? {
    edit: '更名', alias: disk ? '磁碟別名' : '介面別名', cancel: '取消', prepare: '儲存', wait: '儲存中…', reset: '還原原名',
    saved: '已儲存別名', original: '已還原原名', length: '請輸入 1–48 個字元，不能含控制字元。',
    changed: '監控項目可能已更新，請重新讀取後再確認。', refresh: '重新讀取', denied: '目前沒有更名權限。',
    failed: '未能確認別名是否儲存，請重新讀取。',
  } : {
    edit: 'Rename', alias: disk ? 'Disk alias' : 'Interface alias', cancel: 'Cancel', prepare: 'Save', wait: 'Saving…', reset: 'Restore original',
    saved: 'Alias saved', original: 'Original name restored', length: 'Use 1–48 characters without control characters.',
    changed: 'This item may have changed. Refresh before editing again.', refresh: 'Refresh', denied: 'Renaming is not permitted.',
    failed: 'Save not confirmed. Refresh to check the current name.',
  };
  function close() {
    edit(false);
    setFailure(undefined);
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  }
  async function write(value: string | null) {
    if (!identity || !canEdit || saving) return;
    const trimmed = value?.trim() ?? null;
    if (trimmed !== null && (!trimmed || [...trimmed].length > 48 || /[\p{Cc}\p{Cf}]/u.test(trimmed))) {
      setFailure('length');
      field.current?.focus();
      return;
    }
    setFailure(undefined);
    try {
      await save(identity, trimmed);
      setNotice(trimmed === null ? 'reset' : 'saved');
      close();
    } catch (error) {
      setFailure(error instanceof AliasError
        ? error.status === 409 ? 'changed' : error.status === 403 ? 'denied' : 'save' : 'save');
    }
  }
  const submit = (event: FormEvent) => { event.preventDefault(); void write(draft); };
  if (!canEdit && (!alias || !showName)) return null;
  return <div className={styles.control} data-compact={!showName}>
    {showName && <InterfaceName original={original} alias={alias} />}
    {canEdit && identity && !editing && <button type="button" ref={trigger} disabled={saving}
      aria-label={text.edit + ' · ' + original} onClick={() => { setDraft(alias ?? ''); setNotice(undefined); edit(true); }}>
      {text.edit}
    </button>}
    {!!notice && !editing && <small className={styles.notice} role="status">{notice === 'saved' ? text.saved : text.original}</small>}
    {canEdit && identity && editing && <form className={styles.form} onSubmit={submit}
      onKeyDown={event => {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (!saving) close(); }
      }}>
      <label>
        <span>{text.alias}</span>
        <input type="text" aria-invalid={failure === 'length' || undefined} aria-describedby={failure ? errorId : undefined}
          autoFocus ref={field} value={draft} placeholder={original} readOnly={saving}
          onChange={event => { setDraft(event.target.value); setFailure(old => old === 'changed' || old === 'save' ? old : undefined); }} />
      </label>
      <div className={styles.actions}>
        <button type="submit" disabled={saving || failure === 'changed' || failure === 'save'}>{saving ? text.wait : text.prepare}</button>
        <button type="button" disabled={saving} onClick={close}>{text.cancel}</button>
        {!!alias && failure !== 'changed' && failure !== 'save' && <button type="button" disabled={saving} onClick={() => void write(null)}>{text.reset}</button>}
        {(failure === 'changed' || failure === 'save') && <button type="button" onClick={() => { close(); refresh(); }}>{text.refresh}</button>}
      </div>
      {!!failure && <small role="alert" id={errorId}>
        {failure === 'length' ? text.length : failure === 'changed' ? text.changed : failure === 'denied' ? text.denied : text.failed}
      </small>}
    </form>}
  </div>;
}

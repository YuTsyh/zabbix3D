import { commonText } from '../../i18n/common';
import { monitoringText } from '../../i18n/monitoring';
import { copyAction, quickMenu } from '../../lib/quickMenu';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import styles from './InterfaceAliases.module.css';
import css from './Telemetry.module.css';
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

type Option = { key: string; label: string; alias?: string; hint: string; value: ReactNode };

export function AliasPicker({ disk, lang, multiple, selected, options, identity, identityFor, saving, tools, choose, save, refresh }: {
  disk: boolean; lang: string; multiple: boolean; selected?: string; options: Option[]; identity?: string;
  identityFor?: (key: string) => string | undefined;
  saving: boolean; tools?: ReactNode; choose: (key: string) => void;
  save: (identity: string, alias: string | null) => Promise<void>; refresh: () => void;
}) {
  const [query, search] = useState('');
  const searchable = options.length > 8;
  const filter = searchable && query.trim().toLowerCase();
  const visible = filter ? options.filter(o =>
    o.label.toLowerCase().includes(filter) || o.alias?.toLowerCase().includes(filter)) : options;
  const current = visible.find(o => o.key === selected);
  const original = current?.label;
  const alias = current?.alias;
  const pendingEdit = useRef<string | undefined>(undefined);
  const [editingId, edit] = useState<string>();
  const editing = !!identity && !!current && editingId === identity;
  const formId = useId();
  const [draft, setDraft] = useState('');
  const [failure, setFailure] = useState<'length' | 'changed' | 'denied' | 'save'>();
  const [notice, setNotice] = useState<'saved' | 'reset'>();
  const trigger = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const errorId = useId();
  useEffect(() => {
    if (pendingEdit.current && pendingEdit.current === identity) {
      setDraft(alias ?? '');
      edit(identity);
    } else edit(undefined);
    pendingEdit.current = undefined;
    setNotice(undefined);
    setFailure(undefined);
  }, [selected, identity]);
  const group = disk ? (monitoringText(lang, 'interfaceAliases.volumes')) : (monitoringText(lang, 'interfaceAliases.networkInterfaces'));
  const find = disk ? (monitoringText(lang, 'interfaceAliases.findVolume')) : (monitoringText(lang, 'interfaceAliases.findInterface'));
  const text = {
    edit: monitoringText(lang, 'interfaceAliases.rename'),
    alias: disk ? monitoringText(lang, 'interfaceAliases.diskAlias') : monitoringText(lang, 'interfaceAliases.interfaceAlias'),
    cancel: commonText(lang, 'cancel'),
    prepare: commonText(lang, 'saveChanges'),
    wait: monitoringText(lang, 'deviceInfoPanel.saving'),
    reset: monitoringText(lang, 'interfaceAliases.restoreOriginal'),
    saved: monitoringText(lang, 'interfaceAliases.aliasSaved'),
    original: monitoringText(lang, 'interfaceAliases.originalNameRestored'),
    length: monitoringText(lang, 'interfaceAliases.use148CharactersWithoutControlCharacters'),
    changed: monitoringText(lang, 'interfaceAliases.thisItemMayHaveChangedRefreshBefore'),
    refresh: monitoringText(lang, 'interfaceAliases.refresh'),
    denied: monitoringText(lang, 'interfaceAliases.renamingIsNotPermitted'),
    failed: monitoringText(lang, 'interfaceAliases.saveNotConfirmedRefreshToCheckThe'),
  };
  function close() {
    edit(undefined);
    setFailure(undefined);
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  }
  async function write(value: string | null) {
    if (!identity || !editing || saving) return;
    const trimmed = value?.trim() ?? null;
    if (trimmed !== null && (!trimmed || [...trimmed].length > 48 || /[\p{Cc}\p{Cf}]/u.test(trimmed))) {
      setFailure('length');
      field.current?.focus();
      return;
    }
    setFailure(undefined);
    try {
      await save(identity, trimmed);
      // Keep a renamed selection visible if the query matched only the old alias.
      if (filter && !original?.toLowerCase().includes(filter) && !trimmed?.toLowerCase().includes(filter)) search('');
      setNotice(trimmed === null ? 'reset' : 'saved');
      close();
    } catch (error) {
      setFailure(error instanceof AliasError
        ? error.status === 409 ? 'changed' : error.status === 403 ? 'denied' : 'save' : 'save');
    }
  }
  const retry = failure === 'changed' || failure === 'save';
  const input = editing && <form id={formId} className={styles.form}
    onSubmit={event => { event.preventDefault(); if (!retry) void write(draft); }}>
    <input type="text" aria-label={text.alias} aria-invalid={failure === 'length' || undefined}
      aria-describedby={failure ? errorId : undefined} autoFocus ref={field} value={draft}
      placeholder={original} readOnly={saving} onFocus={event => event.target.select()}
      onChange={event => { setDraft(event.target.value); if (!retry) setFailure(undefined); }} />
  </form>;
  return <div className={styles.picker} onKeyDown={event => {
    if (editing && event.key === 'Escape' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.stopPropagation();
      if (!saving) close();
    }
  }}>
    {(searchable || tools || identity || !multiple) && <div className={styles.toolbar}>
      {!multiple ? <div className={styles.single}>
        {input || <InterfaceName original={original || group} alias={alias} />}
      </div> : editing ? <small className={styles.label} title={original}>{original}</small>
        : searchable ? <>
          <input type="search" aria-label={find} placeholder={find} value={query} onChange={e => search(e.target.value)} />
          <small className={styles.count}>{visible.length} / {options.length}</small>
        </> : <small className={styles.label}>{group}</small>}
      {!editing && tools}
      {!!notice && !editing && <small className={styles.notice} role="status">{notice === 'saved' ? text.saved : text.original}</small>}
      {identity && !editing && <button type="button" ref={trigger} disabled={!current || saving}
        aria-label={original ? text.edit + ' · ' + original : text.edit}
        onClick={() => { setDraft(alias ?? ''); setNotice(undefined); edit(identity); }}>
        {text.edit}
      </button>}
      {editing && <div className={styles.actions}>
        <button type="submit" form={formId} disabled={saving || retry}>{saving ? text.wait : text.prepare}</button>
        <button type="button" disabled={saving} onClick={close}>{text.cancel}</button>
        {!!alias && !retry && <button type="button" disabled={saving} onClick={() => void write(null)}>{text.reset}</button>}
        {retry && <button type="button" onClick={() => { close(); refresh(); }}>{text.refresh}</button>}
      </div>}
    </div>}
    {failure && editing && <small role="alert" id={errorId}>
      {failure === 'length' ? text.length : failure === 'changed' ? text.changed : failure === 'denied' ? text.denied : text.failed}
    </small>}
    {multiple && <div className={disk ? css.volumes : css.ports} role="group" aria-label={group}>
      {!options.length && <small role="status">{monitoringText(lang, 'interfaceAliases.allInterfacesIdleFor24Hours')}</small>}
      {!!options.length && !visible.length && <small role="status">{disk ? (monitoringText(lang, 'interfaceAliases.noMatchingVolumes'))
        : (monitoringText(lang, 'interfaceAliases.noMatchingInterfaces'))}</small>}
      {visible.map(o => <div className={styles.cell} key={o.key}>
        <button type="button" title={o.hint} aria-pressed={o.key === selected} disabled={saving}
          onContextMenu={event => {
            if (editing || saving) return;
            const id = identityFor?.(o.key);
            quickMenu(event, o.alias || o.label, [
              { label: monitoringText(lang, 'deviceInfoPanel.viewTrend'), run: () => choose(o.key) },
              copyAction(lang, monitoringText(lang, 'interfaceAliases.copyName'), o.alias || o.label),
              ...(o.alias ? [copyAction(lang, monitoringText(lang, 'interfaceAliases.copyOriginalName'), o.label)] : []),
              ...(id ? [{ label: text.edit, run: () => {
                if (o.key === selected) trigger.current?.click();
                else { pendingEdit.current = id; choose(o.key); }
              } }] : []),
            ]);
          }}
          onClick={() => choose(o.key)}>
          <InterfaceName original={o.label} alias={o.alias} />{o.value}
        </button>
        {o.key === selected && input}
      </div>)}
    </div>}
  </div>;
}

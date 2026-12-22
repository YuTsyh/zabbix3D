import { commonText } from '../../i18n/common';
import { zabbixText } from '../../i18n/zabbix';
import MonitoringTools from './MonitoringTools';
import ZabbixSettings from './ZabbixSettings';
import HostImport from './HostImport';
import { groups, tags } from '../../utils/hostPlan';
import { matchCSV } from '../../utils/matchCSV';
import { useEffect, useRef, useMemo, useState } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { splitHostIds } from '../../utils/hostIds';
import { filterZabbixHostsBySearch } from '../../utils/zabbixHostSearch';
import { EditIcon, RefreshIcon } from '../Icons';
import styles from '../AdminEditor.module.css';

export interface ZabbixLeftProps {
  rooms: any[];
  refresh: () => void;
  hostState: string;
  zabbixHosts: any[];
  zabbixSearch: string;
  setZabbixSearch: (value: string) => void;
  selectedZabbixHostId: string | null;
  setSelectedZabbixHostId: (id: string | null) => void;
}

export function ZabbixLeft({ rooms, refresh, hostState,
  zabbixHosts,
  zabbixSearch,
  setZabbixSearch,
  selectedZabbixHostId,
  setSelectedZabbixHostId,
}: ZabbixLeftProps) {
  const { language } = useLanguage();

  const lang = language;
  const sample = !!zabbixHosts[0]?.sample;
  const [group, setGroup] = useState('');
  const [tag, setTag] = useState('');
  const [csv, setCsv] = useState<ReturnType<typeof matchCSV>>();
  const [csvError, setCsvError] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const revision = useRef(0);
  useEffect(() => {
    revision.current++;
    setCsv(undefined); setCsvError(false); setGroup(''); setTag('');
  }, [hostState]);
  const loadCSV = async (source: File) => {
    const request = ++revision.current;
    try {
      if (source.size > 1_000_000) throw Error();
      const text = await source.text();
      if (request !== revision.current) return;
      const selection = matchCSV(text, zabbixHosts);
      setCsv(selection);
      setCsvError(false);
      setGroup(''); setTag(''); setZabbixSearch('');
    } catch {
      if (request === revision.current) { setCsv(undefined); setCsvError(true); }
    }
  };
  const groupNames = useMemo(() => [...new Set(zabbixHosts.flatMap(groups))].sort(), [zabbixHosts]);
  const tagNames = useMemo(() => [...new Set(zabbixHosts.flatMap(tags))].sort(), [zabbixHosts]);
  const filteredZabbixHosts = useMemo(
    () => filterZabbixHostsBySearch(zabbixHosts, zabbixSearch).filter(h =>
      (!csv || csv.ids.has(String(h.hostid))) && (!group || !groupNames.includes(group) || groups(h).includes(group)) && (!tag || !tagNames.includes(tag) || tags(h).includes(tag))),
    [zabbixHosts, zabbixSearch, group, tag, groupNames, tagNames, csv]
  );

  return (
    <div>
      <div className={styles.sectionTitle}>{zabbixText(language, 'zabbixTab.zabbixHosts')}</div>
      <div className={styles.formHelpText} style={{ marginBottom: '8px' }}>
        {sample ? (zabbixText(lang, 'zabbixTab.simulatedHostsNoApiConnectionRequired')) : zabbixText(language, 'zabbixTab.loadedFromZabbixApiClickAHost')}
      </div>
      <input
        className={`${styles.formInput} ${styles.zabbixSearch}`}
        placeholder={zabbixText(language, 'zabbixTab.searchAliasNameIpTagOrId')}
        value={zabbixSearch}
        onChange={(e) => setZabbixSearch(e.target.value)}
      />
      {hostState === 'ready' && zabbixHosts.length > 0 && <div className={styles.hostFilters}>
        {!!groupNames.length && <select className={styles.formInput} aria-label={zabbixText(lang, 'zabbixTab.hostGroup')} value={group} onChange={e => setGroup(e.target.value)}>
          <option value="">{zabbixText(lang, 'zabbixTab.allGroups')}</option>
          {groupNames.map(n => <option key={n}>{n}</option>)}
        </select>}
        {!!tagNames.length && <select className={styles.formInput} aria-label={zabbixText(lang, 'zabbixTab.tag')} value={tag} onChange={e => setTag(e.target.value)}>
          <option value="">{zabbixText(lang, 'zabbixTab.allTags')}</option>
          {tagNames.map(n => <option key={n}>{n}</option>)}
        </select>}
        <input hidden type="file" accept=".csv,text/csv" ref={file} data-tour="host-csv" onChange={e => {
          const source = e.target.files?.[0];
          e.target.value = '';
          if (source) void loadCSV(source);
        }}/>
        <button type="button" className={styles.btnSmall}
          title={zabbixText(lang, 'zabbixTab.utf8WithHostidHostNameOr')}
          onClick={() => file.current?.click()}>{zabbixText(lang, 'zabbixTab.selectByCsv')}</button>
        {csv && <button type="button" className={styles.btnSmall} onClick={() => setCsv(undefined)}>
          {zabbixText(lang, 'hostImport.clear')} CSV ×</button>}
        {csvError && <small role="alert">{zabbixText(lang, 'zabbixTab.useAUtf8CsvUpTo')}</small>}
        {csv && <small role="status">{zabbixText(lang, 'zabbixTab.matched')}{csv.ids.size}
          {csv.skipped.length > 0 && (zabbixText(lang, 'zabbixTab.duplicateOrUnmatchedRows')) + csv.skipped.slice(0,10).join(', ')}
          {csv.skipped.length > 10 && '…'}
        </small>}
        {!sample && !csvError && <HostImport hosts={zabbixHosts} visible={filteredZabbixHosts} lang={lang} rooms={rooms} refresh={refresh} />}
      </div>}
      <div className={styles.formHelpText} style={{ marginBottom: '6px' }}>
        {zabbixText(language, 'zabbixTab.showingHosts', { filteredZabbixHosts: filteredZabbixHosts.length, zabbixHosts: zabbixHosts.length })}
      </div>
      <div className={styles.zabbixHostList}>
         {hostState !== 'ready' ? <p role="status">{hostState === 'loading' ? (zabbixText(lang, 'zabbixTab.loading'))
          : (zabbixText(lang, 'zabbixTab.couldNotLoadHostsRefreshToRetry'))}</p>
          : filteredZabbixHosts.length === 0 ? (
          <div className={styles.emptyMessage}>
            {zabbixHosts.length === 0
              ? (zabbixText(language, 'zabbixTab.noZabbixHostsFound'))
              : (zabbixText(language, 'zabbixTab.noHostsMatchTheSearch'))}
          </div>
        ) : (
          filteredZabbixHosts.map((host: any) => (
            <div
              key={host.hostid}
              className={`${styles.hostItem} ${selectedZabbixHostId === String(host.hostid) ? styles.hostItemActive : ''}`}
              onClick={() => setSelectedZabbixHostId(String(host.hostid))}
              role="button"
              aria-pressed={selectedZabbixHostId === String(host.hostid)}
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setSelectedZabbixHostId(String(host.hostid));
                }
              }}
            >
              <span className={styles.hostName}>
                {host.alias ? <><strong>{host.alias}</strong><small>{originalLabel(host)}</small></> : originalLabel(host)}
              </span>
              <span className={styles.hostId}>{sample ? host.interfaces?.[0]?.ip : 'ID: ' + host.hostid}</span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

type Host = { hostid: string; name?: string; host?: string; alias?: string; aliasScope: string; sample?: boolean };
type SaveAlias = (id: string, scope: string, alias: string) => void;

function originalLabel(host: Host) {
  const name = host.name || host.host || host.hostid;
  return !host.sample && host.host && host.host !== name ? name + ' (' + host.host + ')' : name;
}

function HostNameEditor({ host, lang, saved }: { host: Host; lang: string; saved: SaveAlias }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const edit = useRef<HTMLButtonElement>(null);
  function close() {
    setDraft(null);
    setError('');
    requestAnimationFrame(() => edit.current?.focus({ preventScroll: true }));
  }
  async function save(alias: string) {
    if (busy) return;
    if (alias === (host.alias || '')) return close();
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/admin/zabbix/host-alias', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hostId: String(host.hostid), scope: host.aliasScope, alias })
      });
      if (!res.ok) {
        if (res.status === 409 || res.status === 404) {
          setError(zabbixText(lang, 'zabbixTab.hostOrSourceChangedRefreshHosts'));
          return;
        }
        throw new Error();
      }
      saved(String(host.hostid), host.aliasScope, alias);
      close();
    } catch {
      setError(zabbixText(lang, 'zabbixTab.couldNotSaveCheckTheConnectionAnd'));
    } finally { setBusy(false); }
  }
  if (draft === null) return <div className={styles.hostHeading}>
    <div className={styles.hostName}>
      <strong>{host.alias || host.name || host.host}</strong>
      {(host.alias || (!host.sample && host.host && host.name && host.host !== host.name)) &&
        <small>{host.alias ? originalLabel(host) : host.host}</small>}
    </div>
    <button type="button" className={styles.btnSmall} ref={edit} onClick={() => setDraft(host.alias || '')}>
      <EditIcon size={14} /> {zabbixText(lang, 'zabbixTab.rename')}
    </button>
  </div>;
  return <form className={styles.aliasForm} onSubmit={event => { event.preventDefault(); void save(draft.trim()); }}
    onKeyDown={event => {
      if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
        event.preventDefault(); event.stopPropagation();
        if (!busy) close();
      }
    }}>
    <label>{zabbixText(lang, 'zabbixTab.displayName')}
      <input autoFocus disabled={busy} className={styles.formInput} maxLength={80} value={draft}
        onChange={e => setDraft(e.target.value)} placeholder={host.name || host.host} />
    </label>
    <small>{zabbixText(lang, 'zabbixTab.original')} · {originalLabel(host)}</small>
    <small>{zabbixText(lang, 'zabbixTab.localDisplayOnlyLeaveBlankToReset')}</small>
    {error && <span role="alert">{error}</span>}
    <div>
      {host.alias && <button type="button" className={styles.btnSmall} disabled={busy}
        onClick={() => void save('')}>{zabbixText(lang, 'zabbixTab.reset')}</button>}
      <button type="button" className={styles.btnSmall} disabled={busy} onClick={close}>{commonText(lang, 'cancel')}</button>
      <button className={styles.btnSmall + ' ' + styles.btnPrimary} disabled={busy} type="submit">
        {busy ? (zabbixText(lang, 'zabbixSettings.saving')) : (commonText(lang, 'saveChanges'))}
      </button>
    </div>
  </form>;
}

export interface ZabbixRightProps {
  syncConfigured?: boolean;
  onConnection?: (enabled: boolean) => void;
  rooms: any[];
  zabbixHosts: any[];
  selectedZabbixHostId: string | null;
  onAliasSaved: SaveAlias;
  onSyncZabbix: () => void;
  onRefreshHosts: () => void;
}

export function ZabbixRight({
  syncConfigured = true, onConnection,
  rooms,
  zabbixHosts,
  selectedZabbixHostId,
  onAliasSaved,
  onSyncZabbix,
  onRefreshHosts,
}: ZabbixRightProps) {
  const { language } = useLanguage();

  const devicesBoundToZabbix = useMemo(() => {
    if (!selectedZabbixHostId) return [] as any[];
    const hid = selectedZabbixHostId;
    const out: any[] = [];
    for (const r of rooms) {
      for (const d of r.devices || []) {
        const ids = splitHostIds(d.zabbixHostId);
        if (ids.includes(hid) || d.zabbixHostName === hid) {
          out.push({ ...d, position: ids.indexOf(hid), roomName: r.name, placement: zabbixText(language, 'zabbixTab.floor') });
        }
      }
      for (const rk of r.racks || []) {
        for (const d of rk.devices || []) {
          const ids = splitHostIds(d.zabbixHostId);
          if (ids.includes(hid) || d.zabbixHostName === hid) {
            out.push({
              ...d, position: ids.indexOf(hid),
              roomName: r.name,
              placement: `${rk.name} · U${d.uPosition ?? '?'}`,
            });
          }
        }
      }
    }
    return out;
  }, [rooms, selectedZabbixHostId, language]);

  const selectedZabbixHost = useMemo(
    () => zabbixHosts.find((h: any) => String(h.hostid) === String(selectedZabbixHostId)) || null,
    [zabbixHosts, selectedZabbixHostId]
  );

  return (
    <div>
      <div className={styles.sectionTitle}>{zabbixText(language, 'zabbixTab.dataSynchronization')}</div>
      <div style={{ display: 'flex', gap: '8px', marginTop: '12px', flexWrap: 'wrap' }}>
        <button className={`${styles.btnSmall} ${styles.btnPrimary} ${styles.syncButton}`} disabled={!syncConfigured} onClick={onSyncZabbix}>
          <><RefreshIcon size={14} /> {zabbixText(language, 'zabbixTab.syncData')}</>
        </button>
        <button className={`${styles.btnSmall} ${styles.syncButton}`} data-tour="host-refresh" disabled={!syncConfigured} onClick={onRefreshHosts}>
          <><RefreshIcon size={14} /> {zabbixText(language, 'zabbixTab.refreshHosts')}</>
        </button>
      </div>

      <ZabbixSettings onConnection={onConnection} lang={language} />
      <MonitoringTools key={String(syncConfigured) + zabbixHosts.length} configured={syncConfigured} lang={language} />
      <div className={styles.sectionTitle} style={{ marginTop: 20 }}>
        {zabbixText(language, 'zabbixTab.hostDetails')}
      </div>
      {!selectedZabbixHost ? (
        <div className={styles.formHelpText}>
          {zabbixText(language, 'zabbixTab.selectAZabbixHostOnTheLeft')}
        </div>
      ) : (
        <>
          <div className={styles.zabbixBoundItem}>
            <HostNameEditor key={selectedZabbixHost.aliasScope + ':' + selectedZabbixHost.hostid}
              host={selectedZabbixHost} lang={language} saved={onAliasSaved} />
            <div className={styles.zabbixMetaRow}>
              <span>{zabbixText(language, 'zabbixTab.hostId')}</span>
              <span>{selectedZabbixHost.hostid}</span>
            </div>
            {!!groups(selectedZabbixHost).length && <p>{groups(selectedZabbixHost).join(' · ')}</p>}
            {!!tags(selectedZabbixHost).length && <p>{tags(selectedZabbixHost).join(' · ')}</p>}
            {selectedZabbixHost.interfaces?.map((n: { ip?: string; dns?: string }, i: number) =>
              <small key={i} style={{ display: 'block', overflowWrap: 'anywhere' }}>{[n.ip,n.dns].filter(Boolean).join(' · ')}</small>)}
            {selectedZabbixHost.status != null && (
              <div className={styles.zabbixMetaRow}>
                <span>{zabbixText(language, 'zabbixTab.monitoring')}</span>
                <span>{String(selectedZabbixHost.status) === '0'
                  ? (zabbixText(language, 'zabbixTab.enabled')) : (zabbixText(language, 'bindHostModal.disabled'))}</span>
              </div>
            )}
          </div>

          <div className={styles.sectionTitle} style={{ marginTop: 16 }}>
            {zabbixText(language, 'zabbixTab.boundDevices')}
          </div>
          <div className={styles.zabbixBoundList}>
            {devicesBoundToZabbix.length === 0 ? (
              <div className={styles.formHelpText}>
                {zabbixText(language, 'zabbixTab.noTwinDevicesBoundToThisHost')}
              </div>
            ) : (
              devicesBoundToZabbix.map((d: any) => (
                <div key={d.id} className={styles.zabbixBoundItem}>
                  <div style={{ fontWeight: 600 }}>{d.name}</div>
                  <div className={styles.zabbixMetaRow}>
                    <span>{d.roomName}</span>
                    <span>{d.placement}</span>
                  </div>
                  <div className={styles.zabbixMetaRow}>
                    <span>{d.assetModel?.name || '—'}</span>
                    {d.position >= 0 && <span>{d.position === 0 ? (zabbixText(language, 'bindHostModal.primary'))
                      : (zabbixText(language, 'zabbixTab.vm')) + d.position}</span>}
                  </div>
                </div>
              ))
            )}
          </div>
        </>
      )}
    </div>
  );
}

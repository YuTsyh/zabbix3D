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

  const zh = language === 'zh';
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
      <div className={styles.sectionTitle}>{language === 'zh' ? 'Zabbix 主機清單' : 'Zabbix Hosts'}</div>
      <div className={styles.formHelpText} style={{ marginBottom: '8px' }}>
        {sample ? (zh ? '示範主機 · 模擬資料，不需 API 連線。' : 'Simulated hosts · No API connection required.') : language === 'zh'
          ? '從 Zabbix API 載入。點選主機可在右側查看綁定設備。'
          : 'Loaded from Zabbix API. Click a host to see bound devices on the right.'}
      </div>
      <input
        className={`${styles.formInput} ${styles.zabbixSearch}`}
        placeholder={language === 'zh' ? '搜尋顯示名稱、原名、IP、標籤或 ID…' : 'Search alias, name, IP, tag or ID…'}
        value={zabbixSearch}
        onChange={(e) => setZabbixSearch(e.target.value)}
      />
      {hostState === 'ready' && zabbixHosts.length > 0 && <div className={styles.hostFilters}>
        {!!groupNames.length && <select className={styles.formInput} aria-label={zh ? '主機群組' : 'Host group'} value={group} onChange={e => setGroup(e.target.value)}>
          <option value="">{zh ? '所有群組' : 'All groups'}</option>
          {groupNames.map(n => <option key={n}>{n}</option>)}
        </select>}
        {!!tagNames.length && <select className={styles.formInput} aria-label={zh ? '標籤' : 'Tag'} value={tag} onChange={e => setTag(e.target.value)}>
          <option value="">{zh ? '所有標籤' : 'All tags'}</option>
          {tagNames.map(n => <option key={n}>{n}</option>)}
        </select>}
        <input hidden type="file" accept=".csv,text/csv" ref={file} data-tour="host-csv" onChange={e => {
          const source = e.target.files?.[0];
          e.target.value = '';
          if (source) void loadCSV(source);
        }}/>
        <button type="button" className={styles.btnSmall}
          title={zh ? 'UTF-8，欄位 hostid、host、name 或 ip' : 'UTF-8 with hostid, host, name or ip'}
          onClick={() => file.current?.click()}>{zh ? 'CSV 選取' : 'Select by CSV'}</button>
        {csv && <button type="button" className={styles.btnSmall} onClick={() => setCsv(undefined)}>
          {zh ? '清除' : 'Clear'} CSV ×</button>}
        {csvError && <small role="alert">{zh ? '請選 UTF-8 CSV，1 MB 以內，首列至少含一欄 hostid、host、name 或 ip。'
          : 'Use a UTF-8 CSV up to 1 MB with a hostid, host, name or ip header.'}</small>}
        {csv && <small role="status">{zh ? '已匹配 ' : 'Matched '}{csv.ids.size}
          {csv.skipped.length > 0 && (zh ? ' · 重複或無法唯一匹配的列 ' : ' · Duplicate or unmatched rows ') + csv.skipped.slice(0,10).join(', ')}
          {csv.skipped.length > 10 && '…'}
        </small>}
        {!sample && !csvError && <HostImport hosts={zabbixHosts} visible={filteredZabbixHosts} zh={zh} rooms={rooms} refresh={refresh} />}
      </div>}
      <div className={styles.formHelpText} style={{ marginBottom: '6px' }}>
        {language === 'zh'
          ? `顯示 ${filteredZabbixHosts.length} / ${zabbixHosts.length}`
          : `Showing ${filteredZabbixHosts.length} / ${zabbixHosts.length}`}
      </div>
      <div className={styles.zabbixHostList}>
         {hostState !== 'ready' ? <p role="status">{hostState === 'loading' ? (zh ? '讀取中…' : 'Loading…')
          : (zh ? '無法載入，請重新整理主機清單。' : 'Could not load hosts. Refresh to retry.')}</p>
          : filteredZabbixHosts.length === 0 ? (
          <div className={styles.emptyMessage}>
            {zabbixHosts.length === 0
              ? (language === 'zh' ? '找不到任何 Zabbix 主機。' : 'No Zabbix hosts found.')
              : (language === 'zh' ? '沒有符合搜尋的主機。' : 'No hosts match the search.')}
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

function HostNameEditor({ host, zh, saved }: { host: Host; zh: boolean; saved: SaveAlias }) {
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
          setError(zh ? '主機或來源已變更，請更新主機清單。' : 'Host or source changed. Refresh hosts.');
          return;
        }
        throw new Error();
      }
      saved(String(host.hostid), host.aliasScope, alias);
      close();
    } catch {
      setError(zh ? '無法儲存顯示名稱，請檢查連線後重試。' : 'Could not save. Check the connection and retry.');
    } finally { setBusy(false); }
  }
  if (draft === null) return <div className={styles.hostHeading}>
    <div className={styles.hostName}>
      <strong>{host.alias || host.name || host.host}</strong>
      {(host.alias || (!host.sample && host.host && host.name && host.host !== host.name)) &&
        <small>{host.alias ? originalLabel(host) : host.host}</small>}
    </div>
    <button type="button" className={styles.btnSmall} ref={edit} onClick={() => setDraft(host.alias || '')}>
      <EditIcon size={14} /> {zh ? '更名' : 'Rename'}
    </button>
  </div>;
  return <form className={styles.aliasForm} onSubmit={event => { event.preventDefault(); void save(draft.trim()); }}
    onKeyDown={event => {
      if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
        event.preventDefault(); event.stopPropagation();
        if (!busy) close();
      }
    }}>
    <label>{zh ? '顯示名稱' : 'Display name'}
      <input autoFocus disabled={busy} className={styles.formInput} maxLength={80} value={draft}
        onChange={e => setDraft(e.target.value)} placeholder={host.name || host.host} />
    </label>
    <small>{zh ? '原名' : 'Original'} · {originalLabel(host)}</small>
    <small>{zh ? '僅變更本站顯示，留空恢復原名。' : 'Local display only. Leave blank to reset.'}</small>
    {error && <span role="alert">{error}</span>}
    <div>
      {host.alias && <button type="button" className={styles.btnSmall} disabled={busy}
        onClick={() => void save('')}>{zh ? '恢復原名' : 'Reset'}</button>}
      <button type="button" className={styles.btnSmall} disabled={busy} onClick={close}>{zh ? '取消' : 'Cancel'}</button>
      <button className={styles.btnSmall + ' ' + styles.btnPrimary} disabled={busy} type="submit">
        {busy ? (zh ? '儲存中…' : 'Saving…') : (zh ? '儲存' : 'Save')}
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
          out.push({ ...d, position: ids.indexOf(hid), roomName: r.name, placement: language === 'zh' ? '地板' : 'Floor' });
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
      <div className={styles.sectionTitle}>{language === 'zh' ? '資料同步控制' : 'Data Synchronization'}</div>
      <div style={{ display: 'flex', gap: '8px', marginTop: '12px', flexWrap: 'wrap' }}>
        <button className={`${styles.btnSmall} ${styles.btnPrimary} ${styles.syncButton}`} disabled={!syncConfigured} onClick={onSyncZabbix}>
          <><RefreshIcon size={14} /> {language === 'zh' ? '同步數據' : 'Sync data'}</>
        </button>
        <button className={`${styles.btnSmall} ${styles.syncButton}`} data-tour="host-refresh" disabled={!syncConfigured} onClick={onRefreshHosts}>
          <><RefreshIcon size={14} /> {language === 'zh' ? '更新主機' : 'Refresh hosts'}</>
        </button>
      </div>

      <ZabbixSettings onConnection={onConnection} zh={language === 'zh'} />
      <MonitoringTools key={String(syncConfigured) + zabbixHosts.length} configured={syncConfigured} zh={language === 'zh'} />
      <div className={styles.sectionTitle} style={{ marginTop: 20 }}>
        {language === 'zh' ? '主機簡易資訊' : 'Host details'}
      </div>
      {!selectedZabbixHost ? (
        <div className={styles.formHelpText}>
          {language === 'zh' ? '請在左側點選一台 Zabbix 主機。' : 'Select a Zabbix host on the left.'}
        </div>
      ) : (
        <>
          <div className={styles.zabbixBoundItem}>
            <HostNameEditor key={selectedZabbixHost.aliasScope + ':' + selectedZabbixHost.hostid}
              host={selectedZabbixHost} zh={language === 'zh'} saved={onAliasSaved} />
            <div className={styles.zabbixMetaRow}>
              <span>{language === 'zh' ? '主機 ID' : 'Host ID'}</span>
              <span>{selectedZabbixHost.hostid}</span>
            </div>
            {!!groups(selectedZabbixHost).length && <p>{groups(selectedZabbixHost).join(' · ')}</p>}
            {!!tags(selectedZabbixHost).length && <p>{tags(selectedZabbixHost).join(' · ')}</p>}
            {selectedZabbixHost.interfaces?.map((n: { ip?: string; dns?: string }, i: number) =>
              <small key={i} style={{ display: 'block', overflowWrap: 'anywhere' }}>{[n.ip,n.dns].filter(Boolean).join(' · ')}</small>)}
            {selectedZabbixHost.status != null && (
              <div className={styles.zabbixMetaRow}>
                <span>{language === 'zh' ? '監控狀態' : 'Monitoring'}</span>
                <span>{String(selectedZabbixHost.status) === '0'
                  ? (language === 'zh' ? '已啟用' : 'Enabled') : (language === 'zh' ? '已停用' : 'Disabled')}</span>
              </div>
            )}
          </div>

          <div className={styles.sectionTitle} style={{ marginTop: 16 }}>
            {language === 'zh' ? '已綁定設備' : 'Bound devices'}
          </div>
          <div className={styles.zabbixBoundList}>
            {devicesBoundToZabbix.length === 0 ? (
              <div className={styles.formHelpText}>
                {language === 'zh' ? '尚無設備綁定此主機 ID。' : 'No twin devices bound to this host id.'}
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
                    {d.position >= 0 && <span>{d.position === 0 ? (language === 'zh' ? '主機' : 'Primary')
                      : (language === 'zh' ? '虛擬機 ' : 'VM ') + d.position}</span>}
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

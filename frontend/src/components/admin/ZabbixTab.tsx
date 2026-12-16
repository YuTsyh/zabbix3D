import MonitoringTools from './MonitoringTools';
import ZabbixSettings from './ZabbixSettings';
import HostImport from './HostImport';
import { groups, tags } from '../../utils/hostPlan';
import { matchCSV } from '../../utils/matchCSV';
import { useEffect, useRef, useMemo, useState } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { splitHostIds } from '../../utils/hostIds';
import { filterZabbixHostsBySearch } from '../../utils/zabbixHostSearch';
import { RefreshIcon } from '../Icons';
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
  }, [zabbixHosts]);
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
        placeholder={language === 'zh' ? '搜尋名稱、IP、標籤或 ID…' : 'Search name, IP, tag or ID…'}
        value={zabbixSearch}
        onChange={(e) => setZabbixSearch(e.target.value)}
      />
      {hostState === 'ready' && zabbixHosts.length > 0 && <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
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
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setSelectedZabbixHostId(String(host.hostid));
                }
              }}
            >
              <span className={styles.hostName}>
                {!sample && host.name && host.host && host.name !== host.host
                  ? `${host.name} (${host.host})`
                  : (host.name || host.host)}
              </span>
              <span className={styles.hostId}>{sample ? host.interfaces?.[0]?.ip : 'ID: ' + host.hostid}</span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

export interface ZabbixRightProps {
  syncConfigured?: boolean;
  onConnection?: (enabled: boolean) => void;
  rooms: any[];
  zabbixHosts: any[];
  selectedZabbixHostId: string | null;
  onSyncZabbix: () => void;
  onRefreshHosts: () => void;
}

export function ZabbixRight({
  syncConfigured = true, onConnection,
  rooms,
  zabbixHosts,
  selectedZabbixHostId,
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
          out.push({ ...d, roomName: r.name, placement: language === 'zh' ? '地板' : 'Floor' });
        }
      }
      for (const rk of r.racks || []) {
        for (const d of rk.devices || []) {
          const ids = splitHostIds(d.zabbixHostId);
          if (ids.includes(hid) || d.zabbixHostName === hid) {
            out.push({
              ...d,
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
        <button className={`${styles.btnSmall} ${styles.btnPrimary} ${styles.syncButton}`} disabled={!syncConfigured} onClick={onSyncZabbix} style={{ flex: 1, minWidth: '120px' }}>
          <><RefreshIcon size={12} style={{ marginRight: '6px' }} /> {language === 'zh' ? '強制同步監控資料' : 'Force sync metrics'}</>
        </button>
        <button className={`${styles.btnSmall} ${styles.syncButton}`} data-tour="host-refresh" disabled={!syncConfigured} onClick={onRefreshHosts} style={{ flex: 1, minWidth: '120px' }}>
          <><RefreshIcon size={12} style={{ marginRight: '6px' }} /> {language === 'zh' ? '重新整理主機清單' : 'Refresh Hosts'}</>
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
            <div style={{ fontWeight: 600, color: 'var(--color-neon)', marginBottom: 4 }}>
              {selectedZabbixHost.host || selectedZabbixHost.name}
            </div>
            <div className={styles.zabbixMetaRow}>
              <span>hostid</span>
              <span>{selectedZabbixHost.hostid}</span>
            </div>
            {selectedZabbixHost.name && selectedZabbixHost.host !== selectedZabbixHost.name && (
              <div className={styles.zabbixMetaRow}>
                <span>name</span>
                <span>{selectedZabbixHost.name}</span>
              </div>
            )}
            {!!groups(selectedZabbixHost).length && <p>{groups(selectedZabbixHost).join(' · ')}</p>}
            {!!tags(selectedZabbixHost).length && <p>{tags(selectedZabbixHost).join(' · ')}</p>}
            {selectedZabbixHost.interfaces?.map((n: { ip?: string; dns?: string }, i: number) =>
              <small key={i} style={{ display: 'block', overflowWrap: 'anywhere' }}>{[n.ip,n.dns].filter(Boolean).join(' · ')}</small>)}
            {selectedZabbixHost.status != null && (
              <div className={styles.zabbixMetaRow}>
                <span>status</span>
                <span>{String(selectedZabbixHost.status)}</span>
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
                    <span>{d.zabbixHostName || ''}</span>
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

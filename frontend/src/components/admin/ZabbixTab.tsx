import ZabbixSettings from './ZabbixSettings';
import { useMemo } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { splitHostIds } from '../../utils/hostIds';
import { filterZabbixHostsBySearch } from '../../utils/zabbixHostSearch';
import { RefreshIcon } from '../Icons';
import styles from '../AdminEditor.module.css';

export interface ZabbixLeftProps {
  zabbixHosts: any[];
  zabbixSearch: string;
  setZabbixSearch: (value: string) => void;
  selectedZabbixHostId: string | null;
  setSelectedZabbixHostId: (id: string | null) => void;
}

export function ZabbixLeft({
  zabbixHosts,
  zabbixSearch,
  setZabbixSearch,
  selectedZabbixHostId,
  setSelectedZabbixHostId,
}: ZabbixLeftProps) {
  const { language } = useLanguage();

  const filteredZabbixHosts = useMemo(
    () => filterZabbixHostsBySearch(zabbixHosts, zabbixSearch),
    [zabbixHosts, zabbixSearch]
  );

  return (
    <div>
      <div className={styles.sectionTitle}>{language === 'zh' ? 'Zabbix 主機清單' : 'Zabbix Hosts'}</div>
      <div className={styles.formHelpText} style={{ marginBottom: '8px' }}>
        {language === 'zh'
          ? '從 Zabbix API 載入。點選主機可在右側查看綁定設備。'
          : 'Loaded from Zabbix API. Click a host to see bound devices on the right.'}
      </div>
      <input
        className={`${styles.formInput} ${styles.zabbixSearch}`}
        placeholder={language === 'zh' ? '搜尋主機名稱或 ID…' : 'Search host name or ID…'}
        value={zabbixSearch}
        onChange={(e) => setZabbixSearch(e.target.value)}
      />
      <div className={styles.formHelpText} style={{ marginBottom: '6px' }}>
        {language === 'zh'
          ? `顯示 ${filteredZabbixHosts.length} / ${zabbixHosts.length}`
          : `Showing ${filteredZabbixHosts.length} / ${zabbixHosts.length}`}
      </div>
      <div className={styles.zabbixHostList}>
        {filteredZabbixHosts.length === 0 ? (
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
                {host.name && host.host && host.name !== host.host
                  ? `${host.name} (${host.host})`
                  : (host.name || host.host)}
              </span>
              <span className={styles.hostId}>ID: {host.hostid}</span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

export interface ZabbixRightProps {
  rooms: any[];
  zabbixHosts: any[];
  selectedZabbixHostId: string | null;
  onSyncZabbix: () => void;
  onRefreshHosts: () => void;
}

export function ZabbixRight({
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
        <button className={`${styles.btnSmall} ${styles.btnPrimary} ${styles.syncButton}`} onClick={onSyncZabbix} style={{ flex: 1, minWidth: '120px' }}>
          <><RefreshIcon size={12} style={{ marginRight: '6px' }} /> {language === 'zh' ? '強制同步監控資料' : 'Force sync metrics'}</>
        </button>
        <button className={`${styles.btnSmall} ${styles.syncButton}`} data-tour="host-refresh" onClick={onRefreshHosts} style={{ flex: 1, minWidth: '120px' }}>
          <><RefreshIcon size={12} style={{ marginRight: '6px' }} /> {language === 'zh' ? '重新整理主機清單' : 'Refresh Hosts'}</>
        </button>
      </div>

      <ZabbixSettings zh={language === 'zh'} />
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

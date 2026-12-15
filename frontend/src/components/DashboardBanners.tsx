/** Load / Zabbix sync banners for DashboardView */

export function LoadErrorBanner(props: {
  message: string;
  language: 'en' | 'zh';
  isAdmin: boolean;
  onRetry: () => void;
  onLoadDemo: () => void;
}) {
  const { message, language, isAdmin, onRetry, onLoadDemo } = props;
  return (
    <div
      role="alert"
      style={{
        margin: '0 12px 8px',
        padding: '10px 14px',
        borderRadius: 6,
        border: '1px solid var(--color-critical)',
        background: 'rgba(255, 0, 85, 0.12)',
        color: 'var(--text-primary)',
        fontSize: '0.85rem',
        display: 'flex',
        flexWrap: 'wrap',
        gap: 10,
        alignItems: 'center',
        justifyContent: 'space-between',
      }}
    >
      <span>{message}</span>
      <span style={{ display: 'flex', gap: 8 }}>
        <button type="button" className="btn-cyber" onClick={onRetry}>
          {language === 'zh' ? '重試' : 'Retry'}
        </button>
        {isAdmin && (
          <button type="button" className="btn-cyber" onClick={onLoadDemo}>
            {language === 'zh' ? '載入示範機房' : 'Load demo room'}
          </button>
        )}
      </span>
    </div>
  );
}

export function ZabbixSyncBanner(props: {
  lastError: string;
  lastSuccessAt: string | null;
  language: 'en' | 'zh';
  isAdmin: boolean;
  syncing: boolean;
  syncLabel: string;
  syncingLabel: string;
  onSync: () => void;
}) {
  const {
    lastError,
    lastSuccessAt,
    language,
    isAdmin,
    syncing,
    syncLabel,
    syncingLabel,
    onSync,
  } = props;
  return (
    <div
      role="status"
      style={{
        margin: '0 12px 8px',
        padding: '8px 14px',
        borderRadius: 6,
        border: '1px solid var(--color-warning)',
        background: 'rgba(255, 184, 0, 0.1)',
        color: 'var(--text-primary)',
        fontSize: '0.8rem',
        display: 'flex',
        flexWrap: 'wrap',
        gap: 10,
        alignItems: 'center',
        justifyContent: 'space-between',
      }}
    >
      <span>
        {lastError === 'unavailable'
          ? (language === 'zh' ? '無法確認同步狀態' : 'Sync status unavailable')
          : language === 'zh' ? 'Zabbix 同步失敗，保留上次取得的資料。' : 'Zabbix sync failed. Showing the last available data.'}
        {lastSuccessAt
          ? language === 'zh'
            ? `（上次成功時間：${new Date(lastSuccessAt).toLocaleString()}）`
            : ` (last success: ${new Date(lastSuccessAt).toLocaleString()})`
          : ''}
      </span>
      {isAdmin && (
        <button type="button" className="btn-cyber" disabled={syncing} onClick={onSync}>
          {syncing ? syncingLabel : syncLabel}
        </button>
      )}
    </div>
  );
}

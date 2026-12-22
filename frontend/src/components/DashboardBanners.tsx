import { localTimestamp } from '../i18n/format';
import { dashboardText } from '../i18n/dashboard';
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
          {dashboardText(language, 'dashboardBanners.retry')}
        </button>
        {isAdmin && (
          <button type="button" className="btn-cyber" onClick={onLoadDemo}>
            {dashboardText(language, 'dashboardBanners.loadDemoRoom')}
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
          ? (dashboardText(language, 'dashboardBanners.syncStatusUnavailable'))
          : dashboardText(language, 'dashboardBanners.zabbixSyncFailedShowingTheLastAvailable')}
        {lastSuccessAt
          ? dashboardText(language, 'dashboardBanners.lastSuccess', { lastSuccessAt: localTimestamp(language, lastSuccessAt, true) })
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

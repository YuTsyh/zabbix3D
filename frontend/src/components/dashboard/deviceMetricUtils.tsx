import type { ReactElement } from 'react';
import styles from '../DashboardView.module.css';
import type { DeviceData } from '../Device3D';

export function getStatusBadgeClass(status: string): string {
  switch (status) {
    case 'OK':
      return `${styles.statusBadge} ${styles.statusOk}`;
    case 'WARNING':
      return `${styles.statusBadge} ${styles.statusWarning}`;
    case 'CRITICAL':
      return `${styles.statusBadge} ${styles.statusCritical}`;
    default:
      return `${styles.statusBadge} ${styles.statusUnknown}`;
  }
}

export function getMetricFillColor(value: number): string {
  if (value >= 90) return 'var(--color-critical)';
  if (value >= 70) return 'var(--color-warning)';
  return 'var(--color-ok)';
}

/** Drop invalid cache values (e.g. VMware CPU Hz shown as % → billions). */
export function displayPercent(value: number | null | undefined): number | null {
  if (value == null || !Number.isFinite(value) || value < 0 || value > 100.5) return null;
  return value;
}

export function parseMetricNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value == null) return null;
  const s = String(value).trim().replace(/,/g, '');
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

type ScaleFamily = {
  /** IEC-style 1024 for bytes; 1000 for bit rates (common network display) */
  base: number;
  labels: string[];
};

/**
 * Zabbix item units that should auto-scale (raw values often huge in B / Bps).
 */
function byteLikeScale(units: string): ScaleFamily | null {
  const u = units.trim();
  if (!u) return null;

  // Bytes / storage (Zabbix: "B")
  if (u === 'B' || /^bytes?$/i.test(u)) {
    return { base: 1024, labels: ['B', 'KB', 'MB', 'GB', 'TB', 'PB'] };
  }
  // Byte rates
  if (u === 'Bps' || /^bytes?\/s$/i.test(u)) {
    return { base: 1024, labels: ['Bps', 'KBps', 'MBps', 'GBps', 'TBps'] };
  }
  // Bits
  if (u === 'b' || /^bits?$/i.test(u)) {
    return { base: 1000, labels: ['b', 'Kb', 'Mb', 'Gb', 'Tb'] };
  }
  // Bit rates (network)
  if (u === 'bps' || /^bits?\/s$/i.test(u)) {
    return { base: 1000, labels: ['bps', 'Kbps', 'Mbps', 'Gbps', 'Tbps'] };
  }
  return null;
}

/**
 * Format a Zabbix item value for UI: auto-scale B/Bps/… to 1 decimal place.
 * Non-byte units pass through (value + unit as stored).
 */
export function formatMetricDisplay(value: unknown, units?: string | null): string {
  const unit = units == null ? '' : String(units).trim();
  const num = parseMetricNumber(value);

  if (num == null) {
    const raw = value == null ? '' : String(value);
    return unit ? `${raw} ${unit}`.trim() : raw;
  }

  const scale = byteLikeScale(unit);
  if (scale) {
    const sign = num < 0 ? '-' : '';
    let n = Math.abs(num);
    let i = 0;
    const { base, labels } = scale;
    while (n >= base && i < labels.length - 1) {
      n /= base;
      i += 1;
    }
    // Very small fractions still show 1 decimal
    return `${sign}${n.toFixed(1)} ${labels[i]}`;
  }

  // Percent: one decimal for readability
  if (unit === '%' || unit.includes('%')) {
    return `${num.toFixed(1)} ${unit}`.trim();
  }

  return unit ? `${String(value)} ${unit}`.trim() : String(value);
}

export function renderUpsMetrics(
  selectedDevice: DeviceData,
  t: (key: string) => string
): ReactElement | null {
  if (
    selectedDevice.assetModel?.type !== 'UPS'
    || !selectedDevice.metrics
    || !selectedDevice.metrics.items
  ) {
    return null;
  }

  const items = selectedDevice.metrics.items;

  const loadItem = items.find((item: any) => {
    const key = (item.key || '').toLowerCase();
    const name = (item.name || '').toLowerCase();
    return (
      (key.includes('load') || name.includes('load') || name.includes('負載'))
      && !key.includes('load[')
      && !name.includes('average')
    );
  });

  const batteryItem = items.find((item: any) => {
    const key = (item.key || '').toLowerCase();
    const name = (item.name || '').toLowerCase();
    return (
      (key.includes('battery')
        || name.includes('battery')
        || name.includes('電池')
        || name.includes('電量'))
      && (key.includes('charge')
        || key.includes('capacity')
        || key.includes('level')
        || name.includes('電量')
        || name.includes('容量'))
    );
  });

  const loadVal = loadItem ? parseFloat(loadItem.value) : null;
  const batteryVal = batteryItem ? parseFloat(batteryItem.value) : null;

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
        marginBottom: '14px',
        padding: '10px',
        background: 'rgba(0, 240, 255, 0.03)',
        border: '1px solid rgba(0, 240, 255, 0.1)',
        borderRadius: '4px',
      }}
    >
      {loadItem && loadVal !== null && !Number.isNaN(loadVal) && (
        <div className={styles.metricBlock}>
          <div className={styles.metricHeader}>
            <span className={styles.metricLabel}>{t('upsLoad')}</span>
            <span className={styles.metricValue}>{loadVal.toFixed(1)}%</span>
          </div>
          <div className={styles.progressBar}>
            <div
              className={styles.progressFill}
              style={{
                width: `${Math.min(100, Math.max(0, loadVal))}%`,
                backgroundColor: getMetricFillColor(loadVal),
              }}
            />
          </div>
        </div>
      )}

      {batteryItem && batteryVal !== null && !Number.isNaN(batteryVal) && (
        <div className={styles.metricBlock}>
          <div className={styles.metricHeader}>
            <span className={styles.metricLabel}>{t('batteryLevel')}</span>
            <span className={styles.metricValue}>{batteryVal.toFixed(1)}%</span>
          </div>
          <div className={styles.progressBar}>
            <div
              className={styles.progressFill}
              style={{
                width: `${Math.min(100, Math.max(0, batteryVal))}%`,
                backgroundColor:
                  batteryVal < 20
                    ? 'var(--color-critical)'
                    : batteryVal < 50
                      ? 'var(--color-warning)'
                      : 'var(--color-ok)',
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}

export function renderPinnedMetrics(
  selectedDevice: DeviceData,
  pinnedKeys: string[],
  t: (key: string) => string
): ReactElement | null {
  if (!selectedDevice.metrics?.items || pinnedKeys.length === 0) return null;

  const items = selectedDevice.metrics.items;
  const elements: ReactElement[] = [];

  pinnedKeys.forEach((key: string) => {
    const item = items.find((it: any) => it.key === key);
    if (!item) return;

    const valNum = parseMetricNumber(item.value);
    const isPercent =
      (item.units || '').includes('%')
      || (item.name || '').toLowerCase().includes('%')
      || (item.key || '').toLowerCase().includes('percent');

    if (valNum !== null && isPercent) {
      elements.push(
        <div key={key} className={styles.metricBlock} style={{ marginTop: '8px' }}>
          <div className={styles.metricHeader}>
            <span
              className={styles.metricLabel}
              style={{ fontSize: '0.65rem', textTransform: 'none' }}
              title={item.name}
            >
              {item.name || key}
            </span>
            <span className={styles.metricValue}>{valNum.toFixed(1)}%</span>
          </div>
          <div className={styles.progressBar}>
            <div
              className={styles.progressFill}
              style={{
                width: `${Math.min(100, Math.max(0, valNum))}%`,
                backgroundColor: getMetricFillColor(valNum),
              }}
            />
          </div>
        </div>
      );
    } else {
      elements.push(
        <div key={key} className={styles.metaRow} style={{ marginTop: '4px', fontSize: '0.7rem' }}>
          <span
            className={styles.metaLabel}
            style={{
              maxWidth: '65%',
              textOverflow: 'ellipsis',
              overflow: 'hidden',
              whiteSpace: 'nowrap',
            }}
            title={item.name}
          >
            {item.name || key}
          </span>
          <span className={styles.metaValue} style={{ color: 'var(--color-neon)', fontWeight: 'bold' }}>
            {formatMetricDisplay(item.value, item.units)}
          </span>
        </div>
      );
    }
  });

  if (elements.length === 0) return null;

  return (
    <div style={{ marginTop: '10px' }}>
      <div
        style={{
          fontSize: '0.7rem',
          color: 'var(--text-secondary)',
          borderBottom: '1px solid rgba(255,255,255,0.05)',
          paddingBottom: '4px',
          marginBottom: '6px',
        }}
      >
        {t('customTelemetry')}
      </div>
      {elements}
    </div>
  );
}

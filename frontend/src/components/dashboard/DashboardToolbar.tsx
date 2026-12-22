import type { CommonTranslator } from '../../context/LanguageContext';
import { dashboardText } from '../../i18n/dashboard';
import type { Health, QueueFilter } from '../../lib/operations';
import { useId, useState, useEffect } from 'react';
import styles from '../DashboardView.module.css';
import { SearchIcon, RefreshIcon } from '../Icons';

export interface DashboardToolbarProps {
  tools?: React.ReactNode;
  mobileTools?: React.ReactNode;
  t: CommonTranslator;
  rooms: Array<{ id: string; name: string; width: number; depth: number }>;
  selectedRoomId: string;
  onSelectRoom: (roomId: string) => void;
  showDeviceLabels: boolean;
  onToggleLabels: (v: boolean) => void;
  syncingZabbix: boolean;
  language: 'en' | 'zh';
  canSync: boolean;
  syncConfigured?: boolean;
  syncComplete: boolean;
  onSyncZabbix: () => void;
  previewSearch?: boolean;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  filteredDevices: Array<{
    id: string;
    name: string;
    rackName?: string;
    uPosition?: number | null;
    status?: string;
  }>;
  hasTopology?: (id: string) => boolean;
  onOpenTopology?: (id: string) => void;
  onSelectDeviceFromList: (device: any) => void;
  getStatusColor: (status: string) => string;
  activeStatus?: QueueFilter;
  onFilterStatus?: (status: Health) => void;
  overview: { ok: number; warning: number; critical: number; unknown: number };
}

export default function DashboardToolbar({
  t, tools, mobileTools,
  rooms,
  selectedRoomId,
  onSelectRoom,
  showDeviceLabels,
  onToggleLabels,
  syncingZabbix,
  canSync,
  syncConfigured = true,
  language,
  syncComplete,
  onSyncZabbix,
  previewSearch,
  searchQuery,
  onSearchChange,
  filteredDevices,
  onSelectDeviceFromList, hasTopology, onOpenTopology,
  getStatusColor,
  overview,
  activeStatus,
  onFilterStatus,
}: DashboardToolbarProps) {
  const listId = useId();
  const [active, setActive] = useState(-1);
  const [focused, setFocused] = useState(false);
  const open = (focused || previewSearch === true) && searchQuery.trim().length > 0;
  const chosen = !previewSearch && searchQuery.trim() && (filteredDevices[active] ?? filteredDevices[0]);
  const mapTarget = chosen && hasTopology?.(chosen.id) ? chosen : null;
  const mapAction = dashboardText(language, 'dashboardToolbar.2dMap');
  const optionId = open && filteredDevices[active] ? `${listId}-${active}` : undefined;
  useEffect(() => {
    if (optionId) document.getElementById(optionId)?.scrollIntoView?.({ block: 'nearest' });
  }, [optionId]);
  const select = (index: number) => {
    const device = filteredDevices[index];
    if (!device) return;
    onSelectDeviceFromList(device);
    onSearchChange('');
    setActive(-1);
  };

  return (
    <div className={styles.topControlBar} data-tour="toolbar">
      <div className={styles.topControlItem} data-tour="toolbar-room">
        <span className={styles.topControlLabel}>{t('environment')}</span>
        <select
          className={styles.topSelect}
          aria-label={t('environment')}
          disabled={!rooms.length}
          value={selectedRoomId}
          onChange={(e) => onSelectRoom(e.target.value)}
        >
          {!rooms.length && <option value="">—</option>}
          {rooms.map((room) => (
            <option key={room.id} value={room.id}>
              {room.name} ({room.width}m x {room.depth}m)
            </option>
          ))}
        </select>
        {tools}
      </div>

      <div className={styles.topControlItem} data-tour="toolbar-labels">
        <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', margin: 0 }}>
          <input
            type="checkbox"
            checked={showDeviceLabels}
            onChange={(e) => onToggleLabels(e.target.checked)}
            className={styles.topCheckbox}
          />
          <span className={styles.topCheckboxText}>{t('show3DLabels')}</span>
        </label>
      </div>

      {canSync && <div className={styles.topControlItem} data-tour="toolbar-sync" role="status">
        <button
          onClick={onSyncZabbix}
          disabled={syncingZabbix || !syncConfigured}
          title={!syncConfigured ? (dashboardText(language, 'dashboardToolbar.configureZabbixApiFirst')) : undefined}
          className={`btn-cyber ${styles.syncButton}`}
          type="button"
        >
          {syncingZabbix ? (
            <>
              <span className={styles.spinner} />
              {t('syncing')}
            </>
          ) : (
            <>
              <RefreshIcon size={12} />
              {!syncConfigured ? (dashboardText(language, 'dashboardToolbar.zabbixNotSet')) : syncComplete ? (dashboardText(language, 'dashboardToolbar.synced')) : t('syncZabbix')}
            </>
          )}
        </button>
      </div>}

      {mobileTools}
      <div className={styles.topSearchWrapper} data-tour="toolbar-search"
        onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false); }}>
        <SearchIcon
          size={12}
          style={{
            position: 'absolute',
            left: '10px',
            top: '50%',
            transform: 'translateY(-50%)',
            color: 'var(--text-secondary)',
            pointerEvents: 'none',
          }}
        />
        <input
          type="text"
          placeholder={t('searchPlaceholder')}
          className={styles.topSearchInput}
          data-has-map={!!mapTarget}
          aria-keyshortcuts={mapTarget ? "Shift+Enter" : undefined}
          value={searchQuery}
          role="combobox"
          aria-label={t('searchPlaceholder')}
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-activedescendant={optionId}
          onFocus={() => setFocused(true)}
          onPointerDown={() => setFocused(true)}
          onChange={(e) => { setFocused(true); onSearchChange(e.target.value); setActive(-1); }}
          onKeyDown={e => {
            const shortcut = e.key === 'Enter' && e.shiftKey && !!mapTarget && !!onOpenTopology;
            if (e.nativeEvent.isComposing || (!open && !shortcut && !(e.key === 'Escape' && searchQuery))) return;
            const count = filteredDevices.length;
            if (e.key === 'Escape') {
              onSearchChange('');
              setActive(-1);
            } else if (count && e.key === 'ArrowDown') {
              setActive((active + 1) % count);
            } else if (count && e.key === 'ArrowUp') {
              setActive(active <= 0 ? count - 1 : active - 1);
            } else if (count && e.key === 'Enter') {
              if (e.shiftKey && mapTarget && onOpenTopology) onOpenTopology(mapTarget.id);
              else if (!e.shiftKey) select(optionId ? active : 0);
              else return;
            } else return;
            e.preventDefault();
            e.stopPropagation();
          }}
        />
        {mapTarget && onOpenTopology && <button type="button" data-tour="search-open-map"
          className={styles.searchMap} aria-haspopup="dialog" aria-label={mapAction + ' · ' + mapTarget.name}
          title={mapAction + ' · ' + mapTarget.name + ' (Shift+Enter)'}
          onClick={event => {
            event.currentTarget.focus({ preventScroll: true });
            onOpenTopology(mapTarget.id);
          }}>2D</button>}
        {open && (
          <div role="listbox" id={listId} aria-label={t('searchPlaceholder')} className={styles.topSearchDropdown}>
            {filteredDevices.map((d, index) => (
              <div
                key={d.id}
                className={styles.topSearchDropdownItem}
                role="option"
                id={`${listId}-${index}`}
                aria-selected={index === active}
                onMouseDown={e => e.preventDefault()}
                onClick={() => select(index)}
              >
                <span
                  className={styles.statusDot}
                  style={{ background: getStatusColor(d.status || 'UNKNOWN') }}
                />
                <div className={styles.topSearchItemDetails}>
                  <span className={styles.topSearchItemName}>{d.name}</span>
                  <span className={styles.topSearchItemRack}>
                    {d.rackName}{d.uPosition != null ? ` · U${d.uPosition}` : ''} · {d.status || 'UNKNOWN'}
                  </span>
                </div>
              </div>
            ))}
            {filteredDevices.length === 0 && (
              <div role="option" aria-disabled="true" aria-selected="false" className={styles.topSearchDropdownEmpty}>{t('noMatchingDevices')}</div>
            )}
          </div>
        )}
      </div>

      <div className={styles.topOverviewWidget} data-tour="toolbar-status" role="group"
        aria-label={dashboardText(language, 'dashboardToolbar.deviceStatusAcrossAllRooms')}>
        {([
          ['CRITICAL', 'crit', overview.critical, 'var(--tone-error)'],
          ['WARNING', 'warn', overview.warning, 'var(--tone-warn)'],
          ['UNKNOWN', 'unkn', overview.unknown, 'var(--tone-info)'],
          ['OK', 'ok', overview.ok, 'var(--tone-ok)'],
        ] as const).map(([status, key, number, color]) => (
          <button key={status} type="button" data-health={status}
            className={styles.topOverviewItem} style={{ borderLeft: '2px solid ' + color }}
            disabled={!onFilterStatus} aria-pressed={activeStatus === status}
            onClick={() => onFilterStatus?.(status)}
            title={(dashboardText(language, 'dashboardToolbar.allRooms')) + t(key)}>
            <span className={styles.topOverviewValue} style={{ color }}>{number}</span>
            <span className={styles.topOverviewLabel}>{t(key)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

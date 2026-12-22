import StatusRail, {type StatusRows} from './StatusRail';
import type { CommonTranslator } from '../../context/LanguageContext';
import { dashboardText } from '../../i18n/dashboard';
import type { Health, QueueFilter } from '../../lib/operations';
import { lazy, Suspense, useId, useState, useEffect } from 'react';
import type { AssistantContext } from './AssistantPanel';
import styles from '../DashboardView.module.css';
import { SearchIcon, RefreshIcon } from '../Icons';

const AssistantPanel = lazy(() => import('./AssistantPanel'));

export interface DashboardToolbarProps {
  statusRows?: StatusRows;
  stacked?: boolean;
  renderHeader?: (room: React.ReactNode, sync: React.ReactNode) => React.ReactNode;
  assistant?: AssistantContext;
  tools?: React.ReactNode;
  mobileTools?: React.ReactNode;
  t: CommonTranslator;
  rooms: Array<{ id: string; name: string; width: number; depth: number }>;
  selectedRoomId: string;
  onSelectRoom: (roomId: string) => void;
  showDeviceLabels: boolean;
  onToggleLabels: (v: boolean) => void;
  syncingZabbix: boolean;
  language: string;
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
  t, tools, mobileTools, assistant, statusRows, renderHeader, stacked = !renderHeader,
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
  const [asking, setAsking] = useState(false);
  const ask = () => { setFocused(false); setAsking(true); };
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

  const roomControls = <>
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
            aria-label={t('show3DLabels')} className={styles.topCheckbox}
          />
          <span className={styles.topCheckboxText}>{t('show3DLabels')}</span>
        </label>
      </div>
  </>;
  const syncControl = <>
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
  </>;
  return <>
    {renderHeader?.(stacked ? null : roomControls, stacked ? null : syncControl)}
    <div className={styles.topControlBar} data-tour="toolbar" data-float={!stacked} data-admin={!onFilterStatus}>
      {stacked && <>{roomControls}{syncControl}</>}
      {mobileTools}
      <div className={styles.topSearchWrapper} data-tour="toolbar-search" data-active={!!searchQuery || focused}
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
          placeholder={mobileTools && assistant ? dashboardText(language, 'dashboardToolbar.compactSearch') : t('searchPlaceholder')}
          className={styles.topSearchInput}
          data-ai={!!assistant}
          data-has-map={!!mapTarget}
          aria-keyshortcuts={[mapTarget && 'Shift+Enter', assistant && 'Alt+Enter'].filter(Boolean).join(' ') || undefined}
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
            if (assistant && e.altKey && e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault();
              e.stopPropagation();
              ask();
              return;
            }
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
        {assistant && <button type="button" data-tour="search-ai" className={styles.askAI}
          aria-label={dashboardText(language, 'dashboardToolbar.askAI')} aria-haspopup="dialog"
          aria-keyshortcuts="Alt+Enter" onClick={ask}>
          <svg aria-hidden="true" width="15" height="15" viewBox="0 0 20 20" fill="currentColor">
            <path d="M8 3Q9 10 15 11Q9 12 8 19Q7 12 1 11Q7 10 8 3M15 0Q15.6 4 19 4.5Q15.6 5 15 9Q14.4 5 11 4.5Q14.4 4 15 0"/>
          </svg>AI
        </button>}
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

      {asking && assistant && <Suspense fallback={<span role="status">{t('loading')}</span>}>
        <AssistantPanel {...assistant} key={selectedRoomId} lang={language}
          room={rooms.find(room => room.id === selectedRoomId)} initial={previewSearch ? '' : searchQuery}
          close={() => setAsking(false)}
          camera={assistant.camera && ((angle,id)=>{setAsking(false);onSearchChange('');assistant.camera?.(angle,id);})}
          locate={id => { setAsking(false); onSearchChange(''); onSelectDeviceFromList({id}); }} />
      </Suspense>}
      {onFilterStatus && <StatusRail lang={language} counts={overview} rows={statusRows}
        filter={onFilterStatus} active={activeStatus} locate={id=>onSelectDeviceFromList({id})}/>}
    </div>
  </>;
}

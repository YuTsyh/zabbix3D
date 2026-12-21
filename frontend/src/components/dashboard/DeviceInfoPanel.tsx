import { revealOnExpand } from './revealSection';
import { PanelBody } from '../PanelBody';
import outletStyles from '../scene/OutletView.module.css';
import { hasDuplexFace, socketPairs } from '../../lib/devicePorts';
import { splitHostIds, splitHostNames } from '../../utils/hostIds';
import { AlarmList, Usage } from './Telemetry';
import css from './Telemetry.module.css';
import { reminderOptions, setReminderDays, useContractReminder } from '../../utils/contractReminder';
import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import styles from '../DashboardView.module.css';
import type { DeviceData } from '../Device3D';
import DeviceVMList from './DeviceVMList';
import DeviceCablingPanel, { type PairingSource } from './DeviceCablingPanel';
import UpstreamTopology from '../UpstreamTopology';
import type { ConnectionIndex, DeviceConnectionRow } from '../../lib/connectionIndex';
import {
  getStatusBadgeClass,
  renderUpsMetrics,
  formatMetricDisplay,
} from './deviceMetricUtils';

export interface DeviceInfoPanelProps {
  previewSection?: string;
  canManageReminder?: boolean;
  onSourcesChanged?: () => void;
  connectionsUnavailable?: boolean;
  readOnly?: boolean;
  canManageCables?: boolean;
  selectedDevice: DeviceData | null;
  language: 'en' | 'zh';
  t: (key: string) => string;
  rooms: any[];
  selectedRoom: any | null;
  pinnedKeys: string[];
  vmPinnedKeys?: Record<string, string[]>;
  onToggleVmPinKey?: (hostId: string, key: string) => void;
  allConnections: DeviceConnectionRow[];
  connectionIndex: ConnectionIndex;
  handleSelectDeviceById: (deviceId: string) => void;
  onLocateTopologyDevice?: (deviceId: string) => void;
  /** Connect mode: pick peer B and finish cable (first free port) */
  onPickPairingPeer?: (deviceId: string) => void | Promise<void>;
  onPortsVisible?: (open: boolean) => void;
  expandedVMs: Record<string, boolean>;
  setExpandedVMs: Dispatch<SetStateAction<Record<string, boolean>>>;
  openTrend?: (key: string) => void;
  setShowKeysModal: Dispatch<SetStateAction<boolean>>;
  getStatusColor: (status: string) => string;
  pairingSource: PairingSource | null;
  setPairingSource: (p: PairingSource | null) => void;
  onCreateConnection: (srcId: string, srcPort: string, tgtId: string, tgtPort: string) => Promise<boolean>;
  onDeleteConnection: (connId: string) => Promise<boolean>;
  pinnedCableId: string | null;
  onPinnedCableChange: (id: string | null) => void;
  /** Called after notes successfully saved (deviceId + new notes text) */
  onNotesSaved?: (deviceId: string, notes: string) => void;
  onContractSaved?: (deviceId: string, contract: DeviceContractInfo) => void;
  /** When 連接關係 is expanded — ids for 3D related-device highlight */
  onTopologyRelatedIdsChange?: (ids: string[]) => void;
}

export interface DeviceContractInfo {
  purchaseDate: string | null;
  contractStartDate: string | null;
  contractEndDate: string | null;
  serviceMethod: string | null;
  contractNotes: string | null;
}

export default function DeviceInfoPanel({
  canManageReminder = false, onSourcesChanged,
  connectionsUnavailable = false,
  canManageCables = false,
  readOnly = false,
  selectedDevice,
  language,
  t,
  rooms,
  selectedRoom,
  pinnedKeys,
  vmPinnedKeys,
  onToggleVmPinKey,
  allConnections,
  connectionIndex,
  handleSelectDeviceById,
  onLocateTopologyDevice,
  onPickPairingPeer,
  onPortsVisible,
  expandedVMs,
  setExpandedVMs,
  setShowKeysModal,
  openTrend,
  getStatusColor,
  pairingSource,
  setPairingSource,
  onCreateConnection,
  onDeleteConnection,
  pinnedCableId,
  onPinnedCableChange,
  onNotesSaved,
  onContractSaved,
  previewSection,
  onTopologyRelatedIdsChange,
}: DeviceInfoPanelProps) {
  const selectedDeviceIdRef = useRef(selectedDevice?.id ?? null);
  selectedDeviceIdRef.current = selectedDevice?.id ?? null;
  const { days, remaining } = useContractReminder(selectedDevice?.contractEndDate);
  const [reminderSave, setReminderSave] = useState<'idle' | 'saving' | 'error'>('idle');
  const saveWindow = async (value: number) => {
    setReminderSave('saving');
    try { await setReminderDays(value); setReminderSave('idle'); }
    catch { setReminderSave('error'); }
  };
  const needsReminder = remaining !== null;
  const [contractExpanded, setContractExpanded] = useState(false);
  const [contractDraft, setContractDraft] = useState({
    purchaseDate: '',
    contractStartDate: '',
    contractEndDate: '',
    serviceMethod: '',
    contractNotes: '',
  });
  const [contractStatus, setContractStatus] = useState<'idle' | 'dirty' | 'saving' | 'saved' | 'error'>('idle');
  const [contractError, setContractError] = useState<string | null>(null);
  const [notesDraft, setNotesDraft] = useState('');
  const [notesStatus, setNotesStatus] = useState<'idle' | 'dirty' | 'saving' | 'saved' | 'error'>('idle');
  const [notesError, setNotesError] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedDevice) return;
    setContractDraft({
      purchaseDate: selectedDevice.purchaseDate ?? '',
      contractStartDate: selectedDevice.contractStartDate ?? '',
      contractEndDate: selectedDevice.contractEndDate ?? '',
      serviceMethod: selectedDevice.serviceMethod ?? '',
      contractNotes: selectedDevice.contractNotes ?? '',
    });
    setContractStatus('idle');
    setContractError(null);

  }, [selectedDevice?.id]);

  useEffect(() => { setContractExpanded(needsReminder); }, [selectedDevice?.id]);
  useEffect(() => { if (needsReminder) setContractExpanded(true); }, [needsReminder]);

  useEffect(() => {
    if (!selectedDevice) return;
    if (contractStatus === 'dirty' || contractStatus === 'saving') return;
    setContractDraft({
      purchaseDate: selectedDevice.purchaseDate ?? '',
      contractStartDate: selectedDevice.contractStartDate ?? '',
      contractEndDate: selectedDevice.contractEndDate ?? '',
      serviceMethod: selectedDevice.serviceMethod ?? '',
      contractNotes: selectedDevice.contractNotes ?? '',
    });
  }, [
    selectedDevice?.id,
    selectedDevice?.purchaseDate,
    selectedDevice?.contractStartDate,
    selectedDevice?.contractEndDate,
    selectedDevice?.serviceMethod,
    selectedDevice?.contractNotes,
    contractStatus,
  ]);

  const saveContract = useCallback(async () => {
    if (!selectedDevice) return;
    const requestDeviceId = selectedDevice.id;
    if (
      contractDraft.contractStartDate
      && contractDraft.contractEndDate
      && contractDraft.contractStartDate > contractDraft.contractEndDate
    ) {
      setContractStatus('error');
      setContractError(language === 'zh' ? '合約結束不可早於合約起始' : 'Contract end cannot be before start');
      return;
    }
    setContractStatus('saving');
    setContractError(null);
    const payload: DeviceContractInfo = {
      purchaseDate: contractDraft.purchaseDate || null,
      contractStartDate: contractDraft.contractStartDate || null,
      contractEndDate: contractDraft.contractEndDate || null,
      serviceMethod: contractDraft.serviceMethod.trim() || null,
      contractNotes: contractDraft.contractNotes.trim() || null,
    };
    try {
      const res = await fetch(`/api/devices/${requestDeviceId}/contract`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        credentials: 'include',
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({} as Record<string, string>));
        if (selectedDeviceIdRef.current === requestDeviceId) {
          const error = String(data.error ?? '');
          const message = String(data.message ?? '');
          const normalizedError = error.toLowerCase();
          const normalizedMessage = message.toLowerCase();
          const deviceNotFound = normalizedError.includes('device not found')
            || normalizedMessage.includes('device not found');
          let displayError = error || message || (language === 'zh' ? '儲存失敗' : 'Save failed');
          if (res.status === 404 && deviceNotFound) {
            displayError = language === 'zh'
              ? '找不到此設備（可能是示範資料，尚未寫入資料庫）'
              : 'Device not found (demo layout is not saved to DB)';
          } else if (res.status === 404) {
            displayError = language === 'zh'
              ? '合約 API 不存在，請重建並重啟後端 (npm run build)'
              : 'Contract API missing; rebuild and restart the backend (npm run build)';
          }
          setContractStatus('error');
          setContractError(displayError);
        }
        return;
      }
      const saved = await res.json() as DeviceContractInfo;
      if (selectedDeviceIdRef.current === requestDeviceId) {
        setContractDraft({
          purchaseDate: saved.purchaseDate ?? '',
          contractStartDate: saved.contractStartDate ?? '',
          contractEndDate: saved.contractEndDate ?? '',
          serviceMethod: saved.serviceMethod ?? '',
          contractNotes: saved.contractNotes ?? '',
        });
        setContractStatus('saved');
      }
      onContractSaved?.(requestDeviceId, saved);
    } catch (error: unknown) {
      console.error('Failed to save contract', error);
      if (selectedDeviceIdRef.current === requestDeviceId) {
        setContractStatus('error');
        setContractError(language === 'zh' ? '網路錯誤，無法儲存' : 'Network error');
      }
    }
  }, [selectedDevice, contractDraft, language, onContractSaved]);

  // Sync draft when switching devices (not on every rooms poll of same device)
  useEffect(() => {
    if (!selectedDevice) {
      setNotesDraft('');
      setNotesStatus('idle');
      setNotesError(null);
      return;
    }
    setNotesDraft(selectedDevice.notes ?? '');
    setNotesStatus('idle');
    setNotesError(null);
  }, [selectedDevice?.id]);

  // If parent refreshes notes from server for same device and draft is clean, adopt it
  useEffect(() => {
    if (!selectedDevice) return;
    if (notesStatus === 'dirty' || notesStatus === 'saving') return;
    const server = selectedDevice.notes ?? '';
    if (server !== notesDraft) {
      setNotesDraft(server);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- only react to server notes when clean
  }, [selectedDevice?.id, selectedDevice?.notes]);

  const saveNotes = useCallback(async () => {
    if (!selectedDevice) return;
    if (notesStatus === 'saving') return;
    const requestDeviceId = selectedDevice.id;
    const val = notesDraft;
    const prev = selectedDevice.notes ?? '';
    if (val === prev) {
      setNotesStatus('idle');
      return;
    }
    setNotesStatus('saving');
    setNotesError(null);
    const parseErr = async (res: Response) => {
      const data = await res.json().catch(() => ({} as any));
      // Fastify uses { error, message }; our API uses { error }
      const raw = data.error || data.message || '';
      if (res.status === 404) {
        if (String(raw).toLowerCase().includes('device')) {
          return language === 'zh'
            ? '找不到此設備（可能是示範資料，尚未寫入資料庫）'
            : 'Device not found (demo layout is not saved to DB)';
        }
        return language === 'zh'
          ? '備註 API 不存在，請重建並重啟後端 (npm run build)'
          : 'Notes API missing — rebuild/restart backend';
      }
      if (res.status === 403) {
        return language === 'zh' ? '沒有權限儲存備註' : 'Not allowed to save notes';
      }
      if (res.status === 401) {
        return language === 'zh' ? '請先登入' : 'Please sign in';
      }
      return raw || (language === 'zh' ? '儲存失敗' : 'Save failed');
    };
    try {
      // 1) Dedicated notes route (any logged-in user)
      let res = await fetch(`/api/devices/${requestDeviceId}/notes`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notes: val }),
        credentials: 'include',
      });
      // 2) Fallback: full device PATCH (admin) when old backend has no /notes route
      if (res.status === 404 && selectedDeviceIdRef.current === requestDeviceId) {
        res = await fetch(`/api/devices/${requestDeviceId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ notes: val }),
          credentials: 'include',
        });
      }
      if (!res.ok) {
        const errorMessage = await parseErr(res);
        if (selectedDeviceIdRef.current === requestDeviceId) {
          setNotesStatus('error');
          setNotesError(errorMessage);
        }
        return;
      }
      if (selectedDeviceIdRef.current !== requestDeviceId) return;
      setNotesStatus('saved');
      onNotesSaved?.(requestDeviceId, val);
      window.setTimeout(() => {
        if (selectedDeviceIdRef.current === requestDeviceId) {
          setNotesStatus((s) => (s === 'saved' ? 'idle' : s));
        }
      }, 2000);
    } catch (err) {
      console.error('Failed to save notes', err);
      if (selectedDeviceIdRef.current === requestDeviceId) {
        setNotesStatus('error');
        setNotesError(language === 'zh' ? '網路錯誤，無法儲存' : 'Network error');
      }
    }
  }, [selectedDevice, notesDraft, notesStatus, language, onNotesSaved]);

  const [vmFocus, setVmFocus] = useState<{ id: string }>();
  if (!selectedDevice) return null;
  const zh = language === 'zh';
  const hostIds = splitHostIds(selectedDevice.zabbixHostId);
  const monitored = hostIds.length > 0;
  const duplex = hasDuplexFace(selectedDevice.assetModel);
  const metrics = monitored ? selectedDevice.metrics : null;
  const vms = metrics?.virtualMachines ?? [];
  const primary = metrics?.linkedHosts?.[0];
  const name = primary?.hostName || (hostIds.length === 1
    ? selectedDevice.zabbixHostName : splitHostNames(selectedDevice.zabbixHostName)[0]) || hostIds[0];


  const incident = connectionIndex.forDevice(selectedDevice.id).incident;

  const notesDirty = notesDraft !== (selectedDevice.notes ?? '');

  const pins = pinnedKeys.flatMap(key => metrics?.items?.find(item => item.key === key) ?? []);
  const status = selectedDevice.status || 'UNKNOWN';
  const labels: Record<string, string> = { CRITICAL: '嚴重', WARNING: '警告', OK: '正常', UNKNOWN: '未知' };
  const count = incident.length;
  return (
    <div className={css.panel} onClickCapture={revealOnExpand}>
      <div className={styles.detailsHeader} data-tour="info-header">
        <div>
          <h4 className={styles.deviceName} tabIndex={-1}>{selectedDevice.name}</h4>
          <small>{duplex ? (zh ? '雙聯插座排 · 6 組並排' : 'Outlet bank · 6 pairs') : selectedDevice.assetModel.name}
            {monitored && name && name !== selectedDevice.name && <> · {name}</>}
            {primary?.originalHostName && primary.originalHostName !== name && primary.originalHostName !== selectedDevice.name &&
              <small style={{ display: 'block' }}>{primary.originalHostName}</small>}
          </small>
        </div>
        {monitored && <span className={getStatusBadgeClass(status)}>{zh ? labels[status] ?? status : status}</span>}
      </div>
      {duplex && (connectionsUnavailable
        ? <span role="status">{zh ? '無法確認插座接線' : 'Outlet connections unavailable'}</span>
        : <OutletMap deviceId={selectedDevice.id} zh={zh} wires={incident}
            pinned={pinnedCableId} onPin={onPinnedCableChange} />)}
      {metrics && <div data-tour="info-metrics">
        <Usage onSourcesChanged={onSourcesChanged} key={selectedDevice.id + hostIds[0]} zh={zh} device={selectedDevice.id}
          interfaceAliases={!readOnly} hostId={primary?.hostId || hostIds[0]} hostName={name} metrics={primary?.metrics ?? metrics} />
        {renderUpsMetrics(selectedDevice, t)}
      </div>}
      {metrics && <div data-tour="info-alerts" tabIndex={-1}>
        <AlarmList preview={previewSection === "panelAlerts"} problems={metrics.problems || []} zh={zh}
          vms={new Set(vms.map(vm => vm.hostId))} onOpen={id => setVmFocus({ id })} />
      </div>}
      {pins.length > 0 && <section className={css.pins} aria-label={zh ? '釘選項目' : 'Pinned metrics'}>
        {pins.map(item => {
          const body = <><span>{item.name || item.key}</span><b>{formatMetricDisplay(item.value, item.units)}</b></>;
          return item.numeric && openTrend ? <button key={item.key} type="button" title={zh ? '查看趨勢' : 'View trend'}
            onClick={() => openTrend(item.key)}>{body}</button> : <div key={item.key}>{body}</div>;
        })}
      </section>}
      <DeviceVMList interfaceAliases={!readOnly} onSourcesChanged={onSourcesChanged} device={selectedDevice.id} previewOpen={previewSection === "panelVm" || undefined} virtualMachines={vms} language={language} expandedVMs={expandedVMs}
        setExpandedVMs={setExpandedVMs} getStatusColor={getStatusColor} focus={vmFocus}
        vmPinnedKeys={vmPinnedKeys} onToggleVmPinKey={onToggleVmPinKey} />
      {!!metrics?.items?.length && <button type="button" data-tour="info-items" className={css.items} aria-haspopup="dialog"
        onClick={() => setShowKeysModal(true)}>
        <span>{zh ? '監控項目' : 'Metrics'} <small>{metrics.items.length}</small></span>
        <span>{zh ? '搜尋與釘選' : 'Search & pin'}</span>
      </button>}
      {!connectionsUnavailable && count > 0 && <div data-tour="info-topo">
        <UpstreamTopology defaultExpanded={previewSection === "topo"} deviceId={selectedDevice.id}
          rooms={rooms} connections={allConnections} connectionIndex={connectionIndex} onSelectDeviceId={handleSelectDeviceById}
          onLocateDeviceId={onLocateTopologyDevice} onExpandedRelatedIdsChange={onTopologyRelatedIdsChange} />
      </div>}
      {(count > 0 || canManageCables || pairingSource || connectionsUnavailable) && <details data-tour="info-cabling" className={css.fold} open={pairingSource ? true : undefined}
        onToggle={event => onPortsVisible?.(event.currentTarget.open)}>
        <summary>{zh ? '接線與連接埠' : 'Cables and ports'} <small>{connectionsUnavailable ? '—' : count}</small></summary>
        <DeviceCablingPanel
          canManage={canManageCables}
          selectedDevice={selectedDevice}
          language={language}
          t={t}
          rooms={rooms}
          selectedRoom={selectedRoom}
          connectionIndex={connectionIndex}
          pairingSource={canManageCables ? pairingSource : null}
          setPairingSource={setPairingSource}
          onCreateConnection={onCreateConnection}
          onDeleteConnection={onDeleteConnection}
          onSelectDeviceById={handleSelectDeviceById}
          onPickPairingPeer={onPickPairingPeer}
          pinnedCableId={pinnedCableId}
          onPinnedCableChange={onPinnedCableChange}
        />
      </details>}

      <div className={needsReminder ? [styles.contractSection, styles.contractDue].join(' ') : styles.contractSection} data-tour="info-contract">
        <button
          type="button"
          onClick={() => setContractExpanded((value) => !value)}
          aria-expanded={contractExpanded}
          className={css.disclosure}
        >
          <span>{language === 'zh' ? '合約資訊' : 'Contract information'}</span>
          {remaining !== null && <strong className={styles.contractCountdown}>{language === 'zh'
            ? (remaining < 0 ? `已到期 ${-remaining} 天` : remaining === 0 ? '今天到期' : `剩 ${remaining} 天到期`)
            : (remaining < 0 ? `Expired ${-remaining} days ago` : remaining === 0 ? 'Expires today' : `Expires in ${remaining} days`)}</strong>}
          {remaining === null && (
            <span className={styles.contractSummary}>
              {contractDraft.contractEndDate ? (zh ? '合約到期：' : 'Expires: ') + contractDraft.contractEndDate : (zh ? '未設定' : 'Not set')}
            </span>
          )}
        </button>
        <PanelBody open={contractExpanded}>
          <div className={styles.contractForm}>
            {canManageReminder ? <label className={styles.contractField}>
              {language === 'zh' ? '全站合約提醒天數' : 'Site-wide reminder window'}
              <select value={days} disabled={reminderSave === 'saving'} onChange={e => void saveWindow(Number(e.target.value))}>
                {reminderOptions.map(n => <option key={n} value={n}>{n} {language === 'zh' ? '天' : 'days'}</option>)}
              </select>
              {reminderSave === 'error' && <span role="alert">{language === 'zh' ? '設定儲存失敗，請重試。' : 'Could not save. Please retry.'}</span>}
            </label> : <span className={styles.contractField}>{language === 'zh' ? `全站提前 ${days} 天提醒` : `Site-wide reminder: ${days} days`}</span>}
            {[
              ['purchaseDate', language === 'zh' ? '購買日' : 'Purchase date'],
              ['contractStartDate', language === 'zh' ? '合約起始' : 'Contract start'],
              ['contractEndDate', language === 'zh' ? '合約結束' : 'Contract end'],
            ].map(([key, label]) => (
              <label key={key} className={styles.contractField}>
                {label}
                <input
                  type="date"
                  disabled={readOnly || contractStatus === 'saving'}
                  value={contractDraft[key as keyof typeof contractDraft]}
                  onChange={(event) => {
                    setContractDraft((prev) => ({ ...prev, [key]: event.target.value }));
                    setContractStatus('dirty');
                    setContractError(null);
                  }}
                />
              </label>
            ))}
            <label className={styles.contractField}>
              {language === 'zh' ? '服務方式' : 'Service method'}
              <input
                disabled={readOnly || contractStatus === 'saving'}
                value={contractDraft.serviceMethod}
                onChange={(event) => {
                  setContractDraft((prev) => ({ ...prev, serviceMethod: event.target.value }));
                  setContractStatus('dirty');
                  setContractError(null);
                }}
              />
            </label>
            <label className={styles.contractField}>
              {language === 'zh' ? '合約備註' : 'Contract notes'}
              <textarea
                rows={1}
                disabled={readOnly || contractStatus === 'saving'}
                value={contractDraft.contractNotes}
                onChange={(event) => {
                  setContractDraft((prev) => ({ ...prev, contractNotes: event.target.value }));
                  setContractStatus('dirty');
                  setContractError(null);
                }}
              />
            </label>
            <div className={css.actions}>
              <span style={{ fontSize: '0.65rem', color: contractStatus === 'error' ? 'var(--color-critical)' : 'var(--text-muted)' }}>
                {contractStatus === 'saving'
                  ? (language === 'zh' ? '儲存中…' : 'Saving…')
                  : contractStatus === 'saved'
                    ? (language === 'zh' ? '已儲存' : 'Saved')
                    : contractError ?? ''}
              </span>
              <button
                type="button"
                disabled={contractStatus !== 'dirty' && contractStatus !== 'error'}
                onClick={() => { void saveContract(); }}
              >
                {language === 'zh' ? '儲存合約' : 'Save contract'}
              </button>
            </div>
          </div>
        </PanelBody>
      </div>

      <details className={css.fold} data-tour="info-notes">
        <summary>{zh ? '設備備註' : 'Device notes'}
          {notesDraft && <small>{notesDraft.slice(0, 60)}</small>}
        </summary>
        <textarea className={css.note} aria-label={zh ? '設備備註' : 'Device notes'}
          disabled={readOnly || notesStatus === 'saving'} value={notesDraft} rows={3}
          placeholder={zh ? '可填寫設備說明…（失焦或按儲存）' : 'Optional notes… (blur or Save)'}
          onChange={e => { setNotesDraft(e.target.value); setNotesStatus('dirty'); setNotesError(null); }}
          onBlur={() => { if (notesStatus !== 'saving' && notesDirty) void saveNotes(); }} />
        {!readOnly && <div className={css.actions}>
          <span role="status" data-error={notesStatus === 'error'}>
            {notesStatus === 'saving' ? (zh ? '儲存中…' : 'Saving…')
              : notesStatus === 'saved' ? (zh ? '已儲存' : 'Saved')
              : notesStatus === 'error' ? (notesError || (zh ? '失敗' : 'Error'))
              : notesDirty ? (zh ? '未儲存' : 'Unsaved') : (zh ? '離開欄位自動儲存' : 'Saves when you leave the field')}
          </span>
          <button type="button" disabled={!notesDirty || notesStatus === 'saving'} onClick={() => void saveNotes()}>
            {zh ? '儲存備註' : 'Save notes'}
          </button>
        </div>}
      </details>
    </div>
  );
}

function OutletMap({ deviceId, zh, wires, pinned, onPin }: {
  deviceId: string; zh: boolean; wires: readonly DeviceConnectionRow[]; pinned: string | null; onPin: (id: string | null) => void;
}) {
  const sockets = Array.from({ length: 12 }, (_, i) => {
    const name = 'Outlet ' + (i + 1);
    const wire = wires.find(w => w.id && (w.sourceDeviceId === deviceId && w.sourcePort === name
      || w.targetDeviceId === deviceId && w.targetPort === name));
    const peer = !wire ? '' : deviceId === wire.sourceDeviceId
      ? (wire.targetDevice?.name || wire.targetDeviceId) + ' · ' + wire.targetPort
      : (wire.sourceDevice?.name || wire.sourceDeviceId) + ' · ' + wire.sourcePort;
    return { name, wire, peer };
  });
  const active = sockets.find(s => s.wire && s.wire.id === pinned);
  return <section data-tour="outlet-map">
    <strong>{zh ? '已接線' : 'Connected'} · {sockets.filter(s => s.wire).length}/12</strong>
    <div className={outletStyles.outlets}>
      {socketPairs.map(([left, right], pair) => (
        <div key={left} role="group" aria-label={zh ? '第 ' + (pair + 1) + ' 組' : 'Pair ' + (pair + 1)}>
          {[left, right].map(index => {
            const { name, wire, peer } = sockets[index - 1];
            const label = name + ' · ' + (peer || (zh ? '空孔' : 'Free'));
            return <button type="button" key={name} title={label} aria-label={label} disabled={!wire}
              data-tour="cable-socket" data-wire={wire?.id}
              aria-pressed={!!wire && wire.id === pinned} onClick={() => wire?.id && onPin(wire.id === pinned ? null : wire.id)}>
              {index}
            </button>;
          })}
        </div>
      ))}
    </div>
    {sockets.some(s => s.wire) && <small role="status">{active ? active.name + ' → ' + active.peer
      : zh ? '點綠色孔位可追蹤接線' : 'Select a green socket to trace its cable'}</small>}
  </section>;
}

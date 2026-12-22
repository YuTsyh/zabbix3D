import type { CommonTranslator } from '../../context/LanguageContext';
import { commonText } from '../../i18n/common';
import { monitoringText } from '../../i18n/monitoring';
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
import type { DeviceData } from '../../domain/device';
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
  language: string;
  t: CommonTranslator;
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
      setContractError(monitoringText(language, 'deviceInfoPanel.contractEndCannotBeBeforeStart'));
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
          let displayError = error || message || (monitoringText(language, 'deviceInfoPanel.saveFailed'));
          if (res.status === 404 && deviceNotFound) {
            displayError = monitoringText(language, 'deviceInfoPanel.deviceNotFoundDemoLayoutIsNot');
          } else if (res.status === 404) {
            displayError = monitoringText(language, 'deviceInfoPanel.contractApiMissingRebuildAndRestartThe');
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
        setContractError(monitoringText(language, 'deviceInfoPanel.networkError'));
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
          return monitoringText(language, 'deviceInfoPanel.deviceNotFoundDemoLayoutIsNot');
        }
        return monitoringText(language, 'deviceInfoPanel.notesApiMissingRebuildRestartBackend');
      }
      if (res.status === 403) {
        return monitoringText(language, 'deviceInfoPanel.notAllowedToSaveNotes');
      }
      if (res.status === 401) {
        return monitoringText(language, 'deviceInfoPanel.pleaseSignIn');
      }
      return raw || (monitoringText(language, 'deviceInfoPanel.saveFailed'));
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
        setNotesError(monitoringText(language, 'deviceInfoPanel.networkError'));
      }
    }
  }, [selectedDevice, notesDraft, notesStatus, language, onNotesSaved]);

  const [vmFocus, setVmFocus] = useState<{ id: string }>();
  if (!selectedDevice) return null;
  const lang = language;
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
  const labels: Record<string, string> = { CRITICAL: commonText(lang, 'crit'), WARNING: commonText(lang, 'warn'), OK: commonText(lang, 'ok'), UNKNOWN: commonText(lang, 'unkn') };
  const count = incident.length;
  return (
    <div className={css.panel} onClickCapture={revealOnExpand}>
      <div className={styles.detailsHeader} data-tour="info-header">
        <div>
          <h4 className={styles.deviceName} tabIndex={-1}>{selectedDevice.name}</h4>
          <small>{duplex ? (monitoringText(lang, 'deviceInfoPanel.outletBank6Pairs')) : selectedDevice.assetModel.name}
            {monitored && name && name !== selectedDevice.name && <> · {name}</>}
            {primary?.originalHostName && primary.originalHostName !== name && primary.originalHostName !== selectedDevice.name &&
              <small style={{ display: 'block' }}>{primary.originalHostName}</small>}
          </small>
        </div>
        {monitored && <span className={getStatusBadgeClass(status)}>{lang === 'en' ? status : labels[status] ?? status}</span>}
      </div>
      {duplex && (connectionsUnavailable
        ? <span role="status">{monitoringText(lang, 'deviceInfoPanel.outletConnectionsUnavailable')}</span>
        : <OutletMap deviceId={selectedDevice.id} lang={lang} wires={incident}
            pinned={pinnedCableId} onPin={onPinnedCableChange} />)}
      {metrics && <div data-tour="info-metrics">
        <Usage onSourcesChanged={onSourcesChanged} key={selectedDevice.id + hostIds[0]} lang={lang} device={selectedDevice.id}
          interfaceAliases={!readOnly} hostId={primary?.hostId || hostIds[0]} hostName={name} metrics={primary?.metrics ?? metrics} />
        {renderUpsMetrics(selectedDevice, t)}
      </div>}
      {metrics && <div data-tour="info-alerts" tabIndex={-1}>
        <AlarmList preview={previewSection === "panelAlerts"} problems={metrics.problems || []} lang={lang}
          vms={new Set(vms.map(vm => vm.hostId))} onOpen={id => setVmFocus({ id })} />
      </div>}
      {pins.length > 0 && <section className={css.pins} aria-label={monitoringText(lang, 'deviceInfoPanel.pinnedMetrics')}>
        {pins.map(item => {
          const body = <><span>{item.name || item.key}</span><b>{formatMetricDisplay(item.value, item.units)}</b></>;
          return item.numeric && openTrend ? <button key={item.key} type="button" title={monitoringText(lang, 'deviceInfoPanel.viewTrend')}
            onClick={() => openTrend(item.key)}>{body}</button> : <div key={item.key}>{body}</div>;
        })}
      </section>}
      <DeviceVMList interfaceAliases={!readOnly} onSourcesChanged={onSourcesChanged} device={selectedDevice.id} previewOpen={previewSection === "panelVm" || undefined} virtualMachines={vms} language={language} expandedVMs={expandedVMs}
        setExpandedVMs={setExpandedVMs} getStatusColor={getStatusColor} focus={vmFocus}
        vmPinnedKeys={vmPinnedKeys} onToggleVmPinKey={onToggleVmPinKey} />
      {!!metrics?.items?.length && <button type="button" data-tour="info-items" className={css.items} aria-haspopup="dialog"
        onClick={() => setShowKeysModal(true)}>
        <span>{monitoringText(lang, 'deviceInfoPanel.metrics')} <small>{metrics.items.length}</small></span>
        <span>{monitoringText(lang, 'deviceInfoPanel.searchPin')}</span>
      </button>}
      {!connectionsUnavailable && count > 0 && <div data-tour="info-topo">
        <UpstreamTopology defaultExpanded={previewSection === "topo"} deviceId={selectedDevice.id}
          rooms={rooms} connections={allConnections} connectionIndex={connectionIndex} onSelectDeviceId={handleSelectDeviceById}
          onLocateDeviceId={onLocateTopologyDevice} onExpandedRelatedIdsChange={onTopologyRelatedIdsChange} />
      </div>}
      {(count > 0 || canManageCables || pairingSource || connectionsUnavailable) && <details data-tour="info-cabling" className={css.fold} open={pairingSource ? true : undefined}
        onToggle={event => onPortsVisible?.(event.currentTarget.open)}>
        <summary>{monitoringText(lang, 'deviceInfoPanel.cablesAndPorts')} <small>{connectionsUnavailable ? '—' : count}</small></summary>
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
          <span>{monitoringText(language, 'deviceInfoPanel.contractInformation')}</span>
          {remaining !== null && <strong className={styles.contractCountdown}>{remaining === 0
            ? monitoringText(language, 'contract.today')
            : monitoringText(language, remaining < 0 ? 'contract.expired' : 'contract.upcoming', { count: Math.abs(remaining) })}</strong>}
          {remaining === null && (
            <span className={styles.contractSummary}>
              {contractDraft.contractEndDate ? (monitoringText(lang, 'deviceInfoPanel.expires')) + contractDraft.contractEndDate : (monitoringText(lang, 'deviceInfoPanel.notSet'))}
            </span>
          )}
        </button>
        <PanelBody open={contractExpanded}>
          <div className={styles.contractForm}>
            {canManageReminder ? <label className={styles.contractField}>
              {monitoringText(language, 'deviceInfoPanel.siteWideReminderWindow')}
              <select value={days} disabled={reminderSave === 'saving'} onChange={e => void saveWindow(Number(e.target.value))}>
                {reminderOptions.map(n => <option key={n} value={n}>{n} {monitoringText(language, 'deviceInfoPanel.days')}</option>)}
              </select>
              {reminderSave === 'error' && <span role="alert">{monitoringText(language, 'deviceInfoPanel.couldNotSavePleaseRetry')}</span>}
            </label> : <span className={styles.contractField}>{monitoringText(language, 'deviceInfoPanel.siteReminder', { count: days })}</span>}
            {[
              ['purchaseDate', monitoringText(language, 'deviceInfoPanel.purchaseDate')],
              ['contractStartDate', monitoringText(language, 'deviceInfoPanel.contractStart')],
              ['contractEndDate', monitoringText(language, 'deviceInfoPanel.contractEnd')],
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
              {monitoringText(language, 'deviceInfoPanel.serviceMethod')}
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
              {monitoringText(language, 'deviceInfoPanel.contractNotes')}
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
                  ? (monitoringText(language, 'deviceInfoPanel.saving'))
                  : contractStatus === 'saved'
                    ? (monitoringText(language, 'deviceInfoPanel.saved'))
                    : contractError ?? ''}
              </span>
              <button
                type="button"
                disabled={contractStatus !== 'dirty' && contractStatus !== 'error'}
                onClick={() => { void saveContract(); }}
              >
                {monitoringText(language, 'deviceInfoPanel.saveContract')}
              </button>
            </div>
          </div>
        </PanelBody>
      </div>

      <details className={css.fold} data-tour="info-notes">
        <summary>{monitoringText(lang, 'deviceInfoPanel.deviceNotes')}
          {notesDraft && <small>{notesDraft.slice(0, 60)}</small>}
        </summary>
        <textarea className={css.note} aria-label={monitoringText(lang, 'deviceInfoPanel.deviceNotes')}
          disabled={readOnly || notesStatus === 'saving'} value={notesDraft} rows={3}
          placeholder={monitoringText(lang, 'deviceInfoPanel.optionalNotesBlurOrSave')}
          onChange={e => { setNotesDraft(e.target.value); setNotesStatus('dirty'); setNotesError(null); }}
          onBlur={() => { if (notesStatus !== 'saving' && notesDirty) void saveNotes(); }} />
        {!readOnly && <div className={css.actions}>
          <span role="status" data-error={notesStatus === 'error'}>
            {notesStatus === 'saving' ? (monitoringText(lang, 'deviceInfoPanel.saving'))
              : notesStatus === 'saved' ? (monitoringText(lang, 'deviceInfoPanel.saved'))
              : notesStatus === 'error' ? (notesError || (monitoringText(lang, 'deviceInfoPanel.error')))
              : notesDirty ? (monitoringText(lang, 'deviceInfoPanel.unsaved')) : (monitoringText(lang, 'deviceInfoPanel.savesWhenYouLeaveTheField'))}
          </span>
          <button type="button" disabled={!notesDirty || notesStatus === 'saving'} onClick={() => void saveNotes()}>
            {monitoringText(lang, 'deviceInfoPanel.saveNotes')}
          </button>
        </div>}
      </details>
    </div>
  );
}

function OutletMap({ deviceId, lang, wires, pinned, onPin }: {
  deviceId: string; lang: string; wires: readonly DeviceConnectionRow[]; pinned: string | null; onPin: (id: string | null) => void;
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
    <strong>{monitoringText(lang, 'deviceInfoPanel.connected')} · {sockets.filter(s => s.wire).length}/12</strong>
    <div className={outletStyles.outlets}>
      {socketPairs.map(([left, right], pair) => (
        <div key={left} role="group" aria-label={monitoringText(lang, 'deviceInfoPanel.outletPair', { pair: pair + 1 })}>
          {[left, right].map(index => {
            const { name, wire, peer } = sockets[index - 1];
            const label = name + ' · ' + (peer || (monitoringText(lang, 'deviceInfoPanel.free')));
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
      : monitoringText(lang, 'deviceInfoPanel.selectAGreenSocketToTraceIts')}</small>}
  </section>;
}

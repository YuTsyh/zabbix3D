import { adminShellText } from '../i18n/adminShell';
import { lazy, Suspense, useState, useEffect, useMemo, useRef } from 'react';
import { useLanguage } from '../context/LanguageContext';
import styles from './AdminEditor.module.css';
import { WarningIcon } from './Icons';
import { DEFAULT_PORT_LAYOUT } from '../utils';
import type { AdminEditorProps, AdminTab } from './admin/adminTypes';
import {
  EMPTY_DEVICE_FORM,
  EMPTY_MODEL_FORM,
  EMPTY_RACK_FORM,
  EMPTY_ROOM_FORM,
} from './admin/emptyForms';
import { createAdminEditorHandlers } from './admin/useAdminEditorHandlers';

// Resolve both sidebars from one chunk without suspending the 3D viewport.
const loadPanels = () => import('./admin/panels');
const RoomsLeft = lazy(() => loadPanels().then(m => ({ default: m.RoomsLeft })));
const RoomsRight = lazy(() => loadPanels().then(m => ({ default: m.RoomsRight })));
const RacksLeft = lazy(() => loadPanels().then(m => ({ default: m.RacksLeft })));
const RacksRight = lazy(() => loadPanels().then(m => ({ default: m.RacksRight })));
const DevicesLeft = lazy(() => loadPanels().then(m => ({ default: m.DevicesLeft })));
const DevicesRight = lazy(() => loadPanels().then(m => ({ default: m.DevicesRight })));
const ModelsLeft = lazy(() => loadPanels().then(m => ({ default: m.ModelsLeft })));
const ModelsRight = lazy(() => loadPanels().then(m => ({ default: m.ModelsRight })));
const ZabbixLeft = lazy(() => loadPanels().then(m => ({ default: m.ZabbixLeft })));
const ZabbixRight = lazy(() => loadPanels().then(m => ({ default: m.ZabbixRight })));
const BindHostModal = lazy(() => loadPanels().then(m => ({ default: m.BindHostModal })));
const FocusBreadcrumb = lazy(() => loadPanels().then(m => ({ default: m.FocusBreadcrumb })));


export type { AdminEditorProps } from './admin/adminTypes';

export default function AdminEditor({
  rooms,
  onRefresh,
  selectedDeviceId,
  onSelectDeviceId,
  onSelectRoomId,
  selectedRoomId,
  showAdmin, syncConfigured, onConnection,
  forceTab = null,
  guideRow, previewRack, newRoomRequest,
  children,
  captureDeviceChange,
  pushHistory,
  onUndo,
  onRedo,
  canUndo = false,
  canRedo = false,
  historyBusy = false,
}: AdminEditorProps) {
  const lastSelectedDeviceIdRef = useRef<string | null>(null);
  const editingDeviceIdRef = useRef<string | null>(null);
  /** Placement snapshot at edit-start — reliable A→B rack undo even if rooms tree is stale. */
  const deviceEditSnapshotRef = useRef<any | null>(null);

  const { t, language } = useLanguage();
  const loading = <span role="status">{t('loading')}</span>;
  const [currentTab, setActiveTab] = useState<AdminTab>('rooms');
  useEffect(() => {
    if (newRoomRequest) setActiveTab('rooms');
  }, [newRoomRequest]);
  const activeTab = forceTab ?? currentTab;
  const [assetModels, setAssetModels] = useState<any[]>([]);
  const [zabbixHosts, setZabbixHosts] = useState<any[]>([]);
  const [hostState, setHostState] = useState<'loading' | 'error' | 'ready'>('loading');
  const hostRequest = useRef<AbortController | null>(null);
  const fetchZabbixHosts = async () => {
    hostRequest.current?.abort();
    const controller = new AbortController();
    hostRequest.current = controller;
    setHostState('loading');
    try {
      const res = await fetch('/api/zabbix/hosts', { signal: controller.signal });
      if (!res.ok) throw new Error();
      const { hosts, scope } = await res.json();
      if (!Array.isArray(hosts)) throw new Error();
      if (!controller.signal.aborted) {
        setZabbixHosts(hosts.map((host: object) => ({ ...host, aliasScope: scope })));
        setHostState('ready');
      }
    } catch {
      if (!controller.signal.aborted) setHostState('error');
    }
  };

  const [zabbixSearch, setZabbixSearch] = useState('');
  const [selectedZabbixHostId, setSelectedZabbixHostId] = useState<string | null>(null);
  const [selectedRackId, setSelectedRackId] = useState<string>('');

  // Form states
  const [roomForm, setRoomForm] = useState({ ...EMPTY_ROOM_FORM });
  const [rackForm, setRackForm] = useState({ ...EMPTY_RACK_FORM });
  const [deviceForm, setDeviceForm] = useState({ ...EMPTY_DEVICE_FORM });
  const [modelForm, setModelForm] = useState({ ...EMPTY_MODEL_FORM, portLayout: { ...DEFAULT_PORT_LAYOUT } });
  const [editingDeviceId, setEditingDeviceId] = useState<string | null>(null);
  const [editingRoomId, setEditingRoomId] = useState<string | null>(null);
  const [editingRackId, setEditingRackId] = useState<string | null>(null);
  const [editingModelId, setEditingModelId] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [showBindModal, setShowBindModal] = useState(false);
  const [bindSearch, setBindSearch] = useState('');
  /** Multi-select hostids in bind modal */
  const [bindSelectedIds, setBindSelectedIds] = useState<string[]>([]);

  const freestandingDevices = useMemo(() => {
    return rooms.flatMap((r: any) =>
      (r.devices || []).map((d: any) => ({ ...d, roomName: r.name, roomId: r.id }))
    );
  }, [rooms]);

  editingDeviceIdRef.current = editingDeviceId;

  const {
    resetRoomForm,
    resetRackForm,
    resetDeviceForm,
    resetModelForm,
    fetchAssetModels,
    switchTab,
    handleCreateRoom,
    handleStartEditRoom,
    handleDeleteRoom,
    handleCreateRack,
    handleStartEditRack,
    handleDeleteRack,
    handleCreateDevice,
    handleDragMoveDevice,
    handleStartEdit,
    focusDevice,
    clearDeviceFocus,
    handleDeleteDevice,
    handleStartEditModel,
    handleCreateModel,
    handleDeleteModel,
    handleSyncZabbix,
    handleExportJSON,
    handleImportJSON,
  } = createAdminEditorHandlers({
    language,
    rooms,
    assetModels,
    setAssetModels,
    roomForm,
    setRoomForm,
    rackForm,
    setRackForm,
    deviceForm,
    setDeviceForm,
    modelForm,
    setModelForm,
    selectedRackId,
    setSelectedRackId,
    selectedDeviceId,
    editingRoomId,
    setEditingRoomId,
    editingRackId,
    setEditingRackId,
    editingDeviceId,
    setEditingDeviceId,
    editingModelId,
    setEditingModelId,
    setActiveTab,
    setFormError,
    onRefresh,
    onSelectDeviceId,
    captureDeviceChange,
    pushHistory,
    deviceEditSnapshotRef,
    lastSelectedDeviceIdRef,
  });

  useEffect(() => {
    if (!showAdmin) return;
    if (selectedDeviceId && selectedDeviceId !== lastSelectedDeviceIdRef.current) {
      lastSelectedDeviceIdRef.current = selectedDeviceId;
      let foundDevice: any = null;
      for (const r of rooms) {
        const fd = (r.devices || []).find((d: any) => d.id === selectedDeviceId);
        if (fd) {
          foundDevice = fd;
          break;
        }
        for (const rk of r.racks || []) {
          const rd = (rk.devices || []).find((d: any) => d.id === selectedDeviceId);
          if (rd) {
            foundDevice = rd;
            break;
          }
        }
        if (foundDevice) break;
      }
      if (foundDevice) {
        setActiveTab('devices');
        if (foundDevice.rackId) {
          setSelectedRackId(foundDevice.rackId);
        } else {
          // Freestanding: clear rack filter so floor list is visible
          setSelectedRackId('');
        }
        // Defer so state setters for tab/form apply after render of devices tab
        queueMicrotask(() => {
          handleStartEdit(foundDevice);
          const anchor = document.getElementById('deviceFormAnchor');
          if (anchor) anchor.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
      }
    } else if (!selectedDeviceId) {
      // Clear 3D selection → if form was bound to that device, return to create mode
      const prev = lastSelectedDeviceIdRef.current;
      lastSelectedDeviceIdRef.current = null;
      if (prev && editingDeviceIdRef.current === prev) {
        resetDeviceForm();
      }
    }
  }, [selectedDeviceId, rooms, showAdmin]);

  useEffect(() => {
    if (!showAdmin) {
      setShowBindModal(false);
      lastSelectedDeviceIdRef.current = null;
      return;
    }
    void fetchAssetModels();
    return () => {
      hostRequest.current?.abort();
      setZabbixHosts([]);
      setHostState('loading');
    };
  }, [showAdmin]);

  // The directory can contain thousands of hosts. Other tabs do not need it.
  useEffect(() => {
    if (showAdmin && activeTab === 'zabbix') void fetchZabbixHosts();
  }, [activeTab, showAdmin]);

  const allRacks = useMemo(() => {
    return rooms.flatMap(r => (r.racks || []).map((rack: any) => ({ ...rack, roomName: r.name })));
  }, [rooms]);

  /** Focus device for breadcrumb / context: prefer 3D selection, else form edit id */
  const focusDeviceId = selectedDeviceId || editingDeviceId;

  const editingDeviceObj = useMemo(() => {
    if (!focusDeviceId) return null;
    for (const r of rooms) {
      const floorDev = (r.devices || []).find((d: any) => d.id === focusDeviceId);
      if (floorDev) return { ...floorDev, roomName: r.name, room: r };
      for (const rk of (r.racks || [])) {
        const rackDev = (rk.devices || []).find((d: any) => d.id === focusDeviceId);
        if (rackDev) return { ...rackDev, rack: rk, roomName: r.name, room: r };
      }
    }
    return null;
  }, [rooms, focusDeviceId]);

  // After 3D drag / refresh: keep open device form coords in sync with rooms data
  useEffect(() => {
    if (!editingDeviceId || !editingDeviceObj) return;
    setDeviceForm((prev) => ({
      ...prev,
      x: editingDeviceObj.x != null ? String(editingDeviceObj.x) : prev.x,
      y: editingDeviceObj.y != null ? String(editingDeviceObj.y) : prev.y,
      z: editingDeviceObj.z != null ? String(editingDeviceObj.z) : prev.z,
      uPosition: editingDeviceObj.uPosition != null ? String(editingDeviceObj.uPosition) : prev.uPosition,
      rotation: editingDeviceObj.rotation != null ? String(editingDeviceObj.rotation) : prev.rotation,
    }));
  }, [
    editingDeviceId,
    editingDeviceObj?.x,
    editingDeviceObj?.y,
    editingDeviceObj?.z,
    editingDeviceObj?.uPosition,
    editingDeviceObj?.rotation,
  ]);

  useEffect(() => {
    if (allRacks.length > 0 && !selectedRackId) {
      setSelectedRackId(allRacks[0].id);
    }
  }, [rooms, selectedRackId]);

  useEffect(() => {
    setFormError(null);
  }, [currentTab]);

  const breadcrumbDevice = guideRow
    ? { ...guideRow.device, room: guideRow.room, rack: guideRow.rack }
    : editingDeviceObj;
  const visibleForm = previewRack ? { ...EMPTY_DEVICE_FORM, ...previewRack } : deviceForm;

  const tabs: { key: AdminTab; label: string }[] = [
    { key: 'rooms', label: t('tabRooms') },
    { key: 'racks', label: t('tabRacks') },
    { key: 'devices', label: t('tabDevices') },
    { key: 'models', label: t('tabModels') },
    { key: 'zabbix', label: t('tabZabbix') },
  ];

  // Keep identical tree structure when toggling admin so the 3D Canvas
  // (center child) is never remounted and camera angle is preserved.
  return (
    <div className={styles.adminLayout} data-editing={showAdmin}>
      {/* Left panel (Tabs, lists, select view) */}
      <aside
        className={styles.adminLeftMenu}
        data-tour="admin-left"
        style={{
          pointerEvents: showAdmin ? 'auto' : 'none',
          display: showAdmin ? 'flex' : 'none',
        }}
      >
        <div className={styles.adminHeader}>
          <h2 className={styles.adminTitle}>{adminShellText(language, 'adminEditor.admin')}</h2>
          <div className={styles.history}>
            <button
              className={styles.btnSmall}
              disabled={!canUndo || historyBusy}
              onClick={() => onUndo?.()}
              title={adminShellText(language, 'adminEditor.undoLastChange')}
              type="button"
              data-tour="admin-undo"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5 3 11l6 6M3 11h11a6 6 0 0 1 6 6v2" /></svg>
            </button>
            <button
              className={styles.btnSmall}
              disabled={!canRedo || historyBusy}
              onClick={() => onRedo?.()}
              title={adminShellText(language, 'adminEditor.redo')}
              type="button"
              data-tour="admin-redo"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5 6 6-6 6m6-6H10a6 6 0 0 0-6 6v2" /></svg>
            </button>
            <button type="button" data-tour="admin-export-json" className={styles.btnSmall} onClick={handleExportJSON} title={adminShellText(language, 'adminEditor.exportBackupCablesNotes')}><span aria-hidden="true">↓</span>{adminShellText(language, 'adminEditor.export')}</button>
            <button type="button" data-tour="admin-import-json" className={`${styles.btnSmall} ${styles.btnPrimary}`} onClick={handleImportJSON} title={adminShellText(language, 'adminEditor.importBackupReplaceOrMerge')}><span aria-hidden="true">↑</span>{adminShellText(language, 'adminEditor.import')}</button>
          </div>
        </div>

        <div className={styles.tabBar} lang={language} role="group" aria-label={adminShellText(language, 'adminEditor.adminSections')}>
          {tabs.map(tabItem => (
            <button
              key={tabItem.key}
              type="button"
              data-tour={`admin-tab-${tabItem.key}`}
              className={`${styles.tab} ${activeTab === tabItem.key ? styles.tabActive : ''}`}
              aria-pressed={activeTab === tabItem.key}
              onClick={() => { if (activeTab !== tabItem.key) switchTab(tabItem.key); }}
            >
              {tabItem.label}
            </button>
          ))}
        </div>

        {formError && (
          <div style={{
            background: 'rgba(255, 0, 85, 0.1)',
            border: '1px solid var(--color-critical)',
            borderRadius: '4px',
            color: 'var(--color-critical)',
            fontSize: '0.75rem',
            padding: '10px',
            margin: '12px 0',
            fontFamily: 'var(--font-mono)',
            display: 'flex',
            alignItems: 'center',
            gap: '8px'
          }}>
            <WarningIcon size={14} style={{ color: 'var(--color-critical)' }} />
            <span>{formError}</span>
          </div>
        )}

        <div style={{ flex: 1, overflowY: 'auto' }}>
          <Suspense fallback={loading}>
            {showAdmin && activeTab === 'rooms' && (
              <div data-tour="admin-rooms-list">
                <RoomsLeft
                  rooms={rooms}
                  selectedRoomId={selectedRoomId}
                  editingRoomId={editingRoomId}
                  onSelectRoomId={onSelectRoomId}
                  onStartEditRoom={handleStartEditRoom}
                  onDeleteRoom={handleDeleteRoom}
                  onNew={() => { setActiveTab('rooms'); resetRoomForm(); }}
                />
              </div>
            )}
            {showAdmin && activeTab === 'racks' && (
              <div data-tour="admin-racks-list">
                <RacksLeft
                  allRacks={allRacks}
                  editingRackId={editingRackId}
                  onSelectRack={(rack) => {
                    setSelectedRackId(rack.id);
                    handleStartEditRack(rack);
                  }}
                  onDeleteRack={handleDeleteRack}
                  onNew={() => { setActiveTab('racks'); resetRackForm(); }}
                />
              </div>
            )}
            {showAdmin && activeTab === 'devices' && (
              <div data-tour="admin-devices-list">
                <DevicesLeft
                  deviceForm={visibleForm}
                  setDeviceForm={setDeviceForm}
                  selectedRackId={selectedRackId}
                  allRacks={allRacks}
                  freestandingDevices={freestandingDevices}
                  focusDeviceId={focusDeviceId}
                  onNew={() => {
                    setActiveTab('devices');
                    clearDeviceFocus();
                    setDeviceForm(prev => ({ ...prev, placeMode: prev.placeMode || 'FLOOR' }));
                  }}
                  onFocusDevice={focusDevice}
                  onDeleteDevice={handleDeleteDevice}
                  onDragMoveDevice={handleDragMoveDevice}
                />
              </div>
            )}
            {showAdmin && activeTab === 'models' && (
              <ModelsLeft
                assetModels={assetModels}
                onStartEditModel={handleStartEditModel}
                onDeleteModel={handleDeleteModel}
                onNew={() => { setActiveTab('models'); resetModelForm(); }}
              />
            )}
            {showAdmin && activeTab === 'zabbix' && (
              <div data-tour="admin-zabbix-list">
                <ZabbixLeft rooms={rooms} refresh={onRefresh} hostState={hostState}
                  zabbixHosts={zabbixHosts}
                  zabbixSearch={zabbixSearch}
                  setZabbixSearch={setZabbixSearch}
                  selectedZabbixHostId={selectedZabbixHostId}
                  setSelectedZabbixHostId={setSelectedZabbixHostId}
                />
              </div>
            )}
          </Suspense>
        </div>
      </aside>

      {/* Center 3D Viewport — always the same child index */}
      <div className={styles.adminCenterViewport}>
        {children}
      </div>

      {/* Right Sidebar: Forms for adding/editing */}
      <aside
        className={styles.adminRightForm}
        data-tour="admin-right"
        style={{
          pointerEvents: showAdmin ? 'auto' : 'none',
          display: showAdmin ? 'flex' : 'none',
        }}
      >
        <Suspense fallback={loading}>
          {showAdmin && breadcrumbDevice && (
            <div data-tour="admin-breadcrumb">
              <FocusBreadcrumb
                rooms={rooms}
                assetModels={assetModels}
                editingDeviceObj={breadcrumbDevice}
                onEditRoom={handleStartEditRoom}
                onEditRack={handleStartEditRack}
                onEditDevice={handleStartEdit}
                onEditModel={handleStartEditModel}
                setActiveTab={setActiveTab}
              />
            </div>
          )}
          {showAdmin && activeTab === 'rooms' && (
            <div data-tour="admin-rooms-form">
              <RoomsRight
                roomForm={roomForm}
                setRoomForm={setRoomForm}
                editingRoomId={editingRoomId}
                onCreateRoom={handleCreateRoom}
                onResetRoomForm={resetRoomForm}
              />
            </div>
          )}
          {showAdmin && activeTab === 'racks' && (
            <div data-tour="admin-racks-form">
              <RacksRight
                rooms={rooms}
                rackForm={rackForm}
                setRackForm={setRackForm}
                editingRackId={editingRackId}
                onCreateRack={handleCreateRack}
                onResetRackForm={resetRackForm}
              />
            </div>
          )}
          {showAdmin && activeTab === 'devices' && (
            <div data-tour="admin-devices-form">
              <DevicesRight
                rooms={rooms}
                allRacks={allRacks}
                assetModels={assetModels}
                deviceForm={visibleForm}
                setDeviceForm={setDeviceForm}
                selectedRackId={selectedRackId}
                setSelectedRackId={setSelectedRackId}
                editingDeviceId={editingDeviceId}
                zabbixHosts={zabbixHosts}
                fetchZabbixHosts={fetchZabbixHosts}
                setBindSelectedIds={setBindSelectedIds}
                setBindSearch={setBindSearch}
                setShowBindModal={setShowBindModal}
                onCreateDevice={handleCreateDevice}
                onClearDeviceFocus={clearDeviceFocus}
              />
            </div>
          )}
          {showAdmin && activeTab === 'models' && (
            <ModelsRight
              modelForm={modelForm}
              setModelForm={setModelForm}
              editingModelId={editingModelId}
              onCreateModel={handleCreateModel}
              onResetModelForm={resetModelForm}
            />
          )}
          {showAdmin && activeTab === 'zabbix' && (
            <div data-tour="admin-zabbix-form">
              <ZabbixRight syncConfigured={syncConfigured}
                onConnection={enabled => {
                  setSelectedZabbixHostId(null);
                  setZabbixHosts([]);
                  setZabbixSearch('');
                  onConnection?.(enabled);
                  void fetchZabbixHosts();
                }}
                rooms={rooms}
                zabbixHosts={zabbixHosts}
                selectedZabbixHostId={selectedZabbixHostId}
                onAliasSaved={(id, scope, alias) => {
                  setZabbixHosts(previous => previous.map(host => String(host.hostid) === id && host.aliasScope === scope
                    ? { ...host, alias } : host));
                  onRefresh();
                }}
                onSyncZabbix={handleSyncZabbix}
                onRefreshHosts={fetchZabbixHosts}
              />
            </div>
          )}
        </Suspense>
      </aside>

      {/* Quick Bind Zabbix Host search modal */}
      <Suspense fallback={loading}>
        {showBindModal && (
          <BindHostModal deviceForm={deviceForm} hostState={hostState} retry={fetchZabbixHosts}
            zabbixHosts={zabbixHosts}
            bindSearch={bindSearch}
            setBindSearch={setBindSearch}
            bindSelectedIds={bindSelectedIds}
            setBindSelectedIds={setBindSelectedIds}
            setDeviceForm={setDeviceForm}
            onClose={() => setShowBindModal(false)}
          />
        )}
      </Suspense>
    </div>
  );
}

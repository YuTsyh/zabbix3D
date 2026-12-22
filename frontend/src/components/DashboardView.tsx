import LanguageSwitcher from './LanguageSwitcher';
import { commonText } from '../i18n/common';
import { dashboardText } from '../i18n/dashboard';
import { useMobileRoom, RoomTools, SheetHandle, CameraPad } from './dashboard/MobileRoom';
import { RackInsights } from './dashboard/RackInsights';
import { rackView } from './dashboard/capacity';
import ConnectionMap from './LazyConnectionMap';
import { buildDeviceNameIndex } from '../lib/topology';
import { applyFontScale, readFontScale } from '../lib/preferences';
import { withDeadline } from '../lib/request';
import {ViewTools} from './dashboard/ViewTools';
import {ActiveAlerts,ZabbixWeb,useViewLinks} from './dashboard/viewLinks';
import { useMetricPins, withConfirmedPins, type PinReceipt } from './dashboard/useMetricPins';
import { flushSync } from 'react-dom';
import { PendantLamp } from './PendantLamp';
import OperationsPanel, { DeviceNavigation } from './dashboard/OperationsPanel';
import type { CameraRequest } from './scene/cameraTypes';
import { buildOperations, deviceView, locationLabel, searchOperations, syncClock, taipeiTime, type OperationRow, type QueueFilter } from '../lib/operations';
import { acceptReminderDays, currentReminderRevision, useContractReminder } from '../utils/contractReminder';
import { useState, useEffect, useLayoutEffect, useMemo, useCallback, useRef } from 'react';
import accountCss from './Accounts.module.css';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import styles from './DashboardView.module.css';
import ThreeCanvas, { type CameraViewState } from './ThreeCanvas';
import type { DeviceData, DeviceTransformPatch } from './Device3D';
import { AccountsIcon, AdminIcon, BookIcon, FontScaleIcon, LogoutIcon } from './Icons';
import type { RoomData as Room } from './scene/roomTypes';
import AdminEditor from './AdminEditor';
import DeviceInfoPanel from './dashboard/DeviceInfoPanel';
import DashboardToolbar from './dashboard/DashboardToolbar';
import KeysSearchModal from './dashboard/KeysSearchModal';
import { type PairingSource } from './dashboard/DeviceCablingPanel';
import { LoadErrorBanner, ZabbixSyncBanner } from './DashboardBanners';
import NavigationPractice, { needsPractice, practiceKey } from './guide/NavigationPractice';
import { lazy, Suspense } from 'react';
import SpotlightOverlay from './guide/SpotlightOverlay';
import CableWalkthrough, { type CableStage } from './guide/CableWalkthrough';
import { chooseCableExample, type CableExample } from './guide/cableExample';
import {
  SPOTLIGHT_TOURS,
  hasSpotlightTour,
  tourAdminTab,
  tourNeedsAdmin,
  tourNeedsDevice,
  deviceFace, firstFreeSlot, type SpotlightStep,
  type SpotlightTourId,
} from './guide/spotlightTypes';
import { isPowerOutletPort } from '../lib/cableGeometry';
import { useLayoutHistory } from '../hooks/useLayoutHistory';
import { useDeviceConnections } from '../hooks/useDeviceConnections';
import {
  IN_MEMORY_FALLBACK_ROOM,
  FALLBACK_STATUS_MAP,
} from './dashboard/fallbackRoom';
import { parsePinnedMetricKeys } from '../utils/pinnedMetrics';
import {
  findDeviceInRooms,
  mergeSelectedDeviceFromRooms,
} from '../lib/selectionSync';

const Accounts = lazy(() => import('./Accounts').then(m => ({ default: m.Accounts })));
const UserGuide = lazy(() => import('./UserGuide'));

interface DashboardViewProps {
  user: {
    username: string;
    role: string;
  };
}

export default function DashboardView({ user }: DashboardViewProps) {
  const { logout, expireSession, error: authError } = useAuth();
  const { t, language } = useLanguage();
  const [rooms, setRooms] = useState<Room[]>([]);
  const [selectedRoom, setSelectedRoom] = useState<Room | null>(null);
  const [selectedRackId, setSelectedRackId] = useState<string>();
  const [selectedDevice, setSelectedDevice] = useState<DeviceData | null>(null);
  const [devicesStatus, setDevicesStatus] = useState<Record<string, 'OK' | 'WARNING' | 'CRITICAL' | 'UNKNOWN'>>({});
  const [queueFilter, setQueueFilter] = useState<QueueFilter>('priority');
  const [cameraRequest, setCameraRequest] = useState<CameraRequest>();
  const mobile = useMobileRoom();
  const { reveal, fold } = mobile;
  const sidebar = useRef<HTMLElement>(null);
  const lastOpened = useRef<string | null>(null);
  const queueFocusRequest = useRef<'device' | 'queue' | 'locate' | null>(null);
  const { day, days } = useContractReminder(null);
  const operations = useMemo(() => buildOperations(rooms, day, days, devicesStatus), [rooms, day, days, devicesStatus]);
  const [loading, setLoading] = useState(true);
  const [newRoomRequest, setNewRoomRequest] = useState(0);
  const [accounts, setAccounts] = useState<'manage' | 'personal' | null>(null);
  const [showAdmin, setShowAdmin] = useState(false);
  const adminTransition = useRef<ViewTransition | null>(null);
  const toggleAdmin = () => {
    setSelectedRackId(undefined);
    const toggle = () => setShowAdmin(current => !current);
    if (!document.startViewTransition || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      toggle();
      return;
    }
    adminTransition.current?.skipTransition();
    const root = document.documentElement;
    root.dataset.adminMotion = showAdmin ? 'close' : 'open';
    const transition = document.startViewTransition(() => flushSync(toggle));
    adminTransition.current = transition;
    const finish = () => {
      if (adminTransition.current !== transition) return;
      adminTransition.current = null;
      delete root.dataset.adminMotion;
    };
    transition.finished.then(finish, finish);
  };

  const [isFallback, setIsFallback] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchMapId, setSearchMapId] = useState<string>();
  const searchMapNames = useMemo(() => searchMapId ? buildDeviceNameIndex(rooms) : new Map(), [searchMapId, rooms]);
  const [showPorts, setShowPorts] = useState(false);
  const [expandedVMs, setExpandedVMs] = useState<Record<string, boolean>>({});
  const [showDeviceLabels, setShowDeviceLabels] = useState(true);
  const [pointerDevice, setHoveredDevice] = useState<DeviceData | null>(null);
  const tooltip = useRef<HTMLDivElement>(null);
  const hoverTransform = useRef('');
  const [syncingZabbix, setSyncingZabbix] = useState(false);
  const [historyKey, setHistoryKey] = useState<string>();
  const [showKeysModal, setShowKeysModal] = useState(false);
  const [keysSearchQuery, setKeysSearchQuery] = useState('');

  const [pinnedCableId, setPinnedCableId] = useState<string | null>(null);
  const [pairingSource, setPairingSource] = useState<PairingSource | null>(null);
  const pairingSourceRef = useRef<PairingSource | null>(null);
  pairingSourceRef.current = pairingSource;
  /** Upstream/network peer ids while 連接關係 is expanded */
  const [topologyRelatedIds, setTopologyRelatedIds] = useState<string[]>([]);
  const [practice, setPractice] = useState<{
    initial: CameraViewState | null; full: boolean; inspect?: boolean; deviceId?: string;
  } | null>(null);
  const [firstVisit, setFirstVisit] = useState(() => !/^#(device|host|room)=/.test(location.hash) && needsPractice(user.username));
  const rememberTour = () => {
    setFirstVisit(false);
    try { localStorage.setItem(practiceKey(user.username), 'seen'); } catch { /* Private browsing */ }
  };
  const lessonRow = practice?.deviceId ? operations.byId.get(practice.deviceId) : undefined;
  const [guideLoaded, setGuideLoaded] = useState(false);
  const [showUserGuide, setShowUserGuide] = useState(false);
  const [guide, setGuide] = useState<{
    id: SpotlightTourId; slot?: ReturnType<typeof firstFreeSlot>; index: number; steps: SpotlightStep[]; deviceId?: string; notice?: string;
    camera: CameraViewState | null; scroll: number;
  } | null>(null);
  const tour = guide?.notice ? undefined : guide?.id;
  const stage = guide?.index ?? 0;
  const example = guide?.deviceId ? operations.byId.get(guide.deviceId) : undefined;
  const sceneTour = tour === 'select' || tour === 'hover' || tour === 'drag3d';
  const previewSearch = tour === 'search' && stage < 2;
  const previewKeys = (tour === 'panelKeys' || tour === 'panelPinned') && stage > 0;
  const demoPin = tour === 'panelPinned' && stage === 2 ? example?.device.metrics?.items?.[0]?.key : undefined;
  const previewQueue = tour === 'operations' || tour === 'statusBar';
  const filter = practice?.full ? (practice.inspect ? 'all' : 'priority') : tour === 'operations' ? (stage ? 'all' : 'priority') : tour === 'statusBar' ? 'CRITICAL' : queueFilter;
  const hoveredDevice = tour === 'hover' && stage ? example?.device : pointerDevice;
  // A guided preview never replaces the user's selection, pin, or inspection queue.
  const [cableTour, setCableTour] = useState<{
    sample: CableExample; stage: CableStage; camera: CameraViewState | null; scroll: number;
  } | null>(null);
  const preview = cableTour ? operations.byId.get(cableTour.sample.deviceId) : example;
  const pendingSelection = (tour === 'select' && !stage) || tour === 'hover' || previewSearch;
  const viewDevice = practice?.full ? lessonRow?.device ?? null : previewQueue ? null : pendingSelection ? selectedDevice : preview?.device ?? selectedDevice;
  const viewRoom = lessonRow?.room ?? (previewSearch ? selectedRoom : preview?.room ?? selectedRoom);
  const viewPin = cableTour ? (cableTour.stage === 'trace' ? cableTour.sample.id : null) : pinnedCableId;
  const [fontScale, setFontScale] = useState<1 | 2 | 3>(() => readFontScale());
  const [loadError, setLoadError] = useState<string | null>(null);
  const [zabbixSyncStatus, setZabbixSyncStatus] = useState<{
    sites?: {name:string;url:string}[]; web?: string; configured?: boolean;
    intervalSec?: number;
    clockOffset?: number;
    lastError: string | null;
    lastSuccessAt: string | null;
  } | null>(null);

  const cameraStateRef = useRef<CameraViewState | null>(null);
  useEffect(() => {
    if (!firstVisit || loading || loadError || !selectedRoom || practice || isFallback || showAdmin || showUserGuide) return;
    setFirstVisit(false);
    setPractice({ full: true, initial: cameraStateRef.current });
  }, [firstVisit, loading, loadError, selectedRoom, practice, isFallback, showAdmin, showUserGuide]);
  const roomsRef = useRef(rooms);
  roomsRef.current = rooms;

  /** Ignore stale /status responses when user clicks devices quickly */
  const selectStatusReqRef = useRef(0);
  const selectedDeviceIdRef = useRef<string | null>(null);
  selectedDeviceIdRef.current = selectedDevice?.id ?? null;

  const roomsVersion = useRef<string | null>(null);
  const loadSequence = useRef(0);
  const activeLoad = useRef<AbortController | null>(null);

  const loadInMemoryFallback = useCallback(() => {
    loadSequence.current++;
    activeLoad.current?.abort();
    roomsVersion.current = null;
    setShowAdmin(false);
    setPairingSource(null);
    setSelectedRackId(undefined);
    setSelectedDevice(null);
    setSearchQuery('');
    selectStatusReqRef.current++;
    setRooms([IN_MEMORY_FALLBACK_ROOM]);
    setSelectedRoom(IN_MEMORY_FALLBACK_ROOM);
    setQueueFilter('priority');
    setDevicesStatus(FALLBACK_STATUS_MAP);
    setIsFallback(true);
  }, []);

  const readRooms = useCallback(async (): Promise<'ok' | 'superseded' | 'failed'> => {
    const sequence = ++loadSequence.current;
    activeLoad.current?.abort();
    const controller = new AbortController();
    activeLoad.current = controller;
    try {
      const settingsRevision = currentReminderRevision();
      const version = roomsVersion.current;
      const { roomsRes, assembledRooms } = await withDeadline(async signal => {
        const roomsRes = await fetch('/api/rooms', {
          signal, cache: 'no-store',
          headers: version ? { 'If-None-Match': version } : {}
        });
        const assembledRooms: Room[] | null = roomsRes.ok ? await roomsRes.json() : null;
        return { roomsRes, assembledRooms };
      }, controller);
      if (sequence !== loadSequence.current) return 'superseded';
      if (roomsRes.status === 401) { expireSession(); return 'superseded'; }
      if (roomsRes.status === 304) {
        setLoadError(null);
        return 'ok';
      }
      if (!roomsRes.ok) throw new Error('Failed to fetch rooms');
      if (!Array.isArray(assembledRooms)) throw new Error('Invalid rooms');
      const statusMap: Record<string, 'OK' | 'WARNING' | 'CRITICAL' | 'UNKNOWN'> = {};
      const countDevice = (device: DeviceData) => {
        if (!device?.id || !device.assetModel || typeof device.name !== 'string') throw new Error('Invalid device');
        const status = device.status;
        statusMap[device.id] = status || 'UNKNOWN';
      };
      for (const room of assembledRooms) {
        if (!room?.id || !Array.isArray(room.racks)) throw new Error('Invalid room');
        room.racks.forEach(rack => rack.devices.forEach(countDevice));
        room.devices?.forEach(countDevice);
      }
      acceptReminderDays(Number(roomsRes.headers.get('X-Contract-Reminder-Days')), settingsRevision);
      roomsVersion.current = roomsRes.headers.get('etag');
      setRooms(assembledRooms);
      setDevicesStatus(statusMap);
      setIsFallback(false);
      setLoadError(null);
      return 'ok';
    } catch (err) {
      if (sequence !== loadSequence.current) return 'superseded';
      console.error('Failed to load datacenter dashboard data', err);
      setLoadError(dashboardText(language, 'dashboardView.couldNotRefreshRoomsCheckYourConnection'));
      return 'failed';
    } finally {
      if (sequence === loadSequence.current) {
        activeLoad.current = null;
        setLoading(false);
      }
    }
  }, [language, expireSession]);

  const fetchDashboardData = useCallback(async () => { await readRooms(); }, [readRooms]);
  const layoutHistory = useLayoutHistory(fetchDashboardData);
  const {
    allConnections,
    connectionIndex,
    refreshAllConnections,
    connectionError,
    connectionsReady,
    handleCreateConnection,
    handleDeleteConnection,
  } = useDeviceConnections({
    roomsVersion: rooms,
    deviceName: id => operations.byId.get(id)?.name,
    language,
    pushAction: layoutHistory.pushAction,
    enabled: !isFallback && rooms.length > 0,
  });

  useEffect(() => {
    if (!selectedDevice) setTopologyRelatedIds([]);
  }, [selectedDevice?.id]);

  const refreshPins = async (receipt?: PinReceipt) => {
    const result = await readRooms();
    // A successful write must not appear undone just because the follow-up
    // read failed or another refresh took over. Keep only verified keys.
    if (result !== 'ok' && receipt) {
      const update = (device: DeviceData) => withConfirmedPins(device, receipt);
      setRooms(current => current.map(room => ({
        ...room, devices: room.devices?.map(update),
        racks: room.racks.map(rack => ({ ...rack, devices: rack.devices.map(update) })),
      })));
    }
    if (result === 'failed') throw new Error('Room refresh failed');
  };
  const { pinnedKeys, togglePinKey, vmPinnedKeys, toggleVmPinKey, pinError, clearPinError } =
    useMetricPins(selectedDevice, isFallback, refreshPins, language);

  const [route, setRoute] = useState<{ ids: string[]; contracts: boolean; rackId?: string }>();
  const defaultInspectionRoute = useMemo(() => ({
    ids: operations.lists.all.map(row => row.id), contracts: false,
  }), [operations.lists.all]);
  /**
   * Select immediately from in-memory room data; enrich metrics in background.
   * Previously waited for /status before setState — felt laggy on every click.
   */
  const handleSelectDeviceById = useCallback((deviceId: string, sequence?: typeof route) => {
    const found = operations.byId.get(deviceId);
    if (!found) return;
    reveal();
    const { room: foundRoom, device: foundDev } = found;
    const status =
      foundDev.status
      || devicesStatus[foundDev.id]
      || 'UNKNOWN';

    // Eager ref so in-flight /status and rooms merge race against the *new* id
    const already = selectedDeviceIdRef.current === deviceId;
    selectedDeviceIdRef.current = deviceId;

    // Instant highlight / panel (keep prior metrics if re-selecting same device)
    setSelectedRackId(undefined);
    setRoute(sequence ?? defaultInspectionRoute);
    if (!already) {
      setExpandedVMs({});
      setShowPorts(false);
      setSelectedRoom(foundRoom);
      setSelectedDevice({
        ...foundDev,
        status,
      });
    } else if (selectedRoom?.id !== foundRoom.id) {
      setSelectedRoom(foundRoom);
    }

    if (isFallback) return;
    const reqId = ++selectStatusReqRef.current;
    void fetch(`/api/devices/${foundDev.id}/status`, { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((sRes) => {
        if (selectStatusReqRef.current !== reqId) return;
        if (selectedDeviceIdRef.current !== deviceId) return;
        setSelectedDevice((prev) => {
          if (!prev || prev.id !== deviceId) return prev;
          return {
            ...prev,
            status: sRes.status ?? prev.status,
            metrics: sRes.metrics ?? prev.metrics,
          };
        });
        if (sRes.status) {
          setDevicesStatus((prev) =>
            prev[deviceId] === sRes.status ? prev : { ...prev, [deviceId]: sRes.status }
          );
        }
      })
      .catch(() => {
        /* keep optimistic selection */
      });
  }, [devicesStatus, selectedRoom?.id, isFallback, operations.byId, defaultInspectionRoute, reveal]);

  const [syncComplete, setSyncComplete] = useState(false);
  // Cancel stale status reads when an administrator starts a manual sync.
  const syncPoll = useRef<AbortController | null>(null);
  const manualSync = useRef(false);
  useEffect(() => {
    if (!syncComplete) return;
    const timer = window.setTimeout(() => setSyncComplete(false), 4000);
    return () => window.clearTimeout(timer);
  }, [syncComplete]);

  const handleForceZabbixSync = async () => {
    if (syncingZabbix || isFallback || user.role !== 'ADMIN') return;
    setSyncComplete(false);
    manualSync.current = true;
    syncPoll.current?.abort();
    setSyncingZabbix(true);
    try {
      const res = await fetch('/api/sync/zabbix', { method: 'POST' });
      if (res.status === 401) return expireSession();
      const data = await res.json();
      if (!res.ok || !data.sync?.ok) throw new Error('Sync failed');
      const clockOffset = data.sync.serverTime - Date.now();
      setZabbixSyncStatus(prev => ({ ...prev, clockOffset, lastError: null, lastSuccessAt: data.sync.lastSuccessAt }));
      setSyncComplete(true);
      await fetchDashboardData();
    } catch {
      setZabbixSyncStatus(prev => ({
        ...prev, lastError: 'failed',
        lastSuccessAt: prev?.lastSuccessAt ?? null,
      }));
    } finally {
      manualSync.current = false;
      setSyncingZabbix(false);
    }
  };

  const updateFallbackMetrics = () => {
    setRooms(prevRooms => prevRooms.map(room => ({
      ...room,
      racks: room.racks.map(rack => ({
        ...rack,
        devices: rack.devices.map(device => {
          if (!device.metrics) return device;
          const cpuDelta = Math.floor(Math.random() * 7) - 3;
          const memDelta = Math.floor(Math.random() * 5) - 2;
          const newCpu = Math.max(5, Math.min(100, (device.metrics.cpu || 0) + cpuDelta));
          const newMem = Math.max(10, Math.min(100, (device.metrics.memory || 0) + memDelta));
          return {
            ...device,
            metrics: { ...device.metrics, cpu: newCpu, memory: newMem }
          };
        })
      }))
    })));
  };

  useEffect(() => {
    if (isFallback) {
      const interval = setInterval(updateFallbackMetrics, 10000);
      return () => clearInterval(interval);
    }
    let stopped = false;
    let pending = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      clearTimeout(timer);
      if (document.hidden || pending) return;
      pending = true;
      try { await fetchDashboardData(); }
      finally {
        pending = false;
        if (!stopped && !document.hidden) timer = setTimeout(poll, 10000);
      }
    };
    const cancel = () => {
      loadSequence.current++;
      activeLoad.current?.abort();
      clearTimeout(timer);
    };
    document.addEventListener('visibilitychange', poll);
    window.addEventListener('pagehide', cancel);
    void poll();
    return () => {
      stopped = true;
      cancel();
      window.removeEventListener('pagehide', cancel);
      document.removeEventListener('visibilitychange', poll);
    };
  }, [isFallback, fetchDashboardData]);

  useEffect(() => {
    if (isFallback) return;
    const pollSync = async () => {
      if (document.hidden || manualSync.current) return;
      syncPoll.current?.abort();
      const controller = new AbortController();
      syncPoll.current = controller;
      const { signal } = controller;
      try {
        const res = await fetch('/api/sync/zabbix/status', { signal });
        if (signal.aborted) return;
        if (res.status === 401) return expireSession();
        if (!res.ok) throw new Error('Status unavailable');
        const data = await res.json();
        if (signal.aborted) return;
        setZabbixSyncStatus({
          sites:data.sites, web: data.web, configured: data.configured, intervalSec: data.intervalSec, clockOffset: data.serverTime - Date.now(),
          lastError: data.lastError ?? null,
          lastSuccessAt: data.lastSuccessAt ?? null,
        });
      } catch {
        if (!signal.aborted) setZabbixSyncStatus(prev => ({
          ...prev, lastError: 'unavailable',
          lastSuccessAt: prev?.lastSuccessAt ?? null,
        }));
      }
    };
    void pollSync();
    const interval = setInterval(() => { void pollSync(); }, 30000);
    document.addEventListener('visibilitychange', pollSync);
    return () => {
      document.removeEventListener('visibilitychange', pollSync);
      syncPoll.current?.abort();
      clearInterval(interval);
    };
  }, [expireSession, isFallback]);

  /**
   * When rooms poll refreshes, re-bind room + selected device from the *current*
   * selection id (functional prev), never a closed-over selectedDevice.
   * Otherwise: rooms effect scheduled while Node A selected can run after user clicked
   * Node B and force selection back to Node A (flicker).
   */
  useEffect(() => {
    if (rooms.length > 0) {
      setSelectedRoom((prev) => {
        if (!prev) return rooms[0];
        return rooms.find((r) => r.id === prev.id) || rooms[0];
      });
    }
    if (rooms.length === 0) setSelectedRoom(null);
    setSelectedDevice((prev) =>
      mergeSelectedDeviceFromRooms<DeviceData>(prev, rooms, devicesStatus)
    );
  // devicesStatus intentionally omitted: status enrich is handled by select fetch;
  // rooms payload already carries status when available. Including devicesStatus would
  // re-merge on every status map tick and fight optimistic selection.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rooms]);

  const query = previewSearch ? example?.name ?? '' : searchQuery;
  const filteredDevices = useMemo(() => !query.trim() ? [] : searchOperations(operations.inventory, query, selectedRoom?.id)
    .map(row => ({
      id: row.id, name: row.name, status: row.status, uPosition: row.uPosition,
      rackName: [row.room.name, row.rack?.name ?? (dashboardText(language, 'dashboardView.floor'))].join(' · '),
    })), [operations, query, selectedRoom?.id, language]);

  const searchMapAvailable = !!searchMapId && operations.byId.has(searchMapId)
    && !connectionError && !isFallback;
  useEffect(() => {
    if (searchMapId && !searchMapAvailable) setSearchMapId(undefined);
  }, [searchMapId, searchMapAvailable]);

  const selectedRow = viewDevice ? operations.byId.get(viewDevice.id) : undefined;
  const cableExample = useMemo(() => showUserGuide && connectionsReady && !connectionError
    ? chooseCableExample(operations, allConnections, selectedRoom?.id, selectedDevice?.id, pinnedCableId)
    : null, [showUserGuide, connectionsReady, connectionError, operations, allConnections, selectedRoom?.id, selectedDevice?.id, pinnedCableId]);
  const cableNotice = isFallback ? (dashboardText(language, 'dashboardView.theDemoHasNoCablesSwitchTo'))
    : connectionError ? (dashboardText(language, 'dashboardView.couldNotLoadConnectionsTryAgain'))
    : !connectionsReady ? (dashboardText(language, 'dashboardView.loadingConnections'))
    : !cableExample ? (dashboardText(language, 'dashboardView.noConnectionsAreAvailableWithinOneRoom')) : null;
  // Keep the path stable between refreshes, but always show current device data.
  const visibleRows = useMemo(() => route ? route.ids.flatMap(id => {
    const row = operations.byId.get(id);
    return row && (route.rackId ? row.rack?.id === route.rackId : row.monitored || route.contracts && row.remaining !== null) ? [row] : [];
  }) : operations.lists.all, [route, operations.byId, operations.lists.all]);
  const cursor = selectedRow ? visibleRows.indexOf(selectedRow) : -1;
  const openRow = (row: OperationRow, sequence?: typeof route) => {
    lastOpened.current = row.id;
    handleSelectDeviceById(row.id, sequence);
    setCameraRequest({ roomId: row.room.id, view: deviceView(row) });
    setPinnedCableId(null);
    sidebar.current?.scrollTo({ top: 0 });
  };
  const rackEnabled = !showAdmin && !guide && !practice && !cableTour && !pairingSource;
  const activeRack = rackEnabled && !viewDevice ? viewRoom?.racks.find(r => r.id === selectedRackId) : undefined;
  const locateRack = useCallback((id: string) => {
    const rack = viewRoom?.racks.find(r => r.id === id);
    if (!rack || !viewRoom) return;
    const canvas = document.querySelector('canvas[data-room-scene]');
    const aspect = canvas ? canvas.clientWidth / Math.max(1, canvas.clientHeight) : 1;
    setCameraRequest({ roomId: viewRoom.id, view: rackView(rack, aspect) });
  }, [viewRoom]);
  const inspectRack = useCallback((id: string, locate = false) => {
    if (!rackEnabled || !viewRoom?.racks.some(r => r.id === id)) return;
    selectStatusReqRef.current++;
    setSelectedDevice(null);
    setPinnedCableId(null);
    setRoute(undefined);
    reveal();
    setSelectedRackId(id);
    if (locate) locateRack(id);
  }, [rackEnabled, viewRoom, locateRack, reveal]);
  const [invalidLink,setInvalidLink]=useState(false);
  useViewLinks(rooms,operations,(row,room,view)=>{
    setInvalidLink(false);
    if(row) openRow(row);
    else {
      setSelectedRoom(rooms.find(r=>r.id===room.id)??null);
      setSelectedRackId(undefined);
      setSelectedDevice(null);
      setPinnedCableId(null);
      selectStatusReqRef.current++;
    }
    if(view || !row)setCameraRequest({roomId:room.id,view:view??null});
  },()=>setInvalidLink(true));
  const showQueue = (filter: QueueFilter, restore = false) => {
    setRoute(undefined);
    reveal();
    if (!restore) lastOpened.current = null;
    selectStatusReqRef.current++;
    setPairingSource(null);
    setSelectedRackId(undefined);
    setSelectedDevice(null);
    setPinnedCableId(null);
    setQueueFilter(filter);
    if (selectedRoom) setCameraRequest({ roomId: selectedRoom.id, view: null, frameRacks: mobile.small });
    sidebar.current?.scrollTo({ top: 0 });
    if (restore) queueFocusRequest.current = 'queue';
  };
  useLayoutEffect(() => {
    if ((selectedDevice || activeRack) && sidebar.current) sidebar.current.scrollTop = 0;
    if (activeRack) sidebar.current?.querySelector<HTMLSelectElement>('[data-tour="rack-panel"] select')?.focus({ preventScroll: true });
  }, [selectedDevice?.id, activeRack?.id]);
  useLayoutEffect(() => {
    const root = sidebar.current;
    const requested = queueFocusRequest.current;
    if (!root || !requested) return;
    queueFocusRequest.current = null;
    if (requested === 'device' || requested === 'locate') {
      const target = requested === 'locate' ? root.querySelector<HTMLElement>('[data-tour="info-header"] h4') : null;
      (target ?? root.querySelector<HTMLButtonElement>('[data-tour="ops-back"]'))?.focus({ preventScroll: true });
      return;
    }
    const row = Array.from(root.querySelectorAll<HTMLButtonElement>('button[data-device]'))
      .find(el => el.dataset.device === lastOpened.current);
    const active = root.querySelector<HTMLButtonElement>('[data-tour="ops-filters"] button[aria-pressed="true"]')
      ?? root.querySelector<HTMLButtonElement>('[data-tour="clear-status"]')
      ?? root.querySelector<HTMLButtonElement>('[data-tour="ops-filters"] button');
    const target = row ?? active;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView?.({ block: 'nearest' });
  }, [viewDevice?.id, queueFilter, cameraRequest]);

  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(timer);
  }, []);
  const clock = syncClock(zabbixSyncStatus?.lastSuccessAt, zabbixSyncStatus?.clockOffset, language);
  const lastSync = clock.last;
  const maxAge = Math.max(90, (zabbixSyncStatus?.intervalSec ?? 30) * 3);
  const delayed = !!lastSync && now - Date.parse(lastSync) > maxAge * 1000;
  const stale = !!loadError || !!zabbixSyncStatus?.lastError || delayed;
  const hasSamples = operations.inventory.some(row => row.device.zabbixHostId?.includes('demo:'));
  const snapshot = hasSamples && zabbixSyncStatus?.configured !== true ? (dashboardText(language, 'dashboardView.sampleData'))
    : isFallback ? (dashboardText(language, 'dashboardView.demo'))
    : zabbixSyncStatus?.configured === false ? (dashboardText(language, 'dashboardView.zabbixNotConfigured'))
    : (stale ? (dashboardText(language, 'dashboardView.staleData')) : lastSync ? (dashboardText(language, 'dashboardView.zabbixSync')) : (dashboardText(language, 'dashboardView.syncPending')))
      + (lastSync ? ' · ' + taipeiTime(lastSync) : '');

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'OK': return 'var(--color-ok)';
      case 'WARNING': return 'var(--color-warning)';
      case 'CRITICAL': return 'var(--color-critical)';
      default: return 'var(--color-offline)';
    }
  };

  const handleSelectDeviceFromList = (device: { id: string }) => {
    const row = operations.byId.get(device.id);
    if (row) openRow(row);
  };

  // Pointer coordinates change far more often than the selected device.
  // Move only the tooltip layer without reconciling the whole 3D tree.
  const handleHoverDevice = useCallback((dev: DeviceData | null, x: number, y: number) => {
    if (dev) {
      const left = x > window.innerWidth - 270;
      const above = y > window.innerHeight - 144;
      hoverTransform.current = `translate3d(${x + (left ? -14 : 14)}px, ${y + (above ? -14 : 14)}px, 0) translate(${left ? '-100%' : '0'}, ${above ? '-100%' : '0'})`;
      if (tooltip.current) tooltip.current.style.transform = hoverTransform.current;
    }
    setHoveredDevice(dev);
  }, []);

  const { captureDeviceChange } = layoutHistory;
  const handleDeviceTransform = useCallback(async (
    deviceId: string,
    patch: DeviceTransformPatch
  ) => {
    const found = findDeviceInRooms(roomsRef.current, deviceId);
    if (!found) return;
    const dev = found.device;
    const before: Record<string, unknown> = {};
    if (patch.x !== undefined) before.x = dev.x ?? null;
    if (patch.y !== undefined) before.y = dev.y ?? null;
    if (patch.z !== undefined) before.z = dev.z ?? null;
    if (patch.uPosition !== undefined) before.uPosition = dev.uPosition ?? null;
    const after: Record<string, unknown> = { ...before, ...patch };

    try {
      const res = await fetch(`/api/devices/${deviceId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        console.error('Device transform failed', err);
        return;
      }
      captureDeviceChange(deviceId, before, after);
      await fetchDashboardData();
    } catch (err) {
      console.error('Device transform error', err);
    }
  }, [captureDeviceChange, fetchDashboardData]);

  // Telemetry enriches the details pane, not the scene geometry or cable list.
  const canvasDeviceConnections = viewDevice
    ? connectionIndex.forDevice(viewDevice.id).incident : allConnections;
  const selectFromScene = useCallback((device: DeviceData | null) => {
    if (practice) return;
    if (device) handleSelectDeviceById(device.id);
    else if (!pairingSourceRef.current) {
      fold();
      selectStatusReqRef.current++;
      setSelectedRackId(undefined);
      setSelectedDevice(null);
    }
  }, [practice, handleSelectDeviceById, fold]);

  if (loading) {
    return (
      <div className="loading-screen">
        <div role="status" className="loading-text">{dashboardText(language, 'dashboardView.loadingRooms')}</div>
      </div>
    );
  }

  const isAdmin = user?.role === 'ADMIN' && !isFallback;
  const adminForceTab = tour ? tourAdminTab(tour) : null;
  const adminMode = (tour ? !!adminForceTab : showAdmin) && isAdmin && !cableTour && !practice?.full;
  const phone = mobile.small && !adminMode && !guide && !cableTour && !!viewRoom;
  const compact = phone && !practice;
  const displayPins = example && example.id !== selectedDevice?.id
    ? parsePinnedMetricKeys(example.device.pinnedMetricKeys) : pinnedKeys;

  return (
    <ActiveAlerts.Provider value={operations}>
    <ZabbixWeb.Provider value={zabbixSyncStatus?.web}>
    <div data-dashboard="" data-mobile={phone ? (practice ? 'practice' : mobile.focus ? 'focus' : mobile.menu ? 'tools' : 'room') : undefined}
      data-sheet={compact && !mobile.focus ? mobile.sheet : undefined} className={styles.dashboardContainer} data-cable-step={cableTour?.stage}>
      <header className={styles.dashboardHeader} data-tour="header">
        <div>
          <h2 className={`glow-text-neon ${styles.headerTitle}`}>
            {import.meta.env.VITE_APP_TITLE?.trim() || (dashboardText(language, 'dashboardView.datacenter3dMonitor'))}
          </h2>
          <span className={styles.headerSubtitle}>
            {hasSamples ? (dashboardText(language, 'dashboardView.includesDemoData'))
              : isFallback ? (dashboardText(language, 'dashboardView.demo2'))
              : stale ? (dashboardText(language, 'dashboardView.staleData'))
              : (dashboardText(language, 'dashboardView.connected'))} · <button type="button" className={accountCss.username}
                title={dashboardText(language, 'dashboardView.changePassword')} onClick={() => setAccounts('personal')}>{user.username}</button>
          </span>
        </div>
        <PendantLamp />
        <div className={styles.headerRight} role="group" aria-label={dashboardText(language, 'dashboardView.toolbar')}>
          <button
            type="button"
            data-tour="header-help"
            aria-label={dashboardText(language, 'dashboardView.help')}
            onClick={() => { setGuideLoaded(true); setShowUserGuide(true); }}
            className="btn-cyber"
          >
            <BookIcon size={16} />
            <span>{dashboardText(language, 'dashboardView.help')}</span>
          </button>
          <button
            type="button"
            data-tour="header-font"
            aria-label={t('fontSize')}
            onClick={() => {
              const next = (fontScale === 1 ? 2 : fontScale === 2 ? 3 : 1) as 1 | 2 | 3;
              setFontScale(next);
              applyFontScale(next);
            }}
            className="btn-cyber"
          >
            <FontScaleIcon size={18} active={fontScale} />
          </button>
          <LanguageSwitcher header className="btn-cyber" />
          {isAdmin && showAdmin && <button type="button" className="btn-cyber" data-tour="header-accounts"
            aria-label={dashboardText(language, 'dashboardView.accounts')}
            onClick={() => setAccounts('manage')}>
            <AccountsIcon />
            <span>{dashboardText(language, 'dashboardView.accounts')}</span>
          </button>}
          {isAdmin && (
            <button
              type="button"
              data-tour="admin-toggle"
              onClick={toggleAdmin}
              aria-expanded={showAdmin}
              className="btn-cyber"
              aria-label={showAdmin ? t('exitAdmin') : t('adminControl')}
            >
              <AdminIcon size={16} />
              <span>{showAdmin ? t('exitAdmin') : t('adminControl')}</span>
            </button>
          )}
          <button type="button" onClick={logout} className="btn-cyber" data-tour="header-logout"
            aria-label={dashboardText(language, 'dashboardView.logOut')}>
            <LogoutIcon />
            <span>{dashboardText(language, 'dashboardView.logOut')}</span>
          </button>
        </div>
      </header>
      {accounts && (isAdmin || accounts === 'personal') && (
        <Suspense fallback={<div role="status" className={styles.notice}>{t('loading')}</div>}>
          <Accounts lang={language} username={user.username}
            personal={accounts === 'personal'} close={() => setAccounts(null)} />
        </Suspense>
      )}

      {authError && <div role="alert" className={styles.notice}>
        {authError}
        <button className="btn-cyber" onClick={logout}>{dashboardText(language, 'dashboardBanners.retry')}</button>
      </div>}
      {isFallback && <div className={styles.notice} role="status">
        {dashboardText(language, 'dashboardView.demoDataReadOnly')}
        <button className="btn-cyber" onClick={() => {
          setRooms([]);
          setSelectedRoom(null);
          setSelectedRackId(undefined);
          setSelectedDevice(null);
          setDevicesStatus({});
          setLoading(true);
          setIsFallback(false);
        }}>{dashboardText(language, 'dashboardView.returnToMonitoring')}</button>
      </div>}
      {!loadError && rooms.length === 0 && <div className={styles.notice} role="status">
        {dashboardText(language, 'dashboardView.noRoomsConfigured')}
        {firstVisit && !showAdmin && <>
          <span>{isAdmin ? (dashboardText(language, 'dashboardView.createARoomOrImportHostsIn'))
            : (dashboardText(language, 'dashboardView.askAnAdminToCreateARoom'))}</span>
          <button className="btn-cyber" onClick={rememberTour}>{dashboardText(language, 'dashboardView.skipTour')}</button>
        </>}
        {isAdmin && !showAdmin && <button className="btn-cyber" onClick={() => {
          setNewRoomRequest(n => n + 1);
          setShowAdmin(true);
        }}>{dashboardText(language, 'dashboardView.addRoom')}</button>}
      </div>}
      {pinError && !showKeysModal && !isFallback && <div className={styles.notice} role="alert">
        {pinError}<button className="btn-cyber" onClick={clearPinError}>{dashboardText(language, 'dashboardView.dismiss')}</button>
      </div>}
      {connectionError && !isFallback && !loadError && <div className={styles.notice} role="alert">
        {dashboardText(language, 'dashboardView.couldNotRefreshCables')}
        <button className="btn-cyber" onClick={refreshAllConnections}>{dashboardText(language, 'dashboardBanners.retry')}</button>
      </div>}
      {loadError && (
        <LoadErrorBanner
          message={loadError}
          language={language}
          isAdmin={isAdmin}
          onRetry={() => { setLoadError(null); void fetchDashboardData(); }}
          onLoadDemo={() => { setLoadError(null); loadInMemoryFallback(); setLoading(false); }}
        />
      )}

      {!isFallback && delayed && !zabbixSyncStatus?.lastError && (
        <div className={styles.notice} role="alert">
          {dashboardText(language, 'dashboardView.staleSnapshot', { maxAge })}
        </div>
      )}
      {!isFallback && zabbixSyncStatus?.lastError && (
        <ZabbixSyncBanner
          lastError={zabbixSyncStatus.lastError}
          lastSuccessAt={lastSync ?? null}
          language={language}
          isAdmin={isAdmin}
          syncing={syncingZabbix}
          syncLabel={t('syncZabbix')}
          syncingLabel={t('syncing')}
          onSync={() => { void handleForceZabbixSync(); }}
        />
      )}

      {invalidLink && <div role="status" className={styles.notice}>
        {dashboardText(language, 'dashboardView.roomOrDeviceMissingOrAmbiguous')}
        <button type="button" onClick={()=>setInvalidLink(false)}>×</button>
      </div>}
      <DashboardToolbar
        mobileTools={compact && <RoomTools mobile={mobile} lang={language} />}
        tools={viewRoom && !adminMode && <ViewTools key={viewRoom.id} lang={language} username={user.username}
          admin={isAdmin} rackId={activeRack?.id} onRack={rackEnabled ? id => inspectRack(id, true) : undefined}
          preview={tour==='panelBasic' && stage>=5} sites={zabbixSyncStatus?.sites}
          web={zabbixSyncStatus?.web} row={selectedRow} room={viewRoom} camera={cameraStateRef}
          go={view=>setCameraRequest({roomId:viewRoom.id,view})}/>}
        t={t}
        rooms={rooms}
        selectedRoomId={viewRoom?.id || ''}
        onSelectRoom={(roomId) => {
          const room = rooms.find(r => r.id === roomId);
          if (room) {
            fold();
            // Drop previous room orbit pivot so left-drag re-centers on the new room
            setCameraRequest(undefined);
            cameraStateRef.current = null;
            selectStatusReqRef.current += 1;
            setPairingSource(null);
            setSelectedRoom(room);
            setSelectedRackId(undefined);
            setSelectedDevice(null);
          }
        }}
        showDeviceLabels={showDeviceLabels}
        onToggleLabels={setShowDeviceLabels}
        canSync={isAdmin} syncConfigured={zabbixSyncStatus?.configured}
        syncComplete={syncComplete && !zabbixSyncStatus?.lastError}
        language={language}
        syncingZabbix={syncingZabbix}
        onSyncZabbix={() => { void handleForceZabbixSync(); }}
        searchQuery={query} previewSearch={previewSearch}
        onSearchChange={setSearchQuery}
        filteredDevices={filteredDevices}
        onSelectDeviceFromList={device => {
          if (compact) {
            mobile.setSheet('half');
            if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
          }
          handleSelectDeviceFromList(device);
        }}
        hasTopology={adminMode || tour || practice || isFallback || !connectionsReady || connectionError
          ? undefined : id => connectionIndex.forDevice(id).incident.length > 0}
        onOpenTopology={setSearchMapId}
        getStatusColor={getStatusColor}
        overview={operations.counts}
        activeStatus={viewDevice || activeRack ? undefined : filter}
        onFilterStatus={adminMode ? undefined : showQueue}
      />

      <div className={styles.dashboardBody} data-room-body="">
        {!adminMode && (
          <div className={styles.sheet}>
            {compact && !mobile.focus && <SheetHandle mobile={mobile} lang={language}
              name={viewDevice?.name || activeRack?.name}
              context={selectedRow ? locationLabel(selectedRow, language) : activeRack ? viewRoom?.name : undefined} counts={operations.counts} />}
          <aside id="room-details" inert={compact && mobile.sheet === 'peek'} ref={sidebar} className={`${styles.sidebar} ${styles.sidebarNormal}`} data-tour="info-panel">
            {activeRack && viewRoom && <RackInsights key={activeRack.id} lang={language}
              rack={activeRack} racks={viewRoom.racks} operations={operations} days={days}
              wires={connectionsReady && !connectionError ? allConnections : undefined}
              onRack={id => inspectRack(id, true)} onLocate={() => { if (compact) fold(); locateRack(activeRack.id); }}
              onBack={() => showQueue(queueFilter, true)}
              onOpen={(row, ids) => {
                queueFocusRequest.current = 'device';
                openRow(row, { ids, contracts: true, rackId: activeRack.id });
              }} />}
            {!viewDevice && !activeRack && rooms.length > 0 && (
              <OperationsPanel lang={language} data={operations} filter={filter} days={days}
                onReorder={isAdmin ? fetchDashboardData : undefined}
                onOpen={row => {
                  if (practice?.full) {
                    setPractice({ ...practice, deviceId: row.id });
                    setCameraRequest({ roomId: row.room.id, view: deviceView(row) });
                    return;
                  }
                  if (!tour) queueFocusRequest.current = 'device';
                  openRow(row, { ids: operations.lists[queueFilter].map(r => r.id),
                    contracts: queueFilter === 'contracts' || queueFilter === 'priority' });
                }} onFilter={practice?.full ? () => setPractice({ ...practice, inspect: true }) : setQueueFilter} snapshot={snapshot} clock={clock} stale={stale} demo={isFallback} />
            )}
            {selectedRow && <DeviceNavigation row={selectedRow} lang={language}
              backToRack={rackEnabled && route?.rackId === selectedRow.rack?.id && !!route?.rackId}
              onBack={() => {
                if (practice?.full) setPractice({ ...practice, deviceId: undefined, inspect: false });
                else if (rackEnabled && route?.rackId && route.rackId === selectedRow.rack?.id) inspectRack(route.rackId, true);
                else showQueue(queueFilter, true);
              }}
              onLocate={() => {
                if (compact) fold();
                setCameraRequest({ roomId: selectedRow.room.id, view: deviceView(selectedRow) });
              }}
              onHome={() => {
                if (compact) fold();
                setCameraRequest({ roomId: selectedRow.room.id, view: null });
              }}
              cycle={cursor >= 0 && visibleRows.length > 1 && !pairingSource ? {
                index: cursor, total: visibleRows.length,
                move: step => openRow(visibleRows[(cursor + step + visibleRows.length) % visibleRows.length],
                  route ?? { ids: visibleRows.map(r => r.id), contracts: false }),
              } : undefined}
            />}
            {viewDevice && <DeviceInfoPanel key={viewDevice.id} previewSection={stage > 0 || tour === 'panelAlerts' ? tour : undefined}
              connectionsUnavailable={connectionError || !connectionsReady}
              canManageReminder={isAdmin} onSourcesChanged={isAdmin && !tour && !practice?.full ? fetchDashboardData : undefined}
              readOnly={isFallback}
              canManageCables={isAdmin && connectionsReady && !connectionError}
              selectedDevice={viewDevice}
              language={language}
              t={t}
              rooms={rooms}
              selectedRoom={viewRoom}
              pinnedKeys={displayPins}
              vmPinnedKeys={vmPinnedKeys}
              onToggleVmPinKey={toggleVmPinKey}
              allConnections={allConnections}
              connectionIndex={connectionIndex}
              handleSelectDeviceById={id => {
                const row = operations.byId.get(id);
                if (row) openRow(row);
              }}
              onLocateTopologyDevice={id => {
                const row = operations.byId.get(id);
                if (!row) return;
                if (id !== viewDevice.id) queueFocusRequest.current = 'locate';
                openRow(row);
              }}
              onPickPairingPeer={handleSelectDeviceById}
              onPortsVisible={cableTour || guide ? undefined : setShowPorts}
              expandedVMs={tour === 'panelVm' && stage === 3
                ? { [viewDevice.metrics?.virtualMachines?.[0]?.hostId ?? '']: true } : expandedVMs}
              setExpandedVMs={setExpandedVMs}
              setShowKeysModal={setShowKeysModal}
              openTrend={key => { setHistoryKey(key); setShowKeysModal(true); }}
              getStatusColor={getStatusColor}
              pairingSource={cableTour ? null : pairingSource}
              setPairingSource={setPairingSource}
              onCreateConnection={handleCreateConnection}
              onDeleteConnection={handleDeleteConnection}
              pinnedCableId={viewPin}
              onPinnedCableChange={practice || cableTour ? () => {} : setPinnedCableId}
              onNotesSaved={(deviceId, notes) => {
                // Update selection + rooms cache immediately so refresh does not wipe typing state
                setSelectedDevice((prev) =>
                  prev && prev.id === deviceId ? { ...prev, notes } : prev
                );
                setRooms((prev) =>
                  prev.map((room) => ({
                    ...room,
                    devices: (room.devices || []).map((d: any) =>
                      d.id === deviceId ? { ...d, notes } : d
                    ),
                    racks: (room.racks || []).map((rk: any) => ({
                      ...rk,
                      devices: (rk.devices || []).map((d: any) =>
                        d.id === deviceId ? { ...d, notes } : d
                      ),
                    })),
                  }))
                );
              }}
              onContractSaved={(deviceId, contract) => {
                setSelectedDevice((prev) =>
                  prev && prev.id === deviceId ? { ...prev, ...contract } : prev
                );
                setRooms((prev) =>
                  prev.map((room) => ({
                    ...room,
                    devices: (room.devices || []).map((d: any) =>
                      d.id === deviceId ? { ...d, ...contract } : d
                    ),
                    racks: (room.racks || []).map((rk: any) => ({
                      ...rk,
                      devices: (rk.devices || []).map((d: any) =>
                        d.id === deviceId ? { ...d, ...contract } : d
                      ),
                    })),
                  }))
                );
              }}
              onTopologyRelatedIdsChange={setTopologyRelatedIds}
            />}
          </aside>
          </div>
        )}

        <AdminEditor
          rooms={rooms}
          onRefresh={fetchDashboardData}
          selectedDeviceId={selectedDevice?.id}
          selectedRoomId={selectedRoom?.id}
          onSelectRoomId={(roomId) => {
            const room = rooms.find(r => r.id === roomId);
            if (room) {
              setCameraRequest(undefined);
              cameraStateRef.current = null;
              selectStatusReqRef.current += 1;
              setSelectedRoom(room);
              setSelectedRackId(undefined);
              setSelectedDevice(null);
            }
          }}
          onSelectDeviceId={(id) => {
            if (!id) {
              selectStatusReqRef.current += 1;
              setSelectedRackId(undefined);
              setSelectedDevice(null);
              return;
            }
            handleSelectDeviceById(id);
          }}
          showAdmin={adminMode} syncConfigured={zabbixSyncStatus?.configured}
          onConnection={configured => {
            syncPoll.current?.abort();
            setZabbixSyncStatus({ configured, lastSuccessAt: null, lastError: null });
          }}
          forceTab={adminForceTab} newRoomRequest={newRoomRequest}
          guideRow={tour === 'context' ? example : undefined}
          previewRack={guide?.slot && { rackId: guide.slot.rackId, uPosition: stage === 2 ? String(guide.slot.u) : '' }}
          captureDeviceChange={layoutHistory.captureDeviceChange}
          pushHistory={layoutHistory.pushAction}
          onUndo={layoutHistory.undo}
          onRedo={layoutHistory.redo}
          canUndo={layoutHistory.canUndo}
          canRedo={layoutHistory.canRedo}
          historyBusy={layoutHistory.busy}
        >
          <section className={styles.viewport} inert={compact && !mobile.focus && mobile.sheet === 'full'} style={{ position: 'relative' }} data-tour="viewport">
            {viewRoom && (
              <ThreeCanvas
                room={viewRoom}
                selectedDevice={selectedRow?.device ?? viewDevice}
                onSelectDevice={selectFromScene}
                selectedRackId={activeRack?.id}
                onSelectRack={rackEnabled ? inspectRack : undefined}
                devicesStatus={devicesStatus}
                showLabel={showDeviceLabels}
                onHoverDevice={handleHoverDevice}
                deviceConnections={canvasDeviceConnections}
                allConnections={allConnections}
                cameraStateRef={cameraStateRef}
                cameraRequest={cameraRequest}
                touchPan={phone ? mobile.pan : undefined}
                guideTarget={sceneTour && example && stage === (tour === 'drag3d' ? 1 : 0) ? deviceFace(example) : undefined}
                guideWireId={cableTour && (cableTour.stage === 'trace' || cableTour.stage === 'compare')
                  ? cableTour.sample.id : undefined}
                allowManipulate={adminMode && !guide && !practice}
                snackRefresh={adminMode && !guide && !practice && !isFallback ? fetchDashboardData : undefined}
                pinnedCableId={viewPin}
                onPinnedCableChange={practice || cableTour ? () => {} : setPinnedCableId}
                onDeviceTransform={handleDeviceTransform}
                extraRelatedDeviceIds={topologyRelatedIds}
                showPorts={!cableTour && (showPorts || !!pairingSource || adminMode)}
                pairingActive={!cableTour && !!pairingSource}
              />
            )}

            {phone && viewRoom && <CameraPad mobile={mobile} lang={language}
              zoom={zoom => setCameraRequest({roomId: viewRoom.id, view: null, zoom})}
              fit={() => setCameraRequest({roomId: viewRoom.id, view: null, frameRacks: true})} />}
            {/* Float over canvas — does not push toolbar/body layout */}
            {pairingSource && !adminMode && !cableTour && !practice && (
              <div className={styles.pairingOverlay} data-tour="pairing-banner" role="status">
                <div>
                  <strong className={styles.pairingOverlayTitle}>
                    {dashboardText(language, 'dashboardView.connectMode')}
                  </strong>
                  <span className={styles.pairingOverlayMeta}>
                    {pairingSource.deviceName} · {pairingSource.port}
                  </span>
                  <div className={styles.pairingOverlayHint}>
                    {dashboardText(language, 'dashboardView.pickTheOtherDeviceIn3dOr')}
                  </div>
                </div>
                <button
                  type="button"
                  className={`btn-cyber ${styles.pairingOverlayCancel}`}
                  onClick={() => setPairingSource(null)}
                >
                  {commonText(language, 'cancel')}
                </button>
              </div>
            )}

            {practice && selectedRoom && <NavigationPractice mobile={phone} lang={language} initial={practice.initial} camera={cameraStateRef} full={practice.full} hasDevices={operations.lists.all.length > 0}
              preview={view => setCameraRequest({ roomId: selectedRoom.id, view })}
              close={() => {
                if (practice.full) rememberTour();
                setCameraRequest({ roomId: selectedRoom.id, view: practice.initial, frameRacks: phone && !practice.initial });
                mobile.setPan(false);
                setPractice(null);
                requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-tour="header-help"]')?.focus({ preventScroll: true }));
              }} />}
            {!practice && (!phone || tour === 'hover') && hoveredDevice && (
              <div ref={tour === 'hover' ? null : tooltip} data-tour="hover-info" style={{
                position: tour === 'hover' ? 'absolute' : 'fixed',
                left: tour === 'hover' ? '50%' : 0,
                top: tour === 'hover' ? '50%' : 0,
                transform: tour === 'hover' ? 'translate(-50%, -50%)' : hoverTransform.current,
                maxWidth: 'min(250px, 44vw)', overflowWrap: 'anywhere',
                background: 'var(--surface-card)',
                border: '1px solid var(--border-glass)',
                borderRadius: '6px',
                padding: '10px 14px',
                pointerEvents: 'none',
                zIndex: 1000,
                boxShadow: '0 8px 30px rgba(0,0,0,0.6)',
                fontFamily: 'var(--font-mono)',
                display: 'flex',
                flexDirection: 'column',
                gap: '4px'
              }}>
                <div style={{ fontSize: '0.8rem', fontWeight: 'bold', color: 'var(--text-primary)', borderBottom: '1px solid var(--border-glass)', paddingBottom: '4px' }}>
                  {hoveredDevice.name}
                </div>
                <div style={{ fontSize: '0.65rem', color: 'var(--text-secondary)' }}>
                  {dashboardText(language, 'dashboardView.model')} · {hoveredDevice.assetModel.name} ({hoveredDevice.assetModel.heightU}U)
                </div>
                <div style={{ fontSize: '0.65rem', color: 'var(--text-secondary)' }}>
                  {hoveredDevice.uPosition ? 'U' + hoveredDevice.uPosition : dashboardText(language, 'dashboardView.floorDevice')}
                </div>
                <div style={{ fontSize: '0.65rem', color: getStatusColor(devicesStatus[hoveredDevice.id] || 'UNKNOWN'), fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '4px', marginTop: '2px' }}>
                  ● {devicesStatus[hoveredDevice.id] || 'UNKNOWN'}
                </div>
              </div>
            )}
          </section>
        </AdminEditor>
      </div>

      {searchMapId && searchMapAvailable &&
        <ConnectionMap lang={language} id={searchMapId} index={searchMapNames} cables={allConnections}
          connectionIndex={connectionIndex} close={() => setSearchMapId(undefined)} locate={id => {
            setSearchQuery('');
            const row = operations.byId.get(id);
            if (!row) return;
            queueFocusRequest.current = 'locate';
            openRow(row);
          }} />}

      {/* Keys modal at dashboard root so fixed overlay is not clipped by sidebar */}
      {(showKeysModal || previewKeys) && viewDevice?.metrics?.items && (
        <KeysSearchModal initialKey={previewKeys ? undefined : historyKey}
          selectedDevice={viewDevice}
          language={language}
          t={t}
          keysSearchQuery={keysSearchQuery}
          setKeysSearchQuery={setKeysSearchQuery}
          pinnedKeys={demoPin ? [...new Set([...displayPins, demoPin])] : displayPins}
          togglePinKey={previewKeys ? () => {} : togglePinKey}
          pinError={previewKeys ? undefined : pinError}
          onClose={() => {
            setShowKeysModal(false);
            setHistoryKey(undefined);
            setKeysSearchQuery('');
          }}
        />
      )}

      {guideLoaded && <Suspense fallback={<div role="status" className={styles.notice}>{dashboardText(language, 'dashboardView.loadingHelp')}</div>}>
      <UserGuide
        open={showUserGuide}
        onClose={() => setShowUserGuide(false)}
        canEdit={isAdmin}
        cableNotice={cableNotice}
        retryCables={connectionError && !isFallback ? refreshAllConnections : undefined}
        onStartSpotlightTour={(tourId, replay) => {
          if (!hasSpotlightTour(tourId)) return;
          if (tourNeedsAdmin(tourId) && !isAdmin) return;

          setShowUserGuide(false);

          if (tourId === 'nav3d' || tourId === 'overview' && replay) {
            if (selectedRoom && cameraStateRef.current) {
              mobile.setPan(false);
              setPractice({ initial: cameraStateRef.current, full: !!replay });
              setHoveredDevice(null);
            } else setGuide({ id: tourId, index: 0, steps: [], camera: null, scroll: 0,
              notice: dashboardText(language, 'dashboardView.openARoomBeforePracticing') });
            return;
          }
          if (tourId === 'cable3d') {
            if (!cableExample) return;
            const row = operations.byId.get(cableExample.deviceId)!;
            setCableTour({ sample: cableExample, stage: 'device', camera: cameraStateRef.current,
              scroll: sidebar.current?.scrollTop ?? 0 });
            setCameraRequest({ roomId: row.room.id, view: deviceView(row) });
            setHoveredDevice(null);
            return;
          }
          const steps = SPOTLIGHT_TOURS[tourId]?.slice();
          if (!steps) return;
          const { inventory, lists } = operations;
          let row: OperationRow | undefined;
          let notice: string | undefined;
          if (tourNeedsDevice(tourId)) {
            row = (selectedDevice && operations.byId.get(selectedDevice.id))
              ?? lists.all.find(r => r.room.id === selectedRoom?.id) ?? lists.all[0] ?? inventory[0];
            if (tourId === 'panelVm') {
              row = lists.all.find(r => r.device.metrics?.virtualMachines?.length);
              if (!row) notice = dashboardText(language, 'dashboardView.noHostReportsVmsYetTryAgain');
            } else if (tourId === 'panelAlerts') {
              row = lists.all.find(r => r.device.metrics?.problems?.some(p => p.severity >= 2))
                ?? lists.all.find(r => r.device.metrics?.problems?.length);
              if (!row) notice = dashboardText(language, 'dashboardView.noActiveEventsSeverityFiltersAppearWhen');
            } else if (['panelKeys', 'panelPinned', 'panelTelemetry'].includes(tourId)) {
              row = lists.all.find(({ device }) => {
                if (tourId !== 'panelTelemetry') return !!device.metrics?.items?.length;
                const m = device.metrics?.linkedHosts?.[0]?.metrics ?? device.metrics;
                return m && ([m.cpu, m.memory, m.disk].some(v => v != null) ||
                  (m.netIn != null && m.netInUnits) || (m.netOut != null && m.netOutUnits));
              });
              if (!row) notice = dashboardText(language, 'dashboardView.noMetricsAvailableCheckHostLinksAnd');
            } else if (tourId === 'cabling' || tourId === 'topo') {
              const wire = cableExample;
              row = wire ? operations.byId.get(isPowerOutletPort(wire.port) ? wire.peerId : wire.deviceId) : undefined;
              if (!row) notice = cableNotice || undefined;
            }
            if (!row) notice ??= dashboardText(language, 'dashboardView.addADeviceToStartThePreview');
          }
          if (tourId === 'panelBasic' && !row?.room.racks.length) steps.pop();
          if (tourId === 'operations') {
            if (isFallback) steps.pop();
            if (!lists.all.length) steps.splice(2, 1);
          }
          if ((tourId === 'operations' || tourId === 'statusBar') && !rooms.length)
            notice = dashboardText(language, 'dashboardView.addARoomToViewTheQueue');
          const slot = tourId === 'elevation' ? firstFreeSlot(rooms.flatMap(r => r.racks)) : undefined;
          if (tourId === 'elevation' && !slot && rooms.some(r => r.racks.length))
            notice = dashboardText(language, 'dashboardView.noFreeRackSlotsCheckAvailableCapacity');
          if (tourId === 'elevation' && !rooms.some(r => r.racks.length))
            notice = dashboardText(language, 'dashboardView.addARackToInspectSlots');
          setGuide({ id: tourId, steps, slot, index: 0, deviceId: row?.id, notice,
            camera: cameraStateRef.current, scroll: sidebar.current?.scrollTop ?? 0 });
          setHoveredDevice(null);
          if (row && tourId !== 'search') setCameraRequest({ roomId: row.room.id, view: deviceView(row) });
        }}
      />
      </Suspense>}

      {cableTour && (
        <CableWalkthrough lang={language} sample={cableTour.sample} stage={cableTour.stage}
          device={preview?.name ?? ''} room={preview?.room.name ?? ''}
          peer={operations.byId.get(cableTour.sample.peerId)?.name ?? ''}
          available={!!preview && !connectionError && operations.byId.get(cableTour.sample.peerId)?.room.id === preview.room.id
            && canvasDeviceConnections.some(w => w.id === cableTour.sample.id)}
          onStage={stage => setCableTour({ ...cableTour, stage })}
          onClose={() => {
            setCableTour(null);
            if (selectedRoom) setCameraRequest({ roomId: selectedRoom.id, view: cableTour.camera });
            requestAnimationFrame(() => { if (sidebar.current) sidebar.current.scrollTop = cableTour.scroll; });
          }} />
      )}
      {guide && <SpotlightOverlay key={previewKeys ? 'metrics' : 'dashboard'} steps={guide.steps} index={guide.index}
        notice={guide.notice}
        onStep={index => {
          setGuide({ ...guide, index });
          if (tour === 'search' && example) {
            setCameraRequest({ roomId: example.room.id, view: index === 2 ? deviceView(example) : guide.camera });
          }
          if (tour === 'panelBasic' && example) {
            setCameraRequest({ roomId: example.room.id, view: index === 3 ? null : deviceView(example) });
          }
        }}
        onClose={() => {
          setGuide(null);
          if (guide.deviceId && selectedRoom) setCameraRequest({ roomId: selectedRoom.id, view: guide.camera });
          requestAnimationFrame(() => {
            if (sidebar.current) sidebar.current.scrollTop = guide.scroll;
            document.querySelector<HTMLElement>('[data-tour="header-help"]')?.focus({ preventScroll: true });
          });
        }} />}
    </div>
    </ZabbixWeb.Provider>
    </ActiveAlerts.Provider>
  );
}

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { assembleInventory, type LayoutCache } from '../api/inventory';
import { withDeadline } from '../lib/request';
import { whileVisible } from '../lib/visibleRead';
import { acceptReminderDays, currentReminderRevision } from '../utils/contractReminder';
import { dashboardText } from '../i18n/dashboard';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import type { DeviceData } from '../domain/device';
import type { RoomData as Room } from '../components/scene/roomTypes';
import { FALLBACK_STATUS_MAP, IN_MEMORY_FALLBACK_ROOM } from '../components/dashboard/fallbackRoom';

export function useInventory(selectedDeviceIdRef: RefObject<string | null>) {
  const { language } = useLanguage();
  const { expireSession } = useAuth();
  const [rooms, setRooms] = useState<Room[]>([]);
  const [devicesStatus, setDevicesStatus] = useState<Record<string, 'OK' | 'WARNING' | 'CRITICAL' | 'UNKNOWN'>>({});
  const [loading, setLoading] = useState(true);
  const [isFallback, setIsFallback] = useState(false);
  const [workspace, setWorkspace] = useState<string>();
  const [wiringVersion, setWiringVersion] = useState<string>();
  const [checkedAt, setCheckedAt] = useState(Date.now);
  const [failed, setFailed] = useState(false);
  const loadError = failed ? dashboardText(language, 'dashboardView.couldNotRefreshRoomsCheckYourConnection') : null;
  // Geometry is independent of the telemetry overlay. Preserve references
  // across status changes so expensive spatial indexes remain valid.
  const [layoutRooms, setLayoutRooms] = useState<Room[]>();
  const layoutCache = useRef<LayoutCache | undefined>(undefined);
  const roomsVersion = useRef<string | null>(null);
  const loadSequence = useRef(0);
  const activeLoad = useRef<AbortController | null>(null);

  const showDemo = useCallback(() => {
    loadSequence.current++;
    activeLoad.current?.abort();
    setLayoutRooms(undefined);
    layoutCache.current = undefined;
    roomsVersion.current = null;
    setWiringVersion(undefined);
    setWorkspace(undefined);
    setRooms([IN_MEMORY_FALLBACK_ROOM]);
    setDevicesStatus(FALLBACK_STATUS_MAP);
    setIsFallback(true);
    setLoading(false);
    setFailed(false);
  }, []);

  function reconnect() {
    setRooms([]);
    setLoading(true);
    setIsFallback(false);
  }

  const readRooms = useCallback(async (): Promise<'ok' | 'superseded' | 'failed'> => {
    const sequence = ++loadSequence.current;
    activeLoad.current?.abort();
    const controller = new AbortController();
    activeLoad.current = controller;
    try {
      const settingsRevision = currentReminderRevision();
      const version = roomsVersion.current;
      const layout = layoutCache.current;
      const params = new URLSearchParams({ view: 'dashboard' });
      if (layout) params.set('layout', layout.version);
      if (selectedDeviceIdRef.current) params.set('detail', selectedDeviceIdRef.current);
      const { roomsRes, payload } = await withDeadline(async signal => {
        const roomsRes = await fetch('/api/rooms?' + params, {
          signal, cache: 'no-store',
          headers: version ? { 'If-None-Match': version } : {}
        });
        const payload = roomsRes.ok ? await roomsRes.json() : null;
        return { roomsRes, payload };
      }, controller);
      if (sequence !== loadSequence.current) return 'superseded';
      if (roomsRes.status === 401) { expireSession(); return 'superseded'; }
      const scope = roomsRes.headers.get('X-Twin-Workspace');
      const wiring = roomsRes.headers.get('X-Twin-Wiring');
      const nextWiring = wiring && /^[\w-]{43}$/.test(wiring) ? wiring : undefined;
      const nextWorkspace = scope && /^[a-f0-9]{64}$/.test(scope) ? scope : undefined;
      const serverDate = Date.parse(roomsRes.headers.get('date') ?? '');
      const receivedAt = Number.isFinite(serverDate) ? serverDate : Date.now();
      if (roomsRes.status === 304) {
        setWiringVersion(nextWiring);
        setWorkspace(nextWorkspace);
        setCheckedAt(receivedAt);
        setFailed(false);
        return 'ok';
      }
      if (!roomsRes.ok) throw new Error('Failed to fetch rooms');
      const { rooms: assembledRooms, layout: nextLayout } = assembleInventory(payload, layout);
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
      layoutCache.current = nextLayout;
      setLayoutRooms(nextLayout?.rooms);
      roomsVersion.current = roomsRes.headers.get('etag');
      setWiringVersion(nextWiring);
      setWorkspace(nextWorkspace);
      setCheckedAt(receivedAt);
      setRooms(assembledRooms);
      setDevicesStatus(statusMap);
      setIsFallback(false);
      setFailed(false);
      return 'ok';
    } catch (err) {
      if (sequence !== loadSequence.current) return 'superseded';
      console.error('Failed to load datacenter dashboard data', err);
      setFailed(true);
      return 'failed';
    } finally {
      if (sequence === loadSequence.current) {
        activeLoad.current = null;
        setLoading(false);
      }
    }
  }, [selectedDeviceIdRef, expireSession]);

  const fetchDashboardData = useCallback(async () => { await readRooms(); }, [readRooms]);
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
    const cancel = () => {
      loadSequence.current++;
      activeLoad.current?.abort();
      activeLoad.current = null;
    };
    const stop = whileVisible(() => {
      let stopped = false;
      let timer: ReturnType<typeof setTimeout>;
      let scheduled: AbortController | null;
      const poll = async () => {
        if (document.hidden) return;
        const pending = fetchDashboardData();
        scheduled = activeLoad.current;
        await pending;
        if (!stopped && !document.hidden) timer = setTimeout(poll, 10000);
      };
      void poll();
      return () => {
        stopped = true;
        clearTimeout(timer);
        // A manual refresh after an edit can supersede this poll.
        if (scheduled && activeLoad.current === scheduled) cancel();
      };
    });
    window.addEventListener('pagehide', cancel);
    return () => {
      stop();
      cancel();
      window.removeEventListener('pagehide', cancel);
    };
  }, [isFallback, fetchDashboardData]);


  return { rooms, layoutRooms, setRooms, devicesStatus, setDevicesStatus, loading, loadError, workspace,
    wiringVersion, setWiringVersion, checkedAt,
    forgetWorkspace: () => setWorkspace(undefined),
    isFallback, readRooms, fetchDashboardData, reconnect, showDemo };
}

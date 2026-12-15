import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { HistoryAction } from './useLayoutHistory';

type PushAction = (action: HistoryAction) => void;

export type DeviceConnectionRow = {
  id?: string;
  sourceDeviceId?: string;
  targetDeviceId?: string;
  sourcePort?: string;
  targetPort?: string;
  portLabel?: string;
  [key: string]: unknown;
};

/** Pure split used for instant panel/cable focus when selection changes (no network). */
export function splitConnectionsForDevice(
  all: DeviceConnectionRow[],
  deviceId: string | null,
): { outbound: DeviceConnectionRow[]; inbound: DeviceConnectionRow[] } {
  if (!deviceId) return { outbound: [], inbound: [] };
  const outbound: DeviceConnectionRow[] = [];
  const inbound: DeviceConnectionRow[] = [];
  for (const c of all) {
    if (c.sourceDeviceId === deviceId) outbound.push(c);
    if (c.targetDeviceId === deviceId) inbound.push(c);
  }
  return { outbound, inbound };
}

type CableId = { current: string };
type CablePayload = Pick<DeviceConnectionRow, 'sourceDeviceId' | 'targetDeviceId' | 'sourcePort' | 'targetPort' | 'portLabel'>;

async function changeCable(payload: CablePayload | string): Promise<string> {
  const deleting = typeof payload === 'string';
  const response = deleting
    ? await fetch(`/api/device-connections/${encodeURIComponent(payload)}`, { method: 'DELETE' })
    : await fetch('/api/device-connections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new Error(data?.error || `Cable update failed (${response.status})`);
  }
  if (deleting) return payload;
  const created = await response.json();
  if (!created?.id) throw new Error('Missing cable ID');
  return created.id;
}

// A create and a later delete share the same reference across every replay.
// Only IDs returned by our own POST are eligible for a subsequent DELETE.
export function cableHistory(
  operation: 'create' | 'delete',
  id: CableId,
  payload: CablePayload,
  refs: Map<string, CableId>,
  refresh: () => Promise<void>,
): HistoryAction {
  const restore = async () => {
    id.current = await changeCable(payload);
    refs.set(id.current, id);
    await refresh();
  };
  const remove = async () => {
    await changeCable(id.current);
    refs.delete(id.current);
    await refresh();
  };
  return {
    label: `${operation}-connection`,
    undo: operation === 'create' ? remove : restore,
    redo: operation === 'create' ? restore : remove,
  };
}

export function useDeviceConnections(opts: {
  selectedDeviceId: string | null;
  roomsVersion: unknown;
  language: 'en' | 'zh';
  pushAction: PushAction;
  enabled?: boolean;
}) {
  const { selectedDeviceId, roomsVersion, language, pushAction, enabled = true } = opts;
  const [allConnections, setAllConnections] = useState<DeviceConnectionRow[]>([]);

  const refs = useRef(new Map<string, CableId>());
  const sequence = useRef(0);
  const [connectionsReady, setConnectionsReady] = useState(false);
  const [connectionError, setConnectionError] = useState(false);

  const refreshAllConnections = useCallback(async () => {
    const request = ++sequence.current;
    try {
      const res = await fetch('/api/device-connections');
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.json();
      if (request !== sequence.current) return;
      if (!Array.isArray(data) || data.some(row => !row?.id)) throw new Error('Invalid cables');
      const ids = new Set(data.map(row => row.id));
      for (const key of refs.current.keys()) if (!ids.has(key)) refs.current.delete(key);
      setAllConnections(data);
      setConnectionsReady(true);
      setConnectionError(false);
    } catch {
      if (request === sequence.current) setConnectionError(true);
    }
  }, []);

  useEffect(() => {
    if (enabled) void refreshAllConnections();
    else {
      setConnectionError(false);
      setAllConnections([]);
      setConnectionsReady(false);
    }
    return () => { sequence.current++; };
  }, [refreshAllConnections, roomsVersion, enabled]);

  // Instant — derived from cache so selection does not wait on network
  const { outbound: outboundConnections, inbound: inboundConnections } = useMemo(
    () => splitConnectionsForDevice(allConnections, selectedDeviceId),
    [allConnections, selectedDeviceId],
  );

  const handleCreateConnection = async (
    srcId: string,
    srcPort: string,
    tgtId: string,
    tgtPort: string
  ): Promise<boolean> => {
    try {
      const payload = {
        sourceDeviceId: srcId,
        targetDeviceId: tgtId,
        sourcePort: srcPort,
        targetPort: tgtPort,
        portLabel: `${srcPort} -> ${tgtPort}`,
      };
      const id = { current: await changeCable(payload) };
      refs.current.set(id.current, id);
      pushAction(cableHistory('create', id, payload, refs.current, refreshAllConnections));
      await refreshAllConnections();
      return true;
    } catch (err) {
      window.alert(language === 'zh' ? '接線失敗，請檢查連接埠與網路' : String(err));
      return false;
    }
  };

  const handleDeleteConnection = async (connId: string): Promise<boolean> => {
    if (!window.confirm(language === 'zh' ? '確定要解除這條線路嗎？' : 'Remove this cable?')) {
      return false;
    }
    try {
      const snap = allConnections.find((c) => c.id === connId);
      if (!snap) return false;
      const { sourceDeviceId, targetDeviceId, sourcePort, targetPort, portLabel } = snap;
      const payload = { sourceDeviceId, targetDeviceId, sourcePort, targetPort, portLabel };
      const id = refs.current.get(connId) ?? { current: connId };
      await changeCable(connId);
      refs.current.delete(connId);
      pushAction(cableHistory('delete', id, payload, refs.current, refreshAllConnections));
      await refreshAllConnections();
      return true;
    } catch (err) {
      window.alert(language === 'zh' ? '解除線路失敗，請檢查連線' : String(err));
      return false;
    }
  };

  return {
    allConnections,
    outboundConnections,
    inboundConnections,
    refreshAllConnections,
    connectionError,
    connectionsReady,
    handleCreateConnection,
    handleDeleteConnection,
  };
}

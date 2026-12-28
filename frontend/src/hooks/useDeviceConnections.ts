import { cablingText } from '../i18n/cabling';
import { confirmAction, notify } from '../lib/feedback';
import { withDeadline } from '../lib/request';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { indexDeviceConnections, type DeviceConnectionRow } from '../lib/connectionIndex';
import type { HistoryAction } from './useLayoutHistory';

type PushAction = (action: HistoryAction) => void;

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
  roomsVersion: unknown;
  onWiring?: (version: string | undefined) => void;
  deviceName?: (id: string) => string | undefined;
  language: string;
  pushAction: PushAction;
  enabled?: boolean;
}) {
  const { roomsVersion, onWiring, language, pushAction, enabled = true } = opts;
  const [allConnections, setAllConnections] = useState<DeviceConnectionRow[]>([]);

  const refs = useRef(new Map<string, CableId>());
  const active = useRef<AbortController | null>(null);
  const version = useRef<string | null>(null);
  const wiring = useRef<string | null>(null);
  const [connectionsReady, setConnectionsReady] = useState(false);
  const [connectionError, setConnectionError] = useState(false);

  const refreshAllConnections = useCallback(async () => {
    active.current?.abort();
    const request = new AbortController();
    active.current = request;
    try {
      const forwarded = version.current;
      const { res, data } = await withDeadline(async signal => {
        const res = await fetch('/api/device-connections', {
          signal, cache: 'no-store',
          headers: forwarded ? { 'If-None-Match': forwarded } : {},
        });
        return { res, data: res.ok ? await res.json() : null };
      }, request);
      if (request !== active.current) return;
      if (res.status !== 304 || !forwarded) {
        if (!res.ok) throw new Error(String(res.status));
        if (!Array.isArray(data) || data.some(row => !row?.id)) throw new Error('Invalid cables');
        const ids = new Set(data.map(row => row.id));
        for (const key of refs.current.keys()) if (!ids.has(key)) refs.current.delete(key);
        version.current = res.headers.get('etag');
        setAllConnections(data);
      }
      wiring.current = res.headers.get('X-Twin-Wiring');
      onWiring?.(wiring.current || undefined);
      setConnectionsReady(true);
      setConnectionError(false);
    } catch {
      if (request === active.current) setConnectionError(true);
    } finally {
      if (request === active.current) active.current = null;
    }
  }, [onWiring]);

  useEffect(() => {
    if (enabled) {
      if (!wiring.current || wiring.current !== roomsVersion) {
        if (typeof roomsVersion === 'string') setConnectionsReady(false);
        void refreshAllConnections();
      } else {
        setConnectionsReady(true);
        setConnectionError(false);
      }
    } else {
      version.current = null;
      wiring.current = null;
      setConnectionError(false);
      setAllConnections([]);
      setConnectionsReady(false);
    }
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, [refreshAllConnections, roomsVersion, enabled]);

  useEffect(() => {
    if (!enabled || !connectionError) return;
    const retry = () => {
      if (!document.hidden && !active.current) void refreshAllConnections();
    };
    const timer = window.setInterval(retry, 30000);
    document.addEventListener('visibilitychange', retry);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', retry);
    };
  }, [enabled, connectionError, refreshAllConnections]);

  const connectionIndex = useMemo(() => indexDeviceConnections(allConnections), [allConnections]);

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
      notify(cablingText(language, 'useDeviceConnections.connectionFailed'),
        cablingText(language, 'port.check'), true);
      return false;
    }
  };

  const handleDeleteConnection = async (connId: string): Promise<boolean> => {
    const snap = connectionIndex.byId(connId);
    if (!snap) return false;

    const endpoint = (id?: string, name?: string, port?: string) =>
      [name || (id && opts.deviceName?.(id)), port].filter(Boolean).join(' · ');
    const detail = [endpoint(snap.sourceDeviceId, snap.sourceDevice?.name, snap.sourcePort),
      endpoint(snap.targetDeviceId, snap.targetDevice?.name, snap.targetPort)].filter(Boolean).join('\n↔  ');
    if (!await confirmAction(cablingText(language, 'useDeviceConnections.removeThisCable'), detail || snap.portLabel || '',
      cablingText(language, 'useDeviceConnections.removeCable'))) return false;
    try {
      const { sourceDeviceId, targetDeviceId, sourcePort, targetPort, portLabel } = snap;
      const payload = { sourceDeviceId, targetDeviceId, sourcePort, targetPort, portLabel };
      const id = refs.current.get(connId) ?? { current: connId };
      await changeCable(connId);
      refs.current.delete(connId);
      pushAction(cableHistory('delete', id, payload, refs.current, refreshAllConnections));
      await refreshAllConnections();
      return true;
    } catch (err) {
      notify(cablingText(language, 'useDeviceConnections.couldNotRemoveCable'), cablingText(language, 'port.retry'), true);
      return false;
    }
  };

  return {
    allConnections,
    connectionIndex,
    refreshAllConnections,
    connectionError,
    connectionsReady,
    handleCreateConnection,
    handleDeleteConnection,
  };
}
